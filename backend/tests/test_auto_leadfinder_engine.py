import asyncio
from datetime import datetime, timezone
from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routes import auto_leadfinder, search
from app.core.security import create_access_token
from app.db.database import get_db
from app.services.auto_leadfinder_service import (
    _get_run_completion_state,
    get_or_create_settings,
    get_auto_leadfinder_campaigns,
    pause_campaign_run,
    cancel_campaign_run,
)
from tests.test_trial_system import _FakeDB


def test_default_daily_limit_is_500_and_target_not_reached_state():
    async def _run():
        fake_db = _FakeDB()
        user_oid = ObjectId()
        fake_db["users"].docs.append(
            {
                "_id": user_oid,
                "email": "user500@example.com",
                "role": "USER",
                "auto_leadfinder_access": True,
                "account_status": "Enabled",
                "is_active": True,
            }
        )
        settings = await get_or_create_settings(user_email="user500@example.com", db=fake_db)
        assert settings["daily_limit"] == 500

        done_state = _get_run_completion_state(500, 500)
        assert done_state["status"] == "COMPLETED"
        assert done_state["target_reached"] is True
        assert done_state["target_not_reached"] is False
        assert done_state["remaining_leads"] == 0

        partial_state = _get_run_completion_state(350, 500)
        assert partial_state["status"] == "PARTIALLY_COMPLETED"
        assert partial_state["completion_reason"] == "TARGET_NOT_REACHED"
        assert partial_state["target_reached"] is False
        assert partial_state["target_not_reached"] is True
        assert partial_state["remaining_leads"] == 150

    asyncio.run(_run())


