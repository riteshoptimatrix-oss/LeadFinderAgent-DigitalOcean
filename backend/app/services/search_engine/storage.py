import hashlib
import re
from pymongo.errors import DuplicateKeyError
from app.db.database import get_db, db_instance
from app.utils.text_cleaning import clean_business_or_lead_name
from datetime import datetime, timezone
import logging

from typing import Optional

logger = logging.getLogger(__name__)

_PHONE_PLACEHOLDERS = ("null", "undefined", "n/a", "-", "unknown", "none", "--")
TOLL_FREE_PREFIXES = ("800", "833", "844", "855", "866", "877", "888")
_SHARED_SOCIAL_DOMAINS = {
    "facebook.com", "m.facebook.com", "instagram.com", "linkedin.com",
    "youtube.com", "youtu.be", "twitter.com", "x.com", "wa.me",
    "api.whatsapp.com", "sites.google.com", "business.site", "linktr.ee",
}


def _normalize_domain(website: Optional[str]) -> Optional[str]:
    """Extract normalized lowercase domain from a website URL, skipping shared social/directory hosts."""
    if not website or not isinstance(website, str):
        return None
    raw = website.strip().lower()
    if not raw or raw in _PHONE_PLACEHOLDERS:
        return None
    if "://" not in raw:
        raw = f"https://{raw}"
    try:
        from urllib.parse import urlparse
        parsed = urlparse(raw)
        host = (parsed.netloc or "").split(":")[0].strip().lower()
        if host.startswith("www."):
            host = host[4:]
        if not host or "." not in host or host in _SHARED_SOCIAL_DOMAINS:
            return None
        return host
    except Exception:
        return None


def _extract_phone_values(value):
    """Flatten a raw phone value (string, list, nested dict) into individual strings."""
    if isinstance(value, (list, tuple)):
        out = []
        for item in value:
            out.extend(_extract_phone_values(item))
        return out
    if isinstance(value, dict):
        out = []
        for v in value.values():
            out.extend(_extract_phone_values(v))
        return out
    if value is None:
        return []
    s = str(value).strip()
    return [s] if s else []


def _collect_phones(data: dict):
    """Collect every phone number from all phone-like keys into one list."""
    raw = []
    for k, v in data.items():
        if not isinstance(k, str):
            continue
        k_flat = k.lower().replace("_", "")
        if any(alias in k_flat for alias in ("phone", "mobile", "telephone", "tel", "whatsappnumber")):
            raw.extend(_extract_phone_values(v))
    seen = set()
    unique = []
    from app.services.phone_resolution_service import is_plausible_phone_string
    for v in raw:
        s = str(v).strip()
        if not s or s.lower() in _PHONE_PLACEHOLDERS or not is_plausible_phone_string(s):
            continue
        digits = re.sub(r"\D", "", s)
        if not digits:
            continue
        if digits.startswith("00") and len(digits) > 2:
            digits = digits[2:]
        if 7 <= len(digits) <= 15 and digits not in seen:
            seen.add(digits)
            unique.append(s)
    return unique


def is_toll_free_number(phone: str) -> bool:
    """
    Returns True if the phone number matches a toll-free prefix
    (800, 833, 844, 855, 866, 877, 888) in NANP or international formats.
    """
    if not phone:
        return False
    digits = re.sub(r"\D", "", str(phone))
    if not digits:
        return False

    if digits.startswith("00") and len(digits) > 10:
        digits = digits[2:]

    if len(digits) == 11 and digits.startswith("1"):
        subscriber = digits[1:]
    elif len(digits) == 10:
        if digits.startswith("1800"):
            return True
        subscriber = digits
    else:
        return False

    return subscriber[:3] in TOLL_FREE_PREFIXES


