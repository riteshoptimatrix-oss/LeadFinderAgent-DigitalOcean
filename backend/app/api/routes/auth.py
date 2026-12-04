from typing import Any, List
from pydantic import BaseModel, EmailStr
import random
import secrets
import hashlib
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import OAuth2PasswordRequestForm
from motor.motor_asyncio import AsyncIOMotorDatabase
from slowapi import Limiter
from slowapi.util import get_remote_address
from datetime import timedelta, datetime, timezone
from bson import ObjectId

def _get_client_ip(request: Request) -> str:
    """Resolve real client IP behind reverse proxies (Nginx/DigitalOcean)."""
    forwarded_for = request.headers.get("x-forwarded-for")
    if forwarded_for:
        return forwarded_for.split(",")[0].strip()
    real_ip = request.headers.get("x-real-ip")
    if real_ip:
        return real_ip.strip()
    return get_remote_address(request)


limiter = Limiter(key_func=_get_client_ip)

from app.core import security
from app.core.config import settings
from app.api import dependencies
from app.db.database import get_db
from app.services.audit import log_audit_action
from app.services.auth_email_service import send_password_reset_email
from app.core.rbac import (
    get_role_str,
    is_login_permitted,
    is_platform_admin as check_is_platform_admin,
    normalize_account_status,
    resolve_user_tenant_id,
)
from app.models.token import Token
from app.models.user import UserInDB, UserCreate, UserResponse
from app.models.session import SessionCreate, SessionResponse

router = APIRouter()

@router.post("/login", response_model=Token)
@limiter.limit("5/minute")
async def login_access_token(
    request: Request,
    db: AsyncIOMotorDatabase = Depends(get_db),
    form_data: OAuth2PasswordRequestForm = Depends()
) -> Any:
    # 1. Search Admin collection first
    admin_dict = await db["admins"].find_one({"email": form_data.username})
    if admin_dict:
        if not security.verify_password(form_data.password, admin_dict["password_hash"]):
            raise HTTPException(status_code=400, detail="Incorrect email or password")
        if not admin_dict.get("is_active", True):
            raise HTTPException(status_code=403, detail="Inactive admin account")

        admin_dict["_id"] = str(admin_dict["_id"])
        admin_dict["auth_collection"] = "admins"
        user_id = admin_dict["_id"]
        role = get_role_str(admin_dict) or "ADMIN"
        if role == "USER":
            role = "ADMIN"
        auth_collection = "admins"
        tenant_id = None
        is_plat = True
        user_email = admin_dict["email"]
        user_trial_status = "active"
        user_is_locked = False
    else:
        # 2. Search Users collection
        user_dict = await db["users"].find_one({"email": form_data.username})
        if not user_dict:
            raise HTTPException(status_code=400, detail="Incorrect email or password")

        user_dict["_id"] = str(user_dict["_id"])
        if "id" in user_dict:
            user_dict["id"] = str(user_dict["id"])
        user_dict["auth_collection"] = "users"
        user = UserInDB(**user_dict)

        if not security.verify_password(form_data.password, user.hashed_password):
            raise HTTPException(status_code=400, detail="Incorrect email or password")

        permitted, denial_reason = is_login_permitted(user_dict)
        if not permitted:
            raise HTTPException(status_code=403, detail=denial_reason)

        from app.services.trial_service import compute_trial_metadata, enforce_user_trial_status
        user_dict = await enforce_user_trial_status(db, user_dict)
        trial_meta = compute_trial_metadata(user_dict)

        user_id = user.id
        role = get_role_str(user)
        auth_collection = "users"
        is_plat = check_is_platform_admin(user_dict)
        tenant_id = None if is_plat else resolve_user_tenant_id(user_dict)
        user_email = user.email
        user_trial_status = trial_meta["trial_status"]
        user_is_locked = trial_meta["is_account_locked"]

    now_utc = datetime.now(timezone.utc)
    access_token_expires = timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    refresh_token_expires = timedelta(minutes=settings.REFRESH_TOKEN_EXPIRE_MINUTES)

    token_claims = {
        "role": role,
        "auth_collection": auth_collection,
        "tenant_id": tenant_id,
        "is_platform_admin": is_plat,
    }

    access_token = security.create_access_token(user_id, expires_delta=access_token_expires, additional_claims=token_claims)
    refresh_token = security.create_refresh_token(user_id, expires_delta=refresh_token_expires, additional_claims=token_claims)

    # Store session
    device_info = request.headers.get("user-agent", "Unknown")
    ip_address = request.client.host if request.client else "Unknown"

    session = SessionCreate(
        user_id=user_id,
        tenant_id=tenant_id,
        refresh_token=refresh_token,
        device_info=device_info,
        ip_address=ip_address,
        created_at=now_utc,
        last_seen_at=now_utc,
        expires_at=now_utc + refresh_token_expires,
    )

    await db["sessions"].insert_one(session.model_dump())

    await log_audit_action(
        action="ADMIN_LOGIN" if is_plat else "USER_LOGIN",
        user_id=str(user_id),
        user_email=user_email,
        tenant_id=tenant_id,
        actor_id=str(user_id),
        actor_email=user_email,
        target_user_id=str(user_id),
        target_email=user_email,
        resource="auth",
        resource_id=str(user_id),
        ip_address=ip_address,
        user_agent=device_info,
        db=db,
    )

    # Update last_login, last_active_at, tenant_id backfill (if user), and email provider metadata
    collection = "admins" if auth_collection == "admins" else "users"
    from app.services.email_provider_registry import build_user_provider_snapshot_async
    update_payload = {
        "last_login": now_utc,
        "last_active_at": now_utc,
        "email_provider": await build_user_provider_snapshot_async(user_email),
    }
    if collection == "users" and tenant_id:
        update_payload["tenant_id"] = tenant_id
        update_payload["workspace_id"] = tenant_id
        update_payload["account_status"] = "Enabled"

    await db[collection].update_one(
        {"_id": ObjectId(user_id)},
        {"$set": update_payload},
    )

    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
        "role": role,
        "tenant_id": tenant_id,
        "is_platform_admin": is_plat,
        "trial_status": user_trial_status,
        "is_account_locked": user_is_locked,
    }



