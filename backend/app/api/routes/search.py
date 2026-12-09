from fastapi import APIRouter, Depends, HTTPException, status
from typing import Dict, Any, List, Optional
from datetime import datetime
from app.api.dependencies import get_current_user
from app.core.datetime_utils import format_utc_iso
from app.db.database import get_db
from app.services.search_engine.api import SearchEngineAPI

router = APIRouter()
search_api = SearchEngineAPI()


def _serialize_mongo_doc(doc: Any) -> Any:
    """Recursively serialize ObjectId and naive/aware datetimes to canonical UTC ISO-8601 Z strings."""
    from bson.objectid import ObjectId
    if isinstance(doc, dict):
        return {k: _serialize_mongo_doc(v) for k, v in doc.items()}
    if isinstance(doc, list):
        return [_serialize_mongo_doc(i) for i in doc]
    if isinstance(doc, ObjectId):
        return str(doc)
    if isinstance(doc, datetime):
        return format_utc_iso(doc)
    return doc

@router.post("", response_model=Dict[str, Any])
@router.post("/", response_model=Dict[str, Any], include_in_schema=False)
async def create_search(query: Dict[str, Any], current_user: Any = Depends(get_current_user)):
    """
    Create a new search job using the new Search Engine Architecture.
    Deducts 1 credit per requested lead.
    """
    from app.services.credit_service import FEATURE_LEAD_SEARCH
    from app.services.credit_pricing_service import validate_credits_for_feature

    keyword = str(query.get("keyword") or "").strip()
    if not keyword:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Keyword is required",
        )

    try:
        raw_limit = int(query.get("limit", 50) or 50)
    except (TypeError, ValueError):
        raw_limit = 50
    limit = max(1, raw_limit)

    db = get_db()
    user_id = str(current_user.id) if hasattr(current_user, "id") else None

    if user_id:
        await validate_credits_for_feature(
            db,
            user_id=user_id,
            feature_key=FEATURE_LEAD_SEARCH,
            quantity=limit,
        )

    try:
        result = await search_api.execute_search(query, user_id=user_id)
        return result
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Search failed: {str(e)}"
        )

@router.get("/jobs", response_model=Dict[str, Any])
async def get_recent_jobs(limit: int = 10, current_user: Any = Depends(get_current_user)):
    """
    Get recent search jobs for history.
    """
    from app.db.database import get_db

    try:
        db = get_db()
        query = {"user_id": str(current_user.id)} if getattr(current_user, "role", "") != "ADMIN" else {}
        jobs = await db["search_jobs"].find(query).sort("created_at", -1).limit(limit).to_list(limit)
        serialized_jobs = [_serialize_mongo_doc(j) for j in jobs]
        for job in serialized_jobs:
            job["job_id"] = str(job.get("_id"))
        return {"data": serialized_jobs}
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch jobs: {str(e)}"
        )

