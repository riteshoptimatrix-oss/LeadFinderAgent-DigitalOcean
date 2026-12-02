from datetime import datetime, timezone
from unittest.mock import patch

import pytest
from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.dependencies import require_email_automation_access
from app.api.routes import email_ai as email_ai_routes
from app.db.database import get_db
from app.models.user import UserInDB
from app.services.email_ai.deliverability import (
    check_domain_dns_health_sync,
    classify_smtp_error,
    redact_secrets,
)


def test_redact_secrets_masks_credentials_and_tokens():
    raw = {
        "smtp_host": "smtp.gmail.com",
        "smtp_pass": "super-secret-app-password",
        "nested": {"api_key": "sk-12345", "note": "Bearer my.jwt.token"},
    }
    cleaned = redact_secrets(raw)
    assert cleaned["smtp_host"] == "smtp.gmail.com"
    assert cleaned["smtp_pass"] == "[REDACTED]"
    assert cleaned["nested"]["api_key"] == "[REDACTED]"
    assert "my.jwt.token" not in cleaned["nested"]["note"]


def test_classify_smtp_error_distinguishes_permanent_and_temporary():
    hard = classify_smtp_error("550 5.1.1 The email account does not exist")
    assert hard["event_type"] == "hard_bounced"
    assert hard["is_permanent"] is True
    assert hard["should_suppress"] is True

    rej = classify_smtp_error("535 5.7.8 Authentication failed: rejected credentials")
    assert rej["event_type"] == "rejected"
    assert rej["is_permanent"] is True
    assert rej["should_suppress"] is False

    soft = classify_smtp_error("421 4.7.0 Temporary rate limit exceeded, try again later")
    assert soft["event_type"] == "soft_bounced"
    assert soft["is_permanent"] is False

    net = classify_smtp_error("Connection timed out after 15s")
    assert net["event_type"] == "failed"
    assert net["is_permanent"] is False


def test_dns_health_check_verified_and_missing_states():
    def fake_txt(host, timeout=3.5):
        if host == "acme.com":
            return ["v=spf1 include:_spf.google.com ~all"], None
        if host == "_dmarc.acme.com":
            return ["v=DMARC1; p=reject; rua=mailto:dmarc@acme.com"], None
        if host == "google._domainkey.acme.com":
            return ["v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A"], None
        return [], None

    with (
        patch("app.services.email_ai.deliverability._query_mx_records_sync", return_value=(["aspmx.l.google.com"], None)),
        patch("app.services.email_ai.deliverability._query_txt_records_sync", side_effect=fake_txt),
    ):
        res = check_domain_dns_health_sync("acme.com")
        assert res["domain_verification_status"] == "Verified"
        assert res["spf"]["status"] == "Verified"
        assert res["dmarc"]["status"] == "Verified"
        assert res["dkim"]["status"] == "Verified"
        assert res["dkim"]["selector"] == "google"

    with (
        patch("app.services.email_ai.deliverability._query_mx_records_sync", return_value=([], None)),
        patch("app.services.email_ai.deliverability._query_txt_records_sync", return_value=([], None)),
    ):
        res_empty = check_domain_dns_health_sync("unconfigured.example")
        assert res_empty["spf"]["status"] == "Not Configured"
        assert res_empty["dmarc"]["status"] == "Not Configured"
        assert res_empty["domain_verification_status"] != "Verified"


class _FakeCursor:
    def __init__(self, docs):
        self._docs = list(docs)

    def sort(self, field, direction):
        self._docs.sort(
            key=lambda d: d.get(field) or datetime.min.replace(tzinfo=timezone.utc),
            reverse=(direction == -1),
        )
        return self

    def skip(self, n):
        self._docs = self._docs[n:]
        return self

    def limit(self, n):
        self._docs = self._docs[:n]
        return self

    async def to_list(self, _n):
        return list(self._docs)