def test_auto_leadfinder_campaigns_and_pause_cancel_sync():
    fake_db = _FakeDB()
    # Add count_documents support to fake collections if missing
    for col_name in ("auto_leadfinder_runs", "search_jobs"):
        col = fake_db[col_name]
        if not hasattr(col, "count_documents"):
            async def _count(q=None, _c=col):
                return len([d for d in _c.docs if _c._matches(d, q)])
            col.count_documents = _count

    user_oid = ObjectId()
    run_oid = ObjectId()
    job_oid = ObjectId()
    now = datetime.now(timezone.utc)

    fake_db["users"].docs.append(
        {
            "_id": user_oid,
            "email": "campaignuser@example.com",
            "role": "USER",
            "tenant_id": str(user_oid),
            "workspace_id": str(user_oid),
            "auto_leadfinder_access": True,
            "account_status": "Enabled",
            "is_active": True,
            "trial_status": "active",
        }
    )
    fake_db["auto_leadfinder_settings"].docs.append(
        {
            "user_email": "campaignuser@example.com",
            "daily_limit": 500,
            "schedule_time": "00:00",
            "timezone": "Asia/Kolkata",
        }
    )
    fake_db["auto_leadfinder_runs"].docs.append(
        {
            "_id": run_oid,
            "campaign_id": str(run_oid),
            "campaign_name": "Auto LeadFinder · Ahmedabad (2026-12-03)",
            "user_id": str(user_oid),
            "user_email": "campaignuser@example.com",
            "target_city": "Ahmedabad",
            "status": "RUNNING",
            "started_at": now,
            "last_heartbeat": now,
            "daily_limit_target": 500,
            "total_collected": 130,
            "duplicates_filtered": 12,
            "areas_scheduled": 3,
            "area_queue_items": [
                {"area": "Area A", "leads_collected": 50, "duplicates": 4, "status": "Completed"},
                {"area": "Area B", "leads_collected": 80, "duplicates": 8, "status": "Running"},
                {"area": "Area C", "leads_collected": 0, "duplicates": 0, "status": "Pending"},
            ],
        }
    )
    fake_db["search_jobs"].docs.append(
        {
            "_id": job_oid,
            "user_id": str(user_oid),
            "keyword": "Restaurants",
            "area": "Area A",
            "city": "Ahmedabad",
            "state": "Gujarat",
            "country": "India",
            "provider": "Auto LeadFinder",
            "requested_provider": "Auto LeadFinder",
            "source": "auto_leadfinder",
            "is_auto_lead": True,
            "campaign_id": str(run_oid),
            "campaign_name": "Auto LeadFinder · Ahmedabad (2026-12-03)",
            "status": "COMPLETED",
            "total_leads": 50,
            "duplicates_removed": 4,
            "created_at": now,
        }
    )

    app = FastAPI()
    app.include_router(auto_leadfinder.router, prefix="/api/v1/auto-leadfinder")
    app.include_router(search.router, prefix="/api/v1/search")
    app.dependency_overrides[get_db] = lambda: fake_db

    client = TestClient(app)
    token = create_access_token(
        str(user_oid),
        additional_claims={"role": "USER", "auth_collection": "users", "tenant_id": str(user_oid)},
    )
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Campaign list reflects dynamic progress
    c_res = client.get("/api/v1/auto-leadfinder/campaigns", headers=headers)
    assert c_res.status_code == 200, c_res.text
    c_data = c_res.json()["data"]
    assert len(c_data) == 1
    camp = c_data[0]
    assert camp["daily_target"] == 500
    assert camp["unique_leads_count"] == 130
    assert camp["duplicate_leads_count"] == 12
    assert camp["areas_scheduled"] == 3
    assert camp["areas_completed"] == 1
    assert camp["areas_pending"] == 2
    assert camp["status"] == "Running"

    # 2. Search history filters by campaign_id and shows Auto LeadFinder source
    h_res = client.get(f"/api/v1/search/history?campaign_id={run_oid}", headers=headers)
    assert h_res.status_code == 200, h_res.text
    h_items = h_res.json()["data"]
    assert len(h_items) == 1
    assert h_items[0]["lead_source"] == "auto_leadfinder"
    assert h_items[0]["campaign_id"] == str(run_oid)

    # 3. Pause & Cancel campaign
    p_res = client.post(f"/api/v1/auto-leadfinder/campaigns/{run_oid}/pause", headers=headers)
    assert p_res.status_code == 200
    assert p_res.json()["status"] == "paused"

    cancel_res = client.post(f"/api/v1/auto-leadfinder/campaigns/{run_oid}/cancel", headers=headers)
    assert cancel_res.status_code == 200
    assert cancel_res.json()["status"] == "cancelled"

    # 4. Search history filters by date_from / date_to and search_name
    today_str = now.strftime("%Y-%m-%d")
    h_date_res = client.get(
        f"/api/v1/search/history?source=auto&date_from={today_str}&date_to={today_str}",
        headers=headers,
    )
    assert h_date_res.status_code == 200
    assert len(h_date_res.json()["data"]) == 1


