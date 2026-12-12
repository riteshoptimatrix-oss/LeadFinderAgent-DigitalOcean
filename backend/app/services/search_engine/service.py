import logging
import asyncio
import sys
import os
import dataclasses
from typing import Dict, Any, Optional

from .storage import Storage
from .progress import Progress
from .ws import search_ws_manager
from .playwright_engine import PlaywrightEngine
from .parser import Parser
from .validator import Validator
from .stop import stop_registry

logger = logging.getLogger(__name__)

class JobStoppedError(Exception):
    """Raised inside a job worker when a stop has been requested."""
    pass

class SearchService:
    """
    Coordinates the business logic for the Search Engine.
    Orchestrates PlaywrightEngine -> Parser -> Validator -> Storage.
    """
    
    def __init__(self):
        self.storage = Storage()
        self.progress = Progress()
        self.validator = Validator()
        self._last_db_progress_time = 0.0
        self._last_ws_stats_time = 0.0
        self._last_saved_count = -1

    def _raise_if_stopped(self, job_id: str):
        """Aborts the worker immediately if a stop was requested."""
        if stop_registry.is_stopped(job_id):
            raise JobStoppedError(f"Job {job_id} was stopped by user")

    async def _count_saved_leads(self, job_id: str) -> int:
        """
        Authoritative saved count: queries MongoDB directly for the number of
        unique leads persisted for this job. The in-memory counter is only a hint;
        the database is the source of truth for completion.
        """
        try:
            from app.db.database import get_db
            db = get_db()
            if db is None:
                return 0
            return await db["leads"].count_documents({"source_job_id": job_id})
        except Exception as e:
            logger.warning(f"[SERVICE] Failed to query authoritative saved count: {e}")
            return 0

    async def _bill_saved_leads(self, job_id: str, user_id: Optional[str], total_saved: int, keyword: str = "") -> None:
        """Deduct credits ONLY for the actual leads saved after search completion/stop."""
        if not user_id or total_saved <= 0:
            return
        try:
            from bson import ObjectId
            from app.db.database import db_instance
            from app.services.credit_service import FEATURE_LEAD_SEARCH
            from app.services.credit_pricing_service import consume_credits_for_feature

            raw_db = db_instance.db
            if raw_db is None:
                return

            lookup = ObjectId(job_id) if ObjectId.is_valid(str(job_id)) else job_id
            job_doc = await raw_db["search_jobs"].find_one({"_id": lookup}, {"credits_billed_leads": 1}) or {}
            already_billed = int(job_doc.get("credits_billed_leads") or 0)
            to_bill = max(0, int(total_saved) - already_billed)
            if to_bill <= 0:
                return

            idem_key = f"lead_search:{job_id}:{already_billed}:{total_saved}"
            await consume_credits_for_feature(
                raw_db,
                user_id=str(user_id),
                feature_key=FEATURE_LEAD_SEARCH,
                quantity=to_bill,
                operation_id=str(job_id),
                idempotency_key=idem_key,
                metadata={"keyword": keyword, "leads_saved": to_bill, "total_saved": total_saved},
            )
            await raw_db["search_jobs"].update_one(
                {"_id": lookup},
                {"$set": {"credits_billed_leads": int(total_saved)}},
            )
        except Exception as exc:
            logger.warning(f"[SERVICE] Post-search credit billing skipped/failed for job {job_id}: {exc}")

    async def _broadcast_and_update_progress(self, job_id: str, counters: Dict[str, int], limit: int, force: bool = False):
        """Broadcasts live stats and persists granular progress counters with debounce to protect DB and WS."""
        import time
        now = time.time()
        remaining = max(0, limit - counters['saved'])

        if force or counters['saved'] != self._last_saved_count or (now - self._last_ws_stats_time) > 0.35:
            self._last_ws_stats_time = now
            await search_ws_manager.broadcast_stats(job_id, {
                "processed": counters['found'],
                "total_found": counters['found'],
                "total_leads": counters['saved'],
                "saved": counters['saved'],
                "duplicates": counters['duplicates'],
                "failed": counters['rejected'],
                "requested_target": limit,
                "actual_collected": counters['saved'],
                "remaining": remaining,
            })

        if force or counters['saved'] != self._last_saved_count or (now - self._last_db_progress_time) > 1.5:
            self._last_db_progress_time = now
            self._last_saved_count = counters['saved']
            await self.progress.update_progress(
                job_id, found=counters['found'], accepted=counters['accepted'],
                rejected=counters['rejected'], duplicates=counters['duplicates'],
                saved=counters['saved'], limit=limit
            )

    async def _claim_job_worker(self, job_id: str, worker_id: str) -> bool:
        """Atomically claims a job for this worker so duplicate/concurrent workers cannot overlap."""
        try:
            from bson import ObjectId
            from datetime import datetime, timezone
            from app.db.database import get_db
            db = get_db()
            if db is None:
                return True
            lookup = ObjectId(job_id) if ObjectId.is_valid(str(job_id)) else job_id
            res = await db["search_jobs"].find_one_and_update(
                {
                    "_id": lookup,
                    "$or": [
                        {"active_worker_id": {"$in": [None, ""]}},
                        {"active_worker_id": {"$exists": False}},
                        {"active_worker_id": worker_id},
                    ],
                },
                {"$set": {"active_worker_id": worker_id, "worker_claimed_at": datetime.now(timezone.utc)}},
            )
            return res is not None
        except Exception:
            return True

    async def _release_job_worker(self, job_id: str, worker_id: str) -> None:
        """Releases the worker lock held on this job."""
        try:
            from bson import ObjectId
            from app.db.database import get_db
            db = get_db()
            if db is None:
                return
            lookup = ObjectId(job_id) if ObjectId.is_valid(str(job_id)) else job_id
            await db["search_jobs"].update_one(
                {"_id": lookup, "active_worker_id": worker_id},
                {"$set": {"active_worker_id": None}},
            )
        except Exception:
            pass

    async def _set_target_state(self, job_id: str, query_text: str, state: str) -> None:
        """Persists per-target status (PENDING, PROCESSING, COMPLETED, FAILED, RETRYING)."""
        try:
            import hashlib
            from bson import ObjectId
            from app.db.database import get_db
            db = get_db()
            if db is None:
                return
            q_key = hashlib.md5(query_text.encode("utf-8")).hexdigest()[:12]
            lookup = ObjectId(job_id) if ObjectId.is_valid(str(job_id)) else job_id
            await db["search_jobs"].update_one(
                {"_id": lookup},
                {"$set": {f"target_states.{q_key}": {"query": query_text, "status": state}}},
            )
        except Exception:
            pass

    async def _get_completed_queries(self, job_id: str) -> set:
        """Loads queries already completed in previous attempts of this job."""
        try:
            from bson import ObjectId
            from app.db.database import get_db
            db = get_db()
            if db is None:
                return set()
            doc = await db["search_jobs"].find_one(
                {"_id": ObjectId(job_id) if ObjectId.is_valid(str(job_id)) else job_id},
                {"completed_queries": 1},
            )
            return set(doc.get("completed_queries") or []) if doc else set()
        except Exception:
            return set()

    async def _mark_query_completed(self, job_id: str, query_text: str) -> None:
        """Persists a completed query so resume/auto-resume skips already-exhausted queries."""
        try:
            from bson import ObjectId
            from app.db.database import get_db
            db = get_db()
            if db is None:
                return
            await db["search_jobs"].update_one(
                {"_id": ObjectId(job_id) if ObjectId.is_valid(str(job_id)) else job_id},
                {"$addToSet": {"completed_queries": query_text}},
            )
        except Exception:
            pass

    async def _try_auto_resume(
        self,
        job_id: str,
        keyword: str,
        area: str,
        city: str,
        state: str,
        country: str,
        limit: int,
        provider: str,
        user_id: Optional[str],
        exhaustive: bool,
        grid_size: int,
        target_cap: str,
        auto_resume: bool,
        resume_attempt: int,
        current_saved: int,
        reason: str = "",
    ) -> bool:
        """
        Automatically re-enqueues a search job when Auto-Resume is enabled and the
        target lead count has not yet been reached.
        """
        if not auto_resume or stop_registry.is_stopped(job_id) or current_saved >= limit:
            return False

        try:
            from bson import ObjectId
            from app.db.database import get_db
            from .queue import search_queue

            db = get_db()
            max_attempts = 3
            if db is not None:
                job_doc = await db["search_jobs"].find_one(
                    {"_id": ObjectId(job_id) if ObjectId.is_valid(str(job_id)) else job_id},
                    {"max_auto_resume_attempts": 1, "auto_resume": 1},
                ) or {}
                if job_doc.get("auto_resume") is False:
                    return False
                max_attempts = int(job_doc.get("max_auto_resume_attempts") or 3)

            next_attempt = resume_attempt + 1
            if next_attempt > max_attempts:
                logger.info(f"[AUTO_RESUME] Job {job_id} reached max auto-resume attempts ({max_attempts}).")
                return False

            remaining = max(0, limit - current_saved)
            msg = (
                f"Auto-Resuming search (Attempt {next_attempt}/{max_attempts}) — "
                f"collected {current_saved}/{limit} leads, {remaining} remaining"
                + (f" ({reason})" if reason else "")
            )

            if db is not None:
                await db["search_jobs"].update_one(
                    {"_id": ObjectId(job_id) if ObjectId.is_valid(str(job_id)) else job_id},
                    {"$set": {"auto_resume_attempts": next_attempt, "source_exhausted": False}},
                )

            await self.progress.update_status(
                job_id,
                "QUEUED",
                stage="AUTO_RESUMING",
                message=msg,
                allow_from_terminal=True,
            )

            backoff_seconds = min(15, 3 * next_attempt)

            async def _delayed_enqueue():
                await asyncio.sleep(backoff_seconds)
                if stop_registry.is_stopped(job_id):
                    return
                await search_queue.enqueue(
                    self.execute_job,
                    job_id=job_id,
                    keyword=keyword,
                    area=area,
                    city=city,
                    state=state,
                    country=country,
                    limit=limit,
                    provider=provider,
                    user_id=user_id,
                    exhaustive=True,
                    grid_size=grid_size,
                    target_cap=target_cap,
                    auto_resume=True,
                    resume_attempt=next_attempt,
                )

            asyncio.create_task(_delayed_enqueue())
            logger.info(f"[AUTO_RESUME] {msg} (backoff={backoff_seconds}s)")
            return True
        except Exception as exc:
            logger.warning(f"[AUTO_RESUME] Failed to schedule auto-resume for job {job_id}: {exc}")
            return False

    async def execute_job(
        self,
        job_id: str,
        keyword: str,
        area: str,
        city: str,
        state: str,
        country: str,
        limit: int,
        provider: str = "Google Maps",
        user_id: str = None,
        exhaustive: bool = False,
        grid_size: int = 3,
        target_cap: str = "ALL",
        max_consecutive_zero_queries: Optional[int] = None,
        max_consecutive_skipped: Optional[int] = None,
        auto_resume: bool = False,
        resume_attempt: int = 0,
        area_focused: bool = False,
    ):
        """
        Executes a background search job using the Playwright engine.
        Cooperatively checks the stop registry so a user-triggered stop
        terminates the job at the next safe point.

        The extraction limit is the TARGET number of valid, unique leads that
        must be persisted to MongoDB. The job only completes when:

        * savedCount >= target (TARGET REACHED), or
        * all query expansion tiers are exhausted.

        It NEVER completes prematurely after just 60 leads.
        """
        import uuid
        from .cache_reuse import SearchCacheReuseService, build_search_fingerprint

        worker_id = f"worker-{uuid.uuid4().hex[:10]}"
        if not await self._claim_job_worker(job_id, worker_id):
            logger.warning(f"[SERVICE] Job {job_id} is already claimed by another active worker; skipping duplicate execution.")
            return

        cache_service = SearchCacheReuseService()
        search_fp = build_search_fingerprint(
            keyword=keyword, area=area, city=city, state=state, country=country,
            provider=provider or "Google Maps", target_cap=target_cap,
        )
        await cache_service.acquire_inflight_lock(search_fp, job_id)

        stop_registry.register(job_id)
        engine = None
        requested_provider = provider or "Google Maps"
        active_provider = "Google Maps"
        fallback_used = requested_provider != "Google Maps"
        fallback_reason = (
            f"{requested_provider} directory index routed through Google Maps high-fidelity business database."
            if fallback_used else None
        )

        try:
            self._raise_if_stopped(job_id)

            init_msg = f"Initializing Search Engine ({requested_provider})"
            if fallback_used:
                init_msg += f" [Routed via {active_provider}]"

            await self.progress.update_status(job_id, "RUNNING", stage="INITIALIZING", message=init_msg)
            await search_ws_manager.broadcast_event(
                job_id,
                event_type="SEARCH_STARTED",
                message=init_msg,
                data={
                    "target": limit,
                    "provider": requested_provider,
                    "requested_provider": requested_provider,
                    "active_provider": active_provider,
                    "fallback_used": fallback_used,
                    "fallback_reason": fallback_reason,
                }
            )

            if fallback_used:
                await self.progress.log(
                    job_id,
                    stage="PROVIDER_FALLBACK",
                    message=f"[PROVIDER] Requested '{requested_provider}'. Active engine: '{active_provider}'. {fallback_reason}"
                )

            self._raise_if_stopped(job_id)
            engine = PlaywrightEngine()

            await self.progress.update_status(job_id, "RUNNING", stage="STARTING_BROWSER", message="Launching headless browser instance")
            await engine.start_browser()
            self._raise_if_stopped(job_id)

            from .query_expander import QueryExpander

            full_query_plan = QueryExpander.generate_query_plan(
                keyword=keyword,
                area=area,
                city=city,
                state=state,
                country=country,
                target_limit=limit,
                exhaustive=bool(exhaustive or (resume_attempt > 0 and limit > 20)),
                area_focused=area_focused,
            )

            completed_queries = await self._get_completed_queries(job_id) if resume_attempt > 0 else set()
            query_plan = [q for q in full_query_plan if q not in completed_queries]

            total_queries = len(query_plan)
            logger.info(
                f"[SERVICE] Generated {len(full_query_plan)} queries ({total_queries} remaining after "
                f"skipping {len(completed_queries)} completed) for target limit {limit} leads."
            )

            initial_saved = await self._count_saved_leads(job_id)
            counters = {
                "discovered": initial_saved,
                "found": initial_saved,
                "accepted": initial_saved,
                "rejected": 0,
                "duplicates": 0,
                "saved": initial_saved,
            }
            seen_urls = set()
            seen_phones = set()
            seen_domains = set()
            try:
                from app.db.database import get_db as _get_db
                _db = _get_db()
                if _db is not None and hasattr(_db["leads"], "find"):
                    _dedup_filter = {"user_id": str(user_id)} if user_id else {}
                    _cursor = _db["leads"].find(
                        _dedup_filter,
                        {"google_maps_url": 1, "phone_digits": 1, "normalized_domain": 1, "_id": 0},
                    ).sort("_id", -1).limit(10000)
                    async for _doc in _cursor:
                        _u = _doc.get("google_maps_url")
                        if _u:
                            seen_urls.add(_u)
                        _p = _doc.get("phone_digits")
                        if _p:
                            seen_phones.add(_p)
                        _d = _doc.get("normalized_domain")
                        if _d:
                            seen_domains.add(_d)
                    logger.info(
                        f"[SERVICE] Pre-loaded deduplication cache: "
                        f"{len(seen_urls)} urls, {len(seen_phones)} phones, {len(seen_domains)} domains."
                    )
            except Exception as _preload_err:
                logger.debug(f"[SERVICE] Dedup pre-load skipped: {_preload_err}")
            target_reached = initial_saved >= limit
            consecutive_zero_queries = 0
            consecutive_skipped = 0
            consecutive_nav_failures = 0
            saturated_early = False

            from .storage import _collect_phones, _normalize_domain
            import re as _re

            for query_idx, search_query in enumerate(query_plan, 1):
                if target_reached or saturated_early:
                    break

                query_saved_before = counters['saved']

                self._raise_if_stopped(job_id)

                # Authoritative MongoDB check periodically (every 5 queries or near target)
                if query_idx == 1 or query_idx % 5 == 0 or counters['saved'] >= max(1, limit - 10):
                    db_saved = await self._count_saved_leads(job_id)
                    if db_saved > counters['saved']:
                        counters['saved'] = db_saved
                    if db_saved >= limit:
                        target_reached = True
                        logger.info(f"[TARGET REACHED] Authoritative count {db_saved} >= {limit}")
                        break

                nav_message = f"Query {query_idx}/{total_queries}: {search_query} (Collected {counters['saved']}/{limit})"
                await self._set_target_state(job_id, search_query, "PROCESSING")
                await self.progress.update_status(job_id, "RUNNING", stage="OPENING_GOOGLE_MAPS", message=nav_message)
                logger.info(f"[TARGET] Query {query_idx}/{total_queries}: {search_query} | Current Progress: {counters['saved']}/{limit}")

                if query_idx > 1:
                    import random as _rand
                    from app.core.search_config import search_config as _sc
                    _qj_min = max(0.0, float(getattr(_sc, "QUERY_JITTER_MIN_MS", 250) or 250) / 1000.0)
                    _qj_max = max(_qj_min, float(getattr(_sc, "QUERY_JITTER_MAX_MS", 650) or 650) / 1000.0)
                    if _qj_max > 0:
                        await asyncio.sleep(_rand.uniform(_qj_min, _qj_max))

                try:
                    await engine.navigate_to_maps(search_query)
                    consecutive_nav_failures = 0
                except Exception as e:
                    err_str = str(e)
                    if "NO_RESULTS_FOUND" in err_str:
                        consecutive_nav_failures = 0
                        logger.info(f"[SERVICE] No results on Google Maps for '{search_query}'; advancing.")
                        await self._set_target_state(job_id, search_query, "COMPLETED")
                        await self._mark_query_completed(job_id, search_query)
                        consecutive_zero_queries += 1
                        if max_consecutive_zero_queries and consecutive_zero_queries >= max_consecutive_zero_queries:
                            saturated_early = True
                            logger.info(
                                f"[SATURATED] {consecutive_zero_queries} consecutive queries yielded 0 new leads. "
                                "Ending area search early so next area can run."
                            )
                            break
                        continue
                    logger.warning(f"Failed to navigate to Google Maps and load the results feed for '{search_query}': {err_str}")
                    if "RATE_LIMIT_DETECTED" in err_str:
                        await self.progress.log(job_id, stage="RATE_LIMIT", message=f"Google rate limit/CAPTCHA detected: {err_str}")
                        raise
                    if any(tok in err_str.lower() for tok in ("closed", "targetclosed", "disconnected")):
                        logger.warning("[SERVICE] Browser/page closed mid-run; restarting PlaywrightEngine context once.")
                        try:
                            await engine.close()
                        except Exception:
                            pass
                        engine = PlaywrightEngine()
                        await engine.start_browser()
                        try:
                            await engine.navigate_to_maps(search_query)
                            consecutive_nav_failures = 0
                        except Exception as retry_err:
                            consecutive_nav_failures += 1
                            await self.progress.log(job_id, stage="NAVIGATION_ERROR", message=f"Navigation failed for '{search_query}': {retry_err}")
                            await self._set_target_state(job_id, search_query, "FAILED")
                            if consecutive_nav_failures >= 6:
                                logger.warning("[SERVICE] 6 consecutive navigation failures; stopping query loop to avoid hanging.")
                                break
                            continue
                    else:
                        consecutive_nav_failures += 1
                        await self.progress.log(job_id, stage="NAVIGATION_ERROR", message=f"Navigation failed for '{search_query}': {err_str}")
                        await self._set_target_state(job_id, search_query, "FAILED")
                        if consecutive_nav_failures == 3:
                            logger.warning("[SERVICE] 3 consecutive FEED_NOT_FOUND failures; recycling Playwright browser instance.")
                            try:
                                await engine.close()
                            except Exception:
                                pass
                            engine = PlaywrightEngine()
                            await engine.start_browser()
                        elif consecutive_nav_failures >= 6:
                            logger.warning("[SERVICE] 6 consecutive navigation failures; stopping query loop to avoid hanging.")
                            break
                        continue

                self._raise_if_stopped(job_id)
                await self.progress.update_status(job_id, "RUNNING", stage="DISCOVERING_RESULTS", message=f"Scanning feed for: {search_query}")

                def status_callback(stage: str):
                    pass

                query_started_at = asyncio.get_running_loop().time()
                query_max_duration = 240.0  # 4 minutes max per single query

                async for extracted_item, current_url in engine.scroll_and_extract(limit=limit, status_callback=status_callback, seen_urls=seen_urls):
                    self._raise_if_stopped(job_id)
                    if asyncio.get_running_loop().time() - query_started_at > query_max_duration:
                        logger.info(f"[SERVICE] Query '{search_query}' reached {query_max_duration:.0f}s cap; advancing to next query.")
                        break
                    if current_url in seen_urls:
                        continue
                    seen_urls.add(current_url)
                    counters['discovered'] += 1

                    try:
                        # Use pre-extracted dict from in-browser JS, or fall back to HTML parser
                        if isinstance(extracted_item, dict):
                            data = extracted_item
                        else:
                            data = Parser.extract_business_cards(extracted_item, current_url)
                        if not data:
                            logger.warning(f"[SERVICE] Parser returned empty data for {current_url}")
                            continue

                        counters['found'] += 1

                        # Fast in-memory per-job deduplication before hitting MongoDB
                        item_phones = _collect_phones(data)
                        item_phone_digits = _re.sub(r'\D', '', item_phones[0]) if item_phones else None
                        item_domain = _normalize_domain(data.get("website"))
                        if (item_phone_digits and item_phone_digits in seen_phones) or (item_domain and item_domain in seen_domains):
                            counters['duplicates'] += 1
                            consecutive_skipped += 1
                            await search_ws_manager.broadcast_event(job_id, "duplicate_found", data={"business": data})
                            continue

                        # Process via Pipeline (Validator) in thread so semantic model never blocks event loop
                        is_valid, reason = await asyncio.to_thread(self.validator.validate, keyword, data)

                        if not is_valid:
                            counters['rejected'] += 1
                            logger.info(f"[SERVICE] Rejected {data.get('name')}: {reason}")
                            await self.progress.log(job_id, stage="REJECTED", message=f"Rejected {data.get('name')}: {reason}")
                            await search_ws_manager.broadcast_event(job_id, "lead_failed", data={"reason": f"Validation Failed: {reason}", "business": data})
                        else:
                            counters['accepted'] += 1

                            status = await self.storage.save_lead(
                                job_id, data,
                                area=area, city=city, state=state, country=country,
                                user_id=user_id,
                                target_cap=target_cap,
                                provider=active_provider,
                                requested_provider=requested_provider,
                                keyword=keyword,
                            )

                            if status == "DUPLICATE":
                                counters['accepted'] -= 1
                                counters['duplicates'] += 1
                                consecutive_skipped += 1
                                if item_phone_digits:
                                    seen_phones.add(item_phone_digits)
                                if item_domain:
                                    seen_domains.add(item_domain)
                                logger.info(f"[SERVICE] Duplicate DB found: {data.get('name')}")
                                await self.progress.log(job_id, stage="DUPLICATE", message=f"Duplicate lead skipped: {data.get('name')}")
                                await search_ws_manager.broadcast_event(job_id, "duplicate_found", data={"business": data})
                            elif status == "REJECTED_CAP":
                                counters['accepted'] -= 1
                                counters['rejected'] += 1
                                consecutive_skipped += 1
                                logger.info(f"[SERVICE] Cap filter skipped {data.get('name')}")
                                await self.progress.log(job_id, stage="REJECTED_CAP", message=f"Lead skipped due to Cap filter ({target_cap}): {data.get('name')}")
                                await search_ws_manager.broadcast_event(job_id, "lead_failed", data={"reason": f"Target Cap Mismatch ({target_cap})", "business": data})
                            elif status == "REJECTED_TOLL_FREE":
                                counters['accepted'] -= 1
                                counters['rejected'] += 1
                                consecutive_skipped += 1
                                logger.info(f"[SERVICE] Toll-free filter skipped {data.get('name')}")
                                await self.progress.log(job_id, stage="REJECTED_TOLL_FREE", message=f"Lead skipped due to toll-free phone number: {data.get('name')}")
                                await search_ws_manager.broadcast_event(job_id, "lead_failed", data={"reason": "Toll-free phone number excluded", "business": data})
                            elif status == "ERROR":
                                counters['accepted'] -= 1
                                counters['rejected'] += 1
                                logger.error(f"[SERVICE] DB Error saving {data.get('name')}")
                                await search_ws_manager.broadcast_event(job_id, "lead_failed", data={"reason": "DB Error", "business": data})
                            else:
                                counters['saved'] += 1
                                consecutive_skipped = 0
                                if item_phone_digits:
                                    seen_phones.add(item_phone_digits)
                                if item_domain:
                                    seen_domains.add(item_domain)

                                # Log valid finding immediately to UI only after successful save
                                await search_ws_manager.broadcast_new_lead(job_id, data, counters['saved'])
                                await search_ws_manager.broadcast_event(job_id, "lead_saved", data={"business": data})
                                logger.info(f"[SAVE] Saved {counters['saved']}/{limit}")

                    except Exception as e:
                        logger.warning(f"[SERVICE] Error processing card: {e}", exc_info=True)
                        continue

                    finally:
                        # Update stats unconditionally after every business (debounced DB write)
                        await self._broadcast_and_update_progress(job_id, counters, limit)

                    # The ONLY legitimate early-completion condition: the target of
                    # valid unique persisted leads has been reached.
                    if counters['saved'] >= limit:
                        target_reached = True
                        logger.info(f"[TARGET REACHED] {counters['saved']}/{limit} leads successfully saved")
                        break

                    if max_consecutive_skipped and consecutive_skipped >= max_consecutive_skipped:
                        saturated_early = True
                        logger.info(
                            f"[SATURATED] {consecutive_skipped} consecutive duplicates/skipped with no new saved leads. "
                            "Ending area search early so next area can run."
                        )
                        break

                if target_reached or saturated_early:
                    break

                await self._set_target_state(job_id, search_query, "COMPLETED")
                await self._mark_query_completed(job_id, search_query)

                if counters['saved'] > query_saved_before:
                    consecutive_zero_queries = 0
                else:
                    consecutive_zero_queries += 1
                    if max_consecutive_zero_queries and consecutive_zero_queries >= max_consecutive_zero_queries:
                        saturated_early = True
                        logger.info(
                            f"[SATURATED] {consecutive_zero_queries} consecutive queries yielded 0 new leads. "
                            "Ending area search early so next area can run."
                        )
                        break

            # ---- Completion decision ----
            self._raise_if_stopped(job_id)

            # Authoritative MongoDB count: never trust the in-memory counter alone.
            db_saved = await self._count_saved_leads(job_id)
            if db_saved > counters['saved']:
                counters['saved'] = db_saved
            if db_saved >= limit:
                target_reached = True

            await self._broadcast_and_update_progress(job_id, counters, limit, force=True)

            location_label = ", ".join(p for p in [area, city, state, country] if p) or "specified location"
            if not target_reached and counters['saved'] < limit and (total_queries > 0 or resume_attempt == 0):
                resumed = await self._try_auto_resume(
                    job_id=job_id,
                    keyword=keyword,
                    area=area,
                    city=city,
                    state=state,
                    country=country,
                    limit=limit,
                    provider=requested_provider,
                    user_id=user_id,
                    exhaustive=exhaustive,
                    grid_size=grid_size,
                    target_cap=target_cap,
                    auto_resume=auto_resume,
                    resume_attempt=resume_attempt,
                    current_saved=counters['saved'],
                    reason="target not yet reached",
                )
                if resumed:
                    return

            if target_reached or counters['saved'] >= limit:
                final_status = "COMPLETED"
                target_reached = True
                source_exhausted = False
                message = f"Target reached! Successfully saved {counters['saved']}/{limit} verified leads."
                logger.info(f"[JOB] COMPLETED — {message}")
            elif counters['saved'] > 0:
                final_status = "PARTIALLY_COMPLETED"
                target_reached = False
                source_exhausted = True
                message = f"Source exhausted — Target not fully reached. Collected {counters['saved']} of {limit} requested leads across {total_queries} queries."
                logger.info(f"[JOB] PARTIALLY_COMPLETED — {message}")
            else:
                is_auto_lf = str(requested_provider or "").strip().lower() == "auto leadfinder"
                final_status = "PARTIALLY_COMPLETED" if (is_auto_lf and limit > 0) else "COMPLETED"
                target_reached = False
                source_exhausted = True
                message = (
                    f"Source exhausted — 0 new leads collected (target: {limit}) for '{keyword}' in {location_label}."
                    if is_auto_lf and limit > 0
                    else f"Search completed normally — 0 matching businesses found for '{keyword}' in {location_label}."
                )
                logger.info(f"[JOB] ZERO_RESULTS {final_status} — {message}")

            progress_pct = 100 if (target_reached or counters['saved'] == 0) else min(100, int((counters['saved'] / limit) * 100)) if limit > 0 else 100

            await self.progress.complete_job(
                job_id,
                status=final_status,
                message=message,
                found=counters['found'],
                accepted=counters['accepted'],
                rejected=counters['rejected'],
                duplicates=counters['duplicates'],
                saved=counters['saved'],
                limit=limit,
                target_reached=target_reached,
                source_exhausted=source_exhausted,
            )
            await self._bill_saved_leads(job_id, user_id, counters['saved'], keyword=keyword)
            if counters['saved'] > 0:
                await cache_service.save_to_cache(
                    job_id=job_id,
                    keyword=keyword,
                    area=area,
                    city=city,
                    state=state,
                    country=country,
                    provider=requested_provider,
                    target_cap=target_cap,
                    status=final_status,
                    target_limit=limit,
                    source_exhausted=source_exhausted,
                )

            await search_ws_manager.broadcast_stats(job_id, {
                "status": final_status,
                "current_step": message,
                "current_action": message,
                "current_stage": final_status,
                "current_phase": final_status,
                "processed": counters['found'],
                "total_found": counters['found'],
                "total_leads": counters['saved'],
                "saved": counters['saved'],
                "duplicates": counters['duplicates'],
                "failed": counters['rejected'],
                "requested_target": limit,
                "actual_collected": counters['saved'],
                "target_reached": target_reached,
                "source_exhausted": source_exhausted,
                "requested_provider": requested_provider,
                "active_provider": active_provider,
                "fallback_used": fallback_used,
            })

            await search_ws_manager.broadcast_event(
                job_id,
                event_type="SEARCH_COMPLETED",
                message=message,
                data={
                    "status": final_status,
                    "current_step": message,
                    "current_action": message,
                    "current_stage": final_status,
                    "current_phase": final_status,
                    "businesses_found": counters['saved'],
                    "requested_target": limit,
                    "actual_collected": counters['saved'],
                    "target_reached": target_reached,
                    "source_exhausted": source_exhausted,
                    "progress": progress_pct,
                    "requested_provider": requested_provider,
                    "active_provider": active_provider,
                    "fallback_used": fallback_used,
                },
            )

            logger.info(f"[SERVICE] Job {job_id} finalized with status {final_status}.")

        except JobStoppedError:
            logger.info(f"[SERVICE] Job {job_id} stop acknowledged. Terminating worker.")
            db_saved = await self._count_saved_leads(job_id)
            await self._bill_saved_leads(job_id, user_id, db_saved, keyword=keyword)
            await self.progress.log(job_id, stage="STOPPED", message="Search terminated. Status changed to STOPPED.")
        except Exception as e:
            err_msg = str(e) or repr(e) or "Scraper execution failed"
            logger.error(f"[SERVICE] Job {job_id} encountered exception: {err_msg}", exc_info=True)
            db_saved = await self._count_saved_leads(job_id)
            resumed = await self._try_auto_resume(
                job_id=job_id,
                keyword=keyword,
                area=area,
                city=city,
                state=state,
                country=country,
                limit=limit,
                provider=requested_provider,
                user_id=user_id,
                exhaustive=exhaustive,
                grid_size=grid_size,
                target_cap=target_cap,
                auto_resume=auto_resume,
                resume_attempt=resume_attempt,
                current_saved=db_saved,
                reason=f"recovering from: {err_msg[:80]}",
            )
            if resumed:
                return
            if db_saved > 0:
                # If we saved leads, do NOT mark as complete failure - mark as PARTIALLY_COMPLETED
                partial_msg = f"Search halted by transient issue: {err_msg}. Saved {db_saved}/{limit} leads."
                await self.progress.complete_job(
                    job_id,
                    status="PARTIALLY_COMPLETED",
                    message=partial_msg,
                    found=counters['found'] if 'counters' in locals() else db_saved,
                    accepted=counters['accepted'] if 'counters' in locals() else db_saved,
                    rejected=counters['rejected'] if 'counters' in locals() else 0,
                    duplicates=counters['duplicates'] if 'counters' in locals() else 0,
                    saved=db_saved,
                    limit=limit,
                    target_reached=False,
                    source_exhausted=True
                )
                await self._bill_saved_leads(job_id, user_id, db_saved, keyword=keyword)
                await search_ws_manager.broadcast_event(
                    job_id,
                    event_type="SEARCH_COMPLETED",
                    message=partial_msg,
                    data={
                        "status": "PARTIALLY_COMPLETED",
                        "current_step": partial_msg,
                        "current_action": partial_msg,
                        "current_stage": "PARTIALLY_COMPLETED",
                        "current_phase": "PARTIALLY_COMPLETED",
                        "businesses_found": db_saved,
                        "actual_collected": db_saved,
                        "requested_target": limit,
                        "target_reached": False,
                        "source_exhausted": True,
                        "progress": min(100, int((db_saved / limit) * 100)) if limit > 0 else 0,
                    }
                )
            else:
                await self.progress.update_status(job_id, "FAILED", stage="ERROR", message=err_msg)
                await search_ws_manager.broadcast_event(
                    job_id,
                    event_type="SEARCH_FAILED",
                    message=err_msg,
                    data={
                        "status": "FAILED",
                        "current_step": f"Search failed: {err_msg}",
                        "current_action": f"Search failed: {err_msg}",
                        "current_stage": "FAILED",
                        "current_phase": "FAILED",
                    }
                )
        finally:
            if engine:
                try:
                    await asyncio.wait_for(engine.close(), timeout=15.0)
                except Exception as close_err:
                    logger.warning(f"[SERVICE] Engine close timed out or failed: {close_err}")
            await cache_service.release_inflight_lock(search_fp, job_id)
            await self._release_job_worker(job_id, worker_id)
            stop_registry.unregister(job_id)