class _FakeCollection:
    def __init__(self, initial=None):
        self.docs = list(initial or [])

    @staticmethod
    def _matches(doc, query):
        for k, v in query.items():
            if k == "$or":
                if not any(_FakeCollection._matches(doc, sub) for sub in v):
                    return False
                continue
            val = doc.get(k)
            if isinstance(v, dict):
                if "$gte" in v and (val is None or val < v["$gte"]):
                    return False
                if "$in" in v and val not in v["$in"]:
                    return False
                if "$ne" in v and val == v["$ne"]:
                    return False
                if "$regex" in v:
                    import re
                    if not re.search(v["$regex"], str(val or ""), re.IGNORECASE):
                        return False
            else:
                if val != v:
                    return False
        return True

    def find(self, query=None, _proj=None):
        matched = [d for d in self.docs if self._matches(d, query or {})]
        return _FakeCursor(matched)

    async def find_one(self, query=None, _proj=None, sort=None):
        matched = [d for d in self.docs if self._matches(d, query or {})]
        if not matched:
            return None
        return matched[0]

    async def count_documents(self, query=None):
        return sum(1 for d in self.docs if self._matches(d, query or {}))

    async def insert_one(self, doc):
        d = dict(doc)
        d.setdefault("_id", ObjectId())
        self.docs.append(d)
        return type("Res", (), {"inserted_id": d["_id"]})()

    async def update_one(self, query, update, upsert=False):
        target = await self.find_one(query)
        if target is None:
            if not upsert:
                return type("Res", (), {"modified_count": 0})()
            target = {"_id": ObjectId()}
            for k, v in query.items():
                if not k.startswith("$"):
                    target[k] = v
            for k, v in update.get("$setOnInsert", {}).items():
                target[k] = v
            self.docs.append(target)
        for k, v in update.get("$set", {}).items():
            target[k] = v
        for k, v in update.get("$inc", {}).items():
            target[k] = (target.get(k) or 0) + v
        return type("Res", (), {"modified_count": 1})()

    async def delete_one(self, query):
        for idx, d in enumerate(self.docs):
            if self._matches(d, query):
                self.docs.pop(idx)
                return type("Res", (), {"deleted_count": 1})()
        return type("Res", (), {"deleted_count": 0})()


class _FakeDB:
    def __init__(self):
        self.collections = {}

    def __getitem__(self, name):
        if name not in self.collections:
            self.collections[name] = _FakeCollection()
        return self.collections[name]


def _build_test_client(fake_db, uid):
    app = FastAPI()
    app.include_router(email_ai_routes.router, prefix="/api/v1/email-ai")

    async def _override_user():
        return UserInDB(
            _id=str(uid),
            email="owner@acme.com",
            full_name="Owner",
            hashed_password="x",
            role="USER",
            is_active=True,
            email_automation_access=True,
        )

    async def _override_db():
        return fake_db

    app.dependency_overrides[require_email_automation_access] = _override_user
    app.dependency_overrides[get_db] = _override_db
    return TestClient(app)


def test_analytics_denominator_event_separation_and_dated_trends():
    uid = ObjectId()
    fake_db = _FakeDB()
    now_iso = datetime.now(timezone.utc).isoformat()
    fake_db["email_ai_campaigns"].docs.append({
        "_id": ObjectId(),
        "user_id": str(uid),
        "logs": [
            {"status": "sent", "event_type": "accepted_by_provider", "processed_at": now_iso, "duration": 1.2},
            {"status": "sent", "event_type": "accepted_by_provider", "processed_at": now_iso, "duration": 1.4},
            {"status": "sent", "event_type": "accepted_by_provider", "processed_at": now_iso, "duration": 1.0},
            {"status": "sent", "event_type": "accepted_by_provider", "processed_at": now_iso, "duration": 1.1},
            {"status": "failed", "event_type": "hard_bounced", "processed_at": now_iso, "error": "550 5.1.1 user unknown"},
            {"status": "failed", "event_type": "soft_bounced", "processed_at": now_iso, "error": "421 rate limit"},
            {"status": "failed", "event_type": "rejected", "processed_at": now_iso, "error": "535 auth rejected"},
            {"status": "failed", "event_type": "failed", "processed_at": now_iso, "error": "timeout"},
        ],
    })

    client = _build_test_client(fake_db, uid)
    resp = client.get("/api/v1/email-ai/analytics?days=14")
    assert resp.status_code == 200
    data = resp.json()

    assert data["total_attempted"] == 8
    assert data["accepted_by_provider"] == 4
    assert data["hard_bounced"] == 1
    assert data["soft_bounced"] == 1
    assert data["bounced"] == 2
    assert data["rejected"] == 1
    assert data["failed"] == 1
    assert data["acceptance_rate"] == 50.0
    assert data["delivery_confirmation_supported"] is False
    assert data["delivery_rate"] is None
    assert "4 / 8" in data["definitions"]["acceptance_rate"]
    assert len(data["daily_trends"]) == 14
    assert data["daily_trends"][-1]["accepted"] == 4
    assert data["daily_trends"][-1]["bounced"] == 2