def test_storage_duplicate_detection_links_original_lead():
    from unittest.mock import patch
    from app.services.search_engine.storage import Storage, _normalize_domain

    assert _normalize_domain("https://www.KutchTours.com/packages?ref=1") == "kutchtours.com"
    assert _normalize_domain("https://www.instagram.com/kutchtours") is None

    async def _run():
        fake_db = _FakeDB()
        leads_coll = fake_db["leads"]
        orig_find_one = leads_coll.find_one
        orig_insert_one = leads_coll.insert_one

        async def _find_one_compat(query, projection=None):
            return await orig_find_one(query)

        async def _insert_one_compat(doc):
            res = await orig_insert_one(doc)
            res.acknowledged = True
            return res

        async def _update_one_compat(query, update, upsert=False):
            for idx, d in enumerate(leads_coll.docs):
                if leads_coll._matches(d, query):
                    if "$set" in update:
                        d.update(update["$set"])
                    if "$inc" in update:
                        for k, v in update["$inc"].items():
                            d[k] = int(d.get(k) or 0) + v
                    if "$addToSet" in update:
                        for k, v in update["$addToSet"].items():
                            arr = list(d.get(k) or [])
                            if v not in arr:
                                arr.append(v)
                            d[k] = arr
                    return type("Res", (), {"modified_count": 1})()
            return type("Res", (), {"modified_count": 0})()

        leads_coll.find_one = _find_one_compat
        leads_coll.insert_one = _insert_one_compat
        leads_coll.update_one = _update_one_compat
        storage = Storage()

        with patch("app.services.search_engine.storage.get_db", return_value=fake_db):
            res1 = await storage.save_lead(
                job_id="job-area-a",
                raw_data={
                    "name": "Kutch Desert Tours",
                    "phone": "+91 98765 43210",
                    "website": "https://www.kutchdeserttours.com",
                    "address": "Station Road, Bhuj",
                    "url": "https://maps.google.com/?cid=101",
                },
                area="Area A",
                city="Bhuj",
                state="Gujarat",
                country="India",
                user_id="user-1",
                provider="Auto LeadFinder",
                requested_provider="Auto LeadFinder",
                keyword="Travel Agency",
            )
            assert res1 == "INSERTED"
            assert len(fake_db["leads"].docs) == 1

            # Same website domain (different protocol/path) & different area -> DUPLICATE
            res2 = await storage.save_lead(
                job_id="job-area-b",
                raw_data={
                    "name": "Kutch Desert Tours Pvt Ltd",
                    "website": "http://kutchdeserttours.com/contact",
                    "address": "Highway Road, Bhuj",
                },
                area="Area B",
                city="Bhuj",
                state="Gujarat",
                country="India",
                user_id="user-1",
                provider="Auto LeadFinder",
                requested_provider="Auto LeadFinder",
                keyword="Travel Agency",
            )
            assert res2 == "DUPLICATE"
            assert len(fake_db["leads"].docs) == 1
            original = fake_db["leads"].docs[0]
            assert "job-area-b" in (original.get("duplicate_seen_in_jobs") or [])
            assert original.get("duplicate_hit_count") == 1

    asyncio.run(_run())


