from datetime import datetime, timezone
import logging
from typing import Any, Dict, List, Optional, Tuple
from bson import ObjectId
from fastapi import HTTPException, status
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.core.datetime_utils import format_utc_iso, parse_safe_utc_datetime
from app.services.trial_service import (
    TRIAL_STATUS_ACTIVE,
    TRIAL_STATUS_EXPIRED,
    TRIAL_STATUS_LOCKED,
    TRIAL_STATUS_UNLOCKED,
    is_trial_exempt_user,
    log_account_status_change,
)

logger = logging.getLogger(__name__)

# ── Credit Constants ────────────────────────────────────────────────────────
DEFAULT_INITIAL_CREDITS = 500
LOW_CREDIT_THRESHOLD = 50

ACCESS_MODE_CREDITS = "credits"
ACCESS_MODE_FULL = "full_access"
VALID_ACCESS_MODES = {ACCESS_MODE_CREDITS, ACCESS_MODE_FULL}

CREDIT_COST_LEAD_SEARCH_PER_LEAD = 1
CREDIT_COST_EMAIL_SEND_PER_EMAIL = 1
CREDIT_COST_AI_CONTENT = 5
CREDIT_COST_EMAIL_AI_TEMPLATE = 5
CREDIT_COST_AUTO_LEADFINDER = 10

FEATURE_LEAD_SEARCH = "lead_search"
FEATURE_EMAIL_SEND = "email_send"
FEATURE_AI_CONTENT = "ai_content_generation"
FEATURE_EMAIL_AI_TEMPLATE = "email_ai_template"
FEATURE_AUTO_LEADFINDER = "auto_leadfinder"
FEATURE_TRIAL_ALLOCATION = "trial_initial_allocation"
FEATURE_ADMIN_ALLOCATION = "admin_allocation"
FEATURE_ADMIN_ADJUSTMENT = "admin_adjustment"
FEATURE_REFUND = "credit_refund"

FEATURE_LABELS: Dict[str, str] = {
    FEATURE_LEAD_SEARCH: "Lead Search / Generation",
    FEATURE_EMAIL_SEND: "Email Sending",
    FEATURE_AI_CONTENT: "AI Content Generator",
    FEATURE_EMAIL_AI_TEMPLATE: "Email AI Template Generator",
    FEATURE_AUTO_LEADFINDER: "Scheduled Auto LeadFinder",
    FEATURE_TRIAL_ALLOCATION: "7-Day Trial Initial Allocation",
    FEATURE_ADMIN_ALLOCATION: "Admin Credit Allocation",
    FEATURE_ADMIN_ADJUSTMENT: "Admin Balance Adjustment",
    FEATURE_REFUND: "Operation Failure Refund",
}

TX_TYPE_ADDED = "credit_added"
TX_TYPE_DEDUCTED = "credit_deducted"
TX_TYPE_REFUNDED = "credit_refunded"
TX_TYPE_ADJUSTED = "credit_adjusted"

TX_STATUS_COMPLETED = "completed"
TX_STATUS_REFUNDED = "refunded"
TX_STATUS_FAILED = "failed"

LOCKED_BY_CREDITS_EXHAUSTED = "SYSTEM_CREDITS_EXHAUSTED"
CREDITS_EXHAUSTED_HEADING = "Your free trial credits have been exhausted!"
CREDITS_EXHAUSTED_MESSAGE = (
    "Your available credits have been used. Please contact your administrator "
    "to request additional credits and restore access to your account."
)


class InsufficientCreditsError(HTTPException):
    """Raised when a user does not have enough credits for an operation."""

    def __init__(self, required: int, available: int, feature_name: str = ""):
        self.required = required
        self.available = available
        self.feature_name = feature_name
        super().__init__(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail={
                "code": "INSUFFICIENT_CREDITS",
                "message": (
                    f"Insufficient credits. This operation requires {required} credit(s), "
                    f"but you only have {available} credit(s) remaining."
                ),
                "required_credits": required,
                "available_credits": available,
                "feature_name": feature_name,
            },
        )


class CreditAccountLockedError(HTTPException):
    """Raised when a locked or trial-expired account attempts a credit-consuming operation."""

    def __init__(self, trial_status: str, lock_reason: Optional[str] = None):
        is_credits = lock_reason == CREDITS_EXHAUSTED_HEADING or trial_status == TRIAL_STATUS_LOCKED
        msg = (
            CREDITS_EXHAUSTED_MESSAGE
            if is_credits and lock_reason == CREDITS_EXHAUSTED_HEADING
            else (
                "Your 7-day free trial has expired. Please contact your administrator to unlock your account."
                if trial_status == TRIAL_STATUS_EXPIRED
                else "Your account is currently locked. Please contact your administrator to restore access."
            )
        )
        super().__init__(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "ACCOUNT_LOCKED",
                "trial_status": trial_status,
                "lock_reason": lock_reason,
                "message": msg,
            },
        )


