import logging
import asyncio
import time
import re
from datetime import datetime, timezone, timedelta
from typing import Dict, Any, List, Optional
from bson import ObjectId
import zoneinfo

from app.db.database import get_db, db_instance
from app.services.auto_leadfinder_service import (
    TARGET_USER_EMAIL,
    KUTCH_LOCALITIES_CATALOG,
    _get_run_completion_state,
    _resolve_timezone,
    format_clean_location,
    get_raw_database,
    has_auto_leadfinder_user_access,
    is_run_stale,
)

logger = logging.getLogger(__name__)

KOLKATA_TZ = zoneinfo.ZoneInfo("Asia/Kolkata")

# Human-readable metadata and descriptions for all registered scheduled tasks
TASK_METADATA: Dict[str, Dict[str, Any]] = {
    "auto_leadfinder_daily": {
        "title": "Auto LeadFinder Daily Scraping",
        "description": "Systematic locality scraping across Kutch City & District for Tour Guide & Tourism leads",
        "category": "Lead Scraping Automation",
        "frequency": "Every Night at 12:00 AM (Midnight)",
        "timezone": "Asia/Kolkata (IST)",
        "target": "500 Unique Fresh Leads",
        "priority": "HIGH",
        "icon": "Compass"
    },
    "daily_aggregate": {
        "title": "Daily Analytics & Aggregates Snapshot",
        "description": "Consolidates daily system metrics, lead volumes, conversion KPIs, and platform aggregates",
        "category": "Intelligence & Analytics",
        "frequency": "Every Night at 12:00 AM",
        "timezone": "UTC",
        "target": "System KPI Snapshot",
        "priority": "MEDIUM",
        "icon": "TrendingUp"
    },
    "daily_cleanup": {
        "title": "Database Maintenance & Temp Cleanup",
        "description": "Prunes expired session tokens, cleans temporary cache files, and optimizes collection indexes",
        "category": "System Maintenance",
        "frequency": "Every Day at 01:00 AM",
        "timezone": "UTC",
        "target": "Storage Optimization",
        "priority": "LOW",
        "icon": "Trash2"
    },
    "emit_heartbeat": {
        "title": "Main Scheduler Telemetry Heartbeat",
        "description": "Broadcasts health ping to supervisor and verifies active background worker connectivity",
        "category": "Health & Telemetry",
        "frequency": "Every 30 Seconds",
        "timezone": "Real-Time Interval",
        "target": "Health Telemetry",
        "priority": "LOW",
        "icon": "Activity"
    }
}