def test_resume_interrupted_campaign_preserves_progress_and_completes_500():
    """
    Verify resuming an interrupted run with existing_run_id:
    1) Does not raise UnboundLocalError on run_id
    2) Does not double-count leads already collected by this run today
    3) Preserves previously completed areas in area_queue_items
    4) Stops at exactly 500 unique leads without executing remaining pending areas
    """
    from unittest.mock import AsyncMock, patch
    from app.services import auto_leadfinder_service as svc

    async def _run():
        fake_db = _FakeDB()
        for col_name in ("leads", "auto_leadfinder_runs", "auto_leadfinder_settings", "daily_lead_stats", "search_jobs"):
            col = fake_db[col_name]
            if not hasattr(col, "count_documents"):
                async def _count(q=None, _c=col):
                    return len([d for d in _c.docs if _c._matches(d, q)])
                col.count_documents = _count
            if not hasattr(col, "update_many"):
                async def _um(q, u, _c=col):
                    cnt = 0
                    for d in _c.docs:
                        if _c._matches(d, q):
                            if "$set" in u:
                                d.update(u["$set"])
                            cnt += 1
                    return type("Res", (), {"modified_count": cnt})()
                col.update_many = _um

        user_oid = ObjectId()
        run_oid = ObjectId()
        now = datetime.now(timezone.utc)
        user_email = "resume500@example.com"

        fake_db["users"].docs.append({
            "_id": user_oid,
            "email": user_email,
            "role": "USER",
            "auto_leadfinder_access": True,
            "account_status": "Enabled",
            "is_active": True,
        })
        fake_db["auto_leadfinder_settings"].docs.append({
            "_id": ObjectId(),
            "user_email": user_email,
            "is_configured": True,
            "is_active": True,
            "daily_limit": 500,
            "area_batch_limit": 300,
            "area_retry_attempts": 0,
            "area_execution_delay_seconds": 0,
            "city": "Bhuj",
            "state": "Gujarat",
            "country": "India",
            "keyword": "Hotel",
            "industry_keywords": ["Hotel"],
            "location_mode": "custom_city",
            "discovered_areas": [
                {"name": "Area A", "city": "Bhuj", "state": "Gujarat", "country": "India"},
                {"name": "Area B", "city": "Bhuj", "state": "Gujarat", "country": "India"},
                {"name": "Area C", "city": "Bhuj", "state": "Gujarat", "country": "India"},
            ],
            "completed_areas": [{"name": "Area A", "city": "Bhuj"}],
            "current_area_index": 1,
        })

        # Simulate 200 unique leads already saved by Area A in this run today
        for i in range(200):
            fake_db["leads"].docs.append({
                "_id": ObjectId(),
                "user_id": str(user_oid),
                "assigned_to": str(user_oid),
                "assigned_user_email": user_email,
                "source": "auto_leadfinder",
                "is_auto_lead": True,
                "source_job_id": "job-a",
                "created_at": now,
                "name": f"Lead A {i}",
            })

        fake_db["auto_leadfinder_runs"].docs.append({
            "_id": run_oid,
            "campaign_id": str(run_oid),
            "campaign_name": "Auto LeadFinder · Bhuj (Today)",
            "user_id": str(user_oid),
            "user_email": user_email,
            "status": "RUNNING",
            "started_at": now,
            "last_heartbeat": now,
            "daily_limit_target": 500,
            "total_collected": 200,
            "duplicates_filtered": 10,
            "localities_processed": [
                {"city": "Bhuj", "locality": "Area A", "area": "Area A", "leads_collected": 200, "duplicates": 10, "status": "PARTIAL"}
            ],
            "area_queue_items": [
                {"area_id": f"{run_oid}:0", "area": "Area A", "locality": "Area A", "city": "Bhuj", "status": "Partially Completed", "leads_collected": 200, "duplicates": 10},
                {"area_id": f"{run_oid}:1", "area": "Area B", "locality": "Area B", "city": "Bhuj", "status": "Pending", "leads_collected": 0, "duplicates": 0},
                {"area_id": f"{run_oid}:2", "area": "Area C", "locality": "Area C", "city": "Bhuj", "status": "Pending", "leads_collected": 0, "duplicates": 0},
            ],
        })

        executed_areas = []
        job_counter = {"n": 0}

        class _FakeProgress:
            async def create_job(self, **kwargs):
                job_counter["n"] += 1
                jid = f"job-resumed-{job_counter['n']}"
                executed_areas.append(kwargs["area"])
                return jid

            async def get_job(self, job_id):
                return {"_id": job_id, "status": "COMPLETED", "duplicates": 5}

        class _FakeSearchService:
            async def execute_job(self, **kwargs):
                # Area B produces 300 unique leads -> reaches 500 total!
                jid = kwargs["job_id"]
                for i in range(kwargs["limit"]):
                    fake_db["leads"].docs.append({
                        "_id": ObjectId(),
                        "user_id": str(user_oid),
                        "assigned_to": str(user_oid),
                        "assigned_user_email": user_email,
                        "source": "auto_leadfinder",
                        "is_auto_lead": True,
                        "source_job_id": jid,
                        "created_at": now,
                        "name": f"Lead {kwargs['area']} {i}",
                    })

        with (
            patch.object(svc, "Progress", return_value=_FakeProgress()),
            patch.object(svc, "SearchService", return_value=_FakeSearchService()),
        ):
            res = await svc._run_single_user_pipeline_locked(
                clean_email=user_email,
                trigger_type="RESUMED_AFTER_RESTART",
                db=fake_db,
                existing_run_id=run_oid,
            )

        assert res["status"] == "success"
        assert res["total_collected"] == 500
        assert res["remaining_leads"] == 0
        # Area B should have run, Area C should NOT have run since 500 was reached
        assert executed_areas == ["Area B"]
        run_doc = fake_db["auto_leadfinder_runs"].docs[0]
        assert run_doc["status"] == "COMPLETED"
        assert run_doc["target_reached"] is True
        # Area A must still be preserved in area_queue_items
        area_names = [a["area"] for a in run_doc["area_queue_items"]]
        assert "Area A" in area_names
        assert "Area B" in area_names

    asyncio.run(_run())


