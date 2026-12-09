import logging
import re
from datetime import datetime, timezone, timedelta
from typing import Any, Dict, List, Optional
from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks, Query, status
from pydantic import BaseModel, Field

from app.api.dependencies import get_current_user
from app.models.user import UserInDB
from app.db.database import get_db, db_instance
from app.services.auto_leadfinder_service import (
    TARGET_USER_EMAIL,
    KOLKATA_TZ,
    get_or_create_settings,
    update_settings,
    get_kpi_stats,
    get_run_history,
    is_run_stale,
    run_auto_leadfinder_pipeline,
    get_auto_leadfinder_campaigns,
    get_auto_leadfinder_campaign_detail,
    pause_campaign_run,
    resume_campaign_run,
    cancel_campaign_run,
)

logger = logging.getLogger(__name__)

router = APIRouter()


def _is_admin_user(current_user: UserInDB) -> bool:
    role = (getattr(current_user, "role", "") or "").strip().upper()
    return (
        role in ("ADMIN", "SUPER_ADMIN")
        or getattr(current_user, "is_superuser", False) is True
        or getattr(current_user, "is_platform_admin", False) is True
    )


async def require_kutch_tour_guide(current_user: UserInDB = Depends(get_current_user)) -> UserInDB:
    """
    Enforce authorization at the API layer.
    Permits Administrators, authorized accounts (kutchtourguide@gmail.com),
    and users granted Auto LeadFinder access by an Administrator.
    """
    user_email = (getattr(current_user, "email", "") or "").strip().lower()
    is_admin = _is_admin_user(current_user)
    has_access = getattr(current_user, "auto_leadfinder_access", False) is True

    if is_admin or has_access or (user_email == TARGET_USER_EMAIL.lower() and getattr(current_user, "auto_leadfinder_access", None) is not False):
        return current_user

    logger.warning(f"[AUTO_LEADFINDER_AUTH] Unauthorized access attempt by {user_email}")
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Access restricted. Auto LeadFinder feature permission required."
    )


async def require_admin(current_user: UserInDB = Depends(get_current_user)) -> UserInDB:
    """Restrict admin-only user-switching and user-listing endpoints to Administrators."""
    if _is_admin_user(current_user):
        return current_user
    user_email = (getattr(current_user, "email", "") or "").strip().lower()
    logger.warning(f"[AUTO_LEADFINDER_AUTH] Non-admin access attempt to admin endpoint by {user_email}")
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Administrator privileges required."
    )


def resolve_target_user_email(current_user: UserInDB, requested_email: Optional[str] = None) -> str:
    """
    Determine the target user context.
    Administrators may switch between user accounts using requested_email.
    Regular users are strictly isolated to their own authenticated email.
    """
    user_email = (getattr(current_user, "email", "") or "").strip().lower()
    is_admin = _is_admin_user(current_user)

    if is_admin and requested_email and requested_email.strip():
        return requested_email.strip().lower()

    if user_email:
        return user_email
    return TARGET_USER_EMAIL.lower()


class SettingsUpdateRequest(BaseModel):
    is_configured: Optional[bool] = None
    is_active: Optional[bool] = None
    daily_limit: Optional[int] = Field(None, ge=1, le=5000)
    target_cities: Optional[List[Any]] = None
    industry_keywords: Optional[List[str]] = None
    keyword: Optional[str] = None
    niche: Optional[str] = None
    category: Optional[str] = None
    country: Optional[str] = None
    country_code: Optional[str] = None
    state: Optional[str] = None
    state_code: Optional[str] = None
    city: Optional[str] = None
    district: Optional[str] = None
    location_mode: Optional[str] = None
    discovered_areas: Optional[List[Dict[str, Any]]] = None
    discovered_pincodes: Optional[List[str]] = None
    current_area_index: Optional[int] = None
    assigned_user_id: Optional[str] = None
    assigned_user_email: Optional[str] = None
    default_visibility: Optional[str] = None
    schedule_time: Optional[str] = None
    timezone: Optional[str] = None
    daily_reset_time: Optional[str] = None
    area_batch_limit: Optional[int] = Field(None, ge=10, le=500)
    area_retry_attempts: Optional[int] = Field(None, ge=0, le=5)
    area_retry_delay_seconds: Optional[int] = Field(None, ge=0, le=120)
    area_execution_delay_seconds: Optional[int] = Field(None, ge=0, le=300)
    max_areas_per_run: Optional[int] = Field(None, ge=1, le=500)
    area_cooldown_days: Optional[int] = Field(None, ge=0, le=90)
    auto_send_eas: Optional[bool] = None
    auto_send_eas_mode: Optional[str] = None
    auto_send_eas_time: Optional[str] = None