def _raw_db(db: Any) -> Any:
    """Unwrap TenantDatabase so system/user credit collections are never tenant-filter-corrupted."""
    return getattr(db, "_db", db)


def _lookup_id(user_id: Any) -> Any:
    uid_str = str(user_id)
    return ObjectId(uid_str) if ObjectId.is_valid(uid_str) else user_id


def is_unlimited_user(user_doc: Any) -> bool:
    """True for admins, demo accounts, or users with admin-enabled Full Access."""
    if not user_doc:
        return False
    if is_trial_exempt_user(user_doc):
        return True
    if isinstance(user_doc, dict):
        mode = str(user_doc.get("access_mode") or ACCESS_MODE_CREDITS).strip().lower()
    else:
        mode = str(getattr(user_doc, "access_mode", ACCESS_MODE_CREDITS) or ACCESS_MODE_CREDITS).strip().lower()
    return mode == ACCESS_MODE_FULL


def build_new_user_credit_fields(is_exempt: bool = False) -> Dict[str, Any]:
    """Return initial credit fields for a newly created user."""
    if is_exempt:
        return {
            "total_allocated_credits": 0,
            "available_credits": 0,
            "total_credits_consumed": 0,
            "access_mode": ACCESS_MODE_FULL,
        }
    return {
        "total_allocated_credits": DEFAULT_INITIAL_CREDITS,
        "available_credits": DEFAULT_INITIAL_CREDITS,
        "total_credits_consumed": 0,
        "access_mode": ACCESS_MODE_CREDITS,
    }


def compute_credit_metadata(user_doc: Any) -> Dict[str, Any]:
    """Compute normalized credit fields for UserResponse / API payloads."""
    if isinstance(user_doc, dict):
        get_val = user_doc.get
    else:
        get_val = lambda k, d=None: getattr(user_doc, k, d)

    unlimited = is_unlimited_user(user_doc)
    raw_mode = str(get_val("access_mode") or ACCESS_MODE_CREDITS).strip().lower()
    if raw_mode not in VALID_ACCESS_MODES:
        raw_mode = ACCESS_MODE_CREDITS
    if is_trial_exempt_user(user_doc):
        raw_mode = ACCESS_MODE_FULL

    avail = get_val("available_credits")
    alloc = get_val("total_allocated_credits")
    consumed = get_val("total_credits_consumed")

    return {
        "total_allocated_credits": int(alloc) if alloc is not None else (0 if unlimited else DEFAULT_INITIAL_CREDITS),
        "available_credits": int(avail) if avail is not None else (0 if unlimited else DEFAULT_INITIAL_CREDITS),
        "total_credits_consumed": int(consumed) if consumed is not None else 0,
        "access_mode": raw_mode,
        "is_unlimited_credits": unlimited,
    }


async def _broadcast_credit_event(
    user_id: str,
    *,
    available_credits: int,
    total_allocated_credits: int,
    total_credits_consumed: int,
    access_mode: str,
    is_unlimited: bool,
    trial_status: Optional[str] = None,
    is_account_locked: Optional[bool] = None,
    event_type: str = "credits_updated",
) -> None:
    """Best-effort WebSocket broadcast so the navbar and UI update in real time."""
    try:
        from app.core.websocket import manager

        await manager.broadcast_global(
            {
                "type": event_type,
                "user_id": str(user_id),
                "data": {
                    "user_id": str(user_id),
                    "available_credits": available_credits,
                    "total_allocated_credits": total_allocated_credits,
                    "total_credits_consumed": total_credits_consumed,
                    "access_mode": access_mode,
                    "is_unlimited_credits": is_unlimited,
                    "trial_status": trial_status,
                    "is_account_locked": is_account_locked,
                },
            }
        )
    except Exception as exc:
        logger.debug(f"[CREDITS_WS] Broadcast skipped: {exc}")


async def record_credit_transaction(
    db: Any,
    *,
    user_id: str,
    user_email: Optional[str],
    feature_name: str,
    transaction_type: str,
    credits_used: int,
    previous_balance: int,
    new_balance: int,
    tx_status: str = TX_STATUS_COMPLETED,
    operation_id: Optional[str] = None,
    idempotency_key: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
    timestamp: Optional[datetime] = None,
) -> Optional[str]:
    """Insert an immutable credit transaction document."""
    db = _raw_db(db)
    now = timestamp or datetime.now(timezone.utc)
    doc: Dict[str, Any] = {
        "user_id": str(user_id),
        "user_email": user_email,
        "feature_name": feature_name,
        "feature_label": FEATURE_LABELS.get(feature_name, feature_name),
        "transaction_type": transaction_type,
        "credits_used": int(credits_used),
        "previous_balance": int(previous_balance),
        "new_balance": int(new_balance),
        "created_at": now,
        "status": tx_status,
        "operation_id": str(operation_id) if operation_id else None,
        "metadata": metadata or {},
    }
    if idempotency_key:
        doc["idempotency_key"] = str(idempotency_key)

    res = await db["credit_transactions"].insert_one(doc)
    return str(getattr(res, "inserted_id", "")) or None