def test_suppression_crud_audit_and_webhook_deduplication(monkeypatch):
    uid = ObjectId()
    fake_db = _FakeDB()
    fake_db["email_tracking"].docs.append({
        "_id": ObjectId(),
        "user_id": str(uid),
        "campaign_id": "camp1",
        "lead_id": "lead1",
        "tracking_id": "trk_123",
        "recipient_email": "bounce@example.com",
        "created_at": datetime.now(timezone.utc),
    })

    client = _build_test_client(fake_db, uid)

    # 1. Manual suppression CRUD + audit log
    add_resp = client.post("/api/v1/email-ai/suppression", json={"email": "block@example.com", "reason": "manual"})
    assert add_resp.status_code == 200
    list_resp = client.get("/api/v1/email-ai/suppression")
    assert list_resp.status_code == 200
    assert list_resp.json()["total"] == 1

    del_resp = client.delete("/api/v1/email-ai/suppression/block@example.com")
    assert del_resp.status_code == 200
    assert client.get("/api/v1/email-ai/suppression").json()["total"] == 0

    # 2. Webhook secret check + deduplication + auto-suppression
    monkeypatch.setenv("EMAIL_WEBHOOK_SECRET", "top-secret-hook")
    unauth = client.post(
        "/api/v1/email-ai/webhooks/events",
        json={"event_id": "evt-1", "event_type": "hard_bounced", "tracking_id": "trk_123"},
    )
    assert unauth.status_code == 401

    ok = client.post(
        "/api/v1/email-ai/webhooks/events",
        headers={"X-Webhook-Secret": "top-secret-hook"},
        json={"event_id": "evt-1", "event_type": "hard_bounced", "tracking_id": "trk_123", "reason": "550 5.1.1"},
    )
    assert ok.status_code == 200
    assert ok.json()["deduplicated"] is False

    dup = client.post(
        "/api/v1/email-ai/webhooks/events",
        headers={"X-Webhook-Secret": "top-secret-hook"},
        json={"event_id": "evt-1", "event_type": "hard_bounced", "tracking_id": "trk_123"},
    )
    assert dup.status_code == 200
    assert dup.json()["deduplicated"] is True

    # Auto-suppressed in suppression list & recorded in audit logs
    sup_list = client.get("/api/v1/email-ai/suppression").json()
    assert any(item["email"] == "bounce@example.com" for item in sup_list["data"])

    audit_resp = client.get("/api/v1/email-ai/audit-logs")
    assert audit_resp.status_code == 200
    assert audit_resp.json()["total"] >= 3



