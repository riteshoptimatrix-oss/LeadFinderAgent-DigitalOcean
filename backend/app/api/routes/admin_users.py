import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from bson.objectid import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from jose import jwt
from motor.motor_asyncio import AsyncIOMotorDatabase
from pydantic import BaseModel

from app.api.dependencies import get_current_user, oauth2_scheme, require_workspace_admin
from app.core import security
from app.core.config import settings
from app.core.datetime_utils import (
    SUPPORTED_WORKSPACE_TIMEZONES,
    normalize_workspace_timezone,
    sanitize_mongo_doc,
)
from app.core.rbac import (
    CANONICAL_STATUS_ENABLED,
    CANONICAL_STATUS_INVITED,
    CANONICAL_STATUS_SUSPENDED,
    TENANT_ASSIGNABLE_ROLES,
    assert_can_manage_target_user,
    build_account_status_query,
    build_tenant_membership_query,
    build_user_id_query,
    ensure_not_last_owner,
    get_explicit_tenant_id,
    get_role_str,
    get_workspace_timezone_for_tenant,
    is_platform_admin,
    normalize_account_status,
    resolve_user_tenant_id,
    serialize_admin_user_record,
)
from app.db.database import db_instance, get_db
from app.models.session import SessionCreate
from app.models.user import (
    AdminCreateUserRequest,
    AdminRoleUpdateRequest,
    AdminStatusUpdateRequest,
    AdminTrialActionRequest,
    AdminTrialSettingsUpdateRequest,
    AdminAddCreditsRequest,
    AdminSetCreditsRequest,
    AdminAccessModeRequest,
    AdminUpdateUserRequest,
    UserInDB,
    UserRole,
    WorkspaceSettingsUpdateRequest,
)
from app.services.audit import log_audit_action
from app.services.email_provider_registry import build_user_provider_snapshot_async
from app.services.trial_service import (
    TRIAL_STATUS_ACTIVE,
    TRIAL_STATUS_EXPIRED,
    TRIAL_STATUS_LOCKED,
    TRIAL_STATUS_UNLOCKED,
    VALID_TRIAL_STATUSES,
    admin_change_trial_status,
    build_new_user_trial_fields,
    enforce_user_trial_status,
    get_trial_config,
    log_account_status_change,
    update_trial_config,
)

logger = logging.getLogger(__name__)

router = APIRouter()
require_admin = require_workspace_admin


def _resolve_raw_db(db: Optional[AsyncIOMotorDatabase] = None) -> Any:
    """Resolve raw Motor DB (prefer injected test/request db so test overrides work cleanly)."""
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


async def _get_latest_session_map(raw_db: Any, user_ids: List[str]) -> Dict[str, Any]:
    if not user_ids:
        return {}
    session_map: Dict[str, Any] = {}
    try:
        cursor = raw_db["sessions"].find(
            {"user_id": {"$in": user_ids}, "is_active": True},
            {"user_id": 1, "last_seen_at": 1, "created_at": 1},
        )
        async for sess in cursor:
            uid = str(sess.get("user_id") or "")
            ts = sess.get("last_seen_at") or sess.get("created_at")
            if uid and ts:
                prev = session_map.get(uid)
                if prev is None or str(ts) > str(prev):
                    session_map[uid] = ts
    except Exception:
        pass
    return session_map


@router.get("/workspace/settings")
async def get_workspace_settings(
    tenant_id: Optional[str] = None,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Retrieve active workspace timezone & scope configuration."""
    raw_db = _resolve_raw_db(db)
    is_plat = is_platform_admin(current_admin)
    caller_tid = resolve_user_tenant_id(current_admin)

    if tenant_id and not is_plat and tenant_id != caller_tid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: cannot read settings for another tenant.",
        )

    effective_tid = tenant_id if (is_plat and tenant_id) else caller_tid
    tz_value = await get_workspace_timezone_for_tenant(raw_db, effective_tid, current_admin)

    setting_query: Dict[str, Any] = (
        {"key": "workspace_general", "tenant_id": effective_tid}
        if effective_tid
        else {"key": "workspace_general", "tenant_id": "platform"}
    )
    doc = await raw_db["workspace_settings"].find_one(setting_query) or {}

    return sanitize_mongo_doc({
        "tenant_id": effective_tid,
        "scope": "platform" if is_plat and not tenant_id else "workspace",
        "is_platform_scope": is_plat and not tenant_id,
        "timezone": tz_value,
        "workspace_name": doc.get("workspace_name") or getattr(current_admin, "company_name", None) or "Workspace",
        "available_timezones": SUPPORTED_WORKSPACE_TIMEZONES,
        "updated_at": doc.get("updated_at"),
        "updated_by": doc.get("updated_by"),
    })


@router.put("/workspace/settings")
async def update_workspace_settings(
    request: Request,
    payload: WorkspaceSettingsUpdateRequest,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Update workspace timezone & general configuration scoped to the active tenant."""
    raw_db = _resolve_raw_db(db)
    is_plat = is_platform_admin(current_admin)
    caller_tid = resolve_user_tenant_id(current_admin)

    if payload.tenant_id and not is_plat and payload.tenant_id != caller_tid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: cannot modify settings for another tenant.",
        )

    effective_tid = payload.tenant_id if (is_plat and payload.tenant_id) else (caller_tid or "platform")
    normalized_tz = normalize_workspace_timezone(payload.timezone)
    now_utc = datetime.now(timezone.utc)

    update_doc: Dict[str, Any] = {
        "key": "workspace_general",
        "tenant_id": effective_tid,
        "timezone": normalized_tz,
        "updated_at": now_utc,
        "updated_by": current_admin.email,
    }
    if payload.workspace_name is not None:
        update_doc["workspace_name"] = payload.workspace_name.strip()

    await raw_db["workspace_settings"].update_one(
        {"key": "workspace_general", "tenant_id": effective_tid},
        {"$set": update_doc},
        upsert=True,
    )

    await log_audit_action(
        action="WORKSPACE_SETTINGS_UPDATED",
        user_id=str(current_admin.id),
        user_email=current_admin.email,
        tenant_id=None if effective_tid == "platform" else effective_tid,
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        resource="workspace_settings",
        resource_id=effective_tid,
        ip_address=request.client.host if request.client else "Unknown",
        details={"timezone": normalized_tz, "workspace_name": update_doc.get("workspace_name")},
        db=raw_db,
    )

    return sanitize_mongo_doc({
        "success": True,
        "tenant_id": None if effective_tid == "platform" else effective_tid,
        "timezone": normalized_tz,
        "workspace_name": update_doc.get("workspace_name"),
    })


