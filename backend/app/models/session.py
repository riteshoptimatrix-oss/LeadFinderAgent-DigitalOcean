from datetime import datetime, timezone
from typing import Optional
from pydantic import BaseModel, Field, ConfigDict


class SessionBase(BaseModel):
    user_id: str
    tenant_id: Optional[str] = None
    refresh_token: str
    device_info: Optional[str] = None
    ip_address: Optional[str] = None
    is_active: bool = True


class SessionCreate(SessionBase):
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    last_seen_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    expires_at: datetime


class SessionInDB(SessionCreate):
    id: str = Field(alias="_id")


class SessionResponse(BaseModel):
    user_id: Optional[str] = None
    tenant_id: Optional[str] = None
    id: str = Field(alias="_id")
    device_info: Optional[str] = None
    ip_address: Optional[str] = None
    created_at: datetime
    last_seen_at: Optional[datetime] = None
    is_active: bool

    model_config = ConfigDict(populate_by_name=True)
