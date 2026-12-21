from __future__ import annotations

import hashlib
import math
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from typing import Any, Deque, Dict, List, Optional, Tuple

from bson.objectid import ObjectId
from fastapi import HTTPException, Request, status

from app.core.config import settings
from app.core.datetime_utils import format_utc_iso, parse_safe_utc_datetime
from app.core.logger import logger
from app.core.rbac import build_user_id_query, is_login_permitted
from app.models.ai_x_api import (
    AIXAPIKeyRecord,
    AIXAPIStats,
    AIXAPIUsageLogItem,
    AIXAPIUserSummary,
    AIXLeadItem,
    AIXLeadsExportResponse,
    AIXPaginationMeta,
)
from app.services.contact_deduplication import normalize_email, normalize_phone
from app.services.phone_resolution_service import is_plausible_phone_string
from app.utils.website_validator import is_valid_website

KEY_PREFIX_TAG = "aix_live_"
_PLACEHOLDER_VALUES = {
    "",
    "null",
    "undefined",
    "n/a",
    "na",
    "none",
    "unknown",
    "-",
    "--",
    "---",
    "not available",
    "not specified",
}

_EXCLUDED_EMAIL_KEYS = {
    "assigned_user_email",
    "assigned_to_email",
    "assigned_email",
    "user_email",
    "owner_email",
    "admin_email",
    "creator_email",
    "sender_email",
    "author_email",
    "account_email",
    "operator_email",
    "system_email",
    "smtp_email",
    "manager_email",
    "client_email",
}


class AIXAuthError(Exception):
    """Structured authentication/authorization error for AI_x external API."""

    def __init__(self, status_code: int, error_code: str, message: str):
        self.status_code = status_code
        self.error_code = error_code
        self.message = message
        super().__init__(message)


# ── Sliding-window per-key / per-IP Rate Limiter ─────────────────────────────

class SlidingWindowRateLimiter:
    """Thread-safe 60-second sliding-window rate limiter for AI_x API requests."""

    def __init__(self, window_seconds: int = 60):
        self.window_seconds = window_seconds
        self._buckets: Dict[str, Deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, bucket_key: str, limit: int) -> Tuple[bool, int, int, int, int]:
        """
        Evaluate whether `bucket_key` is within `limit` requests per window.
        Returns: (allowed, limit, remaining, reset_epoch_seconds, retry_after_seconds)
        """
        now_mono = time.monotonic()
        now_wall = time.time()
        cutoff = now_mono - self.window_seconds

        with self._lock:
            dq = self._buckets[bucket_key]
            while dq and dq[0] <= cutoff:
                dq.popleft()

            if len(dq) >= limit:
                oldest = dq[0]
                retry_after = max(1, math.ceil(self.window_seconds - (now_mono - oldest)))
                reset_epoch = int(now_wall + retry_after)
                return False, limit, 0, reset_epoch, retry_after

            dq.append(now_mono)
            remaining = max(0, limit - len(dq))
            reset_epoch = int(now_wall + self.window_seconds)

            # Periodically prune stale empty buckets to keep memory bounded
            if len(self._buckets) > 2048:
                stale_keys = [k for k, v in self._buckets.items() if not v]
                for k in stale_keys:
                    self._buckets.pop(k, None)

            return True, limit, remaining, reset_epoch, 0

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


ai_x_rate_limiter = SlidingWindowRateLimiter(window_seconds=60)


def reset_ai_x_rate_limiter() -> None:
    """Reset in-memory rate limit buckets (primarily for test isolation)."""
    ai_x_rate_limiter.reset()


# ── Key Generation, Hashing & Formatting Helpers ─────────────────────────────

def generate_raw_api_key() -> str:
    """Generate a cryptographically secure AI_x API key."""
    return f"{KEY_PREFIX_TAG}{secrets.token_urlsafe(32)}"


def hash_api_key(raw_key: str) -> str:
    """One-way SHA-256 hash used for database storage and lookup."""
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def extract_key_prefix(raw_key: str) -> str:
    return raw_key[:16]


def extract_key_last4(raw_key: str) -> str:
    return raw_key[-4:] if len(raw_key) >= 4 else raw_key


def format_masked_key(key_prefix: Optional[str], key_last4: Optional[str] = None) -> str:
    if not key_prefix:
        return "••••••••"
    suffix = key_last4 or "••••"
    return f"{key_prefix}••••••••••••{suffix}"


