from fastapi import APIRouter, Depends, HTTPException, Response, Request
from fastapi.responses import FileResponse
from typing import Any, Dict, List, Optional
from datetime import datetime, timezone
import asyncio
import os
import time
import json
import re
from urllib.parse import unquote_plus
from bson import ObjectId
import io
import openpyxl
from pydantic import BaseModel
from motor.motor_asyncio import AsyncIOMotorDatabase
from app.db.database import get_db
from app.api.dependencies import get_current_user, RequireRole
from app.models.user import UserInDB
from app.models.lead import LeadCreate, LeadResponse, PaginatedLeadResponse, build_lead_response
from app.core.analysis_status import (
    ACTIVE_ANALYSIS_JOB_STATUSES,
    ACTIVE_ANALYSIS_QUEUE_STATUSES,
    ANALYSIS_STALE_SECONDS,
    RUNNING_ANALYSIS_JOB_STATUSES,
)
from app.core.logger import logger

router = APIRouter()

async def _reconcile_lead_ai_status(lead: dict, db: AsyncIOMotorDatabase) -> dict:
    """Self-healing helper: ensure lead ai_analysis state accurately reflects genuine worker jobs.
    Prevents leads from being orphaned in infinite 'Queued' or 'Analyzing...' state,
    and ensures active/completed/failed jobs in ai_analysis_jobs are reflected on the lead."""
    if not isinstance(lead, dict):
        return lead

    ai = lead.get("ai_analysis")
    if not isinstance(ai, dict):
        ai = {}
        lead["ai_analysis"] = ai

    raw_status = str(ai.get("analysis_status") or ai.get("status") or "").lower()
    lead_id_str = str(lead.get("_id", ""))
    if not lead_id_str:
        return lead

    id_filters = [lead_id_str]
    if ObjectId.is_valid(lead_id_str):
        id_filters.append(ObjectId(lead_id_str))

    has_score = bool(
        (lead.get("ai_score") and lead.get("ai_score") > 0) or
        (ai.get("overall_score") and ai.get("overall_score") > 0) or
        (ai.get("overall_ai_score") and ai.get("overall_ai_score") > 0) or
        (lead.get("lead_score") and lead.get("lead_score") > 0)
    )

    now = datetime.now(timezone.utc)

    # 1. Query the latest job associated with this lead (direct or linked in bulk)
    job_query = {
        "$or": [
            {"lead_id": {"$in": id_filters}},
            {"linked_lead_ids": lead_id_str}
        ]
    }

    try:
        latest_job = await db["ai_analysis_jobs"].find_one(job_query, sort=[("_id", -1)])
    except Exception as job_err:
        logger.warning(f"Failed to lookup ai_analysis_jobs for lead {lead_id_str}: {job_err}")
        latest_job = None

    if latest_job:
        job_status = str(latest_job.get("status") or "").upper()

        if job_status in ACTIVE_ANALYSIS_JOB_STATUSES:
            is_running = job_status in RUNNING_ANALYSIS_JOB_STATUSES
            age_seconds = 0

            # Waiting/queued jobs are not stale just because a large queue has
            # not reached them yet. Only apply the timeout to jobs that a
            # worker has actually claimed and started processing.
            if is_running:
                job_updated = latest_job.get("updated_at") or latest_job.get("started_at") or latest_job.get("created_at")
                if job_updated:
                    if isinstance(job_updated, str):
                        try:
                            job_updated = datetime.fromisoformat(job_updated.replace('Z', '+00:00'))
                        except Exception:
                            job_updated = None
                    if isinstance(job_updated, datetime) and job_updated.tzinfo is None:
                        job_updated = job_updated.replace(tzinfo=timezone.utc)
                    age_seconds = (now - job_updated).total_seconds() if isinstance(job_updated, datetime) else 0

            if is_running and age_seconds > ANALYSIS_STALE_SECONDS:
                # Running job has not reported progress within the worker's
                # stale threshold -> treat as permanently failed.
                await db["ai_analysis_jobs"].update_one(
                    {"_id": latest_job["_id"]},
                    {"$set": {
                        "status": "FAILED",
                        "error_message": f"Analysis timed out after {ANALYSIS_STALE_SECONDS}s.",
                        "updated_at": now,
                    }}
                )
                new_status = "Completed" if has_score else "Failed"
                stage_label = "Completed" if has_score else "Analysis timed out. Please retry."
                prog_val = 100 if has_score else 0
                ai["analysis_status"] = new_status
                ai["status"] = new_status
                ai["stage"] = stage_label
                ai["progress"] = prog_val
                await db["leads"].update_one(
                    {"_id": lead["_id"]},
                    {"$set": {
                        "ai_analysis.analysis_status": new_status,
                        "ai_analysis.status": new_status,
                        "ai_analysis.stage": stage_label,
                        "ai_analysis.progress": prog_val,
                        "updated_at": now,
                    }}
                )
            else:
                # Sync real-time progress and stage from the active job.
                canonical_status = "Analyzing" if is_running else "Queued"
                ai["analysis_status"] = canonical_status
                ai["status"] = canonical_status
                ai["progress"] = latest_job.get("progress") if latest_job.get("progress") is not None else (25 if canonical_status == "Analyzing" else 10)
                ai["stage"] = latest_job.get("current_stage") or ("Analyzing website..." if canonical_status == "Analyzing" else "Queued for AI analysis")
                ai["queue_id"] = str(latest_job.get("queue_id") or "")
                started_dt = latest_job.get("started_at") or latest_job.get("created_at") or now
                ai["analysis_started_at"] = started_dt

        elif job_status in {"COMPLETED", "SUCCESS", "PARTIAL_SUCCESS"}:
            if raw_status not in {"completed", "done", "partial_success", "success"}:
                ai["analysis_status"] = "Completed"
                ai["status"] = "Completed"
                ai["progress"] = 100
                ai["stage"] = "Completed"
                if latest_job.get("overall_ai_score") and not lead.get("ai_score"):
                    lead["ai_score"] = latest_job["overall_ai_score"]
                    ai["overall_ai_score"] = latest_job["overall_ai_score"]

        elif job_status in {"FAILED", "CANCELLED", "TIMEOUT"}:
            if raw_status not in {"completed", "done", "partial_success", "success", "failed"}:
                ai["analysis_status"] = "Failed"
                ai["status"] = "Failed"
                ai["progress"] = 0
                ai["stage"] = latest_job.get("error_message") or "Analysis failed. Please retry."
                await db["leads"].update_one(
                    {"_id": lead["_id"]},
                    {"$set": {
                        "ai_analysis.analysis_status": "Failed",
                        "ai_analysis.status": "Failed",
                        "ai_analysis.stage": ai["stage"],
                        "ai_analysis.progress": 0,
                        "updated_at": now,
                    }}
                )

    else:
        # No job record found in ai_analysis_jobs
        if has_score:
            ai["analysis_status"] = "Completed"
            ai["status"] = "Completed"
            ai["progress"] = 100
            ai["stage"] = "Completed"
        elif raw_status in {"queued", "running", "analyzing", "processing", "in_progress", "started", "collecting", "scoring", "saving", "waiting", "pending"}:
            started_at = ai.get("analysis_started_at") or ai.get("started_at")
            age_seconds = 0
            if started_at:
                if isinstance(started_at, str):
                    try:
                        started_at = datetime.fromisoformat(started_at.replace('Z', '+00:00'))
                    except Exception:
                        started_at = None
                if isinstance(started_at, datetime):
                    if started_at.tzinfo is None:
                        started_at = started_at.replace(tzinfo=timezone.utc)
                    age_seconds = (now - started_at).total_seconds()

            queue_id = ai.get("queue_id")
            has_active_queue = False
            if queue_id:
                q_obj = ObjectId(queue_id) if ObjectId.is_valid(str(queue_id)) else str(queue_id)
                q = await db["ai_analysis_queues"].find_one({"_id": q_obj, "status": {"$in": list(ACTIVE_ANALYSIS_QUEUE_STATUSES)}})
                if q:
                    q_updated = q.get("updated_at") or q.get("created_at")
                    if isinstance(q_updated, str):
                        try:
                            q_updated = datetime.fromisoformat(q_updated.replace('Z', '+00:00'))
                        except Exception:
                            q_updated = None
                    if isinstance(q_updated, datetime) and q_updated.tzinfo is None:
                        q_updated = q_updated.replace(tzinfo=timezone.utc)
                    q_age = (now - q_updated).total_seconds() if isinstance(q_updated, datetime) else 999
                    has_active_queue = q_age <= ANALYSIS_STALE_SECONDS

            if (not started_at or age_seconds > ANALYSIS_STALE_SECONDS) and not has_active_queue:
                ai["analysis_status"] = "Failed"
                ai["status"] = "Failed"
                ai["stage"] = "Analysis incomplete. Please retry."
                ai["progress"] = 0
                await db["leads"].update_one(
                    {"_id": lead["_id"]},
                    {"$set": {
                        "ai_analysis.analysis_status": "Failed",
                        "ai_analysis.status": "Failed",
                        "ai_analysis.stage": "Analysis incomplete. Please retry.",
                        "ai_analysis.progress": 0,
                        "updated_at": now,
                    }}
                )
            else:
                ai["analysis_status"] = "Queued"
                ai["status"] = "Queued"
                if not ai.get("progress"):
                    ai["progress"] = 10
                if not ai.get("stage"):
                    ai["stage"] = "Queued for AI analysis"
        else:
            if not ai.get("analysis_status"):
                ai["analysis_status"] = "not_analyzed"
                ai["status"] = "not_analyzed"
                ai["progress"] = 0
                ai["stage"] = "Not Analyzed"

    return lead

class DBInfoResponse(BaseModel):
    total_leads: int
    db_name: str
    collection_name: str
    estimated_size: str
    current_time: str

class BulkIds(BaseModel):
    lead_ids: List[str]

class AssignLeadsRequest(BaseModel):
    lead_ids: List[str]
    user_id: Optional[str] = None
    user_email: Optional[str] = None
    visibility: Optional[str] = "visible"

class VisibilityUpdateRequest(BaseModel):
    lead_ids: List[str]
    visibility: str

class LeadIdsResponse(BaseModel):
    data: List[str]
    total: int


def _parse_filter_date(value: Optional[str], end_of_day: bool = False) -> Optional[datetime]:
    """Parse an ISO timestamp or YYYY-MM-DD date string into a naive UTC datetime."""
    if not value:
        return None
    raw = str(value).strip()
    if not raw:
        return None
    # Plain date YYYY-MM-DD
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw):
        try:
            dt = datetime.strptime(raw, "%Y-%m-%d")
            if end_of_day:
                return dt.replace(hour=23, minute=59, second=59, microsecond=999999)
            return dt
        except ValueError:
            return None
    # ISO 8601 datetime
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is not None:
            dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
        return dt
    except ValueError:
        return None


