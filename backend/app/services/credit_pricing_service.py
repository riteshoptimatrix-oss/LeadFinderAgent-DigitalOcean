from datetime import datetime, timezone
import logging
import re
from typing import Any, Dict, List, Optional, Tuple

from bson import ObjectId
from fastapi import HTTPException, status
from pymongo import ReturnDocument

from app.core.datetime_utils import format_utc_iso
from app.services.credit_service import (
    CREDIT_COST_AI_CONTENT,
    CREDIT_COST_AUTO_LEADFINDER,
    CREDIT_COST_EMAIL_AI_TEMPLATE,
    CREDIT_COST_EMAIL_SEND_PER_EMAIL,
    CREDIT_COST_LEAD_SEARCH_PER_LEAD,
    FEATURE_AI_CONTENT,
    FEATURE_AUTO_LEADFINDER,
    FEATURE_EMAIL_AI_TEMPLATE,
    FEATURE_EMAIL_SEND,
    FEATURE_LEAD_SEARCH,
    consume_credits,
    validate_credits_available,
)

logger = logging.getLogger(__name__)

COLLECTION_PRICING_RULES = "credit_pricing_rules"
COLLECTION_PRICING_AUDIT = "credit_pricing_audit_logs"

STATUS_ACTIVE = "active"
STATUS_INACTIVE = "inactive"
VALID_RULE_STATUSES = {STATUS_ACTIVE, STATUS_INACTIVE}

VALID_CREDIT_UNITS = [
    "Per Lead",
    "Per Email",
    "Per Generation",
    "Per Execution",
    "Per Request",
    "Per Action",
]

DEFAULT_CREDIT_PRICING_RULES: List[Dict[str, Any]] = [
    {
        "feature_key": FEATURE_LEAD_SEARCH,
        "feature_name": "Generate 1 Lead",
        "feature_description": "Search and generate 1 business lead from directory/maps.",
        "credit_unit": "Per Lead",
        "credit_cost": CREDIT_COST_LEAD_SEARCH_PER_LEAD,
        "status": STATUS_ACTIVE,
        "is_system_feature": True,
    },
    {
        "feature_key": FEATURE_EMAIL_SEND,
        "feature_name": "Send 1 Email",
        "feature_description": "Send 1 outreach or campaign email via configured SMTP.",
        "credit_unit": "Per Email",
        "credit_cost": CREDIT_COST_EMAIL_SEND_PER_EMAIL,
        "status": STATUS_ACTIVE,
        "is_system_feature": True,
    },
    {
        "feature_key": FEATURE_AI_CONTENT,
        "feature_name": "AI Content Generator – 1 Chat",
        "feature_description": "Generate or modify marketing content in AI Content Generator.",
        "credit_unit": "Per Generation",
        "credit_cost": CREDIT_COST_AI_CONTENT,
        "status": STATUS_ACTIVE,
        "is_system_feature": True,
    },
    {
        "feature_key": FEATURE_EMAIL_AI_TEMPLATE,
        "feature_name": "Email AI – 1 Template Generation",
        "feature_description": "Generate or edit an AI email template in Email AI.",
        "credit_unit": "Per Generation",
        "credit_cost": CREDIT_COST_EMAIL_AI_TEMPLATE,
        "status": STATUS_ACTIVE,
        "is_system_feature": True,
    },
    {
        "feature_key": FEATURE_AUTO_LEADFINDER,
        "feature_name": "Scheduled Auto LeadFinder – 1 Execution",
        "feature_description": "Execute 1 automated or manual Auto LeadFinder pipeline run.",
        "credit_unit": "Per Execution",
        "credit_cost": CREDIT_COST_AUTO_LEADFINDER,
        "status": STATUS_ACTIVE,
        "is_system_feature": True,
    },
]


class FeatureDisabledError(HTTPException):
    """Raised when an operation attempts to use a deactivated credit rule."""

    def __init__(self, feature_key: str, feature_name: str = ""):
        label = feature_name or feature_key
        super().__init__(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "FEATURE_DISABLED",
                "feature_key": feature_key,
                "feature_name": label,
                "message": f"Feature '{label}' is currently inactive and unavailable.",
            },
        )


class FeaturePricingMissingError(HTTPException):
    """Raised when no valid credit configuration exists for a feature."""

    def __init__(self, feature_key: str):
        super().__init__(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "FEATURE_PRICING_UNAVAILABLE",
                "feature_key": feature_key,
                "message": f"No valid credit pricing configuration found for '{feature_key}'. Operation blocked.",
            },
        )