class DiscoverAreasRequest(BaseModel):
    city: str
    state: Optional[str] = "Gujarat"
    country: Optional[str] = "India"
    district: Optional[str] = None
    force_refresh: Optional[bool] = False
    user_email: Optional[str] = None


class DiscoverAreasGeminiRequest(BaseModel):
    city: str
    state: str
    country: str
    keyword: Optional[str] = None
    force_refresh: Optional[bool] = False
    user_email: Optional[str] = None


@router.get("/users-with-access")
async def get_users_with_auto_leadfinder_access(
    current_user: UserInDB = Depends(require_admin)
) -> Any:
    """
    List all users who have Auto LeadFinder access enabled, so Admin can switch between user contexts.
    """
    try:
        from app.db.database import get_db, db_instance
        db = db_instance.db if db_instance.db is not None else get_db()
        if hasattr(db, "_db"):
            db = db._db

        curr_admin_email = (getattr(current_user, "email", "") or "").strip().lower()
        cursor = db["users"].find({
            "$or": [
                {"role": {"$regex": "^admin$", "$options": "i"}},
                {"email": {"$regex": f"^{re.escape(TARGET_USER_EMAIL)}$", "$options": "i"}},
                {"email": {"$regex": f"^{re.escape(curr_admin_email)}$", "$options": "i"}},
                {"auto_leadfinder_access": True}
            ],
            "account_status": {"$ne": "Deactivated"}
        }).sort("full_name", 1)
        users = await cursor.to_list(length=200)

        result = []
        for u in users:
            email = u.get("email", "")
            is_kutch = email.lower() == TARGET_USER_EMAIL.lower()
            keyword = "Travel Agency" if is_kutch else (u.get("auto_leadfinder_keyword") or "")
            result.append({
                "id": str(u["_id"]),
                "email": email,
                "full_name": u.get("full_name") or email,
                "role": u.get("role", "USER"),
                "company_name": u.get("company_name", ""),
                "city": u.get("city", ""),
                "state": u.get("state", ""),
                "country": u.get("country", ""),
                "keyword": keyword,
                "is_kutch": is_kutch,
                "visibility": u.get("auto_leadfinder_visibility", "visible"),
                "easyadserver_access": bool(u.get("easyadserver_access", False)),
            })

        # Ensure current admin is in the list
        if curr_admin_email and not any(x["email"].lower() == curr_admin_email for x in result):
            result.insert(0, {
                "id": str(getattr(current_user, "id", "") or "admin_curr"),
                "email": curr_admin_email,
                "full_name": getattr(current_user, "full_name", "") or curr_admin_email,
                "role": "ADMIN",
                "company_name": getattr(current_user, "company_name", ""),
                "city": "",
                "state": "",
                "country": "India",
                "keyword": "",
                "is_kutch": False,
                "visibility": "visible"
            })

        # Ensure kutchtourguide is always present in list even if not yet in users table
        if not any(x["email"].lower() == TARGET_USER_EMAIL.lower() for x in result):
            result.append({
                "id": "kutch_default",
                "email": TARGET_USER_EMAIL,
                "full_name": "Kutch Tour Guide (Default)",
                "role": "USER",
                "company_name": "Kutch Tour Guide",
                "city": "Bhuj",
                "state": "Gujarat",
                "country": "India",
                "keyword": "Travel Agency",
                "is_kutch": True,
                "visibility": "visible"
            })

        return {
            "success": True,
            "data": result
        }
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] Failed to fetch users with access: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch users: {str(e)}"
        )


@router.get("/settings")
async def get_settings_and_stats(
    user_email: Optional[str] = Query(None),
    current_user: UserInDB = Depends(require_kutch_tour_guide)
) -> Any:
    """
    Fetch Auto LeadFinder settings, KPI metrics, status, and next scheduled run for the specified user context.
    """
    try:
        target_email = resolve_target_user_email(current_user, user_email)
        stats = await get_kpi_stats(user_email=target_email)
        return {
            "success": True,
            "data": stats
        }
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] Failed to fetch settings/stats: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to load Auto LeadFinder settings: {str(e)}"
        )