@router.post("/register", response_model=UserResponse)
@limiter.limit("5/minute")
async def register_user(
    request: Request,
    user_in: UserCreate,
    db: AsyncIOMotorDatabase = Depends(get_db)
) -> Any:
    # Check if email already registered
    user_dict = await db["users"].find_one({"email": user_in.email})
    if user_dict:
        raise HTTPException(status_code=400, detail="Email already registered")
        
    from app.services.email_provider_registry import build_user_provider_snapshot_async
    from app.services.trial_service import (
        TRIAL_STATUS_ACTIVE,
        build_new_user_trial_fields,
        compute_trial_metadata,
        log_account_status_change,
    )
    from app.services.credit_service import (
        DEFAULT_INITIAL_CREDITS,
        FEATURE_TRIAL_ALLOCATION,
        TX_TYPE_ADDED,
        build_new_user_credit_fields,
        compute_credit_metadata,
        record_credit_transaction,
    )
    hashed_password = security.get_password_hash(user_in.password)
    new_user_oid = ObjectId()
    tenant_id = str(new_user_oid)
    now_utc = datetime.now(timezone.utc)
    trial_fields = await build_new_user_trial_fields(db, now_utc)
    credit_fields = build_new_user_credit_fields(is_exempt=False)
    is_trial_active = trial_fields.get("trial_status") == TRIAL_STATUS_ACTIVE
    user_db = {
        "_id": new_user_oid,
        "email": user_in.email,
        "hashed_password": hashed_password,
        "full_name": user_in.full_name,
        "mobile_number": user_in.mobile_number,
        "country": user_in.country,
        "state": user_in.state,
        "company_name": user_in.company_name,
        "timezone": "UTC",
        "email_provider": await build_user_provider_snapshot_async(user_in.email),
        "is_active": True,
        "is_superuser": False,
        "is_platform_admin": False,
        "tenant_id": tenant_id,
        "workspace_id": tenant_id,
        "role": "USER",
        "account_status": "Enabled",
        "auto_leadfinder_access": True if is_trial_active else False,
        "easyadserver_access": True if is_trial_active else False,
        "email_automation_access": True if is_trial_active else False,
        "whatsapp_automation_access": True if is_trial_active else False,
        **trial_fields,
        **credit_fields,
        "created_at": now_utc,
        "updated_at": now_utc,
        "last_login": None,
        "last_active_at": None,
    }

    result = await db["users"].insert_one(user_db)
    created_user = await db["users"].find_one({"_id": result.inserted_id})

    if is_trial_active:
        await log_account_status_change(
            db,
            user_id=str(result.inserted_id),
            user_email=user_in.email,
            previous_status=None,
            new_status=TRIAL_STATUS_ACTIVE,
            action="TRIAL_ACTIVATED",
            reason="Automatic 7-day free trial activated on registration",
            timestamp=now_utc,
        )

    await record_credit_transaction(
        db,
        user_id=str(result.inserted_id),
        user_email=user_in.email,
        feature_name=FEATURE_TRIAL_ALLOCATION,
        transaction_type=TX_TYPE_ADDED,
        credits_used=DEFAULT_INITIAL_CREDITS,
        previous_balance=0,
        new_balance=DEFAULT_INITIAL_CREDITS,
        metadata={"reason": "7-day free trial initial credit allocation"},
        timestamp=now_utc,
    )

    await log_audit_action(
        action="USER_REGISTER",
        user_id=str(result.inserted_id),
        user_email=user_in.email,
        tenant_id=tenant_id,
        target_user_id=str(result.inserted_id),
        target_email=user_in.email,
        resource="users",
        resource_id=str(result.inserted_id),
        ip_address=request.client.host if request.client else None,
        db=db,
    )

    if created_user:
        created_user.update(compute_trial_metadata(created_user, now_utc=now_utc))
        created_user.update(compute_credit_metadata(created_user))
    return UserResponse(**created_user)

