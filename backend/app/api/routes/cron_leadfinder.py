import asyncio
import logging
import re
import time
import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.api.dependencies import require_cron_leadfinder_access
from app.models.user import UserInDB
from app.services.cron_leadfinder_areas import (
    delete_user_stored_areas,
    discover_and_store_user_areas,
    get_user_stored_areas,
)
from app.services.cron_leadfinder_runner import (
    get_user_cron_config,
    get_user_cron_monitor,
    remove_cron_leadfinder_job,
    save_user_cron_config,
    schedule_cron_leadfinder_job,
    start_user_auto_leadfinder_run,
    stop_user_auto_leadfinder,
)

logger = logging.getLogger("cron_leadfinder.route")

router = APIRouter()

_JOB_TTL_SECONDS = 900
_area_jobs: Dict[str, Dict[str, Any]] = {}


class DiscoverAreasRequest(BaseModel):
    country: str = Field(..., min_length=1, max_length=120)
    country_code: str = Field("", max_length=16)
    state: str = Field("", max_length=120)
    state_code: str = Field("", max_length=16)
    city: str = Field(..., min_length=1, max_length=120)


def _prune_expired_jobs() -> None:
    now = time.monotonic()
    expired = [
        jid
        for jid, job in _area_jobs.items()
        if now - job.get("updated_at", now) > _JOB_TTL_SECONDS
    ]
    for jid in expired:
        _area_jobs.pop(jid, None)


async def _run_area_discovery_job(
    *,
    job_id: str,
    user_id: str,
    user_email: str,
    payload: DiscoverAreasRequest,
) -> None:
    try:
        result = await asyncio.wait_for(
            discover_and_store_user_areas(
                user_id=user_id,
                user_email=user_email,
                country=payload.country,
                country_code=payload.country_code,
                state=payload.state,
                state_code=payload.state_code,
                city=payload.city,
            ),
            timeout=150.0,
        )
        _area_jobs[job_id].update(
            {
                "status": "completed",
                "result": result,
                "error": None,
                "updated_at": time.monotonic(),
            }
        )
    except asyncio.TimeoutError:
        logger.warning(f"Area discovery job {job_id} timed out for city={payload.city}")
        _area_jobs[job_id].update(
            {
                "status": "failed",
                "error": "Area discovery timed out while waiting for Opti Scrapper response. Please try again.",
                "updated_at": time.monotonic(),
            }
        )
    except Exception as exc:
        logger.error(f"Area discovery job {job_id} failed: {exc}", exc_info=True)
        safe_error = re.sub(r"\bgemini\b", "Opti Scrapper", str(exc) or "", flags=re.IGNORECASE).strip()
        _area_jobs[job_id].update(
            {
                "status": "failed",
                "error": safe_error or "Failed to discover city areas.",
                "updated_at": time.monotonic(),
            }
        )


@router.get("/areas")
async def get_my_cron_areas(
    current_user: UserInDB = Depends(require_cron_leadfinder_access),
):
    """Return the current user's stored Cron LeadFinder areas."""
    user_id = str(current_user.id)
    doc = await get_user_stored_areas(user_id)
    return {
        "success": True,
        "data": doc,
    }


@router.delete("/areas")
async def clear_my_cron_areas(
    current_user: UserInDB = Depends(require_cron_leadfinder_access),
):
    """Clear the current user's stored Cron LeadFinder areas."""
    user_id = str(current_user.id)
    await delete_user_stored_areas(user_id)
    return {
        "success": True,
    }


@router.post("/discover-areas", status_code=status.HTTP_202_ACCEPTED)
async def start_area_discovery(
    payload: DiscoverAreasRequest,
    current_user: UserInDB = Depends(require_cron_leadfinder_access),
):
    """
    Start background Playwright + Gemini Web area discovery for the selected Country, State, and City.
    Results are stored per-user in MongoDB.
    """
    _prune_expired_jobs()
    user_id = str(current_user.id)
    user_email = (current_user.email or "").strip().lower()

    # Reuse an already-running job for the same user & city if active
    for existing_id, job in _area_jobs.items():
        if (
            job.get("user_id") == user_id
            and job.get("status") == "running"
            and job.get("city", "").strip().lower() == payload.city.strip().lower()
        ):
            return {
                "success": True,
                "job_id": existing_id,
                "status": "running",
                "city": payload.city.strip(),
            }

    job_id = str(uuid.uuid4())
    _area_jobs[job_id] = {
        "job_id": job_id,
        "user_id": user_id,
        "city": payload.city.strip(),
        "status": "running",
        "result": None,
        "error": None,
        "updated_at": time.monotonic(),
    }

    asyncio.create_task(
        _run_area_discovery_job(
            job_id=job_id,
            user_id=user_id,
            user_email=user_email,
            payload=payload,
        )
    )

    return {
        "success": True,
        "job_id": job_id,
        "status": "running",
        "city": payload.city.strip(),
    }


