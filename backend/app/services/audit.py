from typing import Any, Dict, Optional
from bson import ObjectId

from app.core.context import get_current_tenant_id
from app.core.logger import logger
from app.db.database import get_db
from app.models.audit import ActivityLogCreate, AuditLogCreate


def _infer_audit_category(action: str, resource: Optional[str] = None) -> str:
    upper = (action or "").upper()
    if "ROLE" in upper:
        return "role_management"
    if "STATUS" in upper or "SUSPEND" in upper or "INVIT" in upper:
        return "user_status"
    if "IMPERSONATE" in upper:
        return "impersonation"
    if "EXPORT" in upper:
        return "export"
    if "SETTINGS" in upper:
        return "settings"
    if any(k in upper for k in ("LOGIN", "REGISTER", "PASSWORD", "LOGOUT", "AUTH")):
        return "auth"
    if resource == "users" or "USER" in upper:
        return "user_management"
    return "security"


async def log_audit_action(
    action: str,
    user_id: Optional[str] = None,
    user_email: str = "Unknown",
    resource: Optional[str] = None,
    resource_id: Optional[str] = None,
    ip_address: Optional[str] = None,
    user_agent: Optional[str] = None,
    details: Optional[Dict[str, Any]] = None,
    tenant_id: Optional[str] = None,
    actor_id: Optional[str] = None,
    actor_email: Optional[str] = None,
    target_user_id: Optional[str] = None,
    target_email: Optional[str] = None,
    category: Optional[str] = None,
    db: Optional[Any] = None,
):
    """Asynchronously write a tenant-scoped audit log to MongoDB."""
    target_db = db if db is not None else get_db()
    if target_db is None:
        return

    try:
        resolved_tenant = tenant_id
        if not resolved_tenant and isinstance(details, dict):
            resolved_tenant = details.get("tenant_id")
        if not resolved_tenant and user_id and user_id != "system":
            try:
                u_query = {"_id": ObjectId(user_id)} if ObjectId.is_valid(str(user_id)) else {"_id": user_id}
                u_doc = await target_db["users"].find_one(u_query, {"tenant_id": 1, "workspace_id": 1})
                if u_doc:
                    resolved_tenant = u_doc.get("tenant_id") or u_doc.get("workspace_id") or str(u_doc["_id"])
            except Exception:
                pass
        if not resolved_tenant:
            resolved_tenant = get_current_tenant_id()

        resolved_actor_id = actor_id or (
            str(details.get("admin_id")) if isinstance(details, dict) and details.get("admin_id") else user_id
        )
        resolved_actor_email = actor_email or (
            details.get("admin_email") if isinstance(details, dict) and details.get("admin_email") else user_email
        )

        audit_log = AuditLogCreate(
            user_id=user_id or "system",
            user_email=user_email,
            action=action,
            tenant_id=str(resolved_tenant) if resolved_tenant else None,
            actor_id=str(resolved_actor_id) if resolved_actor_id else None,
            actor_email=resolved_actor_email,
            target_user_id=target_user_id or (resource_id if resource == "users" else None),
            target_email=target_email,
            category=category or _infer_audit_category(action, resource),
            resource=resource,
            resource_id=resource_id,
            ip_address=ip_address,
            user_agent=user_agent,
            details=details,
        )
        await target_db["audit_logs"].insert_one(audit_log.model_dump(by_alias=True))
    except Exception as e:
        logger.error(f"Failed to record audit log: {str(e)}")


async def log_activity_action(
    type: str,
    description: str,
    user_id: str,
    metadata: Optional[Dict[str, Any]] = None,
    tenant_id: Optional[str] = None,
):
    """Asynchronously write an activity log to MongoDB."""
    db = get_db()
    if db is None:
        return

    try:
        resolved_tenant = tenant_id or get_current_tenant_id()
        activity_log = ActivityLogCreate(
            user_id=user_id,
            tenant_id=str(resolved_tenant) if resolved_tenant else None,
            type=type,
            description=description,
            metadata=metadata,
        )
        await db["activity_logs"].insert_one(activity_log.model_dump(by_alias=True))
    except Exception as e:
        logger.error(f"Failed to record activity log: {str(e)}")
