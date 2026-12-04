import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from bson.objectid import ObjectId
from fastapi import HTTPException, status

from app.core.datetime_utils import (
    DEFAULT_WORKSPACE_TIMEZONE,
    format_utc_iso,
    normalize_workspace_timezone,
    parse_safe_utc_datetime,
)
from app.services.email_provider_registry import build_user_provider_snapshot

ONLINE_WINDOW = timedelta(minutes=15)
RECENT_24H_WINDOW = timedelta(hours=24)
RECENTLY_ACTIVE_WINDOW = timedelta(days=7)

WORKSPACE_ADMIN_ROLES = {"SUPER_ADMIN", "OWNER", "ADMIN"}
TENANT_ASSIGNABLE_ROLES = {"OWNER", "ADMIN", "MANAGER", "MEMBER", "USER", "VIEWER"}
ALL_ROLES = TENANT_ASSIGNABLE_ROLES | {"SUPER_ADMIN"}

CANONICAL_STATUS_ENABLED = "Enabled"
CANONICAL_STATUS_SUSPENDED = "Suspended"
CANONICAL_STATUS_INVITED = "Invited"


def _get_attr_or_key(obj: Any, key: str, default: Any = None) -> Any:
    if obj is None:
        return default
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def get_role_str(obj_or_role: Any) -> str:
    if isinstance(obj_or_role, str):
        return obj_or_role.strip().upper()
    role = _get_attr_or_key(obj_or_role, "role", "USER")
    if hasattr(role, "value"):
        role = role.value
    return str(role or "USER").strip().upper()


def is_platform_admin(user_or_doc: Any) -> bool:
    """Return True ONLY for internal platform operators, never tenant-scoped workspace admins."""
    if user_or_doc is None:
        return False
    role_str = get_role_str(user_or_doc)
    if role_str == "SUPER_ADMIN":
        return True
    if bool(_get_attr_or_key(user_or_doc, "is_platform_admin", False)):
        return True
    auth_col = str(_get_attr_or_key(user_or_doc, "auth_collection", "") or "").lower()
    if auth_col == "admins":
        return True
    # Legacy fallback: global superuser record with no tenant binding
    explicit_tid = _get_attr_or_key(user_or_doc, "tenant_id") or _get_attr_or_key(
        user_or_doc, "workspace_id"
    )
    if bool(_get_attr_or_key(user_or_doc, "is_superuser", False)) and not explicit_tid:
        return True
    return False


def get_explicit_tenant_id(user_or_doc: Any) -> Optional[str]:
    tid = _get_attr_or_key(user_or_doc, "tenant_id") or _get_attr_or_key(
        user_or_doc, "workspace_id"
    )
    if tid is None:
        return None
    cleaned = str(tid).strip()
    return cleaned or None


def resolve_user_tenant_id(user_or_doc: Any) -> Optional[str]:
    """
    Resolve effective tenant/workspace scope:
    - Platform super-admins return explicit tenant_id if set, else None (platform-wide).
    - Non-platform users return their explicit tenant_id/workspace_id, or fall back to their
      own user ID so an un-migrated record is still strictly isolated to itself.
    """
    explicit = get_explicit_tenant_id(user_or_doc)
    if explicit:
        return explicit
    if is_platform_admin(user_or_doc):
        return None
    uid = _get_attr_or_key(user_or_doc, "id") or _get_attr_or_key(user_or_doc, "_id")
    return str(uid) if uid else "__unscoped__"


def normalize_account_status(raw_status: Any, is_active: Optional[bool] = None) -> str:
    """Map canonical and legacy account status values to Enabled | Suspended | Invited."""
    low = str(raw_status or "").strip().lower()
    if low in {"suspended", "inactive", "deactivated", "disabled", "blocked"}:
        return CANONICAL_STATUS_SUSPENDED
    if low in {"invited", "pending", "invited / pending", "invited/pending"}:
        return CANONICAL_STATUS_INVITED
    if low in {"enabled", "active"}:
        if is_active is False:
            return CANONICAL_STATUS_SUSPENDED
        return CANONICAL_STATUS_ENABLED
    if is_active is False:
        return CANONICAL_STATUS_SUSPENDED
    return CANONICAL_STATUS_ENABLED


