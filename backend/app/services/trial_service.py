from datetime import datetime, timedelta, timezone
import logging
import re
from typing import Any, Dict, List, Optional, Tuple
from bson import ObjectId
from pymongo import ReturnDocument

from app.core.datetime_utils import format_utc_iso, parse_safe_utc_datetime
from app.core.rbac import get_role_str, is_platform_admin

logger = logging.getLogger(__name__)

TRIAL_STATUS_ACTIVE = "trial_active"
TRIAL_STATUS_EXPIRED = "trial_expired"
TRIAL_STATUS_UNLOCKED = "active"
TRIAL_STATUS_LOCKED = "locked"

VALID_TRIAL_STATUSES = {
    TRIAL_STATUS_ACTIVE,
    TRIAL_STATUS_EXPIRED,
    TRIAL_STATUS_UNLOCKED,
    TRIAL_STATUS_LOCKED,
}

DEFAULT_TRIAL_DAYS = 7
DEFAULT_TRIAL_ENABLED = True
TRIAL_SETTINGS_KEY = "trial_config"


def sanitize_whatsapp_number(raw_number: Optional[str]) -> str:
    """Normalize a WhatsApp phone number to digits only (with country code)."""
    if not raw_number:
        return ""
    return re.sub(r"[^\d]", "", str(raw_number).strip())


def is_trial_exempt_user(user_doc: Any) -> bool:
    """Admins, platform admins, and demo accounts are exempt from trial locking."""
    if not user_doc:
        return False
    if isinstance(user_doc, dict):
        auth_col = str(user_doc.get("auth_collection") or "").lower()
        is_demo = bool(user_doc.get("is_demo", False))
    else:
        auth_col = str(getattr(user_doc, "auth_collection", "") or "").lower()
        is_demo = bool(getattr(user_doc, "is_demo", False))

    if auth_col == "admins" or is_demo or is_platform_admin(user_doc):
        return True

    role = get_role_str(user_doc)
    if role in {"ADMIN", "SUPER_ADMIN"}:
        return True
    return False


async def get_trial_config(db: Any) -> Dict[str, Any]:
    """Fetch trial & company WhatsApp settings from system_settings."""
    doc = await db["system_settings"].find_one({"key": TRIAL_SETTINGS_KEY}) or {}
    raw_days = doc.get("trial_duration_days", DEFAULT_TRIAL_DAYS)
    try:
        duration_days = max(1, min(365, int(raw_days)))
    except (TypeError, ValueError):
        duration_days = DEFAULT_TRIAL_DAYS

    return {
        "trial_enabled": bool(doc.get("trial_enabled", DEFAULT_TRIAL_ENABLED)),
        "trial_duration_days": duration_days,
        "company_whatsapp_number": str(doc.get("company_whatsapp_number") or "").strip(),
        "updated_at": format_utc_iso(parse_safe_utc_datetime(doc.get("updated_at"))),
        "updated_by": doc.get("updated_by"),
    }


async def update_trial_config(
    db: Any,
    *,
    trial_enabled: Optional[bool] = None,
    trial_duration_days: Optional[int] = None,
    company_whatsapp_number: Optional[str] = None,
    admin_email: Optional[str] = None,
) -> Dict[str, Any]:
    """Update admin-controlled trial & WhatsApp configuration."""
    current = await get_trial_config(db)
    now_utc = datetime.now(timezone.utc)

    new_enabled = current["trial_enabled"] if trial_enabled is None else bool(trial_enabled)
    new_days = current["trial_duration_days"]
    if trial_duration_days is not None:
        new_days = max(1, min(365, int(trial_duration_days)))

    new_wa = current["company_whatsapp_number"]
    if company_whatsapp_number is not None:
        new_wa = str(company_whatsapp_number).strip()

    update_doc = {
        "key": TRIAL_SETTINGS_KEY,
        "trial_enabled": new_enabled,
        "trial_duration_days": new_days,
        "company_whatsapp_number": new_wa,
        "updated_at": now_utc,
        "updated_by": admin_email,
    }
    await db["system_settings"].update_one(
        {"key": TRIAL_SETTINGS_KEY},
        {"$set": update_doc},
        upsert=True,
    )
    return await get_trial_config(db)


async def build_new_user_trial_fields(db: Any, now_utc: Optional[datetime] = None) -> Dict[str, Any]:
    """Build initial trial fields for a newly registered user."""
    now = now_utc or datetime.now(timezone.utc)
    cfg = await get_trial_config(db)
    if not cfg["trial_enabled"]:
        return {
            "trial_status": TRIAL_STATUS_UNLOCKED,
            "trial_start_at": None,
            "trial_end_at": None,
            "is_trial_used": False,
            "unlocked_at": now,
            "unlocked_by": "SYSTEM_TRIAL_DISABLED",
            "locked_at": None,
            "locked_by": None,
            "lock_reason": None,
        }

    duration_days = cfg["trial_duration_days"]
    trial_end = now + timedelta(days=duration_days)
    return {
        "trial_status": TRIAL_STATUS_ACTIVE,
        "trial_start_at": now,
        "trial_end_at": trial_end,
        "is_trial_used": True,
        "unlocked_at": None,
        "unlocked_by": None,
        "locked_at": None,
        "locked_by": None,
        "lock_reason": None,
    }