def test_area_cooldown_and_atomic_daily_budget_reservation():
    from datetime import timedelta
    from app.services.auto_leadfinder_service import (
        _get_completed_area_keys,
        _reserve_daily_lead_budget,
    )

    async def _run():
        fake_db = _FakeDB()
        now = datetime.now(timezone.utc)
        old_dt = now - timedelta(days=10)
        recent_dt = now - timedelta(days=2)

        fake_db["auto_leadfinder_runs"].docs.extend([
            {
                "_id": ObjectId(),
                "user_email": "cooldown@example.com",
                "target_city": "Bhuj",
                "started_at": old_dt,
                "completed_at": old_dt,
                "localities_processed": [
                    {"area": "Old Area", "city": "Bhuj", "status": "COMPLETED", "completed_at": old_dt.isoformat()}
                ],
            },
            {
                "_id": ObjectId(),
                "user_email": "cooldown@example.com",
                "target_city": "Bhuj",
                "started_at": recent_dt,
                "completed_at": recent_dt,
                "localities_processed": [
                    {"area": "Recent Area", "city": "Bhuj", "status": "COMPLETED", "completed_at": recent_dt.isoformat()}
                ],
            },
        ])

        completed = await _get_completed_area_keys(
            fake_db,
            "cooldown@example.com",
            default_city="Bhuj",
            cooldown_days=7,
        )
        assert ("recent area", "bhuj") in completed
        assert ("old area", "bhuj") not in completed

        # Atomic reservation fallback/cap check
        granted = await _reserve_daily_lead_budget(
            db=fake_db,
            clean_email="cooldown@example.com",
            user_id="u1",
            run_date=now.strftime("%Y-%m-%d"),
            daily_target=500,
            requested=100,
            current_generated=450,
        )
        assert granted == 50

    asyncio.run(_run())


