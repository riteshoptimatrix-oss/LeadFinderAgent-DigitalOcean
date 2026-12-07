import hashlib
import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

from bson import ObjectId
from pymongo.errors import BulkWriteError, DuplicateKeyError

from app.db.database import get_db
from .progress import Progress

logger = logging.getLogger(__name__)


def _clean_text(value: Optional[str]) -> str:
    """Trim and collapse internal whitespace."""
    if not value:
        return ""
    return " ".join(str(value).strip().split())


def _exact_ci_regex(value: str) -> Dict[str, str]:
    """Case-insensitive exact match regex allowing leading/trailing whitespace."""
    escaped = re.escape(_clean_text(value))
    return {"$regex": f"^\\s*{escaped}\\s*$", "$options": "i"}


def _matches_target_cap(business_cap: Optional[str], target_cap: str) -> bool:
    """Checks whether a lead's business_cap satisfies the requested target_cap filter."""
    cap_filter = (target_cap or "ALL").strip().upper()
    if cap_filter == "ALL":
        return True
    cap_val = (business_cap or "").strip()
    if cap_filter == "SMALL_CAP":
        return cap_val == "Small Cap"
    if cap_filter == "MEDIUM_CAP":
        return cap_val == "Medium Cap"
    if cap_filter == "SMALL_MEDIUM_CAP":
        return cap_val != "Large Cap"
    if cap_filter == "LARGE_CAP":
        return cap_val == "Large Cap"
    return True


def _user_scoped_fingerprint(base_fingerprint: str, user_id: Optional[str]) -> str:
    """
    Produces a deterministic fingerprint scoped to the target user so cloned
    leads never collide with the global unique index on `leads.fingerprint`
    while still preventing duplicate clones for the same user.
    """
    if not user_id:
        return base_fingerprint
    raw = f"{user_id}|{base_fingerprint}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