def _serialize_key_record(doc: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not doc:
        return None
    prefix = doc.get("key_prefix") or ""
    last4 = doc.get("key_last4") or ""
    record = AIXAPIKeyRecord(
        id=str(doc.get("_id") or doc.get("id") or ""),
        user_id=str(doc.get("user_id") or ""),
        key_prefix=prefix,
        key_last4=last4 or None,
        masked_key=format_masked_key(prefix, last4),
        status=str(doc.get("status") or "active"),
        created_at=parse_safe_utc_datetime(doc.get("created_at")),
        updated_at=parse_safe_utc_datetime(doc.get("updated_at")),
        last_used_at=parse_safe_utc_datetime(doc.get("last_used_at")),
        revoked_at=parse_safe_utc_datetime(doc.get("revoked_at")),
        created_by_admin_email=doc.get("created_by_admin_email"),
        revoked_by_admin_email=doc.get("revoked_by_admin_email"),
        total_requests=int(doc.get("total_requests") or 0),
        total_leads_exported=int(doc.get("total_leads_exported") or 0),
    )
    payload = record.model_dump()
    for ts_field in ("created_at", "updated_at", "last_used_at", "revoked_at"):
        payload[ts_field] = format_utc_iso(payload.get(ts_field))
    return payload


# ── Admin Key Management Services ────────────────────────────────────────────

async def get_batch_user_ai_x_api_summaries(
    raw_db: Any,
    user_ids: List[str],
) -> Dict[str, Dict[str, Any]]:
    """Build AI_x API summaries for a page of users without N+1 queries."""
    if not user_ids:
        return {}

    keys_by_user: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    cursor = raw_db["ai_x_api_keys"].find({"user_id": {"$in": user_ids}}).sort("created_at", -1)
    async for doc in cursor:
        uid = str(doc.get("user_id") or "")
        if uid:
            keys_by_user[uid].append(doc)

    summaries: Dict[str, Dict[str, Any]] = {}
    for uid in user_ids:
        user_keys = keys_by_user.get(uid, [])
        if not user_keys:
            summaries[uid] = AIXAPIUserSummary().model_dump()
            continue

        # Prefer active key if present, otherwise most recent key
        active_key = next(
            (k for k in user_keys if str(k.get("status") or "").lower() == "active"),
            None,
        )
        current_key = active_key or user_keys[0]
        total_requests = sum(int(k.get("total_requests") or 0) for k in user_keys)
        total_leads_exported = sum(int(k.get("total_leads_exported") or 0) for k in user_keys)

        last_used_candidates = [
            dt for dt in (parse_safe_utc_datetime(k.get("last_used_at")) for k in user_keys)
            if dt is not None
        ]
        latest_used = max(last_used_candidates) if last_used_candidates else None

        prefix = current_key.get("key_prefix")
        last4 = current_key.get("key_last4")
        summary = AIXAPIUserSummary(
            has_key=True,
            status=str(current_key.get("status") or "active").lower(),
            key_prefix=prefix,
            key_last4=last4,
            masked_key=format_masked_key(prefix, last4),
            created_at=parse_safe_utc_datetime(current_key.get("created_at")),
            last_used_at=latest_used,
            revoked_at=parse_safe_utc_datetime(current_key.get("revoked_at")),
            total_leads_exported=total_leads_exported,
            total_requests=total_requests,
        ).model_dump()
        for ts_field in ("created_at", "last_used_at", "revoked_at"):
            summary[ts_field] = format_utc_iso(summary.get(ts_field))
        summaries[uid] = summary

    return summaries


async def get_user_ai_x_api_details(
    raw_db: Any,
    user_doc: Dict[str, Any],
    logs_limit: int = 25,
) -> Dict[str, Any]:
    """Retrieve complete AI_x API key metadata, aggregate stats, and recent usage logs for a user."""
    uid = str(user_doc.get("_id") or user_doc.get("id") or "")
    keys_cursor = raw_db["ai_x_api_keys"].find({"user_id": uid}).sort("created_at", -1)
    user_keys = await keys_cursor.to_list(length=50)

    active_key = next(
        (k for k in user_keys if str(k.get("status") or "").lower() == "active"),
        None,
    )
    current_key = active_key or (user_keys[0] if user_keys else None)

    logs_cursor = raw_db["ai_x_api_usage_logs"].find({"user_id": uid}).sort("created_at", -1).limit(logs_limit)
    recent_log_docs = await logs_cursor.to_list(length=logs_limit)

    # Compute exact request stats using indexed queries (works seamlessly on both Motor and mock DBs)
    total_requests = await raw_db["ai_x_api_usage_logs"].count_documents({"user_id": uid})
    successful_requests = await raw_db["ai_x_api_usage_logs"].count_documents(
        {"user_id": uid, "request_status": {"$gte": 200, "$lt": 300}}
    )
    failed_requests = max(0, total_requests - successful_requests)

    key_exported_sum = sum(int(k.get("total_leads_exported") or 0) for k in user_keys)
    key_requests_sum = sum(int(k.get("total_requests") or 0) for k in user_keys)
    if total_requests == 0 and key_requests_sum > 0:
        total_requests = key_requests_sum

    last_used_candidates = [
        dt for dt in (parse_safe_utc_datetime(k.get("last_used_at")) for k in user_keys)
        if dt is not None
    ]
    if recent_log_docs:
        top_log_dt = parse_safe_utc_datetime(recent_log_docs[0].get("created_at"))
        if top_log_dt:
            last_used_candidates.append(top_log_dt)
    last_used_at = max(last_used_candidates) if last_used_candidates else None

    stats_payload = AIXAPIStats(
        total_requests=total_requests,
        successful_requests=successful_requests,
        failed_requests=failed_requests,
        total_leads_exported=key_exported_sum,
        last_used_at=last_used_at,
    ).model_dump()
    stats_payload["last_used_at"] = format_utc_iso(stats_payload.get("last_used_at"))

    recent_logs: List[Dict[str, Any]] = []
    for log_doc in recent_log_docs:
        item = AIXAPIUsageLogItem(
            id=str(log_doc.get("_id") or ""),
            user_id=str(log_doc.get("user_id") or ""),
            api_key_id=str(log_doc.get("api_key_id") or ""),
            endpoint=str(log_doc.get("endpoint") or "/api/v1/ai-x/leads"),
            request_method=str(log_doc.get("request_method") or "GET"),
            request_status=int(log_doc.get("request_status") or 200),
            leads_exported=int(log_doc.get("leads_exported") or 0),
            ip_address=str(log_doc.get("ip_address") or "Unknown"),
            created_at=parse_safe_utc_datetime(log_doc.get("created_at")),
        ).model_dump()
        item["created_at"] = format_utc_iso(item.get("created_at"))
        recent_logs.append(item)

    return {
        "has_key": bool(current_key),
        "status": str(current_key.get("status") or "not_configured").lower() if current_key else "not_configured",
        "key_record": _serialize_key_record(current_key),
        "stats": stats_payload,
        "recent_logs": recent_logs,
        "key_history": [_serialize_key_record(k) for k in user_keys],
    }


async def generate_user_api_key(
    raw_db: Any,
    user_doc: Dict[str, Any],
    admin_id: str,
    admin_email: str,
) -> Tuple[str, Dict[str, Any]]:
    """Generate a new active AI_x API key for a user who has no active key."""
    uid = str(user_doc.get("_id") or user_doc.get("id") or "")
    existing_active = await raw_db["ai_x_api_keys"].find_one({"user_id": uid, "status": "active"})
    if existing_active:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="User already has an active AI_x API key. Use Regenerate to replace it.",
        )

    return await _create_and_insert_key(raw_db, uid, admin_id=admin_id, admin_email=admin_email)


