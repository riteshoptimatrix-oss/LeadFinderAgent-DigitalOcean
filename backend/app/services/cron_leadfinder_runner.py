import asyncio
import logging
import math
import random
import re
import uuid
import zoneinfo
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

from apscheduler.triggers.cron import CronTrigger
from bson import ObjectId

from app.db.database import db_instance, get_db
from app.services.cron_leadfinder_areas import (
    discover_and_store_user_areas,
    get_user_stored_areas,
)
from app.services.search_engine.api import SearchEngineAPI
from app.services.search_engine.service import SearchService

logger = logging.getLogger("cron_leadfinder.runner")

AREA_MAX_DURATION_SECONDS = 10 * 60  # 10 minutes max per area
AREA_PARALLEL_CONCURRENCY = 2  # Run up to 2 areas concurrently with dynamic quota splitting

# In-memory cooperative stop events & active tasks keyed by user_id
_active_stop_events: Dict[str, asyncio.Event] = {}
_active_run_tasks: Dict[str, asyncio.Task] = {}
_active_job_ids: Dict[str, Set[str]] = {}

AUTO_LEAD_MATCH_OR = [
    {"is_auto_lead": True},
    {"source": "auto_leadfinder"},
    {"requested_provider": "Auto LeadFinder"},
    {"provider": "Auto LeadFinder"},
]


def _raw_db():
    if db_instance.db is not None:
        return db_instance.db
    db = get_db()
    return getattr(db, "_db", db)


def parse_iana_timezone(tz_label: Optional[str]) -> str:
    """Extract IANA timezone name from strings like 'Asia/Kolkata (IST)'."""
    raw = (tz_label or "UTC").strip()
    token = raw.split(" ")[0].strip() if raw else "UTC"
    try:
        zoneinfo.ZoneInfo(token)
        return token
    except Exception:
        return "UTC"


def parse_schedule_to_24h(hour: str, minute: str, period: str) -> Tuple[int, int]:
    """Convert 12-hour (hour, minute, AM/PM) strings to 24-hour (hour, minute) ints."""
    try:
        h12 = int(hour) % 12
    except (TypeError, ValueError):
        h12 = 0
    try:
        m = max(0, min(59, int(minute)))
    except (TypeError, ValueError):
        m = 0
    is_pm = str(period or "AM").strip().upper() == "PM"
    h24 = h12 + 12 if is_pm else h12
    return h24, m


def normalize_keywords(keyword: Optional[str] = None, keywords: Optional[List[str]] = None) -> List[str]:
    """Normalize user-configured keywords (from list or comma-separated string) preserving order."""
    raw_items: List[str] = []
    if isinstance(keywords, list):
        for k in keywords:
            if isinstance(k, str):
                raw_items.extend(part.strip() for part in k.split(","))
    if isinstance(keyword, str) and keyword.strip():
        raw_items.extend(part.strip() for part in keyword.split(","))

    seen = set()
    result: List[str] = []
    for item in raw_items:
        cleaned = re.sub(r"\s+", " ", item).strip()
        if not cleaned:
            continue
        low = cleaned.casefold()
        if low not in seen:
            seen.add(low)
            result.append(cleaned)
    return result


def _city_key(city_name: Optional[str]) -> str:
    return re.sub(r"\s+", " ", str(city_name or "")).strip().casefold()


def normalize_city_queue(
    raw_queue: Optional[List[str]],
    initial_city: Optional[str] = None,
    rotate_to_initial: bool = True,
) -> List[str]:
    """Normalize and deduplicate city queue preserving order, ensuring initial_city is present."""
    seen: Set[str] = set()
    result: List[str] = []

    clean_initial = re.sub(r"\s+", " ", str(initial_city or "")).strip()
    if raw_queue and isinstance(raw_queue, list):
        for item in raw_queue:
            if not isinstance(item, str):
                continue
            cleaned = re.sub(r"\s+", " ", item).strip()
            if not cleaned:
                continue
            key = cleaned.casefold()
            if key not in seen:
                seen.add(key)
                result.append(cleaned)

    if clean_initial:
        init_key = clean_initial.casefold()
        if init_key not in seen:
            result.insert(0, clean_initial)
        elif rotate_to_initial:
            # Rotate so initial_city is first in execution order
            idx = next((i for i, c in enumerate(result) if c.casefold() == init_key), 0)
            if idx > 0:
                result = result[idx:] + result[:idx]

    return result


def init_city_progress(city_queue: List[str]) -> Dict[str, Dict[str, Any]]:
    """Initialize persisted city-wise progress map keyed by normalized city name."""
    progress: Dict[str, Dict[str, Any]] = {}
    for idx, city_name in enumerate(city_queue):
        key = _city_key(city_name)
        if not key:
            continue
        progress[key] = {
            "city": city_name,
            "order": idx + 1,
            "status": "Pending",
            "total_areas": 0,
            "completed_areas_list": [],
            "failed_areas_list": [],
            "leads_collected": 0,
            "error": None,
            "started_at": None,
            "completed_at": None,
        }
    return progress


def find_next_pending_city(
    city_queue: List[str],
    city_progress: Dict[str, Dict[str, Any]],
    after_city: Optional[str] = None,
) -> Optional[str]:
    """Return the next Pending city in city_queue after `after_city` (never returning Completed/Failed/same city)."""
    if not city_queue:
        return None

    start_idx = 0
    after_key = _city_key(after_city)
    if after_key:
        for i, c in enumerate(city_queue):
            if _city_key(c) == after_key:
                start_idx = i + 1
                break

    ordered_candidates = city_queue[start_idx:] + city_queue[:start_idx]
    for candidate in ordered_candidates:
        c_key = _city_key(candidate)
        if not c_key or c_key == after_key:
            continue
        entry = city_progress.get(c_key) or {}
        if str(entry.get("status") or "Pending") == "Pending":
            return candidate
    return None


def find_next_actionable_city(
    city_queue: List[str],
    city_progress: Dict[str, Dict[str, Any]],
    preferred_city: Optional[str] = None,
) -> Optional[str]:
    """Return preferred_city if Pending/In Progress, else the first In Progress or Pending city."""
    pref_key = _city_key(preferred_city)
    if pref_key:
        pref_entry = city_progress.get(pref_key) or {}
        if str(pref_entry.get("status") or "Pending") in ("Pending", "In Progress"):
            return preferred_city

    for status_target in ("In Progress", "Pending"):
        for candidate in city_queue:
            c_key = _city_key(candidate)
            entry = city_progress.get(c_key) or {}
            if str(entry.get("status") or "Pending") == status_target:
                return candidate
    return None


def compute_area_quota(remaining_daily: int, active_slots: int = 1) -> int:
    """
    Dynamically split remaining daily quota across currently active parallel area slots
    (e.g., remaining_daily / 2 when 2 areas run simultaneously).
    """
    rem = max(0, int(remaining_daily))
    if rem <= 0:
        return 0
    slots = max(1, int(active_slots or 1))
    return max(1, math.ceil(rem / slots))


def _start_of_today_utc(tz_label: Optional[str]) -> datetime:
    iana = parse_iana_timezone(tz_label)
    tz = zoneinfo.ZoneInfo(iana)
    now_local = datetime.now(tz)
    midnight_local = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
    return midnight_local.astimezone(timezone.utc)


async def get_user_daily_auto_leads_count(db: Any, user_id: str, tz_label: Optional[str] = None) -> int:
    """Count auto_leadfinder leads saved for user_id since midnight in their configured timezone."""
    if db is None:
        return 0
    start_utc = _start_of_today_utc(tz_label)
    query = {
        "user_id": str(user_id),
        "$or": AUTO_LEAD_MATCH_OR,
        "created_at": {"$gte": start_utc},
    }
    return int(await db["leads"].count_documents(query))


async def get_user_daily_total_leads_count(db: Any, user_id: str, tz_label: Optional[str] = None) -> int:
    """Count all leads (Auto + Manual) saved for user_id since midnight in their configured timezone."""
    if db is None:
        return 0
    start_utc = _start_of_today_utc(tz_label)
    query = {
        "user_id": str(user_id),
        "created_at": {"$gte": start_utc},
    }
    return int(await db["leads"].count_documents(query))


async def get_user_lifetime_auto_leads_count(db: Any, user_id: str) -> int:
    """Count total auto_leadfinder leads saved for user_id."""
    if db is None:
        return 0
    return int(await db["leads"].count_documents({"user_id": str(user_id), "$or": AUTO_LEAD_MATCH_OR}))