@router.put("/settings")
async def update_settings_endpoint(
    payload: SettingsUpdateRequest,
    user_email: Optional[str] = Query(None),
    current_user: UserInDB = Depends(require_kutch_tour_guide)
) -> Any:
    """
    Update Auto LeadFinder configuration (daily limit, active state, target cities, keyword) for user context.
    """
    try:
        target_email = resolve_target_user_email(current_user, user_email or payload.assigned_user_email)

        if payload.schedule_time is not None:
            raw_sched_time = payload.schedule_time.strip()
            if not re.match(r"^([0-1]?[0-9]|2[0-3]):([0-5][0-9])$", raw_sched_time):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Invalid schedule_time format. Please use HH:MM in 24-hour format."
                )

        if payload.daily_reset_time is not None:
            raw_reset_time = payload.daily_reset_time.strip()
            if not re.match(r"^([0-1]?[0-9]|2[0-3]):([0-5][0-9])$", raw_reset_time):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Invalid daily_reset_time format. Please use HH:MM in 24-hour format."
                )

        if payload.timezone is not None:
            import zoneinfo
            try:
                zoneinfo.ZoneInfo(payload.timezone.strip())
            except Exception:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Invalid timezone: {payload.timezone}"
                )

        if payload.auto_send_eas_mode == "custom_time":
            raw_eas_time = (payload.auto_send_eas_time or "").strip()
            match = re.match(r"^([0-1]?[0-9]|2[0-3]):([0-5][0-9])$", raw_eas_time)
            if not match:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Invalid auto_send_eas_time format. Please use HH:MM in 24-hour format."
                )

        update_payload = payload.model_dump(exclude_unset=True)
        # Enforce admin-controlled EasyAdServer permission as single source of truth
        pre_stats = await get_kpi_stats(user_email=target_email)
        has_eas_access = bool(pre_stats.get("easyadserver_access", False)) if pre_stats else False
        if not has_eas_access:
            update_payload["auto_send_eas"] = False
            update_payload["auto_send_eas_mode"] = "disabled"

        await update_settings(update_payload, user_email=target_email)
        stats = await get_kpi_stats(user_email=target_email)

        # Synchronize live APScheduler job for this user's Auto LeadFinder schedule
        try:
            from app.main import scheduler
            from app.services.scheduled_tasks_service import schedule_auto_leadfinder_job
            sched_time = (stats.get("schedule_time") if stats else None) or payload.schedule_time or "00:00"
            tz_name = (stats.get("timezone") if stats else None) or payload.timezone or "Asia/Kolkata"
            is_act = stats.get("is_active", True) if stats else (payload.is_active if payload.is_active is not None else True)
            schedule_auto_leadfinder_job(
                scheduler,
                user_email=target_email,
                schedule_time=sched_time,
                is_active=is_act,
                tz_name=tz_name,
            )

            # Synchronize Auto Send to EAS custom-time schedule if configured and permitted
            if not has_eas_access or payload.auto_send_eas_mode is not None or payload.auto_send_eas is not None:
                eas_mode = stats.get("auto_send_eas_mode", "disabled")
                eas_time = stats.get("auto_send_eas_time", "18:00")
                target_uid = stats.get("assigned_user_id")
                if target_uid:
                    from app.api.routes.easyadserver import (
                        schedule_eas_jobs,
                        remove_eas_jobs,
                        calculate_bulk_analysis_time,
                    )
                    raw_db = db_instance.db if db_instance.db is not None else get_db()
                    if hasattr(raw_db, "_db"):
                        raw_db = raw_db._db
                    now_utc = datetime.now(timezone.utc)
                    if has_eas_access and eas_mode == "custom_time" and eas_time:
                        parts = eas_time.strip().split(":")
                        formatted_eas_time = f"{int(parts[0]):02d}:{int(parts[1]):02d}"
                        await raw_db["eas_schedules"].update_one(
                            {"user_id": target_uid},
                            {
                                "$set": {
                                    "user_id": target_uid,
                                    "user_email": target_email,
                                    "schedule_time": formatted_eas_time,
                                    "bulk_analysis_time": calculate_bulk_analysis_time(formatted_eas_time),
                                    "is_active": True,
                                    "timezone": "Asia/Kolkata",
                                    "updated_at": now_utc,
                                },
                                "$setOnInsert": {"created_at": now_utc},
                            },
                            upsert=True,
                        )
                        schedule_eas_jobs(scheduler, user_id=target_uid, user_email=target_email, schedule_time=formatted_eas_time)
                    else:
                        await raw_db["eas_schedules"].delete_one({"user_id": target_uid})
                        remove_eas_jobs(scheduler, user_id=target_uid)
        except Exception as sched_err:
            logger.warning(f"[AUTO_LEADFINDER_API] Failed to update live APScheduler job for {target_email}: {sched_err}")

        return {
            "success": True,
            "message": "Auto LeadFinder settings updated successfully.",
            "data": stats
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] Failed to update settings: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update settings: {str(e)}"
        )