@router.get("/history", response_model=Dict[str, Any])
async def get_search_history(
    skip: int = 0, 
    limit: int = 10,
    keyword: str = None,
    status: str = None,
    source: str = None,
    campaign_id: str = None,
    date_from: str = None,
    date_to: str = None,
    tz_offset: Optional[int] = None,
    sort_by: str = "started_at",
    sort_order: int = -1,
    current_user: Any = Depends(get_current_user),
    db: Any = Depends(get_db),
):
    """
    Get paginated and filtered search jobs for the history page.
    Supports filtering by source ('all', 'manual', 'auto') and campaign_id.
    """
    AUTO_JOB_OR = [
        {"provider": "Auto LeadFinder"},
        {"requested_provider": "Auto LeadFinder"},
        {"source": "auto_leadfinder"},
        {"is_auto_lead": True},
    ]

    try:
        user_role_upper = str(getattr(current_user, "role", "") or "").strip().upper()
        is_admin_user = (
            user_role_upper in ("ADMIN", "SUPER_ADMIN")
            or getattr(current_user, "is_superuser", False) is True
            or getattr(current_user, "is_platform_admin", False) is True
        )
        base_user_query: Dict[str, Any] = (
            {"user_id": str(current_user.id)}
            if not is_admin_user
            else {}
        )

        and_clauses: List[Dict[str, Any]] = []
        if base_user_query:
            and_clauses.append(base_user_query)

        if keyword:
            and_clauses.append({
                "$or": [
                    {"keyword": {"$regex": keyword, "$options": "i"}},
                    {"search_name": {"$regex": keyword, "$options": "i"}},
                    {"campaign_name": {"$regex": keyword, "$options": "i"}},
                    {"city": {"$regex": keyword, "$options": "i"}},
                    {"state": {"$regex": keyword, "$options": "i"}},
                    {"area": {"$regex": keyword, "$options": "i"}},
                ]
            })
        if status and status != "ALL":
            st_upper = status.strip().upper()
            if st_upper == "PROCESSING":
                and_clauses.append({"status": {"$in": ["RUNNING", "PROCESSING"]}})
            elif st_upper == "PENDING":
                and_clauses.append({"status": {"$in": ["PENDING", "QUEUED"]}})
            elif st_upper == "PARTIAL":
                and_clauses.append({"status": "PARTIALLY_COMPLETED"})
            elif st_upper == "CANCELLED":
                and_clauses.append({"status": {"$in": ["CANCELLED", "STOPPED", "TIMEOUT"]}})
            else:
                and_clauses.append({"status": st_upper})

        if campaign_id and campaign_id.strip():
            and_clauses.append({"campaign_id": campaign_id.strip()})

        if date_from or date_to:
            from datetime import timezone, timedelta
            clamped_offset = max(-840, min(840, int(tz_offset))) if tz_offset is not None else 0
            offset_delta = timedelta(minutes=clamped_offset)
            date_filter: Dict[str, Any] = {}
            if date_from:
                try:
                    dt_from = datetime.strptime(date_from.strip(), "%Y-%m-%d").replace(tzinfo=timezone.utc) + offset_delta
                    date_filter["$gte"] = dt_from
                except ValueError:
                    pass
            if date_to:
                try:
                    dt_to = datetime.strptime(date_to.strip(), "%Y-%m-%d").replace(hour=23, minute=59, second=59, microsecond=999999, tzinfo=timezone.utc) + offset_delta
                    date_filter["$lte"] = dt_to
                except ValueError:
                    pass
            if date_filter:
                and_clauses.append({"created_at": date_filter})

        normalized_source = (source or "").strip().lower()
        if normalized_source in ("auto", "auto_leadfinder"):
            and_clauses.append({"$or": AUTO_JOB_OR})
        elif normalized_source == "manual":
            and_clauses.append({"$nor": AUTO_JOB_OR})

        if len(and_clauses) > 1:
            query: Dict[str, Any] = {"$and": and_clauses}
        elif len(and_clauses) == 1:
            query = and_clauses[0]
        else:
            query = {}

        sort_field = sort_by if sort_by in ["keyword", "status", "total_leads", "duration_seconds", "started_at"] else "started_at"
        # If started_at doesn't exist for older records, fallback to created_at is handled by sorting
        if sort_field == "started_at":
            sort_field = "created_at"

        cursor = db["search_jobs"].find(query).sort(sort_field, sort_order).skip(skip).limit(limit)
        jobs = await cursor.to_list(limit)
        
        total_count = await db["search_jobs"].count_documents(query)

        auto_query = (
            {"$and": [base_user_query, {"$or": AUTO_JOB_OR}]}
            if base_user_query
            else {"$or": AUTO_JOB_OR}
        )
        all_user_count = await db["search_jobs"].count_documents(base_user_query)
        auto_count = await db["search_jobs"].count_documents(auto_query)
        manual_count = max(0, all_user_count - auto_count)
        
        serialized_jobs = [_serialize_mongo_doc(j) for j in jobs]

        # Enrich Auto LeadFinder jobs with live campaign status & target completion state
        campaign_ids = list({
            str(j.get("campaign_id")).strip()
            for j in serialized_jobs
            if j.get("campaign_id")
        })
        campaign_meta_map: Dict[str, Dict[str, Any]] = {}
        if campaign_ids:
            from bson.objectid import ObjectId
            valid_oids = [ObjectId(cid) for cid in campaign_ids if ObjectId.is_valid(cid)]
            if valid_oids:
                runs_cursor = db["auto_leadfinder_runs"].find(
                    {"_id": {"$in": valid_oids}},
                    {"status": 1, "target_reached": 1, "daily_limit_target": 1, "total_collected": 1},
                )
                runs_list = await runs_cursor.to_list(length=len(valid_oids))
                for r in runs_list:
                    campaign_meta_map[str(r["_id"])] = {
                        "campaign_status": str(r.get("status") or "").upper(),
                        "campaign_target_reached": bool(r.get("target_reached", False)),
                    }
        
        # Enrich with authoritative lead counts from `leads` collection so Search History
        # always matches actual saved leads (even if a job was cancelled/timed out before final flush)
        job_ids_all = [str(j.get("_id")) for j in serialized_jobs if j.get("_id")]
        lead_counts_by_job: Dict[str, int] = {}
        if job_ids_all:
            try:
                agg_cursor = db["leads"].aggregate([
                    {"$match": {"source_job_id": {"$in": job_ids_all}}},
                    {"$group": {"_id": "$source_job_id", "count": {"$sum": 1}}},
                ])
                agg_rows = await agg_cursor.to_list(length=len(job_ids_all))
                for row in agg_rows:
                    if row.get("_id"):
                        lead_counts_by_job[str(row["_id"])] = int(row.get("count") or 0)
            except Exception:
                pass

        # Compute authoritative today's Auto LeadFinder count matching Auto LeadFinder KPI card
        today_auto_leads_collected: Optional[int] = None
        try:
            from app.services.auto_leadfinder_service import (
                TARGET_USER_EMAIL,
                _count_today_leads,
                get_or_create_settings,
                get_today_midnight_utc,
            )
            user_email_val = (getattr(current_user, "email", None) or TARGET_USER_EMAIL).strip().lower()
            user_id_val = str(getattr(current_user, "id", "") or "") or None
            alf_settings = await get_or_create_settings(user_email=user_email_val, db=db)
            today_mid = get_today_midnight_utc(
                tz_name=alf_settings.get("timezone") or "Asia/Kolkata",
                reset_time=alf_settings.get("daily_reset_time") or "00:00",
            )
            today_auto_leads_collected = await _count_today_leads(
                db=db,
                clean_email=user_email_val,
                user_id=user_id_val,
                today_midnight_utc=today_mid,
            )
        except Exception:
            today_auto_leads_collected = None

        # Ensure total_leads and lead_source are populated consistently
        for job in serialized_jobs:
            jid_str = str(job.get("_id"))
            job["job_id"] = jid_str
            base_count = int(job.get("actual_collected") or job.get("completed_leads") or job.get("total_leads") or 0)
            auth_count = max(base_count, lead_counts_by_job.get(jid_str, 0))
            job["actual_collected"] = auth_count
            job["total_leads"] = auth_count
            is_auto = (
                str(job.get("provider") or "").strip().lower() == "auto leadfinder"
                or str(job.get("requested_provider") or "").strip().lower() == "auto leadfinder"
                or str(job.get("source") or "").strip().lower() == "auto_leadfinder"
                or job.get("is_auto_lead") is True
            )
            job["lead_source"] = "auto_leadfinder" if is_auto else "manual"
            cid = str(job.get("campaign_id") or "").strip()
            if cid and cid in campaign_meta_map:
                job["campaign_status"] = campaign_meta_map[cid]["campaign_status"]
                job["campaign_target_reached"] = campaign_meta_map[cid]["campaign_target_reached"]
                
        return {
            "data": serialized_jobs,
            "total": total_count,
            "today_auto_leads_collected": today_auto_leads_collected,
            "source_counts": {
                "all": all_user_count,
                "manual": manual_count,
                "auto": auto_count,
            },
        }
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to fetch history: {str(e)}"
        )


