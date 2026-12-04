from typing import Any, Dict, Optional
from fastapi import APIRouter, Depends, Query
from motor.motor_asyncio import AsyncIOMotorDatabase
from pydantic import BaseModel, Field

from app.api.dependencies import require_workspace_admin
from app.db.database import get_db
from app.models.user import UserInDB
from app.services.credit_pricing_service import (
    create_credit_pricing_rule,
    delete_credit_pricing_rule,
    list_credit_pricing_rules,
    list_pricing_audit_logs,
    update_credit_pricing_rule,
)

router = APIRouter()
require_admin = require_workspace_admin


class CreditRuleCreatePayload(BaseModel):
    feature_name: str = Field(..., min_length=1, max_length=120)
    feature_description: str = Field(default="", max_length=500)
    credit_unit: str = Field(default="Per Action", min_length=1, max_length=60)
    credit_cost: int = Field(..., ge=1, le=1_000_000)
    status: str = Field(default="active", pattern="^(active|inactive)$")
    feature_key: Optional[str] = Field(default=None, max_length=80)


class CreditRuleUpdatePayload(BaseModel):
    feature_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    feature_description: Optional[str] = Field(default=None, max_length=500)
    credit_unit: Optional[str] = Field(default=None, min_length=1, max_length=60)
    credit_cost: Optional[int] = Field(default=None, ge=1, le=1_000_000)
    status: Optional[str] = Field(default=None, pattern="^(active|inactive)$")
    version: Optional[int] = Field(default=None, ge=1)


class CreditRuleStatusPayload(BaseModel):
    status: str = Field(..., pattern="^(active|inactive)$")
    version: Optional[int] = Field(default=None, ge=1)


@router.get("/rules", response_model=Dict[str, Any])
async def admin_list_credit_rules(
    search: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Dict[str, Any]:
    return await list_credit_pricing_rules(
        db,
        search=search,
        status_filter=status_filter,
        auto_seed=True,
    )


@router.post("/rules", response_model=Dict[str, Any])
async def admin_create_credit_rule(
    payload: CreditRuleCreatePayload,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Dict[str, Any]:
    rule = await create_credit_pricing_rule(
        db,
        feature_name=payload.feature_name,
        feature_description=payload.feature_description,
        credit_unit=payload.credit_unit,
        credit_cost=payload.credit_cost,
        status_val=payload.status,
        feature_key=payload.feature_key,
        admin_user_id=str(current_admin.id),
        admin_email=current_admin.email,
    )
    return {"rule": rule, "message": "Credit rule created successfully."}


@router.put("/rules/{rule_id}", response_model=Dict[str, Any])
async def admin_update_credit_rule(
    rule_id: str,
    payload: CreditRuleUpdatePayload,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Dict[str, Any]:
    rule = await update_credit_pricing_rule(
        db,
        rule_id=rule_id,
        feature_name=payload.feature_name,
        feature_description=payload.feature_description,
        credit_unit=payload.credit_unit,
        credit_cost=payload.credit_cost,
        status_val=payload.status,
        expected_version=payload.version,
        admin_user_id=str(current_admin.id),
        admin_email=current_admin.email,
    )
    return {"rule": rule, "message": "Credit rule updated successfully."}


@router.patch("/rules/{rule_id}/status", response_model=Dict[str, Any])
async def admin_toggle_credit_rule_status(
    rule_id: str,
    payload: CreditRuleStatusPayload,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Dict[str, Any]:
    rule = await update_credit_pricing_rule(
        db,
        rule_id=rule_id,
        status_val=payload.status,
        expected_version=payload.version,
        admin_user_id=str(current_admin.id),
        admin_email=current_admin.email,
    )
    return {"rule": rule, "message": f"Credit rule marked {payload.status}."}


@router.delete("/rules/{rule_id}", response_model=Dict[str, Any])
async def admin_delete_credit_rule(
    rule_id: str,
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Dict[str, Any]:
    return await delete_credit_pricing_rule(
        db,
        rule_id=rule_id,
        admin_user_id=str(current_admin.id),
        admin_email=current_admin.email,
    )


@router.get("/audit-logs", response_model=Dict[str, Any])
async def admin_list_credit_audit_logs(
    feature_key: Optional[str] = Query(default=None),
    limit: int = Query(50, ge=1, le=200),
    skip: int = Query(0, ge=0),
    current_admin: UserInDB = Depends(require_admin),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Dict[str, Any]:
    return await list_pricing_audit_logs(
        db,
        feature_key=feature_key,
        limit=limit,
        skip=skip,
    )