@router.get("/scheduled-tasks")
async def get_scheduled_tasks_monitor(
    user_email: Optional[str] = Query(None),
    current_user: UserInDB = Depends(require_kutch_tour_guide)
) -> Any:
    """
    Real-time monitoring of all scheduled tasks, next execution times, live execution statuses, and history
    strictly isolated to the current/selected user context.
    """
    try:
        target_email = resolve_target_user_email(current_user, user_email)
        from app.services.scheduled_tasks_service import get_live_scheduled_tasks
        data = await get_live_scheduled_tasks(user_email=target_email)
        return data
    except Exception as e:
        logger.error(f"[SCHEDULED_TASKS_API] Failed to fetch scheduled tasks: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch scheduled tasks: {str(e)}"
        )


@router.delete("/schedules")
async def delete_all_user_schedules(
    user_email: Optional[str] = Query(None),
    current_user: UserInDB = Depends(require_kutch_tour_guide)
) -> Any:
    """
    Delete all schedules and execution runs belonging to the currently selected user only.
    Must NOT delete schedules belonging to other users.
    Scoped strictly to the user's ID/email.
    """
    try:
        target_email = resolve_target_user_email(current_user, user_email)
        from app.services.auto_leadfinder_service import delete_user_schedules
        res = await delete_user_schedules(user_email=target_email)
        return {
            "success": True,
            "message": f"All schedules and execution records for {target_email} have been deleted successfully.",
            "data": res
        }
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] Failed to delete user schedules: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete schedules: {str(e)}"
        )


class DeleteSelectedSchedulesRequest(BaseModel):
    schedule_ids: List[str] = Field(default_factory=list)
    scheduled_dates: List[str] = Field(default_factory=list)
    areas: List[Dict[str, Optional[str]]] = Field(default_factory=list)


@router.post("/schedules/delete-selected")
async def delete_selected_user_schedules(
    payload: DeleteSelectedSchedulesRequest,
    user_email: Optional[str] = Query(None),
    current_user: UserInDB = Depends(require_kutch_tour_guide)
) -> Any:
    """
    Delete specific selected schedules or runs belonging to the target user only.
    """
    try:
        target_email = resolve_target_user_email(current_user, user_email)
        from app.services.auto_leadfinder_service import delete_selected_schedules
        result = await delete_selected_schedules(
            user_email=target_email,
            schedule_ids=payload.schedule_ids,
            scheduled_dates=payload.scheduled_dates,
            areas=payload.areas,
        )
        return {
            "success": True,
            "message": f"Deleted {result['deleted_count']} selected schedule(s) for {target_email}.",
            "data": result,
        }
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] Failed to delete selected schedules: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete selected schedules: {str(e)}"
        )


class RestoreSchedulesRequest(BaseModel):
    restore_skipped_dates: bool = True
    reset_completed_areas: bool = False


@router.post("/schedules/restore")
async def restore_schedules_endpoint(
    payload: RestoreSchedulesRequest,
    user_email: Optional[str] = Query(None),
    current_user: UserInDB = Depends(require_kutch_tour_guide)
) -> Any:
    """
    Restore skipped upcoming dates and/or reset completed areas without deleting run history.
    """
    try:
        target_email = resolve_target_user_email(current_user, user_email)
        from app.services.auto_leadfinder_service import restore_user_schedules
        result = await restore_user_schedules(
            user_email=target_email,
            restore_skipped_dates=payload.restore_skipped_dates,
            reset_completed_areas=payload.reset_completed_areas,
        )
        return {
            "success": True,
            "message": f"Schedules restored for {target_email}.",
            "data": result,
        }
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] Failed to restore schedules: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to restore schedules: {str(e)}"
        )


