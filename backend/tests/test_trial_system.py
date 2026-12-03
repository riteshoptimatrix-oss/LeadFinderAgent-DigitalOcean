import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import pytest
from bson import ObjectId
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from app.api import dependencies
from app.api.routes import admin_users, auth, users
from app.core.datetime_utils import parse_safe_utc_datetime
from app.core.security import create_access_token, get_password_hash
from app.db.database import get_db
from app.services.trial_service import expire_overdue_trials


class _FakeCursor:
    def __init__(self, docs: List[Dict[str, Any]]):
        self._docs = list(docs)

    def sort(self, field: str, direction: int):
        self._docs.sort(key=lambda d: str(d.get(field) or ""), reverse=(direction == -1))
        return self

    def skip(self, n: int):
        self._docs = self._docs[n:]
        return self

    def limit(self, n: int):
        self._docs = self._docs[:n]
        return self

    def __aiter__(self):
        self._idx = 0
        return self

    async def __anext__(self):
        if self._idx >= len(self._docs):
            raise StopAsyncIteration
        item = self._docs[self._idx]
        self._idx += 1
        return item

    async def to_list(self, length: Optional[int] = None):
        return list(self._docs[:length]) if length is not None else list(self._docs)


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
            if "$not" in cond and _FakeCollection._match_condition(val, cond["$not"]):
                return False
            if "$ne" in cond and val == cond["$ne"]:
                return False
            if "$in" in cond and val not in cond["$in"]:
                return False
            if "$nin" in cond:
                for item in cond["$nin"]:
                    if isinstance(item, re.Pattern) and item.search(str(val or "")):
                        return False
                    if val == item:
                        return False
            if "$lte" in cond:
                v_cmp = parse_safe_utc_datetime(val) or val
                c_cmp = parse_safe_utc_datetime(cond["$lte"]) or cond["$lte"]
                if v_cmp is None or v_cmp > c_cmp:
                    return False
            if "$exists" in cond:
                if bool(cond["$exists"]) != (val is not None):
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
            elif not cls._match_condition(doc.get(k), v):
                return False
        return True

    def find(self, query: Optional[Dict[str, Any]] = None, _proj: Any = None):
        return _FakeCursor([dict(d) for d in self.docs if self._matches(d, query)])

    async def find_one(self, query: Optional[Dict[str, Any]] = None, _proj: Any = None):
        for d in self.docs:
            if self._matches(d, query):
                return dict(d)
        return None

    async def insert_one(self, doc: Dict[str, Any]):
        new_doc = dict(doc)
        if "_id" not in new_doc:
            new_doc["_id"] = ObjectId()
        self.docs.append(new_doc)

        class _Res:
            inserted_id = new_doc["_id"]

        return _Res()

    async def update_one(self, query: Dict[str, Any], update: Dict[str, Any], upsert: bool = False):
        for idx, d in enumerate(self.docs):
            if self._matches(d, query):
                if "$set" in update:
                    self.docs[idx].update(update["$set"])
                return type("Res", (), {"modified_count": 1})()
        if upsert and "$set" in update:
            new_doc = dict(query)
            new_doc.update(update["$set"])
            new_doc.setdefault("_id", ObjectId())
            self.docs.append(new_doc)
            return type("Res", (), {"modified_count": 1})()
        return type("Res", (), {"modified_count": 0})()

    async def find_one_and_update(self, query: Dict[str, Any], update: Dict[str, Any], return_document=None):
        for idx, d in enumerate(self.docs):
            if self._matches(d, query):
                if "$set" in update:
                    self.docs[idx].update(update["$set"])
                return dict(self.docs[idx])
        return None


class _FakeDB:
    def __init__(self):
        self._cols: Dict[str, _FakeCollection] = {
            "users": _FakeCollection(),
            "admins": _FakeCollection(),
            "sessions": _FakeCollection(),
            "audit_logs": _FakeCollection(),
            "account_status_logs": _FakeCollection(),
            "system_settings": _FakeCollection(),
            "workspace_settings": _FakeCollection(),
        }

    def __getitem__(self, name: str) -> _FakeCollection:
        if name not in self._cols:
            self._cols[name] = _FakeCollection()
        return self._cols[name]


