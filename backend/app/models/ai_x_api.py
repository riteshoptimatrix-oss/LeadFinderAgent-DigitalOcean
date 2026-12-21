from datetime import datetime
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class AIXAPIKeyRecord(BaseModel):
    id: str
    user_id: str
    key_prefix: str
    key_last4: Optional[str] = None
    masked_key: str
    status: str  # "active" | "revoked"
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    last_used_at: Optional[datetime] = None
    revoked_at: Optional[datetime] = None
    created_by_admin_email: Optional[str] = None
    revoked_by_admin_email: Optional[str] = None
    total_requests: int = 0
    total_leads_exported: int = 0


class AIXAPIUsageLogItem(BaseModel):
    id: str
    user_id: str
    api_key_id: str
    endpoint: str
    request_method: str
    request_status: int
    leads_exported: int = 0
    ip_address: str = "Unknown"
    created_at: Optional[datetime] = None


class AIXAPIStats(BaseModel):
    total_requests: int = 0
    successful_requests: int = 0
    failed_requests: int = 0
    total_leads_exported: int = 0
    last_used_at: Optional[datetime] = None


class AIXAPIUserSummary(BaseModel):
    has_key: bool = False
    status: str = "not_configured"  # "active" | "revoked" | "not_configured"
    key_prefix: Optional[str] = None
    key_last4: Optional[str] = None
    masked_key: Optional[str] = None
    created_at: Optional[datetime] = None
    last_used_at: Optional[datetime] = None
    revoked_at: Optional[datetime] = None
    total_leads_exported: int = 0
    total_requests: int = 0


class AIXLeadItem(BaseModel):
    id: str
    user_id: str
    name: Optional[str] = None
    business_name: Optional[str] = None
    category: Optional[str] = None
    primary_phone: Optional[str] = None
    phone: Optional[str] = None
    all_phones: List[str] = Field(default_factory=list)
    phones: List[str] = Field(default_factory=list)
    email: Optional[str] = None
    whatsapp_number: Optional[str] = None
    website: Optional[str] = None
    address: Optional[str] = None
    area: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    country: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None


class AIXPaginationMeta(BaseModel):
    current_page: int
    per_page: int
    total_records: int
    total_pages: int


class AIXLeadsExportResponse(BaseModel):
    success: bool = True
    message: str = "Leads fetched successfully"
    data: List[AIXLeadItem] = Field(default_factory=list)
    pagination: AIXPaginationMeta


class AIXAdminActionResponse(BaseModel):
    success: bool = True
    message: str
    user: Dict[str, Any]
    api_key: Optional[str] = None
    key_record: Optional[AIXAPIKeyRecord] = None
    stats: AIXAPIStats = Field(default_factory=AIXAPIStats)