async def regenerate_user_api_key(
    raw_db: Any,
    user_doc: Dict[str, Any],
    admin_id: str,
    admin_email: str,
) -> Tuple[str, Dict[str, Any], int]:
    """Revoke any existing active API keys for the user and issue a fresh key."""
    uid = str(user_doc.get("_id") or user_doc.get("id") or "")
    now_utc = datetime.now(timezone.utc)
    revoke_res = await raw_db["ai_x_api_keys"].update_many(
        {"user_id": uid, "status": "active"},
        {
            "$set": {
                "status": "revoked",
                "revoked_at": now_utc,
                "updated_at": now_utc,
                "revoked_by_admin_id": admin_id,
                "revoked_by_admin_email": admin_email,
            }
        },
    )
    revoked_count = int(getattr(revoke_res, "modified_count", 0) or 0)
    raw_key, serialized = await _create_and_insert_key(
        raw_db, uid, admin_id=admin_id, admin_email=admin_email
    )
    return raw_key, serialized, revoked_count


async def revoke_user_api_key(
    raw_db: Any,
    user_doc: Dict[str, Any],
    admin_id: str,
    admin_email: str,
) -> Tuple[Dict[str, Any], int]:
    """Immediately revoke active AI_x API key(s) for the target user."""
    uid = str(user_doc.get("_id") or user_doc.get("id") or "")
    now_utc = datetime.now(timezone.utc)
    revoke_res = await raw_db["ai_x_api_keys"].update_many(
        {"user_id": uid, "status": "active"},
        {
            "$set": {
                "status": "revoked",
                "revoked_at": now_utc,
                "updated_at": now_utc,
                "revoked_by_admin_id": admin_id,
                "revoked_by_admin_email": admin_email,
            }
        },
    )
    revoked_count = int(getattr(revoke_res, "modified_count", 0) or 0)
    if revoked_count == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No active AI_x API key found to revoke.",
        )

    latest = await raw_db["ai_x_api_keys"].find_one({"user_id": uid}, sort=[("created_at", -1)])
    return _serialize_key_record(latest) or {}, revoked_count


async def _create_and_insert_key(
    raw_db: Any,
    user_id: str,
    admin_id: str,
    admin_email: str,
) -> Tuple[str, Dict[str, Any]]:
    raw_key = generate_raw_api_key()
    key_hash = hash_api_key(raw_key)
    now_utc = datetime.now(timezone.utc)
    doc = {
        "_id": ObjectId(),
        "user_id": user_id,
        "api_key_hash": key_hash,
        "key_prefix": extract_key_prefix(raw_key),
        "key_last4": extract_key_last4(raw_key),
        "status": "active",
        "created_at": now_utc,
        "updated_at": now_utc,
        "last_used_at": None,
        "revoked_at": None,
        "created_by_admin_id": admin_id,
        "created_by_admin_email": admin_email,
        "revoked_by_admin_id": None,
        "revoked_by_admin_email": None,
        "total_requests": 0,
        "total_leads_exported": 0,
    }
    await raw_db["ai_x_api_keys"].insert_one(doc)
    serialized = _serialize_key_record(doc) or {}
    return raw_key, serialized


# ── API Authentication & Usage Logging ───────────────────────────────────────

def get_client_ip(request: Request) -> str:
    forwarded_for = request.headers.get("x-forwarded-for")
    if forwarded_for:
        return forwarded_for.split(",")[0].strip()
    real_ip = request.headers.get("x-real-ip")
    if real_ip:
        return real_ip.strip()
    return request.client.host if request.client else "Unknown"


async def record_ai_x_usage_log(
    raw_db: Any,
    *,
    user_id: str,
    api_key_id: str,
    endpoint: str,
    request_method: str,
    request_status: int,
    leads_exported: int,
    ip_address: str,
    user_agent: Optional[str] = None,
    query_params: Optional[Dict[str, Any]] = None,
    duration_ms: Optional[float] = None,
) -> None:
    """Persist API usage activity log and update key aggregate counters without ever logging secrets."""
    now_utc = datetime.now(timezone.utc)
    log_doc = {
        "_id": ObjectId(),
        "user_id": user_id,
        "api_key_id": api_key_id,
        "endpoint": endpoint,
        "request_method": request_method.upper(),
        "request_status": int(request_status),
        "leads_exported": max(0, int(leads_exported)),
        "ip_address": ip_address or "Unknown",
        "user_agent": (user_agent or "")[:256] or None,
        "query_params": query_params or {},
        "duration_ms": round(duration_ms, 2) if duration_ms is not None else None,
        "created_at": now_utc,
    }
    try:
        await raw_db["ai_x_api_usage_logs"].insert_one(log_doc)
    except Exception as exc:
        logger.warning(f"[AI_X_API] Failed to insert usage log: {exc}")

    if api_key_id:
        key_filter = {"_id": ObjectId(api_key_id)} if ObjectId.is_valid(api_key_id) else {"_id": api_key_id}
        try:
            # Update counters cleanly on both real Motor and lightweight mock collections
            inc_ops = {
                "total_requests": 1,
                "total_leads_exported": max(0, int(leads_exported)),
            }
            set_ops: Dict[str, Any] = {"updated_at": now_utc}
            if 200 <= request_status < 300:
                set_ops["last_used_at"] = now_utc

            existing_key = await raw_db["ai_x_api_keys"].find_one(key_filter)
            if existing_key is not None:
                update_res = await raw_db["ai_x_api_keys"].update_one(
                    key_filter,
                    {"$inc": inc_ops, "$set": set_ops},
                )
                # Compatibility fallback if a test fake collection ignores $inc
                if getattr(update_res, "matched_count", 0) > 0 and existing_key.get("total_requests") is not None:
                    refreshed = await raw_db["ai_x_api_keys"].find_one(key_filter)
                    if refreshed and int(refreshed.get("total_requests") or 0) == int(existing_key.get("total_requests") or 0):
                        await raw_db["ai_x_api_keys"].update_one(
                            key_filter,
                            {
                                "$set": {
                                    **set_ops,
                                    "total_requests": int(existing_key.get("total_requests") or 0) + 1,
                                    "total_leads_exported": int(existing_key.get("total_leads_exported") or 0)
                                    + max(0, int(leads_exported)),
                                }
                            },
                        )
        except Exception as exc:
            logger.warning(f"[AI_X_API] Failed to update key counters: {exc}")