async def get_user_cron_config(user_id: str) -> Optional[Dict[str, Any]]:
    db = _raw_db()
    if db is None:
        return None
    doc = await db["cron_leadfinder_configs"].find_one({"user_id": str(user_id)}, {"_id": 0})
    if not doc:
        return None
    if isinstance(doc.get("updated_at"), datetime):
        doc["updated_at"] = doc["updated_at"].isoformat()
    return doc


async def save_user_cron_config(
    *,
    user_id: str,
    user_email: str,
    payload: Dict[str, Any],
) -> Dict[str, Any]:
    db = _raw_db()
    if db is None:
        raise RuntimeError("Database unavailable")

    existing = await db["cron_leadfinder_configs"].find_one({"user_id": str(user_id)}) or {}
    now_utc = datetime.now(timezone.utc)

    kw_list = normalize_keywords(payload.get("keyword"), payload.get("keywords"))
    primary_kw = kw_list[0] if kw_list else ""

    daily_limit_raw = payload.get("daily_limit", existing.get("daily_limit", 500))
    try:
        daily_limit = max(1, int(daily_limit_raw))
    except (TypeError, ValueError):
        daily_limit = 500

    selected_areas = payload.get("selected_areas")
    if isinstance(selected_areas, list):
        selected_areas = [str(a).strip() for a in selected_areas if str(a).strip()]
    elif "selected_areas" not in payload:
        selected_areas = existing.get("selected_areas")
    else:
        selected_areas = None

    # Reset area cursor / exhausted list if city changed
    new_city = str(payload.get("city", existing.get("city", ""))).strip()
    new_country_code = str(payload.get("country_code", existing.get("country_code", ""))).strip()
    new_state_code = str(payload.get("state_code", existing.get("state_code", ""))).strip()

    existing_city = str(existing.get("city", "")).strip()
    existing_country_code = str(existing.get("country_code", "")).strip()
    existing_state_code = str(existing.get("state_code", "")).strip()

    country_changed = new_country_code.casefold() != existing_country_code.casefold()
    state_changed = new_state_code.casefold() != existing_state_code.casefold()
    city_changed = new_city.casefold() != existing_city.casefold()

    incoming_queue = payload.get("city_queue")
    existing_queue = list(existing.get("city_queue") or [])
    existing_progress = dict(existing.get("city_progress") or {})

    should_reset_cities = (
        bool(payload.get("reset_city_queue"))
        or country_changed
        or state_changed
        or (city_changed and bool(new_city))
        or (not existing_queue and bool(new_city))
    )

    if should_reset_cities:
        city_queue = normalize_city_queue(incoming_queue, new_city)
        city_progress = init_city_progress(city_queue)
        # Preserve existing exhausted_areas when backfilling an existing config for the same city
        if not existing_queue and not city_changed and not country_changed and not state_changed and new_city:
            c_key = _city_key(new_city)
            if c_key in city_progress and existing.get("exhausted_areas"):
                city_progress[c_key]["completed_areas_list"] = list(existing.get("exhausted_areas") or [])
    else:
        city_queue = existing_queue or normalize_city_queue(incoming_queue, new_city)
        city_progress = existing_progress or init_city_progress(city_queue)

    doc: Dict[str, Any] = {
        "user_id": str(user_id),
        "user_email": user_email,
        "country_code": new_country_code,
        "country": str(payload.get("country", existing.get("country", ""))).strip(),
        "state_code": new_state_code,
        "state": str(payload.get("state", existing.get("state", ""))).strip(),
        "city": new_city,
        "city_queue": city_queue,
        "city_progress": city_progress,
        "keyword": primary_kw,
        "keywords": kw_list,
        "target_cap": str(payload.get("target_cap", existing.get("target_cap", "ALL")) or "ALL").strip(),
        "daily_limit": daily_limit,
        "hour": str(payload.get("hour", existing.get("hour", "12"))).zfill(2),
        "minute": str(payload.get("minute", existing.get("minute", "05"))).zfill(2),
        "period": "PM" if str(payload.get("period", existing.get("period", "AM"))).upper() == "PM" else "AM",
        "timezone": str(payload.get("timezone", existing.get("timezone", "Asia/Kolkata (IST)"))).strip(),
        "selected_areas": selected_areas,
        "is_active": bool(payload.get("is_active", existing.get("is_active", False))),
        "area_cursor_index": 0 if city_changed else int(existing.get("area_cursor_index", 0) or 0),
        "exhausted_areas": [] if city_changed else list(existing.get("exhausted_areas") or []),
        "updated_at": now_utc,
    }

    await db["cron_leadfinder_configs"].update_one(
        {"user_id": str(user_id)},
        {"$set": doc},
        upsert=True,
    )
    return {**doc, "updated_at": now_utc.isoformat()}


def _job_id_for_user(user_id: str) -> str:
    return f"cron_leadfinder_{user_id}"


def schedule_cron_leadfinder_job(scheduler: Any, user_id: str, config: Dict[str, Any]) -> None:
    """Register or update the user's daily APScheduler CronTrigger job."""
    if not scheduler:
        return
    job_id = _job_id_for_user(str(user_id))
    h24, m = parse_schedule_to_24h(
        config.get("hour", "12"),
        config.get("minute", "05"),
        config.get("period", "AM"),
    )
    iana_tz = parse_iana_timezone(config.get("timezone"))

    async def _scheduled_entry():
        await execute_user_auto_leadfinder(str(user_id), trigger_type="cron")

    scheduler.add_job(
        _scheduled_entry,
        trigger=CronTrigger(hour=h24, minute=m, timezone=iana_tz),
        id=job_id,
        replace_existing=True,
        max_instances=1,
        coalesce=True,
        misfire_grace_time=300,
    )
    logger.info(f"[CRON_LF] Scheduled {job_id} at {h24:02d}:{m:02d} ({iana_tz})")


def remove_cron_leadfinder_job(scheduler: Any, user_id: str) -> None:
    if not scheduler:
        return
    job_id = _job_id_for_user(str(user_id))
    try:
        if scheduler.get_job(job_id):
            scheduler.remove_job(job_id)
            logger.info(f"[CRON_LF] Removed scheduled job {job_id}")
    except Exception as exc:
        logger.debug(f"[CRON_LF] Remove job skipped for {job_id}: {exc}")


async def sync_cron_leadfinder_schedules(scheduler: Any) -> int:
    """Called on startup to re-register all active Cron LeadFinder schedules."""
    db = _raw_db()
    if db is None or not scheduler:
        return 0
    await recover_stale_cron_runs()
    count = 0
    cursor = db["cron_leadfinder_configs"].find({"is_active": True})
    async for cfg in cursor:
        uid = str(cfg.get("user_id") or "")
        if not uid:
            continue
        # Verify user still has cron_leadfinder_access
        u_query = {"_id": ObjectId(uid)} if ObjectId.is_valid(uid) else {"_id": uid}
        u_doc = await db["users"].find_one(u_query, {"cron_leadfinder_access": 1, "role": 1, "is_superuser": 1, "is_platform_admin": 1})
        if not u_doc:
            continue
        is_admin = (
            str(u_doc.get("role", "")).upper() in ("ADMIN", "SUPER_ADMIN")
            or bool(u_doc.get("is_superuser"))
            or bool(u_doc.get("is_platform_admin"))
        )
        if not (is_admin or u_doc.get("cron_leadfinder_access") is True):
            continue
        schedule_cron_leadfinder_job(scheduler, uid, cfg)
        count += 1
    logger.info(f"[CRON_LF] Synced {count} active Cron LeadFinder schedules from DB.")
    return count


def _finalize_running_area_results(
    area_results: List[Dict[str, Any]],
    terminal_status: str,
    ended_at: datetime,
) -> List[Dict[str, Any]]:
    """Ensure no area_results entry remains in RUNNING state once a run ends."""
    ended_iso = ended_at.isoformat()
    for item in area_results:
        if item.get("status") == "RUNNING":
            item["status"] = terminal_status
            if not item.get("completed_at"):
                item["completed_at"] = ended_iso
            if item.get("started_at") and not item.get("duration_seconds"):
                try:
                    st_dt = datetime.fromisoformat(str(item["started_at"]))
                    if st_dt.tzinfo is None:
                        st_dt = st_dt.replace(tzinfo=timezone.utc)
                    item["duration_seconds"] = max(0, int((ended_at - st_dt).total_seconds()))
                except Exception:
                    pass
    return area_results