class SearchCacheReuseService:
    """
    Backend-only service that detects when a search query (keyword + location)
    already has scraped leads in the database from previous searches (by any user)
    and clones them into the requesting user's new search job for instant display.
    """

    def __init__(self):
        self.progress = Progress()

    async def _find_matching_job_ids(
        self,
        db: Any,
        keyword: str,
        area: str,
        city: str,
        state: str,
        country: str,
    ) -> List[str]:
        """Find previously completed/partial search jobs matching the exact keyword and location."""
        job_query: Dict[str, Any] = {
            "keyword": _exact_ci_regex(keyword),
            "status": {"$in": ["COMPLETED", "PARTIALLY_COMPLETED"]},
        }
        if country:
            job_query["country"] = _exact_ci_regex(country)
        if state:
            job_query["state"] = _exact_ci_regex(state)
        if city:
            job_query["city"] = _exact_ci_regex(city)
        if area:
            job_query["area"] = _exact_ci_regex(area)
        else:
            job_query["$or"] = [{"area": {"$in": [None, ""]}}, {"area": {"$exists": False}}]

        jobs = (
            await db["search_jobs"]
            .find(job_query, {"_id": 1})
            .sort("created_at", -1)
            .limit(20)
            .to_list(20)
        )
        return [str(j["_id"]) for j in jobs if j.get("_id")]

    async def _fetch_candidate_leads(
        self,
        db: Any,
        keyword: str,
        area: str,
        city: str,
        state: str,
        country: str,
        target_cap: str,
        limit: int,
    ) -> Tuple[List[Dict[str, Any]], Optional[str]]:
        """
        Gathers existing leads matching (keyword, location) across matching jobs
        and direct lead records, deduplicated and capped at `limit`.
        """
        matched_job_ids = await self._find_matching_job_ids(
            db, keyword=keyword, area=area, city=city, state=state, country=country
        )
        primary_source_job_id = matched_job_ids[0] if matched_job_ids else None

        or_branches: List[Dict[str, Any]] = []
        if matched_job_ids:
            or_branches.append({"source_job_id": {"$in": matched_job_ids}})
            or_branches.append({"job_id": {"$in": matched_job_ids}})

        # Direct fallback query on leads collection in case older jobs lack exact metadata
        direct_match: Dict[str, Any] = {
            "$or": [
                {"search_keyword": _exact_ci_regex(keyword)},
                {"category": _exact_ci_regex(keyword)},
            ]
        }
        if country:
            direct_match["country"] = _exact_ci_regex(country)
        if state:
            direct_match["state"] = _exact_ci_regex(state)
        if city:
            direct_match["city"] = _exact_ci_regex(city)
        if area:
            direct_match["area"] = _exact_ci_regex(area)
        or_branches.append(direct_match)

        fetch_cap = max(limit * 3, 200)
        cursor = (
            db["leads"]
            .find({"$or": or_branches})
            .sort("created_at", -1)
            .limit(fetch_cap)
        )
        raw_leads = await cursor.to_list(fetch_cap)

        seen_urls: Set[str] = set()
        seen_phones: Set[str] = set()
        seen_domains: Set[str] = set()
        seen_fps: Set[str] = set()
        candidates: List[Dict[str, Any]] = []

        for lead in raw_leads:
            if not _matches_target_cap(lead.get("business_cap"), target_cap):
                continue

            url = (lead.get("google_maps_url") or "").strip()
            phone_digits = (lead.get("phone_digits") or "").strip()
            domain = (lead.get("normalized_domain") or "").strip().lower()
            fp = (lead.get("fingerprint") or "").strip()

            if url and url in seen_urls:
                continue
            if phone_digits and phone_digits in seen_phones:
                continue
            if domain and domain in seen_domains:
                continue
            if fp and fp in seen_fps:
                continue

            if url:
                seen_urls.add(url)
            if phone_digits:
                seen_phones.add(phone_digits)
            if domain:
                seen_domains.add(domain)
            if fp:
                seen_fps.add(fp)

            candidates.append(lead)
            if len(candidates) >= limit:
                break

        return candidates, primary_source_job_id

    async def try_reuse_existing_results(
        self,
        job_id: str,
        keyword: str,
        area: str = "",
        city: str = "",
        state: str = "",
        country: str = "",
        limit: int = 50,
        provider: str = "Google Maps",
        user_id: Optional[str] = None,
        target_cap: str = "ALL",
    ) -> Dict[str, Any]:
        """
        Checks if existing leads match the exact keyword and location.
        If found, clones up to `limit` leads into the new job for `user_id`.

        Returns:
            {
                "cache_hit": bool,
                "full_hit": bool,      # True when cloned_count >= limit (no scraping needed)
                "cloned_count": int,
                "source_job_id": Optional[str],
            }
        """
        db = get_db()
        if db is None:
            return {"cache_hit": False, "full_hit": False, "cloned_count": 0, "source_job_id": None}

        clean_kw = _clean_text(keyword)
        clean_area = _clean_text(area)
        clean_city = _clean_text(city)
        clean_state = _clean_text(state)
        clean_country = _clean_text(country)

        if not clean_kw:
            return {"cache_hit": False, "full_hit": False, "cloned_count": 0, "source_job_id": None}

        try:
            candidates, source_job_id = await self._fetch_candidate_leads(
                db=db,
                keyword=clean_kw,
                area=clean_area,
                city=clean_city,
                state=clean_state,
                country=clean_country,
                target_cap=target_cap,
                limit=limit,
            )
        except Exception as exc:
            logger.warning(f"[CACHE_REUSE] Lookup failed for '{clean_kw}': {exc}")
            return {"cache_hit": False, "full_hit": False, "cloned_count": 0, "source_job_id": None}

        if not candidates:
            return {"cache_hit": False, "full_hit": False, "cloned_count": 0, "source_job_id": None}

        now = datetime.now(timezone.utc)
        req_provider = provider or "Google Maps"
        source_slug = req_provider.strip().lower().replace(" ", "_")

        # Check which candidates this user already owns so we avoid duplicating them
        existing_user_urls: Set[str] = set()
        existing_user_phones: Set[str] = set()
        existing_user_fps: Set[str] = set()
        if user_id:
            cand_urls = [c.get("google_maps_url") for c in candidates if c.get("google_maps_url")]
            cand_phones = [c.get("phone_digits") for c in candidates if c.get("phone_digits")]
            cand_fps = [
                _user_scoped_fingerprint(c.get("fingerprint", ""), user_id)
                for c in candidates
                if c.get("fingerprint")
            ]
            user_or: List[Dict[str, Any]] = []
            if cand_urls:
                user_or.append({"google_maps_url": {"$in": cand_urls}})
            if cand_phones:
                user_or.append({"phone_digits": {"$in": cand_phones}})
            if cand_fps:
                user_or.append({"fingerprint": {"$in": cand_fps}})
            if user_or:
                owned = await db["leads"].find(
                    {"user_id": user_id, "$or": user_or},
                    {"google_maps_url": 1, "phone_digits": 1, "fingerprint": 1},
                ).to_list(len(candidates) * 2)
                for row in owned:
                    if row.get("google_maps_url"):
                        existing_user_urls.add(row["google_maps_url"])
                    if row.get("phone_digits"):
                        existing_user_phones.add(row["phone_digits"])
                    if row.get("fingerprint"):
                        existing_user_fps.add(row["fingerprint"])

        def _build_cloned_doc(src: Dict[str, Any], fp_value: str) -> Dict[str, Any]:
            return {
                "source_job_id": job_id,
                "job_id": job_id,
                "search_job_id": job_id,
                "user_id": user_id,
                "assigned_to": user_id,
                "name": src.get("name"),
                "raw_name": src.get("raw_name") or src.get("name"),
                "normalized_name": src.get("normalized_name"),
                "company_name": src.get("company_name") or src.get("name"),
                "business_name": src.get("business_name") or src.get("name"),
                "google_maps_url": src.get("google_maps_url"),
                "category": src.get("category") or clean_kw.title(),
                "google_category": src.get("google_category"),
                "search_keyword": clean_kw,
                "rating": src.get("rating"),
                "reviews_count": src.get("reviews_count"),
                "business_cap": src.get("business_cap"),
                "website": src.get("website"),
                "normalized_domain": src.get("normalized_domain"),
                "phone": src.get("phone"),
                "phones": src.get("phones", []),
                "phone_number": src.get("phone_number") or src.get("phone"),
                "phone_digits": src.get("phone_digits"),
                "address": src.get("address"),
                "state": clean_state or src.get("state"),
                "city": clean_city or src.get("city"),
                "area": clean_area or src.get("area"),
                "country": clean_country or src.get("country"),
                "coordinates": src.get("coordinates"),
                "opening_hours": src.get("opening_hours", []),
                "images": src.get("images", []),
                "fingerprint": fp_value,
                "source": source_slug,
                "provider": req_provider,
                "active_provider": "Google Maps",
                "requested_provider": req_provider,
                "is_auto_lead": False,
                "processing_status": "SAVED",
                "is_cached_result": True,
                "cached_from_lead_id": str(src["_id"]),
                "cached_from_job_id": source_job_id or src.get("source_job_id"),
                "created_at": now,
                "updated_at": now,
            }

        def _base_fp(src: Dict[str, Any]) -> str:
            return src.get("fingerprint") or hashlib.sha256(
                f"{src.get('name', '')}|{src.get('address', '')}|{src.get('phone_digits', '')}".lower().encode("utf-8")
            ).hexdigest()

        docs_to_insert: List[Dict[str, Any]] = []
        for src in candidates:
            scoped_fp = _user_scoped_fingerprint(_base_fp(src), user_id)

            if user_id:
                if src.get("google_maps_url") and src["google_maps_url"] in existing_user_urls:
                    continue
                if src.get("phone_digits") and src["phone_digits"] in existing_user_phones:
                    continue
                if scoped_fp in existing_user_fps:
                    continue

            docs_to_insert.append(_build_cloned_doc(src, scoped_fp))

        # If the requesting user already owns all matching leads from a previous run,
        # clone them under a job-scoped fingerprint so the new Search Campaign displays instant results.
        if not docs_to_insert and candidates:
            for src in candidates[:limit]:
                job_scoped_fp = hashlib.sha256(f"{job_id}|{_base_fp(src)}".encode("utf-8")).hexdigest()
                docs_to_insert.append(_build_cloned_doc(src, job_scoped_fp))

        if not docs_to_insert:
            return {"cache_hit": False, "full_hit": False, "cloned_count": 0, "source_job_id": source_job_id}

        inserted_count = 0
        try:
            res = await db["leads"].insert_many(docs_to_insert, ordered=False)
            inserted_count = len(res.inserted_ids)
        except BulkWriteError as bwe:
            inserted_count = int(bwe.details.get("nInserted", 0) or 0)
        except DuplicateKeyError:
            # Fallback one-by-one insert if unique index collision occurs
            for doc in docs_to_insert:
                try:
                    await db["leads"].insert_one(doc)
                    inserted_count += 1
                except DuplicateKeyError:
                    continue

        if inserted_count <= 0:
            return {"cache_hit": False, "full_hit": False, "cloned_count": 0, "source_job_id": source_job_id}

        full_hit = inserted_count >= limit
        location_label = ", ".join(p for p in [clean_area, clean_city, clean_state, clean_country] if p) or "specified location"

        await db["search_jobs"].update_one(
            {"_id": ObjectId(job_id)},
            {
                "$set": {
                    "cache_hit": True,
                    "cached_from_job_id": source_job_id,
                    "updated_at": now,
                }
            },
        )

        if full_hit:
            msg = f"Instant results loaded! Fetched {inserted_count}/{limit} existing leads for '{clean_kw}' in {location_label}."
            await self.progress.complete_job(
                job_id,
                status="COMPLETED",
                message=msg,
                found=inserted_count,
                accepted=inserted_count,
                rejected=0,
                duplicates=0,
                saved=inserted_count,
                limit=limit,
                target_reached=True,
                source_exhausted=False,
            )
            # Bill credits consistently for delivered leads
            from .service import SearchService
            await SearchService()._bill_saved_leads(job_id, user_id, inserted_count, keyword=clean_kw)
            logger.info(f"[CACHE_REUSE] Full instant cache hit for job={job_id}: {inserted_count}/{limit} leads.")
        else:
            msg = f"Pre-loaded {inserted_count} existing leads from database; scraping remaining {limit - inserted_count} leads..."
            await self.progress.update_progress(
                job_id,
                found=inserted_count,
                accepted=inserted_count,
                saved=inserted_count,
                limit=limit,
            )
            await self.progress.log(job_id, stage="CACHE_REUSE", message=msg)
            logger.info(f"[CACHE_REUSE] Partial cache hit for job={job_id}: {inserted_count}/{limit} leads pre-loaded.")

        return {
            "cache_hit": True,
            "full_hit": full_hit,
            "cloned_count": inserted_count,
            "source_job_id": source_job_id,
        }