async def log_account_status_change(
    db: Any,
    *,
    user_id: str,
    user_email: Optional[str],
    previous_status: Optional[str],
    new_status: str,
    action: str,
    admin_id: Optional[str] = None,
    admin_email: Optional[str] = None,
    reason: Optional[str] = None,
    timestamp: Optional[datetime] = None,
) -> None:
    """Persist an immutable account status audit entry in account_status_logs."""
    ts = timestamp or datetime.now(timezone.utc)
    doc = {
        "user_id": str(user_id),
        "user_email": user_email,
        "previous_status": previous_status,
        "new_status": new_status,
        "action": action,
        "admin_id": str(admin_id) if admin_id else None,
        "admin_email": admin_email,
        "reason": reason,
        "timestamp": ts,
    }
    try:
        await db["account_status_logs"].insert_one(doc)
    except Exception as exc:
        logger.warning(f"[TRIAL_AUDIT] Failed writing account_status_logs for {user_id}: {exc}")


async def enforce_user_trial_status(
    db: Any,
    user_doc: Dict[str, Any],
    now_utc: Optional[datetime] = None,
) -> Dict[str, Any]:
    """
    Server-side enforcement of trial expiration.
    If a user's trial_status is 'trial_active' and server UTC time >= trial_end_at,
    atomically transitions them to 'trial_expired' in MongoDB.
    """
    if not user_doc:
        return user_doc

    if is_trial_exempt_user(user_doc) or str(user_doc.get("access_mode") or "").strip().lower() == "full_access":
        if not user_doc.get("trial_status"):
            user_doc["trial_status"] = TRIAL_STATUS_UNLOCKED
        return user_doc

    now = now_utc or datetime.now(timezone.utc)
    current_status = str(user_doc.get("trial_status") or "").strip().lower()

    if not current_status:
        # Legacy user not yet migrated -> safe default is active
        user_doc["trial_status"] = TRIAL_STATUS_UNLOCKED
        return user_doc

    if current_status == TRIAL_STATUS_ACTIVE:
        trial_end_dt = parse_safe_utc_datetime(user_doc.get("trial_end_at"))
        if trial_end_dt is not None and now >= trial_end_dt:
            uid_raw = user_doc.get("_id")
            lookup_id = ObjectId(str(uid_raw)) if ObjectId.is_valid(str(uid_raw)) else uid_raw
            updated = await db["users"].find_one_and_update(
                {"_id": lookup_id, "trial_status": TRIAL_STATUS_ACTIVE},
                {
                    "$set": {
                        "trial_status": TRIAL_STATUS_EXPIRED,
                        "locked_at": now,
                        "locked_by": "SYSTEM_AUTO_EXPIRY",
                        "lock_reason": "7-day free trial expired",
                        "updated_at": now,
                    }
                },
                return_document=ReturnDocument.AFTER,
            )
            if updated:
                await log_account_status_change(
                    db,
                    user_id=str(updated["_id"]),
                    user_email=updated.get("email"),
                    previous_status=TRIAL_STATUS_ACTIVE,
                    new_status=TRIAL_STATUS_EXPIRED,
                    action="TRIAL_EXPIRED_AUTO_LOCK",
                    reason="7-day free trial expired automatically",
                    timestamp=now,
                )
                updated["_id"] = str(updated["_id"])
                return updated
            # Another concurrent request already updated it; re-read latest
            latest = await db["users"].find_one({"_id": lookup_id})
            if latest:
                latest["_id"] = str(latest["_id"])
                return latest

    return user_doc


def compute_trial_metadata(
    user_doc: Any,
    now_utc: Optional[datetime] = None,
    support_whatsapp_number: str = "",
) -> Dict[str, Any]:
    """Compute server-authoritative trial countdown and lock flags."""
    now = now_utc or datetime.now(timezone.utc)
    if isinstance(user_doc, dict):
        get_val = user_doc.get
    else:
        get_val = lambda k, d=None: getattr(user_doc, k, d)

    if is_trial_exempt_user(user_doc) or str(get_val("access_mode") or "").strip().lower() == "full_access":
        return {
            "trial_status": TRIAL_STATUS_UNLOCKED,
            "trial_start_at": None,
            "trial_end_at": None,
            "is_trial_used": False,
            "trial_remaining_seconds": 0,
            "is_account_locked": False,
            "unlocked_at": None,
            "unlocked_by": None,
            "locked_at": None,
            "locked_by": None,
            "lock_reason": None,
            "support_whatsapp_number": support_whatsapp_number,
        }

    raw_status = str(get_val("trial_status") or TRIAL_STATUS_UNLOCKED).strip().lower()
    if raw_status not in VALID_TRIAL_STATUSES:
        raw_status = TRIAL_STATUS_UNLOCKED

    trial_start = parse_safe_utc_datetime(get_val("trial_start_at"))
    trial_end = parse_safe_utc_datetime(get_val("trial_end_at"))

    remaining_seconds = 0
    if raw_status == TRIAL_STATUS_ACTIVE and trial_end is not None:
        delta = (trial_end - now).total_seconds()
        if delta <= 0:
            raw_status = TRIAL_STATUS_EXPIRED
            remaining_seconds = 0
        else:
            remaining_seconds = int(delta)

    is_locked = raw_status in {TRIAL_STATUS_EXPIRED, TRIAL_STATUS_LOCKED}

    return {
        "trial_status": raw_status,
        "trial_start_at": trial_start,
        "trial_end_at": trial_end,
        "is_trial_used": bool(get_val("is_trial_used", False)),
        "trial_remaining_seconds": remaining_seconds,
        "is_account_locked": is_locked,
        "unlocked_at": parse_safe_utc_datetime(get_val("unlocked_at")),
        "unlocked_by": get_val("unlocked_by"),
        "locked_at": parse_safe_utc_datetime(get_val("locked_at")),
        "locked_by": get_val("locked_by"),
        "lock_reason": get_val("lock_reason"),
        "support_whatsapp_number": support_whatsapp_number,
    }