async def authenticate_ai_x_request(
    raw_db: Any,
    request: Request,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """
    Validate Bearer API key header, check revocation/active status, and verify owning user.
    Raises AIXAuthError (401 or 403) on invalid, missing, revoked, or inactive credentials.
    """
    auth_header = (request.headers.get("authorization") or "").strip()
    if not auth_header:
        raise AIXAuthError(
            status.HTTP_401_UNAUTHORIZED,
            "UNAUTHORIZED",
            "Missing Authorization header. Expected: Authorization: Bearer YOUR_API_KEY",
        )

    parts = auth_header.split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise AIXAuthError(
            status.HTTP_401_UNAUTHORIZED,
            "UNAUTHORIZED",
            "Invalid Authorization header format. Expected: Authorization: Bearer YOUR_API_KEY",
        )

    raw_token = parts[1].strip()
    if len(raw_token) < 16 or len(raw_token) > 256:
        raise AIXAuthError(
            status.HTTP_401_UNAUTHORIZED,
            "UNAUTHORIZED",
            "Invalid API key.",
        )

    key_hash = hash_api_key(raw_token)
    key_doc = await raw_db["ai_x_api_keys"].find_one({"api_key_hash": key_hash})
    if not key_doc:
        raise AIXAuthError(
            status.HTTP_401_UNAUTHORIZED,
            "UNAUTHORIZED",
            "Invalid API key.",
        )

    key_id = str(key_doc.get("_id") or "")
    key_user_id = str(key_doc.get("user_id") or "")
    ip_address = get_client_ip(request)
    endpoint = request.url.path

    key_status = str(key_doc.get("status") or "").lower()
    if key_status != "active" or key_doc.get("revoked_at") is not None:
        await record_ai_x_usage_log(
            raw_db,
            user_id=key_user_id,
            api_key_id=key_id,
            endpoint=endpoint,
            request_method=request.method,
            request_status=status.HTTP_403_FORBIDDEN,
            leads_exported=0,
            ip_address=ip_address,
            user_agent=request.headers.get("user-agent"),
        )
        raise AIXAuthError(
            status.HTTP_403_FORBIDDEN,
            "API_KEY_REVOKED",
            "API key has been revoked or disabled.",
        )

    user_doc = await raw_db["users"].find_one(build_user_id_query(key_user_id))
    if not user_doc:
        await record_ai_x_usage_log(
            raw_db,
            user_id=key_user_id,
            api_key_id=key_id,
            endpoint=endpoint,
            request_method=request.method,
            request_status=status.HTTP_401_UNAUTHORIZED,
            leads_exported=0,
            ip_address=ip_address,
            user_agent=request.headers.get("user-agent"),
        )
        raise AIXAuthError(
            status.HTTP_401_UNAUTHORIZED,
            "UNAUTHORIZED",
            "Associated user account no longer exists.",
        )

    permitted, denial_reason = is_login_permitted(user_doc)
    if not permitted:
        await record_ai_x_usage_log(
            raw_db,
            user_id=key_user_id,
            api_key_id=key_id,
            endpoint=endpoint,
            request_method=request.method,
            request_status=status.HTTP_403_FORBIDDEN,
            leads_exported=0,
            ip_address=ip_address,
            user_agent=request.headers.get("user-agent"),
        )
        raise AIXAuthError(
            status.HTTP_403_FORBIDDEN,
            "FORBIDDEN",
            denial_reason or "Access denied: user account is inactive or suspended.",
        )

    return key_doc, user_doc


# ── Lead Data Extraction, Deduplication & Mapping ────────────────────────────

def _clean_str(value: Any) -> Optional[str]:
    if value is None:
        return None
    s = str(value).strip()
    if not s or s.lower() in _PLACEHOLDER_VALUES:
        return None
    return s


def _first_non_empty(*values: Any) -> Optional[str]:
    for val in values:
        cleaned = _clean_str(val)
        if cleaned:
            return cleaned
    return None


def _split_multi_phone(value: Any, out: List[str]) -> None:
    if value is None:
        return
    if isinstance(value, (list, tuple)):
        for item in value:
            _split_multi_phone(item, out)
        return
    if isinstance(value, dict):
        for k, v in value.items():
            if isinstance(k, str) and any(
                k.lower().startswith(p) for p in ("user_", "assigned_", "admin_", "creator_")
            ):
                continue
            _split_multi_phone(v, out)
        return
    s = str(value).strip()
    if not s or s.lower() in _PLACEHOLDER_VALUES:
        return
    if any(sep in s for sep in (",", ";", "|", "\n", "\r")):
        for part in re.split(r"[,;\r\n|]+", s):
            part = part.strip()
            if part and is_plausible_phone_string(part):
                out.append(part)
        return
    if is_plausible_phone_string(s):
        out.append(s)


def _dedupe_phones_preserving_best(
    candidates: List[str],
    country_hint: Any = None,
) -> List[str]:
    """
    Deduplicate phone strings without losing valid numbers or returning duplicates.
    Matches identical numbers across domestic vs E.164 formatting (e.g. '9876543210'
    and '+919876543210' when country is India), preferring E.164 / '+' formatting.
    """
    deduped: List[str] = []
    seen_keys: Dict[str, int] = {}

    for raw in candidates:
        s = _clean_str(raw)
        if not s or not is_plausible_phone_string(s):
            continue
        digits = re.sub(r"\D", "", s)
        if digits.startswith("00") and len(digits) > 2:
            digits = digits[2:]
        if not (7 <= len(digits) <= 15):
            continue

        e164 = normalize_phone(s, default_country=country_hint)
        canonical_key = e164 or digits
        # Also detect domestic 10-digit duplicate of an already-seen E.164 number
        alt_key = digits[-10:] if len(digits) >= 10 else digits

        existing_idx: Optional[int] = None
        if canonical_key in seen_keys:
            existing_idx = seen_keys[canonical_key]
        elif digits in seen_keys:
            existing_idx = seen_keys[digits]
        elif alt_key in seen_keys and e164:
            # Only merge on trailing 10 digits when both normalize identically
            prev_e164 = normalize_phone(deduped[seen_keys[alt_key]], default_country=country_hint)
            if prev_e164 and prev_e164 == e164:
                existing_idx = seen_keys[alt_key]

        if existing_idx is not None:
            # Prefer E.164 (+...) representation over bare domestic digits
            if s.startswith("+") and not deduped[existing_idx].startswith("+"):
                deduped[existing_idx] = s
            continue

        idx = len(deduped)
        deduped.append(s)
        seen_keys[canonical_key] = idx
        seen_keys[digits] = idx
        if alt_key:
            seen_keys.setdefault(alt_key, idx)

    return deduped


def _extract_email(doc: Dict[str, Any]) -> Optional[str]:
    cd = doc.get("contact_discovery") if isinstance(doc.get("contact_discovery"), dict) else {}
    ai = doc.get("ai_analysis") if isinstance(doc.get("ai_analysis"), dict) else {}
    contact = doc.get("contact") if isinstance(doc.get("contact"), dict) else {}

    raw_candidates: List[Any] = [
        doc.get("primary_email"),
        doc.get("email"),
        contact.get("email"),
        cd.get("primary_email"),
        cd.get("support_email"),
        cd.get("sales_email"),
        cd.get("hr_email"),
        cd.get("marketing_email"),
    ]
    for seq_source in (
        doc.get("all_emails"),
        doc.get("emails"),
        cd.get("all_emails"),
        cd.get("secondary_emails"),
        ai.get("emails"),
    ):
        if isinstance(seq_source, list):
            raw_candidates.extend(seq_source)
        elif isinstance(seq_source, str):
            raw_candidates.append(seq_source)

    for entry in ai.get("contacts") or []:
        if isinstance(entry, dict) and str(entry.get("type") or "").strip().lower() == "email":
            raw_candidates.append(entry.get("value"))

    for key, val in doc.items():
        if isinstance(key, str) and "email" in key.lower() and key.lower() not in _EXCLUDED_EMAIL_KEYS:
            if not any(key.lower().startswith(p) for p in ("assigned_", "user_", "owner_", "admin_", "creator_", "sender_")):
                if isinstance(val, str):
                    raw_candidates.append(val)

    for cand in raw_candidates:
        if not cand or not isinstance(cand, str):
            continue
        for part in re.split(r"[,;\s]+", cand.strip()):
            norm = normalize_email(part)
            if norm:
                return norm
    return None


def _extract_whatsapp_number(doc: Dict[str, Any], country_hint: Any = None) -> Optional[str]:
    """Extract ONLY explicitly recorded/discovered WhatsApp numbers (never assume regular phone)."""
    cd = doc.get("contact_discovery") if isinstance(doc.get("contact_discovery"), dict) else {}
    ai = doc.get("ai_analysis") if isinstance(doc.get("ai_analysis"), dict) else {}
    contact = doc.get("contact") if isinstance(doc.get("contact"), dict) else {}

    raw_candidates: List[str] = []
    for source in (
        doc.get("whatsapp_number"),
        doc.get("whatsapp"),
        contact.get("whatsapp_number"),
        contact.get("whatsapp"),
        cd.get("whatsapp_numbers"),
        ai.get("whatsapp_numbers"),
        ai.get("whatsapp"),
    ):
        _split_multi_phone(source, raw_candidates)

    for entry in ai.get("contacts") or []:
        if isinstance(entry, dict) and str(entry.get("type") or "").strip().lower() in ("whatsapp", "whatapp"):
            _split_multi_phone(entry.get("value"), raw_candidates)

    deduped = _dedupe_phones_preserving_best(raw_candidates, country_hint=country_hint)
    return deduped[0] if deduped else None


def _extract_website(doc: Dict[str, Any]) -> Optional[str]:
    wi = doc.get("website_information") if isinstance(doc.get("website_information"), dict) else {}
    ai = doc.get("ai_analysis") if isinstance(doc.get("ai_analysis"), dict) else {}
    contact = doc.get("contact") if isinstance(doc.get("contact"), dict) else {}

    candidates: List[Any] = [
        doc.get("website"),
        contact.get("website"),
        wi.get("final_url"),
        wi.get("website_url"),
        ai.get("website"),
    ]
    for entry in ai.get("contacts") or []:
        if isinstance(entry, dict) and str(entry.get("type") or "").strip().lower() == "website":
            candidates.append(entry.get("value"))

    for cand in candidates:
        cleaned = _clean_str(cand)
        if not cleaned:
            continue
        if is_valid_website(cleaned):
            if not cleaned.startswith(("http://", "https://")):
                return f"https://{cleaned}"
            return cleaned
    return None


def _extract_coordinates(doc: Dict[str, Any]) -> Tuple[Optional[float], Optional[float]]:
    """Extract genuine latitude/longitude if stored; never fabricate coordinates."""
    loc = doc.get("location") if isinstance(doc.get("location"), dict) else {}
    coords = doc.get("coordinates")

    lat_val: Any = doc.get("latitude")
    lng_val: Any = doc.get("longitude")

    if (lat_val is None or lng_val is None) and isinstance(coords, dict):
        if "coordinates" in coords and isinstance(coords["coordinates"], (list, tuple)) and len(coords["coordinates"]) >= 2:
            # GeoJSON [longitude, latitude]
            lng_val = coords["coordinates"][0]
            lat_val = coords["coordinates"][1]
        else:
            lat_val = lat_val if lat_val is not None else (coords.get("latitude") or coords.get("lat"))
            lng_val = lng_val if lng_val is not None else (coords.get("longitude") or coords.get("lng") or coords.get("lon"))
    elif (lat_val is None or lng_val is None) and isinstance(coords, (list, tuple)) and len(coords) >= 2:
        lat_val = coords[0]
        lng_val = coords[1]

    if lat_val is None:
        lat_val = loc.get("latitude") if loc.get("latitude") is not None else loc.get("lat")
    if lng_val is None:
        lng_val = loc.get("longitude") if loc.get("longitude") is not None else (loc.get("lng") or loc.get("lon"))

    try:
        if lat_val is None or lng_val is None or isinstance(lat_val, bool) or isinstance(lng_val, bool):
            return None, None
        lat = float(lat_val)
        lng = float(lng_val)
        if not (math.isfinite(lat) and math.isfinite(lng)):
            return None, None
        if not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0):
            return None, None
        return lat, lng
    except (TypeError, ValueError):
        return None, None


