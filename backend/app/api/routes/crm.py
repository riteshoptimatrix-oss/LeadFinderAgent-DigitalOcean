from typing import Any
from fastapi import APIRouter, Depends, HTTPException, Query, Body
from motor.motor_asyncio import AsyncIOMotorDatabase
from typing import Optional, Any, List
from bson import ObjectId
from datetime import datetime

from app.db.database import get_db
from app.api.dependencies import get_current_user
from app.models.user import UserResponse
from app.models.crm_activity import CRMActivityCreate, CRMActivityResponse
from app.models.crm_task import CRMTaskCreate, CRMTaskResponse
from app.core.websocket import manager

router = APIRouter()

def _is_admin(user: Any) -> bool:
    role = getattr(user, "role", "")
    role_str = (role.value if hasattr(role, "value") else str(role)).upper()
    return role_str in ["ADMIN", "SUPERADMIN"]

def _crm_lead_filter(lead_id: str, current_user: Any) -> dict:
    if not ObjectId.is_valid(lead_id):
        raise HTTPException(status_code=400, detail="Invalid lead ID format")
    if _is_admin(current_user):
        return {"_id": ObjectId(lead_id)}
    return {"_id": ObjectId(lead_id), "user_id": str(current_user.id)}

# -----------------
# CRM Pipeline
# -----------------

@router.get("/leads/pipeline")
async def get_pipeline_leads(
    pipeline_stage: Optional[str] = None,
    priority: Optional[str] = None,
    owner_id: Optional[str] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncIOMotorDatabase = Depends(get_db),
    current_user: UserResponse = Depends(get_current_user)
):
    query: dict = {}
    if not _is_admin(current_user):
        query["user_id"] = str(current_user.id)
    if pipeline_stage:
        query["pipeline_stage"] = pipeline_stage
    if priority:
        query["priority"] = priority
    if owner_id:
        query["owner_id"] = owner_id
        
    cursor = db.leads.find(query).skip(skip).limit(limit)
    leads = await cursor.to_list(length=limit)
    
    total = await db.leads.count_documents(query)
    
    # Map _id to string for Pydantic
    for lead in leads:
        lead["_id"] = str(lead["_id"])
        
    return {
        "data": leads,
        "total": total,
        "skip": skip,
        "limit": limit
    }

