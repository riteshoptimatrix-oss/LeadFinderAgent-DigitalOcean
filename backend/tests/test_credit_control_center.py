from datetime import datetime, timezone
from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.api.routes import admin_credit_control, credits as credits_routes
from app.core.security import create_access_token
from app.db.database import get_db
from app.services import credit_pricing_service as pricing_svc
from app.services import credit_service as cred_svc


class _FakeCursor:
    def __init__(self, docs):
        self.docs = list(docs)

    def sort(self, field, direction=1):
        self.docs.sort(
            key=lambda d: str(d.get(field) or ""),
            reverse=(direction == -1),
        )
        return self

    def skip(self, n):
        self.docs = self.docs[n:]
        return self

    def limit(self, n):
        self.docs = self.docs[:n]
        return self

    def __aiter__(self):
        self._iter = iter(self.docs)
        return self

    async def __anext__(self):
        try:
            return next(self._iter)
        except StopIteration:
            raise StopAsyncIteration


class _FakeCollection:
    def __init__(self):
        self.docs = []

    def _matches(self, doc, query):
        if not query:
            return True
        for k, v in query.items():
            if k == "$or":
                if not any(self._matches(doc, sub) for sub in v):
                    return False
                continue
            val = doc.get(k)
            if isinstance(v, dict):
                if "$gte" in v and (val is None or val < v["$gte"]):
                    return False
                if "$ne" in v and val == v["$ne"]:
                    return False
                if "$nin" in v and val in v["$nin"]:
                    return False
            else:
                if val != v:
                    return False
        return True

    async def count_documents(self, query=None):
        return len([d for d in self.docs if self._matches(d, query)])

    def find(self, query=None, projection=None):
        return _FakeCursor([dict(d) for d in self.docs if self._matches(d, query)])

    async def find_one(self, query=None, projection=None):
        for d in self.docs:
            if self._matches(d, query):
                return dict(d)
        return None

    async def insert_one(self, doc):
        copy = dict(doc)
        if "_id" not in copy:
            copy["_id"] = ObjectId()
        self.docs.append(copy)
        return type("InsertRes", (), {"inserted_id": copy["_id"]})()

    async def delete_one(self, query):
        for idx, d in enumerate(self.docs):
            if self._matches(d, query):
                self.docs.pop(idx)
                return type("DelRes", (), {"deleted_count": 1})()
        return type("DelRes", (), {"deleted_count": 0})()

    async def find_one_and_update(self, query, update, return_document=None):
        for d in self.docs:
            if self._matches(d, query):
                if "$inc" in update:
                    for fk, fv in update["$inc"].items():
                        d[fk] = int(d.get(fk) or 0) + int(fv)
                if "$set" in update:
                    d.update(update["$set"])
                return dict(d)
        return None

    async def update_one(self, query, update, upsert=False):
        d = await self.find_one(query)
        if d:
            if "$set" in update:
                d.update(update["$set"])
            return type("UpdRes", (), {"matched_count": 1, "modified_count": 1})()
        return type("UpdRes", (), {"matched_count": 0, "modified_count": 0})()


class _FakeDB:
    def __init__(self):
        self._cols = {}

    def __getitem__(self, name):
        if name not in self._cols:
            self._cols[name] = _FakeCollection()
        return self._cols[name]


def _build_test_app(fake_db):
    app = FastAPI()
    app.include_router(credits_routes.router, prefix="/api/v1/credits")
    app.include_router(admin_credit_control.router, prefix="/api/v1/admin/credit-control")
    app.dependency_overrides[get_db] = lambda: fake_db
    return app