async def ensure_user_credit_fields(db: Any, user_doc: Dict[str, Any]) -> Dict[str, Any]:
    """Lazily initialize credit fields on legacy user documents that lack them."""
    db = _raw_db(db)
    if not user_doc or user_doc.get("available_credits") is not None:
        return user_doc

    exempt = is_trial_exempt_user(user_doc)
    fields = build_new_user_credit_fields(is_exempt=exempt)
    uid = _lookup_id(user_doc["_id"])
    await db["users"].update_one(
        {"_id": uid, "available_credits": {"$exists": False}},
        {"$set": fields},
    )
    updated = await db["users"].find_one({"_id": uid})
    if updated:
        updated["_id"] = str(updated["_id"])
        return updated
    user_doc.update(fields)
    return user_doc


async def validate_credits_available(
    db: Any,
    *,
    user_id: str,
    amount: int,
    feature_name: str,
) -> Dict[str, Any]:
    """
    Pre-flight validation ONLY (no deduction).
    Verifies the user is not locked/expired and has >= `amount` credits available,
    unless the user has `full_access` or is exempt.
    """
    if amount <= 0:
        return {"valid": True, "unlimited": False, "available_credits": 0}

    db = _raw_db(db)
    uid_str = str(user_id)
    lookup_id = _lookup_id(uid_str)

    user_doc = await db["users"].find_one({"_id": lookup_id})
    if not user_doc:
        admin_doc = await db["admins"].find_one({"_id": lookup_id})
        if admin_doc:
            return {"valid": True, "unlimited": True, "available_credits": 0}
        raise HTTPException(status_code=404, detail="User not found")

    user_doc["_id"] = str(user_doc["_id"])
    user_doc = await ensure_user_credit_fields(db, user_doc)

    if is_unlimited_user(user_doc):
        return {
            "valid": True,
            "unlimited": True,
            "available_credits": int(user_doc.get("available_credits") or 0),
        }

    t_status = str(user_doc.get("trial_status") or TRIAL_STATUS_UNLOCKED).strip().lower()
    if t_status in (TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED):
        raise CreditAccountLockedError(t_status, user_doc.get("lock_reason"))

    avail = int(user_doc.get("available_credits") or 0)
    if avail < int(amount):
        raise InsufficientCreditsError(required=int(amount), available=avail, feature_name=feature_name)

    return {"valid": True, "unlimited": False, "available_credits": avail}