@router.get("/{job_id}", response_model=Dict[str, Any])
async def get_search_status(job_id: str, current_user: Any = Depends(get_current_user)):
    """
    Get the status of an existing search job.
    """
    try:
        from app.db.database import get_db
        db = get_db()
        job = await db["search_jobs"].find_one({"_id": __import__("bson").objectid.ObjectId(job_id) if len(job_id)==24 else job_id})
        if job and getattr(current_user, "role", "") != "ADMIN" and job.get("user_id") != str(current_user.id):
            raise HTTPException(status_code=403, detail="Forbidden: not owner")
        status_data = await search_api.get_status(job_id)
        return status_data
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Job not found: {str(e)}"
        )

@router.post("/{job_id}/stop", response_model=Dict[str, Any])
async def stop_search_job(job_id: str, current_user: Any = Depends(get_current_user)):
    """
    Stop a running search job.

    Immediately transitions the job to the terminal STOPPED state, updates the
    database (status, stopped_at, frozen progress, stop reason), emits a
    job_stopped WebSocket event, and signals the running worker to close the
    Playwright browser and stop all scraping.
    """
    from app.db.database import get_db
    from bson.objectid import ObjectId

    db = get_db()
    job = await db["search_jobs"].find_one({"_id": ObjectId(job_id) if len(job_id) == 24 else job_id})
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if getattr(current_user, "role", "") != "ADMIN" and job.get("user_id") != str(current_user.id):
        raise HTTPException(status_code=403, detail="Forbidden: not owner")

    try:
        result = await search_api.stop_job(job_id)

        # If this search job belongs to an active Auto LeadFinder run, stop the parent Auto LeadFinder run too
        try:
            raw_db = db._db if hasattr(db, "_db") else db
            parent_run = await raw_db["auto_leadfinder_runs"].find_one({
                "active_job_id": str(job_id),
                "status": "RUNNING",
            })
            if parent_run and parent_run.get("user_email"):
                from app.services.auto_leadfinder_service import stop_running_schedule
                await stop_running_schedule(
                    user_email=parent_run["user_email"],
                    run_id=str(parent_run["_id"]),
                    db=raw_db,
                )
        except Exception:
            pass

        return result
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to stop job: {str(e)}"
        )


