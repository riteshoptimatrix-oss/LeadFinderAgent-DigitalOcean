import asyncio
import hashlib
import logging
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

from bson import ObjectId
from pymongo.errors import BulkWriteError, DuplicateKeyError

from app.db.database import get_db
from .progress import Progress

logger = logging.getLogger(__name__)


def get_cache_ttl_days() -> int:
    """Returns configurable cache freshness TTL in days (default 30)."""
    try:
        val = int(os.getenv("SEARCH_CACHE_TTL_DAYS", "30"))
        return max(1, val)
    except (TypeError, ValueError):
        return 30


def _clean_text(value: Optional[str]) -> str:
    """Trim and collapse internal whitespace."""
    if not value:
        return ""
    return " ".join(str(value).strip().split())


def normalize_for_fingerprint(value: Optional[str]) -> str:
    """
    Normalizes text for reliable search fingerprinting:
    lowercases, strips punctuation, and collapses whitespace so minor formatting
    differences like 'Bhuj, Kutch' vs 'bhuj ,  kutch' map to the same key.
    """
    if not value:
        return ""
    cleaned = str(value).strip().lower()
    cleaned = re.sub(r"[,.;:!?/\\\-_]+", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def build_search_fingerprint(
    keyword: str,
    area: Optional[str] = "",
    city: Optional[str] = "",
    state: Optional[str] = "",
    country: Optional[str] = "",
    provider: Optional[str] = "Google Maps",
    target_cap: Optional[str] = "ALL",
) -> str:
    """
    Generates a deterministic SHA-256 fingerprint from normalized search
    parameters that materially affect search results.
    """
    # All directory providers currently resolve via Google Maps active engine,
    # while still keeping target_cap and full location hierarchy distinct.
    parts = [
        normalize_for_fingerprint(keyword),
        normalize_for_fingerprint(area),
        normalize_for_fingerprint(city),
        normalize_for_fingerprint(state),
        normalize_for_fingerprint(country),
        normalize_for_fingerprint(provider or "Google Maps"),
        normalize_for_fingerprint(target_cap or "ALL"),
    ]
    raw = "|".join(parts)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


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
    Centralized backend-only Search Results Reuse & Intelligent Cache Engine.

    1. Checks the indexed `search_cache` repository by normalized `search_fingerprint`
       and enforces configurable TTL freshness (`SEARCH_CACHE_TTL_DAYS`).
    2. Falls back to existing `search_jobs` + `leads` records (for searches created
       before `search_cache` existed) and backfills `search_cache` automatically.
    3. Coordinates in-flight locks so concurrent users searching the exact same
       new query do not launch duplicate scraping browsers.
    4. Clones reusable leads into the requesting user's `search_jobs` campaign
       without exposing private data from other users.
    """

    def __init__(self):
        self.progress = Progress()

    async def save_to_cache(
        self,
        job_id: str,
        keyword: str,
        area: str = "",
        city: str = "",
        state: str = "",
        country: str = "",
        provider: str = "Google Maps",
        target_cap: str = "ALL",
        status: str = "COMPLETED",
        target_limit: int = 50,
        source_exhausted: bool = False,
    ) -> None:
        """
        Upserts completed/partial search results into the centralized `search_cache`
        repository so subsequent users get instant O(1) fingerprint lookups.
        """
        db = get_db()
        if db is None:
            return

        clean_kw = _clean_text(keyword)
        if not clean_kw:
            return

        fp = build_search_fingerprint(
            keyword=clean_kw,
            area=area,
            city=city,
            state=state,
            country=country,
            provider=provider,
            target_cap=target_cap,
        )

        try:
            lead_docs = await db["leads"].find(
                {"$or": [{"source_job_id": job_id}, {"job_id": job_id}]},
                {"_id": 1},
            ).to_list(length=5000)
            lead_ids = [str(d["_id"]) for d in lead_docs if d.get("_id")]
            leads_count = len(lead_ids)
            if leads_count == 0:
                return

            now = datetime.now(timezone.utc)
            ttl_days = get_cache_ttl_days()
            expires_at = now + timedelta(days=ttl_days)

            await db["search_cache"].update_one(
                {"search_fingerprint": fp},
                {
                    "$set": {
                        "search_fingerprint": fp,
                        "keyword": clean_kw,
                        "normalized_keyword": normalize_for_fingerprint(clean_kw),
                        "area": _clean_text(area),
                        "city": _clean_text(city),
                        "state": _clean_text(state),
                        "country": _clean_text(country),
                        "provider": provider or "Google Maps",
                        "target_cap": target_cap or "ALL",
                        "source_job_id": job_id,
                        "lead_ids": lead_ids,
                        "leads_count": leads_count,
                        "target_limit": int(target_limit or leads_count),
                        "status": status,
                        "is_complete": status == "COMPLETED" and not source_exhausted,
                        "source_exhausted": bool(source_exhausted),
                        "in_flight_job_id": None,
                        "updated_at": now,
                        "expires_at": expires_at,
                    },
                    "$setOnInsert": {
                        "reuse_count": 0,
                        "created_at": now,
                    },
                },
                upsert=True,
            )
            logger.info(
                f"[CACHE_REUSE] Saved {leads_count} leads to search_cache "
                f"(fp={fp[:12]}..., status={status}, ttl={ttl_days}d)"
            )
        except Exception as exc:
            logger.warning(f"[CACHE_REUSE] Failed to upsert search_cache for job {job_id}: {exc}")

    async def acquire_inflight_lock(
        self,
        fingerprint: str,
        job_id: str,
    ) -> bool:
        """
        Attempts to mark this fingerprint as currently in-flight for `job_id`.
        Returns True if acquired, False if another active job is already scraping it.
        """
        db = get_db()
        if db is None:
            return True
        now = datetime.now(timezone.utc)
        stale_cutoff = now - timedelta(minutes=15)
        try:
            existing = await db["search_cache"].find_one(
                {"search_fingerprint": fingerprint},
                {"in_flight_job_id": 1, "in_flight_at": 1},
            )
            if existing and existing.get("in_flight_job_id"):
                in_flight_at = existing.get("in_flight_at")
                if in_flight_at and in_flight_at.tzinfo is None:
                    in_flight_at = in_flight_at.replace(tzinfo=timezone.utc)
                if in_flight_at and in_flight_at > stale_cutoff and existing["in_flight_job_id"] != job_id:
                    return False

            await db["search_cache"].update_one(
                {"search_fingerprint": fingerprint},
                {
                    "$set": {
                        "in_flight_job_id": job_id,
                        "in_flight_at": now,
                        "updated_at": now,
                    },
                    "$setOnInsert": {
                        "search_fingerprint": fingerprint,
                        "reuse_count": 0,
                        "created_at": now,
                    },
                },
                upsert=True,
            )
            return True
        except Exception:
            return True

    async def release_inflight_lock(self, fingerprint: str, job_id: str) -> None:
        """Releases an in-flight lock held by `job_id`."""
        db = get_db()
        if db is None:
            return
        try:
            await db["search_cache"].update_one(
                {"search_fingerprint": fingerprint, "in_flight_job_id": job_id},
                {"$set": {"in_flight_job_id": None}},
            )
        except Exception:
            pass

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
            "$or": [
                {"status": {"$in": ["COMPLETED", "PARTIALLY_COMPLETED"]}},
                {"status": "STOPPED", "completed_leads": {"$gt": 0}},
            ],
        }
        if country:
            job_query["country"] = _exact_ci_regex(country)
        if state:
            job_query["state"] = _exact_ci_regex(state)
        if city:
            job_query["city"] = _exact_ci_regex(city)
        if area:
            job_query["area"] = _exact_ci_regex(area)
        # When area is blank (city/state-wide search), allow matching leads from any area within that city/state.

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
        provider: str = "Google Maps",
    ) -> Tuple[List[Dict[str, Any]], Optional[str], bool]:
        """
        Gathers existing leads:
        1. First checks centralized `search_cache` by normalized `search_fingerprint`
           (respecting `expires_at` TTL freshness).
        2. Falls back to existing `search_jobs` and `leads` records for legacy data.

        Returns `(candidates, primary_source_job_id, from_cache_repo)`.
        """
        fp = build_search_fingerprint(
            keyword=keyword,
            area=area,
            city=city,
            state=state,
            country=country,
            provider=provider,
            target_cap=target_cap,
        )
        now = datetime.now(timezone.utc)

        cache_leads: List[Dict[str, Any]] = []
        cache_source_job_id: Optional[str] = None
        cache_entry = await db["search_cache"].find_one({"search_fingerprint": fp})
        if cache_entry:
            expires_at = cache_entry.get("expires_at")
            if expires_at and expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=timezone.utc)
            is_fresh = not expires_at or expires_at > now
            cache_status = str(cache_entry.get("status") or "").upper()

            if is_fresh and cache_status in ("COMPLETED", "PARTIALLY_COMPLETED"):
                cached_lead_ids = cache_entry.get("lead_ids") or []
                valid_oids = [ObjectId(lid) for lid in cached_lead_ids[:limit * 2] if ObjectId.is_valid(str(lid))]
                raw_leads: List[Dict[str, Any]] = []
                if valid_oids:
                    raw_leads = await db["leads"].find({"_id": {"$in": valid_oids}}).to_list(len(valid_oids))
                elif cache_entry.get("source_job_id"):
                    sjid = cache_entry["source_job_id"]
                    raw_leads = await db["leads"].find(
                        {"$or": [{"source_job_id": sjid}, {"job_id": sjid}]}
                    ).limit(limit * 2).to_list(limit * 2)

                if raw_leads:
                    await db["search_cache"].update_one(
                        {"_id": cache_entry["_id"]},
                        {"$inc": {"reuse_count": 1}, "$set": {"last_reused_at": now}},
                    )
                    if len(raw_leads) >= limit:
                        return raw_leads[:limit], cache_entry.get("source_job_id"), True
                    # Cached entry has fewer leads than requested; keep them and also check fallback `leads`
                    cache_leads = raw_leads
                    cache_source_job_id = cache_entry.get("source_job_id")
            elif not is_fresh:
                logger.info(f"[CACHE_REUSE] Cache entry expired for fp={fp[:12]}...; will refresh via scraper.")
                return [], None, False

        # Fallback: inspect existing `search_jobs` + `leads` (for legacy data, cross-area city searches, or larger limits)
        matched_job_ids = await self._find_matching_job_ids(
            db, keyword=keyword, area=area, city=city, state=state, country=country
        )
        primary_source_job_id = cache_source_job_id or (matched_job_ids[0] if matched_job_ids else None)

        or_branches: List[Dict[str, Any]] = []
        if matched_job_ids:
            or_branches.append({"source_job_id": {"$in": matched_job_ids}})
            or_branches.append({"job_id": {"$in": matched_job_ids}})

        # Match keyword variants (e.g. singular/plural) against search_keyword, category, google_category
        kw_variants = {_clean_text(keyword)}
        kw_low = _clean_text(keyword).lower()
        if kw_low.endswith("ies") and len(kw_low) > 3:
            kw_variants.add(kw_low[:-3] + "y")
        elif kw_low.endswith("y") and len(kw_low) > 2:
            kw_variants.add(kw_low[:-1] + "ies")
        elif kw_low.endswith("s") and len(kw_low) > 2:
            kw_variants.add(kw_low[:-1])
        else:
            kw_variants.add(kw_low + "s")

        kw_or: List[Dict[str, Any]] = []
        for kwv in kw_variants:
            rx = _exact_ci_regex(kwv)
            kw_or.append({"search_keyword": rx})
            kw_or.append({"category": rx})
            kw_or.append({"google_category": rx})

        direct_and: List[Dict[str, Any]] = [{"$or": kw_or}]
        if country:
            c_rx = _exact_ci_regex(country)
            direct_and.append({"$or": [{"country": c_rx}, {"location.country": c_rx}]})
        if state:
            s_rx = _exact_ci_regex(state)
            direct_and.append({"$or": [{"state": s_rx}, {"location.state": s_rx}]})
        if city:
            ci_rx = _exact_ci_regex(city)
            direct_and.append({"$or": [{"city": ci_rx}, {"location.city": ci_rx}]})
        if area:
            a_rx = _exact_ci_regex(area)
            direct_and.append({"$or": [{"area": a_rx}, {"location.area": a_rx}]})
        or_branches.append({"$and": direct_and})

        fetch_cap = max(limit * 3, 200)
        raw_leads = (
            await db["leads"]
            .find({"$or": or_branches})
            .sort("created_at", -1)
            .limit(fetch_cap)
            .to_list(fetch_cap)
        )
        if cache_leads:
            raw_leads = cache_leads + raw_leads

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
            lead_fp = (lead.get("fingerprint") or "").strip()

            if url and url in seen_urls:
                continue
            if phone_digits and phone_digits in seen_phones:
                continue
            if domain and domain in seen_domains:
                continue
            if lead_fp and lead_fp in seen_fps:
                continue

            if url:
                seen_urls.add(url)
            if phone_digits:
                seen_phones.add(phone_digits)
            if domain:
                seen_domains.add(domain)
            if lead_fp:
                seen_fps.add(lead_fp)

            candidates.append(lead)
            if len(candidates) >= limit:
                break

        # Backfill `search_cache` for legacy data so future queries hit O(1) index
        if candidates:
            try:
                ttl_days = get_cache_ttl_days()
                await db["search_cache"].update_one(
                    {"search_fingerprint": fp},
                    {
                        "$set": {
                            "search_fingerprint": fp,
                            "keyword": _clean_text(keyword),
                            "normalized_keyword": normalize_for_fingerprint(keyword),
                            "area": _clean_text(area),
                            "city": _clean_text(city),
                            "state": _clean_text(state),
                            "country": _clean_text(country),
                            "provider": provider or "Google Maps",
                            "target_cap": target_cap or "ALL",
                            "source_job_id": primary_source_job_id or candidates[0].get("source_job_id"),
                            "lead_ids": [str(c["_id"]) for c in candidates if c.get("_id")],
                            "leads_count": len(candidates),
                            "target_limit": limit,
                            "status": "COMPLETED" if len(candidates) >= limit else "PARTIALLY_COMPLETED",
                            "is_complete": len(candidates) >= limit,
                            "updated_at": now,
                            "expires_at": now + timedelta(days=ttl_days),
                            "last_reused_at": now,
                        },
                        "$inc": {"reuse_count": 1},
                        "$setOnInsert": {"created_at": now},
                    },
                    upsert=True,
                )
            except Exception:
                pass

        return candidates, primary_source_job_id, False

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
        Checks if existing leads match the normalized keyword and location.
        If found (and fresh), clones up to `limit` leads into the new job for `user_id`.
        If another concurrent request is currently scraping this exact fingerprint,
        waits briefly for it to complete before deciding.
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

        search_fp = build_search_fingerprint(
            keyword=clean_kw,
            area=clean_area,
            city=clean_city,
            state=clean_state,
            country=clean_country,
            provider=provider,
            target_cap=target_cap,
        )

        # If another worker is currently scraping this exact fingerprint, wait briefly
        # (up to 10s) to see if it finishes so we can reuse instead of duplicate scraping.
        try:
            existing_entry = await db["search_cache"].find_one(
                {"search_fingerprint": search_fp},
                {"in_flight_job_id": 1, "in_flight_at": 1, "status": 1},
            )
            if (
                existing_entry
                and existing_entry.get("in_flight_job_id")
                and existing_entry["in_flight_job_id"] != job_id
                and existing_entry.get("status") not in ("COMPLETED", "PARTIALLY_COMPLETED")
            ):
                for _ in range(5):
                    await asyncio.sleep(2)
                    refreshed = await db["search_cache"].find_one(
                        {"search_fingerprint": search_fp},
                        {"status": 1, "in_flight_job_id": 1},
                    )
                    if refreshed and refreshed.get("status") in ("COMPLETED", "PARTIALLY_COMPLETED"):
                        break
        except Exception:
            pass

        try:
            candidates, source_job_id, _ = await self._fetch_candidate_leads(
                db=db,
                keyword=clean_kw,
                area=clean_area,
                city=clean_city,
                state=clean_state,
                country=clean_country,
                target_cap=target_cap,
                limit=limit,
                provider=provider,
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

        def _base_fp(src: Dict[str, Any]) -> str:
            return src.get("fingerprint") or hashlib.sha256(
                f"{src.get('name', '')}|{src.get('address', '')}|{src.get('phone_digits', '')}".lower().encode("utf-8")
            ).hexdigest()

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
                    "search_fingerprint": search_fp,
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
            "search_fingerprint": search_fp,
        }