class CronConfigRequest(BaseModel):
    country_code: str = Field("", max_length=16)
    country: str = Field("", max_length=120)
    state_code: str = Field("", max_length=16)
    state: str = Field("", max_length=120)
    city: str = Field("", max_length=120)
    keyword: str = Field("", max_length=300)
    keywords: Optional[List[str]] = None
    target_cap: str = Field("ALL", max_length=40)
    daily_limit: int = Field(500, ge=1, le=50000)
    hour: str = Field("12", max_length=4)
    minute: str = Field("05", max_length=4)
    period: str = Field("AM", max_length=4)
    timezone: str = Field("Asia/Kolkata (IST)", max_length=80)
    selected_areas: Optional[List[str]] = None
    city_queue: Optional[List[str]] = None
    reset_city_queue: bool = False
    is_active: bool = False


@router.get("/config")
async def get_my_cron_config(
    current_user: UserInDB = Depends(require_cron_leadfinder_access),
):
    """Fetch the user's persisted Cron LeadFinder configuration."""
    doc = await get_user_cron_config(str(current_user.id))
    return {"success": True, "data": doc}


@router.put("/config")
async def upsert_my_cron_config(
    payload: CronConfigRequest,
    current_user: UserInDB = Depends(require_cron_leadfinder_access),
):
    """Save the user's Cron LeadFinder configuration and sync their daily APScheduler job."""
    user_id = str(current_user.id)
    user_email = (current_user.email or "").strip().lower()
    saved = await save_user_cron_config(
        user_id=user_id,
        user_email=user_email,
        payload=payload.model_dump(),
    )
    try:
        from app.main import scheduler
        if saved.get("is_active"):
            schedule_cron_leadfinder_job(scheduler, user_id, saved)
        else:
            remove_cron_leadfinder_job(scheduler, user_id)
    except Exception as exc:
        logger.warning(f"Scheduler sync skipped after config save for {user_id}: {exc}")

    return {"success": True, "data": saved}


@router.post("/run")
async def run_cron_leadfinder_now(
    current_user: UserInDB = Depends(require_cron_leadfinder_access),
):
    """Trigger an immediate area-wise Auto LeadFinder run for the current user."""
    user_id = str(current_user.id)
    cfg = await get_user_cron_config(user_id)
    if not cfg or not (cfg.get("keyword") or cfg.get("keywords")) or not cfg.get("city"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please configure and save your target city and keyword before running.",
        )
    areas_doc = await get_user_stored_areas(user_id)
    if (not areas_doc or not areas_doc.get("areas")) and not cfg.get("city_queue"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No discovered areas found for your city. Please wait for area discovery to finish.",
        )
    res = await start_user_auto_leadfinder_run(user_id, trigger_type="manual")
    return {"success": True, **res}


@router.post("/stop")
async def stop_cron_leadfinder_now(
    current_user: UserInDB = Depends(require_cron_leadfinder_access),
):
    """Stop any currently running Auto LeadFinder execution for the current user."""
    res = await stop_user_auto_leadfinder(str(current_user.id))
    return {"success": True, **res}


@router.post("/stop-all")
async def stop_all_leadfinder_processes(
    current_user: UserInDB = Depends(require_cron_leadfinder_access),
):
    """
    Force-stop ALL running Auto LeadFinder executions and ALL active/queued
    search jobs for the current user so every scraper & browser tab halts cleanly.
    """
    from app.db.database import get_db
    from app.services.search_engine.api import SearchEngineAPI

    uid = str(current_user.id)
    cron_res = await stop_user_auto_leadfinder(uid)

    stopped_search_jobs = 0
    db = get_db()
    if db is not None:
        search_api = SearchEngineAPI()
        active_cursor = db["search_jobs"].find(
            {
                "user_id": uid,
                "status": {"$in": ["RUNNING", "QUEUED", "PENDING", "PROCESSING"]},
            },
            {"_id": 1},
        )
        active_jobs = await active_cursor.to_list(length=200)
        for job_doc in active_jobs:
            jid = str(job_doc.get("_id") or "")
            if not jid:
                continue
            try:
                await search_api.stop_job(jid)
                stopped_search_jobs += 1
            except Exception:
                pass

    return {
        "success": True,
        **cron_res,
        "stopped_search_jobs": stopped_search_jobs,
    }


@router.get("/monitor")
async def get_cron_leadfinder_monitor(
    current_user: UserInDB = Depends(require_cron_leadfinder_access),
):
    """Return live stats, active run progress, area queue, and recent run history."""
    from app.db.database import get_db

    uid = str(current_user.id)
    data = await get_user_cron_monitor(uid)
    active_search_jobs_count = 0
    db = get_db()
    if db is not None:
        try:
            active_search_jobs_count = int(
                await db["search_jobs"].count_documents(
                    {
                        "user_id": uid,
                        "status": {"$in": ["RUNNING", "QUEUED", "PENDING", "PROCESSING"]},
                    }
                )
            )
        except Exception:
            active_search_jobs_count = 0
    data["active_search_jobs_count"] = active_search_jobs_count
    return {"success": True, "data": data}


@router.get("/discover-areas/{job_id}")
async def get_area_discovery_status(
    job_id: str,
    current_user: UserInDB = Depends(require_cron_leadfinder_access),
):
    """Poll the status of a background area discovery job."""
    _prune_expired_jobs()
    job = _area_jobs.get(job_id)
    if not job or job.get("user_id") != str(current_user.id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Area discovery job not found.",
        )

    return {
        "success": True,
        "job_id": job_id,
        "status": job["status"],
        "city": job["city"],
        "data": job.get("result"),
        "error": job.get("error"),
    }
