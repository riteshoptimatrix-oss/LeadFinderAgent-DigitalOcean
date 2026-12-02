import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routes import admin_activity, admin_users
from app.core.datetime_utils import (
    format_datetime_in_timezone,
    format_utc_iso,
    normalize_workspace_timezone,
    parse_safe_utc_datetime,
)
from app.core.rbac import compute_presence_status, normalize_account_status
from app.core.security import create_access_token, get_password_hash
from app.db.database import get_db


class _FakeCursor:
    def __init__(self, docs: List[Dict[str, Any]]):
        self._docs = list(docs)

    def sort(self, field: str, direction: int):
        self._docs.sort(
            key=lambda d: str(d.get(field) or ""),
            reverse=(direction == -1),
        )
        return self

    def skip(self, n: int):
        self._docs = self._docs[n:]
        return self

    def limit(self, n: int):
        self._docs = self._docs[:n]
        return self

    def __aiter__(self):
        self._iter_idx = 0
        return self

    async def __anext__(self):
        if self._iter_idx >= len(self._docs):
            raise StopAsyncIteration
        item = self._docs[self._iter_idx]
        self._iter_idx += 1
        return item

    async def to_list(self, length: Optional[int] = None):
        if length is None:
            return list(self._docs)
        return list(self._docs[:length])


class _FakeCollection:
    def __init__(self, initial: Optional[List[Dict[str, Any]]] = None):
        self.docs: List[Dict[str, Any]] = list(initial or [])

    @staticmethod
    def _match_condition(val: Any, cond: Any) -> bool:
        if isinstance(cond, re.Pattern):
            return bool(cond.search(str(val or "")))
        if isinstance(cond, dict):
            if "$regex" in cond:
                flags = re.IGNORECASE if "i" in str(cond.get("$options", "")).lower() else 0
                if not re.search(cond["$regex"], str(val or ""), flags):
                    return False
            if "$not" in cond:
                if _FakeCollection._match_condition(val, cond["$not"]):
                    return False
            if "$ne" in cond and val == cond["$ne"]:
                return False
            if "$in" in cond and val not in cond["$in"]:
                return False
            if "$nin" in cond:
                for item in cond["$nin"]:
                    if isinstance(item, re.Pattern):
                        if item.search(str(val or "")):
                            return False
                    elif val == item:
                        return False
            if "$gte" in cond:
                v_cmp = parse_safe_utc_datetime(val) or val
                c_cmp = parse_safe_utc_datetime(cond["$gte"]) or cond["$gte"]
                if v_cmp is None or v_cmp < c_cmp:
                    return False
            if "$lte" in cond:
                v_cmp = parse_safe_utc_datetime(val) or val
                c_cmp = parse_safe_utc_datetime(cond["$lte"]) or cond["$lte"]
                if v_cmp is None or v_cmp > c_cmp:
                    return False
            if "$exists" in cond:
                exists = val is not None
                if bool(cond["$exists"]) != exists:
                    return False
            return True
        return val == cond

    @classmethod
    def _matches(cls, doc: Dict[str, Any], query: Optional[Dict[str, Any]]) -> bool:
        if not query:
            return True
        for k, v in query.items():
            if k == "$or":
                if not any(cls._matches(doc, sub) for sub in v):
                    return False
            elif k == "$and":
                if not all(cls._matches(doc, sub) for sub in v):
                    return False
            else:
                val = doc.get(k)
                if not cls._match_condition(val, v):
                    return False
        return True

    def find(self, query: Optional[Dict[str, Any]] = None, _proj: Any = None):
        matched = [dict(d) for d in self.docs if self._matches(d, query)]
        return _FakeCursor(matched)

    async def find_one(self, query: Optional[Dict[str, Any]] = None, _proj: Any = None, sort: Any = None):
        for d in self.docs:
            if self._matches(d, query):
                return dict(d)
        return None

    async def count_documents(self, query: Optional[Dict[str, Any]] = None) -> int:
        return sum(1 for d in self.docs if self._matches(d, query))

    async def insert_one(self, doc: Dict[str, Any]):
        d = dict(doc)
        d.setdefault("_id", ObjectId())
        self.docs.append(d)
        return type("InsertRes", (), {"inserted_id": d["_id"]})()

    async def update_one(self, query: Dict[str, Any], update: Dict[str, Any], upsert: bool = False):
        for d in self.docs:
            if self._matches(d, query):
                for k, v in update.get("$set", {}).items():
                    d[k] = v
                return type("UpdateRes", (), {"modified_count": 1, "matched_count": 1})()
        if upsert:
            new_doc = {k: v for k, v in query.items() if not k.startswith("$") and not isinstance(v, dict)}
            new_doc.setdefault("_id", ObjectId())
            for k, v in update.get("$set", {}).items():
                new_doc[k] = v
            self.docs.append(new_doc)
            return type("UpdateRes", (), {"modified_count": 1, "matched_count": 1})()
        return type("UpdateRes", (), {"modified_count": 0, "matched_count": 0})()

    async def update_many(self, query: Dict[str, Any], update: Dict[str, Any]):
        count = 0
        for d in self.docs:
            if self._matches(d, query):
                for k, v in update.get("$set", {}).items():
                    d[k] = v
                count += 1
        return type("UpdateRes", (), {"modified_count": count, "matched_count": count})()

    async def delete_one(self, query: Dict[str, Any]):
        for idx, d in enumerate(self.docs):
            if self._matches(d, query):
                self.docs.pop(idx)
                return type("DelRes", (), {"deleted_count": 1})()
        return type("DelRes", (), {"deleted_count": 0})()

    async def delete_many(self, query: Dict[str, Any]):
        before = len(self.docs)
        self.docs = [d for d in self.docs if not self._matches(d, query)]
        return type("DelRes", (), {"deleted_count": before - len(self.docs)})()

    async def distinct(self, key: str, query: Optional[Dict[str, Any]] = None) -> List[Any]:
        seen = []
        for d in self.docs:
            if self._matches(d, query):
                val = d.get(key)
                if val is not None and val not in seen:
                    seen.append(val)
        return seen