@router.delete("/schedules/{schedule_id}")
async def delete_single_user_schedule(
    schedule_id: str,
    scheduled_date: Optional[str] = Query(None),
    area_name: Optional[str] = Query(None),
    city: Optional[str] = Query(None),
    user_email: Optional[str] = Query(None),
    current_user: UserInDB = Depends(require_kutch_tour_guide)
) -> Any:
    """
    Delete a single schedule or run belonging to the target user only.
    """
    try:
        target_email = resolve_target_user_email(current_user, user_email)
        from app.services.auto_leadfinder_service import delete_selected_schedules
        result = await delete_selected_schedules(
            user_email=target_email,
            schedule_ids=[schedule_id],
            scheduled_dates=[scheduled_date] if (scheduled_date and not area_name) else [],
            areas=[{"area_name": area_name, "city": city}] if area_name else [],
        )
        return {
            "success": True,
            "message": f"Schedule deleted for {target_email}.",
            "data": result,
        }
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] Failed to delete schedule {schedule_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete schedule: {str(e)}"
        )


@router.post("/runs/{run_id}/stop")
async def stop_specific_run(
    run_id: str,
    user_email: Optional[str] = Query(None),
    current_user: UserInDB = Depends(require_kutch_tour_guide)
) -> Any:
    """
    Stop a currently running Auto LeadFinder execution immediately.
    """
    try:
        target_email = resolve_target_user_email(current_user, user_email)
        from app.services.auto_leadfinder_service import stop_running_schedule
        result = await stop_running_schedule(user_email=target_email, run_id=run_id)
        return {
            "success": True,
            "message": f"Stopped active scraping run for {target_email}.",
            "data": result,
        }
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] Failed to stop run {run_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to stop run: {str(e)}"
        )


@router.get("/history")
async def get_history_endpoint(
    user_email: Optional[str] = Query(None),
    limit: int = Query(20, ge=1, le=100),
    skip: int = Query(0, ge=0),
    current_user: UserInDB = Depends(require_kutch_tour_guide)
) -> Any:
    """
    Retrieve activity history for automated and manual scraping runs for the target user.
    """
    try:
        target_email = resolve_target_user_email(current_user, user_email)
        runs = await get_run_history(user_email=target_email, limit=limit, skip=skip)
        return {
            "success": True,
            "data": runs
        }
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] Failed to fetch history: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to load run history: {str(e)}"
        )


@router.post("/discover-areas")
async def discover_city_postal_areas(
    payload: DiscoverAreasRequest,
    user_email: Optional[str] = Query(None),
    current_user: UserInDB = Depends(require_kutch_tour_guide)
) -> Any:
    """
    Automatic City-Wise Area Discovery using the Indian Postal PIN Code API (api.postalpincode.in).
    Discovers all PIN codes for the city, extracts unique PostOffice names as Areas,
    and dynamically constructs Google Maps search queries.
    """
    try:
        from app.services.postal_discovery_service import postal_discovery_service
        target_email = resolve_target_user_email(current_user, user_email or payload.user_email)

        result = await postal_discovery_service.discover_city_areas(
            city=payload.city,
            state=payload.state or "Gujarat",
            country=payload.country or "India",
            district=payload.district,
            force_refresh=bool(payload.force_refresh)
        )

        # Automatically update settings with the discovered areas for the active scraping pipeline
        await update_settings({
            "city": payload.city,
            "state": payload.state or "Gujarat",
            "country": payload.country or "India",
            "district": result.get("district") or payload.district or payload.city,
            "discovered_areas": result.get("areas", []),
            "discovered_pincodes": result.get("pincodes", []),
            "current_area_index": 0,
            "location_mode": "custom_city" if payload.city.lower() != "kutch district" else "kutch_systematic"
        }, user_email=target_email)

        return {
            "success": True,
            "message": f"Successfully discovered {result.get('total_areas', 0)} areas across {len(result.get('pincodes', []))} PIN codes for {payload.city}.",
            "data": result
        }
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] Area discovery failed: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Area discovery failed: {str(e)}"
        )