def map_lead_document_to_ai_x_item(
    doc: Dict[str, Any],
    authenticated_user_id: str,
    job_keywords: Optional[Dict[str, str]] = None,
) -> AIXLeadItem:
    """
    Map a MongoDB lead document (including enriched bulk-analysis fields) to the
    canonical AI_x export schema without discarding real data or inventing fake data.
    """
    cd = doc.get("contact_discovery") if isinstance(doc.get("contact_discovery"), dict) else {}
    ai = doc.get("ai_analysis") if isinstance(doc.get("ai_analysis"), dict) else {}
    wi = doc.get("website_information") if isinstance(doc.get("website_information"), dict) else {}
    loc = doc.get("location") if isinstance(doc.get("location"), dict) else {}
    contact = doc.get("contact") if isinstance(doc.get("contact"), dict) else {}
    identity = doc.get("identity") if isinstance(doc.get("identity"), dict) else {}
    intel = doc.get("lead_intelligence") if isinstance(doc.get("lead_intelligence"), dict) else {}
    bi = doc.get("business_intelligence") if isinstance(doc.get("business_intelligence"), dict) else {}
    business = doc.get("business") if isinstance(doc.get("business"), dict) else {}

    # Preserve original lead ID and user ID
    lead_id = str(doc.get("_id") or doc.get("id") or doc.get("lead_id") or "")
    lead_user_id = str(
        doc.get("user_id")
        or doc.get("assigned_to")
        or doc.get("created_by")
        or authenticated_user_id
    )

    # Names: preserve separate contact person name when present, and business name cleanly
    business_name = _first_non_empty(
        doc.get("business_name"),
        doc.get("company_name"),
        doc.get("name"),
    )
    person_name = _first_non_empty(
        doc.get("contact_person"),
        doc.get("owner_name"),
        doc.get("person_name"),
        doc.get("contact_name"),
        cd.get("person_name"),
        cd.get("contact_name"),
        cd.get("name"),
    )
    name = person_name or _first_non_empty(doc.get("name"), business_name)

    # Category resolution (direct -> search_keyword -> linked search_job -> AI/BI fallback)
    job_id_str = str(doc.get("source_job_id") or doc.get("job_id") or doc.get("search_job_id") or "")
    job_kw = (job_keywords or {}).get(job_id_str)
    raw_category = _first_non_empty(
        doc.get("category"),
        doc.get("search_keyword"),
        doc.get("keyword"),
        doc.get("google_category"),
        job_kw,
        identity.get("primary_category"),
        intel.get("lead_category"),
        bi.get("industry"),
        business.get("industry"),
        ai.get("industry"),
    )
    if raw_category and raw_category.upper() == "UNCATEGORIZED":
        raw_category = _first_non_empty(
            doc.get("search_keyword"),
            doc.get("keyword"),
            job_kw,
            intel.get("lead_category"),
            bi.get("industry"),
            ai.get("industry"),
        )
    if raw_category and raw_category.islower():
        raw_category = raw_category.title()

    # Location fields
    country = _first_non_empty(doc.get("country"), loc.get("country"), wi.get("country"))
    state = _first_non_empty(doc.get("state"), doc.get("auto_scraped_state"), loc.get("state"))
    city = _first_non_empty(
        doc.get("city"),
        doc.get("auto_scraped_city"),
        loc.get("city"),
        doc.get("district"),
        doc.get("auto_scraped_district"),
    )
    area = _first_non_empty(
        doc.get("area"),
        doc.get("auto_scraped_area"),
        doc.get("search_area"),
        loc.get("area"),
    )
    address = _first_non_empty(
        doc.get("address"),
        loc.get("address"),
        cd.get("office_address"),
    )
    latitude, longitude = _extract_coordinates(doc)

    # Phones: aggregate across root + contact + contact_discovery + ai_analysis (deduped)
    raw_phone_candidates: List[str] = []
    for source in (
        doc.get("primary_phone"),
        doc.get("phone"),
        doc.get("phone_number"),
        contact.get("primary_phone"),
        contact.get("phone"),
        doc.get("phones"),
        doc.get("all_phones"),
        doc.get("secondary_phones"),
        cd.get("primary_phone"),
        cd.get("secondary_phones"),
        cd.get("phones"),
        cd.get("all_phones"),
        ai.get("phones"),
        ai.get("phone"),
    ):
        _split_multi_phone(source, raw_phone_candidates)

    for entry in ai.get("contacts") or []:
        if isinstance(entry, dict) and str(entry.get("type") or "").strip().lower() in (
            "phone",
            "mobile",
            "telephone",
            "tel",
        ):
            _split_multi_phone(entry.get("value"), raw_phone_candidates)

    # Include explicit whatsapp_numbers in all_phones if valid (deduplicated)
    for wa_src in (
        doc.get("whatsapp_number"),
        doc.get("whatsapp"),
        cd.get("whatsapp_numbers"),
        ai.get("whatsapp_numbers"),
        ai.get("whatsapp"),
    ):
        _split_multi_phone(wa_src, raw_phone_candidates)

    all_phones = _dedupe_phones_preserving_best(raw_phone_candidates, country_hint=country)

    explicit_primary = _first_non_empty(doc.get("primary_phone"), contact.get("primary_phone"), cd.get("primary_phone"))
    if explicit_primary and is_plausible_phone_string(explicit_primary):
        primary_phone = explicit_primary
    else:
        primary_phone = all_phones[0] if all_phones else None

    explicit_main = _first_non_empty(doc.get("phone"), doc.get("phone_number"), contact.get("phone"))
    if explicit_main and is_plausible_phone_string(explicit_main):
        main_phone = explicit_main
    else:
        main_phone = primary_phone

    email = _extract_email(doc)
    whatsapp_number = _extract_whatsapp_number(doc, country_hint=country)
    website = _extract_website(doc)

    return AIXLeadItem(
        id=lead_id,
        user_id=lead_user_id,
        name=name,
        business_name=business_name,
        category=raw_category,
        primary_phone=primary_phone,
        phone=main_phone,
        all_phones=all_phones,
        phones=list(all_phones),
        email=email,
        whatsapp_number=whatsapp_number,
        website=website,
        address=address,
        area=area,
        city=city,
        state=state,
        country=country,
        latitude=latitude,
        longitude=longitude,
    )