class _FakeDB:
    def __init__(self):
        self.collections: Dict[str, _FakeCollection] = {}

    def __getitem__(self, name: str) -> _FakeCollection:
        if name not in self.collections:
            self.collections[name] = _FakeCollection()
        return self.collections[name]


def _build_test_client_and_db():
    fake_db = _FakeDB()
    test_app = FastAPI()
    test_app.include_router(admin_users.router, prefix="/api/v1/admin/users")
    test_app.include_router(admin_activity.router, prefix="/api/v1/admin")
    test_app.dependency_overrides[get_db] = lambda: fake_db

    now = datetime.now(timezone.utc)

    # Seed Platform Super-Admin in admins collection
    plat_id = ObjectId()
    fake_db["admins"].docs.append({
        "_id": plat_id,
        "email": "platform@optiinfo.com",
        "password_hash": get_password_hash("Admin123!"),
        "role": "admin",
        "is_platform_admin": True,
        "is_active": True,
        "created_at": now - timedelta(days=30),
    })

    # Seed Tenant A (owner + member)
    owner_a_id = ObjectId()
    member_a_id = ObjectId()
    fake_db["users"].docs.extend([
        {
            "_id": owner_a_id,
            "email": "owner.a@acme.com",
            "full_name": "Alice Owner",
            "hashed_password": get_password_hash("Pass123!"),
            "role": "OWNER",
            "tenant_id": "tenant-a",
            "workspace_id": "tenant-a",
            "account_status": "Enabled",
            "is_active": True,
            "is_platform_admin": False,
            "created_at": now - timedelta(days=10),
            "last_login": now - timedelta(minutes=3),
            "last_active_at": now - timedelta(minutes=2),
        },
        {
            "_id": member_a_id,
            "email": "member.a@acme.com",
            "full_name": "Bob Member",
            "hashed_password": get_password_hash("Pass123!"),
            "role": "MEMBER",
            "tenant_id": "tenant-a",
            "workspace_id": "tenant-a",
            "account_status": "Enabled",
            "is_active": True,
            "is_platform_admin": False,
            "created_at": now - timedelta(days=5),
            "last_login": now - timedelta(days=2),
            "last_active_at": now - timedelta(days=2),
        },
    ])

    # Seed Tenant B (admin + member)
    admin_b_id = ObjectId()
    member_b_id = ObjectId()
    fake_db["users"].docs.extend([
        {
            "_id": admin_b_id,
            "email": "admin.b@beta.io",
            "full_name": "Charlie BetaAdmin",
            "hashed_password": get_password_hash("Pass123!"),
            "role": "ADMIN",
            "tenant_id": "tenant-b",
            "workspace_id": "tenant-b",
            "account_status": "Enabled",
            "is_active": True,
            "is_platform_admin": False,
            "created_at": now - timedelta(days=8),
            "last_login": now - timedelta(hours=1),
            "last_active_at": now - timedelta(hours=1),
        },
        {
            "_id": member_b_id,
            "email": "member.b@beta.io",
            "full_name": "Dana BetaMember",
            "hashed_password": get_password_hash("Pass123!"),
            "role": "USER",
            "tenant_id": "tenant-b",
            "workspace_id": "tenant-b",
            "account_status": "Suspended",
            "is_active": False,
            "is_platform_admin": False,
            "created_at": now - timedelta(days=6),
            "last_login": None,
            "last_active_at": None,
        },
    ])

    # Domain data in Tenant A and Tenant B
    fake_db["leads"].docs.extend([
        {"_id": ObjectId(), "user_id": str(member_a_id), "name": "Acme Lead", "created_at": now},
        {"_id": ObjectId(), "user_id": str(member_b_id), "name": "Beta Lead 1", "created_at": now},
        {"_id": ObjectId(), "user_id": str(member_b_id), "name": "Beta Lead 2", "created_at": now},
    ])
    fake_db["search_jobs"].docs.extend([
        {"_id": ObjectId(), "user_id": str(owner_a_id), "keyword": "dentist", "created_at": now},
        {"_id": ObjectId(), "user_id": str(admin_b_id), "keyword": "plumber", "created_at": now},
        {"_id": ObjectId(), "user_id": str(member_b_id), "keyword": "roofer", "created_at": now},
    ])
    fake_db["ai_analysis_jobs"].docs.extend([
        {"_id": ObjectId(), "user_id": str(owner_a_id), "website_url": "https://a.com", "created_at": now},
        {"_id": ObjectId(), "user_id": str(admin_b_id), "website_url": "https://b.com", "created_at": now},
    ])
    fake_db["audit_logs"].docs.extend([
        {
            "_id": ObjectId(),
            "user_id": str(owner_a_id),
            "user_email": "owner.a@acme.com",
            "tenant_id": "tenant-a",
            "action": "USER_LOGIN",
            "created_at": now - timedelta(minutes=10),
        },
        {
            "_id": ObjectId(),
            "user_id": str(admin_b_id),
            "user_email": "admin.b@beta.io",
            "tenant_id": "tenant-b",
            "action": "USER_LOGIN",
            "created_at": now - timedelta(minutes=5),
        },
    ])

    tokens = {
        "platform": create_access_token(
            str(plat_id),
            additional_claims={"role": "admin", "auth_collection": "admins", "is_platform_admin": True},
        ),
        "owner_a": create_access_token(
            str(owner_a_id),
            additional_claims={"role": "OWNER", "auth_collection": "users", "tenant_id": "tenant-a"},
        ),
        "member_a": create_access_token(
            str(member_a_id),
            additional_claims={"role": "MEMBER", "auth_collection": "users", "tenant_id": "tenant-a"},
        ),
        "admin_b": create_access_token(
            str(admin_b_id),
            additional_claims={"role": "ADMIN", "auth_collection": "users", "tenant_id": "tenant-b"},
        ),
    }

    ids = {
        "plat_id": str(plat_id),
        "owner_a_id": str(owner_a_id),
        "member_a_id": str(member_a_id),
        "admin_b_id": str(admin_b_id),
        "member_b_id": str(member_b_id),
    }
    return TestClient(test_app), fake_db, tokens, ids