@router.post("/discover-areas-gemini")
async def discover_city_areas_gemini_playwright(
    payload: DiscoverAreasGeminiRequest,
    user_email: Optional[str] = Query(None),
    current_user: UserInDB = Depends(require_kutch_tour_guide)
) -> Any:
    """
    Launch Playwright to open https://gemini.google.com, send the exhaustive
    location discovery prompt for Country -> State -> City, fetch Gemini's response,
    persist the discovered areas, and automatically schedule them city-wise.
    """
    try:
        from app.services.gemini_playwright_discovery_service import (
            gemini_playwright_discovery_service,
        )

        target_email = resolve_target_user_email(current_user, user_email or payload.user_email)
        current_stats = await get_kpi_stats(user_email=target_email)
        active_keyword = (
            (payload.keyword or "").strip()
            or (current_stats.get("keyword") if current_stats else "")
            or "Travel Agency"
        )

        result = await gemini_playwright_discovery_service.discover_city_areas_via_gemini(
            city=payload.city,
            state=payload.state,
            country=payload.country,
            keyword=active_keyword,
            force_refresh=bool(payload.force_refresh),
        )

        discovered_areas = result.get("areas", [])
        location_mode = (
            "kutch_systematic"
            if "kutch" in payload.city.lower()
            else "custom_city"
        )

        await update_settings(
            {
                "is_configured": True,
                "is_active": True,
                "city": payload.city.strip(),
                "state": payload.state.strip(),
                "country": payload.country.strip(),
                "district": payload.city.strip(),
                "discovered_areas": discovered_areas,
                "discovered_pincodes": [],
                "current_area_index": 0,
                "location_mode": location_mode,
                "gemini_raw_response": result.get("raw_response", ""),
                "last_discovery_source": "gemini_playwright",
            },
            user_email=target_email,
        )

        # Automatically schedule all received areas city-wise
        stats = await get_kpi_stats(user_email=target_email)
        sched_time = (stats.get("schedule_time") if stats else None) or "00:00"
        tz_name = (stats.get("timezone") if stats else None) or "Asia/Kolkata"
        scheduled = False
        try:
            from app.main import scheduler
            from app.services.scheduled_tasks_service import schedule_auto_leadfinder_job

            schedule_auto_leadfinder_job(
                scheduler,
                user_email=target_email,
                schedule_time=sched_time,
                is_active=True,
                tz_name=tz_name,
            )
            scheduled = True
        except Exception as sched_err:
            logger.warning(
                f"[AUTO_LEADFINDER_API] Failed to auto-schedule OptiAI areas for {target_email}: {sched_err}"
            )

        return {
            "success": True,
            "message": (
                f"Discovered {result.get('total_areas', 0)} areas for {payload.city} via OptiAI "
                f"and automatically scheduled city-wise."
            ),
            "data": {
                **result,
                "scheduled": scheduled,
                "schedule_time": sched_time,
            },
        }
    except ValueError as ve:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(ve),
        )
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] OptiAI Playwright discovery failed: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"OptiAI area discovery failed: {str(e)}"
        )


@router.get("/discovered-areas")
async def get_active_discovered_areas(
    user_email: Optional[str] = Query(None),
    current_user: UserInDB = Depends(require_kutch_tour_guide)
) -> Any:
    """
    Retrieve currently loaded discovered postal areas and their Google Maps queries for the target user.
    """
    try:
        target_email = resolve_target_user_email(current_user, user_email)
        stats = await get_kpi_stats(user_email=target_email)
        return {
            "success": True,
            "city": stats.get("city", "Bhuj"),
            "district": stats.get("district", "Kachchh"),
            "state": stats.get("state", "Gujarat"),
            "country": stats.get("country", "India"),
            "pincodes": stats.get("discovered_pincodes", []),
            "total_areas": len(stats.get("discovered_areas", [])),
            "current_area_index": stats.get("current_area_index", 0),
            "areas": stats.get("discovered_areas", [])
        }
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] Failed to get discovered areas: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch discovered areas: {str(e)}"
        )


