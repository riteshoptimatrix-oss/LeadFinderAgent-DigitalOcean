import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from bson.objectid import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, status
from motor.motor_asyncio import AsyncIOMotorDatabase

from app.api.dependencies import require_workspace_admin
from app.core.datetime_utils import parse_safe_utc_datetime, sanitize_mongo_doc
from app.core.rbac import (
    CANONICAL_STATUS_ENABLED,
    CANONICAL_STATUS_INVITED,
    CANONICAL_STATUS_SUSPENDED,
    assert_can_manage_target_user,
    build_tenant_membership_query,
    build_user_id_query,
    compute_presence_status,
    get_tenant_scope_user_ids,
    get_workspace_timezone_for_tenant,
    is_platform_admin,
    normalize_account_status,
    resolve_user_tenant_id,
    serialize_admin_user_record,
)
from app.db.database import db_instance, get_db
from app.models.user import UserInDB

logger = logging.getLogger(__name__)

router = APIRouter()
require_admin = require_workspace_admin


def _resolve_raw_db(db: Optional[AsyncIOMotorDatabase] = None) -> Any:
    if db is not None:
        return getattr(db, "_db", db)
    if db_instance.db is not None:
        return db_instance.db
    fallback = get_db()
    return getattr(fallback, "_db", fallback)


def build_user_filter(user_id: str) -> Dict[str, Any]:
    """Match user_id whether stored as string or ObjectId in Mongo documents."""
    conditions: List[Dict[str, Any]] = [{"user_id": user_id}]
    if ObjectId.is_valid(user_id):
        conditions.append({"user_id": ObjectId(user_id)})
        conditions.append({"created_by": user_id})
        conditions.append({"created_by": ObjectId(user_id)})
    return {"$or": conditions}