def test_workspace_admin_sees_only_own_tenant_users_metrics_and_audit_logs():
    client, _db, tokens, _ids = _build_test_client_and_db()
    headers_a = {"Authorization": f"Bearer {tokens['owner_a']}"}

    # 1. Users list strictly scoped to tenant-a
    users_res = client.get("/api/v1/admin/users", headers=headers_a)
    assert users_res.status_code == 200
    body = users_res.json()
    assert body["scope"] == "workspace"
    assert body["is_platform_scope"] is False
    assert body["total"] == 2
    emails = {u["email"] for u in body["items"]}
    assert emails == {"owner.a@acme.com", "member.a@acme.com"}

    # 2. Dashboard KPI metrics strictly scoped to tenant-a (no raw global totals)
    stats_res = client.get("/api/v1/admin/dashboard-stats", headers=headers_a)
    assert stats_res.status_code == 200
    stats = stats_res.json()
    assert stats["scope"] == "workspace"
    assert stats["is_platform_scope"] is False
    assert stats["total_users"] == 2
    assert stats["total_leads"] == 1
    assert stats["total_searches"] == 1
    assert stats["total_ai_analyses"] == 1
    assert stats["online_users"] == 1
    assert stats["recently_active_users"] == 1

    # 3. Audit logs strictly scoped to tenant-a
    audit_res = client.get("/api/v1/admin/audit-logs", headers=headers_a)
    assert audit_res.status_code == 200
    audit_body = audit_res.json()
    assert audit_body["total"] == 1
    assert all(item["tenant_id"] == "tenant-a" for item in audit_body["items"])