async def consume_credits(
    db: Any,
    *,
    user_id: str,
    amount: int,
    feature_name: str,
    operation_id: Optional[str] = None,
    idempotency_key: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
    auto_lock_on_zero: bool = True,
) -> Dict[str, Any]:
    """
    Atomically validate and deduct `amount` credits from a user's balance.
    - Prevents negative balances and race conditions via MongoDB conditional $inc.
    - Respects `full_access` and exempt users (no deduction, no locking).
    - Supports idempotency keys to avoid duplicate deductions on retries.
    - Automatically locks the account when `available_credits` reaches 0.
    """
    if amount <= 0:
        return {"deducted": 0, "unlimited": False, "already_processed": False}

    db = _raw_db(db)
    uid_str = str(user_id)
    lookup_id = _lookup_id(uid_str)
    now = datetime.now(timezone.utc)

    # 1. Idempotency check
    if idempotency_key:
        existing_tx = await db["credit_transactions"].find_one(
            {"idempotency_key": str(idempotency_key), "status": TX_STATUS_COMPLETED}
        )
        if existing_tx:
            return {
                "already_processed": True,
                "deducted": 0,
                "available_credits": existing_tx.get("new_balance", 0),
                "transaction_id": str(existing_tx.get("_id", "")),
            }

    # 2. Fetch user (or admin) and check exemption / lock
    user_doc = await db["users"].find_one({"_id": lookup_id})
    if not user_doc:
        admin_doc = await db["admins"].find_one({"_id": lookup_id})
        if admin_doc:
            return {
                "deducted": 0,
                "unlimited": True,
                "available_credits": 0,
                "already_processed": False,
            }
        raise HTTPException(status_code=404, detail="User not found")

    user_doc["_id"] = str(user_doc["_id"])
    user_doc = await ensure_user_credit_fields(db, user_doc)

    if is_unlimited_user(user_doc):
        return {
            "deducted": 0,
            "unlimited": True,
            "available_credits": int(user_doc.get("available_credits") or 0),
            "already_processed": False,
        }

    t_status = str(user_doc.get("trial_status") or TRIAL_STATUS_UNLOCKED).strip().lower()
    if t_status in (TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED):
        raise CreditAccountLockedError(t_status, user_doc.get("lock_reason"))

    # 3. Atomic conditional deduction
    updated = await db["users"].find_one_and_update(
        {
            "_id": lookup_id,
            "available_credits": {"$gte": int(amount)},
            "access_mode": {"$ne": ACCESS_MODE_FULL},
            "trial_status": {"$nin": [TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED]},
        },
        {
            "$inc": {
                "available_credits": -int(amount),
                "total_credits_consumed": int(amount),
            },
            "$set": {"updated_at": now},
        },
        return_document=ReturnDocument.AFTER,
    )

    if not updated:
        # Re-read to provide accurate error
        latest = await db["users"].find_one({"_id": lookup_id})
        if not latest:
            raise HTTPException(status_code=404, detail="User not found")
        if is_unlimited_user(latest):
            return {
                "deducted": 0,
                "unlimited": True,
                "available_credits": int(latest.get("available_credits") or 0),
                "already_processed": False,
            }
        latest_status = str(latest.get("trial_status") or TRIAL_STATUS_UNLOCKED).strip().lower()
        if latest_status in (TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED):
            raise CreditAccountLockedError(latest_status, latest.get("lock_reason"))
        avail = int(latest.get("available_credits") or 0)
        raise InsufficientCreditsError(required=int(amount), available=avail, feature_name=feature_name)

    new_balance = int(updated.get("available_credits") or 0)
    prev_balance = new_balance + int(amount)
    total_alloc = int(updated.get("total_allocated_credits") or DEFAULT_INITIAL_CREDITS)
    total_consumed = int(updated.get("total_credits_consumed") or 0)

    # 4. Record transaction (handle duplicate idempotency_key race safely)
    try:
        tx_id = await record_credit_transaction(
            db,
            user_id=uid_str,
            user_email=updated.get("email"),
            feature_name=feature_name,
            transaction_type=TX_TYPE_DEDUCTED,
            credits_used=int(amount),
            previous_balance=prev_balance,
            new_balance=new_balance,
            tx_status=TX_STATUS_COMPLETED,
            operation_id=operation_id,
            idempotency_key=idempotency_key,
            metadata=metadata,
            timestamp=now,
        )
    except DuplicateKeyError:
        # Another identical request already recorded this idempotency_key; roll back our $inc
        await db["users"].update_one(
            {"_id": lookup_id},
            {"$inc": {"available_credits": int(amount), "total_credits_consumed": -int(amount)}},
        )
        existing_tx = await db["credit_transactions"].find_one({"idempotency_key": str(idempotency_key)})
        return {
            "already_processed": True,
            "deducted": 0,
            "available_credits": existing_tx.get("new_balance", prev_balance) if existing_tx else prev_balance,
            "transaction_id": str(existing_tx.get("_id", "")) if existing_tx else None,
        }

    # 5. Auto-lock if credits reached zero
    locked_now = False
    final_status = str(updated.get("trial_status") or TRIAL_STATUS_UNLOCKED).strip().lower()
    if auto_lock_on_zero and new_balance <= 0 and not is_unlimited_user(updated):
        prev_status = final_status
        lock_res = await db["users"].find_one_and_update(
            {
                "_id": lookup_id,
                "available_credits": {"$lte": 0},
                "access_mode": {"$ne": ACCESS_MODE_FULL},
                "trial_status": {"$nin": [TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED]},
            },
            {
                "$set": {
                    "trial_status": TRIAL_STATUS_LOCKED,
                    "locked_at": now,
                    "locked_by": LOCKED_BY_CREDITS_EXHAUSTED,
                    "lock_reason": CREDITS_EXHAUSTED_HEADING,
                    "updated_at": now,
                }
            },
            return_document=ReturnDocument.AFTER,
        )
        if lock_res:
            locked_now = True
            final_status = TRIAL_STATUS_LOCKED
            await log_account_status_change(
                db,
                user_id=uid_str,
                user_email=updated.get("email"),
                previous_status=prev_status,
                new_status=TRIAL_STATUS_LOCKED,
                action="CREDITS_EXHAUSTED_AUTO_LOCK",
                reason=CREDITS_EXHAUSTED_HEADING,
                timestamp=now,
            )

    await _broadcast_credit_event(
        uid_str,
        available_credits=new_balance,
        total_allocated_credits=total_alloc,
        total_credits_consumed=total_consumed,
        access_mode=str(updated.get("access_mode") or ACCESS_MODE_CREDITS),
        is_unlimited=False,
        trial_status=final_status,
        is_account_locked=final_status in (TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED),
        event_type="account_locked" if locked_now else "credits_updated",
    )

    return {
        "deducted": int(amount),
        "unlimited": False,
        "already_processed": False,
        "previous_balance": prev_balance,
        "available_credits": new_balance,
        "total_allocated_credits": total_alloc,
        "total_credits_consumed": total_consumed,
        "account_locked": locked_now,
        "transaction_id": tx_id,
    }