async def recover_stale_cron_runs() -> None:
    """Mark any leftover RUNNING runs and their RUNNING areas as STOPPED after a server restart."""
    db = _raw_db()
    if db is None:
        return
    now_utc = datetime.now(timezone.utc)
    now_iso = now_utc.isoformat()
    await db["cron_leadfinder_runs"].update_many(
        {"status": "RUNNING"},
        {"$set": {
            "status": "STOPPED",
            "error": "Interrupted by server restart",
            "completed_at": now_utc,
            "updated_at": now_utc,
            "area_results.$[runningArea].status": "STOPPED",
            "area_results.$[runningArea].completed_at": now_iso,
        }},
        array_filters=[{"runningArea.status": "RUNNING"}],
    )
    await db["cron_leadfinder_runs"].update_many(
        {"status": {"$ne": "RUNNING"}, "area_results.status": "RUNNING"},
        {"$set": {
            "updated_at": now_utc,
            "area_results.$[runningArea].status": "STOPPED",
            "area_results.$[runningArea].completed_at": now_iso,
        }},
        array_filters=[{"runningArea.status": "RUNNING"}],
    )


def compute_next_area_cursor(
    all_raw: List[str],
    area_name: str,
    area_status: str,
    fallback_idx: int = 0,
) -> int:
    """
    Compute the next `area_cursor_index` in `all_raw` after processing `area_name`:
    - If the area was STOPPED mid-run, keep cursor on `area_name` so Resume retries it.
    - Otherwise (COMPLETED/EXHAUSTED/FAILED), advance to the next area in `all_raw`.
    """
    total = max(1, len(all_raw))
    raw_idx: Optional[int] = None
    target_cf = (area_name or "").strip().casefold()
    for i, item in enumerate(all_raw):
        if (item or "").strip().casefold() == target_cf:
            raw_idx = i
            break
    if raw_idx is None:
        raw_idx = fallback_idx % total
    if str(area_status or "").upper() == "STOPPED":
        return raw_idx % total
    return (raw_idx + 1) % total


async def _build_ordered_areas(config: Dict[str, Any], stored_areas_doc: Optional[Dict[str, Any]]) -> List[str]:
    """Resolve user's active area list, rotating from area_cursor_index and placing exhausted areas last."""
    raw_areas: List[str] = list((stored_areas_doc or {}).get("areas") or [])
    if not raw_areas:
        return []

    selected = config.get("selected_areas")
    if isinstance(selected, list) and len(selected) > 0:
        selected_set = {a.strip().casefold() for a in selected if a and a.strip()}
        raw_areas = [a for a in raw_areas if a.strip().casefold() in selected_set]

    if not raw_areas:
        return []

    cursor_idx = int(config.get("area_cursor_index", 0) or 0) % len(raw_areas)
    rotated = raw_areas[cursor_idx:] + raw_areas[:cursor_idx]

    exhausted_set = {a.strip().casefold() for a in (config.get("exhausted_areas") or []) if a}
    fresh = [a for a in rotated if a.strip().casefold() not in exhausted_set]
    exhausted = [a for a in rotated if a.strip().casefold() in exhausted_set]
    return fresh + exhausted


async def start_user_auto_leadfinder_run(user_id: str, trigger_type: str = "manual") -> Dict[str, Any]:
    """Start an area-wise Auto LeadFinder run in the background if not already running."""
    uid = str(user_id)
    existing_task = _active_run_tasks.get(uid)
    if existing_task and not existing_task.done():
        stop_evt = _active_stop_events.get(uid)
        if stop_evt and stop_evt.is_set():
            # Previous run is actively winding down after Stop; wait briefly for cleanup
            try:
                await asyncio.wait_for(asyncio.shield(existing_task), timeout=10.0)
            except Exception:
                return {"status": "already_running", "message": "Previous run is still stopping. Please try again in a few seconds."}
        else:
            return {"status": "already_running", "message": "Auto LeadFinder is already running."}

    db = _raw_db()
    if db is not None:
        active_doc = await db["cron_leadfinder_runs"].find_one({"user_id": uid, "status": "RUNNING"})
        if active_doc:
            return {"status": "already_running", "run_id": active_doc.get("run_id"), "message": "Auto LeadFinder is already running."}

    task = asyncio.create_task(execute_user_auto_leadfinder(uid, trigger_type=trigger_type))
    _active_run_tasks[uid] = task
    return {"status": "started", "message": "Area-wise Auto LeadFinder started."}


async def stop_user_auto_leadfinder(user_id: str) -> Dict[str, Any]:
    """Force-stop any active or orphaned Auto LeadFinder run and its child SearchService jobs."""
    uid = str(user_id)
    evt = _active_stop_events.get(uid)
    if evt:
        evt.set()

    job_ids_to_stop: Set[str] = set(_active_job_ids.get(uid) or ())
    db = _raw_db()
    now_utc = datetime.now(timezone.utc)

    if db is not None:
        # Also discover any RUNNING job_ids persisted in MongoDB (handles server restarts / multi-worker)
        try:
            async for run_doc in db["cron_leadfinder_runs"].find(
                {"user_id": uid, "status": "RUNNING"},
                {"area_results": 1},
            ):
                for ar in run_doc.get("area_results") or []:
                    if isinstance(ar, dict) and ar.get("job_id") and str(ar.get("status") or "").upper() == "RUNNING":
                        job_ids_to_stop.add(str(ar["job_id"]))
        except Exception as exc:
            logger.warning(f"[CRON_LF] Failed scanning cron_leadfinder_runs for stop: {exc}")

        try:
            async for sj in db["search_jobs"].find(
                {
                    "user_id": uid,
                    "provider": "Auto LeadFinder",
                    "status": {"$in": ["RUNNING", "QUEUED", "PENDING"]},
                },
                {"_id": 1},
            ):
                job_ids_to_stop.add(str(sj["_id"]))
        except Exception as exc:
            logger.warning(f"[CRON_LF] Failed scanning search_jobs for stop: {exc}")

    search_api = SearchEngineAPI()
    for current_job_id in job_ids_to_stop:
        try:
            await search_api.stop_job(current_job_id)
        except Exception as exc:
            logger.warning(f"[CRON_LF] Failed stopping child job {current_job_id}: {exc}")

    # Cancel the orchestrator asyncio task if still running in this worker
    run_task = _active_run_tasks.get(uid)
    if run_task and not run_task.done():
        run_task.cancel()

    if db is not None:
        try:
            await db["search_jobs"].update_many(
                {
                    "user_id": uid,
                    "provider": "Auto LeadFinder",
                    "status": {"$in": ["RUNNING", "QUEUED", "PENDING"]},
                },
                {"$set": {
                    "status": "STOPPED",
                    "current_step": "Search Stopped by User",
                    "completed_at": now_utc,
                    "updated_at": now_utc,
                }},
            )
        except Exception as exc:
            logger.warning(f"[CRON_LF] Failed force-stopping search_jobs in DB: {exc}")

        # Mark any RUNNING area_results entries STOPPED first, then mark the run document STOPPED
        try:
            await db["cron_leadfinder_runs"].update_many(
                {"user_id": uid, "status": "RUNNING", "area_results.status": "RUNNING"},
                {"$set": {
                    "area_results.$[runningArea].status": "STOPPED",
                    "area_results.$[runningArea].completed_at": now_utc.isoformat(),
                }},
                array_filters=[{"runningArea.status": "RUNNING"}],
            )
        except Exception as exc:
            logger.warning(f"[CRON_LF] Failed updating area_results on stop: {exc}")

        await db["cron_leadfinder_runs"].update_many(
            {"user_id": uid, "status": "RUNNING"},
            {"$set": {
                "status": "STOPPED",
                "completed_at": now_utc,
                "updated_at": now_utc,
            }},
        )

    return {"status": "stopped", "message": "Auto LeadFinder stopped."}