def is_login_permitted(user_or_doc: Any) -> Tuple[bool, str]:
    account_status = normalize_account_status(
        _get_attr_or_key(user_or_doc, "account_status"),
        _get_attr_or_key(user_or_doc, "is_active"),
    )
    if account_status == CANONICAL_STATUS_SUSPENDED or _get_attr_or_key(user_or_doc, "is_active") is False:
        return False, "Account is suspended. Contact your workspace administrator."
    if account_status == CANONICAL_STATUS_INVITED:
        return False, "Account invitation is pending activation."
    return True, ""


def build_account_status_query(status_filter: Optional[str]) -> Optional[Dict[str, Any]]:
    if not status_filter or not status_filter.strip() or status_filter.strip().upper() == "ALL":
        return None
    norm = normalize_account_status(status_filter)
    if norm == CANONICAL_STATUS_ENABLED:
        return {
            "$and": [
                {"is_active": {"$ne": False}},
                {
                    "$or": [
                        {"account_status": {"$regex": r"^(enabled|active)$", "$options": "i"}},
                        {"account_status": {"$exists": False}},
                        {"account_status": None},
                    ]
                },
            ]
        }
    if norm == CANONICAL_STATUS_SUSPENDED:
        return {
            "$or": [
                {
                    "account_status": {
                        "$regex": r"^(suspended|inactive|deactivated|disabled|blocked)$",
                        "$options": "i",
                    }
                },
                {"is_active": False},
            ]
        }
    if norm == CANONICAL_STATUS_INVITED:
        return {
            "account_status": {
                "$regex": r"^(invited|pending|invited\s*/\s*pending)$",
                "$options": "i",
            }
        }
    return None


def compute_presence_status(
    user_doc: Dict[str, Any],
    now: Optional[datetime] = None,
    latest_session_at: Any = None,
) -> Dict[str, Any]:
    """
    Separate real-time activity / presence from administrative account status.
    - Online: Enabled account with activity in the last 15 minutes.
    - Recently Active: Enabled account with activity in the last 7 days.
    - Offline: No activity within 7 days, never logged in, or account not Enabled.
    """
    ref_now = parse_safe_utc_datetime(now) or datetime.now(timezone.utc)
    account_status = normalize_account_status(
        user_doc.get("account_status"),
        user_doc.get("is_active"),
    )

    candidates = [
        parse_safe_utc_datetime(user_doc.get("last_active_at")),
        parse_safe_utc_datetime(latest_session_at),
        parse_safe_utc_datetime(user_doc.get("last_login")),
    ]
    valid_candidates = [dt for dt in candidates if dt is not None]
    last_active_dt = max(valid_candidates) if valid_candidates else None
    last_active_iso = format_utc_iso(last_active_dt)

    if account_status != CANONICAL_STATUS_ENABLED or last_active_dt is None:
        return {
            "presence_status": "Offline",
            "presence_label": "Offline / Inactive",
            "activity_window": "none" if last_active_dt is None else "stale",
            "last_active_at": last_active_iso,
        }

    elapsed = ref_now - last_active_dt
    # Treat slight positive clock skew within 5 minutes as currently active
    if elapsed <= ONLINE_WINDOW and elapsed >= timedelta(minutes=-5):
        return {
            "presence_status": "Online",
            "presence_label": "Online",
            "activity_window": "15m",
            "last_active_at": last_active_iso,
        }
    if elapsed <= RECENTLY_ACTIVE_WINDOW and elapsed >= timedelta(minutes=-5):
        window = "24h" if elapsed <= RECENT_24H_WINDOW else "7d"
        return {
            "presence_status": "Recently Active",
            "presence_label": "Recently Active",
            "activity_window": window,
            "last_active_at": last_active_iso,
        }
    return {
        "presence_status": "Offline",
        "presence_label": "Offline / Inactive",
        "activity_window": "stale",
        "last_active_at": last_active_iso,
    }