class RefreshTokenRequest(BaseModel):
    refresh_token: str

@router.post("/refresh", response_model=Token)
@limiter.limit("30/minute")
async def refresh_token(
    request: Request,
    body: RefreshTokenRequest,
    db: AsyncIOMotorDatabase = Depends(get_db)
) -> Any:
    session_dict = await db["sessions"].find_one({"refresh_token": body.refresh_token, "is_active": True})
    if not session_dict:
        raise HTTPException(status_code=403, detail="Invalid or expired refresh token")

    now_utc = datetime.now(timezone.utc)
    from app.core.datetime_utils import parse_safe_utc_datetime
    expires_dt = parse_safe_utc_datetime(session_dict.get("expires_at"))
    if expires_dt and expires_dt < now_utc:
        await db["sessions"].update_one({"_id": session_dict["_id"]}, {"$set": {"is_active": False}})
        raise HTTPException(status_code=403, detail="Refresh token expired")

    user_id = session_dict["user_id"]
    admin_user = await db["admins"].find_one({"_id": ObjectId(user_id)})
    if admin_user:
        user = admin_user
        auth_collection = "admins"
        is_plat = True
        role = get_role_str(admin_user) or "ADMIN"
        tenant_id = None
    else:
        user = await db["users"].find_one({"_id": ObjectId(user_id)})
        auth_collection = "users"
        is_plat = check_is_platform_admin(user) if user else False
        role = get_role_str(user) if user else "USER"
        tenant_id = None if is_plat or not user else resolve_user_tenant_id(user)

    if not user:
        raise HTTPException(status_code=401, detail="User not found or inactive")

    permitted, denial_reason = is_login_permitted(user)
    if not permitted:
        raise HTTPException(status_code=403, detail=denial_reason)

    access_token_expires = timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    claims = {
        "role": role,
        "auth_collection": auth_collection,
        "tenant_id": tenant_id,
        "is_platform_admin": is_plat,
    }
    access_token = security.create_access_token(user_id, expires_delta=access_token_expires, additional_claims=claims)

    await db["sessions"].update_one({"_id": session_dict["_id"]}, {"$set": {"last_seen_at": now_utc}})
    await db[auth_collection].update_one({"_id": ObjectId(user_id)}, {"$set": {"last_active_at": now_utc}})

    return {
        "access_token": access_token,
        "refresh_token": body.refresh_token,
        "token_type": "bearer",
        "role": role,
        "tenant_id": tenant_id,
        "is_platform_admin": is_plat,
    }


@router.post("/heartbeat")
async def session_heartbeat(
    current_user: UserInDB = Depends(dependencies.get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db),
):
    """Update authenticated user's real-time activity timestamp."""
    now_utc = datetime.now(timezone.utc)
    col = getattr(current_user, "auth_collection", None) or ("admins" if check_is_platform_admin(current_user) else "users")
    if ObjectId.is_valid(current_user.id):
        await db[col].update_one(
            {"_id": ObjectId(current_user.id)},
            {"$set": {"last_active_at": now_utc}},
        )
    await db["sessions"].update_many(
        {"user_id": current_user.id, "is_active": True},
        {"$set": {"last_seen_at": now_utc}},
    )
    return {"status": "online", "last_active_at": now_utc.isoformat().replace("+00:00", "Z")}

