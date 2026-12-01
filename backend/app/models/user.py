from typing import Optional, Any
from pydantic import BaseModel, EmailStr, Field, field_validator, ConfigDict
import re

from enum import Enum

from datetime import datetime

class UserRole(str, Enum):
    ADMIN = "ADMIN"
    MANAGER = "MANAGER"
    VIEWER = "VIEWER"
    USER = "USER"

class EmailSettingsModel(BaseModel):
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_pass: str = ""
    smtp_encryption: str = "TLS"
    smtp_from_email: str = ""
    smtp_sender_name: str = ""
    daily_limit: int = 500
    signature: str = "Best regards,\nThe Growth Team\nwww.example.com"
    track_opens: bool = True
    has_password: bool = False

class EmailProviderMetadata(BaseModel):
    email: Optional[str] = None
    domain: Optional[str] = None
    provider_id: Optional[str] = "custom_domain"
    provider_name: Optional[str] = "Unknown Provider"
    logo_key: Optional[str] = "custom"
    detection_status: Optional[str] = "unknown_custom_domain"
    is_known_provider: bool = False
    detection_method: Optional[str] = None
    mx_hosts: Optional[list[str]] = None
    detected_at: Optional[str] = None

class WhatsAppSettingsModel(BaseModel):
    auto_reply: bool = True
    campaign_limit: int = 250
    api_key: str = ""
    webhook_url: str = "https://api.example.com/webhooks/whatsapp"

class UserBase(BaseModel):
    email: EmailStr
    full_name: Optional[str] = None
    mobile_number: Optional[str] = None
    country: Optional[str] = None
    state: Optional[str] = None
    company_name: Optional[str] = None
    role: UserRole = UserRole.USER
    avatar: Optional[str] = None
    language: Optional[str] = "English (US)"
    timezone: Optional[str] = "UTC-08:00 (Pacific Time)"
    is_active: bool = True
    is_superuser: bool = False
    account_status: str = "Active"
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)
    last_login: Optional[datetime] = None
    
    # Password Reset
    password_reset_token_hash: Optional[str] = None
    password_reset_expires_at: Optional[datetime] = None
    password_reset_requested_at: Optional[datetime] = None
    
    # Integrations
    email_settings: EmailSettingsModel = Field(default_factory=lambda: EmailSettingsModel())
    whatsapp_settings: WhatsAppSettingsModel = Field(default_factory=lambda: WhatsAppSettingsModel())
    email_provider: Optional[EmailProviderMetadata] = None

    # Auto LeadFinder Permissions & Configuration
    auto_leadfinder_access: bool = False
    auto_leadfinder_keyword: Optional[str] = None
    auto_leadfinder_visibility: Optional[str] = "visible"

    # EasyAdServer Permissions & Configuration
    easyadserver_access: bool = False

    # Module Access Permissions (Admin-Controlled User-Wise Access)
    email_automation_access: bool = False
    whatsapp_automation_access: bool = False

    # Demo Account Flag
    is_demo: bool = False

class UserCreate(UserBase):
    password: str = Field(..., min_length=8, max_length=128)
    
    @field_validator('password')
    @classmethod
    def validate_password_strength(cls, v: str) -> str:
        if not re.search(r"[A-Z]", v):
            raise ValueError("Password must contain at least one uppercase letter.")
        if not re.search(r"[a-z]", v):
            raise ValueError("Password must contain at least one lowercase letter.")
        if not re.search(r"[0-9]", v):
            raise ValueError("Password must contain at least one digit.")
        if not re.search(r"[@$!%*?&#^]", v):
            raise ValueError("Password must contain at least one special character.")
        return v

class UserInDB(UserBase):
    id: str = Field(alias="_id")
    hashed_password: str
    easyadserver_token: Optional[str] = None

    @field_validator("id", mode="before")
    @classmethod
    def convert_object_id(cls, v: Any) -> str:
        return str(v)

class UserResponse(UserBase):
    id: str = Field(alias="_id")
    
    model_config = ConfigDict(populate_by_name=True)

    @field_validator("id", mode="before")
    @classmethod
    def convert_object_id(cls, v: Any) -> str:
        return str(v)

class Token(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str

class TokenPayload(BaseModel):
    sub: Optional[str] = None

class UserUpdate(BaseModel):
    full_name: Optional[str] = None
    email: Optional[EmailStr] = None
    company_name: Optional[str] = None
    mobile_number: Optional[str] = None
    country: Optional[str] = None
    state: Optional[str] = None
    role: Optional[UserRole] = None
    avatar: Optional[str] = None
    language: Optional[str] = None
    timezone: Optional[str] = None
    email_settings: Optional[EmailSettingsModel] = None
    whatsapp_settings: Optional[WhatsAppSettingsModel] = None

class ChangePassword(BaseModel):
    current_password: str
    new_password: str = Field(..., min_length=8, max_length=128)
    
    @field_validator('new_password')
    @classmethod
    def validate_password_strength(cls, v: str) -> str:
        if not re.search(r"[A-Z]", v):
            raise ValueError("Password must contain at least one uppercase letter.")
        if not re.search(r"[a-z]", v):
            raise ValueError("Password must contain at least one lowercase letter.")
        if not re.search(r"[0-9]", v):
            raise ValueError("Password must contain at least one digit.")
        if not re.search(r"[@$!%*?&#^]", v):
            raise ValueError("Password must contain at least one special character.")
        return v


class AdminCreateUserRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=6, max_length=128)
    full_name: str = Field(..., min_length=1)
    mobile_number: Optional[str] = None
    company_name: Optional[str] = None
    country: Optional[str] = None
    state: Optional[str] = None
    role: UserRole = UserRole.USER
    account_status: str = "Active"
    is_active: bool = True
    auto_leadfinder_access: Optional[bool] = False
    auto_leadfinder_keyword: Optional[str] = None
    auto_leadfinder_visibility: Optional[str] = "visible"
    easyadserver_access: Optional[bool] = False
    easyadserver_token: Optional[str] = None
    email_automation_access: Optional[bool] = False
    whatsapp_automation_access: Optional[bool] = False

    @field_validator("role", mode="before")
    @classmethod
    def normalize_role(cls, v: Any) -> Any:
        if isinstance(v, str):
            v_upper = v.strip().upper()
            if v_upper in UserRole.__members__:
                return UserRole[v_upper]
        return v


class AdminUpdateUserRequest(BaseModel):
    email: Optional[EmailStr] = None
    full_name: Optional[str] = None
    mobile_number: Optional[str] = None
    company_name: Optional[str] = None
    country: Optional[str] = None
    state: Optional[str] = None
    role: Optional[UserRole] = None
    account_status: Optional[str] = None
    is_active: Optional[bool] = None
    password: Optional[str] = None
    auto_leadfinder_access: Optional[bool] = None
    auto_leadfinder_keyword: Optional[str] = None
    auto_leadfinder_visibility: Optional[str] = None
    easyadserver_access: Optional[bool] = None
    easyadserver_token: Optional[str] = None
    email_automation_access: Optional[bool] = None
    whatsapp_automation_access: Optional[bool] = None

    @field_validator("role", mode="before")
    @classmethod
    def normalize_role(cls, v: Any) -> Any:
        if isinstance(v, str):
            v_upper = v.strip().upper()
            if v_upper in UserRole.__members__:
                return UserRole[v_upper]
        return v