def serialize_admin_user_record(
    user_doc: Dict[str, Any],
    now: Optional[datetime] = None,
    latest_session_at: Any = None,
) -> Dict[str, Any]:
    """Produce a sanitized, timezone-normalized, status-separated user DTO."""
    user = dict(user_doc)
    uid = str(user.get("_id") or user.get("id") or "")
    user["_id"] = uid
    user["id"] = uid
    user.pop("hashed_password", None)
    user.pop("password_hash", None)

    tenant_id = resolve_user_tenant_id(user)
    user["tenant_id"] = tenant_id
    user["workspace_id"] = tenant_id
    user["is_platform_admin"] = is_platform_admin(user)

    role_val = get_role_str(user)
    user["role"] = role_val

    account_status = normalize_account_status(
        user.get("account_status"),
        user.get("is_active"),
    )
    user["account_status"] = account_status
    user["is_active"] = account_status == CANONICAL_STATUS_ENABLED

    presence = compute_presence_status(user, now=now, latest_session_at=latest_session_at)
    user["presence_status"] = presence["presence_status"]
    user["presence_label"] = presence["presence_label"]
    user["activity_window"] = presence["activity_window"]
    user["last_active_at"] = presence["last_active_at"]

    user["created_at"] = format_utc_iso(user.get("created_at"))
    user["updated_at"] = format_utc_iso(user.get("updated_at"))
    user["last_login"] = format_utc_iso(user.get("last_login"))
    user["invited_at"] = format_utc_iso(user.get("invited_at"))
    user["timezone"] = normalize_workspace_timezone(user.get("timezone"))

    email = (user.get("email") or "").strip().lower()
    ep = user.get("email_provider")
    if not ep or (isinstance(ep, dict) and ep.get("email") != email):
        user["email_provider"] = build_user_provider_snapshot(email)

    from app.services.trial_service import compute_trial_metadata
    trial_meta = compute_trial_metadata(user, now_utc=now)
    user["trial_status"] = trial_meta["trial_status"]
    user["trial_start_at"] = format_utc_iso(trial_meta["trial_start_at"])
    user["trial_end_at"] = format_utc_iso(trial_meta["trial_end_at"])
    user["is_trial_used"] = trial_meta["is_trial_used"]
    user["trial_remaining_seconds"] = trial_meta["trial_remaining_seconds"]
    user["is_account_locked"] = trial_meta["is_account_locked"]
    user["unlocked_at"] = format_utc_iso(trial_meta["unlocked_at"])
    user["unlocked_by"] = trial_meta["unlocked_by"]
    user["locked_at"] = format_utc_iso(trial_meta["locked_at"])
    user["locked_by"] = trial_meta["locked_by"]
    user["lock_reason"] = trial_meta["lock_reason"]

    from app.services.credit_service import compute_credit_metadata
    credit_meta = compute_credit_metadata(user)
    user.update(credit_meta)

    return user


def build_tenant_membership_query(tenant_id: str) -> Dict[str, Any]:
    return {"$or": [{"tenant_id": tenant_id}, {"workspace_id": tenant_id}]}


def build_user_id_query(user_id: str) -> Dict[str, Any]:
    if ObjectId.is_valid(user_id):
        return {"$or": [{"_id": ObjectId(user_id)}, {"_id": user_id}]}
    return {"_id": user_id}


