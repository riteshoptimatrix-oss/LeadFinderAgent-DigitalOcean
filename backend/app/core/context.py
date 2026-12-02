import contextvars
from typing import Optional

_current_user_id: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar(
    "current_user_id", default=None
)

_current_user_role: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar(
    "current_user_role", default=None
)

_current_tenant_id: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar(
    "current_tenant_id", default=None
)

_current_is_platform_admin: contextvars.ContextVar[bool] = contextvars.ContextVar(
    "current_is_platform_admin", default=False
)


def set_current_user_id(user_id: Optional[str]) -> None:
    _current_user_id.set(user_id)


def get_current_user_id() -> Optional[str]:
    return _current_user_id.get()


def set_current_user_role(role: Optional[str]) -> None:
    _current_user_role.set(role)


def get_current_user_role() -> Optional[str]:
    return _current_user_role.get()


def set_current_tenant_id(tenant_id: Optional[str]) -> None:
    _current_tenant_id.set(tenant_id)


def get_current_tenant_id() -> Optional[str]:
    return _current_tenant_id.get()


def set_current_is_platform_admin(is_platform: bool) -> None:
    _current_is_platform_admin.set(bool(is_platform))


def get_current_is_platform_admin() -> bool:
    return bool(_current_is_platform_admin.get())