async def execute_user_auto_leadfinder(user_id: str, trigger_type: str = "manual") -> Dict[str, Any]:
    """
    Core Area-Wise & City-Wise Auto LeadFinder Orchestrator:
    - Loads user config, city queue, and discovered areas
    - Enforces timezone-aware daily_limit & available credits
    - Iterates area-by-area and keyword-by-keyword using SearchService.execute_job()
    - Automatically advances to the next pending city once all areas of the current city complete
    """
    uid = str(user_id)
    db = _raw_db()
    if db is None:
        return {"status": "failed", "error": "Database unavailable"}

    config = await get_user_cron_config(uid)
    if not config:
        return {"status": "failed", "error": "Cron LeadFinder configuration not found."}

    if trigger_type == "cron" and not config.get("is_active", False):
        return {"status": "skipped", "message": "Schedule is paused."}

    keywords = normalize_keywords(config.get("keyword"), config.get("keywords"))
    if not keywords:
        return {"status": "failed", "error": "No target keywords configured."}

    tz_label = config.get("timezone", "Asia/Kolkata (IST)")
    daily_limit = max(1, int(config.get("daily_limit", 500) or 500))
    today_collected = await get_user_daily_auto_leads_count(db, uid, tz_label)
    remaining_daily = max(0, daily_limit - today_collected)

    if remaining_daily <= 0:
        return {"status": "completed", "message": f"Daily limit already reached ({today_collected}/{daily_limit})."}

    city_queue = normalize_city_queue(
        config.get("city_queue"),
        config.get("city"),
        rotate_to_initial=not bool(config.get("city_queue")),
    )
    if not city_queue:
        return {"status": "failed", "error": "No target city configured."}

    city_progress: Dict[str, Dict[str, Any]] = dict(config.get("city_progress") or {})
    if not city_progress:
        city_progress = init_city_progress(city_queue)

    current_city = find_next_actionable_city(city_queue, city_progress, preferred_city=config.get("city"))
    if not current_city:
        return {"status": "completed", "message": "All cities and areas in the queue have been processed."}

    stored_areas = await get_user_stored_areas(uid)
    initial_areas: List[str] = []
    if stored_areas and _city_key(stored_areas.get("city")) == _city_key(current_city):
        initial_areas = await _build_ordered_areas(config, stored_areas)

    run_id = str(uuid.uuid4())
    now_utc = datetime.now(timezone.utc)
    stop_event = asyncio.Event()
    _active_stop_events[uid] = stop_event

    area_results: List[Dict[str, Any]] = [
        {
            "area": a,
            "status": "PENDING",
            "leads_saved": 0,
            "job_id": None,
            "keyword": None,
            "started_at": None,
            "completed_at": None,
            "duration_seconds": 0,
        }
        for a in initial_areas
    ]

    run_doc = {
        "run_id": run_id,
        "user_id": uid,
        "trigger_type": trigger_type,
        "status": "RUNNING",
        "city": current_city,
        "keywords": keywords,
        "target_cap": config.get("target_cap", "ALL"),
        "daily_limit": daily_limit,
        "initial_today_collected": today_collected,
        "leads_collected": 0,
        "current_area": initial_areas[0] if initial_areas else None,
        "current_keyword": keywords[0],
        "total_areas": len(initial_areas),
        "completed_areas": 0,
        "area_results": area_results,
        "started_at": now_utc,
        "updated_at": now_utc,
        "completed_at": None,
        "error": None,
    }
    await db["cron_leadfinder_runs"].insert_one(run_doc)

    search_api = SearchEngineAPI()
    search_service = SearchService()
    run_leads_collected = 0
    final_status = "COMPLETED"
    final_error: Optional[str] = None
    user_email = str(config.get("user_email") or "")

    try:
        from app.services.credit_service import FEATURE_LEAD_SEARCH
        from app.services.credit_pricing_service import validate_credits_for_feature

        _active_job_ids[uid] = set()
        state_lock = asyncio.Lock()

        while not stop_event.is_set() and current_city is not None:
            today_now = await get_user_daily_auto_leads_count(db, uid, tz_label)
            remaining_daily = max(0, daily_limit - today_now)
            if remaining_daily <= 0:
                break

            c_key = _city_key(current_city)
            if c_key not in city_progress:
                city_progress[c_key] = {
                    "city": current_city,
                    "order": len(city_progress) + 1,
                    "status": "Pending",
                    "total_areas": 0,
                    "completed_areas_list": [],
                    "failed_areas_list": [],
                    "leads_collected": 0,
                    "error": None,
                    "started_at": None,
                    "completed_at": None,
                }

            city_entry = city_progress[c_key]
            city_entry["status"] = "In Progress"
            if not city_entry.get("started_at"):
                city_entry["started_at"] = datetime.now(timezone.utc).isoformat()
            city_entry["error"] = None

            # Ensure config.city points to current_city
            if _city_key(config.get("city")) != c_key:
                config["city"] = current_city
                config["area_cursor_index"] = 0
                config["exhausted_areas"] = []
                config["selected_areas"] = None

            await db["cron_leadfinder_configs"].update_one(
                {"user_id": uid},
                {"$set": {
                    "city": current_city,
                    "city_queue": city_queue,
                    "city_progress": city_progress,
                    "area_cursor_index": int(config.get("area_cursor_index", 0) or 0),
                    "exhausted_areas": list(config.get("exhausted_areas") or []),
                    "selected_areas": config.get("selected_areas"),
                    "updated_at": datetime.now(timezone.utc),
                }},
            )

            # Fetch areas for current_city if not already stored for this city
            stored_areas = await get_user_stored_areas(uid)
            if not stored_areas or _city_key(stored_areas.get("city")) != c_key or not stored_areas.get("areas"):
                await db["cron_leadfinder_runs"].update_one(
                    {"run_id": run_id},
                    {"$set": {
                        "city": current_city,
                        "current_area": f"Discovering areas for {current_city}...",
                        "current_step": f"Discovering areas for {current_city}...",
                        "updated_at": datetime.now(timezone.utc),
                    }},
                )
                try:
                    stored_areas = await asyncio.wait_for(
                        discover_and_store_user_areas(
                            user_id=uid,
                            user_email=user_email,
                            country=str(config.get("country") or config.get("country_code") or ""),
                            country_code=str(config.get("country_code") or ""),
                            state=str(config.get("state") or config.get("state_code") or ""),
                            state_code=str(config.get("state_code") or ""),
                            city=current_city,
                        ),
                        timeout=150.0,
                    )
                except Exception as disc_exc:
                    err_msg = re.sub(r"\bgemini\b", "Opti Scrapper", str(disc_exc) or "", flags=re.IGNORECASE).strip()
                    logger.error(f"[CRON_LF] Area discovery failed for city '{current_city}': {err_msg}")
                    city_entry["status"] = "Failed"
                    city_entry["error"] = err_msg or f"Failed to discover areas for {current_city}."
                    city_entry["completed_at"] = datetime.now(timezone.utc).isoformat()
                    next_city = find_next_pending_city(city_queue, city_progress, after_city=current_city)
                    if next_city:
                        config["city"] = next_city
                        config["area_cursor_index"] = 0
                        config["exhausted_areas"] = []
                        config["selected_areas"] = None
                    await db["cron_leadfinder_configs"].update_one(
                        {"user_id": uid},
                        {"$set": {
                            "city": config.get("city", current_city),
                            "city_progress": city_progress,
                            "area_cursor_index": 0,
                            "exhausted_areas": [],
                            "selected_areas": None,
                            "updated_at": datetime.now(timezone.utc),
                        }},
                    )
                    current_city = next_city
                    continue

            all_city_areas = list((stored_areas or {}).get("areas") or [])
            selected = config.get("selected_areas")
            if isinstance(selected, list) and len(selected) > 0:
                selected_set = {a.strip().casefold() for a in selected if a and a.strip()}
                all_city_areas = [a for a in all_city_areas if a.strip().casefold() in selected_set]

            if not all_city_areas:
                logger.warning(f"[CRON_LF] Empty area list for city '{current_city}'; marking Failed and advancing.")
                city_entry["status"] = "Failed"
                city_entry["error"] = f"No areas found for {current_city}."
                city_entry["completed_at"] = datetime.now(timezone.utc).isoformat()
                next_city = find_next_pending_city(city_queue, city_progress, after_city=current_city)
                if next_city:
                    config["city"] = next_city
                    config["area_cursor_index"] = 0
                    config["exhausted_areas"] = []
                    config["selected_areas"] = None
                await db["cron_leadfinder_configs"].update_one(
                    {"user_id": uid},
                    {"$set": {
                        "city": config.get("city", current_city),
                        "city_progress": city_progress,
                        "area_cursor_index": 0,
                        "exhausted_areas": [],
                        "selected_areas": None,
                        "updated_at": datetime.now(timezone.utc),
                    }},
                )
                current_city = next_city
                continue

            city_entry["total_areas"] = len(all_city_areas)
            already_completed_cf = {
                a.strip().casefold() for a in (city_entry.get("completed_areas_list") or []) if a
            }
            ordered_areas = [
                a for a in await _build_ordered_areas(config, stored_areas)
                if a.strip().casefold() not in already_completed_cf
            ]

            if not ordered_areas:
                # All required areas for this city were already completed
                failed_cf = {a.strip().casefold() for a in (city_entry.get("failed_areas_list") or []) if a}
                if not failed_cf:
                    city_entry["status"] = "Completed"
                    city_entry["completed_at"] = datetime.now(timezone.utc).isoformat()
                else:
                    city_entry["status"] = "Failed"
                    city_entry["error"] = f"{len(failed_cf)} area(s) failed in {current_city}."
                next_city = find_next_pending_city(city_queue, city_progress, after_city=current_city)
                if next_city:
                    config["city"] = next_city
                    config["area_cursor_index"] = 0
                    config["exhausted_areas"] = []
                    config["selected_areas"] = None
                await db["cron_leadfinder_configs"].update_one(
                    {"user_id": uid},
                    {"$set": {
                        "city": config.get("city", current_city),
                        "city_progress": city_progress,
                        "area_cursor_index": 0,
                        "exhausted_areas": [],
                        "selected_areas": None,
                        "updated_at": datetime.now(timezone.utc),
                    }},
                )
                current_city = next_city
                continue

            exhausted_set = {a.strip().casefold() for a in (config.get("exhausted_areas") or []) if a}
            area_results = [
                {
                    "area": a,
                    "status": "PENDING",
                    "leads_saved": 0,
                    "job_id": None,
                    "keyword": None,
                    "started_at": None,
                    "completed_at": None,
                    "duration_seconds": 0,
                }
                for a in ordered_areas
            ]
            await db["cron_leadfinder_configs"].update_one(
                {"user_id": uid},
                {"$set": {"city_progress": city_progress, "updated_at": datetime.now(timezone.utc)}},
            )
            await db["cron_leadfinder_runs"].update_one(
                {"run_id": run_id},
                {"$set": {
                    "city": current_city,
                    "current_area": ordered_areas[0],
                    "current_step": None,
                    "total_areas": len(ordered_areas),
                    "completed_areas": 0,
                    "area_results": area_results,
                    "updated_at": datetime.now(timezone.utc),
                }},
            )

            next_idx_box = [0]
            completed_count_box = [0]
            active_areas_set: Set[str] = set()
            worker_count = max(1, min(AREA_PARALLEL_CONCURRENCY, len(ordered_areas)))

            async def _area_worker(worker_num: int) -> None:
                nonlocal run_leads_collected, final_status, final_error

                while not stop_event.is_set():
                    async with state_lock:
                        if stop_event.is_set() or next_idx_box[0] >= len(ordered_areas):
                            return

                        today_now = await get_user_daily_auto_leads_count(db, uid, tz_label)
                        remaining_daily = max(0, daily_limit - today_now)
                        if remaining_daily <= 0:
                            return

                        # Credit check before claiming next area
                        try:
                            await validate_credits_for_feature(db, user_id=uid, feature_key=FEATURE_LEAD_SEARCH, quantity=1)
                        except Exception as cred_err:
                            final_status = "STOPPED"
                            final_error = f"Stopped due to credit/access limit: {cred_err}"
                            stop_event.set()
                            return

                        idx = next_idx_box[0]
                        next_idx_box[0] += 1
                        area_name = ordered_areas[idx]

                        # Split remaining daily leads dynamically across active parallel slots
                        active_slots = max(1, min(worker_count, len(ordered_areas) - idx))
                        area_target = compute_area_quota(remaining_daily, active_slots)
                        area_started_at = datetime.now(timezone.utc)
                        area_results[idx]["status"] = "RUNNING"
                        area_results[idx]["started_at"] = area_started_at.isoformat()
                        active_areas_set.add(area_name)

                        await db["cron_leadfinder_runs"].update_one(
                            {"run_id": run_id},
                            {"$set": {
                                "city": current_city,
                                "current_area": ", ".join(sorted(active_areas_set)),
                                "active_areas": sorted(active_areas_set),
                                "area_results": area_results,
                                "updated_at": datetime.now(timezone.utc),
                            }},
                        )

                    area_saved_total = 0
                    area_deadline = asyncio.get_running_loop().time() + AREA_MAX_DURATION_SECONDS
                    area_timed_out = False

                    for kw in keywords:
                        if stop_event.is_set() or area_saved_total >= area_target:
                            break

                        seconds_left = area_deadline - asyncio.get_running_loop().time()
                        if seconds_left <= 1.0:
                            area_timed_out = True
                            break

                        today_now = await get_user_daily_auto_leads_count(db, uid, tz_label)
                        remaining_daily = max(0, daily_limit - today_now)
                        if remaining_daily <= 0:
                            break

                        per_kw_limit = min(remaining_daily, area_target - area_saved_total)
                        if per_kw_limit <= 0:
                            break

                        job_id = await search_api.progress.create_job(
                            keyword=kw,
                            area=area_name,
                            city=current_city,
                            state=config.get("state", ""),
                            country=config.get("country", ""),
                            limit=per_kw_limit,
                            provider="Auto LeadFinder",
                            user_id=uid,
                            exhaustive=True,
                            grid_size=2,
                            target_cap=config.get("target_cap", "ALL"),
                            auto_resume=False,
                        )
                        _active_job_ids.setdefault(uid, set()).add(job_id)

                        async with state_lock:
                            area_results[idx]["keyword"] = kw
                            area_results[idx]["job_id"] = job_id
                            await db["cron_leadfinder_runs"].update_one(
                                {"run_id": run_id},
                                {"$set": {
                                    "current_keyword": kw,
                                    "area_results": area_results,
                                    "updated_at": datetime.now(timezone.utc),
                                }},
                            )

                        try:
                            await asyncio.wait_for(
                                search_service.execute_job(
                                    job_id=job_id,
                                    keyword=kw,
                                    area=area_name,
                                    city=current_city,
                                    state=config.get("state", ""),
                                    country=config.get("country", ""),
                                    limit=per_kw_limit,
                                    provider="Auto LeadFinder",
                                    user_id=uid,
                                    exhaustive=True,
                                    grid_size=2,
                                    target_cap=config.get("target_cap", "ALL"),
                                    max_consecutive_zero_queries=2,
                                    max_consecutive_skipped=15,
                                    auto_resume=False,
                                    area_focused=True,
                                ),
                                timeout=seconds_left,
                            )
                        except asyncio.TimeoutError:
                            area_timed_out = True
                            logger.info(
                                f"[CRON_LF] 10-minute window expired for area '{area_name}' (job {job_id}); stopping area cleanly and advancing."
                            )
                            try:
                                await search_api.stop_job(job_id)
                            except Exception as stop_exc:
                                logger.warning(f"[CRON_LF] Failed stopping timed-out job {job_id}: {stop_exc}")
                            try:
                                from app.core.browser import shared_browser_manager
                                from app.core.config import settings as _app_settings
                                max_conc = max(1, int(_app_settings.BROWSER_MAX_CONCURRENCY))
                                if shared_browser_manager.semaphore._value >= max_conc:
                                    await shared_browser_manager.restart()
                            except Exception as restart_exc:
                                logger.warning(f"[CRON_LF] Shared browser restart skipped after timeout: {restart_exc}")
                        except Exception as job_exc:
                            err_str = str(job_exc)
                            if "RATE_LIMIT_DETECTED" in err_str:
                                async with state_lock:
                                    final_status = "FAILED"
                                    final_error = err_str
                                    area_results[idx]["status"] = "FAILED"
                                    stop_event.set()
                                break
                            logger.warning(f"[CRON_LF] Area '{area_name}' keyword '{kw}' error: {err_str}")
                        finally:
                            _active_job_ids.get(uid, set()).discard(job_id)

                        saved_for_job = await db["leads"].count_documents({"source_job_id": job_id})
                        area_saved_total += int(saved_for_job)
                        async with state_lock:
                            run_leads_collected += int(saved_for_job)

                        if not stop_event.is_set() and not area_timed_out and int(saved_for_job) == 0:
                            try:
                                j_oid = ObjectId(job_id) if ObjectId.is_valid(str(job_id)) else job_id
                                await db["search_jobs"].update_one(
                                    {"_id": j_oid},
                                    {"$set": {
                                        "status": "LEADS_NOT_AVAILABLE",
                                        "current_step": "Leads Are Not Available",
                                        "updated_at": datetime.now(timezone.utc),
                                    }},
                                )
                            except Exception as sj_exc:
                                logger.warning(f"[CRON_LF] Failed updating search_jobs status for {job_id}: {sj_exc}")

                        if area_timed_out:
                            break

                    area_ended_at = datetime.now(timezone.utc)
                    async with state_lock:
                        area_results[idx]["completed_at"] = area_ended_at.isoformat()
                        area_results[idx]["duration_seconds"] = int((area_ended_at - area_started_at).total_seconds())

                        if area_results[idx]["status"] == "RUNNING":
                            if stop_event.is_set():
                                area_results[idx]["status"] = "STOPPED"
                                if final_status == "COMPLETED":
                                    final_status = "STOPPED"
                            elif area_timed_out:
                                area_results[idx]["status"] = "COMPLETED"
                            elif area_saved_total == 0:
                                area_results[idx]["status"] = "Leads Are Not Available"
                                exhausted_set.add(area_name.strip().casefold())
                            else:
                                area_results[idx]["status"] = "COMPLETED"
                        area_results[idx]["leads_saved"] = area_saved_total
                        active_areas_set.discard(area_name)
                        completed_count_box[0] += 1

                        area_st = area_results[idx]["status"]
                        if area_st in ("COMPLETED", "Leads Are Not Available"):
                            comp_list = list(city_entry.get("completed_areas_list") or [])
                            if area_name.strip().casefold() not in {x.strip().casefold() for x in comp_list}:
                                comp_list.append(area_name)
                            city_entry["completed_areas_list"] = comp_list
                            city_entry["leads_collected"] = int(city_entry.get("leads_collected") or 0) + area_saved_total
                        elif area_st == "FAILED":
                            fail_list = list(city_entry.get("failed_areas_list") or [])
                            if area_name.strip().casefold() not in {x.strip().casefold() for x in fail_list}:
                                fail_list.append(area_name)
                            city_entry["failed_areas_list"] = fail_list

                        all_raw = list((stored_areas or {}).get("areas") or [])
                        next_cursor = compute_next_area_cursor(
                            all_raw=all_raw,
                            area_name=area_name,
                            area_status=area_st,
                            fallback_idx=idx,
                        )
                        await db["cron_leadfinder_configs"].update_one(
                            {"user_id": uid},
                            {"$set": {
                                "area_cursor_index": next_cursor,
                                "exhausted_areas": list(exhausted_set),
                                "city_progress": city_progress,
                                "updated_at": datetime.now(timezone.utc),
                            }},
                        )

                        await db["cron_leadfinder_runs"].update_one(
                            {"run_id": run_id},
                            {"$set": {
                                "current_area": ", ".join(sorted(active_areas_set)) if active_areas_set else None,
                                "active_areas": sorted(active_areas_set),
                                "leads_collected": run_leads_collected,
                                "completed_areas": completed_count_box[0],
                                "area_results": area_results,
                                "updated_at": datetime.now(timezone.utc),
                            }},
                        )

                    if stop_event.is_set():
                        return

                    await asyncio.sleep(random.uniform(0.8, 1.5))

            await asyncio.gather(*[_area_worker(w) for w in range(worker_count)])

            if stop_event.is_set() or final_status == "FAILED":
                if final_status == "FAILED":
                    city_entry["status"] = "Failed"
                    city_entry["error"] = final_error
                    await db["cron_leadfinder_configs"].update_one(
                        {"user_id": uid},
                        {"$set": {"city_progress": city_progress, "updated_at": datetime.now(timezone.utc)}},
                    )
                break

            completed_cf = {a.strip().casefold() for a in (city_entry.get("completed_areas_list") or []) if a}
            failed_cf = {a.strip().casefold() for a in (city_entry.get("failed_areas_list") or []) if a}
            all_done = all(a.strip().casefold() in completed_cf for a in all_city_areas) and len(failed_cf) == 0

            today_now = await get_user_daily_auto_leads_count(db, uid, tz_label)
            remaining_daily = max(0, daily_limit - today_now)

            if all_done:
                city_entry["status"] = "Completed"
                city_entry["completed_at"] = datetime.now(timezone.utc).isoformat()
                next_city = find_next_pending_city(city_queue, city_progress, after_city=current_city)
                if next_city:
                    config["city"] = next_city
                    config["area_cursor_index"] = 0
                    config["exhausted_areas"] = []
                    config["selected_areas"] = None
                    await db["cron_leadfinder_configs"].update_one(
                        {"user_id": uid},
                        {"$set": {
                            "city": next_city,
                            "city_progress": city_progress,
                            "area_cursor_index": 0,
                            "exhausted_areas": [],
                            "selected_areas": None,
                            "updated_at": datetime.now(timezone.utc),
                        }},
                    )
                    logger.info(f"[CRON_LF] City '{current_city}' completed. Advancing to next city '{next_city}'.")
                    if remaining_daily <= 0:
                        break
                    current_city = next_city
                else:
                    await db["cron_leadfinder_configs"].update_one(
                        {"user_id": uid},
                        {"$set": {"city_progress": city_progress, "updated_at": datetime.now(timezone.utc)}},
                    )
                    logger.info(f"[CRON_LF] City '{current_city}' completed. All cities in queue finished.")
                    break
            elif failed_cf:
                city_entry["status"] = "Failed"
                city_entry["error"] = f"{len(failed_cf)} area(s) failed in {current_city}."
                next_city = find_next_pending_city(city_queue, city_progress, after_city=current_city)
                if next_city and remaining_daily > 0:
                    config["city"] = next_city
                    config["area_cursor_index"] = 0
                    config["exhausted_areas"] = []
                    config["selected_areas"] = None
                    await db["cron_leadfinder_configs"].update_one(
                        {"user_id": uid},
                        {"$set": {
                            "city": next_city,
                            "city_progress": city_progress,
                            "area_cursor_index": 0,
                            "exhausted_areas": [],
                            "selected_areas": None,
                            "updated_at": datetime.now(timezone.utc),
                        }},
                    )
                    current_city = next_city
                else:
                    await db["cron_leadfinder_configs"].update_one(
                        {"user_id": uid},
                        {"$set": {"city_progress": city_progress, "updated_at": datetime.now(timezone.utc)}},
                    )
                    break
            else:
                # Daily limit reached mid-city; keep In Progress for next run
                await db["cron_leadfinder_configs"].update_one(
                    {"user_id": uid},
                    {"$set": {"city_progress": city_progress, "updated_at": datetime.now(timezone.utc)}},
                )
                break

        # Mark PARTIALLY_COMPLETED only if daily limit not reached AND some cities remain pending/failed
        if final_status == "COMPLETED":
            today_end = await get_user_daily_auto_leads_count(db, uid, tz_label)
            has_remaining_work = any(
                str((city_progress.get(_city_key(c)) or {}).get("status") or "Pending") in ("Pending", "In Progress")
                for c in city_queue
            )
            if today_end < daily_limit and has_remaining_work:
                final_status = "PARTIALLY_COMPLETED"
                logger.warning(
                    f"[CRON_LF] Run {run_id} finished with shortfall: "
                    f"{today_end}/{daily_limit} leads collected today (marked PARTIALLY_COMPLETED)."
                )

    except asyncio.CancelledError:
        final_status = "STOPPED"
        logger.info(f"[CRON_LF] Run {run_id} cancelled by stop request.")
    except Exception as exc:
        final_status = "FAILED"
        final_error = str(exc)
        logger.error(f"[CRON_LF] Run {run_id} failed: {exc}", exc_info=True)
    finally:
        if stop_event.is_set() and final_status not in ("FAILED", "STOPPED"):
            final_status = "STOPPED"
        _active_stop_events.pop(uid, None)
        _active_job_ids.pop(uid, None)
        _active_run_tasks.pop(uid, None)

        end_utc = datetime.now(timezone.utc)
        _finalize_running_area_results(
            area_results,
            "FAILED" if final_status == "FAILED" else "STOPPED",
            end_utc,
        )
        await db["cron_leadfinder_runs"].update_one(
            {"run_id": run_id},
            {"$set": {
                "status": final_status,
                "leads_collected": run_leads_collected,
                "area_results": area_results,
                "error": final_error,
                "completed_at": end_utc,
                "updated_at": end_utc,
            }},
        )

    return {
        "run_id": run_id,
        "status": final_status,
        "leads_collected": run_leads_collected,
        "error": final_error,
    }