@router.get("")
@router.get("/")
async def list_users(
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    search: Optional[str] = None,
    role: Optional[str] = None,
    status_param: Optional[str] = Query(None, alias="status"),
    trial_status: Optional[str] = None,
    presence: Optional[str] = None,
    tenant_id: Optional[str] = None,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """
    List users strictly scoped to the caller's tenant workspace
    (or platform-wide only for authorized Platform Super-Admins).
    """
    raw_db = _resolve_raw_db(db)
    is_plat = is_platform_admin(current_admin)
    caller_tid = resolve_user_tenant_id(current_admin)

    if tenant_id and not is_plat and tenant_id != caller_tid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: cannot list users from another tenant.",
        )

    clauses: List[Dict[str, Any]] = []

    # Strict Tenant Isolation
    if not is_plat:
        clauses.append(build_tenant_membership_query(caller_tid or "__unscoped__"))
        clauses.append({"is_platform_admin": {"$ne": True}})
        clauses.append({"role": {"$not": {"$regex": "^super_admin$", "$options": "i"}}})
    elif tenant_id and tenant_id.strip():
        clauses.append(build_tenant_membership_query(tenant_id.strip()))

    # Exclude internal admins-collection operator emails from customer user table
    excluded_emails = set()
    if settings.ADMIN_EMAIL:
        excluded_emails.add(settings.ADMIN_EMAIL.strip().lower())
    excluded_emails.add("info@optiinfo.com")
    try:
        admins_cursor = raw_db["admins"].find({}, {"email": 1})
        async for adm in admins_cursor:
            if adm.get("email"):
                excluded_emails.add(adm["email"].strip().lower())
    except Exception:
        pass

    if excluded_emails:
        clauses.append({
            "email": {
                "$nin": [re.compile(f"^{re.escape(e)}$", re.IGNORECASE) for e in excluded_emails]
            }
        })

    if search and search.strip():
        s = re.escape(search.strip())
        clauses.append({
            "$or": [
                {"full_name": {"$regex": s, "$options": "i"}},
                {"email": {"$regex": s, "$options": "i"}},
                {"company_name": {"$regex": s, "$options": "i"}},
                {"mobile_number": {"$regex": s, "$options": "i"}},
            ]
        })

    if role and role.strip() and role.upper() != "ALL":
        role_upper = role.strip().upper()
        if role_upper == "MEMBER":
            clauses.append({"role": {"$regex": r"^(member|user)$", "$options": "i"}})
        else:
            clauses.append({"role": {"$regex": f"^{re.escape(role_upper)}$", "$options": "i"}})

    status_filter_query = build_account_status_query(status_param)
    if status_filter_query:
        clauses.append(status_filter_query)

    mongo_query: Dict[str, Any] = {"$and": clauses} if len(clauses) > 1 else (clauses[0] if clauses else {})

    # Fetch matching records to evaluate presence status cleanly and paginate deterministically
    all_matched: List[Dict[str, Any]] = []
    cursor = raw_db["users"].find(mongo_query).sort("created_at", -1)
    async for user in cursor:
        all_matched.append(user)

    matched_ids = [str(u.get("_id")) for u in all_matched if u.get("_id") is not None]
    session_map = await _get_latest_session_map(raw_db, matched_ids)
    now_utc = datetime.now(timezone.utc)
    enforced_users: List[Dict[str, Any]] = []
    for u in all_matched:
        if str(u.get("trial_status") or "").lower() == TRIAL_STATUS_ACTIVE:
            u = await enforce_user_trial_status(raw_db, u, now_utc=now_utc)
        enforced_users.append(u)

    serialized_users = [
        serialize_admin_user_record(u, now=now_utc, latest_session_at=session_map.get(str(u.get("_id"))))
        for u in enforced_users
    ]

    trial_counts = {
        "trial_active": sum(1 for u in serialized_users if u.get("trial_status") == TRIAL_STATUS_ACTIVE),
        "trial_expired": sum(1 for u in serialized_users if u.get("trial_status") == TRIAL_STATUS_EXPIRED),
        "active": sum(1 for u in serialized_users if u.get("trial_status") == TRIAL_STATUS_UNLOCKED),
        "locked": sum(1 for u in serialized_users if u.get("trial_status") == TRIAL_STATUS_LOCKED),
    }

    if trial_status and trial_status.strip() and trial_status.upper() != "ALL":
        target_ts = trial_status.strip().lower()
        if target_ts in VALID_TRIAL_STATUSES:
            serialized_users = [u for u in serialized_users if u.get("trial_status") == target_ts]

    if presence and presence.strip() and presence.upper() != "ALL":
        target_pres = presence.strip().lower()
        if target_pres in ("recently active", "recent", "recently_active"):
            serialized_users = [u for u in serialized_users if u["presence_status"].lower() == "recently active"]
        elif target_pres in ("offline", "offline / inactive", "inactive"):
            serialized_users = [u for u in serialized_users if u["presence_status"].lower() == "offline"]
        elif target_pres == "online":
            serialized_users = [u for u in serialized_users if u["presence_status"].lower() == "online"]

    total = len(serialized_users)
    paginated_users = serialized_users[skip : skip + limit]

    from app.services.ai_x_api_service import get_batch_user_ai_x_api_summaries
    paginated_ids = [str(u.get("_id") or u.get("id") or "") for u in paginated_users if (u.get("_id") or u.get("id"))]
    ai_x_summaries = await get_batch_user_ai_x_api_summaries(raw_db, paginated_ids)
    for u_item in paginated_users:
        uid_val = str(u_item.get("_id") or u_item.get("id") or "")
        u_item["ai_x_api"] = ai_x_summaries.get(uid_val, {"has_key": False, "status": "not_configured", "total_leads_exported": 0, "total_requests": 0})

    scope_tid = tenant_id.strip() if (is_plat and tenant_id and tenant_id.strip()) else (None if is_plat else caller_tid)
    workspace_timezone = await get_workspace_timezone_for_tenant(raw_db, scope_tid, current_admin)

    return sanitize_mongo_doc({
        "items": paginated_users,
        "users": paginated_users,
        "total": total,
        "skip": skip,
        "limit": limit,
        "scope": "platform" if is_plat and not (tenant_id and tenant_id.strip()) else "workspace",
        "is_platform_scope": is_plat and not (tenant_id and tenant_id.strip()),
        "tenant_id": scope_tid,
        "workspace_timezone": workspace_timezone,
        "trial_counts": trial_counts,
    })


