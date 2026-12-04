import asyncio
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from unittest.mock import AsyncMock, patch

import pytest
from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routes import admin_users, ai_content, auth, credits as credits_routes, email_ai, search, users
from app.core.datetime_utils import parse_safe_utc_datetime
from app.core.security import create_access_token, get_password_hash
from app.db.database import get_db
from app.services.credit_service import (
    CREDITS_EXHAUSTED_HEADING,
    FEATURE_AI_CONTENT,
    FEATURE_AUTO_LEADFINDER,
    FEATURE_EMAIL_AI_TEMPLATE,
    FEATURE_EMAIL_SEND,
    FEATURE_LEAD_SEARCH,
    InsufficientCreditsError,
    consume_credits,
    refund_credits,
)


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
            if "$gte" in cond:
                if val is None or val < cond["$gte"]:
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

    async def count_documents(self, query: Optional[Dict[str, Any]] = None) -> int:
        return sum(1 for d in self.docs if self._matches(d, query))

    async def insert_one(self, doc: Dict[str, Any]):
        stored = dict(doc)
        if "_id" not in stored:
            stored["_id"] = ObjectId()
        self.docs.append(stored)

        class _Res:
            inserted_id = stored["_id"]

        return _Res()

    async def update_one(self, query: Dict[str, Any], update: Dict[str, Any], upsert: bool = False):
        matched = 0
        for idx, d in enumerate(self.docs):
            if self._matches(d, query):
                matched = 1
                if "$set" in update:
                    d.update(update["$set"])
                if "$inc" in update:
                    for k, v in update["$inc"].items():
                        d[k] = (d.get(k) or 0) + v
                self.docs[idx] = d
                break
        if matched == 0 and upsert:
            new_doc = dict(query)
            if "$set" in update:
                new_doc.update(update["$set"])
            await self.insert_one(new_doc)
            matched = 1

        class _Res:
            matched_count = matched
            modified_count = matched

        return _Res()

    async def find_one_and_update(
        self, query: Dict[str, Any], update: Dict[str, Any], return_document: Any = None
    ):
        for idx, d in enumerate(self.docs):
            if self._matches(d, query):
                if "$inc" in update:
                    for k, v in update["$inc"].items():
                        d[k] = (d.get(k) or 0) + v
                if "$set" in update:
                    d.update(update["$set"])
                self.docs[idx] = d
                return dict(d)
        return None


class _FakeDB:
    def __init__(self):
        self.collections: Dict[str, _FakeCollection] = {
            "users": _FakeCollection(),
            "admins": _FakeCollection(),
            "sessions": _FakeCollection(),
            "audit_logs": _FakeCollection(),
            "system_settings": _FakeCollection(),
            "account_status_logs": _FakeCollection(),
            "credit_transactions": _FakeCollection(),
        }

    def __getitem__(self, name: str) -> _FakeCollection:
        if name not in self.collections:
            self.collections[name] = _FakeCollection()
        return self.collections[name]


def _make_app(fake_db: _FakeDB) -> FastAPI:
    test_app = FastAPI()
    test_app.include_router(auth.router, prefix="/api/v1/auth")
    test_app.include_router(users.router, prefix="/api/v1/users")
    test_app.include_router(credits_routes.router, prefix="/api/v1/credits")
    test_app.include_router(admin_users.router, prefix="/api/v1/admin/users")
    test_app.include_router(ai_content.router, prefix="/api/v1/ai-content")
    test_app.include_router(search.router, prefix="/api/v1/search")
    test_app.include_router(email_ai.router, prefix="/api/v1/email-ai")

    async def _override_get_db():
        return fake_db

    test_app.dependency_overrides[get_db] = _override_get_db
    return test_app


def _make_admin(fake_db: _FakeDB) -> str:
    admin_oid = ObjectId()
    fake_db["admins"].docs.append(
        {
            "_id": admin_oid,
            "email": "superadmin@test.com",
            "password_hash": get_password_hash("Admin@123"),
            "full_name": "Super Admin",
            "role": "SUPER_ADMIN",
            "is_active": True,
            "is_platform_admin": True,
        }
    )
    return create_access_token(
        str(admin_oid),
        additional_claims={"role": "SUPER_ADMIN", "auth_collection": "admins", "is_platform_admin": True},
    )