async def refund_credits(
    db: Any,
    *,
    user_id: str,
    amount: int,
    feature_name: str,
    operation_id: Optional[str] = None,
    idempotency_key: Optional[str] = None,
    reason: str = "Operation failed",
) -> Dict[str, Any]:
    """
    Refund credits when an operation fails after credits were deducted.
    Idempotent via `refund:{idempotency_key}` so duplicate refunds cannot occur.
    """
    if amount <= 0:
        return {"refunded": 0}

    db = _raw_db(db)
    uid_str = str(user_id)
    lookup_id = _lookup_id(uid_str)
    now = datetime.now(timezone.utc)
    refund_key = f"refund:{idempotency_key}" if idempotency_key else None

    if refund_key:
        existing_refund = await db["credit_transactions"].find_one({"idempotency_key": refund_key})
        if existing_refund:
            return {"refunded": 0, "already_processed": True}

    user_doc = await db["users"].find_one({"_id": lookup_id})
    if not user_doc or is_unlimited_user(user_doc):
        return {"refunded": 0}

    prev_balance = int(user_doc.get("available_credits") or 0)
    prev_consumed = int(user_doc.get("total_credits_consumed") or 0)
    dec_consumed = min(prev_consumed, int(amount))

    set_fields: Dict[str, Any] = {"updated_at": now}
    # If the account was auto-locked due to credit exhaustion, restore it on refund
    restored_status = None
    if (
        str(user_doc.get("trial_status") or "").lower() == TRIAL_STATUS_LOCKED
        and user_doc.get("locked_by") == LOCKED_BY_CREDITS_EXHAUSTED
    ):
        trial_end = parse_safe_utc_datetime(user_doc.get("trial_end_at"))
        if trial_end and now < trial_end:
            restored_status = TRIAL_STATUS_ACTIVE
        else:
            restored_status = TRIAL_STATUS_UNLOCKED
        set_fields["trial_status"] = restored_status
        set_fields["lock_reason"] = None
        set_fields["unlocked_at"] = now
        set_fields["unlocked_by"] = "SYSTEM_CREDIT_REFUND"

    updated = await db["users"].find_one_and_update(
        {"_id": lookup_id},
        {
            "$inc": {
                "available_credits": int(amount),
                "total_credits_consumed": -dec_consumed,
            },
            "$set": set_fields,
        },
        return_document=ReturnDocument.AFTER,
    )
    if not updated:
        return {"refunded": 0}

    new_balance = int(updated.get("available_credits") or (prev_balance + int(amount)))

    try:
        await record_credit_transaction(
            db,
            user_id=uid_str,
            user_email=updated.get("email"),
            feature_name=feature_name,
            transaction_type=TX_TYPE_REFUNDED,
            credits_used=int(amount),
            previous_balance=prev_balance,
            new_balance=new_balance,
            tx_status=TX_STATUS_REFUNDED,
            operation_id=operation_id,
            idempotency_key=refund_key,
            metadata={"reason": reason},
            timestamp=now,
        )
    except DuplicateKeyError:
        await db["users"].update_one(
            {"_id": lookup_id},
            {"$inc": {"available_credits": -int(amount), "total_credits_consumed": dec_consumed}},
        )
        return {"refunded": 0, "already_processed": True}

    if restored_status:
        await log_account_status_change(
            db,
            user_id=uid_str,
            user_email=updated.get("email"),
            previous_status=TRIAL_STATUS_LOCKED,
            new_status=restored_status,
            action="CREDIT_REFUND_AUTO_UNLOCK",
            reason=f"Refunded {amount} credit(s): {reason}",
            timestamp=now,
        )

    await _broadcast_credit_event(
        uid_str,
        available_credits=new_balance,
        total_allocated_credits=int(updated.get("total_allocated_credits") or DEFAULT_INITIAL_CREDITS),
        total_credits_consumed=int(updated.get("total_credits_consumed") or 0),
        access_mode=str(updated.get("access_mode") or ACCESS_MODE_CREDITS),
        is_unlimited=False,
        trial_status=str(updated.get("trial_status") or TRIAL_STATUS_UNLOCKED),
        is_account_locked=str(updated.get("trial_status") or "").lower() in (TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED),
    )

    return {"refunded": int(amount), "available_credits": new_balance}


