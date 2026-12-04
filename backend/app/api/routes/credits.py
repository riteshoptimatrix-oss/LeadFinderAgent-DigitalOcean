from typing import Any, Dict
from fastapi import APIRouter, Depends, Query
from motor.motor_asyncio import AsyncIOMotorDatabase

from app.api.dependencies import get_current_user_allow_locked
from app.db.database import get_db
from app.models.user import UserInDB
from app.services.credit_service import (
    compute_credit_metadata,
    get_user_credit_history_and_breakdown,
)
from app.services.credit_pricing_service import get_public_credit_pricing_map

router = APIRouter()


@router.get("/me", response_model=Dict[str, Any])
async def get_my_credits(
    current_user: UserInDB = Depends(get_current_user_allow_locked),
) -> Dict[str, Any]:
    """Return the authenticated user's authoritative credit balance and access mode."""
    meta = compute_credit_metadata(current_user)
    return {
        "user_id": str(current_user.id),
        **meta,
        "trial_status": getattr(current_user, "trial_status", "active"),
        "is_account_locked": bool(getattr(current_user, "is_account_locked", False)),
        "lock_reason": getattr(current_user, "lock_reason", None),
        "support_whatsapp_number": getattr(current_user, "support_whatsapp_number", "") or "",
    }


@router.get("/history", response_model=Dict[str, Any])
async def get_my_credit_history(
    limit: int = Query(50, ge=1, le=200),
    skip: int = Query(0, ge=0),
    current_user: UserInDB = Depends(get_current_user_allow_locked),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Dict[str, Any]:
    """Return the authenticated user's credit transaction history and feature breakdown."""
    meta = compute_credit_metadata(current_user)
    history = await get_user_credit_history_and_breakdown(
        db,
        user_id=str(current_user.id),
        limit=limit,
        skip=skip,
    )
    return {
        "user_id": str(current_user.id),
        **meta,
        "support_whatsapp_number": getattr(current_user, "support_whatsapp_number", "") or "",
        **history,
    }


@router.get("/pricing", response_model=Dict[str, Any])
async def get_credit_pricing(
    current_user: UserInDB = Depends(get_current_user_allow_locked),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Dict[str, Any]:
    """Read-only centralized credit pricing configuration for all authenticated users."""
    return await get_public_credit_pricing_map(db)