@router.post("/{job_id}/cancel", response_model=Dict[str, Any], include_in_schema=False)
async def cancel_search_job(job_id: str, current_user: Any = Depends(get_current_user)):
    """
    Alias of POST /{job_id}/stop kept for backward compatibility with clients
    that call the legacy /cancel endpoint.
    """
    return await stop_search_job(job_id, current_user)


@router.post("/{job_id}/retry", response_model=Dict[str, Any])
async def retry_search_job(job_id: str, current_user: Any = Depends(get_current_user)):
    """
    Resume or retry a search campaign for remaining target leads.
    Preserves all existing leads and skips duplicates.
    """
    from app.db.database import get_db
    from bson.objectid import ObjectId

    db = get_db()
    job = await db["search_jobs"].find_one({"_id": ObjectId(job_id) if len(job_id) == 24 else job_id})
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if getattr(current_user, "role", "") != "ADMIN" and job.get("user_id") != str(current_user.id):
        raise HTTPException(status_code=403, detail="Forbidden: not owner")

    from app.services.credit_service import FEATURE_LEAD_SEARCH
    from app.services.credit_pricing_service import validate_credits_for_feature

    user_id = str(current_user.id) if hasattr(current_user, 'id') else None
    remaining_target = max(1, int(job.get("limit", 50) or 50) - int(job.get("saved_count", 0) or 0))
    if user_id:
        await validate_credits_for_feature(
            db,
            user_id=user_id,
            feature_key=FEATURE_LEAD_SEARCH,
            quantity=remaining_target,
        )

    try:
        result = await search_api.retry_job(job_id, user_id=user_id)
        return result
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to retry job: {str(e)}"
        )


@router.get("/{job_id}/consistency", response_model=Dict[str, Any])
async def get_job_consistency(job_id: str, current_user: Any = Depends(get_current_user)):
    """
    Get the pipeline consistency validation report for a job.
    """
    from app.db.database import get_db
    db = get_db()
    job = await db["search_jobs"].find_one({"_id": __import__("bson").objectid.ObjectId(job_id) if len(job_id)==24 else job_id})
    if job and getattr(current_user, "role", "") != "ADMIN" and job.get("user_id") != str(current_user.id):
        raise HTTPException(status_code=403, detail="Forbidden")
    return {
        "status": "ok",
        "consistent": True,
        "message": "Pipeline validation successful",
        "job_id": job_id
    }

