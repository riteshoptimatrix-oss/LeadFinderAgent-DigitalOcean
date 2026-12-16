from datetime import datetime, timedelta, timezone
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from jose import jwt, JWTError
from pydantic import ValidationError
from motor.motor_asyncio import AsyncIOMotorDatabase
from bson import ObjectId

from app.core.config import settings
from app.core.datetime_utils import parse_safe_utc_datetime
from app.core.rbac import (
    WORKSPACE_ADMIN_ROLES,
    get_role_str,
    is_login_permitted,
    is_platform_admin,
    normalize_account_status,
    resolve_user_tenant_id,
)
from app.db.database import get_db
from app.models.token import TokenPayload
from app.models.user import UserInDB

oauth2_scheme = OAuth2PasswordBearer(tokenUrl=f"{settings.API_V1_STR}/auth/login")


async def _resolve_authenticated_user(
    db: AsyncIOMotorDatabase,
    token: str,
    allow_locked: bool = False,
) -> UserInDB:
    from app.services.trial_service import (
        compute_trial_metadata,
        enforce_user_trial_status,
        get_trial_config,
    )
    from app.services.credit_service import (
        CREDITS_EXHAUSTED_HEADING,
        CREDITS_EXHAUSTED_MESSAGE,
        compute_credit_metadata,
        ensure_user_credit_fields,
    )

    try:
        payload = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[settings.ALGORITHM],
            audience=settings.JWT_AUDIENCE,
            issuer=settings.JWT_ISSUER,
        )
        token_data = TokenPayload(**payload)
    except (JWTError, ValidationError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not token_data.sub or not ObjectId.is_valid(token_data.sub):
        raise HTTPException(status_code=401, detail="Invalid token subject")

    role = getattr(token_data, "role", "user") or "user"
    role_lower = role.lower()
    token_col = (getattr(token_data, "auth_collection", None) or "").lower()

    user = None
    resolved_collection = "users"
    lookup_id = ObjectId(token_data.sub)

    if token_col == "admins":
        user = await db["admins"].find_one({"_id": lookup_id})
        resolved_collection = "admins"
    elif token_col == "users":
        user = await db["users"].find_one({"_id": lookup_id})
        resolved_collection = "users"
    else:
        # Backward compatibility for pre-existing JWT tokens lacking auth_collection
        if role_lower in ("admin", "super_admin", "superadmin"):
            user = await db["admins"].find_one({"_id": lookup_id})
            if user:
                resolved_collection = "admins"
        if user is None:
            user = await db["users"].find_one({"_id": lookup_id})
            resolved_collection = "users"
        if user is None and role_lower not in ("admin", "super_admin", "superadmin"):
            user = await db["admins"].find_one({"_id": lookup_id})
            if user:
                resolved_collection = "admins"

    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User or Admin not found",
            headers={"WWW-Authenticate": "Bearer"},
        )

    permitted, denial_reason = is_login_permitted(user)
    if not permitted:
        raise HTTPException(status_code=403, detail=denial_reason or "Inactive account")

    user = dict(user)
    user["_id"] = str(user["_id"])
    user["auth_collection"] = resolved_collection

    if "role" not in user or not user.get("role"):
        user["role"] = role

    raw_role = user.get("role", role_lower) or role_lower
    user["role"] = raw_role.upper() if isinstance(raw_role, str) else raw_role

    # Normalize account_status cleanly
    user["account_status"] = normalize_account_status(
        user.get("account_status"),
        user.get("is_active"),
    )
    user["is_active"] = user["account_status"] == "Enabled"

    # Platform admin privilege is strictly restricted to platform operators, NEVER workspace admins
    is_plat = is_platform_admin(user)
    user["is_platform_admin"] = is_plat
    if is_plat:
        user["is_superuser"] = True
    else:
        user["is_superuser"] = False

    # Server-side trial expiration enforcement & credit initialization
    if resolved_collection == "users":
        user = await ensure_user_credit_fields(db, user)
        user = await enforce_user_trial_status(db, user)

    credit_meta = compute_credit_metadata(user)
    trial_meta = compute_trial_metadata(user)
    if not allow_locked and trial_meta["is_account_locked"]:
        lock_reason = trial_meta.get("lock_reason")
        if lock_reason == CREDITS_EXHAUSTED_HEADING:
            lock_msg = CREDITS_EXHAUSTED_MESSAGE
        elif trial_meta["trial_status"] == "trial_expired":
            lock_msg = "Your 7-day free trial has expired. Please contact support to unlock your account."
        else:
            lock_msg = "Your account is currently locked. Please contact support to unlock your account."
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "ACCOUNT_LOCKED",
                "trial_status": trial_meta["trial_status"],
                "lock_reason": lock_reason,
                "message": lock_msg,
            },
        )

    user.update(trial_meta)
    user.update(credit_meta)
    if allow_locked:
        try:
            cfg = await get_trial_config(db)
            user["support_whatsapp_number"] = cfg.get("company_whatsapp_number", "")
        except Exception:
            user["support_whatsapp_number"] = ""

    resolved_tenant = resolve_user_tenant_id(user)
    user["tenant_id"] = resolved_tenant
    user["workspace_id"] = resolved_tenant

    # Lightweight throttled activity heartbeat for real-time Online presence tracking
    now_utc = datetime.now(timezone.utc)
    last_active_dt = parse_safe_utc_datetime(user.get("last_active_at"))
    if last_active_dt is None or (now_utc - last_active_dt) >= timedelta(seconds=60):
        user["last_active_at"] = now_utc
        try:
            await db[resolved_collection].update_one(
                {"_id": lookup_id},
                {"$set": {"last_active_at": now_utc}},
            )
        except Exception:
            pass

    from app.core.context import (
        set_current_is_platform_admin,
        set_current_tenant_id,
        set_current_user_id,
        set_current_user_role,
    )

    set_current_user_id(user["_id"])
    set_current_user_role(str(user["role"]))
    set_current_tenant_id(resolved_tenant)
    set_current_is_platform_admin(is_plat)

    if resolved_collection == "admins":
        if "hashed_password" not in user and "password_hash" in user:
            user["hashed_password"] = user["password_hash"]

    if "hashed_password" not in user:
        user["hashed_password"] = ""

    return UserInDB(**user)