def _apply_ownership_visibility_filter(query: dict, current_user: UserInDB) -> dict:
    """Restrict non-admin users to leads they own or are assigned to and that are visible."""
    if current_user.role != "ADMIN":
        ownership_vis_clauses = [
            {
                "$or": [
                    {"user_id": current_user.id},
                    {"assigned_to": current_user.id},
                    {"assigned_user_email": current_user.email},
                ]
            },
            {"visibility": {"$ne": "hidden"}},
        ]
        if "$and" in query:
            query["$and"].extend(ownership_vis_clauses)
        else:
            query["$and"] = ownership_vis_clauses
    return query


_VALID_LIFECYCLES = ["discovered", "enriched", "qualified", "contacted", "excluded"]
_NO_EXPLICIT_LIFECYCLE = {"lifecycle_status": {"$nin": _VALID_LIFECYCLES}}
_PLACEHOLDER_CONTACT_LIST = [None, "", "N/A", "n/a", "None", "null", "-"]
_HAS_PHONE_CLAUSE = {
    "$or": [
        {"phone": {"$nin": _PLACEHOLDER_CONTACT_LIST}},
        {"primary_phone": {"$nin": _PLACEHOLDER_CONTACT_LIST}},
        {"phones.0": {"$exists": True}},
    ]
}
_HAS_EMAIL_CLAUSE = {
    "$or": [
        {"email": {"$nin": _PLACEHOLDER_CONTACT_LIST}},
        {"primary_email": {"$nin": _PLACEHOLDER_CONTACT_LIST}},
        {"emails.0": {"$exists": True}},
    ]
}
_HAS_CONTACT_CLAUSE = {"$or": _HAS_PHONE_CLAUSE["$or"] + _HAS_EMAIL_CLAUSE["$or"]}
_EXCLUDED_DERIVED = {
    "$or": [
        {"status": {"$regex": "^(excluded|archived|spam|invalid)$", "$options": "i"}},
        {"pipeline_stage": {"$regex": "^(lost|archived)$", "$options": "i"}},
    ]
}
_CONTACTED_DERIVED = {
    "$or": [
        {"last_contacted_at": {"$nin": [None, ""]}},
        {
            "pipeline_stage": {
                "$regex": "^(email sent|whatsapp sent|follow-up scheduled|meeting scheduled|proposal sent|negotiation|won)$",
                "$options": "i",
            }
        },
    ]
}
_QUALIFIED_DERIVED = {
    "$and": [
        {
            "$or": [
                {"ai_score": {"$gte": 60}},
                {"lead_score": {"$gte": 60}},
                {"ai_analysis.ai_score": {"$gte": 60}},
                {"ai_analysis.lead_score": {"$gte": 60}},
            ]
        },
        _HAS_CONTACT_CLAUSE,
    ]
}
_ENRICHED_DERIVED = {
    "$or": _HAS_EMAIL_CLAUSE["$or"]
    + [
        {
            "ai_analysis.analysis_status": {
                "$regex": "^(completed|complete|done|success|succeeded)$",
                "$options": "i",
            }
        },
        {
            "ai_analysis.status": {
                "$regex": "^(completed|complete|done|success|succeeded)$",
                "$options": "i",
            }
        },
    ]
}


def build_lifecycle_status_clause(ls_val: str) -> Dict[str, Any]:
    """
    Build a MongoDB filter matching both explicitly persisted lifecycle_status
    values and dynamically derived stages from normalize_lead_document().
    """
    stage = (ls_val or "").strip().lower()
    explicit_match = {"lifecycle_status": {"$regex": f"^{re.escape(stage)}$", "$options": "i"}}

    if stage == "excluded":
        derived_match = {"$and": [_NO_EXPLICIT_LIFECYCLE, _EXCLUDED_DERIVED]}
    elif stage == "contacted":
        derived_match = {"$and": [_NO_EXPLICIT_LIFECYCLE, {"$nor": [_EXCLUDED_DERIVED]}, _CONTACTED_DERIVED]}
    elif stage == "qualified":
        derived_match = {
            "$and": [
                _NO_EXPLICIT_LIFECYCLE,
                {"$nor": [_EXCLUDED_DERIVED, _CONTACTED_DERIVED]},
                _QUALIFIED_DERIVED,
            ]
        }
    elif stage == "enriched":
        derived_match = {
            "$and": [
                _NO_EXPLICIT_LIFECYCLE,
                {"$nor": [_EXCLUDED_DERIVED, _CONTACTED_DERIVED, _QUALIFIED_DERIVED]},
                _ENRICHED_DERIVED,
            ]
        }
    elif stage == "discovered":
        derived_match = {
            "$and": [
                _NO_EXPLICIT_LIFECYCLE,
                {"$nor": [_EXCLUDED_DERIVED, _CONTACTED_DERIVED, _QUALIFIED_DERIVED, _ENRICHED_DERIVED]},
            ]
        }
    else:
        return explicit_match

    return {"$or": [explicit_match, derived_match]}


def build_lead_filters(
    search_term: Optional[str] = None,
    job_id: Optional[str] = None,
    state: Optional[str] = None,
    district: Optional[str] = None,
    city: Optional[str] = None,
    location: Optional[str] = None,
    category: Optional[str] = None,
    has_website: Optional[bool] = None,
    has_phone: Optional[bool] = None,
    has_email: Optional[bool] = None,
    min_rating: Optional[float] = None,
    status: Optional[str] = None,
    assigned_to: Optional[str] = None,
    is_auto_lead: Optional[bool] = None,
    visibility: Optional[str] = None,
    user_id_alias: Optional[str] = None,
    area: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    lifecycle_status: Optional[str] = None,
    is_duplicate: Optional[bool] = None,
    campaign_id: Optional[str] = None,
) -> dict:
    """Build the Mongo query used to filter leads on the /leads page."""
    query: dict = {}

    # Combine independent filters with $and so each one keeps its own shape.
    filter_clauses = []
    if search_term and search_term.strip():
        escaped_term = re.escape(search_term.strip())
        regex_cond = {"$regex": escaped_term, "$options": "i"}
        filter_clauses.append({
            "$or": [
                {"name": regex_cond},
                {"business_name": regex_cond},
                {"contact_person": regex_cond},
                {"owner_name": regex_cond},
                {"contact_name": regex_cond},
                {"phone": regex_cond},
                {"primary_phone": regex_cond},
                {"phones": regex_cond},
                {"all_phones": regex_cond},
                {"whatsapp_number": regex_cond},
                {"email": regex_cond},
                {"primary_email": regex_cond},
                {"all_emails": regex_cond},
                {"emails": regex_cond},
                {"contact_discovery.primary_email": regex_cond},
                {"contact_discovery.all_emails": regex_cond},
                {"city": regex_cond},
                {"state": regex_cond},
                {"area": regex_cond},
                {"auto_scraped_area": regex_cond},
                {"search_area": regex_cond},
                {"address": regex_cond},
                {"country": regex_cond},
                {"category": regex_cond},
                {"search_keyword": regex_cond},
                {"website": regex_cond},
                {"tags": regex_cond},
            ]
        })
    if assigned_to:
        if assigned_to.lower() == "unassigned":
            filter_clauses.append({
                "$or": [
                    {"assigned_to": None},
                    {"assigned_to": ""},
                    {"assigned_to": {"$exists": False}},
                ]
            })
        else:
            or_parts = [
                {"assigned_to": assigned_to},
                {"user_id": assigned_to},
                {"owner_id": assigned_to},
                {"assigned_user_email": {"$regex": f"^{re.escape(assigned_to)}$", "$options": "i"}},
                {"assigned_to_email": {"$regex": f"^{re.escape(assigned_to)}$", "$options": "i"}},
                {"user_email": {"$regex": f"^{re.escape(assigned_to)}$", "$options": "i"}},
            ]
            if ObjectId.is_valid(assigned_to):
                or_parts.append({"assigned_to": ObjectId(assigned_to)})
                or_parts.append({"user_id": ObjectId(assigned_to)})
            if user_id_alias:
                or_parts.append({"user_id": user_id_alias})
                or_parts.append({"assigned_to": user_id_alias})
                if ObjectId.is_valid(user_id_alias):
                    or_parts.append({"user_id": ObjectId(user_id_alias)})
                    or_parts.append({"assigned_to": ObjectId(user_id_alias)})
            filter_clauses.append({"$or": or_parts})

    if is_auto_lead is True:
        filter_clauses.append({
            "$or": [
                {"is_auto_lead": True},
                {"source": "auto_leadfinder"},
                {"requested_provider": "Auto LeadFinder"},
            ]
        })
    elif is_auto_lead is False:
        filter_clauses.append({
            "$and": [
                {"is_auto_lead": {"$ne": True}},
                {"source": {"$ne": "auto_leadfinder"}},
                {"requested_provider": {"$ne": "Auto LeadFinder"}},
            ]
        })

    if campaign_id and campaign_id.strip():
        filter_clauses.append({"campaign_id": campaign_id.strip()})

    if job_id and area and is_auto_lead is None:
        combined_source_or = []
        job_ids = [j.strip() for j in unquote_plus(str(job_id)).split(",") if j.strip()]
        for j in job_ids:
            combined_source_or.extend([
                {"source_job_id": j},
                {"job_id": j},
                {"search_job_id": j},
            ])
        area_list = [a.strip() for a in unquote_plus(str(area)).split(",") if a.strip()]
        for a in area_list:
            combined_source_or.extend([
                {"auto_scraped_area": {"$regex": f"^\\s*{re.escape(a)}\\s*$", "$options": "i"}},
                {"area": {"$regex": f"^\\s*{re.escape(a)}\\s*$", "$options": "i"}},
                {"search_area": {"$regex": f"^\\s*{re.escape(a)}\\s*$", "$options": "i"}},
            ])
        filter_clauses.append({"$or": combined_source_or})
    else:
        if job_id:
            job_ids = [j.strip() for j in unquote_plus(str(job_id)).split(",") if j.strip()]
            multi_job_or = []
            for j in job_ids:
                multi_job_or.extend([
                    {"source_job_id": j},
                    {"job_id": j},
                    {"search_job_id": j},
                ])
            if multi_job_or:
                filter_clauses.append({"$or": multi_job_or})

        if area:
            area_list = [a.strip() for a in unquote_plus(str(area)).split(",") if a.strip()]
            multi_area_conds = []
            for a in area_list:
                multi_area_conds.extend([
                    {"auto_scraped_area": {"$regex": f"^\\s*{re.escape(a)}\\s*$", "$options": "i"}},
                    {"area": {"$regex": f"^\\s*{re.escape(a)}\\s*$", "$options": "i"}},
                    {"search_area": {"$regex": f"^\\s*{re.escape(a)}\\s*$", "$options": "i"}},
                ])
            if multi_area_conds:
                filter_clauses.append({"$or": multi_area_conds})

    has_email_fields = [
        {"email": {"$nin": [None, ""]}},
        {"emails.0": {"$exists": True}},
        {"contact_discovery.primary_email": {"$nin": [None, ""]}},
        {"contact_discovery.all_emails.0": {"$exists": True}},
        {"all_emails.0": {"$exists": True}},
    ]
    if has_email is True:
        filter_clauses.append({"$or": has_email_fields})
    elif has_email is False:
        filter_clauses.append({
            "$and": [
                {"email": {"$in": [None, ""]}},
                {"emails": {"$in": [None, []]}},
                {"contact_discovery.primary_email": {"$in": [None, ""]}},
                {"all_emails": {"$in": [None, []]}},
            ]
        })

    if state and state.strip():
        st_regex = {"$regex": f"^\\s*{re.escape(state.strip())}\\s*$", "$options": "i"}
        filter_clauses.append({
            "$or": [
                {"state": st_regex},
                {"auto_scraped_state": st_regex},
            ]
        })

    if district and district.strip():
        dist_regex = {"$regex": f"^\\s*{re.escape(district.strip())}\\s*$", "$options": "i"}
        filter_clauses.append({
            "$or": [
                {"district": dist_regex},
                {"auto_scraped_district": dist_regex},
                {
                    "$and": [
                        {"district": {"$in": [None, ""]}},
                        {"auto_scraped_district": {"$in": [None, ""]}},
                        {"$or": [{"city": dist_regex}, {"auto_scraped_city": dist_regex}]},
                    ]
                },
            ]
        })

    if location and location.strip():
        loc_regex = {"$regex": re.escape(location.strip()), "$options": "i"}
        filter_clauses.append({
            "$or": [
                {"city": loc_regex},
                {"auto_scraped_city": loc_regex},
                {"district": loc_regex},
                {"auto_scraped_district": loc_regex},
                {"state": loc_regex},
                {"auto_scraped_state": loc_regex},
                {"area": loc_regex},
                {"auto_scraped_area": loc_regex},
                {"search_area": loc_regex},
            ]
        })

    parsed_date_from = _parse_filter_date(date_from, end_of_day=False)
    parsed_date_to = _parse_filter_date(date_to, end_of_day=True)
    if parsed_date_from or parsed_date_to:
        date_range: dict = {}
        if parsed_date_from:
            date_range["$gte"] = parsed_date_from
        if parsed_date_to:
            date_range["$lte"] = parsed_date_to
        filter_clauses.append({"created_at": date_range})

    # City filter (matches both scraped city and auto_scraped_city)
    if city and city.strip():
        city_regex = {"$regex": re.escape(city.strip()), "$options": "i"}
        filter_clauses.append({
            "$or": [
                {"city": city_regex},
                {"auto_scraped_city": city_regex},
            ]
        })

    if visibility:
        query["visibility"] = visibility

    # Category / keyword filter
    if category and category.strip():
        cat_clean = category.strip()
        if cat_clean.upper() == "UNCATEGORIZED":
            filter_clauses.append({
                "$and": [
                    {"$or": [{"category": {"$in": [None, ""]}}, {"category": {"$regex": "^uncategorized$", "$options": "i"}}]},
                    {"$or": [{"search_keyword": {"$in": [None, ""]}}, {"search_keyword": {"$exists": False}}]},
                ]
            })
        else:
            cat_regex = {"$regex": re.escape(cat_clean), "$options": "i"}
            filter_clauses.append({
                "$or": [
                    {"category": cat_regex},
                    {"search_keyword": cat_regex},
                    {"keyword": cat_regex},
                ]
            })

    if has_website is True:
        query["website"] = {"$nin": [None, ""]}
    elif has_website is False:
        query["website"] = {"$in": [None, ""]}

    if has_phone is True:
        query["phone"] = {"$nin": [None, ""]}
    elif has_phone is False:
        query["phone"] = {"$in": [None, ""]}

    if min_rating is not None:
        query["google_rating"] = {"$gte": min_rating}

    if status and status != "ALL" and status.strip():
        query["status"] = {"$regex": f"^{re.escape(status.strip())}$", "$options": "i"}

    if lifecycle_status and lifecycle_status != "ALL" and lifecycle_status.strip():
        ls_val = lifecycle_status.strip().lower()
        if ls_val != "all":
            filter_clauses.append(build_lifecycle_status_clause(ls_val))

    if is_duplicate is True:
        query["is_duplicate"] = True
    elif is_duplicate is False:
        query["is_duplicate"] = {"$ne": True}

    if filter_clauses:
        if "$and" in query:
            query["$and"].extend(filter_clauses)
        else:
            query["$and"] = filter_clauses

    return query