def _iso_str(val: Any) -> Optional[str]:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.isoformat()
    return str(val)


def _map_legacy_auto_run_to_cron_record(
    legacy_doc: Dict[str, Any],
    default_keywords: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Map a legacy `auto_leadfinder_runs` document (read-only) to CronRunRecord shape."""
    area_results: List[Dict[str, Any]] = []
    for loc in legacy_doc.get("localities_processed") or []:
        if not isinstance(loc, dict):
            continue
        raw_st = str(loc.get("status") or "COMPLETED").upper()
        mapped_st = "EXHAUSTED" if raw_st == "ZERO_LEADS" else ("COMPLETED" if raw_st in ("COMPLETED", "PARTIAL") else raw_st)
        st_iso = _iso_str(loc.get("actual_started_at") or loc.get("started_at"))
        end_iso = _iso_str(loc.get("completed_at"))
        dur_sec = 0
        if st_iso and end_iso:
            try:
                dt1 = datetime.fromisoformat(st_iso.replace("Z", "+00:00"))
                dt2 = datetime.fromisoformat(end_iso.replace("Z", "+00:00"))
                dur_sec = max(0, int((dt2 - dt1).total_seconds()))
            except Exception:
                dur_sec = 0
        area_results.append({
            "area": loc.get("area") or loc.get("locality") or "",
            "status": mapped_st,
            "leads_saved": int(loc.get("leads_collected") or 0),
            "job_id": str(loc["job_id"]) if loc.get("job_id") else None,
            "keyword": legacy_doc.get("current_keyword"),
            "started_at": st_iso,
            "completed_at": end_iso,
            "duration_seconds": dur_sec,
        })

    kw = legacy_doc.get("current_keyword")
    keywords = [kw] if kw else list(default_keywords or [])

    def _safe_len(val: Any) -> int:
        if isinstance(val, int) and not isinstance(val, bool):
            return max(0, val)
        if isinstance(val, (list, tuple, set, dict)):
            return len(val)
        return 0

    total_areas = max(
        len(area_results),
        _safe_len(legacy_doc.get("areas_scheduled")),
        _safe_len(legacy_doc.get("area_queue_items")),
    )
    return {
        "run_id": str(legacy_doc.get("_id") or uuid.uuid4()),
        "trigger_type": str(legacy_doc.get("trigger_type") or "legacy").lower(),
        "status": str(legacy_doc.get("status") or "COMPLETED").upper(),
        "city": str(legacy_doc.get("target_city") or legacy_doc.get("city") or ""),
        "keywords": keywords,
        "daily_limit": int(legacy_doc.get("daily_limit_target") or legacy_doc.get("target_for_this_run") or 500),
        "leads_collected": int(legacy_doc.get("total_collected") or 0),
        "current_area": legacy_doc.get("current_area"),
        "current_keyword": kw,
        "total_areas": total_areas,
        "completed_areas": len(area_results),
        "area_results": area_results,
        "started_at": _iso_str(legacy_doc.get("started_at")),
        "completed_at": _iso_str(legacy_doc.get("completed_at")),
        "error": legacy_doc.get("error_message"),
        "is_legacy": True,
    }


def _map_legacy_search_job_to_cron_record(job_doc: Dict[str, Any]) -> Dict[str, Any]:
    """Map a historical `auto_leadfinder` `search_jobs` document (read-only) to CronRunRecord shape."""
    job_id = str(job_doc.get("_id") or "")
    saved = int(job_doc.get("completed_leads") or 0)
    area_name = str(job_doc.get("area") or job_doc.get("city") or "Area")
    kw = str(job_doc.get("keyword") or "")
    st_iso = _iso_str(job_doc.get("created_at") or job_doc.get("started_at"))
    end_iso = _iso_str(job_doc.get("completed_at") or job_doc.get("updated_at"))
    return {
        "run_id": f"legacy-job-{job_id}",
        "trigger_type": "legacy",
        "status": str(job_doc.get("status") or "COMPLETED").upper(),
        "city": str(job_doc.get("city") or ""),
        "keywords": [kw] if kw else [],
        "daily_limit": int(job_doc.get("limit") or 500),
        "leads_collected": saved,
        "current_area": area_name,
        "current_keyword": kw,
        "total_areas": 1,
        "completed_areas": 1,
        "area_results": [{
            "area": area_name,
            "status": str(job_doc.get("status") or "COMPLETED").upper(),
            "leads_saved": saved,
            "job_id": job_id,
            "keyword": kw,
            "started_at": st_iso,
            "completed_at": end_iso,
            "duration_seconds": int(job_doc.get("duration_seconds") or 0),
        }],
        "started_at": st_iso,
        "completed_at": end_iso,
        "error": job_doc.get("error_message"),
        "is_legacy": True,
    }


def build_city_progression_summary(
    config: Optional[Dict[str, Any]],
    stored_areas: Optional[Dict[str, Any]],
    active_run: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Build city-wise execution progress summary for the Overview dashboard."""
    cfg = config or {}
    raw_city_queue = list(cfg.get("city_queue") or [])
    active_cfg_city = str(cfg.get("city") or "").strip()
    city_queue = normalize_city_queue(
        raw_city_queue,
        active_cfg_city,
        rotate_to_initial=not bool(raw_city_queue),
    )
    city_progress = dict(cfg.get("city_progress") or {})

    stored_city_key = _city_key((stored_areas or {}).get("city"))
    stored_area_list = list((stored_areas or {}).get("areas") or [])
    selected_areas = cfg.get("selected_areas")
    if isinstance(selected_areas, list) and len(selected_areas) > 0:
        selected_cf = {a.strip().casefold() for a in selected_areas if a and a.strip()}
        stored_area_count = len([a for a in stored_area_list if a.strip().casefold() in selected_cf])
    else:
        stored_area_count = len(stored_area_list)

    active_run_city_key = _city_key((active_run or {}).get("city"))

    cities_out: List[Dict[str, Any]] = []
    completed_cities: List[str] = []
    in_progress_city: Optional[str] = None
    first_pending_city: Optional[str] = None
    failed_count = 0

    for idx, city_name in enumerate(city_queue):
        c_key = _city_key(city_name)
        entry = dict(city_progress.get(c_key) or {})
        status = str(entry.get("status") or "Pending")

        total_areas = int(entry.get("total_areas") or 0)
        if total_areas == 0 and c_key == stored_city_key and stored_area_count > 0:
            total_areas = stored_area_count

        completed_areas = len(entry.get("completed_areas_list") or [])
        failed_areas = len(entry.get("failed_areas_list") or [])

        # If actively running on this city, reflect live active_run progress
        if active_run is not None and c_key == active_run_city_key and status != "Completed":
            status = "In Progress"
            live_total = int(active_run.get("total_areas") or 0)
            if total_areas == 0 and live_total > 0:
                total_areas = live_total

        pending_areas = max(0, total_areas - completed_areas - failed_areas)

        if status == "Completed":
            completed_cities.append(city_name)
        elif status == "In Progress" and in_progress_city is None:
            in_progress_city = city_name
        elif status == "Pending" and first_pending_city is None:
            first_pending_city = city_name
        elif status == "Failed":
            failed_count += 1

        cities_out.append({
            "city": city_name,
            "order": idx + 1,
            "status": status,
            "total_areas": total_areas,
            "completed_areas": completed_areas,
            "pending_areas": pending_areas,
            "failed_areas": failed_areas,
            "leads_collected": int(entry.get("leads_collected") or 0),
            "error": entry.get("error"),
            "started_at": _iso_str(entry.get("started_at")),
            "completed_at": _iso_str(entry.get("completed_at")),
        })

    current_city = in_progress_city or (active_cfg_city if active_cfg_city else None)
    if not current_city and cities_out:
        current_city = cities_out[-1]["city"]

    current_status = "Pending"
    if current_city:
        cur_entry = next((c for c in cities_out if _city_key(c["city"]) == _city_key(current_city)), None)
        if cur_entry:
            current_status = cur_entry["status"]

    next_city = find_next_pending_city(city_queue, city_progress, after_city=current_city)
    if not next_city:
        next_city = first_pending_city if first_pending_city and _city_key(first_pending_city) != _city_key(current_city) else None

    pending_cities_count = sum(1 for c in cities_out if c["status"] == "Pending")
    in_progress_cities_count = sum(1 for c in cities_out if c["status"] == "In Progress")
    workflow_completed = (
        len(cities_out) > 0
        and pending_cities_count == 0
        and in_progress_cities_count == 0
        and failed_count == 0
        and all(c["status"] == "Completed" and c["pending_areas"] == 0 for c in cities_out)
    )

    return {
        "country": str(cfg.get("country") or ""),
        "state": str(cfg.get("state") or ""),
        "total_cities": len(cities_out),
        "completed_cities_count": len(completed_cities),
        "in_progress_cities_count": in_progress_cities_count,
        "pending_cities_count": pending_cities_count,
        "failed_cities_count": failed_count,
        "current_city": current_city,
        "current_status": current_status,
        "next_city": next_city,
        "completed_cities": completed_cities,
        "workflow_completed": workflow_completed,
        "cities": cities_out,
    }


async def get_user_cron_monitor(user_id: str) -> Dict[str, Any]:
    """Return live stats, active run details, area queue, and recent run history for a user."""
    uid = str(user_id)
    db = _raw_db()
    config = await get_user_cron_config(uid)
    tz_label = (config or {}).get("timezone", "Asia/Kolkata (IST)")
    daily_limit = int((config or {}).get("daily_limit", 500) or 500)

    today_collected = await get_user_daily_auto_leads_count(db, uid, tz_label) if db is not None else 0
    today_total_leads = await get_user_daily_total_leads_count(db, uid, tz_label) if db is not None else 0
    today_manual_leads = max(0, today_total_leads - today_collected)
    lifetime_leads = await get_user_lifetime_auto_leads_count(db, uid) if db is not None else 0

    active_run = None
    recent_runs: List[Dict[str, Any]] = []
    known_job_ids = set()
    if db is not None:
        from app.services.search_engine.stop import TERMINAL_STATES as _JOB_TERMINAL_STATES

        cursor = db["cron_leadfinder_runs"].find({"user_id": uid}, {"_id": 0}).sort("started_at", -1).limit(15)
        run_idx = 0
        async for doc in cursor:
            is_latest_run = run_idx == 0
            run_idx += 1
            if doc.get("status") == "RUNNING" or (is_latest_run and doc.get("status") in ("STOPPED", "FAILED")):
                # Enrich live leads_saved, current_step & retried Search History job status
                total_live = 0
                now_utc = datetime.now(timezone.utc)
                any_child_active = False
                active_area_names: List[str] = []
                for item in doc.get("area_results") or []:
                    if item.get("job_id") and item.get("status") in ("RUNNING", "STOPPED"):
                        live_cnt = await db["leads"].count_documents({"source_job_id": item["job_id"]})
                        job_doc = None
                        try:
                            j_oid = ObjectId(item["job_id"]) if ObjectId.is_valid(str(item["job_id"])) else item["job_id"]
                            job_doc = await db["search_jobs"].find_one(
                                {"_id": j_oid},
                                {"status": 1, "current_step": 1, "current_stage": 1, "total_found": 1, "completed_leads": 1},
                            )
                        except Exception:
                            job_doc = None
                        item["leads_saved"] = max(
                            int(item.get("leads_saved") or 0),
                            int(live_cnt),
                            int((job_doc or {}).get("completed_leads") or 0),
                        )
                        if job_doc:
                            j_status = str(job_doc.get("status") or "").upper()
                            if j_status and j_status not in _JOB_TERMINAL_STATES:
                                any_child_active = True
                                item["status"] = "RUNNING"
                                item["current_step"] = job_doc.get("current_step")
                                item["discovered"] = int(job_doc.get("total_found") or 0)
                                doc["status"] = "RUNNING"
                                if item.get("area"):
                                    active_area_names.append(str(item["area"]))
                                doc["current_step"] = job_doc.get("current_step")
                                doc["current_stage"] = job_doc.get("current_stage")
                            elif item.get("status") == "STOPPED" and j_status in ("COMPLETED", "PARTIALLY_COMPLETED"):
                                item["status"] = "COMPLETED"
                        if item.get("status") == "RUNNING" and item.get("started_at"):
                            try:
                                st_dt = datetime.fromisoformat(str(item["started_at"]))
                                if st_dt.tzinfo is None:
                                    st_dt = st_dt.replace(tzinfo=timezone.utc)
                                item["duration_seconds"] = max(0, int((now_utc - st_dt).total_seconds()))
                            except Exception:
                                pass
                    total_live += int(item.get("leads_saved") or 0)
                if active_area_names:
                    doc["current_area"] = ", ".join(active_area_names)
                    doc["active_areas"] = active_area_names
                doc["leads_collected"] = max(int(doc.get("leads_collected") or 0), total_live)
                if any_child_active:
                    doc["error"] = None

            for item in doc.get("area_results") or []:
                if item.get("job_id"):
                    known_job_ids.add(str(item["job_id"]))

            for dt_field in ("started_at", "completed_at", "updated_at"):
                if isinstance(doc.get(dt_field), datetime):
                    doc[dt_field] = doc[dt_field].isoformat()
            if doc.get("status") == "RUNNING" and active_run is None:
                active_run = doc
            recent_runs.append(doc)

        # Read-only merge of legacy Auto LeadFinder runs & jobs strictly isolated by user_id
        legacy_settings_kws: List[str] = []
        legacy_settings_doc = await db["auto_leadfinder_settings"].find_one({"user_id": uid})
        if legacy_settings_doc:
            legacy_settings_kws = normalize_keywords(
                legacy_settings_doc.get("keyword"),
                legacy_settings_doc.get("industry_keywords"),
            )
            if not config:
                daily_limit = int(legacy_settings_doc.get("daily_limit") or daily_limit)

        legacy_runs_cursor = db["auto_leadfinder_runs"].find({"user_id": uid}).sort("started_at", -1).limit(15)
        async for l_run in legacy_runs_cursor:
            mapped_run = _map_legacy_auto_run_to_cron_record(l_run, default_keywords=legacy_settings_kws)
            for item in mapped_run.get("area_results") or []:
                if item.get("job_id"):
                    known_job_ids.add(str(item["job_id"]))
            recent_runs.append(mapped_run)

        legacy_jobs_cursor = db["search_jobs"].find(
            {"user_id": uid, "$or": AUTO_LEAD_MATCH_OR}
        ).sort("created_at", -1).limit(20)
        async for l_job in legacy_jobs_cursor:
            jid = str(l_job.get("_id") or "")
            if jid and jid not in known_job_ids:
                recent_runs.append(_map_legacy_search_job_to_cron_record(l_job))

        recent_runs.sort(key=lambda r: str(r.get("started_at") or ""), reverse=True)
        recent_runs = recent_runs[:25]

    stop_requested = bool(_active_stop_events.get(uid) and _active_stop_events[uid].is_set())
    task_alive = uid in _active_run_tasks and not _active_run_tasks[uid].done()
    is_running = active_run is not None or (task_alive and not stop_requested)
    is_active = bool((config or {}).get("is_active", False))

    if active_run is not None:
        today_collected = max(today_collected, int(active_run.get("leads_collected") or 0))
        today_total_leads = max(today_total_leads, today_collected + today_manual_leads)

    # Build upcoming area queue & schedule timing preview
    stored_areas = await get_user_stored_areas(uid)
    ordered_areas = await _build_ordered_areas(config or {}, stored_areas) if config else list((stored_areas or {}).get("areas") or [])
    exhausted_set = {a.strip().casefold() for a in ((config or {}).get("exhausted_areas") or []) if a}

    hour_str = str((config or {}).get("hour", "12")).zfill(2)
    min_str = str((config or {}).get("minute", "05")).zfill(2)
    period_str = str((config or {}).get("period", "AM")).upper()
    schedule_label = f"{hour_str}:{min_str} {period_str} ({tz_label})"

    next_run_at = None
    try:
        from app.main import scheduler as _sched
        job = _sched.get_job(_job_id_for_user(uid)) if _sched else None
        if job and getattr(job, "next_run_time", None):
            next_run_at = job.next_run_time.isoformat()
    except Exception:
        pass

    if not next_run_at:
        try:
            from datetime import timedelta
            h24, m = parse_schedule_to_24h(hour_str, min_str, period_str)
            tz = zoneinfo.ZoneInfo(parse_iana_timezone(tz_label))
            now_local = datetime.now(tz)
            candidate = now_local.replace(hour=h24, minute=m, second=0, microsecond=0)
            if candidate <= now_local:
                candidate = candidate + timedelta(days=1)
            next_run_at = candidate.isoformat()
        except Exception:
            pass

    queued_areas = [
        {
            "area": area_name,
            "order": idx + 1,
            "status": (
                "EXHAUSTED"
                if area_name.strip().casefold() in exhausted_set
                else ("SCHEDULED" if is_active else "QUEUED")
            ),
            "is_next": idx == 0,
        }
        for idx, area_name in enumerate(ordered_areas)
    ]

    return {
        "config": config,
        "is_active": is_active,
        "is_running": is_running,
        "today_collected": today_collected,
        "today_total_leads": today_total_leads,
        "today_manual_leads": today_manual_leads,
        "daily_limit": daily_limit,
        "lifetime_leads": lifetime_leads,
        "schedule_label": schedule_label,
        "next_run_at": next_run_at,
        "starting_area": ordered_areas[0] if ordered_areas else None,
        "queued_areas": queued_areas,
        "city_progression": build_city_progression_summary(config, stored_areas, active_run),
        "active_run": active_run,
        "recent_runs": recent_runs,
    }