def find_toll_free_number(data: dict) -> Optional[str]:
    """
    Inspects all phone-like fields in a lead dictionary and returns the first
    toll-free number found, or None if none are toll-free.
    """
    if not isinstance(data, dict):
        return None
    for phone in _collect_phones(data):
        if is_toll_free_number(phone):
            return phone
    return None


class Storage:
    """
    Handles database persistence for the Search Engine.
    Ensures strict deduplication and validation.
    """
    
    def _normalize_data(self, data: dict) -> dict:
        """Cleans and standardizes string fields."""
        normalized = {}
        for k, v in data.items():
            if isinstance(v, str):
                normalized[k] = v.strip()
            else:
                normalized[k] = v
        
        # Phone normalization: remove all non-digits for comparison
        if normalized.get('phone'):
            import re
            normalized['phone_digits'] = re.sub(r'\D', '', normalized['phone'])
            
        return normalized

    def _generate_fingerprint(self, data: dict, user_id: Optional[str] = None) -> str:
        """Generates a stable user-scoped SHA-256 fingerprint based on core identity fields."""
        core_string = f"{data.get('name', '')}|{data.get('address', '')}|{data.get('phone_digits', '')}".lower()
        if user_id:
            core_string = f"{user_id}|{core_string}"
        return hashlib.sha256(core_string.encode('utf-8')).hexdigest()

    def classify_business_cap(self, data: dict) -> str:
        """
        Classifies a lead as 'Small Cap', 'Medium Cap', or 'Large Cap'.
        Based on review counts, rating counts, and company naming patterns.
        """
        review_count = 0
        for k in ("reviews_count", "review_count", "user_ratings_total", "reviews", "rating_count"):
            val = data.get(k)
            if val is not None:
                try:
                    review_count = int(val)
                    break
                except (ValueError, TypeError):
                    pass
        
        name = str(data.get("name", "")).strip().lower()
        
        # Check for major corporate chains or national brand indicators
        large_corp_indicators = [
            "starbucks", "mcdonald", "domino", "subway", "kfc", "walmart",
            "tata", "reliance", "infosys", "wipro", "tcs", "microsoft", "google",
            "amazon", "apple", "ibm", "accenture", "hcl", "cognizant", "deloitte",
            "pwc", "kpmg", "ey", "bank of america", "hdfc", "icici", "sbi", "citibank"
        ]
        if any(corp in name for corp in large_corp_indicators):
            return "Large Cap"

        if review_count > 1000:
            return "Large Cap"
        elif review_count >= 150:
            return "Medium Cap"
        else:
            return "Small Cap"

    async def save_lead(self, job_id: str, raw_data: dict, area: str = None, city: str = None, state: str = None, country: str = None, user_id: str = None, target_cap: str = "ALL", provider: str = "Google Maps", requested_provider: str = None, keyword: str = None) -> str:
        """
        Saves an extracted business lead to the database.
        Returns one of: "INSERTED", "DUPLICATE", "REJECTED_CAP", "REJECTED_TOLL_FREE", "ERROR".
        Uses MongoDB transactions if available.
        """
        db = get_db()
        if db is None:
            logger.error("[STORAGE] No database connection available.")
            return "ERROR"
            
        try:
            data = self._normalize_data(raw_data)
            fingerprint = self._generate_fingerprint(data, user_id=user_id)

            # Business Scale / Cap Classification & Filtering
            business_cap = self.classify_business_cap(data)
            data["business_cap"] = business_cap

            if target_cap and target_cap != "ALL":
                if target_cap == "SMALL_CAP" and business_cap != "Small Cap":
                    logger.info(f"[STORAGE] Rejected lead '{data.get('name')}' - Cap '{business_cap}' doesn't match target 'Small Cap'")
                    return "REJECTED_CAP"
                elif target_cap == "MEDIUM_CAP" and business_cap != "Medium Cap":
                    logger.info(f"[STORAGE] Rejected lead '{data.get('name')}' - Cap '{business_cap}' doesn't match target 'Medium Cap'")
                    return "REJECTED_CAP"
                elif target_cap == "SMALL_MEDIUM_CAP" and business_cap == "Large Cap":
                    logger.info(f"[STORAGE] Rejected lead '{data.get('name')}' - Cap '{business_cap}' (Large Cap chain) filtered out for Small/Medium target")
                    return "REJECTED_CAP"
                elif target_cap == "LARGE_CAP" and business_cap != "Large Cap":
                    logger.info(f"[STORAGE] Rejected lead '{data.get('name')}' - Cap '{business_cap}' doesn't match target 'Large Cap'")
                    return "REJECTED_CAP"

            # Collect ALL discovered phone numbers into the standard `phones` array.
            phones = _collect_phones(data)
            for p in phones:
                if is_toll_free_number(p):
                    logger.info(
                        f"[STORAGE] Rejected toll-free lead '{data.get('name')}' "
                        f"(phone={p})"
                    )
                    return "REJECTED_TOLL_FREE"

            phone = phones[0] if phones else None
            phone_digits = re.sub(r'\D', '', phone) if phone else None
            logger.info(
                f"PHONES_EXTRACTED: job={job_id} business={data.get('name')} "
                f"phones={phones} phone={phone}"
            )
            logger.info(
                f"LOCATION_EXTRACTED: job={job_id} business={data.get('name')} "
                f"location=({state} -> {city} -> {area}, {country})"
            )
            
            # Strict Deduplication Query
            # Matches against Google Maps URL, Phone (digits), Website/Domain, Coordinates, or Name + Address
            dup_query = {"$or": []}
            if data.get("url"): dup_query["$or"].append({"google_maps_url": data.get("url")})
            if phone_digits: dup_query["$or"].append({"phone_digits": phone_digits})
            normalized_domain = _normalize_domain(data.get("website"))
            if normalized_domain:
                dup_query["$or"].append({"normalized_domain": normalized_domain})
            if data.get("website"): dup_query["$or"].append({"website": data.get("website")})
            if data.get("coordinates"): dup_query["$or"].append({"coordinates": data.get("coordinates")})
            
            raw_name = data.get("name") or ""
            clean_name = clean_business_or_lead_name(raw_name)
            name = clean_name or raw_name
            normalized_name = re.sub(r"\s+", " ", name.strip().lower()) if name else ""
            address = data.get("address")
            if raw_name and address:
                dup_query["$or"].append({"name": name, "address": address})
                dup_query["$or"].append({"raw_name": raw_name, "address": address})
                dup_query["$or"].append({"name": raw_name, "address": address})
                if normalized_name:
                    dup_query["$or"].append({"normalized_name": normalized_name, "address": address})
            elif normalized_name and city and not phone_digits:
                dup_query["$or"].append({"normalized_name": normalized_name, "city": city})
                
            dup_query["$or"].append({"fingerprint": fingerprint})
            
            is_auto = (
                (requested_provider and "auto" in requested_provider.lower()) or 
                (provider and "auto" in provider.lower())
            )

            raw_category = (data.get("category") or "").strip()
            clean_keyword = (keyword or data.get("search_keyword") or "").strip()
            formatted_keyword = (
                clean_keyword.title() if clean_keyword.islower() else clean_keyword
            ) if clean_keyword else ""
            effective_category = (
                formatted_keyword
                if formatted_keyword
                else (raw_category if raw_category and raw_category.upper() != "UNCATEGORIZED" else None)
            )

            # Map the parsed data to the Lead model schema
            lead_doc = {
                "source_job_id": job_id,
                "user_id": user_id,
                "assigned_to": user_id,
                "name": name,
                "raw_name": raw_name,
                "normalized_name": normalized_name or None,
                "company_name": name,
                "business_name": name,
                "google_maps_url": data.get("url"),
                "category": effective_category,
                "google_category": raw_category or None,
                "search_keyword": clean_keyword or None,
                "rating": data.get("rating"),
                "reviews_count": data.get("reviews_count"),
                "business_cap": business_cap,
                "website": data.get("website"),
                "normalized_domain": normalized_domain,
                "phone": phone,
                "phones": phones,
                "phone_number": phone,
                "phone_digits": phone_digits,
                "phone_status": "VALID" if phone else "Phone Missing",
                "phone_verified_by_system": bool(phone),
                "address": address,
                "state": state,
                "city": city,
                "area": area,
                "country": country,
                "coordinates": data.get("coordinates"),
                "opening_hours": data.get("opening_hours", []),
                "images": data.get("images", []),
                "fingerprint": fingerprint,
                "source": "auto_leadfinder" if is_auto else (requested_provider or provider or "google_maps").lower().replace(" ", "_"),
                "provider": "Auto LeadFinder" if is_auto else (requested_provider or provider or "Google Maps"),
                "active_provider": "Google Maps",
                "requested_provider": "Auto LeadFinder" if is_auto else (requested_provider or provider or "Google Maps"),
                "is_auto_lead": True if is_auto else False,
                "processing_status": "SAVED",
                "created_at": datetime.now(timezone.utc),
                "updated_at": datetime.now(timezone.utc),
            }
            
            dup_conditions = dup_query["$or"]
            if user_id:
                query_to_run = {"user_id": user_id, "$or": dup_conditions}
            else:
                query_to_run = {"$or": dup_conditions}

            # Fast deduplication check using covered projection (_id only)
            existing = await db["leads"].find_one(
                query_to_run,
                projection={"_id": 1, "category": 1, "search_keyword": 1},
            )
            if existing:
                # Heal legacy/uncategorized duplicate lead if we now have a search keyword/category
                # and link this duplicate occurrence back to the original lead
                existing_cat = str(existing.get("category") or "").strip()
                heal_fields = {
                    "updated_at": datetime.now(timezone.utc),
                    "last_duplicate_seen_at": datetime.now(timezone.utc),
                }
                if effective_category and (not existing_cat or existing_cat.upper() == "UNCATEGORIZED"):
                    heal_fields["category"] = effective_category
                if clean_keyword and not existing.get("search_keyword"):
                    heal_fields["search_keyword"] = clean_keyword

                update_ops: dict = {
                    "$set": heal_fields,
                    "$inc": {"duplicate_hit_count": 1},
                }
                if job_id:
                    update_ops["$addToSet"] = {"duplicate_seen_in_jobs": job_id}
                await db["leads"].update_one({"_id": existing["_id"]}, update_ops)
                return "DUPLICATE"

            insert_res = await db["leads"].insert_one(lead_doc)
            if not getattr(insert_res, "acknowledged", False):
                return "ERROR"

            if not phone and data.get("website"):
                import asyncio
                from app.services.phone_resolution_service import schedule_phone_resolution_for_lead
                asyncio.create_task(schedule_phone_resolution_for_lead(insert_res.inserted_id))

            # Attach persisted identity back onto raw_data so downstream WS broadcasts match DB records
            raw_data["_id"] = str(insert_res.inserted_id)
            if data.get("url") and not raw_data.get("google_maps_url"):
                raw_data["google_maps_url"] = data.get("url")
            
            logger.info(
                f"PHONES_SAVED: job={job_id} business={name} lead_id={insert_res.inserted_id} "
                f"phones={phones} phone={phone}"
            )
            logger.info(
                f"LOCATION_SAVED: job={job_id} business={name} "
                f"location=({state} -> {city} -> {area}, {country})"
            )
            
            return "INSERTED"
            
        except DuplicateKeyError:
            logger.info(f"[STORAGE] DuplicateKeyError on insert for {raw_data.get('name')}; treating as DUPLICATE.")
            return "DUPLICATE"
        except Exception as e:
            logger.error(f"[STORAGE] Failed to save lead: {e}")
            return "ERROR"