def _make_user(fake_db: _FakeDB, email: str = "user@test.com", credits: int = 500) -> tuple[ObjectId, str]:
    uid = ObjectId()
    now = datetime.now(timezone.utc)
    fake_db["users"].docs.append(
        {
            "_id": uid,
            "email": email,
            "hashed_password": get_password_hash("User@123"),
            "full_name": "Test User",
            "role": "USER",
            "is_active": True,
            "account_status": "Enabled",
            "tenant_id": str(uid),
            "workspace_id": str(uid),
            "trial_status": "trial_active",
            "trial_start_at": now,
            "trial_end_at": now + timedelta(days=7),
            "is_trial_used": True,
            "total_allocated_credits": credits,
            "available_credits": credits,
            "total_credits_consumed": 0,
            "access_mode": "credits",
            "email_automation_access": True,
            "auto_leadfinder_access": True,
        }
    )
    token = create_access_token(
        str(uid),
        additional_claims={"role": "USER", "auth_collection": "users", "tenant_id": str(uid)},
    )
    return uid, token


def test_registration_assigns_500_credits_and_7_day_trial():
    fake_db = _FakeDB()
    app = _make_app(fake_db)
    client = TestClient(app)

    with patch("app.services.email_provider_registry.build_user_provider_snapshot_async", new=AsyncMock(return_value={})):
        res = client.post(
            "/api/v1/auth/register",
            json={
                "email": "newcredit@test.com",
                "password": "Password@123",
                "full_name": "Credit User",
            },
        )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["available_credits"] == 500
    assert body["total_allocated_credits"] == 500
    assert body["total_credits_consumed"] == 0
    assert body["access_mode"] == "credits"
    assert body["trial_status"] == "trial_active"

    # Initial credit transaction recorded
    txs = fake_db["credit_transactions"].docs
    assert len(txs) == 1
    assert txs[0]["credits_used"] == 500
    assert txs[0]["transaction_type"] == "credit_added"


@pytest.mark.anyio
async def test_feature_deductions_and_auto_lock_at_zero():
    fake_db = _FakeDB()
    uid, _ = _make_user(fake_db, credits=20)

    # 1. Lead search: 5 leads -> 5 credits
    r1 = await consume_credits(fake_db, user_id=str(uid), amount=5, feature_name=FEATURE_LEAD_SEARCH)
    assert r1["deducted"] == 5
    assert r1["available_credits"] == 15

    # 2. AI Content: 5 credits
    r2 = await consume_credits(fake_db, user_id=str(uid), amount=5, feature_name=FEATURE_AI_CONTENT)
    assert r2["available_credits"] == 10

    # 3. Auto LeadFinder: 10 credits -> reaches 0 -> auto-locks!
    r3 = await consume_credits(fake_db, user_id=str(uid), amount=10, feature_name=FEATURE_AUTO_LEADFINDER)
    assert r3["available_credits"] == 0
    assert r3["account_locked"] is True

    user_doc = await fake_db["users"].find_one({"_id": uid})
    assert user_doc["trial_status"] == "locked"
    assert user_doc["lock_reason"] == CREDITS_EXHAUSTED_HEADING


@pytest.mark.anyio
async def test_insufficient_credits_and_idempotency_and_refund():
    fake_db = _FakeDB()
    uid, _ = _make_user(fake_db, credits=5)

    # Insufficient: request 10 when only 5 available
    with pytest.raises(InsufficientCreditsError):
        await consume_credits(fake_db, user_id=str(uid), amount=10, feature_name=FEATURE_EMAIL_SEND)

    # Balance untouched
    user_doc = await fake_db["users"].find_one({"_id": uid})
    assert user_doc["available_credits"] == 5

    # Idempotency: deduct 5 with same key twice -> only 1 deduction
    r1 = await consume_credits(
        fake_db, user_id=str(uid), amount=5, feature_name=FEATURE_EMAIL_AI_TEMPLATE, idempotency_key="idem-1"
    )
    assert r1["deducted"] == 5
    assert r1["available_credits"] == 0
    assert r1["account_locked"] is True

    r2 = await consume_credits(
        fake_db, user_id=str(uid), amount=5, feature_name=FEATURE_EMAIL_AI_TEMPLATE, idempotency_key="idem-1"
    )
    assert r2["already_processed"] is True
    assert r2["deducted"] == 0

    # Refund restores balance and unlocks account
    ref = await refund_credits(
        fake_db, user_id=str(uid), amount=5, feature_name=FEATURE_EMAIL_AI_TEMPLATE, idempotency_key="idem-1"
    )
    assert ref["refunded"] == 5
    assert ref["available_credits"] == 5
    user_after = await fake_db["users"].find_one({"_id": uid})
    assert user_after["trial_status"] == "trial_active"


@pytest.mark.anyio
async def test_concurrent_deductions_prevent_negative_balance():
    fake_db = _FakeDB()
    uid, _ = _make_user(fake_db, credits=10)

    async def attempt():
        try:
            await consume_credits(fake_db, user_id=str(uid), amount=6, feature_name=FEATURE_EMAIL_SEND)
            return "ok"
        except InsufficientCreditsError:
            return "insufficient"

    results = await asyncio.gather(attempt(), attempt())
    assert sorted(results) == ["insufficient", "ok"]
    user_doc = await fake_db["users"].find_one({"_id": uid})
    assert user_doc["available_credits"] == 4