@router.get("/trial-settings")
async def get_admin_trial_settings(
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Retrieve global free-trial and company WhatsApp contact settings."""
    raw_db = _resolve_raw_db(db)
    cfg = await get_trial_config(raw_db)
    return sanitize_mongo_doc(cfg)


@router.put("/trial-settings")
async def update_admin_trial_settings(
    request: Request,
    payload: AdminTrialSettingsUpdateRequest,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Update free-trial duration, activation toggle, and company WhatsApp number."""
    raw_db = _resolve_raw_db(db)
    updated = await update_trial_config(
        raw_db,
        trial_enabled=payload.trial_enabled,
        trial_duration_days=payload.trial_duration_days,
        company_whatsapp_number=payload.company_whatsapp_number,
        admin_email=current_admin.email,
    )
    await log_audit_action(
        action="ADMIN_UPDATE_TRIAL_SETTINGS",
        user_id=str(current_admin.id),
        user_email=current_admin.email,
        tenant_id=resolve_user_tenant_id(current_admin),
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        resource="system_settings",
        resource_id="trial_config",
        ip_address=request.client.host if request.client else "Unknown",
        details=updated,
        db=raw_db,
    )
    return sanitize_mongo_doc(updated)


@router.get("/{user_id}")
async def get_user_details(
    user_id: str,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """View individual user details & usage stats (enforces strict tenant isolation / anti-IDOR)."""
    raw_db = _resolve_raw_db(db)
    user_query = build_user_id_query(user_id)
    user = await raw_db["users"].find_one(user_query)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    await assert_can_manage_target_user(current_admin, user)

    uid_str = str(user["_id"])
    email_clean = (user.get("email") or "").strip().lower()
    existing_ep = user.get("email_provider") or {}
    if not existing_ep or existing_ep.get("email") != email_clean or not existing_ep.get("detection_method"):
        snapshot = await build_user_provider_snapshot_async(email_clean)
        user["email_provider"] = snapshot
        await raw_db["users"].update_one({"_id": user["_id"]}, {"$set": {"email_provider": snapshot}})

    settings_doc = await raw_db["settings"].find_one({"user_id": uid_str})
    has_smtp_pass = bool(settings_doc and settings_doc.get("smtp_pass"))
    email_config_status = {
        "configured": bool(settings_doc and settings_doc.get("smtp_host") and has_smtp_pass),
        "smtp_status": (settings_doc.get("smtp_status") if settings_doc else None)
        or ("CONNECTED" if has_smtp_pass else "NOT_CONFIGURED"),
        "smtp_host": settings_doc.get("smtp_host") if settings_doc else None,
        "smtp_user": settings_doc.get("smtp_user") if settings_doc else None,
        "imap_status": settings_doc.get("imap_status") if settings_doc else "NOT_CONFIGURED",
        "auth_method": settings_doc.get("auth_method") if settings_doc else None,
        "last_tested_at": settings_doc.get("last_tested_at") if settings_doc else None,
    }

    session_map = await _get_latest_session_map(raw_db, [uid_str])
    serialized_user = serialize_admin_user_record(user, latest_session_at=session_map.get(uid_str))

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

    target_tid = get_explicit_tenant_id(serialized_user)
    workspace_timezone = await get_workspace_timezone_for_tenant(raw_db, target_tid, current_admin)

    from app.services.ai_x_api_service import get_batch_user_ai_x_api_summaries
    ai_x_map = await get_batch_user_ai_x_api_summaries(raw_db, [uid_str])
    serialized_user["ai_x_api"] = ai_x_map.get(uid_str, {"has_key": False, "status": "not_configured", "total_leads_exported": 0, "total_requests": 0})

    return sanitize_mongo_doc({
        "user": serialized_user,
        "stats": stats,
        "email_config_status": email_config_status,
        "workspace_timezone": workspace_timezone,
    })


@router.post("", status_code=status.HTTP_201_CREATED)
@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_user(
    request: Request,
    payload: AdminCreateUserRequest,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Create/invite a user strictly scoped to the creator's tenant (unless Platform Super-Admin)."""
    raw_db = _resolve_raw_db(db)
    is_plat = is_platform_admin(current_admin)
    caller_tid = resolve_user_tenant_id(current_admin)
    caller_role = get_role_str(current_admin)
    requested_role = get_role_str(payload.role)

    if requested_role == "SUPER_ADMIN" and not is_plat:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Platform Super-Admins can grant SUPER_ADMIN privileges.",
        )

    if requested_role == "OWNER" and not is_plat and caller_role != "OWNER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only a workspace Owner or Platform Super-Admin can assign the Owner role.",
        )

    requested_tid = (payload.tenant_id or payload.workspace_id or "").strip() or None
    if requested_tid and not is_plat and requested_tid != caller_tid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: cannot create users in another tenant workspace.",
        )

    email_clean = payload.email.lower().strip()
    existing_user = await raw_db["users"].find_one({"email": email_clean})
    existing_admin = await raw_db["admins"].find_one({"email": email_clean})
    if existing_user or existing_admin:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A user with this email address already exists.",
        )

    new_user_oid = ObjectId()
    new_user_id = str(new_user_oid)
    if is_plat:
        # Assigning a new tenant OWNER without specifying tenant_id creates an isolated tenant
        target_tid = None if requested_role == "SUPER_ADMIN" else (requested_tid or new_user_id)
    else:
        target_tid = caller_tid or new_user_id

    account_status = normalize_account_status(payload.account_status, payload.is_active)
    is_active = account_status == CANONICAL_STATUS_ENABLED
    is_target_plat = requested_role == "SUPER_ADMIN"

    hashed_password = security.get_password_hash(payload.password)
    now_utc = datetime.now(timezone.utc)
    normalized_tz = normalize_workspace_timezone(payload.timezone) if payload.timezone else (
        await get_workspace_timezone_for_tenant(raw_db, target_tid, current_admin)
    )

    is_trial_exempt_role = requested_role in ("ADMIN", "SUPER_ADMIN")
    from app.services.credit_service import (
        DEFAULT_INITIAL_CREDITS,
        FEATURE_TRIAL_ALLOCATION,
        TX_TYPE_ADDED,
        build_new_user_credit_fields,
        record_credit_transaction,
    )
    credit_fields = build_new_user_credit_fields(is_exempt=is_trial_exempt_role)
    trial_fields = (
        {
            "trial_status": TRIAL_STATUS_UNLOCKED,
            "trial_start_at": None,
            "trial_end_at": None,
            "is_trial_used": False,
        }
        if is_trial_exempt_role
        else await build_new_user_trial_fields(raw_db, now_utc)
    )
    is_new_trial_active = trial_fields.get("trial_status") == TRIAL_STATUS_ACTIVE

    user_doc = {
        "_id": new_user_oid,
        "email": email_clean,
        "hashed_password": hashed_password,
        "full_name": payload.full_name.strip(),
        "mobile_number": payload.mobile_number.strip() if payload.mobile_number else None,
        "company_name": payload.company_name.strip() if payload.company_name else None,
        "country": payload.country.strip() if payload.country else None,
        "state": payload.state.strip() if payload.state else None,
        "role": requested_role,
        "account_status": account_status,
        "is_active": is_active,
        "is_platform_admin": is_target_plat,
        "is_superuser": is_target_plat,
        "tenant_id": target_tid,
        "workspace_id": target_tid,
        "timezone": normalized_tz,
        "easyadserver_access": bool(payload.easyadserver_access) if payload.easyadserver_access is not None else is_new_trial_active,
        "easyadserver_token": payload.easyadserver_token.strip() if payload.easyadserver_token else None,
        "email_automation_access": bool(payload.email_automation_access) if payload.email_automation_access is not None else is_new_trial_active,
        "whatsapp_automation_access": bool(payload.whatsapp_automation_access) if payload.whatsapp_automation_access is not None else is_new_trial_active,
        "cron_leadfinder_access": bool(payload.cron_leadfinder_access) if payload.cron_leadfinder_access is not None else is_new_trial_active,
        "email_provider": await build_user_provider_snapshot_async(email_clean),
        **trial_fields,
        **credit_fields,
        "created_at": now_utc,
        "updated_at": now_utc,
        "last_login": None,
        "last_active_at": None,
        "invited_at": now_utc if account_status == CANONICAL_STATUS_INVITED else None,
        "invited_by": str(current_admin.id) if account_status == CANONICAL_STATUS_INVITED else None,
        "created_by_admin": str(current_admin.id),
    }

    await raw_db["users"].insert_one(user_doc)

    if not is_trial_exempt_role:
        await record_credit_transaction(
            raw_db,
            user_id=new_user_id,
            user_email=email_clean,
            feature_name=FEATURE_TRIAL_ALLOCATION,
            transaction_type=TX_TYPE_ADDED,
            credits_used=DEFAULT_INITIAL_CREDITS,
            previous_balance=0,
            new_balance=DEFAULT_INITIAL_CREDITS,
            metadata={"admin_id": str(current_admin.id), "admin_email": current_admin.email, "reason": "Initial 500 trial credits"},
            timestamp=now_utc,
        )

    if is_new_trial_active:
        await log_account_status_change(
            raw_db,
            user_id=new_user_id,
            user_email=email_clean,
            previous_status=None,
            new_status=TRIAL_STATUS_ACTIVE,
            action="TRIAL_ACTIVATED",
            admin_id=str(current_admin.id),
            admin_email=current_admin.email,
            reason="Automatic 7-day free trial activated on account creation",
            timestamp=now_utc,
        )

    ip_address = request.client.host if request.client else "Unknown"
    action_name = "USER_INVITED" if account_status == CANONICAL_STATUS_INVITED else "ADMIN_USER_CREATE"
    await log_audit_action(
        action=action_name,
        user_id=new_user_id,
        user_email=email_clean,
        tenant_id=target_tid,
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        target_user_id=new_user_id,
        target_email=email_clean,
        resource="users",
        resource_id=new_user_id,
        ip_address=ip_address,
        details={
            "admin_id": str(current_admin.id),
            "admin_email": current_admin.email,
            "created_user_id": new_user_id,
            "created_user_email": email_clean,
            "tenant_id": target_tid,
            "role": requested_role,
            "account_status": account_status,
        },
        db=raw_db,
    )

    created_user = await raw_db["users"].find_one({"_id": new_user_oid}) or user_doc
    return sanitize_mongo_doc({
        "success": True,
        "message": "User created successfully",
        "user": serialize_admin_user_record(created_user),
    })