async def assert_can_manage_target_user(
    current_admin: Any,
    target_user: Dict[str, Any],
) -> None:
    """
    Enforce multi-tenant boundary and privilege hierarchy for user detail/mutation endpoints.
    Raises HTTP 403 on cross-tenant IDOR or privilege escalation attempts.
    """
    if is_platform_admin(current_admin):
        return

    if is_platform_admin(target_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: cannot inspect or modify platform administrators.",
        )

    caller_tid = resolve_user_tenant_id(current_admin)
    target_explicit_tid = get_explicit_tenant_id(target_user)
    target_uid = str(target_user.get("_id") or target_user.get("id") or "")

    # Allow self-access within same workspace, or explicit tenant match
    same_tenant = bool(target_explicit_tid and target_explicit_tid == caller_tid)
    is_self = target_uid == str(getattr(current_admin, "id", ""))
    if not same_tenant and not is_self:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: user belongs to another tenant workspace.",
        )

    caller_role = get_role_str(current_admin)
    target_role = get_role_str(target_user)
    if target_role == "OWNER" and caller_role != "OWNER" and not is_self:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only a workspace Owner or Platform Super-Admin can modify a workspace Owner.",
        )


async def ensure_not_last_owner(
    raw_db: Any,
    target_user: Dict[str, Any],
    new_role: Optional[str] = None,
    new_status: Optional[str] = None,
    is_delete: bool = False,
) -> None:
    """Ensure a tenant workspace is never left without at least one Enabled Owner."""
    current_role = get_role_str(target_user)
    current_status = normalize_account_status(
        target_user.get("account_status"),
        target_user.get("is_active"),
    )
    if current_role != "OWNER" or current_status != CANONICAL_STATUS_ENABLED:
        return

    losing_ownership = is_delete
    if new_role is not None and str(new_role).strip().upper() != "OWNER":
        losing_ownership = True
    if new_status is not None and normalize_account_status(new_status) != CANONICAL_STATUS_ENABLED:
        losing_ownership = True

    if not losing_ownership:
        return

    target_tid = get_explicit_tenant_id(target_user)
    target_oid = target_user.get("_id")
    exclude_filter = {"_id": {"$ne": target_oid}}

    if target_tid:
        owner_query: Dict[str, Any] = {
            "$and": [
                exclude_filter,
                build_tenant_membership_query(target_tid),
                {"role": {"$regex": r"^owner$", "$options": "i"}},
                {
                    "$or": [
                        {"account_status": {"$regex": r"^(enabled|active)$", "$options": "i"}},
                        {"account_status": {"$exists": False}},
                        {"account_status": None},
                    ]
                },
                {"is_active": {"$ne": False}},
            ]
        }
        other_owners = await raw_db["users"].count_documents(owner_query)
    else:
        other_owners = 0

    if other_owners == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot remove, demote, or suspend the last active Owner in a workspace. Assign another Owner first.",
        )


async def get_tenant_scope_user_ids(raw_db: Any, tenant_id: str) -> List[Any]:
    """Collect both string and ObjectId user IDs belonging strictly to tenant_id."""
    ids: List[Any] = []
    cursor = raw_db["users"].find(build_tenant_membership_query(tenant_id), {"_id": 1})
    async for doc in cursor:
        uid = doc.get("_id")
        if uid is not None:
            ids.append(str(uid))
            if isinstance(uid, ObjectId):
                ids.append(uid)
            elif ObjectId.is_valid(str(uid)):
                ids.append(ObjectId(str(uid)))
    return ids


async def get_workspace_timezone_for_tenant(
    raw_db: Any,
    tenant_id: Optional[str],
    fallback_user: Any = None,
) -> str:
    """Resolve workspace timezone from workspace_settings for tenant_id, falling back safely."""
    setting_query: Dict[str, Any] = (
        {"key": "workspace_general", "tenant_id": tenant_id}
        if tenant_id
        else {"key": "workspace_general", "tenant_id": "platform"}
    )
    try:
        doc = await raw_db["workspace_settings"].find_one(setting_query)
        if doc and doc.get("timezone"):
            return normalize_workspace_timezone(doc.get("timezone"))
    except Exception:
        pass
    if fallback_user is not None:
        user_tz = _get_attr_or_key(fallback_user, "timezone")
        if user_tz:
            return normalize_workspace_timezone(user_tz)
    return DEFAULT_WORKSPACE_TIMEZONE