def _resolve_restore_status(user_doc: Dict[str, Any], now: datetime) -> str:
    """Choose the appropriate active status when restoring a credit-locked account."""
    trial_end = parse_safe_utc_datetime(user_doc.get("trial_end_at"))
    if trial_end is not None and now < trial_end:
        return TRIAL_STATUS_ACTIVE
    return TRIAL_STATUS_UNLOCKED


async def admin_add_credits(
    db: Any,
    *,
    target_user_id: ObjectId,
    amount: int,
    admin_id: str,
    admin_email: str,
    reason: Optional[str] = None,
    restore_access: bool = True,
) -> Dict[str, Any]:
    """Admin adds `amount` credits to a user's balance without auto-granting extra trial credits."""
    if amount <= 0:
        raise ValueError("Credit amount must be positive")

    now = datetime.now(timezone.utc)
    user_doc = await db["users"].find_one({"_id": target_user_id})
    if not user_doc:
        raise ValueError("User not found")

    user_doc["_id"] = str(user_doc["_id"])
    user_doc = await ensure_user_credit_fields(db, user_doc)

    prev_balance = int(user_doc.get("available_credits") or 0)
    prev_status = str(user_doc.get("trial_status") or TRIAL_STATUS_UNLOCKED).strip().lower()

    set_fields: Dict[str, Any] = {"updated_at": now}
    unlocked_now = False
    new_status = prev_status
    if restore_access and prev_status in (TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED) and (prev_balance + amount) > 0:
        new_status = _resolve_restore_status(user_doc, now)
        set_fields["trial_status"] = new_status
        set_fields["unlocked_at"] = now
        set_fields["unlocked_by"] = admin_email or admin_id
        set_fields["lock_reason"] = None
        set_fields["account_status"] = "Enabled"
        set_fields["is_active"] = True
        unlocked_now = True

    updated = await db["users"].find_one_and_update(
        {"_id": target_user_id},
        {
            "$inc": {
                "available_credits": int(amount),
                "total_allocated_credits": int(amount),
            },
            "$set": set_fields,
        },
        return_document=ReturnDocument.AFTER,
    )
    if not updated:
        raise RuntimeError("Failed to update user credits")

    new_balance = int(updated.get("available_credits") or (prev_balance + int(amount)))
    uid_str = str(updated["_id"])

    await record_credit_transaction(
        db,
        user_id=uid_str,
        user_email=updated.get("email"),
        feature_name=FEATURE_ADMIN_ALLOCATION,
        transaction_type=TX_TYPE_ADDED,
        credits_used=int(amount),
        previous_balance=prev_balance,
        new_balance=new_balance,
        tx_status=TX_STATUS_COMPLETED,
        metadata={"admin_id": admin_id, "admin_email": admin_email, "reason": reason or "Admin credit allocation"},
        timestamp=now,
    )

    if unlocked_now:
        await log_account_status_change(
            db,
            user_id=uid_str,
            user_email=updated.get("email"),
            previous_status=prev_status,
            new_status=new_status,
            action="ADMIN_CREDITS_ADDED_UNLOCK",
            admin_id=admin_id,
            admin_email=admin_email,
            reason=reason or f"Added {amount} credits and restored access",
            timestamp=now,
        )

    await _broadcast_credit_event(
        uid_str,
        available_credits=new_balance,
        total_allocated_credits=int(updated.get("total_allocated_credits") or new_balance),
        total_credits_consumed=int(updated.get("total_credits_consumed") or 0),
        access_mode=str(updated.get("access_mode") or ACCESS_MODE_CREDITS),
        is_unlimited=is_unlimited_user(updated),
        trial_status=new_status,
        is_account_locked=new_status in (TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED),
    )

    updated["_id"] = uid_str
    return updated