@router.put("/{user_id}")
async def update_user(
    user_id: str,
    request: Request,
    payload: AdminUpdateUserRequest,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Update user profile, role, status, and module access with strict tenant isolation & Owner safeguards."""
    raw_db = _resolve_raw_db(db)
    is_plat = is_platform_admin(current_admin)
    caller_role = get_role_str(current_admin)

    existing_user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not existing_user:
        raise HTTPException(status_code=404, detail="User not found")

    await assert_can_manage_target_user(current_admin, existing_user)

    target_oid_query = {"_id": existing_user["_id"]}
    old_role = get_role_str(existing_user)
    old_status = normalize_account_status(existing_user.get("account_status"), existing_user.get("is_active"))
    target_tid = resolve_user_tenant_id(existing_user)

    update_fields: Dict[str, Any] = {}

    if payload.email is not None:
        new_email = payload.email.lower().strip()
        if new_email != existing_user.get("email"):
            conflict_user = await raw_db["users"].find_one({"email": new_email, "_id": {"$ne": existing_user["_id"]}})
            conflict_admin = await raw_db["admins"].find_one({"email": new_email})
            if conflict_user or conflict_admin:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Another account already uses this email address.",
                )
            update_fields["email"] = new_email
            update_fields["email_provider"] = await build_user_provider_snapshot_async(new_email)

    if payload.full_name is not None:
        update_fields["full_name"] = payload.full_name.strip()
    if payload.mobile_number is not None:
        update_fields["mobile_number"] = payload.mobile_number.strip() if payload.mobile_number else None
    if payload.company_name is not None:
        update_fields["company_name"] = payload.company_name.strip() if payload.company_name else None
    if payload.country is not None:
        update_fields["country"] = payload.country.strip() if payload.country else None
    if payload.state is not None:
        update_fields["state"] = payload.state.strip() if payload.state else None
    if payload.timezone is not None:
        update_fields["timezone"] = normalize_workspace_timezone(payload.timezone)

    new_role_str: Optional[str] = None
    if payload.role is not None:
        new_role_str = get_role_str(payload.role)
        if new_role_str == "SUPER_ADMIN" and not is_plat:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only Platform Super-Admins can assign SUPER_ADMIN.",
            )
        if new_role_str == "OWNER" and not is_plat and caller_role != "OWNER":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only a workspace Owner or Platform Super-Admin can grant the Owner role.",
            )
        update_fields["role"] = new_role_str
        update_fields["is_platform_admin"] = new_role_str == "SUPER_ADMIN"
        update_fields["is_superuser"] = new_role_str == "SUPER_ADMIN"

    if payload.tenant_id is not None or payload.workspace_id is not None:
        req_tid = (payload.tenant_id or payload.workspace_id or "").strip()
        if not is_plat and req_tid != target_tid:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: cannot move users across tenants.",
            )
        if is_plat and req_tid:
            update_fields["tenant_id"] = req_tid
            update_fields["workspace_id"] = req_tid
            target_tid = req_tid

    new_status_str: Optional[str] = None
    if payload.account_status is not None or payload.is_active is not None:
        new_status_str = normalize_account_status(
            payload.account_status if payload.account_status is not None else existing_user.get("account_status"),
            payload.is_active if payload.is_active is not None else None,
        )
        update_fields["account_status"] = new_status_str
        update_fields["is_active"] = new_status_str == CANONICAL_STATUS_ENABLED

    # Enforce Last-Owner invariant before writing changes
    await ensure_not_last_owner(
        raw_db,
        existing_user,
        new_role=new_role_str,
        new_status=new_status_str,
    )

    if payload.easyadserver_access is not None:
        update_fields["easyadserver_access"] = bool(payload.easyadserver_access)
    if payload.easyadserver_token is not None:
        update_fields["easyadserver_token"] = payload.easyadserver_token.strip() if payload.easyadserver_token else None
    if payload.email_automation_access is not None:
        update_fields["email_automation_access"] = bool(payload.email_automation_access)
    if payload.whatsapp_automation_access is not None:
        update_fields["whatsapp_automation_access"] = bool(payload.whatsapp_automation_access)
    if payload.cron_leadfinder_access is not None:
        update_fields["cron_leadfinder_access"] = bool(payload.cron_leadfinder_access)

    effective_user_email = (update_fields.get("email") or existing_user.get("email", "")).strip().lower()

    if payload.password and payload.password.strip():
        update_fields["hashed_password"] = security.get_password_hash(payload.password.strip())

    now_utc = datetime.now(timezone.utc)
    update_fields["updated_at"] = now_utc

    await raw_db["users"].update_one(target_oid_query, {"$set": update_fields})

    # Revoke active sessions immediately when account becomes Suspended
    if new_status_str == CANONICAL_STATUS_SUSPENDED:
        await raw_db["sessions"].update_many(
            {"user_id": str(existing_user["_id"]), "is_active": True},
            {"$set": {"is_active": False}},
        )

    if payload.easyadserver_access is False:
        await _cleanup_eas_for_user(raw_db, user_id=str(existing_user["_id"]), user_email=effective_user_email)

    ip_address = request.client.host if request.client else "Unknown"
    uid_str = str(existing_user["_id"])

    if new_role_str and new_role_str != old_role:
        await log_audit_action(
            action="ROLE_CHANGED",
            user_id=uid_str,
            user_email=effective_user_email,
            tenant_id=target_tid,
            actor_id=str(current_admin.id),
            actor_email=current_admin.email,
            target_user_id=uid_str,
            target_email=effective_user_email,
            resource="users",
            resource_id=uid_str,
            ip_address=ip_address,
            details={
                "admin_id": str(current_admin.id),
                "admin_email": current_admin.email,
                "old_role": old_role,
                "new_role": new_role_str,
                "tenant_id": target_tid,
            },
            db=raw_db,
        )

    if new_status_str and new_status_str != old_status:
        await log_audit_action(
            action="USER_SUSPENDED" if new_status_str == CANONICAL_STATUS_SUSPENDED else "USER_ENABLED",
            user_id=uid_str,
            user_email=effective_user_email,
            tenant_id=target_tid,
            actor_id=str(current_admin.id),
            actor_email=current_admin.email,
            target_user_id=uid_str,
            target_email=effective_user_email,
            resource="users",
            resource_id=uid_str,
            ip_address=ip_address,
            details={
                "admin_id": str(current_admin.id),
                "admin_email": current_admin.email,
                "old_status": old_status,
                "new_status": new_status_str,
                "tenant_id": target_tid,
            },
            db=raw_db,
        )

    await log_audit_action(
        action="ADMIN_USER_UPDATE",
        user_id=uid_str,
        user_email=effective_user_email,
        tenant_id=target_tid,
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        target_user_id=uid_str,
        target_email=effective_user_email,
        resource="users",
        resource_id=uid_str,
        ip_address=ip_address,
        details={
            "admin_id": str(current_admin.id),
            "admin_email": current_admin.email,
            "updated_fields": [k for k in update_fields.keys() if k != "hashed_password"],
            "password_reset_by_admin": "hashed_password" in update_fields,
            "tenant_id": target_tid,
        },
        db=raw_db,
    )

    updated_user = await raw_db["users"].find_one(target_oid_query) or existing_user
    session_map = await _get_latest_session_map(raw_db, [uid_str])

    return sanitize_mongo_doc({
        "success": True,
        "message": "User updated successfully",
        "user": serialize_admin_user_record(updated_user, latest_session_at=session_map.get(uid_str)),
    })


@router.patch("/{user_id}/role")
async def update_user_role(
    user_id: str,
    request: Request,
    payload: AdminRoleUpdateRequest,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Assign/update user role within a tenant while preserving at least one active Owner."""
    raw_db = _resolve_raw_db(db)
    is_plat = is_platform_admin(current_admin)
    caller_role = get_role_str(current_admin)

    existing_user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not existing_user:
        raise HTTPException(status_code=404, detail="User not found")

    await assert_can_manage_target_user(current_admin, existing_user)

    new_role = get_role_str(payload.role)
    if new_role == "SUPER_ADMIN" and not is_plat:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Platform Super-Admins can assign SUPER_ADMIN.",
        )
    if new_role == "OWNER" and not is_plat and caller_role != "OWNER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only a workspace Owner or Platform Super-Admin can grant the Owner role.",
        )

    await ensure_not_last_owner(raw_db, existing_user, new_role=new_role)

    old_role = get_role_str(existing_user)
    now_utc = datetime.now(timezone.utc)
    await raw_db["users"].update_one(
        {"_id": existing_user["_id"]},
        {
            "$set": {
                "role": new_role,
                "is_platform_admin": new_role == "SUPER_ADMIN",
                "is_superuser": new_role == "SUPER_ADMIN",
                "updated_at": now_utc,
            }
        },
    )

    uid_str = str(existing_user["_id"])
    target_tid = resolve_user_tenant_id(existing_user)
    target_email = existing_user.get("email", "")
    await log_audit_action(
        action="ROLE_CHANGED",
        user_id=uid_str,
        user_email=target_email,
        tenant_id=target_tid,
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        target_user_id=uid_str,
        target_email=target_email,
        resource="users",
        resource_id=uid_str,
        ip_address=request.client.host if request.client else "Unknown",
        details={
            "admin_id": str(current_admin.id),
            "admin_email": current_admin.email,
            "old_role": old_role,
            "new_role": new_role,
            "tenant_id": target_tid,
        },
        db=raw_db,
    )

    updated = await raw_db["users"].find_one({"_id": existing_user["_id"]}) or existing_user
    session_map = await _get_latest_session_map(raw_db, [uid_str])
    return sanitize_mongo_doc({
        "success": True,
        "message": f"Role updated to {new_role}",
        "user": serialize_admin_user_record(updated, latest_session_at=session_map.get(uid_str)),
    })