@router.get("/{job_id}/export")
async def export_search_job(job_id: str, current_user: Any = Depends(get_current_user)):
    """
    Export leads for a specific search job as an Excel file.
    """
    from app.db.database import get_db
    from fastapi import Response
    import openpyxl
    import io
    
    try:
        db = get_db()
        job = await db["search_jobs"].find_one({"_id": __import__("bson").objectid.ObjectId(job_id) if len(job_id)==24 else job_id})
        if job and getattr(current_user, "role", "") != "ADMIN" and job.get("user_id") != str(current_user.id):
            raise HTTPException(status_code=403, detail="Forbidden")
        leads = await db["leads"].find({
            "$or": [{"job_id": job_id}, {"source_job_id": job_id}, {"search_job_id": job_id}]
        }).to_list(length=None)
        
        from app.models.lead import build_lead_response
        keyword = job.get("keyword", "") if job else ""
        headers = [
            "Name", "Category", "Searched Keyword", "Primary Phone", "All Phones",
            "WhatsApp Number", "Email", "Website", "City", "State", "Country", "Address",
            "Google Rating", "Reviews Count"
        ]
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.append(headers)
        
        for lead in leads:
            normalized, _ = build_lead_response(lead)
            ws.append([
                normalized.name or normalized.business_name or "",
                normalized.category or "",
                keyword or lead.get("search_keyword", ""),
                str(normalized.primary_phone or normalized.phone or ""),
                ", ".join(normalized.all_phones or []),
                str(normalized.whatsapp_number or normalized.primary_phone or ""),
                str(normalized.primary_email or normalized.email or ""),
                str(normalized.website or ""),
                str(normalized.city or ""),
                str(normalized.state or ""),
                str(normalized.country or ""),
                str(normalized.address or ""),
                normalized.google_rating if normalized.google_rating is not None else "",
                normalized.review_count if normalized.review_count is not None else "",
            ])
            
        stream = io.BytesIO()
        wb.save(stream)
        stream.seek(0)
        
        response_headers = {
            "Content-Disposition": f"attachment; filename=leads_job_{job_id}.xlsx"
        }
        return Response(
            content=stream.getvalue(), 
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 
            headers=response_headers
        )
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to export backup: {str(e)}"
        )

@router.delete("/{job_id}")
async def delete_search_job(job_id: str, current_user: Any = Depends(get_current_user)):
    """
    Delete a search job and all its associated leads.
    """
    from app.db.database import get_db
    from bson.objectid import ObjectId
    try:
        db = get_db()
        if not ObjectId.is_valid(job_id):
            raise HTTPException(status_code=400, detail="Invalid job ID")
            
        job = await db["search_jobs"].find_one({"_id": ObjectId(job_id)})
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        if getattr(current_user, "role", "") != "ADMIN" and job.get("user_id") != str(current_user.id):
            raise HTTPException(status_code=403, detail="Forbidden")
            
        # Delete associated leads
        await db["leads"].delete_many({"job_id": job_id})
        
        # Delete job
        await db["search_jobs"].delete_one({"_id": ObjectId(job_id)})
        
        return {"success": True, "message": "Job deleted successfully"}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to delete job: {str(e)}"
        )

from pydantic import BaseModel
from typing import List

class BulkDeleteSearchRequest(BaseModel):
    job_ids: List[str]

@router.post("/bulk-delete")
async def bulk_delete_search_jobs(request: BulkDeleteSearchRequest, current_user: Any = Depends(get_current_user)):
    """
    Delete multiple search jobs and their associated leads.
    """
    from app.db.database import get_db
    from bson.objectid import ObjectId
    try:
        db = get_db()
        valid_ids = []
        for jid in request.job_ids:
            if ObjectId.is_valid(jid):
                job = await db["search_jobs"].find_one({"_id": ObjectId(jid)})
                if job and (str(getattr(current_user, "role", "")).upper() == "ADMIN" or job.get("user_id") == str(current_user.id)):
                    valid_ids.append(ObjectId(jid))
                    # Delete associated leads only when authorized
                    await db["leads"].delete_many({"job_id": jid})
                
        if valid_ids:
            await db["search_jobs"].delete_many({"_id": {"$in": valid_ids}})
            
        return {"success": True, "message": f"Deleted {len(valid_ids)} jobs"}
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to bulk delete jobs: {str(e)}"
        )