def test_cross_tenant_idor_attempts_return_403_and_missing_user_returns_404():
    client, _db, tokens, ids = _build_test_client_and_db()
    headers_b = {"Authorization": f"Bearer {tokens['admin_b']}"}
    headers_member = {"Authorization": f"Bearer {tokens['member_a']}"}

    # Non-admin member cannot access admin endpoints
    assert client.get("/api/v1/admin/users", headers=headers_member).status_code == 403
    assert client.get("/api/v1/admin/dashboard-stats", headers=headers_member).status_code == 403

    # Tenant B admin probing Tenant A via query param
    assert client.get("/api/v1/admin/users?tenant_id=tenant-a", headers=headers_b).status_code == 403
    assert client.get("/api/v1/admin/dashboard-stats?tenant_id=tenant-a", headers=headers_b).status_code == 403
    assert client.get("/api/v1/admin/audit-logs?tenant_id=tenant-a", headers=headers_b).status_code == 403

    # Tenant B admin attempting IDOR on Tenant A member across detail/mutation/activity endpoints
    target = ids["member_a_id"]
    assert client.get(f"/api/v1/admin/users/{target}", headers=headers_b).status_code == 403
    assert client.put(f"/api/v1/admin/users/{target}", headers=headers_b, json={"full_name": "Hacked"}).status_code == 403
    assert client.patch(f"/api/v1/admin/users/{target}/role", headers=headers_b, json={"role": "VIEWER"}).status_code == 403
    assert client.patch(f"/api/v1/admin/users/{target}/status", headers=headers_b, json={"account_status": "Suspended"}).status_code == 403
    assert client.delete(f"/api/v1/admin/users/{target}", headers=headers_b).status_code == 403
    assert client.post(f"/api/v1/admin/users/{target}/impersonate", headers=headers_b).status_code == 403
    assert client.get(f"/api/v1/admin/users/{target}/profile", headers=headers_b).status_code == 403
    assert client.get(f"/api/v1/admin/users/{target}/activity/timeline", headers=headers_b).status_code == 403
    assert client.get(f"/api/v1/admin/audit-logs?user_id={target}", headers=headers_b).status_code == 403

    # Non-existent user ID returns 404
    missing_id = str(ObjectId())
    assert client.get(f"/api/v1/admin/users/{missing_id}", headers=headers_b).status_code == 404