def test_admin_credit_controls_and_full_access():
    fake_db = _FakeDB()
    admin_token = _make_admin(fake_db)
    uid, user_token = _make_user(fake_db, credits=0)
    # Simulate locked user
    fake_db["users"].docs[0]["trial_status"] = "locked"
    fake_db["users"].docs[0]["lock_reason"] = CREDITS_EXHAUSTED_HEADING

    app = _make_app(fake_db)
    client = TestClient(app)

    # Locked user is blocked on /credits/history? No, /credits/me allows locked, /ai-content/generate blocks!
    gen_blocked = client.post(
        "/api/v1/ai-content/generate",
        headers={"Authorization": f"Bearer {user_token}"},
        json={"user_query": "Write a cold email"},
    )
    assert gen_blocked.status_code == 403
    assert gen_blocked.json()["detail"]["code"] == "ACCOUNT_LOCKED"

    # Admin adds 200 credits -> restores access
    add_res = client.post(
        f"/api/v1/admin/users/{uid}/credits/add",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"amount": 200, "reason": "Top up", "restore_access": True},
    )
    assert add_res.status_code == 200
    assert add_res.json()["user"]["available_credits"] == 200
    assert add_res.json()["user"]["trial_status"] == "trial_active"

    # Admin enables Full Access -> unlimited credits
    fa_res = client.put(
        f"/api/v1/admin/users/{uid}/access-mode",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"access_mode": "full_access", "reason": "Enterprise"},
    )
    assert fa_res.status_code == 200
    assert fa_res.json()["user"]["access_mode"] == "full_access"
    assert fa_res.json()["user"]["is_unlimited_credits"] is True

    # User checks /credits/me -> unlimited
    me_res = client.get("/api/v1/credits/me", headers={"Authorization": f"Bearer {user_token}"})
    assert me_res.status_code == 200
    assert me_res.json()["is_unlimited_credits"] is True

    # Admin disables Full Access with fallback 150 credits
    dis_res = client.put(
        f"/api/v1/admin/users/{uid}/access-mode",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"access_mode": "credits", "fallback_credits": 150, "reason": "Back to credits"},
    )
    assert dis_res.status_code == 200
    assert dis_res.json()["user"]["access_mode"] == "credits"
    assert dis_res.json()["user"]["available_credits"] == 150
    assert dis_res.json()["user"]["is_unlimited_credits"] is False


def test_search_with_tenant_database_wrapper():
    from app.db.tenant import TenantDatabase

    fake_db = _FakeDB()
    uid, user_token = _make_user(fake_db, credits=500)
    app = _make_app(fake_db)

    async def _override_tenant_db():
        return TenantDatabase(fake_db, str(uid), str(uid))

    app.dependency_overrides[get_db] = _override_tenant_db
    client = TestClient(app)

    with patch("app.api.routes.search.search_api.execute_search", new=AsyncMock(return_value={"status": "success", "job_id": "job123"})), \
         patch("app.api.routes.search.get_db", side_effect=lambda: TenantDatabase(fake_db, str(uid), str(uid))):
        res = client.post(
            "/api/v1/search",
            headers={"Authorization": f"Bearer {user_token}"},
            json={"keyword": "Dentist", "limit": 10},
        )
    assert res.status_code == 200, res.text
    # Credits are NOT deducted upfront on job queue; they are deducted only after leads are saved
    assert fake_db["users"].docs[0]["available_credits"] == 500


def test_ai_content_deducts_only_after_response_arrives():
    fake_db = _FakeDB()
    uid, user_token = _make_user(fake_db, credits=50)
    app = _make_app(fake_db)
    client = TestClient(app)

    # 1. Failed/empty AI response -> 0 credits deducted
    with patch("app.api.routes.ai_content.gemini_service.generate_content", new=AsyncMock(return_value="")):
        fail_res = client.post(
            "/api/v1/ai-content/generate",
            headers={"Authorization": f"Bearer {user_token}"},
            json={"user_query": "Write a post"},
        )
    assert fail_res.status_code == 200
    assert fail_res.json()["success"] is False
    assert fake_db["users"].docs[0]["available_credits"] == 50

    # 2. Successful AI response -> 5 credits deducted AFTER response arrives
    with patch("app.api.routes.ai_content.gemini_service.generate_content", new=AsyncMock(return_value="Generated marketing copy")):
        ok_res = client.post(
            "/api/v1/ai-content/generate",
            headers={"Authorization": f"Bearer {user_token}"},
            json={"user_query": "Write a post"},
        )
    assert ok_res.status_code == 200
    assert ok_res.json()["success"] is True
    assert fake_db["users"].docs[0]["available_credits"] == 45