def format_duration(seconds: float) -> str:
    """Format duration in seconds into human-readable string (e.g. '2m 14s')."""
    if seconds < 1:
        return f"{int(seconds * 1000)}ms"
    if seconds < 60:
        return f"{seconds:.1f}s"
    minutes = int(seconds // 60)
    rem_seconds = int(seconds % 60)
    if minutes < 60:
        return f"{minutes}m {rem_seconds}s"
    hours = int(minutes // 60)
    rem_minutes = int(minutes % 60)
    return f"{hours}h {rem_minutes}m"


def format_relative_time(target_dt: datetime) -> str:
    """Calculate relative countdown string (e.g. 'in 13 hours 45 mins' or '5 mins ago')."""
    now = datetime.now(timezone.utc)
    if target_dt.tzinfo is None:
        target_dt = target_dt.replace(tzinfo=timezone.utc)
    
    diff_seconds = (target_dt - now).total_seconds()
    if diff_seconds > 0:
        # Future
        mins = int(diff_seconds // 60)
        if mins < 1:
            return "in a few seconds"
        if mins < 60:
            return f"in {mins} min{'s' if mins > 1 else ''}"
        hours = int(mins // 60)
        rem_mins = mins % 60
        if hours < 24:
            return f"in {hours}h {rem_mins}m"
        days = int(hours // 24)
        return f"in {days} day{'s' if days > 1 else ''}"
    else:
        # Past
        past_secs = abs(diff_seconds)
        mins = int(past_secs // 60)
        if mins < 1:
            return "just now"
        if mins < 60:
            return f"{mins} min{'s' if mins > 1 else ''} ago"
        hours = int(mins // 60)
        rem_mins = mins % 60
        if hours < 24:
            return f"{hours}h {rem_mins}m ago"
        days = int(hours // 24)
        return f"{days} day{'s' if days > 1 else ''} ago"


async def track_task_start(job_id: str, job_name: Optional[str] = None):
    """Called immediately when a scheduled task begins execution."""
    db = get_raw_database()
    if db is None:
        return
    
    now_utc = datetime.now(timezone.utc)
    try:
        await db["scheduled_tasks_state"].update_one(
            {"task_id": job_id},
            {"$set": {
                "task_id": job_id,
                "task_name": job_name or job_id,
                "status": "RUNNING",
                "current_started_at": now_utc,
                "updated_at": now_utc
            }},
            upsert=True
        )
    except Exception as e:
        logger.warning(f"[TASK_TRACKER] Failed to record task start for {job_id}: {e}")


async def track_task_success(job_id: str, duration: float, result_details: Optional[str] = None, job_name: Optional[str] = None):
    """Called immediately when a scheduled task completes successfully."""
    db = get_raw_database()
    if db is None:
        return
    
    now_utc = datetime.now(timezone.utc)
    res_str = result_details or "Completed successfully"
    try:
        # Update current state
        state_doc = await db["scheduled_tasks_state"].find_one({"task_id": job_id})
        started_at = state_doc.get("current_started_at") if state_doc else (now_utc - timedelta(seconds=duration))

        await db["scheduled_tasks_state"].update_one(
            {"task_id": job_id},
            {"$set": {
                "task_id": job_id,
                "task_name": job_name or job_id,
                "status": "COMPLETED",
                "last_execution_at": started_at,
                "last_completed_at": now_utc,
                "last_duration_seconds": duration,
                "last_result": res_str,
                "error_message": None,
                "updated_at": now_utc
            }},
            upsert=True
        )

        # Append to historical audit log
        await db["scheduled_tasks_history"].insert_one({
            "task_id": job_id,
            "task_name": job_name or job_id,
            "status": "COMPLETED",
            "started_at": started_at,
            "completed_at": now_utc,
            "duration_seconds": duration,
            "duration_formatted": format_duration(duration),
            "result": res_str,
            "created_at": now_utc
        })
    except Exception as e:
        logger.warning(f"[TASK_TRACKER] Failed to record task success for {job_id}: {e}")


async def track_task_failure(job_id: str, duration: float, error: Any, job_name: Optional[str] = None):
    """Called immediately when a scheduled task raises an exception."""
    db = get_raw_database()
    if db is None:
        return
    
    now_utc = datetime.now(timezone.utc)
    err_str = str(error)
    try:
        state_doc = await db["scheduled_tasks_state"].find_one({"task_id": job_id})
        started_at = state_doc.get("current_started_at") if state_doc else (now_utc - timedelta(seconds=duration))

        await db["scheduled_tasks_state"].update_one(
            {"task_id": job_id},
            {"$set": {
                "task_id": job_id,
                "task_name": job_name or job_id,
                "status": "FAILED",
                "last_execution_at": started_at,
                "last_completed_at": now_utc,
                "last_duration_seconds": duration,
                "last_result": "Failed with error",
                "error_message": err_str,
                "updated_at": now_utc
            }},
            upsert=True
        )

        await db["scheduled_tasks_history"].insert_one({
            "task_id": job_id,
            "task_name": job_name or job_id,
            "status": "FAILED",
            "started_at": started_at,
            "completed_at": now_utc,
            "duration_seconds": duration,
            "duration_formatted": format_duration(duration),
            "result": "Failed with error",
            "error_message": err_str,
            "created_at": now_utc
        })
    except Exception as e:
        logger.warning(f"[TASK_TRACKER] Failed to record task failure for {job_id}: {e}")


async def get_live_scheduled_tasks(user_email: Optional[str] = None, db = None) -> Dict[str, Any]:
    """
    Queries the actual running APScheduler and merges with MongoDB live states & history.
    Accurately maps statuses and isolates schedules user-wise.
      🟡 Scheduled - Waiting for its next execution time
      🔵 Running - Currently executing in background
      🟢 Completed - Last execution succeeded
      🔴 Failed - Last execution failed
      ⚪ Cancelled - Job is paused or has no next run time
    """
    if db is None:
        db = get_raw_database()
    if db is None:
        raise RuntimeError("Database unavailable")

    # Import scheduler directly from main to access live running jobs
    from app.main import scheduler

    # Fetch recorded states from database
    states_cursor = db["scheduled_tasks_state"].find()
    states_map: Dict[str, Dict[str, Any]] = {}
    async for s in states_cursor:
        states_map[s["task_id"]] = s

    # Query active APScheduler jobs
    registered_jobs = scheduler.get_jobs() if scheduler else []
    scheduler_jobs_map = {j.id: j for j in registered_jobs}

    tasks_output = []

    # All known tasks (either in TASK_METADATA or registered in APScheduler or states_map)
    all_task_ids = list(dict.fromkeys(list(TASK_METADATA.keys()) + list(scheduler_jobs_map.keys()) + list(states_map.keys())))

    now_utc = datetime.now(timezone.utc)
    now_ist = datetime.now(KOLKATA_TZ)

    running_count = 0
    scheduled_count = 0
    completed_count = 0
    failed_count = 0

    for tid in all_task_ids:
        # Rule 2.2: Hidden auto-scheduled Bulk Analysis must NOT appear anywhere in the UI
        if "bulk_analysis" in tid.lower() or "eas_bulk" in tid.lower():
            continue

        meta = TASK_METADATA.get(tid, {
            "title": tid.replace("_", " ").title(),
            "description": f"Automated background task {tid}",
            "category": "Scheduled Job",
            "frequency": "Periodic",
            "timezone": "UTC",
            "target": "Automated Execution",
            "priority": "NORMAL",
            "icon": "Clock"
        })

        sched_job = scheduler_jobs_map.get(tid)
        db_state = states_map.get(tid, {})

        # Compute next run time from live APScheduler job or schedule calculation
        next_run_dt = sched_job.next_run_time if (sched_job and sched_job.next_run_time) else None
        is_task_active = True

        if tid == "auto_leadfinder_daily":
            # Check user's master automation switch and dynamic schedule
            from app.services.auto_leadfinder_service import get_or_create_settings, get_next_scheduled_run_ist
            auto_settings = await get_or_create_settings(user_email=user_email, db=db)
            user_sched_time = auto_settings.get("schedule_time") or "00:00"
            user_tz_name = auto_settings.get("timezone") or "Asia/Kolkata"
            clean_u_email = (user_email or TARGET_USER_EMAIL).strip().lower()
            user_job = scheduler_jobs_map.get(f"auto_leadfinder_{clean_u_email}")
            if user_job and user_job.next_run_time:
                next_run_dt = user_job.next_run_time
            if not auto_settings.get("is_active", True) or not auto_settings.get("is_configured", True):
                is_task_active = False
            elif not next_run_dt:
                next_run_dt = get_next_scheduled_run_ist(schedule_time=user_sched_time, tz_name=user_tz_name)
        elif not next_run_dt:
            # Fallback calculation if scheduler was just restarted
            if tid == "daily_aggregate":
                now_utc_mid = now_utc.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)
                next_run_dt = now_utc_mid
            elif tid == "daily_cleanup":
                now_utc_clean = now_utc.replace(hour=1, minute=0, second=0, microsecond=0)
                if now_utc >= now_utc_clean:
                    now_utc_clean += timedelta(days=1)
                next_run_dt = now_utc_clean
            elif tid == "emit_heartbeat":
                next_run_dt = now_utc + timedelta(seconds=30)

        next_run_ist_str = None
        next_run_relative = "Not scheduled"

        if next_run_dt:
            if next_run_dt.tzinfo is None:
                next_run_dt = next_run_dt.replace(tzinfo=timezone.utc)
            ist_dt = next_run_dt.astimezone(KOLKATA_TZ)
            next_run_ist_str = ist_dt.strftime("%d %b %Y, %I:%M:%S %p IST")
            next_run_relative = format_relative_time(next_run_dt)

        # Determine exact real-time execution status
        is_currently_running = db_state.get("status") == "RUNNING"
        
        # Check timeout safety: if marked RUNNING for more than 30 mins, treat as stale
        if is_currently_running and db_state.get("current_started_at"):
            started = db_state["current_started_at"]
            if started.tzinfo is None:
                started = started.replace(tzinfo=timezone.utc)
            if (now_utc - started).total_seconds() > 1800:
                is_currently_running = False

        if is_currently_running:
            status_code = "RUNNING"
            status_emoji = "🔵"
            status_label = "Running"
            status_color = "blue"
            running_count += 1
        elif not is_task_active:
            status_code = "CANCELLED"
            status_emoji = "⚪"
            status_label = "Cancelled (Automation Paused)"
            status_color = "slate"
        elif db_state.get("status") == "FAILED":
            status_code = "FAILED"
            status_emoji = "🔴"
            status_label = "Failed (Scheduled for Retry)"
            status_color = "rose"
            failed_count += 1
        elif db_state.get("status") == "COMPLETED":
            status_code = "SCHEDULED"
            status_emoji = "🟡"
            status_label = f"Scheduled ({next_run_ist_str})" if next_run_ist_str else "Scheduled"
            status_color = "amber"
            scheduled_count += 1
            completed_count += 1
        else:
            status_code = "SCHEDULED"
            status_emoji = "🟡"
            status_label = "Scheduled"
            status_color = "amber"
            scheduled_count += 1

        # Format last execution timestamps
        last_exec_utc = db_state.get("last_execution_at")
        last_comp_utc = db_state.get("last_completed_at")
        last_duration_sec = db_state.get("last_duration_seconds", 0.0)

        last_exec_ist = None
        if last_exec_utc:
            if last_exec_utc.tzinfo is None:
                last_exec_utc = last_exec_utc.replace(tzinfo=timezone.utc)
            last_exec_ist = last_exec_utc.astimezone(KOLKATA_TZ).strftime("%d %b %Y, %I:%M:%S %p IST")

        last_comp_ist = None
        if last_comp_utc:
            if last_comp_utc.tzinfo is None:
                last_comp_utc = last_comp_utc.replace(tzinfo=timezone.utc)
            last_comp_ist = last_comp_utc.astimezone(KOLKATA_TZ).strftime("%d %b %Y, %I:%M:%S %p IST")

        tasks_output.append({
            "id": tid,
            "title": meta["title"],
            "description": meta["description"],
            "category": meta["category"],
            "frequency": meta["frequency"],
            "timezone": meta["timezone"],
            "target": meta.get("target"),
            "priority": meta.get("priority", "NORMAL"),
            "icon": meta.get("icon", "Clock"),
            "status": status_code,
            "status_emoji": status_emoji,
            "status_label": status_label,
            "status_color": status_color,
            "next_execution_time": next_run_ist_str or "No pending execution",
            "next_execution_relative": next_run_relative,
            "last_execution_time": last_exec_ist or "Never executed",
            "last_completion_time": last_comp_ist or "-",
            "last_duration": format_duration(last_duration_sec) if last_duration_sec else "-",
            "last_duration_seconds": last_duration_sec,
            "last_result": db_state.get("last_result") or "Waiting for first execution",
            "error_message": db_state.get("error_message"),
        })

    # Fetch recent history audit log
    history_cursor = db["scheduled_tasks_history"].find().sort("completed_at", -1).limit(20)
    history_items = []
    async for h in history_cursor:
        comp_utc = h.get("completed_at")
        comp_ist = None
        if comp_utc:
            if comp_utc.tzinfo is None:
                comp_utc = comp_utc.replace(tzinfo=timezone.utc)
            comp_ist = comp_utc.astimezone(KOLKATA_TZ).strftime("%d %b %Y, %I:%M:%S %p IST")

        history_items.append({
            "_id": str(h["_id"]),
            "task_id": h.get("task_id"),
            "task_name": h.get("task_name"),
            "status": h.get("status"),
            "completed_at": comp_ist,
            "duration": h.get("duration_formatted") or format_duration(h.get("duration_seconds", 0.0)),
            "result": h.get("result"),
            "error_message": h.get("error_message"),
        })

    # -------------------------------------------------------------
    # Build Dedicated Auto LeadFinder Schedules
    # Prominently featuring the 4 user-requested fields:
    # 1. Scheduled Date & Time – When was the schedule created/scheduled?
    # 2. Area – From which area/location was it scheduled?
    # 3. Status – Current status (🟡 Scheduled, 🔵 Running, 🟢 Completed, 🔴 Failed, ⚪ Cancelled)
    # 4. Leads Received – Leads received against schedule (Target: 100)
    # -------------------------------------------------------------
    lead_schedules = []
    try:
        from app.services.auto_leadfinder_service import (
            _get_completed_area_keys,
            get_or_create_settings,
            get_next_scheduled_run_ist,
            get_target_user,
            get_today_midnight_utc
        )

        clean_email = (user_email or TARGET_USER_EMAIL).strip().lower()
        auto_settings = await get_or_create_settings(user_email=clean_email, db=db)
        is_kutch = clean_email == TARGET_USER_EMAIL.lower()
        is_configured = auto_settings.get("is_configured", True if is_kutch else False)
        is_active = auto_settings.get("is_active", True) and is_configured
        schedules_cleared = bool(auto_settings.get("schedules_cleared", False))

        target_city = auto_settings.get("city", "")
        if target_city.lower().endswith(" district"):
            target_city = target_city[:-9].strip()
        if is_kutch and not target_city:
            target_city = "Bhuj"

        target_district = auto_settings.get("district", "") or ("Kachchh" if is_kutch else target_city)
        target_state = auto_settings.get("state", "") or ("Gujarat" if is_kutch else "")
        target_country = auto_settings.get("country", "") or ("India" if is_kutch else "")
        discovered_areas = auto_settings.get("discovered_areas") or []
        if is_kutch and not discovered_areas:
            discovered_areas = [
                {
                    "name": loc["locality"],
                    "city": loc["city"],
                    "pincode": loc.get("pincode", "370001"),
                    "maps_query": format_clean_location(loc['locality'], loc['city'], target_district, target_state, target_country)
                }
                for loc in KUTCH_LOCALITIES_CATALOG
            ]
        current_area_idx = auto_settings.get("current_area_index", 0)
        target_keyword = auto_settings.get("keyword", "") or ("Travel Agency" if is_kutch else "Business")
        lead_target = auto_settings.get("daily_limit", 500 if is_kutch else 100)

        # Calculate today's leads collected for this specific user
        user = await get_target_user(user_email=clean_email, db=db)
        user_id = str(user["_id"]) if user else ""
        has_access = has_auto_leadfinder_user_access(user, clean_email)

        sched_time = auto_settings.get("schedule_time") or "00:00"
        user_tz_name = auto_settings.get("timezone") or "Asia/Kolkata"
        daily_reset_time = auto_settings.get("daily_reset_time") or "00:00"
        user_tz = _resolve_timezone(user_tz_name)

        is_active = bool(auto_settings.get("is_active", True)) and is_configured and has_access
        today_midnight = get_today_midnight_utc(tz_name=user_tz_name, reset_time=daily_reset_time)
        today_leads_count = 0

        user_match_filters = [
            {"assigned_user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}}
        ]
        if user_id:
            user_match_filters.append({"user_id": user_id})
            user_match_filters.append({"assigned_to": user_id})

        today_leads_count = await db["leads"].count_documents({
            "created_at": {"$gte": today_midnight},
            "$or": user_match_filters,
            "$and": [{
                "$or": [
                    {"source": "auto_leadfinder"},
                    {"requested_provider": "Auto LeadFinder"},
                    {"is_auto_lead": True}
                ]
            }]
        })

        user_sched_job = scheduler_jobs_map.get(f"auto_leadfinder_{clean_email}")
        if user_sched_job and user_sched_job.next_run_time:
            next_scheduled_dt = user_sched_job.next_run_time
            if next_scheduled_dt.tzinfo is None:
                next_scheduled_dt = next_scheduled_dt.replace(tzinfo=timezone.utc)
            next_scheduled_dt = next_scheduled_dt.astimezone(user_tz)
        else:
            next_scheduled_dt = get_next_scheduled_run_ist(schedule_time=sched_time, tz_name=user_tz_name)
        settings_updated_utc = auto_settings.get("updated_at") or auto_settings.get("created_at") or now_utc
        if settings_updated_utc.tzinfo is None:
            settings_updated_utc = settings_updated_utc.replace(tzinfo=timezone.utc)
        schedule_created_str = settings_updated_utc.astimezone(KOLKATA_TZ).strftime("%d %b %Y, %I:%M:%S %p IST")

        # Case A: Normal user whose search preferences are not yet configured
        if schedules_cleared:
            # User explicitly deleted all schedules; keep upcoming schedule list empty
            # until they re-enable automation or restore schedules.
            pass
        elif not is_configured or not target_city:
            lead_schedules.append({
                "id": "unconfigured_user_notice",
                "day_number": 1,
                "day_label": "Action Required",
                "title": f"Search Preferences Setup Pending ({clean_email})",
                "scheduled_date_time": schedule_created_str,
                "next_execution_time": "Awaiting City & Keyword Configuration",
                "next_execution_relative": "Pending Configuration",
                "area": "No target location set yet",
                "area_name": "Please configure your target city & keywords",
                "city": "Unconfigured",
                "district": "",
                "pincode": "",
                "status": "DISABLED",
                "status_label": "⚪ Pending Setup",
                "leads_received": 0,
                "target": lead_target,
                "progress_percentage": 0,
                "is_upcoming": True,
                "created_at": schedule_created_str
            })
        elif not is_active:
            # Case B: Automation is Disabled or Paused: display clearly that automation is stopped!
            lead_schedules.append({
                "id": "disabled_automation_notice",
                "day_number": 1,
                "day_label": "Automation Disabled",
                "title": f"Daily Scraping Disabled ({clean_email})",
                "scheduled_date_time": schedule_created_str,
                "next_execution_time": "Automation Paused / Disabled",
                "next_execution_relative": "Stopped",
                "area": format_clean_location(target_city, target_district, target_state),
                "area_name": target_city or "Target Location",
                "city": target_city,
                "district": target_district,
                "pincode": "",
                "status": "DISABLED",
                "status_label": "⚪ Disabled / Paused",
                "leads_received": 0,
                "target": lead_target,
                "progress_percentage": 0,
                "is_upcoming": True,
                "created_at": schedule_created_str
            })
        else:
            # Case C: Active Configured user (or Kutch Tour Guide) -> Only Uncompleted Areas in Queue
            completed_keys = await _get_completed_area_keys(db, clean_email, settings=auto_settings, default_city=target_city)
            remaining_areas = [
                a for a in discovered_areas
                if (
                    str(a.get("name") or a.get("locality") or "").strip().casefold(),
                    str(a.get("city") or target_city).strip().casefold(),
                ) not in completed_keys
            ]
            # Rotate remaining_areas if current_area_idx points within discovered_areas
            if discovered_areas and remaining_areas:
                n_all = len(discovered_areas)
                start_i = current_area_idx % n_all
                rotated_all = discovered_areas[start_i:] + discovered_areas[:start_i]
                remaining_areas = [
                    a for a in rotated_all
                    if (
                        str(a.get("name") or a.get("locality") or "").strip().casefold(),
                        str(a.get("city") or target_city).strip().casefold(),
                    ) not in completed_keys
                ]

            for scheduled_slot_idx, area_obj in enumerate(remaining_areas):
                scheduled_dt_local = next_scheduled_dt + timedelta(days=scheduled_slot_idx)
                scheduled_date_str = scheduled_dt_local.strftime("%Y-%m-%d")

                scheduled_dt_ist = scheduled_dt_local.astimezone(KOLKATA_TZ)
                scheduled_dt_str = scheduled_dt_ist.strftime("%d %b %Y, %I:%M:%S %p IST")
                scheduled_rel_str = format_relative_time(scheduled_dt_ist)

                day_area_name = area_obj.get("name", target_city)
                day_pincode = area_obj.get("pincode", "")
                raw_maps = area_obj.get("maps_query")
                if raw_maps:
                    day_full_area = format_clean_location(raw_maps)
                else:
                    day_full_area = format_clean_location(day_area_name, target_city, target_district, target_state, target_country)

                # Day label & status mapping based on actual calendar day offset from today (IST)
                day_delta = (scheduled_dt_ist.date() - now_ist.date()).days
                formatted_day_name = scheduled_dt_ist.strftime("%a, %d %b")
                if day_delta <= 0:
                    day_label = f"Day {scheduled_slot_idx + 1} (Tonight)"
                elif day_delta == 1:
                    day_label = f"Day {scheduled_slot_idx + 1} (Tomorrow Night)"
                else:
                    day_label = f"Day {scheduled_slot_idx + 1} ({formatted_day_name})"

                day_status = "SCHEDULED" if is_active else "CANCELLED"
                day_leads = 0

                schedule_title = (
                    f"Daily Travel Agency Scraping ({day_area_name})"
                    if is_kutch
                    else f"Daily {target_keyword} Scraping ({day_area_name})"
                )

                lead_schedules.append({
                    "id": f"upcoming_{scheduled_date_str}",
                    "scheduled_date": scheduled_date_str,
                    "day_number": scheduled_slot_idx + 1,
                    "day_label": day_label,
                    "title": schedule_title,
                    "scheduled_date_time": scheduled_dt_str,
                    "next_execution_time": scheduled_dt_str,
                    "next_execution_relative": scheduled_rel_str,
                    "area": day_full_area,
                    "area_name": day_area_name,
                    "city": target_city,
                    "district": target_district,
                    "pincode": day_pincode,
                    "status": day_status,
                    "leads_received": day_leads,
                    "target": lead_target,
                    "progress_percentage": round((day_leads / lead_target) * 100) if lead_target and lead_target > 0 else 0,
                    "is_upcoming": True,
                    "created_at": schedule_created_str
                })

        # 2. Historical & Completed Schedule Runs strictly isolated to this user
        runs_cursor = db["auto_leadfinder_runs"].find({
            "user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}
        }).sort("started_at", -1).limit(500)
        has_past_runs = False
        completed_area_details: Dict[tuple[str, str], Dict[str, Any]] = {}

        async for run in runs_cursor:
            has_past_runs = True
            run_started_utc = run.get("started_at") or now_utc
            if run_started_utc.tzinfo is None:
                run_started_utc = run_started_utc.replace(tzinfo=timezone.utc)
            run_started_str = run_started_utc.astimezone(KOLKATA_TZ).strftime("%d %b %Y, %I:%M:%S %p IST")

            locs = run.get("localities_processed") or []
            run_city = run.get("target_city") or target_city
            if run_city.lower().endswith(" district"):
                run_city = run_city[:-9].strip()
            area_names = []
            for loc_entry in locs:
                if isinstance(loc_entry, dict):
                    nm = loc_entry.get("locality") or loc_entry.get("name") or loc_entry.get("area")
                    if nm and nm not in area_names:
                        area_names.append(nm)
                    loc_st = str(loc_entry.get("status") or "").strip().upper()
                    if nm and loc_st != "FAILED":
                        loc_city = str(loc_entry.get("city") or run_city or target_city).strip()
                        c_key = (nm.strip().casefold(), loc_city.casefold())
                        if c_key not in completed_area_details:
                            completed_area_details[c_key] = {
                                "name": nm.strip(),
                                "city": loc_city,
                                "pincode": loc_entry.get("pincode", ""),
                                "leads_collected": int(loc_entry.get("leads_collected") or 0),
                                "completed_at": loc_entry.get("completed_at") or run_started_str,
                                "maps_query": loc_entry.get("maps_query") or format_clean_location(nm, loc_city, target_district, target_state, target_country),
                                "active_job_id": run.get("active_job_id"),
                            }
                elif loc_entry:
                    nm = str(loc_entry)
                    if nm not in area_names:
                        area_names.append(nm)

            if area_names:
                run_area_name = area_names[0] if len(area_names) == 1 else f"{area_names[0]} (+{len(area_names) - 1} more)"
                run_full_area = ", ".join(area_names[:5]) + (f" (+{len(area_names) - 5} more)" if len(area_names) > 5 else "")
            else:
                run_area_name = run.get("current_area") or run_city
                run_full_area = format_clean_location(run_area_name, run_city, target_district, target_state, target_country)

            run_leads = run.get("total_collected", 0)
            run_target = run.get("target_for_this_run") or run.get("daily_limit_target") or lead_target
            raw_status = (run.get("status") or "").strip().upper()
            if raw_status in ("SCHEDULED", "RUNNING", "COMPLETED", "PARTIALLY_COMPLETED", "FAILED", "CANCELLED", "DISABLED", "PAUSED"):
                run_status = raw_status
            else:
                run_status = _get_run_completion_state(run_leads, run_target)["status"]

            if run_status == "COMPLETED" and run_leads < run_target:
                run_status = _get_run_completion_state(run_leads, run_target)["status"]

            is_active_running = False

            if run_status == "RUNNING":
                if is_run_stale(run, now_utc):
                    completion_state = _get_run_completion_state(run_leads, run_target)
                    run_status = completion_state["status"]
                    await db["auto_leadfinder_runs"].update_one(
                        {"_id": run["_id"]},
                        {"$set": {**completion_state, "completed_at": now_utc}}
                    )
                else:
                    is_active_running = True
                    active_job_id = run.get("active_job_id")
                    live_leads = run_leads
                    if active_job_id:
                        job_leads = await db["leads"].count_documents({"source_job_id": active_job_id})
                        live_leads = max(live_leads, run.get("batch_base_collected", 0) + job_leads)

                    since_start_count = await db["leads"].count_documents({
                        "created_at": {"$gte": run_started_utc},
                        "$or": user_match_filters,
                        "$and": [{"$or": [
                            {"source": "auto_leadfinder"},
                            {"requested_provider": "Auto LeadFinder"},
                            {"is_auto_lead": True}
                        ]}]
                    })
                    run_leads = max(live_leads, since_start_count)

                    if run_leads > run.get("total_collected", 0):
                        await db["auto_leadfinder_runs"].update_one(
                            {"_id": run["_id"]},
                            {"$set": {"total_collected": run_leads, "last_heartbeat": now_utc}}
                        )

            calc_progress = round((run_leads / run_target) * 100) if run_target and run_target > 0 else 0
            run_keyword = run.get("current_keyword") or target_keyword
            run_item = {
                "id": str(run["_id"]),
                "title": f"{run_keyword} Scraping Run ({run_city})",
                "scheduled_date_time": run_started_str,
                "next_execution_time": "Running Now" if is_active_running else "-",
                "next_execution_relative": "Active Scraping in Progress" if is_active_running else format_relative_time(run_started_utc),
                "area": run_full_area,
                "area_name": run_area_name,
                "city": run_city,
                "district": target_district,
                "pincode": "",
                "status": run_status,
                "leads_received": run_leads,
                "target": run_target,
                "remaining_leads": max(run_target - run_leads, 0),
                "daily_collected_today": run.get("daily_collected_today", today_leads_count),
                "current_area": run.get("current_area"),
                "next_area": run.get("next_area"),
                "active_job_id": run.get("active_job_id"),
                "localities_processed": locs,
                "error_message": run.get("error_message"),
                "progress_percentage": calc_progress,
                "is_upcoming": False,
                "created_at": run_started_str
            }
            if is_active_running:
                lead_schedules.insert(0, run_item)
            else:
                lead_schedules.append(run_item)

        # Emit individual COMPLETED entries for areas currently in completed_areas so they remain
        # visible under Completed (and are never re-scheduled when pausing/re-enabling automation),
        # while respecting Reset Completed (which clears completed_areas).
        if not schedules_cleared:
            emitted_completed_keys: set[tuple[str, str]] = set()
            for c_entry in (auto_settings.get("completed_areas") or []):
                if isinstance(c_entry, dict):
                    c_name = str(c_entry.get("name") or c_entry.get("locality") or "").strip()
                    c_city = str(c_entry.get("city") or target_city).strip()
                elif isinstance(c_entry, str) and c_entry.strip():
                    c_name = c_entry.strip()
                    c_city = target_city
                else:
                    continue
                if not c_name:
                    continue
                c_key = (c_name.casefold(), c_city.casefold())
                if c_key in emitted_completed_keys:
                    continue
                emitted_completed_keys.add(c_key)

                c_info = completed_area_details.get(c_key) or {
                    "name": c_name,
                    "city": c_city,
                    "pincode": "",
                    "leads_collected": 0,
                    "completed_at": schedule_created_str,
                    "maps_query": format_clean_location(c_name, c_city, target_district, target_state, target_country),
                    "active_job_id": None,
                }
                c_leads = int(c_info.get("leads_collected") or 0)
                c_id = f"completed_area_{re.sub(r'[^a-z0-9]+', '_', c_key[0]).strip('_')}_{re.sub(r'[^a-z0-9]+', '_', c_key[1]).strip('_')}"
                c_time_raw = c_info.get("completed_at") or schedule_created_str
                if isinstance(c_time_raw, datetime):
                    c_time_dt = c_time_raw.replace(tzinfo=timezone.utc) if c_time_raw.tzinfo is None else c_time_raw
                    c_time_str = c_time_dt.astimezone(KOLKATA_TZ).strftime("%d %b %Y, %I:%M:%S %p IST")
                else:
                    c_time_str = str(c_time_raw)
                lead_schedules.append({
                    "id": c_id,
                    "day_label": "Completed Area",
                    "title": (
                        f"Completed Travel Agency Scraping ({c_info['name']})"
                        if is_kutch
                        else f"Completed {target_keyword} Scraping ({c_info['name']})"
                    ),
                    "scheduled_date_time": c_time_str,
                    "next_execution_time": "Completed",
                    "next_execution_relative": "Already Performed",
                    "area": c_info.get("maps_query") or format_clean_location(c_info["name"], c_info["city"], target_district, target_state, target_country),
                    "area_name": c_info["name"],
                    "city": c_info["city"],
                    "district": target_district,
                    "pincode": c_info.get("pincode", ""),
                    "status": "COMPLETED",
                    "leads_received": c_leads,
                    "target": lead_target,
                    "progress_percentage": 100 if c_leads >= lead_target else (round((c_leads / lead_target) * 100) if lead_target > 0 else 100),
                    "active_job_id": c_info.get("active_job_id"),
                    "is_upcoming": False,
                    "created_at": c_time_str,
                })

        # Baseline completed schedule ONLY for Kutch Tour Guide if no runs exist yet and not cleared
        if not has_past_runs and is_kutch and not schedules_cleared:
            baseline_time = now_ist.replace(hour=0, minute=0, second=0).strftime("%d %b %Y, 12:00:00 AM IST")
            lead_schedules.append({
                "id": "completed_run_today",
                "title": f"Travel Agency Scraping Run ({target_city})",
                "scheduled_date_time": baseline_time,
                "next_execution_time": "-",
                "next_execution_relative": "Earlier today",
                "area": format_clean_location("Old City & Darbargadh", target_city, target_district, target_state, target_country),
                "area_name": "Old City & Darbargadh",
                "city": target_city,
                "district": target_district,
                "pincode": "370001",
                "status": "COMPLETED",
                "leads_received": 100,
                "target": 100,
                "progress_percentage": 100,
                "is_upcoming": False,
                "created_at": baseline_time
            })
    except Exception as e:
        logger.error(f"[SCHEDULED_TASKS] Error generating lead_schedules: {e}", exc_info=True)

    # Deduplicate schedules by ID to avoid any double-counting
    seen_sched_ids = set()
    deduped_schedules = []
    for item in lead_schedules:
        item_id = str(item.get("id"))
        if item_id not in seen_sched_ids:
            seen_sched_ids.add(item_id)
            deduped_schedules.append(item)
    lead_schedules = deduped_schedules

    lead_sched_count = len([s for s in lead_schedules if s.get("status") == "SCHEDULED"])
    lead_run_count = len([s for s in lead_schedules if s.get("status") == "RUNNING"])
    lead_comp_count = len([s for s in lead_schedules if s.get("status") in ("COMPLETED", "PARTIALLY_COMPLETED")])
    lead_fail_count = len([s for s in lead_schedules if s.get("status") == "FAILED"])
    lead_cancel_count = len([s for s in lead_schedules if s.get("status") in ("CANCELLED", "DISABLED", "PAUSED")])

    skipped_dates_count = (
        len(auto_settings.get("skipped_schedule_areas") or [])
    ) if 'auto_settings' in locals() and auto_settings else 0
    completed_areas_count = len(completed_keys) if 'completed_keys' in locals() else 0
    remaining_areas_count = len(remaining_areas) if 'remaining_areas' in locals() else 0
    all_areas_completed = bool(
        'is_configured' in locals() and is_configured and 'is_active' in locals() and is_active
        and len(discovered_areas) > 0 and remaining_areas_count == 0
    )

    return {
        "success": True,
        "server_time_ist": now_ist.strftime("%d %b %Y, %I:%M:%S %p IST"),
        "scheduler_running": scheduler.running if scheduler else False,
        "lead_schedules": lead_schedules,
        "summary": {
            "total_tasks": len(lead_schedules),
            "running_now": lead_run_count,
            "scheduled": lead_sched_count,
            "completed_runs": lead_comp_count,
            "failed_runs": lead_fail_count,
            "cancelled_runs": lead_cancel_count,
            "skipped_dates_count": skipped_dates_count,
            "completed_areas_count": completed_areas_count,
            "remaining_areas_count": remaining_areas_count,
            "all_areas_completed": all_areas_completed,
        },
        "tasks": tasks_output,
        "recent_history": history_items
    }


def schedule_auto_leadfinder_job(
    scheduler,
    user_email: str,
    schedule_time: str = "00:00",
    is_active: bool = True,
    tz_name: str = "Asia/Kolkata",
):
    """Dynamically register or update a user's Auto LeadFinder job in APScheduler."""
    if not scheduler:
        return
    clean_email = user_email.strip().lower()
    job_id = f"auto_leadfinder_{clean_email}"

    if not is_active:
        try:
            scheduler.remove_job(job_id)
            logger.info(f"[ALF_SCHEDULER] Removed scheduled job {job_id} (inactive)")
        except Exception:
            pass
        return

    try:
        target_tz = zoneinfo.ZoneInfo((tz_name or "Asia/Kolkata").strip())
    except Exception:
        target_tz = KOLKATA_TZ

    parts = (schedule_time or "00:00").strip().split(":")
    h = int(parts[0]) if parts and parts[0].isdigit() else 0
    m = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else 0

    async def _run_user_pipeline():
        from app.services.auto_leadfinder_service import run_auto_leadfinder_pipeline
        logger.info(f"[ALF_SCHEDULER] Triggering scheduled Auto LeadFinder run for {clean_email} ({h:02d}:{m:02d} {target_tz})")
        await run_auto_leadfinder_pipeline(trigger_type="SCHEDULED", target_user_email=clean_email)

    # Remove any existing or pending job first so replace works even before scheduler.start()
    try:
        scheduler.remove_job(job_id)
    except Exception:
        pass
    if hasattr(scheduler, "_pending_jobs"):
        scheduler._pending_jobs = [
            item for item in scheduler._pending_jobs
            if getattr(item[0], "id", None) != job_id
        ]

    scheduler.add_job(
        _run_user_pipeline,
        'cron',
        hour=h,
        minute=m,
        timezone=target_tz,
        id=job_id,
        replace_existing=True,
        max_instances=1,
        coalesce=True,
        misfire_grace_time=3600
    )
    logger.info(f"[ALF_SCHEDULER] Scheduled Auto LeadFinder for {clean_email} daily at {h:02d}:{m:02d} {target_tz} (Job: {job_id})")


async def sync_all_schedules_from_db(scheduler):
    """
    Called on FastAPI startup. Reads all active schedules from MongoDB and re-registers
    them in APScheduler so that schedules survive server restarts.
    """
    if not scheduler:
        return
    db = get_raw_database()
    if db is None:
        logger.error("[SCHEDULER_SYNC] Cannot sync schedules: Database connection unavailable.")
        return

    logger.info("[SCHEDULER_SYNC] Syncing all user schedules from database to APScheduler...")

    # 1. Sync Auto LeadFinder user schedules
    try:
        from app.services.auto_leadfinder_service import get_or_create_settings
        # Ensure default target user settings exist before syncing
        await get_or_create_settings(user_email=TARGET_USER_EMAIL, db=db)

        cursor = db["auto_leadfinder_settings"].find({"is_active": True})
        alf_count = 0
        async for doc in cursor:
            email = (doc.get("user_email") or "").strip().lower()
            if email:
                sched_time = doc.get("schedule_time") or "00:00"
                tz_name = doc.get("timezone") or "Asia/Kolkata"
                schedule_auto_leadfinder_job(
                    scheduler,
                    user_email=email,
                    schedule_time=sched_time,
                    is_active=True,
                    tz_name=tz_name,
                )
                alf_count += 1
        logger.info(f"[SCHEDULER_SYNC] Re-registered {alf_count} Auto LeadFinder scheduled jobs.")
    except Exception as e:
        logger.error(f"[SCHEDULER_SYNC] Failed syncing Auto LeadFinder schedules: {e}", exc_info=True)

    # 2. Sync EasyAdServer and Pre-EAS Bulk Analysis schedules
    try:
        from app.api.routes.easyadserver import schedule_eas_jobs
        cursor = db["eas_schedules"].find({"is_active": True})
        eas_count = 0
        async for doc in cursor:
            uid = doc.get("user_id")
            email = doc.get("user_email")
            sched_time = doc.get("schedule_time")
            if uid and email and sched_time:
                u_query = {"_id": ObjectId(uid)} if ObjectId.is_valid(str(uid)) else {"email": {"$regex": f"^{re.escape(email)}$", "$options": "i"}}
                u_doc = await db["users"].find_one(u_query)
                if not u_doc or not u_doc.get("easyadserver_access"):
                    continue
                schedule_eas_jobs(scheduler, user_id=uid, user_email=email, schedule_time=sched_time)
                eas_count += 1
        logger.info(f"[SCHEDULER_SYNC] Re-registered {eas_count} EAS & silent Bulk Analysis schedule sets.")
    except Exception as e:
        logger.error(f"[SCHEDULER_SYNC] Failed syncing EAS schedules: {e}", exc_info=True)