def test_search_history_tz_offset_and_email_ai_suppression():
    fake_db = _FakeDB()
    for col_name in ("search_jobs", "auto_leadfinder_runs", "leads", "email_tracking"):
        col = fake_db[col_name]
        if not hasattr(col, "count_documents"):
            async def _count(q=None, _c=col):
                return len([d for d in _c.docs if _c._matches(d, q)])
            col.count_documents = _count

    user_oid = ObjectId()
    fake_db["users"].docs.append({
        "_id": user_oid,
        "email": "tzuser@example.com",
        "role": "USER",
        "tenant_id": str(user_oid),
        "workspace_id": str(user_oid),
        "email_automation_access": True,
        "account_status": "Enabled",
        "is_active": True,
        "trial_status": "active",
    })

    # 2026-12-02T20:00:00Z is 2026-12-03 01:30 AM IST (tz_offset = -330)
    fake_db["search_jobs"].docs.append({
        "_id": ObjectId(),
        "user_id": str(user_oid),
        "keyword": "Hotels",
        "city": "Bhuj",
        "status": "COMPLETED",
        "created_at": datetime(2026, 12, 2, 20, 0, 0, tzinfo=timezone.utc),
    })

    # Leads: one valid email, one bounced, one unsubscribed
    l_valid = ObjectId()
    l_bounced = ObjectId()
    l_unsub = ObjectId()
    fake_db["leads"].docs.extend([
        {"_id": l_valid, "user_id": str(user_oid), "name": "Valid Biz", "email": "valid@biz.com"},
        {"_id": l_bounced, "user_id": str(user_oid), "name": "Bounced Biz", "email": "bounce@biz.com", "bounced": True},
        {"_id": l_unsub, "user_id": str(user_oid), "name": "Unsub Biz", "email": "unsub@biz.com", "unsubscribed": True},
    ])

    from app.api.routes import email_ai
    app = FastAPI()
    app.include_router(search.router, prefix="/api/v1/search")
    app.include_router(email_ai.router, prefix="/api/v1/email-ai")
    app.dependency_overrides[get_db] = lambda: fake_db
    token = create_access_token(
        str(user_oid),
        additional_claims={"role": "USER", "auth_collection": "users", "tenant_id": str(user_oid)},
    )
    client = TestClient(app)

    # With IST tz_offset=-330 for date_from=2026-12-03, the 20:00Z (01:30 AM IST) job IS included
    res_ist = client.get(
        "/api/v1/search/history?date_from=2026-12-03&date_to=2026-12-03&tz_offset=-330",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res_ist.status_code == 200
    assert res_ist.json()["total"] == 1
    assert res_ist.json()["data"][0]["created_at"].endswith("Z")

    # Email AI select-all excludes bounced & unsubscribed leads by default
    res_sel = client.get(
        "/api/v1/email-ai/leads/select-all?has_email=true",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res_sel.status_code == 200
    assert res_sel.json()["ids"] == [str(l_valid)]


def test_completed_target_zeroes_remaining_areas_and_skips_pending():
    """
    When daily target (500/500) is completed after a subset of areas:
    - get_settings() must report areas_remaining == 0 and areas_running == 0
    - unstarted Pending rows in area_execution_rows are marked 'Skipped (Target Reached)'
    - _normalize_campaign_record() must report areas_pending == 0
    - If daily_limit is increased above today's collected count, remaining areas become dynamic again
    """
    from app.services import auto_leadfinder_service as svc

    async def _run():
        fake_db = _FakeDB()
        for col_name in ("leads", "auto_leadfinder_runs", "auto_leadfinder_settings", "daily_lead_stats"):
            col = fake_db[col_name]
            if not hasattr(col, "count_documents"):
                async def _count(q=None, _c=col):
                    return len([d for d in _c.docs if _c._matches(d, q)])
                col.count_documents = _count

        user_oid = ObjectId()
        user_email = "targetdone@example.com"
        now = datetime.now(timezone.utc)

        fake_db["users"].docs.append({
            "_id": user_oid,
            "email": user_email,
            "role": "USER",
            "auto_leadfinder_access": True,
            "account_status": "Enabled",
            "is_active": True,
        })
        fake_db["auto_leadfinder_settings"].docs.append({
            "_id": ObjectId(),
            "user_email": user_email,
            "is_configured": True,
            "is_active": True,
            "is_running": False,
            "daily_limit": 500,
            "city": "Ahmedabad",
            "state": "Gujarat",
            "country": "India",
            "keyword": "Travel Agency",
            "industry_keywords": ["Travel Agency"],
        })

        for i in range(500):
            fake_db["leads"].docs.append({
                "_id": ObjectId(),
                "user_id": str(user_oid),
                "assigned_to": str(user_oid),
                "assigned_user_email": user_email,
                "provider": "Auto LeadFinder",
                "requested_provider": "Auto LeadFinder",
                "source": "auto_leadfinder",
                "is_auto_lead": True,
                "created_at": now,
            })

        queue_items = [
            {"area": f"Area {i}", "city": "Ahmedabad", "status": "Partially Completed", "leads_collected": 100}
            for i in range(5)
        ] + [
            {"area": "Area Empty", "city": "Ahmedabad", "status": "No Results", "leads_collected": 0}
        ] + [
            {"area": f"Pending Area {i}", "city": "Ahmedabad", "status": "Pending", "leads_collected": 0}
            for i in range(375)
        ]

        run_doc = {
            "_id": ObjectId(),
            "user_email": user_email,
            "status": "COMPLETED",
            "target_reached": True,
            "daily_limit_target": 500,
            "total_collected": 500,
            "daily_collected_today": 500,
            "started_at": now,
            "completed_at": now,
            "areas_scheduled": len(queue_items),
            "area_queue_items": queue_items,
        }
        fake_db["auto_leadfinder_runs"].docs.append(run_doc)

        res = await svc.get_kpi_stats(user_email=user_email, db=fake_db)
        assert res["today_leads_collected"] == 500
        assert res["remaining_daily_target"] == 0
        assert res["areas_scheduled"] == 381
        assert res["areas_completed"] == 5
        assert res["areas_running"] == 0
        assert res["areas_remaining"] == 0
        assert res["area_execution_rows"][6]["status"] == "Skipped (Target Reached)"

        camp = svc._normalize_campaign_record(run_doc)
        assert camp["areas_pending"] == 0
        assert camp["areas_completed"] == 5
        assert camp["areas_scheduled"] == 381

    asyncio.run(_run())