async def expire_overdue_trials(db: Any) -> int:
    """Batch-expire all trial_active users whose trial_end_at <= now_utc."""
    now = datetime.now(timezone.utc)
    cursor = db["users"].find(
        {
            "trial_status": TRIAL_STATUS_ACTIVE,
            "trial_end_at": {"$lte": now},
            "is_demo": {"$ne": True},
            "is_platform_admin": {"$ne": True},
            "role": {"$nin": ["ADMIN", "SUPER_ADMIN", "admin", "super_admin"]},
        },
        {"_id": 1, "email": 1},
    )
    expired_count = 0
    async for user in cursor:
        updated = await db["users"].find_one_and_update(
            {"_id": user["_id"], "trial_status": TRIAL_STATUS_ACTIVE},
            {
                "$set": {
                    "trial_status": TRIAL_STATUS_EXPIRED,
                    "locked_at": now,
                    "locked_by": "SYSTEM_SCHEDULER",
                    "lock_reason": "7-day free trial expired",
                    "updated_at": now,
                }
            },
            return_document=ReturnDocument.AFTER,
        )
        if updated:
            expired_count += 1
            await log_account_status_change(
                db,
                user_id=str(updated["_id"]),
                user_email=updated.get("email"),
                previous_status=TRIAL_STATUS_ACTIVE,
                new_status=TRIAL_STATUS_EXPIRED,
                action="TRIAL_EXPIRED_SCHEDULER",
                reason="7-day free trial expired (scheduled enforcement)",
                timestamp=now,
            )
    if expired_count > 0:
        logger.info(f"[TRIAL_SCHEDULER] Automatically expired {expired_count} trial account(s).")
    return expired_count


async def admin_change_trial_status(
    db: Any,
    *,
    target_user_id: ObjectId,
    new_status: str,
    admin_id: str,
    admin_email: str,
    reason: Optional[str] = None,
) -> Tuple[Dict[str, Any], Optional[str], bool]:
    """
    Atomically transition a user's trial_status (unlock -> 'active', lock -> 'locked').
    Returns (updated_user_doc, previous_status, changed_bool).
    """
    now = datetime.now(timezone.utc)
    current_doc = await db["users"].find_one({"_id": target_user_id})
    if not current_doc:
        raise ValueError("User not found")

    prev_status = str(current_doc.get("trial_status") or TRIAL_STATUS_UNLOCKED).strip().lower()
    if prev_status == new_status:
        return current_doc, prev_status, False

    set_fields: Dict[str, Any] = {
        "trial_status": new_status,
        "updated_at": now,
    }
    if new_status == TRIAL_STATUS_UNLOCKED:
        set_fields["unlocked_at"] = now
        set_fields["unlocked_by"] = admin_email or admin_id
        set_fields["account_status"] = "Enabled"
        set_fields["is_active"] = True
        if reason:
            set_fields["lock_reason"] = reason
        else:
            set_fields["lock_reason"] = None
        action_name = "ADMIN_UNLOCK_ACCOUNT"
    elif new_status == TRIAL_STATUS_LOCKED:
        set_fields["locked_at"] = now
        set_fields["locked_by"] = admin_email or admin_id
        set_fields["lock_reason"] = reason or "Account locked by administrator"
        action_name = "ADMIN_LOCK_ACCOUNT"
    else:
        action_name = f"ADMIN_SET_STATUS_{new_status.upper()}"

    updated = await db["users"].find_one_and_update(
        {"_id": target_user_id, "trial_status": current_doc.get("trial_status")},
        {"$set": set_fields},
        return_document=ReturnDocument.AFTER,
    )
    if not updated:
        # Concurrent modification detected
        raise RuntimeError("Concurrent account status update detected. Please refresh and try again.")

    await log_account_status_change(
        db,
        user_id=str(updated["_id"]),
        user_email=updated.get("email"),
        previous_status=prev_status,
        new_status=new_status,
        action=action_name,
        admin_id=admin_id,
        admin_email=admin_email,
        reason=reason,
        timestamp=now,
    )
    return updated, prev_status, True