@router.patch("/{user_id}/status")
async def update_user_status(
    user_id: str,
    request: Request,
    payload: AdminStatusUpdateRequest,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Transition administrative account status (Enabled | Suspended | Invited)."""
    raw_db = _resolve_raw_db(db)
    existing_user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not existing_user:
        raise HTTPException(status_code=404, detail="User not found")

    await assert_can_manage_target_user(current_admin, existing_user)

    uid_str = str(existing_user["_id"])
    if uid_str == str(current_admin.id) and normalize_account_status(payload.account_status) != CANONICAL_STATUS_ENABLED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot suspend your own active administrator account.",
        )

    new_status = normalize_account_status(payload.account_status)
    old_status = normalize_account_status(existing_user.get("account_status"), existing_user.get("is_active"))

    await ensure_not_last_owner(raw_db, existing_user, new_status=new_status)

    now_utc = datetime.now(timezone.utc)
    is_active = new_status == CANONICAL_STATUS_ENABLED
    await raw_db["users"].update_one(
        {"_id": existing_user["_id"]},
        {"$set": {"account_status": new_status, "is_active": is_active, "updated_at": now_utc}},
    )

    if new_status == CANONICAL_STATUS_SUSPENDED:
        await raw_db["sessions"].update_many(
            {"user_id": uid_str, "is_active": True},
            {"$set": {"is_active": False}},
        )

    target_tid = resolve_user_tenant_id(existing_user)
    target_email = existing_user.get("email", "")
    await log_audit_action(
        action="USER_SUSPENDED" if new_status == CANONICAL_STATUS_SUSPENDED else "USER_ENABLED",
        user_id=uid_str,
        user_email=target_email,
        tenant_id=target_tid,
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        target_user_id=uid_str,
        target_email=target_email,
        resource="users",
        resource_id=uid_str,
        ip_address=request.client.host if request.client else "Unknown",
        details={
            "admin_id": str(current_admin.id),
            "admin_email": current_admin.email,
            "old_status": old_status,
            "new_status": new_status,
            "tenant_id": target_tid,
        },
        db=raw_db,
    )

    updated = await raw_db["users"].find_one({"_id": existing_user["_id"]}) or existing_user
    session_map = await _get_latest_session_map(raw_db, [uid_str])
    return sanitize_mongo_doc({
        "success": True,
        "message": f"Account status updated to {new_status}",
        "user": serialize_admin_user_record(updated, latest_session_at=session_map.get(uid_str)),
    })


async def _cleanup_eas_for_user(raw_db: Any, user_id: str, user_email: str) -> None:
    """Deactivate EasyAdServer schedules and APScheduler jobs for a user."""
    try:
        await raw_db["eas_schedules"].delete_many({"user_id": user_id})
        from app.api.routes.easyadserver import remove_eas_jobs
        from app.main import scheduler

        remove_eas_jobs(scheduler, user_id=user_id)
    except Exception as cleanup_err:
        logger.warning(f"[ADMIN_EAS_TOGGLE] Failed to clean up EAS schedules for {user_id}: {cleanup_err}")


class AdminToggleEasyAdServerRequest(BaseModel):
    easyadserver_access: Optional[bool] = None
    easyadserver_token: Optional[str] = None


@router.patch("/{user_id}/toggle-easyadserver")
async def toggle_easyadserver_access(
    user_id: str,
    request: Request,
    payload: Optional[AdminToggleEasyAdServerRequest] = None,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Toggle EasyAdServer integration for a user (tenant isolated)."""
    raw_db = _resolve_raw_db(db)
    existing_user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not existing_user:
        raise HTTPException(status_code=404, detail="User not found")

    await assert_can_manage_target_user(current_admin, existing_user)

    current_access = bool(existing_user.get("easyadserver_access", False))
    new_state = bool(payload.easyadserver_access) if (payload and payload.easyadserver_access is not None) else (not current_access)

    now_utc = datetime.now(timezone.utc)
    update_doc: Dict[str, Any] = {
        "easyadserver_access": new_state,
        "updated_at": now_utc,
    }
    if payload and payload.easyadserver_token is not None:
        update_doc["easyadserver_token"] = payload.easyadserver_token.strip() if payload.easyadserver_token else None

    await raw_db["users"].update_one({"_id": existing_user["_id"]}, {"$set": update_doc})

    uid_str = str(existing_user["_id"])
    if not new_state:
        target_email = (existing_user.get("email") or "").strip().lower()
        await _cleanup_eas_for_user(raw_db, user_id=uid_str, user_email=target_email)

    target_tid = resolve_user_tenant_id(existing_user)
    await log_audit_action(
        action="ADMIN_TOGGLE_EASYADSERVER",
        user_id=uid_str,
        user_email=existing_user.get("email"),
        tenant_id=target_tid,
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        target_user_id=uid_str,
        target_email=existing_user.get("email"),
        resource="users",
        resource_id=uid_str,
        ip_address=request.client.host if request.client else "Unknown",
        details={
            "admin_id": str(current_admin.id),
            "admin_email": current_admin.email,
            "easyadserver_access": new_state,
            "easyadserver_token_updated": bool(payload and payload.easyadserver_token is not None),
            "tenant_id": target_tid,
        },
        db=raw_db,
    )

    updated_user = await raw_db["users"].find_one({"_id": existing_user["_id"]}) or existing_user
    return {
        "success": True,
        "easyadserver_access": new_state,
        "easyadserver_token": updated_user.get("easyadserver_token"),
        "message": f"EasyAdServer access {'enabled' if new_state else 'disabled'} for {existing_user.get('email')}",
    }


@router.delete("/{user_id}")
async def delete_user(
    user_id: str,
    request: Request,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Delete existing user with strict tenant isolation & last-Owner protection."""
    raw_db = _resolve_raw_db(db)

    if str(current_admin.id) == user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot delete your own active administrator account.",
        )

    existing_user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not existing_user:
        raise HTTPException(status_code=404, detail="User not found")

    await assert_can_manage_target_user(current_admin, existing_user)
    await ensure_not_last_owner(raw_db, existing_user, is_delete=True)

    user_email = existing_user.get("email", "Unknown")
    protected_admin_emails = {e.lower().strip() for e in [settings.ADMIN_EMAIL, "info@optiinfo.com"] if e}
    if user_email.lower().strip() in protected_admin_emails:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot delete the primary system administrator account.",
        )

    uid_str = str(existing_user["_id"])
    target_tid = resolve_user_tenant_id(existing_user)
    user_filter = build_user_filter(uid_str)
    await raw_db["leads"].delete_many(user_filter)
    await raw_db["search_jobs"].delete_many(user_filter)
    await raw_db["sessions"].delete_many(user_filter)
    await raw_db["ai_analysis_jobs"].delete_many(user_filter)
    await raw_db["email_ai_campaigns"].delete_many(user_filter)
    await raw_db["wa_ai_campaigns"].delete_many(user_filter)
    await raw_db["ai_x_api_keys"].delete_many({"user_id": uid_str})
    await raw_db["ai_x_api_usage_logs"].delete_many({"user_id": uid_str})
    await raw_db["users"].delete_one({"_id": existing_user["_id"]})

    await log_audit_action(
        action="ADMIN_USER_DELETE",
        user_id=uid_str,
        user_email=user_email,
        tenant_id=target_tid,
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        target_user_id=uid_str,
        target_email=user_email,
        resource="users",
        resource_id=uid_str,
        ip_address=request.client.host if request.client else "Unknown",
        details={
            "admin_id": str(current_admin.id),
            "admin_email": current_admin.email,
            "deleted_user_email": user_email,
            "tenant_id": target_tid,
        },
        db=raw_db,
    )

    return {
        "success": True,
        "message": f"User {user_email} and all associated data deleted successfully.",
    }


@router.post("/{user_id}/impersonate")
async def impersonate_user(
    user_id: str,
    request: Request,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Impersonate a user within the caller's authorized tenant scope."""
    raw_db = _resolve_raw_db(db)
    target_user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not target_user:
        raise HTTPException(status_code=404, detail="Target user not found")

    await assert_can_manage_target_user(current_admin, target_user)

    if normalize_account_status(target_user.get("account_status"), target_user.get("is_active")) != CANONICAL_STATUS_ENABLED:
        raise HTTPException(status_code=400, detail="Cannot impersonate a suspended or pending user account.")

    target_user_id = str(target_user["_id"])
    target_email = target_user.get("email")
    target_role = get_role_str(target_user)
    target_tid = resolve_user_tenant_id(target_user)

    if target_role in ("ADMIN", "OWNER", "SUPER_ADMIN"):
        raise HTTPException(status_code=400, detail="Cannot impersonate an administrator or owner account.")

    access_token_expires = timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    refresh_token_expires = timedelta(minutes=settings.REFRESH_TOKEN_EXPIRE_MINUTES)

    claims = {
        "role": target_role,
        "auth_collection": "users",
        "tenant_id": target_tid,
        "is_platform_admin": False,
        "impersonated_by": str(current_admin.id),
        "is_impersonated": True,
        "admin_email": current_admin.email,
    }

    access_token = security.create_access_token(
        target_user_id,
        expires_delta=access_token_expires,
        additional_claims=claims,
    )
    refresh_token = security.create_refresh_token(
        target_user_id,
        expires_delta=refresh_token_expires,
        additional_claims=claims,
    )

    device_info = request.headers.get("user-agent", "Unknown")
    ip_address = request.client.host if request.client else "Unknown"
    now_utc = datetime.now(timezone.utc)

    session = SessionCreate(
        user_id=target_user_id,
        tenant_id=target_tid,
        refresh_token=refresh_token,
        device_info=f"[Impersonated by {current_admin.email}] {device_info}",
        ip_address=ip_address,
        created_at=now_utc,
        last_seen_at=now_utc,
        expires_at=now_utc + refresh_token_expires,
    )
    await raw_db["sessions"].insert_one(session.model_dump())

    await log_audit_action(
        action="ADMIN_IMPERSONATE_START",
        user_id=target_user_id,
        user_email=target_email,
        tenant_id=target_tid,
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        target_user_id=target_user_id,
        target_email=target_email,
        resource="users",
        resource_id=target_user_id,
        ip_address=ip_address,
        user_agent=device_info,
        details={
            "admin_id": str(current_admin.id),
            "admin_email": current_admin.email,
            "target_user_id": target_user_id,
            "target_user_email": target_email,
            "tenant_id": target_tid,
        },
        db=raw_db,
    )

    sanitized_user = serialize_admin_user_record(target_user)
    return sanitize_mongo_doc({
        "success": True,
        "is_impersonating": True,
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
        "user": sanitized_user,
        "impersonated_by": {
            "id": str(current_admin.id),
            "email": current_admin.email,
            "role": str(current_admin.role),
        },
    })


async def get_current_user_or_impersonator(
    token: str = Depends(oauth2_scheme),
    current_user: UserInDB = Depends(get_current_user),
) -> Dict[str, Any]:
    try:
        payload = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[settings.ALGORITHM],
            audience=settings.JWT_AUDIENCE,
            issuer=settings.JWT_ISSUER,
        )
    except Exception:
        payload = {}

    is_impersonated = payload.get("is_impersonated", False)
    user_role = get_role_str(current_user)

    if user_role in ("ADMIN", "OWNER", "SUPER_ADMIN") or is_impersonated:
        return {
            "current_user": current_user,
            "is_impersonated": is_impersonated,
            "impersonated_by": payload.get("impersonated_by"),
            "admin_email": payload.get("admin_email"),
        }
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Operation not permitted")


@router.post("/impersonate/stop")
async def stop_impersonation(
    request: Request,
    auth_data: Dict[str, Any] = Depends(get_current_user_or_impersonator),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Log audit action when Admin exits impersonation session."""
    raw_db = _resolve_raw_db(db)
    current_user = auth_data["current_user"]
    admin_id = auth_data.get("impersonated_by") or str(current_user.id)
    admin_email = auth_data.get("admin_email") or current_user.email
    ip_address = request.client.host if request.client else "Unknown"
    device_info = request.headers.get("user-agent", "Unknown")

    await log_audit_action(
        action="ADMIN_IMPERSONATE_STOP",
        user_id=str(admin_id),
        user_email=admin_email,
        tenant_id=resolve_user_tenant_id(current_user),
        actor_id=str(admin_id),
        actor_email=admin_email,
        target_user_id=str(current_user.id),
        target_email=current_user.email,
        resource="users",
        resource_id=str(current_user.id),
        ip_address=ip_address,
        user_agent=device_info,
        details={
            "admin_id": str(admin_id),
            "admin_email": admin_email,
            "impersonated_user_id": str(current_user.id),
            "impersonated_user_email": current_user.email,
            "tenant_id": resolve_user_tenant_id(current_user),
        },
        db=raw_db,
    )
    return {
        "success": True,
        "message": "Impersonation session ended successfully.",
    }


@router.post("/{user_id}/unlock")
async def unlock_user_account(
    user_id: str,
    request: Request,
    payload: Optional[AdminTrialActionRequest] = None,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Unlock a trial-expired or locked user account (Admin only)."""
    raw_db = _resolve_raw_db(db)
    user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    await assert_can_manage_target_user(current_admin, user)
    reason = payload.reason.strip() if payload and payload.reason else None

    try:
        updated_doc, prev_status, changed = await admin_change_trial_status(
            raw_db,
            target_user_id=user["_id"],
            new_status=TRIAL_STATUS_UNLOCKED,
            admin_id=str(current_admin.id),
            admin_email=current_admin.email,
            reason=reason,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc))

    if changed:
        await log_audit_action(
            action="ADMIN_UNLOCK_ACCOUNT",
            user_id=str(current_admin.id),
            user_email=current_admin.email,
            tenant_id=resolve_user_tenant_id(updated_doc),
            actor_id=str(current_admin.id),
            actor_email=current_admin.email,
            target_user_id=str(updated_doc["_id"]),
            target_email=updated_doc.get("email"),
            resource="users",
            resource_id=str(updated_doc["_id"]),
            ip_address=request.client.host if request.client else "Unknown",
            details={
                "previous_status": prev_status,
                "new_status": TRIAL_STATUS_UNLOCKED,
                "reason": reason,
            },
            db=raw_db,
        )

    return sanitize_mongo_doc({
        "success": True,
        "changed": changed,
        "message": "User account unlocked and full access restored." if changed else "User account is already active.",
        "user": serialize_admin_user_record(updated_doc),
    })


@router.post("/{user_id}/lock")
async def lock_user_account(
    user_id: str,
    request: Request,
    payload: Optional[AdminTrialActionRequest] = None,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Manually lock a user account (Admin only)."""
    raw_db = _resolve_raw_db(db)
    if str(current_admin.id) == user_id:
        raise HTTPException(status_code=400, detail="Administrators cannot lock their own account.")

    user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    await assert_can_manage_target_user(current_admin, user)
    reason = payload.reason.strip() if payload and payload.reason else None

    try:
        updated_doc, prev_status, changed = await admin_change_trial_status(
            raw_db,
            target_user_id=user["_id"],
            new_status=TRIAL_STATUS_LOCKED,
            admin_id=str(current_admin.id),
            admin_email=current_admin.email,
            reason=reason,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc))

    if changed:
        await log_audit_action(
            action="ADMIN_LOCK_ACCOUNT",
            user_id=str(current_admin.id),
            user_email=current_admin.email,
            tenant_id=resolve_user_tenant_id(updated_doc),
            actor_id=str(current_admin.id),
            actor_email=current_admin.email,
            target_user_id=str(updated_doc["_id"]),
            target_email=updated_doc.get("email"),
            resource="users",
            resource_id=str(updated_doc["_id"]),
            ip_address=request.client.host if request.client else "Unknown",
            details={
                "previous_status": prev_status,
                "new_status": TRIAL_STATUS_LOCKED,
                "reason": reason,
            },
            db=raw_db,
        )

    return sanitize_mongo_doc({
        "success": True,
        "changed": changed,
        "message": "User account locked." if changed else "User account is already locked.",
        "user": serialize_admin_user_record(updated_doc),
    })


@router.get("/{user_id}/account-logs")
async def get_user_account_logs(
    user_id: str,
    limit: int = Query(50, ge=1, le=200),
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Retrieve trial & lock/unlock audit history for a specific user."""
    raw_db = _resolve_raw_db(db)
    user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await assert_can_manage_target_user(current_admin, user)

    logs = (
        await raw_db["account_status_logs"]
        .find({"user_id": str(user["_id"])})
        .sort("timestamp", -1)
        .limit(limit)
        .to_list(limit)
    )
    return sanitize_mongo_doc({"items": logs, "total": len(logs)})


# ── Admin Credit Management Endpoints ───────────────────────────────────────


@router.get("/{user_id}/credits")
async def get_user_credits_admin(
    user_id: str,
    limit: int = Query(50, ge=1, le=200),
    skip: int = Query(0, ge=0),
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Get a user's credit summary, feature-wise consumption, and transaction history."""
    from app.services.credit_service import (
        compute_credit_metadata,
        ensure_user_credit_fields,
        get_user_credit_history_and_breakdown,
    )

    raw_db = _resolve_raw_db(db)
    user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await assert_can_manage_target_user(current_admin, user)

    user = await ensure_user_credit_fields(raw_db, user)
    meta = compute_credit_metadata(user)
    history = await get_user_credit_history_and_breakdown(
        raw_db,
        user_id=str(user["_id"]),
        limit=limit,
        skip=skip,
    )
    return sanitize_mongo_doc({
        "user": serialize_admin_user_record(user),
        **meta,
        **history,
    })


@router.post("/{user_id}/credits/add")
async def add_user_credits_admin(
    user_id: str,
    payload: AdminAddCreditsRequest,
    request: Request,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Admin adds credits to a user's account and optionally restores locked access."""
    from app.services.credit_service import admin_add_credits

    raw_db = _resolve_raw_db(db)
    user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await assert_can_manage_target_user(current_admin, user)

    updated = await admin_add_credits(
        raw_db,
        target_user_id=user["_id"],
        amount=payload.amount,
        admin_id=str(current_admin.id),
        admin_email=current_admin.email,
        reason=payload.reason,
        restore_access=payload.restore_access,
    )

    await log_audit_action(
        action="ADMIN_ADD_CREDITS",
        user_id=str(user["_id"]),
        user_email=user.get("email"),
        tenant_id=resolve_user_tenant_id(user),
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        target_user_id=str(user["_id"]),
        target_email=user.get("email"),
        resource="users",
        resource_id=str(user["_id"]),
        ip_address=request.client.host if request.client else None,
        details={"amount": payload.amount, "reason": payload.reason, "restore_access": payload.restore_access},
        db=raw_db,
    )

    return sanitize_mongo_doc({
        "success": True,
        "message": f"Added {payload.amount} credits to {user.get('email')}.",
        "user": serialize_admin_user_record(updated),
    })


@router.put("/{user_id}/credits/set")
async def set_user_credits_admin(
    user_id: str,
    payload: AdminSetCreditsRequest,
    request: Request,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Admin sets a user's exact available credit balance."""
    from app.services.credit_service import admin_set_credits

    raw_db = _resolve_raw_db(db)
    user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await assert_can_manage_target_user(current_admin, user)

    updated = await admin_set_credits(
        raw_db,
        target_user_id=user["_id"],
        new_balance=payload.available_credits,
        admin_id=str(current_admin.id),
        admin_email=current_admin.email,
        reason=payload.reason,
        restore_access=payload.restore_access,
    )

    await log_audit_action(
        action="ADMIN_SET_CREDITS",
        user_id=str(user["_id"]),
        user_email=user.get("email"),
        tenant_id=resolve_user_tenant_id(user),
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        target_user_id=str(user["_id"]),
        target_email=user.get("email"),
        resource="users",
        resource_id=str(user["_id"]),
        ip_address=request.client.host if request.client else None,
        details={"available_credits": payload.available_credits, "reason": payload.reason},
        db=raw_db,
    )

    return sanitize_mongo_doc({
        "success": True,
        "message": f"Updated available credits to {payload.available_credits} for {user.get('email')}.",
        "user": serialize_admin_user_record(updated),
    })


@router.put("/{user_id}/access-mode")
async def set_user_access_mode_admin(
    user_id: str,
    payload: AdminAccessModeRequest,
    request: Request,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Admin toggles a user between 'credits' and 'full_access' (unlimited)."""
    from app.services.credit_service import admin_set_access_mode

    raw_db = _resolve_raw_db(db)
    user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await assert_can_manage_target_user(current_admin, user)

    updated = await admin_set_access_mode(
        raw_db,
        target_user_id=user["_id"],
        access_mode=payload.access_mode,
        admin_id=str(current_admin.id),
        admin_email=current_admin.email,
        fallback_credits=payload.fallback_credits,
        reason=payload.reason,
    )

    await log_audit_action(
        action="ADMIN_SET_ACCESS_MODE",
        user_id=str(user["_id"]),
        user_email=user.get("email"),
        tenant_id=resolve_user_tenant_id(user),
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        target_user_id=str(user["_id"]),
        target_email=user.get("email"),
        resource="users",
        resource_id=str(user["_id"]),
        ip_address=request.client.host if request.client else None,
        details={"access_mode": payload.access_mode, "fallback_credits": payload.fallback_credits, "reason": payload.reason},
        db=raw_db,
    )

    label = "Full Access (Unlimited Credits)" if payload.access_mode == "full_access" else "Credit-Based Access"
    return sanitize_mongo_doc({
        "success": True,
        "message": f"Switched {user.get('email')} to {label}.",
        "user": serialize_admin_user_record(updated),
    })


# ── Admin AI_x API Key Management Endpoints ─────────────────────────────────


@router.get("/{user_id}/ai-x-api")
async def get_user_ai_x_api_admin(
    user_id: str,
    logs_limit: int = Query(25, ge=1, le=100),
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Inspect a user's AI_x API key status (masked), stats, and recent usage logs."""
    from app.services.ai_x_api_service import get_user_ai_x_api_details

    raw_db = _resolve_raw_db(db)
    user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await assert_can_manage_target_user(current_admin, user)

    details = await get_user_ai_x_api_details(raw_db, user, logs_limit=logs_limit)
    serialized_user = serialize_admin_user_record(user)
    target_tid = get_explicit_tenant_id(serialized_user)
    workspace_timezone = await get_workspace_timezone_for_tenant(raw_db, target_tid, current_admin)

    return sanitize_mongo_doc({
        "success": True,
        "user": serialized_user,
        "workspace_timezone": workspace_timezone,
        **details,
    })


@router.post("/{user_id}/ai-x-api/generate")
async def generate_user_ai_x_api_key_admin(
    user_id: str,
    request: Request,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Generate a new AI_x API key for a user. Returns the full plaintext key ONCE."""
    from app.services.ai_x_api_service import generate_user_api_key, get_user_ai_x_api_details

    raw_db = _resolve_raw_db(db)
    user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await assert_can_manage_target_user(current_admin, user)

    raw_key, key_record = await generate_user_api_key(
        raw_db,
        user,
        admin_id=str(current_admin.id),
        admin_email=current_admin.email,
    )
    uid_str = str(user["_id"])
    await log_audit_action(
        action="AI_X_API_KEY_GENERATED",
        user_id=uid_str,
        user_email=user.get("email"),
        tenant_id=resolve_user_tenant_id(user),
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        target_user_id=uid_str,
        target_email=user.get("email"),
        resource="ai_x_api_keys",
        resource_id=key_record.get("id"),
        ip_address=request.client.host if request.client else "Unknown",
        details={"key_prefix": key_record.get("key_prefix"), "status": "active"},
        db=raw_db,
    )

    details = await get_user_ai_x_api_details(raw_db, user)
    return sanitize_mongo_doc({
        "success": True,
        "message": "AI_x API key generated successfully. Copy it now — it will only be shown once.",
        "api_key": raw_key,
        "user": serialize_admin_user_record(user),
        **details,
    })


@router.post("/{user_id}/ai-x-api/regenerate")
async def regenerate_user_ai_x_api_key_admin(
    user_id: str,
    request: Request,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Revoke previous active AI_x API key(s) and issue a new one. Returns the new key ONCE."""
    from app.services.ai_x_api_service import get_user_ai_x_api_details, regenerate_user_api_key

    raw_db = _resolve_raw_db(db)
    user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await assert_can_manage_target_user(current_admin, user)

    raw_key, key_record, revoked_count = await regenerate_user_api_key(
        raw_db,
        user,
        admin_id=str(current_admin.id),
        admin_email=current_admin.email,
    )
    uid_str = str(user["_id"])
    await log_audit_action(
        action="AI_X_API_KEY_REGENERATED",
        user_id=uid_str,
        user_email=user.get("email"),
        tenant_id=resolve_user_tenant_id(user),
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        target_user_id=uid_str,
        target_email=user.get("email"),
        resource="ai_x_api_keys",
        resource_id=key_record.get("id"),
        ip_address=request.client.host if request.client else "Unknown",
        details={
            "key_prefix": key_record.get("key_prefix"),
            "previous_keys_revoked": revoked_count,
            "status": "active",
        },
        db=raw_db,
    )

    details = await get_user_ai_x_api_details(raw_db, user)
    return sanitize_mongo_doc({
        "success": True,
        "message": "AI_x API key regenerated successfully. Previous active key has been revoked.",
        "api_key": raw_key,
        "user": serialize_admin_user_record(user),
        **details,
    })


@router.post("/{user_id}/ai-x-api/revoke")
async def revoke_user_ai_x_api_key_admin(
    user_id: str,
    request: Request,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """Immediately revoke/disable the user's active AI_x API key."""
    from app.services.ai_x_api_service import get_user_ai_x_api_details, revoke_user_api_key

    raw_db = _resolve_raw_db(db)
    user = await raw_db["users"].find_one(build_user_id_query(user_id))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await assert_can_manage_target_user(current_admin, user)

    key_record, revoked_count = await revoke_user_api_key(
        raw_db,
        user,
        admin_id=str(current_admin.id),
        admin_email=current_admin.email,
    )
    uid_str = str(user["_id"])
    await log_audit_action(
        action="AI_X_API_KEY_REVOKED",
        user_id=uid_str,
        user_email=user.get("email"),
        tenant_id=resolve_user_tenant_id(user),
        actor_id=str(current_admin.id),
        actor_email=current_admin.email,
        target_user_id=uid_str,
        target_email=user.get("email"),
        resource="ai_x_api_keys",
        resource_id=key_record.get("id"),
        ip_address=request.client.host if request.client else "Unknown",
        details={"key_prefix": key_record.get("key_prefix"), "revoked_count": revoked_count},
        db=raw_db,
    )

    details = await get_user_ai_x_api_details(raw_db, user)
    return sanitize_mongo_doc({
        "success": True,
        "message": "AI_x API key revoked immediately.",
        "user": serialize_admin_user_record(user),
        **details,
    })
