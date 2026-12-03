from pydantic import BaseModel
from typing import Optional


class Token(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str
    role: str = "USER"
    tenant_id: Optional[str] = None
    is_platform_admin: bool = False
    trial_status: str = "active"
    is_account_locked: bool = False


class TokenPayload(BaseModel):
    sub: Optional[str] = None
    role: str = "user"
    tenant_id: Optional[str] = None
    is_platform_admin: Optional[bool] = False
    auth_collection: Optional[str] = None
    is_impersonated: Optional[bool] = False
    impersonated_by: Optional[str] = None
    admin_email: Optional[str] = None