class FavoriteUpdate(BaseModel):
    is_favorite: bool

class TagsUpdate(BaseModel):
    tags: List[str]
    
class NoteCreate(BaseModel):
    lead_id: str
    content: str

@router.get("/auto-areas")
async def get_auto_lead_areas(
    search: Optional[str] = None,
    keyword: Optional[str] = None,
    city: Optional[str] = None,
    category: Optional[str] = None,
    has_website: Optional[bool] = None,
    has_phone: Optional[bool] = None,
    has_email: Optional[bool] = None,
    min_rating: Optional[float] = None,
    status: Optional[str] = None,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    """Return distinct area names with counts matching the active filters for Auto Leads."""
    match_q = build_lead_filters(
        search_term=keyword or search,
        city=city,
        category=category,
        has_website=has_website,
        has_phone=has_phone,
        has_email=has_email,
        min_rating=min_rating,
        status=status,
        is_auto_lead=True,
    )
    if current_user.role != "ADMIN":
        ownership_vis_clauses = [
            {
                "$or": [
                    {"user_id": current_user.id},
                    {"assigned_to": current_user.id},
                    {"assigned_user_email": current_user.email},
                ]
            },
            {"visibility": {"$ne": "hidden"}},
        ]
        if "$and" in match_q:
            match_q["$and"].extend(ownership_vis_clauses)
        else:
            match_q["$and"] = ownership_vis_clauses

    pipeline = [
        {"$match": match_q},
        {
            "$project": {
                "area_val": {
                    "$trim": {
                        "input": {
                            "$cond": [
                                {"$and": [{"$ne": ["$auto_scraped_area", None]}, {"$ne": ["$auto_scraped_area", ""]}]},
                                "$auto_scraped_area",
                                {
                                    "$cond": [
                                        {"$and": [{"$ne": ["$area", None]}, {"$ne": ["$area", ""]}]},
                                        "$area",
                                        {"$ifNull": ["$search_area", ""]},
                                    ]
                                },
                            ]
                        }
                    }
                }
            }
        },
        {"$match": {"area_val": {"$nin": [None, ""]}}},
        {"$group": {"_id": "$area_val", "count": {"$sum": 1}}},
        {"$sort": {"count": -1}}
    ]
    results = await db["leads"].aggregate(pipeline).to_list(100)
    return [{"area": str(r["_id"]).strip(), "count": r["count"]} for r in results if str(r["_id"]).strip()]


@router.get("/filter-options")
async def get_lead_filter_options(
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db),
):
    """Return distinct locations (cities/states/areas), categories, and statuses for the user's leads."""
    base_match = _apply_ownership_visibility_filter({}, current_user)
    pipeline = [
        {"$match": base_match},
        {
            "$facet": {
                "cities": [
                    {"$match": {"city": {"$nin": [None, ""]}}},
                    {"$group": {"_id": "$city"}},
                    {"$sort": {"_id": 1}},
                    {"$limit": 200},
                ],
                "states": [
                    {"$match": {"state": {"$nin": [None, ""]}}},
                    {"$group": {"_id": "$state"}},
                    {"$sort": {"_id": 1}},
                    {"$limit": 100},
                ],
                "categories": [
                    {"$match": {"category": {"$nin": [None, "", "Uncategorized", "uncategorized", "UNCATEGORIZED"]}}},
                    {"$group": {"_id": "$category"}},
                    {"$sort": {"_id": 1}},
                    {"$limit": 200},
                ],
                "search_keywords": [
                    {"$match": {"search_keyword": {"$nin": [None, "", "Uncategorized", "uncategorized", "UNCATEGORIZED"]}}},
                    {"$group": {"_id": "$search_keyword"}},
                    {"$sort": {"_id": 1}},
                    {"$limit": 200},
                ],
                "statuses": [
                    {"$match": {"status": {"$nin": [None, ""]}}},
                    {"$group": {"_id": "$status"}},
                    {"$sort": {"_id": 1}},
                    {"$limit": 50},
                ],
            }
        },
    ]
    facets = await db["leads"].aggregate(pipeline).to_list(1)
    facet = facets[0] if facets else {}

    def _clean(items: list, exclude_uncategorized: bool = False) -> List[str]:
        seen = set()
        out = []
        for item in items:
            val = str(item.get("_id") or "").strip()
            if exclude_uncategorized and val.upper() == "UNCATEGORIZED":
                continue
            if val and val.lower() not in seen:
                seen.add(val.lower())
                out.append(val)
        return out

    cities = _clean(facet.get("cities", []))
    states = _clean(facet.get("states", []))
    locations = cities + [s for s in states if s.lower() not in {c.lower() for c in cities}]
    merged_categories = _clean(
        facet.get("categories", []) + facet.get("search_keywords", []),
        exclude_uncategorized=True,
    )
    merged_categories.sort(key=lambda s: s.lower())

    return {
        "cities": cities,
        "states": states,
        "locations": locations,
        "categories": merged_categories,
        "statuses": _clean(facet.get("statuses", [])),
    }


def _first_non_empty_expr(*fields: str) -> dict:
    """Build a MongoDB $cond chain returning the first non-empty string field."""
    expr: Any = ""
    for f in reversed(fields):
        val = {"$ifNull": [f, ""]}
        expr = {
            "$cond": [
                {"$ne": [val, ""]},
                val,
                expr,
            ]
        }
    return expr


@router.get("/location-hierarchy")
async def get_location_hierarchy(
    state: Optional[str] = None,
    district: Optional[str] = None,
    city: Optional[str] = None,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db),
):
    """Return cascading location options (State -> District -> City -> Area) from existing leads."""
    base_match = _apply_ownership_visibility_filter({}, current_user)

    # Apply parent filters to narrow down child locations dynamically
    parent_query = build_lead_filters(
        state=state,
        district=district,
        city=city,
    )
    if parent_query:
        if "$and" in base_match:
            base_match["$and"].extend(parent_query.get("$and", []))
        else:
            base_match = {**parent_query, **base_match}
            if "$and" in parent_query and "$and" in base_match:
                base_match["$and"] = parent_query["$and"] + base_match.get("$and", [])

    if not state:
        level = "state"
        target_expr = _first_non_empty_expr("$state", "$auto_scraped_state")
    elif not district:
        level = "district"
        target_expr = _first_non_empty_expr("$district", "$auto_scraped_district", "$city", "$auto_scraped_city")
    elif not city:
        level = "city"
        target_expr = _first_non_empty_expr("$city", "$auto_scraped_city", "$district", "$auto_scraped_district")
    else:
        level = "area"
        target_expr = _first_non_empty_expr("$auto_scraped_area", "$area", "$search_area")

    pipeline = [
        {"$match": base_match},
        {"$project": {"loc_val": {"$trim": {"input": {"$toString": target_expr}}}}},
        {"$match": {"loc_val": {"$nin": [None, ""]}}},
        {"$group": {"_id": "$loc_val", "count": {"$sum": 1}}},
        {"$sort": {"_id": 1}},
        {"$limit": 300},
    ]

    raw = await db["leads"].aggregate(pipeline).to_list(300)

    # Case-insensitive deduplication preserving highest count casing
    merged: dict = {}
    for r in raw:
        name = str(r.get("_id") or "").strip()
        if not name:
            continue
        key = name.lower()
        if key not in merged:
            merged[key] = {"name": name, "count": r.get("count", 0)}
        else:
            merged[key]["count"] += r.get("count", 0)

    items = sorted(merged.values(), key=lambda x: x["name"].lower())
    return {"level": level, "items": items}