def _slugify_feature_key(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", (name or "").strip().lower()).strip("_")
    return slug or f"feature_{int(datetime.now(timezone.utc).timestamp())}"


def _serialize_rule(doc: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(doc.get("_id", "")),
        "feature_key": doc.get("feature_key", ""),
        "feature_name": doc.get("feature_name", ""),
        "feature_description": doc.get("feature_description", ""),
        "credit_unit": doc.get("credit_unit", "Per Action"),
        "credit_cost": int(doc.get("credit_cost") or 0),
        "status": str(doc.get("status") or STATUS_INACTIVE).lower(),
        "is_system_feature": bool(doc.get("is_system_feature", False)),
        "version": int(doc.get("version") or 1),
        "created_at": format_utc_iso(doc.get("created_at")),
        "updated_at": format_utc_iso(doc.get("updated_at")),
        "updated_by_id": doc.get("updated_by_id"),
        "updated_by_email": doc.get("updated_by_email"),
    }


def _serialize_audit_log(doc: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(doc.get("_id", "")),
        "rule_id": doc.get("rule_id", ""),
        "feature_key": doc.get("feature_key", ""),
        "feature_name": doc.get("feature_name", ""),
        "admin_user_id": doc.get("admin_user_id", ""),
        "admin_email": doc.get("admin_email", ""),
        "action": doc.get("action", ""),
        "previous_credit_cost": doc.get("previous_credit_cost"),
        "new_credit_cost": doc.get("new_credit_cost"),
        "previous_status": doc.get("previous_status"),
        "new_status": doc.get("new_status"),
        "previous_unit": doc.get("previous_unit"),
        "new_unit": doc.get("new_unit"),
        "timestamp": format_utc_iso(doc.get("timestamp")),
    }


def _validate_credit_cost(credit_cost: Any) -> int:
    if isinstance(credit_cost, bool):
        raise HTTPException(status_code=400, detail="Credit cost must be a positive integer.")
    try:
        numeric = float(credit_cost)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Credit cost must be a valid positive integer.")
    if numeric != int(numeric) or int(numeric) < 1:
        raise HTTPException(status_code=400, detail="Credit cost must be a positive whole number (>= 1).")
    if int(numeric) > 1_000_000:
        raise HTTPException(status_code=400, detail="Credit cost exceeds maximum allowed limit.")
    return int(numeric)


def _validate_status(value: str) -> str:
    cleaned = str(value or "").strip().lower()
    if cleaned not in VALID_RULE_STATUSES:
        raise HTTPException(status_code=400, detail="Status must be 'active' or 'inactive'.")
    return cleaned


def _raw_db(db: Any) -> Any:
    """Unwrap TenantDatabase so global pricing rules are never scoped by user_id."""
    return getattr(db, "_db", db)


async def ensure_default_pricing_rules(db: Any) -> None:
    """Seed the initial default credit pricing rules only if the collection is empty."""
    db = _raw_db(db)
    if db is None:
        return
    coll = db[COLLECTION_PRICING_RULES]
    existing_count = await coll.count_documents({})
    if existing_count > 0:
        return

    now = datetime.now(timezone.utc)
    for item in DEFAULT_CREDIT_PRICING_RULES:
        exists = await coll.find_one({"feature_key": item["feature_key"]})
        if exists:
            continue
        doc = {
            **item,
            "version": 1,
            "created_at": now,
            "updated_at": now,
            "updated_by_id": "SYSTEM",
            "updated_by_email": "system@leadfinder",
        }
        await coll.insert_one(doc)
    logger.info("[CreditPricing] Seeded default credit pricing rules.")


async def list_credit_pricing_rules(
    db: Any,
    *,
    search: Optional[str] = None,
    status_filter: Optional[str] = None,
    auto_seed: bool = True,
) -> Dict[str, Any]:
    """Return all configured credit rules and overview statistics."""
    db = _raw_db(db)
    if auto_seed:
        await ensure_default_pricing_rules(db)

    coll = db[COLLECTION_PRICING_RULES]
    all_docs: List[Dict[str, Any]] = []
    cursor = coll.find({}).sort("created_at", 1)
    async for doc in cursor:
        all_docs.append(_serialize_rule(doc))

    total_rules = len(all_docs)
    active_rules = sum(1 for r in all_docs if r["status"] == STATUS_ACTIVE)
    disabled_rules = sum(1 for r in all_docs if r["status"] == STATUS_INACTIVE)
    last_updated = None
    updated_timestamps = [r["updated_at"] for r in all_docs if r.get("updated_at")]
    if updated_timestamps:
        last_updated = max(updated_timestamps)

    filtered = all_docs
    if status_filter and status_filter.strip().lower() in VALID_RULE_STATUSES:
        sf = status_filter.strip().lower()
        filtered = [r for r in filtered if r["status"] == sf]

    if search and search.strip():
        q = search.strip().lower()
        filtered = [
            r
            for r in filtered
            if q in r["feature_name"].lower()
            or q in r["feature_description"].lower()
            or q in r["feature_key"].lower()
            or q in r["credit_unit"].lower()
        ]

    return {
        "rules": filtered,
        "summary": {
            "total_features": total_rules,
            "active_rules": active_rules,
            "disabled_rules": disabled_rules,
            "last_updated": last_updated,
        },
    }


async def get_public_credit_pricing_map(db: Any) -> Dict[str, Any]:
    """Read-only pricing map for authenticated users and frontend synchronization."""
    data = await list_credit_pricing_rules(db, auto_seed=True)
    by_key: Dict[str, Dict[str, Any]] = {}
    for rule in data["rules"]:
        by_key[rule["feature_key"]] = {
            "feature_key": rule["feature_key"],
            "feature_name": rule["feature_name"],
            "feature_description": rule["feature_description"],
            "credit_unit": rule["credit_unit"],
            "credit_cost": rule["credit_cost"],
            "status": rule["status"],
            "is_active": rule["status"] == STATUS_ACTIVE,
            "updated_at": rule["updated_at"],
        }
    return {
        "rules": data["rules"],
        "pricing_by_key": by_key,
        "last_updated": data["summary"]["last_updated"],
    }


async def get_active_feature_pricing(db: Any, feature_key: str) -> Dict[str, Any]:
    """
    Fetch the active credit rule for `feature_key`.
    Fails safely with FeatureDisabledError or FeaturePricingMissingError
    rather than allowing free or unconfigured execution.
    """
    db = _raw_db(db)
    if db is None:
        raise FeaturePricingMissingError(feature_key)

    await ensure_default_pricing_rules(db)
    rule = await db[COLLECTION_PRICING_RULES].find_one({"feature_key": feature_key})
    if not rule:
        raise FeaturePricingMissingError(feature_key)

    rule_status = str(rule.get("status") or STATUS_INACTIVE).strip().lower()
    if rule_status != STATUS_ACTIVE:
        raise FeatureDisabledError(feature_key, rule.get("feature_name", ""))

    cost = rule.get("credit_cost")
    if isinstance(cost, bool) or cost is None or int(cost) < 1:
        raise FeaturePricingMissingError(feature_key)

    return _serialize_rule(rule)


async def calculate_feature_credit_cost(
    db: Any,
    feature_key: str,
    quantity: int = 1,
) -> Tuple[int, int, Dict[str, Any]]:
    """
    Validate active rule and compute total credit cost = unit_cost * quantity.
    Returns (total_cost, unit_cost, serialized_rule).
    """
    rule = await get_active_feature_pricing(db, feature_key)
    unit_cost = int(rule["credit_cost"])
    qty = max(1, int(quantity))
    return unit_cost * qty, unit_cost, rule


async def validate_credits_for_feature(
    db: Any,
    *,
    user_id: str,
    feature_key: str,
    quantity: int = 1,
) -> Dict[str, Any]:
    """
    Pre-flight validation ONLY (no deduction):
    1. Fetch active rule from DB (fails safely if missing or inactive).
    2. Compute total_cost = unit_cost * quantity.
    3. Verify user has enough credits and account is not locked.
    """
    db = _raw_db(db)
    total_cost, unit_cost, rule = await calculate_feature_credit_cost(db, feature_key, quantity)
    res = await validate_credits_available(
        db,
        user_id=user_id,
        amount=total_cost,
        feature_name=feature_key,
    )
    res["unit_credit_cost"] = unit_cost
    res["total_credit_cost"] = total_cost
    res["feature_name"] = rule.get("feature_name", feature_key)
    return res


async def consume_credits_for_feature(
    db: Any,
    *,
    user_id: str,
    feature_key: str,
    quantity: int = 1,
    operation_id: Optional[str] = None,
    idempotency_key: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
    auto_lock_on_zero: bool = True,
) -> Dict[str, Any]:
    """
    Centralized dynamic credit deduction:
    1. Fetch active rule from DB (fails safely if missing or inactive).
    2. Compute total_cost = unit_cost * quantity.
    3. Delegate atomic validation/deduction to `consume_credits`.
    """
    db = _raw_db(db)
    total_cost, unit_cost, rule = await calculate_feature_credit_cost(db, feature_key, quantity)
    enriched_meta = dict(metadata or {})
    enriched_meta.update(
        {
            "feature_key": feature_key,
            "unit_credit_cost": unit_cost,
            "quantity": max(1, int(quantity)),
            "pricing_rule_version": rule.get("version", 1),
        }
    )
    res = await consume_credits(
        db,
        user_id=user_id,
        amount=total_cost,
        feature_name=feature_key,
        operation_id=operation_id,
        idempotency_key=idempotency_key,
        metadata=enriched_meta,
        auto_lock_on_zero=auto_lock_on_zero,
    )
    res["unit_credit_cost"] = unit_cost
    res["total_credit_cost"] = total_cost
    res["feature_name"] = rule.get("feature_name", feature_key)
    return res


async def _record_pricing_audit(
    db: Any,
    *,
    rule_id: str,
    feature_key: str,
    feature_name: str,
    admin_user_id: str,
    admin_email: str,
    action: str,
    previous_credit_cost: Optional[int],
    new_credit_cost: Optional[int],
    previous_status: Optional[str],
    new_status: Optional[str],
    previous_unit: Optional[str] = None,
    new_unit: Optional[str] = None,
) -> None:
    await db[COLLECTION_PRICING_AUDIT].insert_one(
        {
            "rule_id": str(rule_id),
            "feature_key": feature_key,
            "feature_name": feature_name,
            "admin_user_id": str(admin_user_id),
            "admin_email": admin_email,
            "action": action,
            "previous_credit_cost": previous_credit_cost,
            "new_credit_cost": new_credit_cost,
            "previous_status": previous_status,
            "new_status": new_status,
            "previous_unit": previous_unit,
            "new_unit": new_unit,
            "timestamp": datetime.now(timezone.utc),
        }
    )


async def create_credit_pricing_rule(
    db: Any,
    *,
    feature_name: str,
    feature_description: str,
    credit_unit: str,
    credit_cost: Any,
    status_val: str = STATUS_ACTIVE,
    feature_key: Optional[str] = None,
    admin_user_id: str,
    admin_email: str,
) -> Dict[str, Any]:
    await ensure_default_pricing_rules(db)
    name = (feature_name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Feature name is required.")
    desc = (feature_description or "").strip()
    unit = (credit_unit or "Per Action").strip()
    validated_cost = _validate_credit_cost(credit_cost)
    validated_status = _validate_status(status_val)
    key = (feature_key or "").strip().lower() or _slugify_feature_key(name)

    coll = db[COLLECTION_PRICING_RULES]
    existing = await coll.find_one({"feature_key": key})
    if existing:
        raise HTTPException(
            status_code=409,
            detail=f"A credit rule with feature key '{key}' already exists.",
        )

    now = datetime.now(timezone.utc)
    doc = {
        "feature_key": key,
        "feature_name": name,
        "feature_description": desc,
        "credit_unit": unit,
        "credit_cost": validated_cost,
        "status": validated_status,
        "is_system_feature": False,
        "version": 1,
        "created_at": now,
        "updated_at": now,
        "updated_by_id": str(admin_user_id),
        "updated_by_email": admin_email,
    }
    insert_res = await coll.insert_one(doc)
    doc["_id"] = insert_res.inserted_id
    rule_id = str(insert_res.inserted_id)

    await _record_pricing_audit(
        db,
        rule_id=rule_id,
        feature_key=key,
        feature_name=name,
        admin_user_id=admin_user_id,
        admin_email=admin_email,
        action="created",
        previous_credit_cost=None,
        new_credit_cost=validated_cost,
        previous_status=None,
        new_status=validated_status,
        previous_unit=None,
        new_unit=unit,
    )
    return _serialize_rule(doc)


def _rule_lookup_query(rule_id: str) -> Dict[str, Any]:
    if ObjectId.is_valid(rule_id):
        return {"$or": [{"_id": ObjectId(rule_id)}, {"feature_key": rule_id}]}
    return {"feature_key": rule_id}


async def update_credit_pricing_rule(
    db: Any,
    *,
    rule_id: str,
    feature_name: Optional[str] = None,
    feature_description: Optional[str] = None,
    credit_unit: Optional[str] = None,
    credit_cost: Optional[Any] = None,
    status_val: Optional[str] = None,
    expected_version: Optional[int] = None,
    admin_user_id: str,
    admin_email: str,
) -> Dict[str, Any]:
    await ensure_default_pricing_rules(db)
    coll = db[COLLECTION_PRICING_RULES]
    query = _rule_lookup_query(rule_id)
    current = await coll.find_one(query)
    if not current:
        raise HTTPException(status_code=404, detail="Credit pricing rule not found.")

    if expected_version is not None and int(current.get("version") or 1) != int(expected_version):
        raise HTTPException(
            status_code=409,
            detail="This credit rule was modified by another admin. Please refresh and try again.",
        )

    updates: Dict[str, Any] = {
        "updated_at": datetime.now(timezone.utc),
        "updated_by_id": str(admin_user_id),
        "updated_by_email": admin_email,
    }
    if feature_name is not None:
        cleaned_name = feature_name.strip()
        if not cleaned_name:
            raise HTTPException(status_code=400, detail="Feature name cannot be empty.")
        updates["feature_name"] = cleaned_name
    if feature_description is not None:
        updates["feature_description"] = feature_description.strip()
    if credit_unit is not None:
        cleaned_unit = credit_unit.strip()
        if not cleaned_unit:
            raise HTTPException(status_code=400, detail="Credit unit cannot be empty.")
        updates["credit_unit"] = cleaned_unit
    if credit_cost is not None:
        updates["credit_cost"] = _validate_credit_cost(credit_cost)
    if status_val is not None:
        updates["status"] = _validate_status(status_val)

    filter_q = {"_id": current["_id"]}
    if expected_version is not None:
        filter_q["version"] = int(expected_version)

    updated = await coll.find_one_and_update(
        filter_q,
        {"$set": updates, "$inc": {"version": 1}},
        return_document=ReturnDocument.AFTER,
    )
    if not updated:
        raise HTTPException(
            status_code=409,
            detail="Concurrent modification detected. Please refresh and try again.",
        )

    prev_cost = int(current.get("credit_cost") or 0)
    new_cost = int(updated.get("credit_cost") or 0)
    prev_status = str(current.get("status") or STATUS_INACTIVE).lower()
    new_status = str(updated.get("status") or STATUS_INACTIVE).lower()

    if prev_status != new_status and prev_cost == new_cost and updates.get("feature_name") is None:
        action = "activated" if new_status == STATUS_ACTIVE else "deactivated"
    else:
        action = "updated"

    await _record_pricing_audit(
        db,
        rule_id=str(updated["_id"]),
        feature_key=updated.get("feature_key", ""),
        feature_name=updated.get("feature_name", ""),
        admin_user_id=admin_user_id,
        admin_email=admin_email,
        action=action,
        previous_credit_cost=prev_cost,
        new_credit_cost=new_cost,
        previous_status=prev_status,
        new_status=new_status,
        previous_unit=current.get("credit_unit"),
        new_unit=updated.get("credit_unit"),
    )
    return _serialize_rule(updated)


async def delete_credit_pricing_rule(
    db: Any,
    *,
    rule_id: str,
    admin_user_id: str,
    admin_email: str,
) -> Dict[str, Any]:
    await ensure_default_pricing_rules(db)
    coll = db[COLLECTION_PRICING_RULES]
    current = await coll.find_one(_rule_lookup_query(rule_id))
    if not current:
        raise HTTPException(status_code=404, detail="Credit pricing rule not found.")

    if current.get("is_system_feature"):
        raise HTTPException(
            status_code=400,
            detail="Core system feature rules cannot be deleted. You can deactivate them instead.",
        )

    await coll.delete_one({"_id": current["_id"]})
    await _record_pricing_audit(
        db,
        rule_id=str(current["_id"]),
        feature_key=current.get("feature_key", ""),
        feature_name=current.get("feature_name", ""),
        admin_user_id=admin_user_id,
        admin_email=admin_email,
        action="deleted",
        previous_credit_cost=int(current.get("credit_cost") or 0),
        new_credit_cost=None,
        previous_status=str(current.get("status") or STATUS_INACTIVE).lower(),
        new_status=None,
        previous_unit=current.get("credit_unit"),
        new_unit=None,
    )
    return {"deleted": True, "id": str(current["_id"]), "feature_key": current.get("feature_key", "")}


async def list_pricing_audit_logs(
    db: Any,
    *,
    feature_key: Optional[str] = None,
    limit: int = 50,
    skip: int = 0,
) -> Dict[str, Any]:
    coll = db[COLLECTION_PRICING_AUDIT]
    query: Dict[str, Any] = {}
    if feature_key and feature_key.strip():
        query["feature_key"] = feature_key.strip()

    total = await coll.count_documents(query)
    logs: List[Dict[str, Any]] = []
    cursor = coll.find(query).sort("timestamp", -1).skip(skip).limit(limit)
    async for doc in cursor:
        logs.append(_serialize_audit_log(doc))

    return {"logs": logs, "total": total}