def test_parse_generated_email_template_and_optiai_routes():
    from unittest.mock import AsyncMock
    from app.services.ai_content.gemini_service import parse_generated_email_template, gemini_service

    raw = (
        'Here is your email:\n'
        'Subject: Quick question on your Q2 outreach\n\n'
        'Hi [Recipient Name],\n\n'
        'We help growing U.S. agencies automate verified lead outreach without hurting inbox placement.\n\n'
        'Best regards,\n'
        'Ritesh Gajjar\n'
        'OptiMatrix\n\n'
        'How would you like to continue?\n'
        'Open in draft editor\n'
        'Open in Gmail'
    )
    parsed = parse_generated_email_template(raw)
    assert parsed["subject"] == "Quick question on your Q2 outreach"
    assert "Here is your email:" not in parsed["body_text"]
    assert "Open in draft editor" not in parsed["body_text"]
    assert "Open in Gmail" not in parsed["body_text"]
    assert "{{owner_name}}" in parsed["body_text"]
    assert "<p style=" in parsed["body_html"]
    assert "Hi {{owner_name}}," in parsed["body_html"]

    from app.services.email_ai.smtp_worker import EmailAIQueueWorker
    worker = EmailAIQueueWorker(db=None)
    rendered = worker._replace_variables(
        "Hi {{owner_name}}, welcome to {{business_name}}!",
        {"business_name": "Strive HB"},
    )
    assert rendered == "Hi Strive HB, welcome to Strive HB!"
    rendered_fallback = worker._replace_variables("Hi [Recipient Name],", {})
    assert rendered_fallback == "Hi there,"

    uid = ObjectId()
    fake_db = _FakeDB()
    fake_db["users"].docs.append({
        "_id": uid,
        "email": "owner@acme.com",
        "full_name": "Ritesh Gajjar",
        "company_name": "OptiMatrix Inc",
    })
    client = _build_test_client(fake_db, uid)

    mock_gen = AsyncMock(return_value={
        "subject": "Partnering with {{business_name}}",
        "body_text": "Hi [Recipient Name],\n\nShort pitch.\n\nBest regards,\nRitesh Gajjar\nOptiMatrix Inc",
        "body_html": "<p>Hi [Recipient Name],</p>\n<p>Short pitch.</p>\n<p>Best regards,<br />Ritesh Gajjar<br />OptiMatrix Inc</p>",
        "raw_output": "",
    })
    mock_edit = AsyncMock(return_value={
        "subject": "Quick 10-min chat for {{business_name}}?",
        "body_text": "Hi [Recipient Name],\n\nUpdated shorter pitch.\n\nBest regards,\nRitesh Gajjar\nOptiMatrix Inc",
        "body_html": "<p>Hi [Recipient Name],</p>\n<p>Updated shorter pitch.</p>\n<p>Best regards,<br />Ritesh Gajjar<br />OptiMatrix Inc</p>",
        "raw_output": "",
    })

    with (
        patch.object(gemini_service, "generate_email_template", mock_gen),
        patch.object(gemini_service, "modify_email_template", mock_edit),
    ):
        gen_resp = client.post(
            "/api/v1/email-ai/templates/optiai-generate",
            json={"email_topic": "Pitch B2B lead finder to SaaS founders", "category": "Cold Outreach"},
        )
        assert gen_resp.status_code == 200
        created = gen_resp.json()
        assert created["subject"] == "Partnering with {{business_name}}"
        assert created["sender_context"]["full_name"] == "Ritesh Gajjar"
        assert created["sender_context"]["company_name"] == "OptiMatrix Inc"
        assert mock_gen.await_args.kwargs["full_name"] == "Ritesh Gajjar"
        assert mock_gen.await_args.kwargs["company_name"] == "OptiMatrix Inc"

        tpl_id = created["_id"]
        edit_resp = client.post(
            f"/api/v1/email-ai/templates/{tpl_id}/optiai-edit",
            json={"instruction": "Make it shorter with a clearer call-to-action"},
        )
        assert edit_resp.status_code == 200
        updated = edit_resp.json()
        assert updated["subject"] == "Quick 10-min chat for {{business_name}}?"
        assert updated["version"] == 2

        # Verify template shows up in Library listing
        lib_resp = client.get("/api/v1/email-ai/templates")
        assert lib_resp.status_code == 200
        assert any(t["_id"] == tpl_id and t["version"] == 2 for t in lib_resp.json())

        # Verify optiai-edit works even on a blank template (falls back to generate instead of 400)
        blank_tpl = client.post(
            "/api/v1/email-ai/templates",
            json={"name": "Blank Template", "subject": "", "body_html": "", "body_text": ""},
        ).json()
        blank_edit_resp = client.post(
            f"/api/v1/email-ai/templates/{blank_tpl['_id']}/optiai-edit",
            json={"instruction": "Write a short cold email about SEO audits", "subject": "", "body_html": ""},
        )
        assert blank_edit_resp.status_code == 200
        assert blank_edit_resp.json()["subject"] == "Partnering with {{business_name}}"