async def admin_set_credits(
    db: Any,
    *,
    target_user_id: ObjectId,
    new_balance: int,
    admin_id: str,
    admin_email: str,
    reason: Optional[str] = None,
    restore_access: bool = True,
) -> Dict[str, Any]:
    """Admin sets a user's exact available credit balance."""
    if new_balance < 0:
        raise ValueError("Credit balance cannot be negative")

    now = datetime.now(timezone.utc)
    user_doc = await db["users"].find_one({"_id": target_user_id})
    if not user_doc:
        raise ValueError("User not found")

    user_doc["_id"] = str(user_doc["_id"])
    user_doc = await ensure_user_credit_fields(db, user_doc)

    prev_balance = int(user_doc.get("available_credits") or 0)
    prev_alloc = int(user_doc.get("total_allocated_credits") or 0)
    prev_status = str(user_doc.get("trial_status") or TRIAL_STATUS_UNLOCKED).strip().lower()
    delta = int(new_balance) - prev_balance

    set_fields: Dict[str, Any] = {
        "available_credits": int(new_balance),
        "updated_at": now,
    }
    if delta > 0:
        set_fields["total_allocated_credits"] = prev_alloc + delta

    status_changed = False
    new_status = prev_status
    if new_balance == 0 and not is_unlimited_user(user_doc) and prev_status not in (TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED):
        new_status = TRIAL_STATUS_LOCKED
        set_fields["trial_status"] = TRIAL_STATUS_LOCKED
        set_fields["locked_at"] = now
        set_fields["locked_by"] = admin_email or admin_id
        set_fields["lock_reason"] = CREDITS_EXHAUSTED_HEADING
        status_changed = True
    elif new_balance > 0 and restore_access and prev_status in (TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED):
        new_status = _resolve_restore_status(user_doc, now)
        set_fields["trial_status"] = new_status
        set_fields["unlocked_at"] = now
        set_fields["unlocked_by"] = admin_email or admin_id
        set_fields["lock_reason"] = None
        set_fields["account_status"] = "Enabled"
        set_fields["is_active"] = True
        status_changed = True

    updated = await db["users"].find_one_and_update(
        {"_id": target_user_id},
        {"$set": set_fields},
        return_document=ReturnDocument.AFTER,
    )
    if not updated:
        raise RuntimeError("Failed to update user credits")

    uid_str = str(updated["_id"])
    await record_credit_transaction(
        db,
        user_id=uid_str,
        user_email=updated.get("email"),
        feature_name=FEATURE_ADMIN_ADJUSTMENT,
        transaction_type=TX_TYPE_ADJUSTED,
        credits_used=abs(delta),
        previous_balance=prev_balance,
        new_balance=int(new_balance),
        tx_status=TX_STATUS_COMPLETED,
        metadata={"admin_id": admin_id, "admin_email": admin_email, "reason": reason or "Admin balance adjustment", "delta": delta},
        timestamp=now,
    )

    if status_changed:
        await log_account_status_change(
            db,
            user_id=uid_str,
            user_email=updated.get("email"),
            previous_status=prev_status,
            new_status=new_status,
            action="ADMIN_CREDIT_BALANCE_STATUS_CHANGE",
            admin_id=admin_id,
            admin_email=admin_email,
            reason=reason or f"Balance set to {new_balance}",
            timestamp=now,
        )

    await _broadcast_credit_event(
        uid_str,
        available_credits=int(new_balance),
        total_allocated_credits=int(updated.get("total_allocated_credits") or prev_alloc),
        total_credits_consumed=int(updated.get("total_credits_consumed") or 0),
        access_mode=str(updated.get("access_mode") or ACCESS_MODE_CREDITS),
        is_unlimited=is_unlimited_user(updated),
        trial_status=new_status,
        is_account_locked=new_status in (TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED),
    )

    updated["_id"] = uid_str
    return updated