def _seed_users(fake_db):
    admin_oid = ObjectId()
    user_oid = ObjectId()
    full_oid = ObjectId()
    now = datetime.now(timezone.utc)

    fake_db["users"].docs.extend([
        {
            "_id": admin_oid,
            "email": "admin@example.com",
            "role": "ADMIN",
            "is_superuser": True,
            "is_platform_admin": True,
            "account_status": "Enabled",
            "is_active": True,
            "access_mode": "full_access",
            "created_at": now,
        },
        {
            "_id": user_oid,
            "email": "user@example.com",
            "role": "USER",
            "account_status": "Enabled",
            "is_active": True,
            "trial_status": "active",
            "access_mode": "credits",
            "available_credits": 500,
            "total_allocated_credits": 500,
            "total_credits_consumed": 0,
            "created_at": now,
        },
        {
            "_id": full_oid,
            "email": "full@example.com",
            "role": "USER",
            "account_status": "Enabled",
            "is_active": True,
            "trial_status": "unlocked",
            "access_mode": "full_access",
            "available_credits": 0,
            "total_allocated_credits": 0,
            "total_credits_consumed": 0,
            "created_at": now,
        },
    ])
    return admin_oid, user_oid, full_oid


def test_rbac_normal_user_blocked_from_admin_credit_control_and_allowed_public_pricing():
    fake_db = _FakeDB()
    admin_oid, user_oid, _ = _seed_users(fake_db)
    app = _build_test_app(fake_db)
    client = TestClient(app)

    user_token = create_access_token(
        str(user_oid),
        additional_claims={"role": "USER", "auth_collection": "users"},
    )
    admin_token = create_access_token(
        str(admin_oid),
        additional_claims={"role": "ADMIN", "auth_collection": "users"},
    )

    # Normal user blocked on all admin credit-control endpoints
    for method, url, body in [
        ("GET", "/api/v1/admin/credit-control/rules", None),
        ("POST", "/api/v1/admin/credit-control/rules", {"feature_name": "X", "credit_cost": 2}),
        ("PUT", "/api/v1/admin/credit-control/rules/lead_search", {"credit_cost": 99}),
        ("PATCH", "/api/v1/admin/credit-control/rules/lead_search/status", {"status": "inactive"}),
        ("DELETE", "/api/v1/admin/credit-control/rules/lead_search", None),
        ("GET", "/api/v1/admin/credit-control/audit-logs", None),
    ]:
        res = client.request(
            method,
            url,
            json=body,
            headers={"Authorization": f"Bearer {user_token}"},
        )
        assert res.status_code == 403, f"Expected 403 for {method} {url}, got {res.status_code}"

    # Normal user CAN read public pricing
    pub_res = client.get(
        "/api/v1/credits/pricing",
        headers={"Authorization": f"Bearer {user_token}"},
    )
    assert pub_res.status_code == 200
    assert pub_res.json()["pricing_by_key"]["lead_search"]["credit_cost"] == 1

    # Admin CAN access rules
    adm_res = client.get(
        "/api/v1/admin/credit-control/rules",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert adm_res.status_code == 200
    assert adm_res.json()["summary"]["total_features"] == 5


@pytest.mark.anyio
async def test_dynamic_pricing_deduction_audit_history_and_inactive_safeguards():
    fake_db = _FakeDB()
    admin_oid, user_oid, full_oid = _seed_users(fake_db)
    app = _build_test_app(fake_db)
    client = TestClient(app)

    admin_token = create_access_token(
        str(admin_oid),
        additional_claims={"role": "ADMIN", "auth_collection": "users"},
    )
    user_token = create_access_token(
        str(user_oid),
        additional_claims={"role": "USER", "auth_collection": "users"},
    )

    # 1. Seed defaults and run an initial 10-lead deduction at 1 credit/lead = 10 credits
    first_tx = await pricing_svc.consume_credits_for_feature(
        fake_db,
        user_id=str(user_oid),
        feature_key=cred_svc.FEATURE_LEAD_SEARCH,
        quantity=10,
    )
    assert first_tx["deducted"] == 10
    assert first_tx["available_credits"] == 490

    # 2. Admin changes 1 Lead = 1 Credit -> 2 Credits
    upd_res = client.put(
        "/api/v1/admin/credit-control/rules/lead_search",
        json={"credit_cost": 2},
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert upd_res.status_code == 200
    assert upd_res.json()["rule"]["credit_cost"] == 2

    # Public pricing immediately reflects 2 credits
    pub_res = client.get(
        "/api/v1/credits/pricing",
        headers={"Authorization": f"Bearer {user_token}"},
    )
    assert pub_res.json()["pricing_by_key"]["lead_search"]["credit_cost"] == 2

    # 3. User requests 10 leads -> must charge 20 credits (490 -> 470)
    second_tx = await pricing_svc.consume_credits_for_feature(
        fake_db,
        user_id=str(user_oid),
        feature_key=cred_svc.FEATURE_LEAD_SEARCH,
        quantity=10,
    )
    assert second_tx["deducted"] == 20
    assert second_tx["available_credits"] == 470

    # 4. Existing transaction history retains original 10 credits for first tx and 20 for second
    txs = fake_db["credit_transactions"].docs
    assert len(txs) == 2
    assert txs[0]["credits_used"] == 10
    assert txs[1]["credits_used"] == 20

    # 5. Admin changes AI Content from 5 -> 8 credits
    ai_upd = client.put(
        "/api/v1/admin/credit-control/rules/ai_content_generation",
        json={"credit_cost": 8},
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert ai_upd.status_code == 200
    ai_tx = await pricing_svc.consume_credits_for_feature(
        fake_db,
        user_id=str(user_oid),
        feature_key=cred_svc.FEATURE_AI_CONTENT,
        quantity=1,
    )
    assert ai_tx["deducted"] == 8
    assert ai_tx["available_credits"] == 462

    # 6. Full Access user remains unrestricted by credit consumption
    full_tx = await pricing_svc.consume_credits_for_feature(
        fake_db,
        user_id=str(full_oid),
        feature_key=cred_svc.FEATURE_AI_CONTENT,
        quantity=1,
    )
    assert full_tx["unlimited"] is True
    assert full_tx["deducted"] == 0

    # 7. Deactivate rule -> blocks new operations (for both normal and full-access users)
    deact = client.patch(
        "/api/v1/admin/credit-control/rules/ai_content_generation/status",
        json={"status": "inactive"},
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert deact.status_code == 200

    with pytest.raises(pricing_svc.FeatureDisabledError):
        await pricing_svc.consume_credits_for_feature(
            fake_db,
            user_id=str(user_oid),
            feature_key=cred_svc.FEATURE_AI_CONTENT,
            quantity=1,
        )

    # 8. Missing rule fails safely instead of executing for free
    with pytest.raises(pricing_svc.FeaturePricingMissingError):
        await pricing_svc.consume_credits_for_feature(
            fake_db,
            user_id=str(user_oid),
            feature_key="nonexistent_feature",
            quantity=1,
        )

    # 9. Audit logs recorded all admin changes
    audit_res = client.get(
        "/api/v1/admin/credit-control/audit-logs",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert audit_res.status_code == 200
    logs = audit_res.json()["logs"]
    assert len(logs) == 3
    assert any(l["feature_key"] == "lead_search" and l["previous_credit_cost"] == 1 and l["new_credit_cost"] == 2 for l in logs)
    assert any(l["feature_key"] == "ai_content_generation" and l["action"] == "deactivated" for l in logs)


def test_custom_rule_crud_and_system_rule_delete_protection():
    fake_db = _FakeDB()
    admin_oid, _, _ = _seed_users(fake_db)
    app = _build_test_app(fake_db)
    client = TestClient(app)

    admin_token = create_access_token(
        str(admin_oid),
        additional_claims={"role": "ADMIN", "auth_collection": "users"},
    )

    # Negative / zero cost rejected
    bad_res = client.post(
        "/api/v1/admin/credit-control/rules",
        json={"feature_name": "Bad Rule", "credit_cost": 0},
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert bad_res.status_code == 422

    # Create custom rule
    create_res = client.post(
        "/api/v1/admin/credit-control/rules",
        json={
            "feature_name": "WhatsApp Bulk Blast",
            "feature_description": "Send 1 WhatsApp message",
            "credit_unit": "Per Action",
            "credit_cost": 3,
            "status": "active",
        },
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert create_res.status_code == 200
    created_id = create_res.json()["rule"]["id"]

    # Core system rule cannot be deleted
    del_core = client.delete(
        "/api/v1/admin/credit-control/rules/lead_search",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert del_core.status_code == 400

    # Custom rule CAN be deleted
    del_custom = client.delete(
        f"/api/v1/admin/credit-control/rules/{created_id}",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert del_custom.status_code == 200
    assert del_custom.json()["deleted"] is True