@router.post("/run-now")
async def trigger_manual_run(
    background_tasks: BackgroundTasks,
    user_email: Optional[str] = Query(None),
    current_user: UserInDB = Depends(require_kutch_tour_guide)
) -> Any:
    """
    Manually trigger an immediate scraping run in the background for the target user.
    Synchronously creates the RUNNING record in MongoDB so UI metrics and trackers update with 0 latency.
    """
    try:
        db = db_instance.db if db_instance.db is not None else get_db()
        if hasattr(db, "_db"):
            db = db._db
        target_email = resolve_target_user_email(current_user, user_email).strip().lower()

        # Check if scraping is already actively running for this user
        active_run = await db["auto_leadfinder_runs"].find_one({
            "status": "RUNNING",
            "user_email": {"$regex": f"^{re.escape(target_email)}$", "$options": "i"}
        })
        now_utc = datetime.now(timezone.utc)
        if active_run:
            if not is_run_stale(active_run, now_utc):
                return {
                    "success": True,
                    "already_running": True,
                    "run_id": str(active_run["_id"]),
                    "message": f"Scraping is already active for {target_email}."
                }
            # Mark stale run as completed/cleaned before starting a new one
            from app.services.auto_leadfinder_service import _get_run_completion_state
            stale_target = active_run.get("target_for_this_run") or active_run.get("daily_limit_target") or 500
            stale_state = _get_run_completion_state(active_run.get("total_collected", 0), stale_target)
            await db["auto_leadfinder_runs"].update_one(
                {"_id": active_run["_id"]},
                {"$set": {**stale_state, "completed_at": now_utc}},
            )

        # Check user settings & remaining daily target
        stats = await get_kpi_stats(user_email=target_email, db=db)
        settings = await get_or_create_settings(user_email=target_email, db=db)
        is_kutch_target = target_email == TARGET_USER_EMAIL.lower()
        target_city = (settings.get("city") or "").strip()
        target_kw = (settings.get("keyword") or "").strip()

        if not is_kutch_target and (not target_city or not target_kw):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Target city and search keyword must be configured before starting Auto LeadFinder."
            )

        daily_limit = max(int(settings.get("daily_limit") or 500), 1)
        today_collected = int(stats.get("today_leads_collected") or 0)
        remaining_target = max(daily_limit - today_collected, 0)
        if remaining_target <= 0:
            return {
                "success": True,
                "target_already_met": True,
                "message": f"Daily target of {daily_limit} leads is already completed today ({today_collected}/{daily_limit}).",
            }

        # Synchronously pre-create RUNNING document in DB
        run_id = ObjectId()
        now_ist = datetime.now(KOLKATA_TZ)
        target_country = settings.get("country") or ("India" if is_kutch_target else "")
        target_state = settings.get("state") or ("Gujarat" if is_kutch_target else "")
        location_mode = settings.get("location_mode", "custom_city" if not is_kutch_target else "kutch_systematic")
        is_custom_city = location_mode == "custom_city" and target_city and "kutch" not in target_city.lower()

        user_id_val = str(getattr(current_user, "id", None) or getattr(current_user, "_id", ""))
        target_user_doc = await db["users"].find_one({"email": {"$regex": f"^{re.escape(target_email)}$", "$options": "i"}})
        billing_user_id = str(target_user_doc["_id"]) if target_user_doc else user_id_val
        if billing_user_id:
            from app.services.credit_service import FEATURE_AUTO_LEADFINDER
            from app.services.credit_pricing_service import validate_credits_for_feature
            await validate_credits_for_feature(
                db,
                user_id=billing_user_id,
                feature_key=FEATURE_AUTO_LEADFINDER,
                quantity=1,
            )

        run_doc = {
            "_id": run_id,
            "user_id": billing_user_id if billing_user_id else None,
            "user_email": target_email,
            "run_date": now_ist.strftime("%Y-%m-%d"),
            "trigger_type": "MANUAL",
            "status": "RUNNING",
            "started_at": now_utc,
            "last_heartbeat": now_utc,
            "completed_at": None,
            "daily_limit_target": daily_limit,
            "target_for_this_run": remaining_target,
            "daily_collected_before_run": today_collected,
            "location_mode": "custom_city" if is_custom_city else "kutch_systematic",
            "target_country": target_country,
            "target_state": target_state,
            "target_city": target_city or ("Kutch district" if is_kutch_target else ""),
            "total_collected": 0,
            "duplicates_filtered": 0,
            "localities_processed": [],
            "error_message": None,
        }
        await db["auto_leadfinder_runs"].insert_one(run_doc)
        await db["auto_leadfinder_settings"].update_one(
            {"user_email": {"$regex": f"^{re.escape(target_email)}$", "$options": "i"}},
            {"$set": {"is_running": True, "active_run_id": str(run_id)}}
        )

        background_tasks.add_task(
            run_auto_leadfinder_pipeline,
            trigger_type="MANUAL",
            target_user_email=target_email,
            run_id=run_id
        )
        return {
            "success": True,
            "run_id": str(run_id),
            "message": f"Lead scraping started for {target_city or target_email}!"
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] Failed to trigger manual run: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to start scraping: {str(e)}"
        )