def _build_collection_tenant_filter(
    tenant_id: str,
    tenant_user_ids: List[Any],
    extra: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Build strict tenant isolation filter across domain collections."""
    scope_clauses: List[Dict[str, Any]] = [{"tenant_id": tenant_id}]
    if tenant_user_ids:
        scope_clauses.append({"user_id": {"$in": tenant_user_ids}})
        scope_clauses.append({"created_by": {"$in": tenant_user_ids}})
    scope_filter: Dict[str, Any] = {"$or": scope_clauses}
    if extra:
        return {"$and": [scope_filter, extra]}
    return scope_filter


@router.get("/dashboard-stats")
async def get_dashboard_stats(
    tenant_id: Optional[str] = None,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """
    Return activity KPIs strictly scoped to the caller's tenant workspace.
    Raw system-wide platform totals are returned ONLY to authorized Platform Super-Admins.
    """
    raw_db = _resolve_raw_db(db)
    is_plat = is_platform_admin(current_admin)
    caller_tid = resolve_user_tenant_id(current_admin)

    if tenant_id and not is_plat and tenant_id != caller_tid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: cannot view metrics from another tenant.",
        )

    now_utc = datetime.now(timezone.utc)
    today = now_utc.replace(hour=0, minute=0, second=0, microsecond=0)

    scoped_tid = tenant_id.strip() if (is_plat and tenant_id and tenant_id.strip()) else (None if is_plat else caller_tid)
    is_platform_scope = is_plat and not scoped_tid

    # Collect scoped users cleanly to calculate granular Account vs. Presence counts
    user_query: Dict[str, Any] = {} if is_platform_scope else {
        "$and": [
            build_tenant_membership_query(scoped_tid or "__unscoped__"),
            {"is_platform_admin": {"$ne": True}},
        ]
    }
    scoped_users: List[Dict[str, Any]] = []
    async for u in raw_db["users"].find(user_query):
        scoped_users.append(u)

    scoped_user_str_ids = [str(u.get("_id")) for u in scoped_users if u.get("_id") is not None]
    session_query: Dict[str, Any] = {"is_active": True}
    if not is_platform_scope:
        session_query["user_id"] = {"$in": scoped_user_str_ids or ["__none__"]}

    latest_session_map: Dict[str, Any] = {}
    logged_in_user_set = set()
    async for sess in raw_db["sessions"].find(session_query, {"user_id": 1, "last_seen_at": 1, "created_at": 1}):
        uid = str(sess.get("user_id") or "")
        if uid:
            logged_in_user_set.add(uid)
            ts = sess.get("last_seen_at") or sess.get("created_at")
            if ts and (uid not in latest_session_map or str(ts) > str(latest_session_map[uid])):
                latest_session_map[uid] = ts

    enabled_users = 0
    suspended_users = 0
    invited_users = 0
    online_users = 0
    recently_active_users = 0
    offline_users = 0
    today_new_users = 0

    for u in scoped_users:
        uid = str(u.get("_id") or "")
        st = normalize_account_status(u.get("account_status"), u.get("is_active"))
        if st == CANONICAL_STATUS_ENABLED:
            enabled_users += 1
        elif st == CANONICAL_STATUS_SUSPENDED:
            suspended_users += 1
        elif st == CANONICAL_STATUS_INVITED:
            invited_users += 1

        pres = compute_presence_status(u, now=now_utc, latest_session_at=latest_session_map.get(uid))
        if pres["presence_status"] == "Online":
            online_users += 1
        elif pres["presence_status"] == "Recently Active":
            recently_active_users += 1
        else:
            offline_users += 1

        created_dt = parse_safe_utc_datetime(u.get("created_at"))
        if created_dt and created_dt >= today:
            today_new_users += 1

    if is_platform_scope:
        total_searches = await raw_db["search_jobs"].count_documents({})
        today_searches = await raw_db["search_jobs"].count_documents({"created_at": {"$gte": today}})
        total_leads = await raw_db["leads"].count_documents({})
        total_ai_analyses = await raw_db["ai_analysis_jobs"].count_documents({})
        total_emails = (await raw_db["email_ai_campaigns"].count_documents({})) + (
            await raw_db["email_campaigns"].count_documents({})
        )
        total_whatsapp = (await raw_db["wa_ai_campaigns"].count_documents({})) + (
            await raw_db["wa_campaigns"].count_documents({})
        )
        active_users_today = len(
            await raw_db["audit_logs"].distinct("user_id", {"created_at": {"$gte": today}})
        )
    else:
        tenant_ids_mixed = await get_tenant_scope_user_ids(raw_db, scoped_tid or "__unscoped__")
        base_filter = _build_collection_tenant_filter(scoped_tid or "__unscoped__", tenant_ids_mixed)
        today_filter = _build_collection_tenant_filter(
            scoped_tid or "__unscoped__", tenant_ids_mixed, {"created_at": {"$gte": today}}
        )
        total_searches = await raw_db["search_jobs"].count_documents(base_filter)
        today_searches = await raw_db["search_jobs"].count_documents(today_filter)
        total_leads = await raw_db["leads"].count_documents(base_filter)
        total_ai_analyses = await raw_db["ai_analysis_jobs"].count_documents(base_filter)
        total_emails = (await raw_db["email_ai_campaigns"].count_documents(base_filter)) + (
            await raw_db["email_campaigns"].count_documents(base_filter)
        )
        total_whatsapp = (await raw_db["wa_ai_campaigns"].count_documents(base_filter)) + (
            await raw_db["wa_campaigns"].count_documents(base_filter)
        )
        audit_docs = await raw_db["audit_logs"].find(today_filter, {"user_id": 1}).to_list(length=5000)
        active_users_today = len({str(d.get("user_id")) for d in audit_docs if d.get("user_id")})

    workspace_timezone = await get_workspace_timezone_for_tenant(raw_db, scoped_tid, current_admin)

    return sanitize_mongo_doc({
        "scope": "platform" if is_platform_scope else "workspace",
        "is_platform_scope": is_platform_scope,
        "tenant_id": scoped_tid,
        "workspace_timezone": workspace_timezone,
        "total_users": len(scoped_users),
        "enabled_users": enabled_users,
        "suspended_users": suspended_users,
        "invited_users": invited_users,
        "online_users": online_users,
        "recently_active_users": recently_active_users,
        "offline_users": offline_users,
        "active_users_today": active_users_today,
        "logged_in_users": len(logged_in_user_set),
        "total_searches": total_searches,
        "total_leads": total_leads,
        "total_ai_analyses": total_ai_analyses,
        "total_emails": total_emails,
        "total_whatsapp": total_whatsapp,
        "today_searches": today_searches,
        "today_new_users": today_new_users,
    })


@router.get("/audit-logs")
async def get_scoped_audit_logs(
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    search: Optional[str] = None,
    user_id: Optional[str] = None,
    event_type: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    tenant_id: Optional[str] = None,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """
    Searchable, tenant-scoped audit trail covering logins, role changes, suspensions,
    invitations, exports, and workspace configuration updates.
    """
    raw_db = _resolve_raw_db(db)
    is_plat = is_platform_admin(current_admin)
    caller_tid = resolve_user_tenant_id(current_admin)

    if tenant_id and not is_plat and tenant_id != caller_tid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: cannot query audit logs for another tenant.",
        )

    scoped_tid = tenant_id.strip() if (is_plat and tenant_id and tenant_id.strip()) else (None if is_plat else caller_tid)
    is_platform_scope = is_plat and not scoped_tid

    # If filtering by a specific user_id, verify tenant authorization first
    if user_id and user_id.strip() and not is_platform_scope:
        target_user = await raw_db["users"].find_one(build_user_id_query(user_id.strip()))
        if target_user:
            await assert_can_manage_target_user(current_admin, target_user)
        else:
            tenant_member_ids = [str(i) for i in await get_tenant_scope_user_ids(raw_db, scoped_tid or "__unscoped__")]
            if user_id.strip() not in tenant_member_ids:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Access denied: user belongs to another tenant workspace.",
                )

    clauses: List[Dict[str, Any]] = []
    if not is_platform_scope:
        tenant_ids_mixed = await get_tenant_scope_user_ids(raw_db, scoped_tid or "__unscoped__")
        tenant_str_ids = [str(i) for i in tenant_ids_mixed]
        tenant_clauses: List[Dict[str, Any]] = [{"tenant_id": scoped_tid}]
        if tenant_str_ids:
            tenant_clauses.append({"user_id": {"$in": tenant_str_ids}})
            tenant_clauses.append({"target_user_id": {"$in": tenant_str_ids}})
            tenant_clauses.append({"actor_id": {"$in": tenant_str_ids}})
        clauses.append({"$or": tenant_clauses})

    if user_id and user_id.strip():
        uid_clean = user_id.strip()
        clauses.append({
            "$or": [
                {"user_id": uid_clean},
                {"target_user_id": uid_clean},
                {"actor_id": uid_clean},
            ]
        })

    if event_type and event_type.strip() and event_type.upper() != "ALL":
        ev_esc = re.escape(event_type.strip())
        clauses.append({
            "$or": [
                {"action": {"$regex": ev_esc, "$options": "i"}},
                {"category": {"$regex": f"^{ev_esc}$", "$options": "i"}},
            ]
        })

    if search and search.strip():
        s = re.escape(search.strip())
        clauses.append({
            "$or": [
                {"action": {"$regex": s, "$options": "i"}},
                {"user_email": {"$regex": s, "$options": "i"}},
                {"actor_email": {"$regex": s, "$options": "i"}},
                {"target_email": {"$regex": s, "$options": "i"}},
                {"resource": {"$regex": s, "$options": "i"}},
                {"ip_address": {"$regex": s, "$options": "i"}},
            ]
        })

    from_dt = parse_safe_utc_datetime(date_from)
    to_dt = parse_safe_utc_datetime(date_to)
    if from_dt or to_dt:
        date_filter: Dict[str, Any] = {}
        if from_dt:
            date_filter["$gte"] = from_dt
        if to_dt:
            # If user passed a date-only string like YYYY-MM-DD, include entire UTC day cleanly
            if date_to and len(date_to.strip()) <= 10:
                to_dt = to_dt.replace(hour=23, minute=59, second=59, microsecond=999999)
            date_filter["$lte"] = to_dt
        clauses.append({"created_at": date_filter})

    mongo_query: Dict[str, Any] = {"$and": clauses} if len(clauses) > 1 else (clauses[0] if clauses else {})

    cursor = raw_db["audit_logs"].find(mongo_query).sort("created_at", -1).skip(skip).limit(limit)
    items = []
    async for doc in cursor:
        doc["_id"] = str(doc.get("_id"))
        items.append(doc)

    total = await raw_db["audit_logs"].count_documents(mongo_query)
    workspace_timezone = await get_workspace_timezone_for_tenant(raw_db, scoped_tid, current_admin)

    return sanitize_mongo_doc({
        "items": items,
        "total": total,
        "skip": skip,
        "limit": limit,
        "scope": "platform" if is_platform_scope else "workspace",
        "tenant_id": scoped_tid,
        "workspace_timezone": workspace_timezone,
    })


@router.get("/users/{user_id}/profile")
async def get_user_profile(
    user_id: str,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """View individual user profile & activity totals (strictly tenant-isolated against IDOR)."""
    raw_db = _resolve_raw_db(db)

    user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    await assert_can_manage_target_user(current_admin, user)

    uid_str = str(user["_id"])
    latest_sessions = await raw_db["sessions"].find(
        {"user_id": uid_str, "is_active": True},
        {"last_seen_at": 1, "created_at": 1},
    ).to_list(length=20)
    latest_ts = None
    for s in latest_sessions:
        ts = s.get("last_seen_at") or s.get("created_at")
        if ts and (latest_ts is None or str(ts) > str(latest_ts)):
            latest_ts = ts

    serialized_profile = serialize_admin_user_record(user, latest_session_at=latest_ts)
    user_filter = build_user_filter(uid_str)

    stats = {
        "total_searches": await raw_db["search_jobs"].count_documents(user_filter),
        "total_leads": await raw_db["leads"].count_documents(user_filter),
        "total_ai_analyses": await raw_db["ai_analysis_jobs"].count_documents(user_filter),
        "total_emails": (await raw_db["email_ai_campaigns"].count_documents(user_filter))
        + (await raw_db["email_campaigns"].count_documents(user_filter)),
        "total_whatsapp": (await raw_db["wa_ai_campaigns"].count_documents(user_filter))
        + (await raw_db["wa_campaigns"].count_documents(user_filter)),
    }

    workspace_timezone = await get_workspace_timezone_for_tenant(
        raw_db, serialized_profile.get("tenant_id"), current_admin
    )

    return sanitize_mongo_doc({
        "profile": serialized_profile,
        "stats": stats,
        "workspace_timezone": workspace_timezone,
    })


@router.get("/users/{user_id}/activity/{module}")
async def get_user_module_activity(
    user_id: str,
    module: str,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    search: Optional[str] = None,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """View module activity for a user after verifying tenant ownership (anti-IDOR)."""
    raw_db = _resolve_raw_db(db)

    target_user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not target_user:
        raise HTTPException(status_code=404, detail="User not found")

    await assert_can_manage_target_user(current_admin, target_user)

    uid_str = str(target_user["_id"])
    user_filter = build_user_filter(uid_str)

    if module == "timeline":
        timeline_events: List[Dict[str, Any]] = []

        if target_user.get("created_at"):
            timeline_events.append({
                "_id": f"reg_{uid_str}",
                "title": "Account Registered",
                "module": "auth",
                "activity_type": "USER_REGISTER",
                "description": f"User account created for {target_user.get('email', 'user')}",
                "status": "COMPLETED",
                "created_at": target_user["created_at"],
                "metadata": {"email": target_user.get("email"), "company": target_user.get("company_name")},
            })

        audit_cursor = raw_db["audit_logs"].find(user_filter).sort("created_at", -1).limit(50)
        async for audit in audit_cursor:
            timeline_events.append({
                "_id": str(audit.get("_id")),
                "title": f"Action: {audit.get('action', 'Activity')}",
                "module": "security",
                "activity_type": audit.get("action", "SECURITY_LOG"),
                "description": f"IP: {audit.get('ip_address', '127.0.0.1')} - {audit.get('user_agent', 'Session')[:60] if audit.get('user_agent') else 'Authentication event'}",
                "status": "COMPLETED",
                "created_at": audit.get("created_at") or datetime.now(timezone.utc),
                "metadata": audit.get("details") or {},
            })

        activity_cursor = raw_db["activity_logs"].find(user_filter).sort("created_at", -1).limit(50)
        async for act in activity_cursor:
            timeline_events.append({
                "_id": str(act.get("_id")),
                "title": act.get("title") or act.get("activity_type") or "User Action",
                "module": act.get("module", "app"),
                "activity_type": act.get("activity_type", "ACTIVITY"),
                "description": act.get("description") or "Operation executed",
                "status": "COMPLETED",
                "created_at": act.get("created_at") or datetime.now(timezone.utc),
                "metadata": act.get("metadata") or {},
            })

        search_cursor = raw_db["search_jobs"].find(user_filter).sort("created_at", -1).limit(30)
        async for s in search_cursor:
            loc = ", ".join(filter(None, [s.get("city"), s.get("state"), s.get("country")]))
            timeline_events.append({
                "_id": f"search_{s.get('_id')}",
                "title": f"Lead Search: {s.get('keyword', 'Query')}",
                "module": "search",
                "activity_type": "SEARCH_JOB",
                "description": f"Search executed for '{s.get('keyword', 'Leads')}' in {loc or 'Target Region'} ({s.get('completed_leads', 0)} leads gathered)",
                "status": s.get("status", "COMPLETED"),
                "created_at": s.get("created_at") or datetime.now(timezone.utc),
                "metadata": {
                    "provider": s.get("provider", "google_maps"),
                    "completed_leads": s.get("completed_leads", 0),
                    "total_found": s.get("total_found", 0),
                },
            })

        ai_cursor = raw_db["ai_analysis_jobs"].find(user_filter).sort("created_at", -1).limit(30)
        async for aj in ai_cursor:
            score = aj.get("overall_ai_score") or aj.get("ui_score") or aj.get("seo_score")
            score_str = f"Score: {score}/100" if score is not None else "Analyzed"
            timeline_events.append({
                "_id": f"ai_{aj.get('_id')}",
                "title": f"AI Audit: {aj.get('website_url', 'Lead Website')}",
                "module": "ai_analysis",
                "activity_type": "AI_ANALYSIS",
                "description": f"Deep website & SEO intelligence audit ({score_str}, status: {aj.get('status', 'COMPLETED')})",
                "status": aj.get("status", "COMPLETED"),
                "created_at": aj.get("created_at") or datetime.now(timezone.utc),
                "metadata": {
                    "website_url": aj.get("website_url"),
                    "score": score,
                    "pages": aj.get("total_pages", 0),
                },
            })

        email_cursor = raw_db["email_ai_campaigns"].find(user_filter).sort("created_at", -1).limit(20)
        async for ec in email_cursor:
            timeline_events.append({
                "_id": f"email_{ec.get('_id')}",
                "title": f"Email Campaign: {ec.get('campaign_name', 'Broadcast')}",
                "module": "email",
                "activity_type": "EMAIL_CAMPAIGN",
                "description": f"Subject: '{ec.get('subject', 'Outreach')}' - {ec.get('sent_count', 0)} messages dispatched",
                "status": ec.get("status", "COMPLETED"),
                "created_at": ec.get("created_at") or datetime.now(timezone.utc),
                "metadata": ec,
            })

        wa_cursor = raw_db["wa_ai_campaigns"].find(user_filter).sort("created_at", -1).limit(20)
        async for wc in wa_cursor:
            timeline_events.append({
                "_id": f"wa_{wc.get('_id')}",
                "title": f"WhatsApp Campaign: {wc.get('campaign_name', 'Broadcast')}",
                "module": "whatsapp",
                "activity_type": "WHATSAPP_CAMPAIGN",
                "description": f"Template: '{wc.get('template_name', 'Message')}' - {wc.get('sent_count', 0)} messages delivered",
                "status": wc.get("status", "COMPLETED"),
                "created_at": wc.get("created_at") or datetime.now(timezone.utc),
                "metadata": wc,
            })

        timeline_events.sort(
            key=lambda x: str(parse_safe_utc_datetime(x.get("created_at")) or ""),
            reverse=True,
        )
        total_events = len(timeline_events)
        paginated_events = timeline_events[skip : skip + limit]
        return sanitize_mongo_doc({
            "items": paginated_events,
            "total": total_events,
            "skip": skip,
            "limit": limit,
        })

    elif module == "searches":
        query = dict(user_filter)
        if search:
            s_esc = re.escape(search)
            query = {
                "$and": [
                    user_filter,
                    {
                        "$or": [
                            {"keyword": {"$regex": s_esc, "$options": "i"}},
                            {"city": {"$regex": s_esc, "$options": "i"}},
                            {"state": {"$regex": s_esc, "$options": "i"}},
                            {"country": {"$regex": s_esc, "$options": "i"}},
                        ]
                    },
                ]
            }

        cursor = raw_db["search_jobs"].find(query).sort("created_at", -1).skip(skip).limit(limit)
        items = []
        async for doc in cursor:
            loc_parts = filter(None, [doc.get("city"), doc.get("state"), doc.get("country")])
            doc["location"] = ", ".join(loc_parts) or "All Locations"
            doc["details"] = f"{doc.get('keyword', 'Search')} in {doc['location']} ({doc.get('completed_leads', 0)} leads gathered)"
            items.append(doc)

        total = await raw_db["search_jobs"].count_documents(query)
        return sanitize_mongo_doc({"items": items, "total": total, "skip": skip, "limit": limit})

    elif module == "leads":
        query = dict(user_filter)
        if search:
            s_esc = re.escape(search)
            query = {
                "$and": [
                    user_filter,
                    {
                        "$or": [
                            {"name": {"$regex": s_esc, "$options": "i"}},
                            {"company_name": {"$regex": s_esc, "$options": "i"}},
                            {"phone": {"$regex": s_esc, "$options": "i"}},
                            {"email": {"$regex": s_esc, "$options": "i"}},
                            {"city": {"$regex": s_esc, "$options": "i"}},
                        ]
                    },
                ]
            }

        cursor = raw_db["leads"].find(query).sort("created_at", -1).skip(skip).limit(limit)
        items = []
        async for doc in cursor:
            doc["status"] = doc.get("processing_status") or doc.get("status") or "VERIFIED"
            loc = ", ".join(filter(None, [doc.get("city"), doc.get("state"), doc.get("country")]))
            doc["location"] = loc or doc.get("address") or "N/A"
            doc["details"] = f"{doc.get('name') or doc.get('company_name', 'Lead')} • {doc.get('phone') or doc.get('email') or 'No direct phone'}"
            items.append(doc)

        total = await raw_db["leads"].count_documents(query)
        return sanitize_mongo_doc({"items": items, "total": total, "skip": skip, "limit": limit})

    elif module == "ai":
        query = dict(user_filter)
        if search:
            s_esc = re.escape(search)
            query = {
                "$and": [
                    user_filter,
                    {
                        "$or": [
                            {"website_url": {"$regex": s_esc, "$options": "i"}},
                            {"domain": {"$regex": s_esc, "$options": "i"}},
                        ]
                    },
                ]
            }

        cursor = raw_db["ai_analysis_jobs"].find(query).sort("created_at", -1).skip(skip).limit(limit)
        items = []
        async for doc in cursor:
            lead_name = None
            if doc.get("lead_id"):
                try:
                    lead_query = {"_id": ObjectId(doc["lead_id"])} if ObjectId.is_valid(doc["lead_id"]) else {"_id": doc["lead_id"]}
                    lead_doc = await raw_db["leads"].find_one(lead_query, {"name": 1, "company_name": 1})
                    if lead_doc:
                        lead_name = lead_doc.get("name") or lead_doc.get("company_name")
                except Exception:
                    pass

            doc["lead_name"] = lead_name or doc.get("website_url") or "Analyzed Website"
            score = doc.get("overall_ai_score") or doc.get("ui_score") or doc.get("seo_score")
            doc["score"] = score
            doc["details"] = f"{doc['lead_name']} (Score: {score}/100)" if score is not None else doc["lead_name"]
            doc["status"] = doc.get("status", "COMPLETED")
            items.append(doc)

        total = await raw_db["ai_analysis_jobs"].count_documents(query)
        return sanitize_mongo_doc({"items": items, "total": total, "skip": skip, "limit": limit})

    elif module in ["emails", "email"]:
        cursor1 = raw_db["email_ai_campaigns"].find(user_filter).sort("created_at", -1).skip(skip).limit(limit)
        items = []
        async for doc in cursor1:
            doc["campaign_name"] = doc.get("campaign_name") or doc.get("title") or "Email AI Campaign"
            doc["details"] = f"{doc['campaign_name']} - Subject: '{doc.get('subject', 'N/A')}' ({doc.get('sent_count', 0)} sent)"
            doc["status"] = doc.get("status", "COMPLETED")
            items.append(doc)

        if len(items) < limit:
            cursor2 = raw_db["email_campaigns"].find(user_filter).sort("created_at", -1).skip(skip).limit(limit - len(items))
            async for doc in cursor2:
                doc["campaign_name"] = doc.get("campaign_name") or doc.get("title") or "Email Campaign"
                doc["details"] = f"{doc['campaign_name']} - Subject: '{doc.get('subject', 'N/A')}'"
                doc["status"] = doc.get("status", "COMPLETED")
                items.append(doc)

        total = (await raw_db["email_ai_campaigns"].count_documents(user_filter)) + (
            await raw_db["email_campaigns"].count_documents(user_filter)
        )
        return sanitize_mongo_doc({"items": items, "total": total, "skip": skip, "limit": limit})

    elif module in ["whatsapp", "wa"]:
        cursor1 = raw_db["wa_ai_campaigns"].find(user_filter).sort("created_at", -1).skip(skip).limit(limit)
        items = []
        async for doc in cursor1:
            doc["campaign_name"] = doc.get("campaign_name") or "WhatsApp AI Campaign"
            doc["details"] = f"{doc['campaign_name']} - Template: '{doc.get('template_name', 'General')}' ({doc.get('sent_count', 0)} sent)"
            doc["status"] = doc.get("status", "COMPLETED")
            items.append(doc)

        if len(items) < limit:
            cursor2 = raw_db["wa_campaigns"].find(user_filter).sort("created_at", -1).skip(skip).limit(limit - len(items))
            async for doc in cursor2:
                doc["campaign_name"] = doc.get("campaign_name") or "WhatsApp Campaign"
                doc["details"] = f"{doc['campaign_name']} ({doc.get('sent_count', 0)} sent)"
                doc["status"] = doc.get("status", "COMPLETED")
                items.append(doc)

        total = (await raw_db["wa_ai_campaigns"].count_documents(user_filter)) + (
            await raw_db["wa_campaigns"].count_documents(user_filter)
        )
        return sanitize_mongo_doc({"items": items, "total": total, "skip": skip, "limit": limit})

    raise HTTPException(status_code=400, detail=f"Invalid activity module: {module}")