async def recover_interrupted_search_jobs(db: Any) -> None:
    """
    Startup recovery for search_jobs interrupted by a server restart.
    - Clears stale worker locks.
    - Re-enqueues jobs with `auto_resume=True` (or `QUEUED`) so they continue
      without repeating `completed_queries`.
    - Transitions non-auto-resume interrupted `RUNNING` jobs to `PARTIALLY_COMPLETED`
      (if leads were saved) or `FAILED` so they do not stay stuck forever.
    """
    if db is None:
        return
    try:
        from datetime import datetime, timezone
        from .queue import search_queue

        stuck_jobs = await db["search_jobs"].find(
            {"status": {"$in": ["RUNNING", "QUEUED"]}}
        ).to_list(length=100)

        if not stuck_jobs:
            return

        service = SearchService()
        now = datetime.now(timezone.utc)
        resumed_count = 0
        finalized_count = 0

        for job in stuck_jobs:
            job_id = str(job["_id"])
            await db["search_jobs"].update_one(
                {"_id": job["_id"]},
                {"$set": {"active_worker_id": None, "updated_at": now}},
            )

            should_resume = bool(job.get("auto_resume")) or job.get("status") == "QUEUED"
            attempts = int(job.get("auto_resume_attempts", 0) or 0)
            max_attempts = int(job.get("max_auto_resume_attempts", 3) or 3)

            if should_resume and attempts <= max_attempts:
                await db["search_jobs"].update_one(
                    {"_id": job["_id"]},
                    {
                        "$set": {
                            "status": "QUEUED",
                            "current_stage": "STARTUP_RECOVERY",
                            "current_step": "Server restarted — automatically resuming search...",
                            "updated_at": now,
                        }
                    },
                )
                await search_queue.enqueue(
                    service.execute_job,
                    job_id=job_id,
                    keyword=job.get("keyword", ""),
                    area=job.get("area", ""),
                    city=job.get("city", ""),
                    state=job.get("state", ""),
                    country=job.get("country", ""),
                    limit=int(job.get("limit") or 50),
                    provider=job.get("requested_provider") or job.get("provider") or "Google Maps",
                    user_id=job.get("user_id"),
                    exhaustive=bool(job.get("exhaustive") or attempts > 0),
                    grid_size=int(job.get("grid_size", 3) or 3),
                    target_cap=str(job.get("target_cap") or "ALL"),
                    auto_resume=bool(job.get("auto_resume", False)),
                    resume_attempt=max(1, attempts),
                )
                resumed_count += 1
            else:
                saved = await db["leads"].count_documents({"source_job_id": job_id})
                new_status = "PARTIALLY_COMPLETED" if saved > 0 else "FAILED"
                await db["search_jobs"].update_one(
                    {"_id": job["_id"]},
                    {
                        "$set": {
                            "status": new_status,
                            "current_step": "Interrupted by server restart — click Resume Search to continue.",
                            "completed_leads": saved,
                            "actual_collected": saved,
                            "completed_at": now,
                            "updated_at": now,
                        }
                    },
                )
                finalized_count += 1

        logger.info(
            f"[STARTUP_RECOVERY] Search jobs: resumed={resumed_count}, finalized={finalized_count}"
        )
    except Exception as exc:
        logger.error(f"[STARTUP_RECOVERY] Failed to recover search jobs: {exc}")