@router.get("/assignable-users")
async def get_assignable_users(
    current_user: UserInDB = Depends(require_admin)
) -> Any:
    """
    List registered users for Admin context switcher and assignment.
    """
    try:
        from app.db.database import get_db, db_instance
        db = db_instance.db if db_instance.db is not None else get_db()
        if hasattr(db, "_db"):
            db = db._db

        cursor = db["users"].find({"account_status": {"$ne": "Deactivated"}}).sort("full_name", 1)
        users = await cursor.to_list(length=300)
        return {
            "success": True,
            "data": [
                {
                    "id": str(u["_id"]),
                    "email": u.get("email", ""),
                    "full_name": u.get("full_name") or u.get("email", ""),
                    "role": u.get("role", "USER"),
                    "company_name": u.get("company_name", "")
                }
                for u in users
            ]
        }
    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER_API] Failed to fetch assignable users: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch assignable users: {str(e)}"
        )


@router.get("/campaigns")
async def list_auto_leadfinder_campaigns_endpoint(
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    user_email: Optional[str] = Query(None),
    current_user: UserInDB = Depends(require_kutch_tour_guide),
    db=Depends(get_db),
) -> Any:
    """List Auto LeadFinder search campaigns synchronized with execution & search_jobs records."""
    raw_db = getattr(db, "_db", db)
    is_admin = _is_admin_user(current_user)
    target_email = (
        user_email.strip().lower()
        if is_admin and user_email and user_email.strip()
        else (getattr(current_user, "email", "") or "").strip().lower()
    )
    res = await get_auto_leadfinder_campaigns(
        user_email=target_email,
        is_admin=is_admin and not (user_email and user_email.strip()),
        skip=skip,
        limit=limit,
        db=raw_db,
    )
    return {"success": True, **res}


@router.get("/campaigns/{campaign_id}")
async def get_auto_leadfinder_campaign_detail_endpoint(
    campaign_id: str,
    current_user: UserInDB = Depends(require_kutch_tour_guide),
    db=Depends(get_db),
) -> Any:
    """Retrieve detailed area-wise execution & linked search_jobs for an Auto LeadFinder campaign."""
    raw_db = getattr(db, "_db", db)
    is_admin = _is_admin_user(current_user)
    user_email = (getattr(current_user, "email", "") or "").strip().lower()
    detail = await get_auto_leadfinder_campaign_detail(
        campaign_id=campaign_id,
        user_email=user_email,
        is_admin=is_admin,
        db=raw_db,
    )
    if not detail:
        raise HTTPException(status_code=404, detail="Campaign not found")
    return {"success": True, "data": detail}


@router.post("/campaigns/{campaign_id}/pause")
async def pause_auto_leadfinder_campaign_endpoint(
    campaign_id: str,
    current_user: UserInDB = Depends(require_kutch_tour_guide),
    db=Depends(get_db),
) -> Any:
    raw_db = getattr(db, "_db", db)
    try:
        res = await pause_campaign_run(
            campaign_id=campaign_id,
            user_email=getattr(current_user, "email", ""),
            is_admin=_is_admin_user(current_user),
            db=raw_db,
        )
        return {"success": True, **res}
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/campaigns/{campaign_id}/resume")
async def resume_auto_leadfinder_campaign_endpoint(
    campaign_id: str,
    current_user: UserInDB = Depends(require_kutch_tour_guide),
    db=Depends(get_db),
) -> Any:
    raw_db = getattr(db, "_db", db)
    try:
        res = await resume_campaign_run(
            campaign_id=campaign_id,
            user_email=getattr(current_user, "email", ""),
            is_admin=_is_admin_user(current_user),
            db=raw_db,
        )
        return {"success": True, **res}
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/campaigns/{campaign_id}/cancel")
async def cancel_auto_leadfinder_campaign_endpoint(
    campaign_id: str,
    current_user: UserInDB = Depends(require_kutch_tour_guide),
    db=Depends(get_db),
) -> Any:
    raw_db = getattr(db, "_db", db)
    try:
        res = await cancel_campaign_run(
            campaign_id=campaign_id,
            user_email=getattr(current_user, "email", ""),
            is_admin=_is_admin_user(current_user),
            db=raw_db,
        )
        return {"success": True, **res}
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