@router.get("/summary")
async def get_leads_summary(
    search: Optional[str] = None,
    keyword: Optional[str] = None,
    job_id: Optional[str] = None,
    state: Optional[str] = None,
    district: Optional[str] = None,
    city: Optional[str] = None,
    location: Optional[str] = None,
    category: Optional[str] = None,
    assigned_to: Optional[str] = None,
    is_auto_lead: Optional[bool] = None,
    visibility: Optional[str] = None,
    area: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    campaign_id: Optional[str] = None,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db),
):
    """Return real-time lead counts by lifecycle stage and duplicate status."""
    search_term = keyword if keyword is not None else search
    user_id_alias = None
    if assigned_to and assigned_to.strip() and assigned_to.strip().lower() != "unassigned":
        val = assigned_to.strip()
        if "@" in val:
            matched_user = await db["users"].find_one(
                {"email": {"$regex": f"^{re.escape(val)}$", "$options": "i"}},
                {"_id": 1},
            )
            if matched_user:
                user_id_alias = str(matched_user["_id"])

    base_query = build_lead_filters(
        search_term=search_term,
        job_id=job_id,
        state=state,
        district=district,
        city=city,
        location=location,
        category=category,
        assigned_to=assigned_to,
        is_auto_lead=is_auto_lead,
        visibility=visibility,
        user_id_alias=user_id_alias,
        area=area,
        date_from=date_from,
        date_to=date_to,
        campaign_id=campaign_id,
    )
    _apply_ownership_visibility_filter(base_query, current_user)

    pipeline = [
        {"$match": base_query},
        {
            "$facet": {
                "total": [{"$count": "count"}],
                "discovered": [{"$match": build_lifecycle_status_clause("discovered")}, {"$count": "count"}],
                "enriched": [{"$match": build_lifecycle_status_clause("enriched")}, {"$count": "count"}],
                "qualified": [{"$match": build_lifecycle_status_clause("qualified")}, {"$count": "count"}],
                "contacted": [{"$match": build_lifecycle_status_clause("contacted")}, {"$count": "count"}],
                "excluded": [{"$match": build_lifecycle_status_clause("excluded")}, {"$count": "count"}],
                "duplicates": [{"$match": {"is_duplicate": True}}, {"$count": "count"}],
                "eas_sent": [{"$match": {"easyadserver_sent": True, "easyadserver_status": {"$nin": ["FAILED", "ERROR"]}}}, {"$count": "count"}],
                "eas_failed": [{"$match": {"easyadserver_sent": {"$ne": True}, "easyadserver_status": {"$in": ["FAILED", "ERROR"]}}}, {"$count": "count"}],
                "eas_pending": [{"$match": {"easyadserver_sent": {"$ne": True}, "easyadserver_status": {"$nin": ["FAILED", "ERROR"]}}}, {"$count": "count"}],
            }
        },
    ]
    res = await db["leads"].aggregate(pipeline).to_list(1)
    facet = res[0] if res else {}

    def _cnt(key: str) -> int:
        arr = facet.get(key) or []
        return int(arr[0].get("count", 0)) if arr else 0

    return {
        "total": _cnt("total"),
        "discovered": _cnt("discovered"),
        "enriched": _cnt("enriched"),
        "qualified": _cnt("qualified"),
        "contacted": _cnt("contacted"),
        "excluded": _cnt("excluded"),
        "duplicates": _cnt("duplicates"),
        "eas_sent": _cnt("eas_sent"),
        "eas_failed": _cnt("eas_failed"),
        "eas_pending": _cnt("eas_pending"),
    }