def test_platform_super_admin_sees_global_system_totals():
    client, _db, tokens, _ids = _build_test_client_and_db()
    headers_plat = {"Authorization": f"Bearer {tokens['platform']}"}

    stats_res = client.get("/api/v1/admin/dashboard-stats", headers=headers_plat)
    assert stats_res.status_code == 200
    stats = stats_res.json()
    assert stats["scope"] == "platform"
    assert stats["is_platform_scope"] is True
    assert stats["total_users"] == 4
    assert stats["total_leads"] == 3
    assert stats["total_searches"] == 3
    assert stats["total_ai_analyses"] == 2


def test_role_management_protects_last_owner_and_blocks_privilege_escalation():
    client, _db, tokens, ids = _build_test_client_and_db()
    headers_a = {"Authorization": f"Bearer {tokens['owner_a']}"}
    headers_b = {"Authorization": f"Bearer {tokens['admin_b']}"}

    # Tenant admin cannot grant SUPER_ADMIN
    esc_res = client.patch(
        f"/api/v1/admin/users/{ids['member_a_id']}/role",
        headers=headers_a,
        json={"role": "SUPER_ADMIN"},
    )
    assert esc_res.status_code == 403

    # Workspace ADMIN (non-Owner) cannot grant OWNER role
    owner_grant_res = client.patch(
        f"/api/v1/admin/users/{ids['member_b_id']}/role",
        headers=headers_b,
        json={"role": "OWNER"},
    )
    assert owner_grant_res.status_code == 403

    # Sole Owner in tenant-a cannot be demoted
    sole_demote = client.patch(
        f"/api/v1/admin/users/{ids['owner_a_id']}/role",
        headers=headers_a,
        json={"role": "ADMIN"},
    )
    assert sole_demote.status_code == 400
    assert "last active Owner" in sole_demote.json()["detail"]

    # Promote member_a to OWNER, then demoting owner_a succeeds
    promo = client.patch(
        f"/api/v1/admin/users/{ids['member_a_id']}/role",
        headers=headers_a,
        json={"role": "OWNER"},
    )
    assert promo.status_code == 200
    assert promo.json()["user"]["role"] == "OWNER"

    demote = client.patch(
        f"/api/v1/admin/users/{ids['owner_a_id']}/role",
        headers=headers_a,
        json={"role": "ADMIN"},
    )
    assert demote.status_code == 200
    assert demote.json()["user"]["role"] == "ADMIN"

    # Verify ROLE_CHANGED audit events were logged for tenant-a
    audit_res = client.get("/api/v1/admin/audit-logs?event_type=ROLE_CHANGED", headers=headers_a)
    assert audit_res.status_code == 200
    assert audit_res.json()["total"] == 2


def test_account_status_vs_presence_and_backend_date_edge_cases():
    now = datetime(2026, 12, 2, 12, 0, 0, tzinfo=timezone.utc)

    assert normalize_account_status("Active", True) == "Enabled"
    assert normalize_account_status("Inactive", False) == "Suspended"
    assert normalize_account_status("Pending", False) == "Invited"

    online = compute_presence_status(
        {"account_status": "Enabled", "is_active": True, "last_active_at": now - timedelta(minutes=4)},
        now=now,
    )
    assert online["presence_status"] == "Online"

    recent = compute_presence_status(
        {"account_status": "Enabled", "is_active": True, "last_active_at": now - timedelta(days=3)},
        now=now,
    )
    assert recent["presence_status"] == "Recently Active"

    suspended = compute_presence_status(
        {"account_status": "Suspended", "is_active": False, "last_active_at": now - timedelta(minutes=1)},
        now=now,
    )
    assert suspended["presence_status"] == "Offline"

    # Defensive date parsing & workspace timezone normalization
    assert parse_safe_utc_datetime(None) is None
    assert parse_safe_utc_datetime("") is None
    assert parse_safe_utc_datetime("Invalid Date") is None
    assert parse_safe_utc_datetime(0) == datetime(1970, 1, 1, 0, 0, 0, tzinfo=timezone.utc)
    assert format_utc_iso("2026-12-02T15:30:00") == "2026-12-02T15:30:00Z"
    assert normalize_workspace_timezone("UTC-08:00 (Pacific Time)") == "America/Los_Angeles"
    assert format_datetime_in_timezone("2026-12-02T15:30:00Z", "America/New_York", "%Y-%m-%d %H:%M") == "2026-12-02 10:30"