async def admin_set_access_mode(
    db: Any,
    *,
    target_user_id: ObjectId,
    access_mode: str,
    admin_id: str,
    admin_email: str,
    fallback_credits: Optional[int] = None,
    reason: Optional[str] = None,
) -> Dict[str, Any]:
    """Admin toggles a user between 'credits' and 'full_access' (unlimited)."""
    mode = access_mode.strip().lower()
    if mode not in VALID_ACCESS_MODES:
        raise ValueError("Invalid access_mode")

    now = datetime.now(timezone.utc)
    user_doc = await db["users"].find_one({"_id": target_user_id})
    if not user_doc:
        raise ValueError("User not found")

    user_doc["_id"] = str(user_doc["_id"])
    user_doc = await ensure_user_credit_fields(db, user_doc)

    prev_status = str(user_doc.get("trial_status") or TRIAL_STATUS_UNLOCKED).strip().lower()
    prev_balance = int(user_doc.get("available_credits") or 0)
    prev_alloc = int(user_doc.get("total_allocated_credits") or 0)

    set_fields: Dict[str, Any] = {
        "access_mode": mode,
        "updated_at": now,
    }
    new_status = prev_status
    new_balance = prev_balance

    if mode == ACCESS_MODE_FULL:
        if prev_status in (TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED):
            new_status = TRIAL_STATUS_UNLOCKED
            set_fields["trial_status"] = TRIAL_STATUS_UNLOCKED
            set_fields["unlocked_at"] = now
            set_fields["unlocked_by"] = admin_email or admin_id
            set_fields["lock_reason"] = None
            set_fields["account_status"] = "Enabled"
            set_fields["is_active"] = True
    else:
        if fallback_credits is not None:
            new_balance = int(fallback_credits)
            set_fields["available_credits"] = new_balance
            if new_balance > prev_balance:
                set_fields["total_allocated_credits"] = prev_alloc + (new_balance - prev_balance)
        if new_balance <= 0:
            new_status = TRIAL_STATUS_LOCKED
            set_fields["trial_status"] = TRIAL_STATUS_LOCKED
            set_fields["locked_at"] = now
            set_fields["locked_by"] = LOCKED_BY_CREDITS_EXHAUSTED
            set_fields["lock_reason"] = CREDITS_EXHAUSTED_HEADING
        elif prev_status in (TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED):
            new_status = _resolve_restore_status(user_doc, now)
            set_fields["trial_status"] = new_status
            set_fields["lock_reason"] = None

    updated = await db["users"].find_one_and_update(
        {"_id": target_user_id},
        {"$set": set_fields},
        return_document=ReturnDocument.AFTER,
    )
    if not updated:
        raise RuntimeError("Failed to update access mode")

    uid_str = str(updated["_id"])

    if fallback_credits is not None and mode == ACCESS_MODE_CREDITS and int(fallback_credits) != prev_balance:
        await record_credit_transaction(
            db,
            user_id=uid_str,
            user_email=updated.get("email"),
            feature_name=FEATURE_ADMIN_ADJUSTMENT,
            transaction_type=TX_TYPE_ADJUSTED,
            credits_used=abs(new_balance - prev_balance),
            previous_balance=prev_balance,
            new_balance=new_balance,
            tx_status=TX_STATUS_COMPLETED,
            metadata={"admin_id": admin_id, "admin_email": admin_email, "reason": reason or "Full Access disabled"},
            timestamp=now,
        )

    await log_account_status_change(
        db,
        user_id=uid_str,
        user_email=updated.get("email"),
        previous_status=prev_status,
        new_status=new_status,
        action=f"ADMIN_SET_ACCESS_MODE_{mode.upper()}",
        admin_id=admin_id,
        admin_email=admin_email,
        reason=reason or f"Access mode changed to {mode}",
        timestamp=now,
    )

    await _broadcast_credit_event(
        uid_str,
        available_credits=new_balance,
        total_allocated_credits=int(updated.get("total_allocated_credits") or prev_alloc),
        total_credits_consumed=int(updated.get("total_credits_consumed") or 0),
        access_mode=mode,
        is_unlimited=(mode == ACCESS_MODE_FULL or is_trial_exempt_user(updated)),
        trial_status=new_status,
        is_account_locked=new_status in (TRIAL_STATUS_LOCKED, TRIAL_STATUS_EXPIRED) and mode != ACCESS_MODE_FULL,
    )

    updated["_id"] = uid_str
    return updated


async def get_user_credit_history_and_breakdown(
    db: Any,
    user_id: str,
    limit: int = 50,
    skip: int = 0,
) -> Dict[str, Any]:
    """Fetch paginated credit transaction history and feature-wise consumption breakdown."""
    db = _raw_db(db)
    uid_str = str(user_id)
    cursor = (
        db["credit_transactions"]
        .find({"user_id": uid_str})
        .sort("created_at", -1)
        .skip(skip)
        .limit(limit)
    )
    raw_items = await cursor.to_list(length=limit)
    items: List[Dict[str, Any]] = []
    for doc in raw_items:
        d = dict(doc)
        d["_id"] = str(d.get("_id", ""))
        d["created_at"] = format_utc_iso(parse_safe_utc_datetime(d.get("created_at")))
        items.append(d)

    total_count = await db["credit_transactions"].count_documents({"user_id": uid_str})

    # Feature-wise breakdown (compute in Python from deducted/refunded docs so it works on both Motor & FakeCollection)
    all_usage_cursor = db["credit_transactions"].find(
        {"user_id": uid_str, "transaction_type": {"$in": [TX_TYPE_DEDUCTED, TX_TYPE_REFUNDED]}}
    )
    all_usage = await all_usage_cursor.to_list(length=5000)
    by_feature: Dict[str, Dict[str, Any]] = {}
    for tx in all_usage:
        fname = str(tx.get("feature_name") or "other")
        entry = by_feature.setdefault(
            fname,
            {
                "feature_name": fname,
                "feature_label": FEATURE_LABELS.get(fname, fname),
                "credits_consumed": 0,
                "operations_count": 0,
            },
        )
        amt = int(tx.get("credits_used") or 0)
        if tx.get("transaction_type") == TX_TYPE_DEDUCTED:
            entry["credits_consumed"] += amt
            entry["operations_count"] += 1
        elif tx.get("transaction_type") == TX_TYPE_REFUNDED:
            entry["credits_consumed"] = max(0, entry["credits_consumed"] - amt)

    feature_breakdown = sorted(by_feature.values(), key=lambda x: x["credits_consumed"], reverse=True)
    return {
        "transactions": items,
        "total_transactions": total_count,
        "feature_breakdown": feature_breakdown,
    }
