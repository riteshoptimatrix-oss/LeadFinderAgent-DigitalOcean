from datetime import datetime, timezone
from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routes import leads
from app.core.security import create_access_token
from app.db.database import get_db
from tests.test_trial_system import _FakeDB


def test_leads_summary_eas_counts_and_filter():
    fake_db = _FakeDB()
    user_oid = ObjectId()
    now = datetime.now(timezone.utc)

    fake_db["users"].docs.append(
        {
            "_id": user_oid,
            "email": "easuser@example.com",
            "role": "USER",
            "tenant_id": str(user_oid),
            "workspace_id": str(user_oid),
            "account_status": "Enabled",
            "is_active": True,
            "trial_status": "active",
        }
    )

    fake_db["leads"].docs.extend(
        [
            {
                "_id": ObjectId(),
                "user_id": str(user_oid),
                "name": "Sent Lead 1",
                "easyadserver_sent": True,
                "easyadserver_status": "SUCCESS",
                "created_at": now,
            },
            {
                "_id": ObjectId(),
                "user_id": str(user_oid),
                "name": "Sent Lead 2",
                "easyadserver_sent": True,
                "easyadserver_status": "SUCCESS",
                "created_at": now,
            },
            {
                "_id": ObjectId(),
                "user_id": str(user_oid),
                "name": "Failed Lead",
                "easyadserver_sent": False,
                "easyadserver_status": "FAILED",
                "created_at": now,
            },
            {
                "_id": ObjectId(),
                "user_id": str(user_oid),
                "name": "Pending Lead",
                "easyadserver_sent": False,
                "created_at": now,
            },
        ]
    )

    # Add aggregate & count_documents to fake leads collection for /summary and /leads
    leads_col = fake_db["leads"]

    async def _count_documents(q=None):
        return len([d for d in leads_col.docs if leads_col._matches(d, q)])

    class _AggCursor:
        def __init__(self, res):
            self._res = res

        async def to_list(self, _n):
            return self._res

    def _aggregate(pipeline):
        match_q = pipeline[0].get("$match", {})
        matched = [d for d in leads_col.docs if leads_col._matches(d, match_q)]
        facets = pipeline[1].get("$facet", {})
        out = {}
        for k, stages in facets.items():
            sub_match = stages[0].get("$match", {}) if len(stages) > 1 else {}
            cnt = len([d for d in matched if leads_col._matches(d, sub_match)])
            out[k] = [{"count": cnt}]
        return _AggCursor([out])

    leads_col.count_documents = _count_documents
    leads_col.aggregate = _aggregate

    app = FastAPI()
    app.include_router(leads.router, prefix="/api/v1/leads")
    app.dependency_overrides[get_db] = lambda: fake_db

    client = TestClient(app)
    token = create_access_token(
        str(user_oid),
        additional_claims={"role": "USER", "auth_collection": "users", "tenant_id": str(user_oid)},
    )
    headers = {"Authorization": f"Bearer {token}"}

    summary_res = client.get("/api/v1/leads/summary", headers=headers)
    assert summary_res.status_code == 200, summary_res.text
    s = summary_res.json()
    assert s["total"] == 4
    assert s["eas_sent"] == 2
    assert s["eas_failed"] == 1
    assert s["eas_pending"] == 1

    sent_list_res = client.get("/api/v1/leads?eas_status=sent", headers=headers)
    assert sent_list_res.status_code == 200, sent_list_res.text
    items = sent_list_res.json()["data"]
    assert len(items) == 2
    assert all(it["easyadserver_sent"] is True for it in items)