# Register both "" and "/" so GET /api/v1/leads (no trailing slash) resolves
# directly instead of issuing a 307 redirect. Behind nginx the redirect gets
# rewritten to /api/v1/api/v1/leads/ (double prefix) and 404s, which made the
# Leads page always render its empty state. This mirrors the search route.
@router.get("", response_model=PaginatedLeadResponse)
@router.get("/", response_model=PaginatedLeadResponse, include_in_schema=False)
async def get_leads(
    limit: int = 10,
    skip: int = 0,
    search: Optional[str] = None,
    keyword: Optional[str] = None,  # Alias for search
    job_id: Optional[str] = None,  # Filter leads belonging to a specific search session
    state: Optional[str] = None,
    district: Optional[str] = None,
    city: Optional[str] = None,
    location: Optional[str] = None,
    category: Optional[str] = None,
    has_website: Optional[bool] = None,
    has_phone: Optional[bool] = None,
    has_email: Optional[bool] = None,
    min_rating: Optional[float] = None,
    status: Optional[str] = None,
    assigned_to: Optional[str] = None,
    is_auto_lead: Optional[bool] = None,
    visibility: Optional[str] = None,
    area: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    lifecycle_status: Optional[str] = None,
    is_duplicate: Optional[bool] = None,
    campaign_id: Optional[str] = None,
    eas_status: Optional[str] = None,
    exclude_suppressed: Optional[bool] = None,
    sort_by: str = "created_at",
    sort_order: int = -1,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    # Use keyword if provided, otherwise use search
    search_term = keyword or search

    user_id_alias = None
    if assigned_to and "@" in assigned_to:
        matched_user = await db["users"].find_one({"email": {"$regex": f"^{re.escape(assigned_to)}$", "$options": "i"}})
        if matched_user:
            user_id_alias = str(matched_user["_id"])

    query = build_lead_filters(
        search_term=search_term,
        job_id=job_id,
        state=state,
        district=district,
        city=city,
        location=location,
        category=category,
        has_website=has_website,
        has_phone=has_phone,
        has_email=has_email,
        min_rating=min_rating,
        status=status,
        assigned_to=assigned_to,
        is_auto_lead=is_auto_lead,
        visibility=visibility,
        user_id_alias=user_id_alias,
        area=area,
        date_from=date_from,
        date_to=date_to,
        lifecycle_status=lifecycle_status,
        is_duplicate=is_duplicate,
        campaign_id=campaign_id,
    )
    if eas_status:
        eas_low = eas_status.strip().lower()
        eas_clauses: Optional[Dict[str, Any]] = None
        if eas_low == "sent":
            eas_clauses = {"easyadserver_sent": True, "easyadserver_status": {"$nin": ["FAILED", "ERROR"]}}
        elif eas_low == "failed":
            eas_clauses = {"easyadserver_sent": {"$ne": True}, "easyadserver_status": {"$in": ["FAILED", "ERROR"]}}
        elif eas_low == "pending":
            eas_clauses = {"easyadserver_sent": {"$ne": True}, "easyadserver_status": {"$nin": ["FAILED", "ERROR"]}}
        if eas_clauses:
            if "$and" in query:
                query["$and"].append(eas_clauses)
            else:
                query.update(eas_clauses)
    _apply_ownership_visibility_filter(query, current_user)

    if exclude_suppressed is True:
        suppression_and = [
            {"blacklisted": {"$ne": True}},
            {"unsubscribed": {"$ne": True}},
            {"bounced": {"$ne": True}},
            {"email_bounced": {"$ne": True}},
            {"do_not_email": {"$ne": True}},
        ]
        try:
            track_query: Dict[str, Any] = {
                "$or": [{"bounced": True}, {"unsubscribed": True}, {"status": "BOUNCED"}]
            }
            if not _is_admin_user(current_user):
                track_query["user_id"] = str(current_user.id)
            suppressed_docs = await db["email_tracking"].find(
                track_query, {"recipient_email": 1, "email": 1}
            ).to_list(length=5000)
            suppressed_emails = list({
                str(d.get("recipient_email") or d.get("email") or "").strip().lower()
                for d in suppressed_docs
                if (d.get("recipient_email") or d.get("email"))
            })
            if suppressed_emails:
                suppression_and.append({"email": {"$nin": suppressed_emails}})
                suppression_and.append({"contact_discovery.primary_email": {"$nin": suppressed_emails}})
        except Exception:
            pass
        if "$and" in query:
            query["$and"].extend(suppression_and)
        else:
            query["$and"] = suppression_and

    # Validation of sort fields
    if sort_by not in ["name", "google_rating", "review_count", "created_at", "category", "status", "lead_score", "ai_score"]:
        sort_by = "created_at"

    cursor = db["leads"].find(query).sort(sort_by, sort_order).skip(skip).limit(limit)
    raw_leads = await cursor.to_list(length=limit)
    reconciled_leads = await asyncio.gather(*[_reconcile_lead_ai_status(l, db) for l in raw_leads])

    # Backfill & persist missing category/search_keyword from search_jobs for legacy scraped leads
    missing_cat_job_ids = set()
    missing_cat_job_strs = set()
    for l in reconciled_leads:
        cat = str(l.get("category") or "").strip()
        if (not cat or cat.upper() == "UNCATEGORIZED") and not l.get("search_keyword"):
            jid = l.get("source_job_id") or l.get("job_id") or l.get("search_job_id")
            if jid:
                jid_str = str(jid)
                missing_cat_job_strs.add(jid_str)
                if ObjectId.is_valid(jid_str):
                    missing_cat_job_ids.add(ObjectId(jid_str))
    if missing_cat_job_strs:
        job_keywords = {}
        id_candidates = list(missing_cat_job_ids) + list(missing_cat_job_strs)
        async for job_doc in db["search_jobs"].find(
            {"_id": {"$in": id_candidates}},
            {"keyword": 1, "niche": 1},
        ):
            kw = str(job_doc.get("keyword") or job_doc.get("niche") or "").strip()
            if kw:
                job_keywords[str(job_doc["_id"])] = kw
        if job_keywords:
            healed_lead_updates = []
            for l in reconciled_leads:
                cat = str(l.get("category") or "").strip()
                if (not cat or cat.upper() == "UNCATEGORIZED") and not l.get("search_keyword"):
                    jid = str(l.get("source_job_id") or l.get("job_id") or l.get("search_job_id") or "")
                    if jid in job_keywords:
                        kw_val = job_keywords[jid]
                        formatted_cat = kw_val.title() if kw_val.islower() else kw_val
                        l["search_keyword"] = kw_val
                        l["category"] = formatted_cat
                        if l.get("_id"):
                            healed_lead_updates.append((l["_id"], kw_val, formatted_cat))
            # Persist healed category/search_keyword in MongoDB so filters & exports stay accurate
            for lid, kw_val, formatted_cat in healed_lead_updates:
                try:
                    await db["leads"].update_one(
                        {"_id": lid},
                        {"$set": {"category": formatted_cat, "search_keyword": kw_val}},
                    )
                except Exception as heal_err:
                    logger.debug(f"Failed to persist healed category for lead {lid}: {heal_err}")

    leads = []
    warnings: list = []
    phones_returned = 0
    locations_returned = 0
    for lead in reconciled_leads:
        try:
            normalized, lead_warnings = build_lead_response(lead, logger=logger)
            if lead_warnings:
                warnings.extend(lead_warnings)
                for w in lead_warnings:
                    logger.warning(f"LEAD_NORMALIZATION: {w}")
            if getattr(normalized, "primary_phone", None) or getattr(normalized, "phone", None):
                phones_returned += 1
            if getattr(normalized, "state", None) or getattr(normalized, "city", None) or getattr(normalized, "area", None):
                locations_returned += 1
            leads.append(normalized)
        except Exception as e:
            logger.error(f"LEAD_VALIDATION_SKIP: Skipping lead {lead.get('_id')} ({lead.get('name')}): {e}")
            continue

    total = await db["leads"].count_documents(query)
    logger.info(
        f"PHONES_RETURNED_BY_API: page={skip//max(limit,1)} returned={len(leads)} "
        f"leads_with_phone={phones_returned} leads_with_location={locations_returned}"
    )
    return PaginatedLeadResponse(data=leads, total=total, warnings=warnings)

@router.get("/permissions-quota")
async def get_lead_permissions_quota(
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    role_val = str(getattr(current_user.role, "value", current_user.role) or "USER").upper()
    is_viewer = role_val == "VIEWER"
    is_admin_or_mgr = role_val in ("ADMIN", "MANAGER")

    daily_limit = 10000 if role_val == "ADMIN" else (500 if role_val == "MANAGER" else (0 if is_viewer else 100))
    export_limit = 10000 if is_admin_or_mgr else (0 if is_viewer else 1000)

    today_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    used_today = await db["ai_analysis_jobs"].count_documents({
        "user_id": str(current_user.id),
        "created_at": {"$gte": today_start},
    })
    remaining = max(0, daily_limit - used_today)

    return {
        "role": role_val,
        "can_bulk_analyze": (not is_viewer) and remaining > 0,
        "can_bulk_delete": not is_viewer,
        "can_bulk_assign": role_val == "ADMIN",
        "can_bulk_export": not is_viewer,
        "can_edit_lifecycle": not is_viewer,
        "daily_analysis_limit": daily_limit,
        "daily_analysis_used": used_today,
        "daily_analysis_remaining": remaining,
        "export_limit": export_limit,
    }


@router.get("/export")
async def export_leads(
    format: str = "excel",
    lead_ids: Optional[str] = None,
    lifecycle_status: Optional[str] = None,
    columns: Optional[str] = None,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    role_val = str(getattr(current_user.role, "value", current_user.role) or "USER").upper()
    if role_val == "VIEWER":
        raise HTTPException(status_code=403, detail="Viewers do not have permission to export leads.")

    query: dict = {}
    if role_val != "ADMIN":
        query["$and"] = [
            {
                "$or": [
                    {"user_id": current_user.id},
                    {"assigned_to": current_user.id},
                    {"assigned_user_email": current_user.email},
                ]
            },
            {"visibility": {"$ne": "hidden"}},
        ]
    if lead_ids:
        oid_list = [ObjectId(lid.strip()) for lid in lead_ids.split(",") if ObjectId.is_valid(lid.strip())]
        if oid_list:
            query["_id"] = {"$in": oid_list}
    if lifecycle_status and lifecycle_status != "ALL":
        ls_val = lifecycle_status.strip().lower()
        if ls_val != "all":
            query.setdefault("$and", []).append(build_lifecycle_status_clause(ls_val))

    cursor = db["leads"].find(query)
    leads = await cursor.to_list(length=10000 if role_val in ("ADMIN", "MANAGER") else 1000)

    # Fetch job keywords to populate Category column with module name
    raw_job_ids = [
        str(jid)
        for lead in leads
        for jid in [lead.get("job_id") or lead.get("search_job_id") or lead.get("source_job_id")]
        if jid and isinstance(jid, (str, ObjectId))
    ]
    valid_job_oids = [ObjectId(jid) for jid in set(raw_job_ids) if ObjectId.is_valid(jid)]
    jobs = (
        await db["search_jobs"].find({"_id": {"$in": valid_job_oids}}).to_list(length=None)
        if valid_job_oids
        else []
    )
    job_keywords = {str(job["_id"]): job.get("keyword", "") for job in jobs}

    export_column_defs = [
        ("name", "Lead Name"),
        ("category", "Category"),
        ("search_keyword", "Search Keyword"),
        ("lifecycle_status", "Lifecycle Status"),
        ("source", "Source"),
        ("collected_at", "Collected Date"),
        ("last_verified_at", "Last Verified Date"),
        ("phone", "Primary Phone"),
        ("all_phones", "All Phones"),
        ("whatsapp_number", "WhatsApp Number"),
        ("email", "Primary Email"),
        ("all_emails", "All Emails"),
        ("website", "Website"),
        ("social_links", "Social Links"),
        ("google_rating", "Google Rating"),
        ("review_count", "Reviews Count"),
        ("completeness_score", "Completeness (%)"),
        ("ai_score", "AI Score"),
        ("ai_status", "AI Analysis Status"),
        ("ai_summary", "AI Executive Summary"),
        ("next_action", "Next Action"),
        ("is_duplicate", "Duplicate Flag"),
        ("assigned_user_email", "Assigned Owner"),
        ("country", "Country"),
        ("state", "State"),
        ("district", "District"),
        ("city", "City"),
        ("area", "Area"),
        ("address", "Address"),
        ("google_maps_url", "Google Maps URL"),
    ]
    if columns:
        requested = [c.strip() for c in columns.split(",") if c.strip()]
        col_map = dict(export_column_defs)
        active_cols = [(c, col_map[c]) for c in requested if c in col_map]
        if not active_cols:
            active_cols = export_column_defs
    else:
        active_cols = export_column_defs

    headers = [label for _, label in active_cols]

    def _fmt_dt(val: Any) -> str:
        if not val:
            return ""
        if isinstance(val, datetime):
            return val.strftime("%Y-%m-%d %H:%M")
        return str(val)[:16]

    def _build_row(lead: dict) -> list:
        try:
            normalized, _ = build_lead_response(lead, logger=logger)
            job_id = str(lead.get("job_id") or lead.get("search_job_id") or lead.get("source_job_id") or "")
            module_name = (
                job_keywords.get(job_id)
                or lead.get("search_keyword")
                or lead.get("category")
                or "Uncategorized"
            )
            source_val = lead.get("source") or ("Auto LeadFinder" if lead.get("is_auto_lead") else "Google Maps / Search")
            ai_meta = lead.get("ai_analysis") if isinstance(lead.get("ai_analysis"), dict) else {}
            social_raw = ai_meta.get("social_links") or lead.get("social_links") or {}
            social_vals = [str(v).strip() for v in social_raw.values() if isinstance(v, str) and v.strip()] if isinstance(social_raw, dict) else []
            ai_status_val = str(ai_meta.get("analysis_status") or ai_meta.get("status") or ("Completed" if (normalized.ai_score or normalized.lead_score) else "Not Analyzed"))
            ai_summary_val = str(ai_meta.get("executive_summary") or ai_meta.get("summary") or "")
            website_info = lead.get("website_information") if isinstance(lead.get("website_information"), dict) else {}
            row_values = {
                "name": normalized.name or normalized.business_name or "",
                "category": module_name,
                "search_keyword": lead.get("search_keyword") or job_keywords.get(job_id) or "",
                "lifecycle_status": str(normalized.lifecycle_status or "discovered").title(),
                "source": source_val,
                "collected_at": _fmt_dt(normalized.collected_at or normalized.created_at),
                "last_verified_at": _fmt_dt(normalized.last_verified_at),
                "phone": normalized.primary_phone or normalized.phone or "",
                "all_phones": ", ".join(str(p) for p in (normalized.all_phones or []) if p),
                "whatsapp_number": normalized.whatsapp_number or normalized.primary_phone or normalized.phone or "",
                "email": normalized.primary_email or normalized.email or "",
                "all_emails": ", ".join(str(e) for e in (normalized.all_emails or []) if e),
                "website": normalized.website or "",
                "social_links": ", ".join(social_vals),
                "google_rating": normalized.google_rating if normalized.google_rating is not None else "",
                "review_count": normalized.review_count if normalized.review_count is not None else "",
                "completeness_score": normalized.completeness_score or 0,
                "ai_score": normalized.ai_score or normalized.lead_score or 0,
                "ai_status": ai_status_val,
                "ai_summary": ai_summary_val,
                "next_action": normalized.next_action or "",
                "is_duplicate": f"Duplicate ({normalized.duplicate_reason or 'matched'})" if normalized.is_duplicate else "Unique",
                "assigned_user_email": normalized.assigned_user_email or "Unassigned",
                "country": normalized.country or website_info.get("country") or "",
                "state": normalized.state or "",
                "district": lead.get("district") or lead.get("auto_scraped_district") or "",
                "city": normalized.city or "",
                "area": lead.get("area") or lead.get("auto_scraped_area") or "",
                "address": normalized.address or "",
                "google_maps_url": normalized.google_maps_url or "",
            }
            return [row_values.get(key, "") for key, _ in active_cols]
        except Exception as row_err:
            logger.warning(f"[LEADS_EXPORT] Fallback row for lead {lead.get('_id')}: {row_err}")
            fallback_values = {
                "name": str(lead.get("name") or lead.get("business_name") or ""),
                "category": str(lead.get("category") or lead.get("search_keyword") or "Uncategorized"),
                "search_keyword": str(lead.get("search_keyword") or ""),
                "lifecycle_status": str(lead.get("lifecycle_status") or "discovered").title(),
                "source": str(lead.get("source") or ""),
                "collected_at": _fmt_dt(lead.get("created_at")),
                "phone": str(lead.get("phone") or lead.get("primary_phone") or ""),
                "email": str(lead.get("email") or lead.get("primary_email") or ""),
                "website": str(lead.get("website") or ""),
                "country": str(lead.get("country") or ""),
                "state": str(lead.get("state") or ""),
                "city": str(lead.get("city") or ""),
                "address": str(lead.get("address") or ""),
            }
            return [fallback_values.get(key, "") for key, _ in active_cols]
    
    if format.lower() == "csv":
        import csv
        stream = io.StringIO()
        writer = csv.writer(stream)
        writer.writerow(headers)
        
        for lead in leads:
            writer.writerow(_build_row(lead))
            
        content = stream.getvalue()
        response_headers = {
            "Content-Disposition": "attachment; filename=leads.csv"
        }
        return Response(content=content, media_type="text/csv; charset=utf-8", headers=response_headers)
        
    else:  # excel / xlsx / xls
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.append(headers)
        
        for lead in leads:
            ws.append(_build_row(lead))
            
        stream = io.BytesIO()
        wb.save(stream)
        stream.seek(0)
        
        response_headers = {
            "Content-Disposition": "attachment; filename=leads.xlsx"
        }
        return Response(content=stream.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers=response_headers)

@router.post("", response_model=LeadResponse)
@router.post("/", response_model=LeadResponse, include_in_schema=False)
async def create_lead(
    lead_in: LeadCreate,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    lead_dict = lead_in.model_dump(by_alias=True)
    lead_dict["user_id"] = current_user.id
    lead_dict["created_at"] = datetime.utcnow()
    lead_dict["updated_at"] = datetime.utcnow()
    if "ai_analysis" not in lead_dict:
        lead_dict["ai_analysis"] = {
            "analysis_status": "not_analyzed",
            "progress": 0,
            "stage": "Not Analyzed"
        }
    result = await db["leads"].insert_one(lead_dict)
    lead_dict["_id"] = str(result.inserted_id)
    resp, _ = build_lead_response(lead_dict, logger=logger)
    return resp

@router.post("/bulk-delete")
async def bulk_delete(
    data: BulkIds,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    role_val = str(getattr(current_user.role, "value", current_user.role) or "USER").upper()
    if role_val == "VIEWER":
        raise HTTPException(status_code=403, detail="Viewers do not have permission to delete leads.")
    valid_ids = [ObjectId(lid) for lid in data.lead_ids if ObjectId.is_valid(lid)]
    if current_user.role != "ADMIN":
        await db["leads"].delete_many({
            "_id": {"$in": valid_ids},
            "$or": [
                {"user_id": current_user.id},
                {"assigned_to": current_user.id},
                {"assigned_user_email": current_user.email},
            ]
        })
    else:
        await db["leads"].delete_many({"_id": {"$in": valid_ids}})
    return {"success": True}


class BulkLifecycleUpdate(BaseModel):
    lead_ids: List[str]
    lifecycle_status: str
    excluded_reason: Optional[str] = None
    verify_now: bool = False


@router.post("/bulk-lifecycle")
async def bulk_update_lifecycle(
    data: BulkLifecycleUpdate,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    role_val = str(getattr(current_user.role, "value", current_user.role) or "USER").upper()
    if role_val == "VIEWER":
        raise HTTPException(status_code=403, detail="Viewers do not have permission to modify lead statuses.")

    valid_statuses = {"discovered", "enriched", "qualified", "contacted", "excluded"}
    target_status = data.lifecycle_status.strip().lower()
    if target_status not in valid_statuses:
        raise HTTPException(status_code=400, detail=f"Invalid lifecycle_status. Must be one of {sorted(valid_statuses)}")

    valid_ids = [ObjectId(lid) for lid in data.lead_ids if ObjectId.is_valid(lid)]
    if not valid_ids:
        raise HTTPException(status_code=400, detail="No valid lead IDs provided.")

    now = datetime.now(timezone.utc)
    update_fields: Dict[str, Any] = {
        "lifecycle_status": target_status,
        "updated_at": now,
    }
    if target_status == "excluded" and data.excluded_reason:
        update_fields["excluded_reason"] = data.excluded_reason.strip()
    elif target_status != "excluded":
        update_fields["excluded_reason"] = None
    if data.verify_now:
        update_fields["last_verified_at"] = now
    if target_status == "contacted":
        update_fields["last_contacted_at"] = now

    query: Dict[str, Any] = {"_id": {"$in": valid_ids}}
    if current_user.role != "ADMIN":
        query["$or"] = [
            {"user_id": current_user.id},
            {"assigned_to": current_user.id},
            {"assigned_user_email": current_user.email},
        ]

    res = await db["leads"].update_many(query, {"$set": update_fields})
    return {"success": True, "modified_count": res.modified_count, "lifecycle_status": target_status}


class SingleLifecycleUpdate(BaseModel):
    lifecycle_status: Optional[str] = None
    excluded_reason: Optional[str] = None
    verify_now: bool = False


@router.patch("/{id}/lifecycle")
async def patch_lead_lifecycle(
    id: str,
    data: SingleLifecycleUpdate,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    role_val = str(getattr(current_user.role, "value", current_user.role) or "USER").upper()
    if role_val == "VIEWER":
        raise HTTPException(status_code=403, detail="Viewers do not have permission to modify leads.")
    if not ObjectId.is_valid(id):
        raise HTTPException(status_code=400, detail="Invalid lead ID.")

    now = datetime.now(timezone.utc)
    update_fields: Dict[str, Any] = {"updated_at": now}
    if data.lifecycle_status is not None:
        target_status = data.lifecycle_status.strip().lower()
        if target_status not in {"discovered", "enriched", "qualified", "contacted", "excluded"}:
            raise HTTPException(status_code=400, detail="Invalid lifecycle_status.")
        update_fields["lifecycle_status"] = target_status
        if target_status == "excluded" and data.excluded_reason:
            update_fields["excluded_reason"] = data.excluded_reason.strip()
        elif target_status != "excluded":
            update_fields["excluded_reason"] = None
        if target_status == "contacted":
            update_fields["last_contacted_at"] = now
    if data.verify_now:
        update_fields["last_verified_at"] = now

    query: Dict[str, Any] = {"_id": ObjectId(id)}
    if current_user.role != "ADMIN":
        query["$or"] = [
            {"user_id": current_user.id},
            {"assigned_to": current_user.id},
            {"assigned_user_email": current_user.email},
        ]
    res = await db["leads"].update_one(query, {"$set": update_fields})
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Lead not found.")
    return {"success": True, **update_fields}


@router.post("/detect-duplicates")
async def detect_duplicate_leads(
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    role_val = str(getattr(current_user.role, "value", current_user.role) or "USER").upper()
    if role_val == "VIEWER":
        raise HTTPException(status_code=403, detail="Viewers cannot run duplicate detection.")

    query: Dict[str, Any] = {}
    _apply_ownership_visibility_filter(query, current_user)

    if exclude_suppressed is True:
        suppression_and = [
            {"blacklisted": {"$ne": True}},
            {"unsubscribed": {"$ne": True}},
            {"bounced": {"$ne": True}},
            {"email_bounced": {"$ne": True}},
            {"do_not_email": {"$ne": True}},
        ]
        try:
            track_query: Dict[str, Any] = {
                "$or": [{"bounced": True}, {"unsubscribed": True}, {"status": "BOUNCED"}]
            }
            if not _is_admin_user(current_user):
                track_query["user_id"] = str(current_user.id)
            suppressed_docs = await db["email_tracking"].find(
                track_query, {"recipient_email": 1, "email": 1}
            ).to_list(length=5000)
            suppressed_emails = list({
                str(d.get("recipient_email") or d.get("email") or "").strip().lower()
                for d in suppressed_docs
                if (d.get("recipient_email") or d.get("email"))
            })
            if suppressed_emails:
                suppression_and.append({"email": {"$nin": suppressed_emails}})
                suppression_and.append({"contact_discovery.primary_email": {"$nin": suppressed_emails}})
        except Exception:
            pass
        if "$and" in query:
            query["$and"].extend(suppression_and)
        else:
            query["$and"] = suppression_and
    cursor = db["leads"].find(query).sort("created_at", 1)
    leads = await cursor.to_list(length=5000)

    seen_place: Dict[str, str] = {}
    seen_phone: Dict[str, str] = {}
    seen_email: Dict[str, str] = {}
    flagged = 0
    cleared = 0

    for doc in leads:
        lid = str(doc["_id"])
        place_id = str(doc.get("place_id") or "").strip()
        raw_phone = doc.get("primary_phone") or doc.get("phone") or ""
        phone_digits = re.sub(r"[^\d]", "", str(raw_phone))[-10:] if raw_phone else ""
        email_val = str(doc.get("primary_email") or doc.get("email") or "").strip().lower()

        dup_of = None
        dup_reason = None
        if place_id and place_id in seen_place:
            dup_of = seen_place[place_id]
            dup_reason = "place_id"
        elif len(phone_digits) >= 7 and phone_digits in seen_phone:
            dup_of = seen_phone[phone_digits]
            dup_reason = "phone"
        elif email_val and "@" in email_val and email_val in seen_email:
            dup_of = seen_email[email_val]
            dup_reason = "email"

        if dup_of and dup_of != lid:
            if not doc.get("is_duplicate") or doc.get("duplicate_of") != dup_of:
                await db["leads"].update_one(
                    {"_id": doc["_id"]},
                    {"$set": {"is_duplicate": True, "duplicate_of": dup_of, "duplicate_reason": dup_reason}}
                )
            flagged += 1
        else:
            if doc.get("is_duplicate"):
                await db["leads"].update_one(
                    {"_id": doc["_id"]},
                    {"$set": {"is_duplicate": False, "duplicate_of": None, "duplicate_reason": None}}
                )
                cleared += 1
            if place_id:
                seen_place[place_id] = lid
            if len(phone_digits) >= 7:
                seen_phone[phone_digits] = lid
            if email_val and "@" in email_val:
                seen_email[email_val] = lid

    return {"success": True, "scanned": len(leads), "duplicates_flagged": flagged, "cleared": cleared}

@router.get("/ids", response_model=LeadIdsResponse)
async def get_lead_ids(
    keyword: Optional[str] = None,
    search: Optional[str] = None,
    job_id: Optional[str] = None,
    state: Optional[str] = None,
    district: Optional[str] = None,
    city: Optional[str] = None,
    location: Optional[str] = None,
    category: Optional[str] = None,
    has_website: Optional[bool] = None,
    has_phone: Optional[bool] = None,
    has_email: Optional[bool] = None,
    min_rating: Optional[float] = None,
    status: Optional[str] = None,
    assigned_to: Optional[str] = None,
    is_auto_lead: Optional[bool] = None,
    visibility: Optional[str] = None,
    area: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    lifecycle_status: Optional[str] = None,
    is_duplicate: Optional[bool] = None,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    """Return every lead _id matching the same filters as GET /leads so the
    Leads page can "Select All" across all pages at once."""
    user_id_alias = None
    if assigned_to and "@" in assigned_to:
        matched_user = await db["users"].find_one({"email": {"$regex": f"^{re.escape(assigned_to)}$", "$options": "i"}})
        if matched_user:
            user_id_alias = str(matched_user["_id"])

    query = build_lead_filters(
        search_term=keyword or search,
        job_id=job_id,
        state=state,
        district=district,
        city=city,
        location=location,
        category=category,
        has_website=has_website,
        has_phone=has_phone,
        has_email=has_email,
        min_rating=min_rating,
        status=status,
        assigned_to=assigned_to,
        is_auto_lead=is_auto_lead,
        visibility=visibility,
        user_id_alias=user_id_alias,
        area=area,
        date_from=date_from,
        date_to=date_to,
        lifecycle_status=lifecycle_status,
        is_duplicate=is_duplicate,
        campaign_id=campaign_id,
    )
    if eas_status:
        eas_low = eas_status.strip().lower()
        eas_clauses: Optional[Dict[str, Any]] = None
        if eas_low == "sent":
            eas_clauses = {"easyadserver_sent": True, "easyadserver_status": {"$nin": ["FAILED", "ERROR"]}}
        elif eas_low == "failed":
            eas_clauses = {"easyadserver_sent": {"$ne": True}, "easyadserver_status": {"$in": ["FAILED", "ERROR"]}}
        elif eas_low == "pending":
            eas_clauses = {"easyadserver_sent": {"$ne": True}, "easyadserver_status": {"$nin": ["FAILED", "ERROR"]}}
        if eas_clauses:
            if "$and" in query:
                query["$and"].append(eas_clauses)
            else:
                query.update(eas_clauses)
    _apply_ownership_visibility_filter(query, current_user)

    if exclude_suppressed is True:
        suppression_and = [
            {"blacklisted": {"$ne": True}},
            {"unsubscribed": {"$ne": True}},
            {"bounced": {"$ne": True}},
            {"email_bounced": {"$ne": True}},
            {"do_not_email": {"$ne": True}},
        ]
        try:
            track_query: Dict[str, Any] = {
                "$or": [{"bounced": True}, {"unsubscribed": True}, {"status": "BOUNCED"}]
            }
            if not _is_admin_user(current_user):
                track_query["user_id"] = str(current_user.id)
            suppressed_docs = await db["email_tracking"].find(
                track_query, {"recipient_email": 1, "email": 1}
            ).to_list(length=5000)
            suppressed_emails = list({
                str(d.get("recipient_email") or d.get("email") or "").strip().lower()
                for d in suppressed_docs
                if (d.get("recipient_email") or d.get("email"))
            })
            if suppressed_emails:
                suppression_and.append({"email": {"$nin": suppressed_emails}})
                suppression_and.append({"contact_discovery.primary_email": {"$nin": suppressed_emails}})
        except Exception:
            pass
        if "$and" in query:
            query["$and"].extend(suppression_and)
        else:
            query["$and"] = suppression_and

    cursor = db["leads"].find(query, {"_id": 1})
    ids = []
    async for doc in cursor:
        ids.append(str(doc["_id"]))
    return LeadIdsResponse(data=ids, total=len(ids))

@router.post("/assign")
async def assign_leads(
    data: AssignLeadsRequest,
    current_user: UserInDB = Depends(RequireRole(["ADMIN"])),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    valid_ids = [ObjectId(lid) for lid in data.lead_ids if ObjectId.is_valid(lid)]
    if not valid_ids:
        raise HTTPException(status_code=400, detail="No valid lead IDs provided")

    now = datetime.now(timezone.utc)
    if data.user_id:
        target_user = None
        if ObjectId.is_valid(data.user_id):
            target_user = await db["users"].find_one({"_id": ObjectId(data.user_id)})
        if not target_user:
            target_user = await db["users"].find_one({"_id": data.user_id})

        target_email = data.user_email or (target_user.get("email") if target_user else "")
        target_uid = str(target_user["_id"]) if target_user else str(data.user_id)

        update_fields = {
            "assigned_to": target_uid,
            "assigned_user_email": target_email,
            "user_id": target_uid,
            "assigned_at": now,
            "assigned_by": current_user.email or current_user.id,
            "visibility": data.visibility or "visible",
            "updated_at": now
        }
    else:
        # Unassign
        update_fields = {
            "assigned_to": None,
            "assigned_user_email": None,
            "assigned_at": None,
            "assigned_by": None,
            "visibility": data.visibility or "visible",
            "updated_at": now
        }

    res = await db["leads"].update_many(
        {"_id": {"$in": valid_ids}},
        {"$set": update_fields}
    )
    return {
        "success": True,
        "modified_count": res.modified_count,
        "assigned_to": data.user_id,
        "assigned_user_email": data.user_email,
        "visibility": data.visibility or "visible"
    }

@router.post("/visibility")
async def update_leads_visibility(
    data: VisibilityUpdateRequest,
    current_user: UserInDB = Depends(RequireRole(["ADMIN"])),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    valid_ids = [ObjectId(lid) for lid in data.lead_ids if ObjectId.is_valid(lid)]
    if not valid_ids:
        raise HTTPException(status_code=400, detail="No valid lead IDs provided")

    vis_value = "hidden" if data.visibility.lower() == "hidden" else "visible"
    now = datetime.now(timezone.utc)
    res = await db["leads"].update_many(
        {"_id": {"$in": valid_ids}},
        {"$set": {"visibility": vis_value, "updated_at": now}}
    )
    return {"success": True, "modified_count": res.modified_count, "visibility": vis_value}

@router.get("/assignable-users")
async def get_assignable_users(
    current_user: UserInDB = Depends(RequireRole(["ADMIN"])),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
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

@router.get("/db-info", response_model=DBInfoResponse)
async def get_db_info(
    current_user: UserInDB = Depends(RequireRole(["ADMIN"])),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    total_leads = await db["leads"].count_documents({})
    # Size estimate: openpyxl spreadsheet size is roughly 1.2KB per lead.
    size_kb = round((total_leads * 1.2), 2)
    size_str = f"{size_kb} KB" if size_kb < 1024 else f"{round(size_kb / 1024, 2)} MB"
    
    return DBInfoResponse(
        total_leads=total_leads,
        db_name=db.name,
        collection_name="leads",
        estimated_size=size_str,
        current_time=datetime.utcnow().isoformat() + "Z"
    )

@router.post("/export-and-delete")
async def export_and_delete_leads(
    request: Request,
    current_user: UserInDB = Depends(RequireRole(["ADMIN"])),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    logger.info("Admin Delete All Leads: Export and delete process started.")
    start_time = time.time()
    
    # 1. Fetch all leads
    cursor = db["leads"].find({})
    leads = await cursor.to_list(length=None)
    total_count = len(leads)
    
    # Fetch job keywords to populate Category column with module name
    raw_job_ids = [
        str(jid)
        for lead in leads
        for jid in [lead.get("job_id") or lead.get("search_job_id") or lead.get("source_job_id")]
        if jid and isinstance(jid, (str, ObjectId))
    ]
    valid_job_oids = [ObjectId(jid) for jid in set(raw_job_ids) if ObjectId.is_valid(jid)]
    jobs = (
        await db["search_jobs"].find({"_id": {"$in": valid_job_oids}}).to_list(length=None)
        if valid_job_oids
        else []
    )
    job_keywords = {str(job["_id"]): job.get("keyword", "") for job in jobs}
    
    # 2. Create backup folder if missing
    backup_dir = os.path.abspath(os.path.join(os.getcwd(), "backups", "leads"))
    os.makedirs(backup_dir, exist_ok=True)
    
    # Generate timestamped backup filename
    timestamp = datetime.utcnow().strftime("%Y-%m-%d_%H-%M-%S")
    filename = f"Lead_Backup_{timestamp}.xlsx"
    backup_filepath = os.path.join(backup_dir, filename)
    
    logger.info(f"Backup Started: Generating backup Excel file '{filename}'...")
    
    # 3. Create Excel workbook
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Leads Backup"
    
    # Write headers
    headers = [
        "Business Name", "Category", "Phone", "Email", "Website", "Address", 
        "City", "State", "Country", "Latitude", "Longitude", "Google Rating", 
        "Reviews", "Lead Score", "AI Score", "Tags", "Created Date", 
        "Updated Date", "Google Maps URL", "Notes", "Owner", "Social Links", 
        "Technology", "Place ID", "Opening Hours", "Business Status"
    ]
    ws.append(headers)
    
    # Append lead rows
    for lead in leads:
        lead_id_str = str(lead.get("_id", ""))
        job_id = str(lead.get("job_id") or lead.get("search_job_id") or lead.get("source_job_id") or "")
        module_name = job_keywords.get(job_id) or lead.get("search_keyword") or lead.get("category", "")
        
        # Get lead notes
        notes_cursor = db["notes"].find({"lead_id": lead_id_str})
        notes_list = await notes_cursor.to_list(length=None)
        notes_str = " | ".join([n.get("content", "").replace("\n", " ") for n in notes_list if n.get("content")])
        
        # Format tags
        tags = lead.get("tags", [])
        tags_str = ", ".join(tags) if isinstance(tags, list) else str(tags)
        
        # Format created/updated dates
        created_at = lead.get("created_at")
        created_str = created_at.isoformat() if isinstance(created_at, datetime) else str(created_at or "")
        updated_at = lead.get("updated_at")
        updated_str = updated_at.isoformat() if isinstance(updated_at, datetime) else str(updated_at or "")
        
        # Format social links & technologies
        social_links = lead.get("social_links", {})
        social_str = json.dumps(social_links) if isinstance(social_links, dict) else str(social_links or "")
        technologies = lead.get("technologies", [])
        tech_str = ", ".join(technologies) if isinstance(technologies, list) else str(technologies or "")
        
        # Format opening_hours
        opening_hours = lead.get("opening_hours", [])
        if isinstance(opening_hours, list):
            hours_str = " | ".join(str(h) for h in opening_hours)
        else:
            hours_str = str(opening_hours or "")
            
        # Ensure email is string
        email = lead.get("email", "")
        email_str = ", ".join(email) if isinstance(email, list) else str(email or "")

        row = [
            lead.get("name", ""),
            module_name,
            lead.get("phone", ""),
            email_str,
            lead.get("website", ""),
            lead.get("address", ""),
            lead.get("city", ""),
            lead.get("state", ""),
            lead.get("country", ""),
            lead.get("latitude", ""),
            lead.get("longitude", ""),
            lead.get("google_rating", ""),
            lead.get("review_count", 0),
            lead.get("lead_score", 0),
            lead.get("website_score", 0),
            tags_str,
            created_str,
            updated_str,
            lead.get("source_url", ""),
            notes_str,
            lead.get("user_id", ""),
            social_str,
            tech_str,
            lead.get("place_id", ""),
            hours_str,
            lead.get("business_status", "")
        ]
        ws.append(row)
        
    wb.save(backup_filepath)
    logger.info(f"Backup Completed: Excel file saved to {backup_filepath}")
    
    # 4. Verify backup file
    if not os.path.exists(backup_filepath) or os.path.getsize(backup_filepath) == 0:
        logger.error(f"Backup Verification Failed: File {backup_filepath} not found or empty.")
        raise HTTPException(status_code=500, detail="Backup generation failed: file empty or missing.")
        
    wb_verify = openpyxl.load_workbook(backup_filepath, read_only=True)
    ws_verify = wb_verify.active
    row_count = ws_verify.max_row
    wb_verify.close()
    
    # Total rows should be total_count + 1 (headers)
    if row_count - 1 != total_count:
        logger.error(f"Backup Verification Failed: Row count mismatch. Document count: {total_count}, Excel rows (minus header): {row_count - 1}")
        raise HTTPException(
            status_code=500, 
            detail=f"Backup verification failed: document count mismatch. DB: {total_count}, Backup: {row_count - 1}"
        )
        
    logger.info("Backup Verified: Excel row count matches MongoDB document count exactly.")
    
    # 5. Perform deletion
    logger.info("Deletion Started: Clearing leads collection and search history...")
    delete_result = await db["leads"].delete_many({})
    deleted_count = delete_result.deleted_count
    
    # Clear search history collections
    await db["search_jobs"].delete_many({})
    await db["search_queue"].delete_many({})
    
    logger.info(f"Deletion Completed: Successfully deleted {deleted_count} documents from leads collection and cleared search history.")
    
    # 6. Save audit log
    logger.info("Audit Saved: Writing deletion details to audit_logs collection.")
    audit_log = {
        "admin_id": current_user.id,
        "admin_email": current_user.email,
        "ip_address": request.client.host,
        "action": "DELETE_ALL_LEADS",
        "deleted_count": deleted_count,
        "backup_filename": filename,
        "backup_path": backup_filepath,
        "timestamp": datetime.utcnow()
    }
    await db["audit_logs"].insert_one(audit_log)
    
    execution_time_ms = int((time.time() - start_time) * 1000)
    
    return {
        "success": True,
        "deleted_count": deleted_count,
        "backup_file": filename,
        "backup_path": backup_filepath,
        "execution_time": f"{execution_time_ms}ms"
    }

@router.get("/download-backup")
async def download_backup(
    filename: str,
    current_user: UserInDB = Depends(RequireRole(["ADMIN"])),
):
    backup_dir = os.path.abspath(os.path.join(os.getcwd(), "backups", "leads"))
    target_path = os.path.abspath(os.path.join(backup_dir, filename))
    
    # Path traversal vulnerability prevention
    if not target_path.startswith(backup_dir):
        raise HTTPException(status_code=400, detail="Invalid filename parameter")
        
    if not os.path.exists(target_path):
        raise HTTPException(status_code=404, detail="Backup file not found")
        
    return FileResponse(
        target_path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename=filename
    )

@router.get("/{id}", response_model=LeadResponse)
async def get_lead(
    id: str,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    if not ObjectId.is_valid(id): raise HTTPException(400)
    query = {"_id": ObjectId(id)}
    if current_user.role != "ADMIN":
        query["$or"] = [
            {"user_id": current_user.id},
            {"assigned_to": current_user.id},
            {"assigned_user_email": current_user.email},
        ]
        query["visibility"] = {"$ne": "hidden"}
    lead = await db["leads"].find_one(query)
    if not lead:
        raise HTTPException(404, detail="Lead not found")

    lead = await _reconcile_lead_ai_status(lead, db)
    cat_val = str(lead.get("category") or "").strip()
    if (not cat_val or cat_val.upper() == "UNCATEGORIZED") and not lead.get("search_keyword"):
        jid = lead.get("source_job_id") or lead.get("job_id") or lead.get("search_job_id")
        if jid:
            jid_str = str(jid)
            job_lookup = {"$in": [ObjectId(jid_str), jid_str]} if ObjectId.is_valid(jid_str) else jid_str
            job_doc = await db["search_jobs"].find_one({"_id": job_lookup}, {"keyword": 1, "niche": 1})
            if job_doc:
                kw = str(job_doc.get("keyword") or job_doc.get("niche") or "").strip()
                if kw:
                    formatted_cat = kw.title() if kw.islower() else kw
                    lead["search_keyword"] = kw
                    lead["category"] = formatted_cat
                    try:
                        await db["leads"].update_one(
                            {"_id": lead["_id"]},
                            {"$set": {"category": formatted_cat, "search_keyword": kw}},
                        )
                    except Exception:
                        pass
    lead["_id"] = str(lead["_id"])
    try:
        normalized, warnings = build_lead_response(lead, logger=logger)
        for w in warnings:
            logger.warning(f"LEAD_NORMALIZATION: {w}")
        return normalized
    except Exception as e:
        logger.error(f"LEAD_RECOVERY_FAILED: Could not normalize lead {lead.get('_id')}: {e}")
        # Structured fallback: never return 500 for malformed data.
        return LeadResponse(**{k: v for k, v in lead.items() if k in LeadResponse.model_fields})

@router.delete("/{id}")
async def delete_lead(
    id: str,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    if not ObjectId.is_valid(id): raise HTTPException(400)
    query = {"_id": ObjectId(id)}
    if current_user.role != "ADMIN":
        query["$or"] = [
            {"user_id": current_user.id},
            {"assigned_to": current_user.id},
            {"assigned_user_email": current_user.email},
        ]
    await db["leads"].delete_one(query)
    return {"success": True}

@router.patch("/{id}/favorite")
async def patch_favorite(
    id: str,
    data: FavoriteUpdate,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    if not ObjectId.is_valid(id): raise HTTPException(400)
    query = {"_id": ObjectId(id)}
    if current_user.role != "ADMIN":
        query["$or"] = [
            {"user_id": current_user.id},
            {"assigned_to": current_user.id},
            {"assigned_user_email": current_user.email},
        ]
    await db["leads"].update_one(
        query,
        {"$set": {"is_favorite": data.is_favorite}}
    )
    return {"success": True}

@router.patch("/{id}/tags")
async def patch_tags(
    id: str,
    data: TagsUpdate,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    if not ObjectId.is_valid(id): raise HTTPException(400)
    query = {"_id": ObjectId(id)}
    if current_user.role != "ADMIN":
        query["$or"] = [
            {"user_id": current_user.id},
            {"assigned_to": current_user.id},
            {"assigned_user_email": current_user.email},
        ]
    await db["leads"].update_one(
        query,
        {"$set": {"tags": data.tags}}
    )
    return {"success": True}

@router.get("/{id}/notes")
async def get_lead_notes(
    id: str,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    query = {"lead_id": id}
    if current_user.role != "ADMIN":
        query["$or"] = [
            {"user_id": current_user.id},
            {"assigned_to": current_user.id},
            {"assigned_user_email": current_user.email},
        ]
    cursor = db["notes"].find(query).sort("created_at", -1)
    notes = await cursor.to_list(length=None)
    for n in notes: n["_id"] = str(n["_id"])
    return notes

@router.post("/{id}/notes")
async def create_lead_note(
    id: str,
    data: NoteCreate,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    note = {
        "lead_id": id,
        "user_id": current_user.id,
        "content": data.content,
        "created_at": datetime.utcnow()
    }
    await db["notes"].insert_one(note)
    return {"success": True}

class StartAnalysisResponse(BaseModel):
    lead_id: str
    website_url: str
    queue_id: str
    worker_id: str

@router.post("/{id}/start-analysis", response_model=StartAnalysisResponse)
async def start_analysis(
    id: str,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    if not ObjectId.is_valid(id):
        raise HTTPException(status_code=400, detail="Invalid lead ID format.")
    
    query = {"_id": ObjectId(id)}
    if current_user.role != "ADMIN":
        query["$or"] = [
            {"user_id": current_user.id},
            {"assigned_to": current_user.id},
            {"assigned_user_email": current_user.email},
        ]
    lead = await db["leads"].find_one(query)
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found.")

    website = str(lead.get("website", "")).strip()

    import re
    from urllib.parse import urlparse

    def _host_of(url: str) -> str:
        if not url:
            return ""
        raw = url.strip()
        parsed = urlparse(raw if "://" in raw else "//" + raw)
        host = (parsed.hostname or "").lower()
        if host.startswith("www."):
            host = host[4:]
        return host

    def _is_host(host: str, domain: str) -> bool:
        if not host:
            return False
        return host == domain or host.endswith("." + domain)

    def classify_website(url: str) -> str:
        if not url or url.strip().lower() in ["-", "n/a", "none", "null"]:
            return "NO_WEBSITE"
        url_lower = url.lower()
        host = _host_of(url)

        social_domains = [
            "instagram.com", "facebook.com", "fb.com", "linkedin.com", "t.me",
            "telegram.me", "threads.net", "youtube.com", "pinterest.com",
            "twitter.com", "x.com", "tiktok.com", "wa.me", "whatsapp.com",
            "linktr.ee", "sites.google.com", "drive.google.com", "business.site"
        ]
        if any(_is_host(host, d) for d in social_domains):
            return "SOCIAL_PROFILE"
        google_platforms = ["google.com/maps", "business.google.com", "g.page"]
        if any(_is_host(host, p.split("/")[0]) and p in url_lower for p in google_platforms):
            return "GOOGLE_BUSINESS"
        marketplace_platforms = ["yelp.com", "tripadvisor.com", "amazon.com", "ebay.com"]
        if any(_is_host(host, d) for d in marketplace_platforms):
            return "MARKETPLACE_PROFILE"
        return "PROFESSIONAL_WEBSITE"

    web_type = classify_website(website)
    
    if web_type != "PROFESSIONAL_WEBSITE":
        # Skip analysis and update the lead
        update_data = {
            "website_type": web_type,
            "social_only": True,
            "analysis_skipped_reason": "NO_PROFESSIONAL_WEBSITE",
            "ai_analysis.analysis_status": "SKIPPED",
            "ai_analysis.analysis_completed_at": datetime.utcnow()
        }
        await db["leads"].update_one(query, {"$set": update_data})
        
        # We return empty IDs. Frontend should handle empty queue_id.
        return StartAnalysisResponse(
            lead_id=str(id),
            website_url=website,
            queue_id="",
            worker_id="skipped"
        )

    if not website.startswith('http'):
        website = "http://" + website

    # Check for genuinely active jobs. Queued jobs stay queued regardless of
    # age; only a running job without progress beyond the stale threshold is
    # superseded by a fresh request.
    now = datetime.now(timezone.utc)
    active_job = await db["ai_analysis_jobs"].find_one({
        "lead_id": str(id),
        "status": {"$in": list(ACTIVE_ANALYSIS_JOB_STATUSES)}
    }, sort=[("_id", -1)])
    if active_job:
        job_status = str(active_job.get("status") or "").upper()
        job_updated = active_job.get("updated_at") or active_job.get("started_at") or active_job.get("created_at")
        if isinstance(job_updated, str):
            try:
                job_updated = datetime.fromisoformat(job_updated.replace('Z', '+00:00'))
            except Exception:
                job_updated = None
        if job_updated and job_updated.tzinfo is None:
            job_updated = job_updated.replace(tzinfo=timezone.utc)
        age = (now - job_updated).total_seconds() if job_updated else 999
        is_waiting = job_status not in RUNNING_ANALYSIS_JOB_STATUSES
        if is_waiting or age <= ANALYSIS_STALE_SECONDS:
            return StartAnalysisResponse(
                lead_id=str(id),
                website_url=website,
                queue_id=str(active_job.get("queue_id", "")),
                worker_id="Worker-Active"
            )
        else:
            # Stale running job auto-failed
            await db["ai_analysis_jobs"].update_one(
                {"_id": active_job["_id"]},
                {"$set": {"status": "FAILED", "error_message": f"Stale job superseded after {ANALYSIS_STALE_SECONDS}s without progress.", "updated_at": now}}
            )

    from app.services.ai_analysis_queue_service import AIAnalysisQueueService
    
    lead_copy = dict(lead)
    lead_copy["website"] = website
    
    queue = await AIAnalysisQueueService.create_queue(
        user_id=str(current_user.id),
        leads=[lead_copy]
    )
    
    # Immediately update the lead document with genuine processing state
    now = datetime.now(timezone.utc)
    await db["leads"].update_one(
        {"_id": lead["_id"]},
        {"$set": {
            "ai_analysis.analysis_status": "Queued",
            "ai_analysis.progress": 10,
            "ai_analysis.stage": "Queued for AI analysis",
            "ai_analysis.queue_id": str(queue.id),
            "ai_analysis.analysis_started_at": now,
            "updated_at": now,
        }}
    )
    
    return StartAnalysisResponse(
        lead_id=str(id),
        website_url=website,
        queue_id=str(queue.id),
        worker_id="Worker-Alpha"
    )