def _build_test_app(fake_db: _FakeDB) -> FastAPI:
    app = FastAPI()
    app.include_router(auth.router, prefix="/api/v1/auth")
    app.include_router(users.router, prefix="/api/v1/users")
    app.include_router(admin_users.router, prefix="/api/v1/admin/users")

    @app.get("/api/v1/protected-sample")
    async def protected_sample(current_user=Depends(dependencies.get_current_user)):
        return {"ok": True, "user_id": current_user.id}

    app.dependency_overrides[get_db] = lambda: fake_db
    return app


def test_registration_assigns_7_day_trial_and_login_does_not_reset():
    fake_db = _FakeDB()
    app = _build_test_app(fake_db)
    client = TestClient(app)

    reg_res = client.post(
        "/api/v1/auth/register",
        json={
            "email": "newtrial@example.com",
            "password": "Password1!",
            "full_name": "Trial User",
        },
    )
    assert reg_res.status_code == 200, reg_res.text
    reg_data = reg_res.json()
    assert reg_data["trial_status"] == "trial_active"
    assert reg_data["is_trial_used"] is True
    assert reg_data["is_account_locked"] is False
    assert reg_data["auto_leadfinder_access"] is True
    assert reg_data["email_automation_access"] is True
    assert reg_data["whatsapp_automation_access"] is True

    start_dt = parse_safe_utc_datetime(reg_data["trial_start_at"])
    end_dt = parse_safe_utc_datetime(reg_data["trial_end_at"])
    assert start_dt is not None and end_dt is not None
    assert abs((end_dt - start_dt).total_seconds() - 7 * 86400) < 5

    # Login should preserve exact same trial dates
    login_res = client.post(
        "/api/v1/auth/login",
        data={"username": "newtrial@example.com", "password": "Password1!"},
    )
    assert login_res.status_code == 200
    token = login_res.json()["access_token"]
    assert login_res.json()["trial_status"] == "trial_active"
    assert login_res.json()["is_account_locked"] is False

    me_res = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me_res.status_code == 200
    assert me_res.json()["trial_start_at"] == reg_data["trial_start_at"]
    assert me_res.json()["trial_end_at"] == reg_data["trial_end_at"]

    # Protected endpoint works during active trial
    prot_res = client.get("/api/v1/protected-sample", headers={"Authorization": f"Bearer {token}"})
    assert prot_res.status_code == 200


def test_expired_trial_auto_locks_and_admin_unlock_restores_access():
    fake_db = _FakeDB()
    now = datetime.now(timezone.utc)

    admin_oid = ObjectId()
    user_oid = ObjectId()
    fake_db["admins"].docs.append(
        {
            "_id": admin_oid,
            "email": "admin@example.com",
            "password_hash": get_password_hash("AdminPass1!"),
            "role": "ADMIN",
            "is_platform_admin": True,
            "is_active": True,
        }
    )
    fake_db["users"].docs.append(
        {
            "_id": user_oid,
            "email": "expired@example.com",
            "hashed_password": get_password_hash("UserPass1!"),
            "full_name": "Expired User",
            "role": "USER",
            "tenant_id": str(user_oid),
            "workspace_id": str(user_oid),
            "account_status": "Enabled",
            "is_active": True,
            "trial_status": "trial_active",
            "trial_start_at": now - timedelta(days=8),
            "trial_end_at": now - timedelta(hours=1),
            "is_trial_used": True,
        }
    )
    fake_db["system_settings"].docs.append(
        {
            "key": "trial_config",
            "trial_enabled": True,
            "trial_duration_days": 7,
            "company_whatsapp_number": "919876543210",
        }
    )

    app = _build_test_app(fake_db)
    client = TestClient(app)

    user_token = create_access_token(
        str(user_oid),
        additional_claims={"role": "USER", "auth_collection": "users", "tenant_id": str(user_oid)},
    )
    admin_token = create_access_token(
        str(admin_oid),
        additional_claims={"role": "ADMIN", "auth_collection": "admins", "is_platform_admin": True},
    )

    # Protected endpoint must auto-expire and reject with 403 ACCOUNT_LOCKED
    prot_res = client.get("/api/v1/protected-sample", headers={"Authorization": f"Bearer {user_token}"})
    assert prot_res.status_code == 403
    assert prot_res.json()["detail"]["code"] == "ACCOUNT_LOCKED"
    assert prot_res.json()["detail"]["trial_status"] == "trial_expired"

    # /auth/me still works for locked screen and includes WhatsApp number
    me_res = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {user_token}"})
    assert me_res.status_code == 200
    assert me_res.json()["trial_status"] == "trial_expired"
    assert me_res.json()["is_account_locked"] is True
    assert me_res.json()["support_whatsapp_number"] == "919876543210"

    # Normal user cannot unlock themselves or update trial settings
    self_unlock = client.post(
        f"/api/v1/admin/users/{user_oid}/unlock",
        headers={"Authorization": f"Bearer {user_token}"},
    )
    assert self_unlock.status_code == 403

    settings_res = client.put(
        "/api/v1/admin/users/trial-settings",
        headers={"Authorization": f"Bearer {user_token}"},
        json={"trial_duration_days": 99},
    )
    assert settings_res.status_code == 403

    # Admin unlocks the user
    unlock_res = client.post(
        f"/api/v1/admin/users/{user_oid}/unlock",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"reason": "Subscription confirmed"},
    )
    assert unlock_res.status_code == 200
    assert unlock_res.json()["changed"] is True
    assert unlock_res.json()["user"]["trial_status"] == "active"

    # Protected endpoint now succeeds
    prot_after = client.get("/api/v1/protected-sample", headers={"Authorization": f"Bearer {user_token}"})
    assert prot_after.status_code == 200

    # Admin manually locks the user
    lock_res = client.post(
        f"/api/v1/admin/users/{user_oid}/lock",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"reason": "Manual lock test"},
    )
    assert lock_res.status_code == 200
    assert lock_res.json()["user"]["trial_status"] == "locked"

    prot_locked = client.get("/api/v1/protected-sample", headers={"Authorization": f"Bearer {user_token}"})
    assert prot_locked.status_code == 403
    assert prot_locked.json()["detail"]["trial_status"] == "locked"

    # Verify audit log recorded transitions
    assert len(fake_db["account_status_logs"].docs) >= 3