# ── Query Construction & Execution ───────────────────────────────────────────

def parse_strict_filter_datetime(
    raw_value: Optional[str],
    *,
    param_name: str,
    end_of_day: bool = False,
) -> Optional[datetime]:
    """Parse YYYY-MM-DD or ISO-8601 timestamp strictly, raising 422 on malformed values."""
    if raw_value is None:
        return None
    cleaned = str(raw_value).strip()
    if not cleaned:
        return None

    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", cleaned):
        try:
            dt = datetime.strptime(cleaned, "%Y-%m-%d").replace(tzinfo=timezone.utc)
            if end_of_day:
                return dt.replace(hour=23, minute=59, second=59, microsecond=999999)
            return dt
        except ValueError:
            raise HTTPException(
                status_code=422,
                detail=f"Invalid {param_name} calendar date: '{cleaned}'. Expected YYYY-MM-DD or ISO-8601 timestamp.",
            )

    # Restore '+' in timezone offsets if a caller passed an unencoded '+00:00' in URL query
    cleaned = re.sub(r"(T\d{2}:\d{2}:\d{2}(?:\.\d+)?) (\d{2}:\d{2})$", r"\1+\2", cleaned)
    iso_candidate = cleaned[:-1] + "+00:00" if cleaned.endswith(("Z", "z")) else cleaned
    try:
        dt = datetime.fromisoformat(iso_candidate)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        else:
            dt = dt.astimezone(timezone.utc)
        return dt
    except ValueError:
        raise HTTPException(
            status_code=422,
            detail=f"Invalid {param_name} timestamp: '{cleaned}'. Expected YYYY-MM-DD or ISO-8601 timestamp.",
        )