@router.patch("/leads/{lead_id}/stage")
async def update_pipeline_stage(
    lead_id: str,
    stage: str = Body(..., embed=True),
    db: AsyncIOMotorDatabase = Depends(get_db),
    current_user: UserResponse = Depends(get_current_user)
):
    query = _crm_lead_filter(lead_id, current_user)
    result = await db.leads.update_one(
        query,
        {"$set": {"pipeline_stage": stage}}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Lead not found")
        
    # Log activity
    activity = {
        "lead_id": lead_id,
        "user_id": str(current_user.id),
        "activity_type": "Status Changed",
        "description": f"Pipeline stage changed to {stage}",
        "metadata_info": {"new_stage": stage},
        "created_at": datetime.utcnow()
    }
    await db.crm_activities.insert_one(activity)
    
    # Broadcast event
    await manager.broadcast({
        "type": "CRM_PIPELINE_UPDATE",
        "lead_id": lead_id,
        "new_stage": stage
    })
    
    return {"message": "Pipeline stage updated", "new_stage": stage}

@router.patch("/leads/{lead_id}/owner")
async def update_lead_owner(
    lead_id: str,
    owner_id: str = Body(..., embed=True),
    db: AsyncIOMotorDatabase = Depends(get_db),
    current_user: UserResponse = Depends(get_current_user)
):
    query = _crm_lead_filter(lead_id, current_user)
    result = await db.leads.update_one(
        query,
        {"$set": {"owner_id": owner_id}}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Lead not found")
        
    activity = {
        "lead_id": lead_id,
        "user_id": str(current_user.id),
        "activity_type": "Ownership Transferred",
        "description": f"Lead ownership transferred to {owner_id}",
        "metadata_info": {"new_owner": owner_id},
        "created_at": datetime.utcnow()
    }
    await db.crm_activities.insert_one(activity)
    
    return {"message": "Lead owner updated"}

# -----------------
# CRM Activities
# -----------------

@router.post("/activities", response_model=CRMActivityResponse)
async def create_activity(
    activity: CRMActivityCreate,
    db: AsyncIOMotorDatabase = Depends(get_db),
    current_user: UserResponse = Depends(get_current_user)
):
    # Verify lead ownership
    lead = await db.leads.find_one(_crm_lead_filter(activity.lead_id, current_user))
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
        
    doc = activity.dict()
    doc["user_id"] = str(current_user.id)
    doc["created_at"] = datetime.utcnow()
    
    result = await db.crm_activities.insert_one(doc)
    doc["_id"] = str(result.inserted_id)
    
    await manager.broadcast({
        "type": "CRM_ACTIVITY_ADDED",
        "lead_id": activity.lead_id
    })
    
    return doc

@router.get("/activities/lead/{lead_id}")
async def get_lead_activities(
    lead_id: str,
    limit: int = Query(50, ge=1, le=200),
    db: AsyncIOMotorDatabase = Depends(get_db),
    current_user: UserResponse = Depends(get_current_user)
):
    """
    Return CRM activities for a lead.

    Per the production audit (Phase 5): this MUST never return HTTP 404 for a
    valid lead. When a lead has no activities (or the lead id is unknown /
    orphaned), we respond with HTTP 200 and an empty activity list so the
    frontend never shows an error for a lead that simply has no activity.
    """
    try:
        query = _crm_lead_filter(lead_id, current_user)
    except Exception:
        # Malformed id — treat as "no activities", not a 404.
        return {"activities": [], "count": 0}

    # Verify lead ownership; if missing, still return 200 with empty list.
    lead = await db.leads.find_one(query)
    if not lead:
        return {"activities": [], "count": 0}

    cursor = db.crm_activities.find({"lead_id": lead_id}).sort("created_at", -1).limit(limit)
    activities = await cursor.to_list(length=limit)

    for act in activities:
        act["_id"] = str(act["_id"])

    return {"activities": activities, "count": len(activities)}

# -----------------
# CRM Tasks
# -----------------

@router.post("/tasks", response_model=CRMTaskResponse)
async def create_task(
    task: CRMTaskCreate,
    db: AsyncIOMotorDatabase = Depends(get_db),
    current_user: UserResponse = Depends(get_current_user)
):
    # Verify lead ownership
    lead = await db.leads.find_one(_crm_lead_filter(task.lead_id, current_user))
    if not lead:
        raise HTTPException(status_code=404, detail="Lead not found")
        
    doc = task.dict()
    doc["user_id"] = str(current_user.id)
    doc["created_at"] = datetime.utcnow()
    doc["completed_at"] = None
    
    result = await db.crm_tasks.insert_one(doc)
    doc["_id"] = str(result.inserted_id)
    
    # Log activity
    activity = {
        "lead_id": task.lead_id,
        "user_id": str(current_user.id),
        "activity_type": "Task Created",
        "description": f"Created {task.task_type} task: {task.title}",
        "metadata_info": {"task_id": str(result.inserted_id)},
        "created_at": datetime.utcnow()
    }
    await db.crm_activities.insert_one(activity)
    
    return doc

@router.get("/tasks")
async def get_tasks(
    status: Optional[str] = None,
    lead_id: Optional[str] = None,
    due_before: Optional[datetime] = None,
    db: AsyncIOMotorDatabase = Depends(get_db),
    current_user: UserResponse = Depends(get_current_user)
):
    query: dict = {}
    if not _is_admin(current_user):
        query["user_id"] = str(current_user.id)
    if status:
        query["status"] = status
    if lead_id:
        query["lead_id"] = lead_id
    if due_before:
        query["due_date"] = {"$lte": due_before}
        
    cursor = db.crm_tasks.find(query).sort("due_date", 1).limit(100)
    tasks = await cursor.to_list(length=100)
    
    for t in tasks:
        t["_id"] = str(t["_id"])
        
    return {"data": tasks}

@router.patch("/tasks/{task_id}/status")
async def update_task_status(
    task_id: str,
    status: str = Body(..., embed=True),
    db: AsyncIOMotorDatabase = Depends(get_db),
    current_user: UserResponse = Depends(get_current_user)
):
    update_data = {"status": status}
    if status == "Completed":
        update_data["completed_at"] = datetime.utcnow()
        
    task_query = {"_id": ObjectId(task_id)}
    if not _is_admin(current_user):
        task_query["user_id"] = str(current_user.id)

    result = await db.crm_tasks.update_one(
        task_query,
        {"$set": update_data}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Task not found")
        
    # Get task to log activity
    task = await db.crm_tasks.find_one({"_id": ObjectId(task_id)})
    if task:
        activity = {
            "lead_id": task.get("lead_id"),
            "user_id": str(current_user.id),
            "activity_type": "Task Updated",
            "description": f"Task '{task.get('title')}' marked as {status}",
            "metadata_info": {"task_id": task_id, "status": status},
            "created_at": datetime.utcnow()
        }
        await db.crm_activities.insert_one(activity)
        
    return {"message": "Task status updated", "new_status": status}


# -----------------
# Workspace CRM & Scoring Configuration
# -----------------

ENRICHMENT_STAGES = ["Discovered", "Enriched"]
DEFAULT_SALES_STAGES = ["Qualified", "Contacted", "Meeting Scheduled", "Won", "Lost"]
DEFAULT_SCORING_FACTORS = [
    {"key": "contact_info", "label": "Contact Availability (Phone & Email)", "weight": 35},
    {"key": "website_reachability", "label": "Website & Domain Reachability", "weight": 25},
    {"key": "ai_relevance", "label": "AI Business Relevance", "weight": 25},
    {"key": "completeness", "label": "Profile Completeness", "weight": 15},
]


@router.get("/workspace-settings")
async def get_crm_workspace_settings(
    db: AsyncIOMotorDatabase = Depends(get_db),
    current_user: UserResponse = Depends(get_current_user),
):
    doc = await db.workspace_settings.find_one({"key": "crm_config"})
    sales_stages = (doc or {}).get("sales_stages") or DEFAULT_SALES_STAGES

    # Aggregate existing lead counts per pipeline_stage so deletion/migration is transparent
    agg_cursor = db.leads.aggregate([
        {"$match": {"pipeline_stage": {"$exists": True, "$ne": None}}},
        {"$group": {"_id": "$pipeline_stage", "count": {"$sum": 1}}},
    ])
    stage_counts: dict[str, int] = {}
    async for row in agg_cursor:
        if row.get("_id"):
            stage_counts[str(row["_id"])] = int(row.get("count", 0))

    return {
        "enrichment_stages": ENRICHMENT_STAGES,
        "sales_stages": sales_stages,
        "lead_score_threshold": int((doc or {}).get("lead_score_threshold", 70)),
        "auto_assignment": bool((doc or {}).get("auto_assignment", True)),
        "won_definition": (doc or {}).get(
            "won_definition",
            "A lead is marked Won when a commercial agreement or paid engagement is confirmed by the account owner.",
        ),
        "stage_change_roles": (doc or {}).get("stage_change_roles", ["ADMIN", "MANAGER", "USER"]),
        "scoring_factors": (doc or {}).get("scoring_factors", DEFAULT_SCORING_FACTORS),
        "stage_counts": stage_counts,
        "updated_at": (doc or {}).get("updated_at"),
        "updated_by": (doc or {}).get("updated_by"),
    }


@router.put("/workspace-settings")
async def update_crm_workspace_settings(
    payload: dict = Body(...),
    db: AsyncIOMotorDatabase = Depends(get_db),
    current_user: UserResponse = Depends(get_current_user),
):
    if not _is_admin(current_user):
        raise HTTPException(status_code=403, detail="Only administrators can update workspace CRM settings")

    existing = await db.workspace_settings.find_one({"key": "crm_config"})
    old_stages: List[str] = (existing or {}).get("sales_stages") or DEFAULT_SALES_STAGES

    new_stages_raw = payload.get("sales_stages", old_stages)
    if not isinstance(new_stages_raw, list) or len(new_stages_raw) == 0:
        raise HTTPException(status_code=400, detail="Sales pipeline must have at least one stage")

    # Clean, deduplicate, and prevent mixing enrichment stages into commercial sales stages
    enrichment_lower = {s.lower() for s in ENRICHMENT_STAGES}
    cleaned_stages: List[str] = []
    seen_lower: set[str] = set()
    for s in new_stages_raw:
        name = str(s).strip()
        if not name:
            continue
        low = name.lower()
        if low in enrichment_lower:
            raise HTTPException(
                status_code=400,
                detail=f"'{name}' is a data-enrichment stage and cannot be mixed into the commercial sales pipeline",
            )
        if low in seen_lower:
            raise HTTPException(status_code=400, detail=f"Duplicate sales stage: '{name}'")
        seen_lower.add(low)
        cleaned_stages.append(name)

    if len(cleaned_stages) == 0:
        raise HTTPException(status_code=400, detail="Sales pipeline must have at least one valid stage")

    threshold = int(payload.get("lead_score_threshold", 70))
    if threshold < 0 or threshold > 100:
        raise HTTPException(status_code=400, detail="Lead score threshold must be between 0 and 100")

    stage_migrations: dict = payload.get("stage_migrations") or {}
    removed_stages = [s for s in old_stages if s not in cleaned_stages]
    migrated_summary: dict[str, dict] = {}

    for removed in removed_stages:
        existing_count = await db.leads.count_documents({"pipeline_stage": removed})
        if existing_count > 0:
            target = str(stage_migrations.get(removed, "")).strip()
            if not target or target not in cleaned_stages:
                raise HTTPException(
                    status_code=400,
                    detail=f"Cannot delete stage '{removed}' with {existing_count} existing lead(s) without a valid migration target stage",
                )
            res = await db.leads.update_many(
                {"pipeline_stage": removed},
                {"$set": {"pipeline_stage": target}},
            )
            migrated_summary[removed] = {"target": target, "migrated_count": res.modified_count}

    won_definition = str(
        payload.get(
            "won_definition",
            (existing or {}).get(
                "won_definition",
                "A lead is marked Won when a commercial agreement or paid engagement is confirmed by the account owner.",
            ),
        )
    ).strip()

    stage_change_roles = payload.get(
        "stage_change_roles",
        (existing or {}).get("stage_change_roles", ["ADMIN", "MANAGER", "USER"]),
    )
    auto_assignment = bool(payload.get("auto_assignment", (existing or {}).get("auto_assignment", True)))

    now = datetime.utcnow()
    update_doc = {
        "key": "crm_config",
        "sales_stages": cleaned_stages,
        "lead_score_threshold": threshold,
        "auto_assignment": auto_assignment,
        "won_definition": won_definition,
        "stage_change_roles": stage_change_roles,
        "scoring_factors": DEFAULT_SCORING_FACTORS,
        "updated_at": now,
        "updated_by": getattr(current_user, "email", str(current_user.id)),
    }
    await db.workspace_settings.update_one(
        {"key": "crm_config"},
        {"$set": update_doc},
        upsert=True,
    )

    # Record audit log for stage changes / migrations / threshold updates
    await db.system_audit_logs.insert_one({
        "action": "CRM Workspace Settings Updated",
        "user_id": str(current_user.id),
        "user_email": getattr(current_user, "email", None),
        "details": {
            "sales_stages": cleaned_stages,
            "lead_score_threshold": threshold,
            "migrated_stages": migrated_summary,
        },
        "created_at": now,
    })

    return {
        "message": "Workspace CRM settings updated",
        "sales_stages": cleaned_stages,
        "lead_score_threshold": threshold,
        "migrated_stages": migrated_summary,
    }