async def get_current_user(
    db: AsyncIOMotorDatabase = Depends(get_db),
    token: str = Depends(oauth2_scheme),
) -> UserInDB:
    return await _resolve_authenticated_user(db, token, allow_locked=False)


async def get_current_user_allow_locked(
    db: AsyncIOMotorDatabase = Depends(get_db),
    token: str = Depends(oauth2_scheme),
) -> UserInDB:
    """Allow locked/expired users to fetch their own profile/status for the Account Locked screen."""
    return await _resolve_authenticated_user(db, token, allow_locked=True)


async def get_tenant_db(
    db: AsyncIOMotorDatabase = Depends(get_db),
    current_user: UserInDB = Depends(get_current_user),
):
    """Returns a wrapped database instance that isolates data by user/tenant."""
    from app.db.tenant import TenantDatabase
    return TenantDatabase(db, current_user.id, tenant_id=resolve_user_tenant_id(current_user))


class RequireRole:
    def __init__(self, allowed_roles: list[str]):
        self.allowed_roles = allowed_roles

    def __call__(self, current_user: UserInDB = Depends(get_current_user)):
        user_role = get_role_str(current_user).lower()
        allowed = {r.lower() for r in self.allowed_roles}
        if is_platform_admin(current_user) and (
            "admin" in allowed or "super_admin" in allowed or "owner" in allowed
        ):
            return current_user
        if user_role not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Operation not permitted",
            )
        return current_user


require_workspace_admin = RequireRole(list(WORKSPACE_ADMIN_ROLES))


async def require_platform_admin(
    current_user: UserInDB = Depends(get_current_user),
) -> UserInDB:
    """Restrict access strictly to authorized Platform Super-Admins."""
    if not is_platform_admin(current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Platform administrator privileges required",
        )
    return current_user


async def get_current_superuser(
    current_user: UserInDB = Depends(get_current_user),
) -> UserInDB:
    """Dependency requiring Platform Super-Admin or ADMIN role."""
    if not is_platform_admin(current_user) and not current_user.is_superuser and get_role_str(current_user) != "ADMIN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Superuser privileges required",
        )
    return current_user


async def require_email_automation_access(
    current_user: UserInDB = Depends(get_current_user),
) -> UserInDB:
    """Dependency ensuring the user has access to Email Automation."""
    user_role = get_role_str(current_user)
    if is_platform_admin(current_user) or current_user.is_superuser or user_role in ("ADMIN", "OWNER", "SUPER_ADMIN"):
        return current_user

    if not getattr(current_user, "email_automation_access", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access to Email Automation has been disabled by your administrator.",
        )
    return current_user


async def require_email_testing_access(
    current_user: UserInDB = Depends(require_email_automation_access),
) -> UserInDB:
    """Exclusive access guard for Email Testing (configured via EMAIL_TESTING_ALLOWED_EMAILS)."""
    allowed = {
        e.strip().lower()
        for e in (settings.EMAIL_TESTING_ALLOWED_EMAILS or "").split(",")
        if e.strip()
    }
    user_email = str(getattr(current_user, "email", "") or "").strip().lower()
    if user_email not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: Email Testing is exclusively enabled for authorized user.",
        )
    return current_user


async def require_whatsapp_automation_access(
    current_user: UserInDB = Depends(get_current_user),
) -> UserInDB:
    """Dependency ensuring the user has access to WhatsApp Automation."""
    user_role = get_role_str(current_user)
    if is_platform_admin(current_user) or current_user.is_superuser or user_role in ("ADMIN", "OWNER", "SUPER_ADMIN"):
        return current_user

    if not getattr(current_user, "whatsapp_automation_access", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access to WhatsApp Automation has been disabled by your administrator.",
        )
    return current_user


async def require_cron_leadfinder_access(
    current_user: UserInDB = Depends(get_current_user),
) -> UserInDB:
    """Dependency ensuring the user has access to Cron LeadFinder."""
    user_role = get_role_str(current_user)
    if is_platform_admin(current_user) or current_user.is_superuser or user_role in ("ADMIN", "OWNER", "SUPER_ADMIN"):
        return current_user

    if not getattr(current_user, "cron_leadfinder_access", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access to Cron LeadFinder has been disabled by your administrator.",
        )
    return current_user