def build_user_lead_isolation_query(user_doc: Dict[str, Any]) -> Dict[str, Any]:
    """Strict user-level isolation filter so a key ONLY ever accesses its owner's visible leads."""
    uid_str = str(user_doc.get("_id") or user_doc.get("id") or "")
    user_email = str(user_doc.get("email") or "").strip()

    ownership_or: List[Dict[str, Any]] = [
        {"user_id": uid_str},
        {"assigned_to": uid_str},
        {"created_by": uid_str},
    ]
    if ObjectId.is_valid(uid_str):
        uid_oid = ObjectId(uid_str)
        ownership_or.extend([
            {"user_id": uid_oid},
            {"assigned_to": uid_oid},
            {"created_by": uid_oid},
        ])
    if user_email:
        ownership_or.append({"assigned_user_email": {"$regex": f"^{re.escape(user_email)}$", "$options": "i"}})

    return {
        "$and": [
            {"$or": ownership_or},
            {"visibility": {"$ne": "hidden"}},
        ]
    }


async def fetch_user_leads_for_ai_x(
    raw_db: Any,
    user_doc: Dict[str, Any],
    *,
    page: int = 1,
    limit: int = 100,
    fetch_all: bool = False,
    search: Optional[str] = None,
    category: Optional[str] = None,
    city: Optional[str] = None,
    state: Optional[str] = None,
    country: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    updated_after: Optional[str] = None,
) -> AIXLeadsExportResponse:
    """Query, filter, paginate, and map leads belonging strictly to `user_doc`."""
    parsed_from = parse_strict_filter_datetime(date_from, param_name="date_from", end_of_day=False)
    parsed_to = parse_strict_filter_datetime(date_to, param_name="date_to", end_of_day=True)
    parsed_updated_after = parse_strict_filter_datetime(updated_after, param_name="updated_after", end_of_day=False)

    if parsed_from and parsed_to and parsed_from > parsed_to:
        raise HTTPException(
            status_code=422,
            detail="date_from cannot be later than date_to.",
        )

    mongo_query = build_user_lead_isolation_query(user_doc)
    clauses: List[Dict[str, Any]] = list(mongo_query["$and"])

    if search and search.strip():
        regex_cond = {"$regex": re.escape(search.strip()), "$options": "i"}
        clauses.append({
            "$or": [
                {"name": regex_cond},
                {"business_name": regex_cond},
                {"company_name": regex_cond},
                {"contact_person": regex_cond},
                {"owner_name": regex_cond},
                {"person_name": regex_cond},
                {"contact_name": regex_cond},
                {"contact_discovery.name": regex_cond},
                {"contact_discovery.person_name": regex_cond},
            ]
        })

    if category and category.strip():
        cat_regex = {"$regex": re.escape(category.strip()), "$options": "i"}
        clauses.append({
            "$or": [
                {"category": cat_regex},
                {"search_keyword": cat_regex},
                {"keyword": cat_regex},
                {"google_category": cat_regex},
                {"lead_intelligence.lead_category": cat_regex},
                {"business_intelligence.industry": cat_regex},
            ]
        })

    if city and city.strip():
        city_regex = {"$regex": re.escape(city.strip()), "$options": "i"}
        clauses.append({
            "$or": [
                {"city": city_regex},
                {"auto_scraped_city": city_regex},
                {"district": city_regex},
                {"auto_scraped_district": city_regex},
                {"location.city": city_regex},
            ]
        })

    if state and state.strip():
        state_regex = {"$regex": re.escape(state.strip()), "$options": "i"}
        clauses.append({
            "$or": [
                {"state": state_regex},
                {"auto_scraped_state": state_regex},
                {"location.state": state_regex},
            ]
        })

    if country and country.strip():
        country_regex = {"$regex": re.escape(country.strip()), "$options": "i"}
        clauses.append({
            "$or": [
                {"country": country_regex},
                {"location.country": country_regex},
                {"website_information.country": country_regex},
            ]
        })

    if parsed_from or parsed_to:
        date_range: Dict[str, Any] = {}
        if parsed_from:
            date_range["$gte"] = parsed_from
        if parsed_to:
            date_range["$lte"] = parsed_to
        clauses.append({"created_at": date_range})

    if parsed_updated_after:
        clauses.append({
            "$or": [
                {"updated_at": {"$gt": parsed_updated_after}},
                {
                    "$and": [
                        {"$or": [{"updated_at": None}, {"updated_at": {"$exists": False}}]},
                        {"created_at": {"$gt": parsed_updated_after}},
                    ]
                },
            ]
        })

    final_query: Dict[str, Any] = {"$and": clauses}
    total_records = int(await raw_db["leads"].count_documents(final_query))

    # Exclude large unrelated audit/crawl blobs so single-call full exports stay fast
    heavy_blob_exclusion = {
        "historical_analyses": 0,
        "website_structure": 0,
        "performanceAudit": 0,
        "securityAudit": 0,
        "seoAudit": 0,
        "uiuxAudit": 0,
        "seo": 0,
        "performance": 0,
        "design": 0,
        "content": 0,
        "mobile": 0,
        "social_media_analysis": 0,
        "images": 0,
        "opening_hours": 0,
    }

    raw_leads: List[Dict[str, Any]] = []
    if fetch_all:
        effective_page = 1
        effective_per_page = total_records
        total_pages = 1 if total_records > 0 else 0
        if total_records > 0:
            cursor = raw_db["leads"].find(final_query, heavy_blob_exclusion).sort("created_at", -1)
            raw_leads = await cursor.to_list(length=None)
    else:
        effective_page = page
        effective_per_page = limit
        total_pages = max(1, math.ceil(total_records / limit)) if total_records > 0 else 0
        skip = (page - 1) * limit
        if total_records > 0 and skip < total_records:
            cursor = (
                raw_db["leads"]
                .find(final_query, heavy_blob_exclusion)
                .sort("created_at", -1)
                .skip(skip)
                .limit(limit)
            )
            raw_leads = await cursor.to_list(length=limit)

    # Batch-lookup search_jobs keywords for any leads missing category/search_keyword
    job_keywords: Dict[str, str] = {}
    missing_job_ids: List[Any] = []
    seen_job_strs = set()
    for lead in raw_leads:
        cat = _clean_str(lead.get("category"))
        if (not cat or cat.upper() == "UNCATEGORIZED") and not _clean_str(lead.get("search_keyword")):
            jid = lead.get("source_job_id") or lead.get("job_id") or lead.get("search_job_id")
            if jid:
                jid_str = str(jid)
                if jid_str not in seen_job_strs:
                    seen_job_strs.add(jid_str)
                    missing_job_ids.append(jid_str)
                    if ObjectId.is_valid(jid_str):
                        missing_job_ids.append(ObjectId(jid_str))

    if missing_job_ids:
        try:
            async for job_doc in raw_db["search_jobs"].find(
                {"_id": {"$in": missing_job_ids}},
                {"keyword": 1, "niche": 1},
            ):
                kw = _clean_str(job_doc.get("keyword") or job_doc.get("niche"))
                if kw:
                    job_keywords[str(job_doc["_id"])] = kw
        except Exception:
            pass

    authenticated_uid = str(user_doc.get("_id") or user_doc.get("id") or "")
    mapped_items = [
        map_lead_document_to_ai_x_item(
            lead,
            authenticated_user_id=authenticated_uid,
            job_keywords=job_keywords,
        )
        for lead in raw_leads
    ]

    return AIXLeadsExportResponse(
        success=True,
        message="Leads fetched successfully",
        data=mapped_items,
        pagination=AIXPaginationMeta(
            current_page=effective_page,
            per_page=effective_per_page,
            total_records=total_records,
            total_pages=total_pages,
        ),
    )