@router.post("/logout")
async def logout(
    request: Request,
    current_user: UserInDB = Depends(dependencies.get_current_user_allow_locked),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    await db["sessions"].update_many(
        {"user_id": current_user.id, "is_active": True},
        {"$set": {"is_active": False}},
    )
    await record_credit_transaction(
        db,
        user_id=str(result.inserted_id),
        user_email=user_in.email,
        feature_name=FEATURE_TRIAL_ALLOCATION,
        transaction_type=TX_TYPE_ADDED,
        credits_used=DEFAULT_INITIAL_CREDITS,
        previous_balance=0,
        new_balance=DEFAULT_INITIAL_CREDITS,
        metadata={"reason": "7-day free trial initial credit allocation"},
        timestamp=now_utc,
    )

    await log_audit_action(
        action="USER_LOGOUT",
        user_id=str(current_user.id),
        user_email=current_user.email,
        tenant_id=getattr(current_user, "tenant_id", None),
        resource="auth",
        resource_id=str(current_user.id),
        ip_address=request.client.host if request.client else None,
        db=db,
    )
    return {"message": "Successfully logged out"}

@router.post("/logout-all")
async def logout_all(
    current_user: UserInDB = Depends(dependencies.get_current_user_allow_locked),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    await db["sessions"].update_many(
        {"user_id": current_user.id, "is_active": True},
        {"$set": {"is_active": False}}
    )
    return {"message": "Successfully logged out of all devices"}

@router.get("/sessions", response_model=List[SessionResponse])
async def get_sessions(
    current_user: UserInDB = Depends(dependencies.get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db)
):
    cursor = db["sessions"].find({"user_id": current_user.id, "is_active": True})
    sessions = await cursor.to_list(length=100)
    for session in sessions:
        session["_id"] = str(session["_id"])
    return sessions

@router.get("/me", response_model=UserResponse)
async def get_me(
    current_user: UserInDB = Depends(dependencies.get_current_user_allow_locked)
):
    return current_user


@router.get("/trial-status")
async def get_trial_status(
    current_user: UserInDB = Depends(dependencies.get_current_user_allow_locked),
    db: AsyncIOMotorDatabase = Depends(get_db),
):
    """Return server-authoritative trial status and company WhatsApp contact."""
    from app.services.trial_service import compute_trial_metadata, get_trial_config
    cfg = await get_trial_config(db)
    meta = compute_trial_metadata(
        current_user,
        support_whatsapp_number=cfg.get("company_whatsapp_number", ""),
    )
    return {
        "email": current_user.email,
        "full_name": current_user.full_name,
        "trial_status": meta["trial_status"],
        "trial_start_at": meta["trial_start_at"],
        "trial_end_at": meta["trial_end_at"],
        "is_trial_used": meta["is_trial_used"],
        "trial_remaining_seconds": meta["trial_remaining_seconds"],
        "is_account_locked": meta["is_account_locked"],
        "lock_reason": meta["lock_reason"],
        "support_whatsapp_number": meta["support_whatsapp_number"],
    }


class ForgotPasswordRequest(BaseModel):
    email: EmailStr

@router.post("/forgot-password")
@limiter.limit("20/hour")
async def forgot_password(
    request: Request,
    body: ForgotPasswordRequest,
    db: AsyncIOMotorDatabase = Depends(get_db)
) -> Any:
    import re
    normalized_email = body.email.strip()
    user_dict = await db["users"].find_one(
        {"email": {"$regex": f"^{re.escape(normalized_email)}$", "$options": "i"}}
    )

    if not user_dict:
        raise HTTPException(
            status_code=404,
            detail="No account found with this email address. Please create a new account."
        )

    if user_dict.get("is_demo") or normalized_email.lower() == (settings.DEMO_USER_EMAIL or "").strip().lower():
        raise HTTPException(
            status_code=403,
            detail="Password reset is disabled for the demo account."
        )

    if not user_dict.get("is_active", True):
        raise HTTPException(
            status_code=403,
            detail="This account is inactive. Please contact support."
        )

    user_id = str(user_dict["_id"])
    now = datetime.utcnow()

    # Invalidate any previous unused reset tokens for this user
    await db["password_reset_tokens"].update_many(
        {"user_id": user_id, "used": False},
        {"$set": {"used": True}}
    )

    raw_token = secrets.token_urlsafe(32)
    hashed_token = hashlib.sha256(raw_token.encode()).hexdigest()
    expires_at = now + timedelta(minutes=15)

    token_doc = {
        "user_id": user_id,
        "hashed_token": hashed_token,
        "expires_at": expires_at,
        "used": False,
        "created_at": now,
        "ip_address": request.client.host if request.client else "Unknown",
        "user_agent": request.headers.get("user-agent", "Unknown")
    }
    await db["password_reset_tokens"].insert_one(token_doc)

    import asyncio
    asyncio.create_task(send_password_reset_email(user_dict["email"], user_dict.get("full_name", "User"), raw_token))

    await record_credit_transaction(
        db,
        user_id=str(result.inserted_id),
        user_email=user_in.email,
        feature_name=FEATURE_TRIAL_ALLOCATION,
        transaction_type=TX_TYPE_ADDED,
        credits_used=DEFAULT_INITIAL_CREDITS,
        previous_balance=0,
        new_balance=DEFAULT_INITIAL_CREDITS,
        metadata={"reason": "7-day free trial initial credit allocation"},
        timestamp=now_utc,
    )

    await log_audit_action(
        action="PASSWORD_RESET_REQUESTED",
        user_id=user_id,
        user_email=user_dict["email"],
        ip_address=request.client.host if request.client else None
    )

    return {"message": "A password reset link has been sent to your email address."}


class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str

@router.get("/validate-reset-token")
@limiter.limit("30/hour")
async def validate_reset_token(request: Request, token: str, db: AsyncIOMotorDatabase = Depends(get_db)):
    if not token or not token.strip():
        raise HTTPException(status_code=400, detail="Reset link expired or invalid.")

    hashed_token = hashlib.sha256(token.encode()).hexdigest()
    token_doc = await db["password_reset_tokens"].find_one({"hashed_token": hashed_token})

    if not token_doc or token_doc.get("used"):
        raise HTTPException(status_code=400, detail="Reset link expired or invalid.")
    if token_doc.get("expires_at") and token_doc["expires_at"] < datetime.utcnow():
        raise HTTPException(status_code=400, detail="Reset link expired or invalid.")

    return {"valid": True, "message": "Token is valid"}

@router.post("/reset-password")
@limiter.limit("20/hour")
async def reset_password(
    request: Request,
    body: ResetPasswordRequest,
    db: AsyncIOMotorDatabase = Depends(get_db)
) -> Any:
    if not body.token or not body.token.strip():
        raise HTTPException(status_code=400, detail="Reset link expired or invalid.")

    from app.models.user import UserCreate
    try:
        UserCreate.validate_password_strength(body.new_password)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    hashed_token = hashlib.sha256(body.token.encode()).hexdigest()
    now = datetime.utcnow()

    # Atomically consume the token so it can never be reused concurrently
    token_doc = await db["password_reset_tokens"].find_one_and_update(
        {
            "hashed_token": hashed_token,
            "used": False,
            "expires_at": {"$gt": now},
        },
        {"$set": {"used": True, "used_at": now}},
    )
    if not token_doc:
        raise HTTPException(status_code=400, detail="Reset link expired or invalid.")

    user_id = token_doc["user_id"]
    from bson.objectid import ObjectId
    user_dict = await db["users"].find_one({"_id": ObjectId(user_id) if len(user_id) == 24 else user_id})
    if not user_dict:
        raise HTTPException(status_code=400, detail="User not found.")

    new_hashed_password = security.get_password_hash(body.new_password)

    await db["users"].update_one(
        {"_id": user_dict["_id"]},
        {"$set": {"hashed_password": new_hashed_password}}
    )

    await db["password_reset_tokens"].update_many(
        {"user_id": user_id, "used": False},
        {"$set": {"used": True}}
    )

    await db["sessions"].update_many(
        {"user_id": {"$in": [user_id, str(user_dict.get("id", user_dict["_id"]))]}, "is_active": True},
        {"$set": {"is_active": False}}
    )
    
    await record_credit_transaction(
        db,
        user_id=str(result.inserted_id),
        user_email=user_in.email,
        feature_name=FEATURE_TRIAL_ALLOCATION,
        transaction_type=TX_TYPE_ADDED,
        credits_used=DEFAULT_INITIAL_CREDITS,
        previous_balance=0,
        new_balance=DEFAULT_INITIAL_CREDITS,
        metadata={"reason": "7-day free trial initial credit allocation"},
        timestamp=now_utc,
    )

    await log_audit_action(
        action="PASSWORD_UPDATED",
        user_id=str(user_dict["_id"]),
        user_email=user_dict["email"],
        ip_address=request.client.host if request.client else None
    )
    
    return {"message": "Password changed successfully."}