def test_scheduler_expire_overdue_trials_batch():
    import asyncio

    async def _run():
        fake_db = _FakeDB()
        now = datetime.now(timezone.utc)
        overdue_oid = ObjectId()
        active_oid = ObjectId()
        demo_oid = ObjectId()

        fake_db["users"].docs.extend(
            [
                {
                    "_id": overdue_oid,
                    "email": "overdue@example.com",
                    "trial_status": "trial_active",
                    "trial_end_at": now - timedelta(minutes=10),
                },
                {
                    "_id": active_oid,
                    "email": "stillactive@example.com",
                    "trial_status": "trial_active",
                    "trial_end_at": now + timedelta(days=3),
                },
                {
                    "_id": demo_oid,
                    "email": "demo@example.com",
                    "is_demo": True,
                    "trial_status": "trial_active",
                    "trial_end_at": now - timedelta(days=10),
                },
            ]
        )

        expired_count = await expire_overdue_trials(fake_db)
        assert expired_count == 1
        overdue_doc = await fake_db["users"].find_one({"_id": overdue_oid})
        active_doc = await fake_db["users"].find_one({"_id": active_oid})
        demo_doc = await fake_db["users"].find_one({"_id": demo_oid})
        assert overdue_doc["trial_status"] == "trial_expired"
        assert active_doc["trial_status"] == "trial_active"
        assert demo_doc["trial_status"] == "trial_active"

    asyncio.run(_run())


def test_admin_created_user_immediately_receives_7_day_trial():
    fake_db = _FakeDB()
    admin_oid = ObjectId()
    fake_db["admins"].docs.append(
        {
            "_id": admin_oid,
            "email": "admin@example.com",
            "password_hash": get_password_hash("AdminPass1!"),
            "role": "ADMIN",
            "is_platform_admin": True,
            "is_active": True,
        }
    )

    app = _build_test_app(fake_db)
    client = TestClient(app)
    admin_token = create_access_token(
        str(admin_oid),
        additional_claims={"role": "ADMIN", "auth_collection": "admins", "is_platform_admin": True},
    )

    res = client.post(
        "/api/v1/admin/users",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "email": "admincreated@example.com",
            "password": "Password1!",
            "full_name": "Admin Created User",
            "role": "USER",
        },
    )
    assert res.status_code == 201, res.text
    created = res.json()["user"]
    assert created["trial_status"] == "trial_active"
    assert created["is_trial_used"] is True
    assert created["trial_remaining_seconds"] > 6 * 86400
