import asyncio
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch
from apscheduler.schedulers.asyncio import AsyncIOScheduler

from app.services.auto_leadfinder_service import (
    _build_ordered_area_queue,
    _dedupe_area_candidates,
    _get_run_completion_state,
    _run_single_user_pipeline_locked,
    delete_selected_schedules,
    get_next_scheduled_run_ist,
    get_today_midnight_utc,
    is_run_stale,
    stop_running_schedule,
)
from app.services.scheduled_tasks_service import schedule_auto_leadfinder_job


def test_run_is_completed_after_reaching_target():
    assert _get_run_completion_state(500, 500) == {
        "status": "COMPLETED",
        "completion_reason": "TARGET_REACHED",
        "target_reached": True,
        "target_not_reached": False,
        "remaining_leads": 0,
        "error_message": None,
    }


def test_partial_or_exhausted_run_completes_without_failed_status():
    assert _get_run_completion_state(155, 500) == {
        "status": "PARTIALLY_COMPLETED",
        "completion_reason": "TARGET_NOT_REACHED",
        "target_reached": False,
        "target_not_reached": True,
        "remaining_leads": 345,
        "error_message": None,
    }


def test_long_running_job_with_fresh_heartbeat_is_not_stale():
    now = datetime.now(timezone.utc)
    run_doc = {
        "started_at": now - timedelta(minutes=50),
        "last_heartbeat": now - timedelta(minutes=1),
    }
    assert is_run_stale(run_doc, now_utc=now) is False


def test_job_with_expired_heartbeat_is_stale():
    now = datetime.now(timezone.utc)
    run_doc = {
        "started_at": now - timedelta(minutes=50),
        "last_heartbeat": now - timedelta(minutes=35),
    }
    assert is_run_stale(run_doc, now_utc=now) is True


def test_job_exceeding_max_runtime_is_stale():
    now = datetime.now(timezone.utc)
    run_doc = {
        "started_at": now - timedelta(hours=7),
        "last_heartbeat": now - timedelta(minutes=1),
    }
    assert is_run_stale(run_doc, now_utc=now) is True


def test_area_candidates_are_deduplicated_by_name_and_city():
    areas = _dedupe_area_candidates(
        [
            {"name": "Station Road", "city": "Bhuj"},
            {"name": "station road", "city": "Bhuj"},
            {"name": "Station Road", "city": "Mandvi"},
            {"locality": "Market"},
        ],
        default_city="Kutch",
        default_state="Gujarat",
        default_country="India",
    )

    assert [(area["name"], area["city"]) for area in areas] == [
        ("Station Road", "Bhuj"),
        ("Station Road", "Mandvi"),
        ("Market", "Kutch"),
    ]


def test_dynamic_schedule_time_and_reset_boundary():
    ref = datetime(2026, 12, 3, 10, 0, tzinfo=timezone.utc)  # 15:30 IST
    next_run = get_next_scheduled_run_ist(schedule_time="18:45", tz_name="Asia/Kolkata", now_ref=ref)
    assert next_run.hour == 18
    assert next_run.minute == 45
    assert next_run.day == 3

    next_run_tomorrow = get_next_scheduled_run_ist(schedule_time="08:15", tz_name="Asia/Kolkata", now_ref=ref)
    assert next_run_tomorrow.hour == 8
    assert next_run_tomorrow.minute == 15
    assert next_run_tomorrow.day == 4

    reset_utc = get_today_midnight_utc(tz_name="Asia/Kolkata", reset_time="06:00")
    assert reset_utc.tzinfo == timezone.utc


def test_apscheduler_dynamic_registration_and_update():
    async def _run():
        sched = AsyncIOScheduler()
        schedule_auto_leadfinder_job(
            sched,
            user_email="user@example.com",
            schedule_time="14:30",
            is_active=True,
            tz_name="Asia/Kolkata",
        )
        job = sched.get_job("auto_leadfinder_user@example.com")
        assert job is not None
        assert "hour='14'" in str(job.trigger)
        assert "minute='30'" in str(job.trigger)

        # Updating schedule_time immediately updates the live APScheduler trigger
        schedule_auto_leadfinder_job(
            sched,
            user_email="user@example.com",
            schedule_time="09:15",
            is_active=True,
            tz_name="Asia/Kolkata",
        )
        updated_job = sched.get_job("auto_leadfinder_user@example.com")
        assert updated_job is not None
        assert "hour='9'" in str(updated_job.trigger)
        assert "minute='15'" in str(updated_job.trigger)

        # Deactivating removes the job
        schedule_auto_leadfinder_job(
            sched,
            user_email="user@example.com",
            schedule_time="09:15",
            is_active=False,
        )
        assert sched.get_job("auto_leadfinder_user@example.com") is None

    asyncio.run(_run())


def test_ordered_area_queue_rotates_and_appends_fallbacks():
    discovered = [
        {"name": "Area 1", "city": "Bhuj"},
        {"name": "Area 2", "city": "Bhuj"},
        {"name": "Area 3", "city": "Bhuj"},
    ]
    fallbacks = [
        {"name": "Area 2", "city": "Bhuj"},  # duplicate, should be deduped
        {"name": "Fallback Hub", "city": "Bhuj"},
    ]
    ordered = _build_ordered_area_queue(discovered, 1, fallbacks, "Bhuj", "Gujarat", "India")
    assert [a["name"] for a in ordered] == ["Area 2", "Area 3", "Area 1", "Fallback Hub"]

    # Completed areas must be excluded so they never re-run
    filtered = _build_ordered_area_queue(
        discovered,
        0,
        fallbacks,
        "Bhuj",
        "Gujarat",
        "India",
        completed_area_keys={("area 1", "bhuj"), ("area 3", "bhuj")},
    )
    assert [a["name"] for a in filtered] == ["Area 2", "Fallback Hub"]


def _make_mock_db(settings_doc, already_today=0, yields_by_area=None):
    """Build a lightweight async mock DB for testing _run_single_user_pipeline_locked."""
    yields_by_area = yields_by_area or {}
    job_to_area = {}
    runs_store = {}

    class MockCollection:
        def __init__(self, name):
            self.name = name

        async def find_one(self, query=None, *args, **kwargs):
            if self.name == "auto_leadfinder_runs":
                if query and "_id" in query:
                    return runs_store.get(query["_id"])
                return None
            if self.name == "users":
                return {"_id": "uid-1", "email": settings_doc["user_email"], "auto_leadfinder_access": True, "role": "USER"}
            return None

        async def insert_one(self, doc):
            if self.name == "auto_leadfinder_runs":
                runs_store[doc["_id"]] = dict(doc)
            return MagicMock(inserted_id=doc.get("_id"))

        async def update_one(self, flt, upd, *args, **kwargs):
            if self.name == "auto_leadfinder_runs" and flt.get("_id") in runs_store:
                runs_store[flt["_id"]].update(upd.get("$set", {}))
            return MagicMock(modified_count=1)

        async def update_many(self, *args, **kwargs):
            return MagicMock(modified_count=1)

        async def count_documents(self, flt):
            if self.name == "leads":
                if "source_job_id" in flt:
                    area = job_to_area.get(flt["source_job_id"])
                    val = yields_by_area.get(area, 0)
                    if callable(val):
                        return val()
                    return val
                return already_today
            return 0

    collections = {
        "auto_leadfinder_runs": MockCollection("auto_leadfinder_runs"),
        "auto_leadfinder_settings": MockCollection("auto_leadfinder_settings"),
        "users": MockCollection("users"),
        "leads": MockCollection("leads"),
    }

    class MockDB:
        def __getitem__(self, item):
            return collections[item]

    return MockDB(), job_to_area, runs_store


def test_multi_area_fallback_completes_500_lead_target():
    """Area 1=200, Area 2=150, Area 3=100, Area 4=50 -> stops at 500 without running Area 5."""
    async def _run():
        areas = [
            {"name": "Area 1", "city": "Bhuj"},
            {"name": "Area 2", "city": "Bhuj"},
            {"name": "Area 3", "city": "Bhuj"},
            {"name": "Area 4", "city": "Bhuj"},
            {"name": "Area 5", "city": "Bhuj"},
        ]
        settings_doc = {
            "user_email": "test@example.com",
            "is_configured": True,
            "is_active": True,
            "daily_limit": 500,
            "city": "Bhuj",
            "state": "Gujarat",
            "country": "India",
            "keyword": "Travel Agency",
            "industry_keywords": ["Travel Agency"],
            "discovered_areas": areas,
            "current_area_index": 0,
            "area_batch_limit": 200,
            "area_retry_attempts": 1,
            "area_retry_delay_seconds": 0,
            "schedule_time": "10:00",
            "timezone": "Asia/Kolkata",
        }
        yields = {"Area 1": 200, "Area 2": 150, "Area 3": 100, "Area 4": 50, "Area 5": 100}
        mock_db, job_to_area, _ = _make_mock_db(settings_doc, already_today=0, yields_by_area=yields)

        executed_areas = []

        async def fake_create_job(**kwargs):
            jid = f"job-{len(executed_areas) + 1}"
            job_to_area[jid] = kwargs["area"]
            return jid

        async def fake_execute_job(**kwargs):
            executed_areas.append(kwargs["area"])

        with patch("app.services.auto_leadfinder_service.get_or_create_settings", AsyncMock(return_value=settings_doc)), \
             patch("app.services.auto_leadfinder_service.get_target_user", AsyncMock(return_value={"_id": "uid-1", "email": "test@example.com", "auto_leadfinder_access": True, "role": "USER"})), \
             patch("app.services.auto_leadfinder_service.Progress") as MockProgress, \
             patch("app.services.auto_leadfinder_service._execute_job_with_heartbeat", side_effect=fake_execute_job):
            MockProgress.return_value.create_job = AsyncMock(side_effect=fake_create_job)
            MockProgress.return_value.get_job = AsyncMock(return_value={"duplicates": 0})

            res = await _run_single_user_pipeline_locked("test@example.com", "SCHEDULED", mock_db)

        assert res["status"] == "success"
        assert res["total_collected"] == 500
        assert res["remaining_leads"] == 0
        assert executed_areas == ["Area 1", "Area 2", "Area 3", "Area 4"]
        assert len(res["localities_processed"]) == 4
        assert res["localities_processed"][0]["total_collected_today"] == 200
        assert res["localities_processed"][3]["total_collected_today"] == 500
        assert res["localities_processed"][3]["remaining_target"] == 0

    asyncio.run(_run())


def test_zero_lead_and_failed_area_continue_to_next_area():
    """Zero-lead area and failing area do not stop the pipeline from reaching target."""
    async def _run():
        areas = [
            {"name": "Empty Area", "city": "Bhuj"},
            {"name": "Failing Area", "city": "Bhuj"},
            {"name": "Good Area", "city": "Bhuj"},
        ]
        settings_doc = {
            "user_email": "test@example.com",
            "is_configured": True,
            "is_active": True,
            "daily_limit": 100,
            "city": "Bhuj",
            "state": "Gujarat",
            "country": "India",
            "keyword": "Travel Agency",
            "industry_keywords": ["Travel Agency"],
            "discovered_areas": areas,
            "current_area_index": 0,
            "area_batch_limit": 100,
            "area_retry_attempts": 1,
            "area_retry_delay_seconds": 0,
            "max_areas_per_run": 3,
        }
        yields = {"Empty Area": 0, "Failing Area": 0, "Good Area": 100}
        mock_db, job_to_area, _ = _make_mock_db(settings_doc, already_today=0, yields_by_area=yields)

        async def fake_create_job(**kwargs):
            jid = f"job-{kwargs['area']}-{len(job_to_area)}"
            job_to_area[jid] = kwargs["area"]
            return jid

        async def fake_execute_job(**kwargs):
            if kwargs["area"] == "Failing Area":
                raise RuntimeError("Temporary network timeout")

        with patch("app.services.auto_leadfinder_service.get_or_create_settings", AsyncMock(return_value=settings_doc)), \
             patch("app.services.auto_leadfinder_service.get_target_user", AsyncMock(return_value={"_id": "uid-1", "email": "test@example.com", "auto_leadfinder_access": True, "role": "USER"})), \
             patch("app.services.auto_leadfinder_service.Progress") as MockProgress, \
             patch("app.services.auto_leadfinder_service._execute_job_with_heartbeat", side_effect=fake_execute_job):
            MockProgress.return_value.create_job = AsyncMock(side_effect=fake_create_job)
            MockProgress.return_value.get_job = AsyncMock(return_value={"duplicates": 0})

            res = await _run_single_user_pipeline_locked("test@example.com", "SCHEDULED", mock_db)

        assert res["status"] == "success"
        assert res["total_collected"] == 100
        assert [x["status"] for x in res["localities_processed"]] == ["ZERO_LEADS", "FAILED", "COMPLETED"]
        assert "Temporary network timeout" in res["localities_processed"][1]["failure_reason"]

    asyncio.run(_run())


def test_skips_execution_when_daily_target_already_met():
    async def _run():
        settings_doc = {
            "user_email": "test@example.com",
            "is_configured": True,
            "is_active": True,
            "daily_limit": 500,
            "city": "Bhuj",
            "keyword": "Travel Agency",
        }
        mock_db, _, _ = _make_mock_db(settings_doc, already_today=500)

        with patch("app.services.auto_leadfinder_service.get_or_create_settings", AsyncMock(return_value=settings_doc)), \
             patch("app.services.auto_leadfinder_service.get_target_user", AsyncMock(return_value={"_id": "uid-1", "email": "test@example.com", "auto_leadfinder_access": True, "role": "USER"})):
            res = await _run_single_user_pipeline_locked("test@example.com", "SCHEDULED", mock_db)

        assert res["status"] == "target_already_met"
        assert res["remaining_leads"] == 0

    asyncio.run(_run())


def test_selective_delete_and_stop_running_schedule():
    async def _run():
        from bson import ObjectId

        run_oid = ObjectId()
        runs = {
            run_oid: {
                "_id": run_oid,
                "user_email": "test@example.com",
                "status": "RUNNING",
                "active_job_id": "job-running-1",
            }
        }
        settings_doc = {
            "_id": "set-1",
            "user_email": "test@example.com",
            "active_run_id": str(run_oid),
            "is_running": True,
            "skipped_schedule_dates": [],
        }

        class MockColl:
            def __init__(self, name):
                self.name = name

            async def find_one(self, *args, **kwargs):
                if self.name == "users":
                    return {"_id": "uid-1", "email": "test@example.com"}
                if self.name == "auto_leadfinder_settings":
                    return settings_doc
                return None

            def find(self, query=None):
                class Cursor:
                    async def to_list(self_c, length=10):
                        return [r for r in runs.values() if r.get("status") == "RUNNING"]
                return Cursor()

            async def update_one(self, flt, upd, *args, **kwargs):
                if self.name == "auto_leadfinder_runs" and flt.get("_id") in runs:
                    runs[flt["_id"]].update(upd.get("$set", {}))
                if self.name == "auto_leadfinder_settings":
                    if "$set" in upd:
                        settings_doc.update(upd["$set"])
                    if "$addToSet" in upd:
                        for d in upd["$addToSet"]["skipped_schedule_dates"]["$each"]:
                            if d not in settings_doc["skipped_schedule_dates"]:
                                settings_doc["skipped_schedule_dates"].append(d)
                return MagicMock(modified_count=1)

            async def delete_many(self, flt):
                ids = flt.get("_id", {}).get("$in", [])
                count = 0
                for oid in ids:
                    if oid in runs:
                        del runs[oid]
                        count += 1
                return MagicMock(deleted_count=count)

        colls = {
            "auto_leadfinder_runs": MockColl("auto_leadfinder_runs"),
            "auto_leadfinder_settings": MockColl("auto_leadfinder_settings"),
            "users": MockColl("users"),
        }

        class MockDB:
            def __getitem__(self, k):
                return colls.get(k) or MockColl(k)

        mock_db = MockDB()

        # 1. Stop running schedule
        stop_res = await stop_running_schedule("test@example.com", run_id=str(run_oid), db=mock_db)
        assert stop_res["stopped_count"] == 1
        assert runs[run_oid]["status"] == "CANCELLED"
        assert settings_doc["is_running"] is False

        # 2. Selective delete of a run + an upcoming date
        del_res = await delete_selected_schedules(
            "test@example.com",
            schedule_ids=[str(run_oid), "upcoming_2026-12-05"],
            db=mock_db,
        )
        assert del_res["deleted_runs"] == 1
        assert del_res["skipped_dates"] == ["2026-12-05"]
        assert "2026-12-05" in settings_doc["skipped_schedule_dates"]

    asyncio.run(_run())


def test_delete_all_user_schedules_is_user_scoped_and_clears_live_tasks():
    async def _run():
        from app.services.auto_leadfinder_service import delete_user_schedules, restore_user_schedules, TARGET_USER_EMAIL
        from app.services.scheduled_tasks_service import get_live_scheduled_tasks

        kutch_email = TARGET_USER_EMAIL.lower()
        other_email = "other@example.com"

        runs = [
            {"_id": "run-kutch-1", "user_email": kutch_email, "status": "COMPLETED", "total_collected": 10},
            {"_id": "run-other-1", "user_email": other_email, "status": "COMPLETED", "total_collected": 25},
        ]
        settings_by_email = {
            kutch_email: {
                "_id": "set-kutch",
                "user_email": kutch_email,
                "is_configured": True,
                "is_active": True,
                "city": "Kutch district",
                "keyword": "Travel Agency",
                "daily_limit": 500,
                "skipped_schedule_dates": [],
                "completed_areas": [],
            },
            other_email: {
                "_id": "set-other",
                "user_email": other_email,
                "is_configured": True,
                "is_active": True,
                "city": "Surat",
                "keyword": "Hotel",
                "daily_limit": 100,
                "discovered_areas": [{"name": "Adajan", "city": "Surat"}],
                "skipped_schedule_dates": [],
                "completed_areas": [],
            },
        }

        def _extract_email(flt):
            pat = flt.get("user_email")
            if isinstance(pat, dict) and "$regex" in pat:
                return pat["$regex"].lstrip("^").rstrip("$").replace("\\.", ".").replace("\\", "").lower()
            if isinstance(pat, str):
                return pat.lower()
            return None

        class MockColl:
            def __init__(self, name):
                self.name = name

            async def find_one(self, flt, *args, **kwargs):
                if self.name == "users":
                    em = (flt.get("email") or "").lower() if isinstance(flt.get("email"), str) else _extract_email({"user_email": flt.get("email")})
                    return {"_id": f"uid-{em}", "email": em or kutch_email, "role": "USER", "auto_leadfinder_access": True}
                if self.name == "auto_leadfinder_settings":
                    em = _extract_email(flt)
                    return settings_by_email.get(em)
                return None

            def find(self, flt=None, *args, **kwargs):
                if self.name != "auto_leadfinder_runs":
                    matched = []
                else:
                    em = _extract_email(flt or {})
                    status_flt = (flt or {}).get("status")
                    matched = [
                        r for r in runs
                        if (em is None or r.get("user_email", "").lower() == em)
                        and (status_flt is None or r.get("status") == status_flt)
                    ]
                    if not matched and flt and "$or" in flt:
                        or_emails = {_extract_email(x) for x in flt["$or"] if _extract_email(x)}
                        matched = [
                            r for r in runs
                            if r.get("user_email", "").lower() in or_emails
                            and (status_flt is None or r.get("status") == status_flt)
                        ]

                class Cursor:
                    def sort(self_c, *a, **kw):
                        return self_c
                    def limit(self_c, *a, **kw):
                        return self_c
                    async def to_list(self_c, length=50):
                        return list(matched)
                    def __aiter__(self_c):
                        self_c._iter = iter(matched)
                        return self_c
                    async def __anext__(self_c):
                        try:
                            return next(self_c._iter)
                        except StopIteration:
                            raise StopAsyncIteration

                return Cursor()

            async def count_documents(self, flt):
                return 0

            async def update_one(self, flt, upd, *args, **kwargs):
                if self.name == "auto_leadfinder_settings":
                    em = _extract_email(flt)
                    if em in settings_by_email and "$set" in upd:
                        settings_by_email[em].update(upd["$set"])
                return MagicMock(modified_count=1)

            async def delete_one(self, flt):
                return MagicMock(deleted_count=0)

            async def delete_many(self, flt):
                nonlocal runs
                or_emails = {_extract_email(x) for x in flt.get("$or", []) if _extract_email(x)}
                before = len(runs)
                runs = [r for r in runs if r.get("user_email", "").lower() not in or_emails]
                return MagicMock(deleted_count=before - len(runs))

        colls = {
            "auto_leadfinder_runs": MockColl("auto_leadfinder_runs"),
            "auto_leadfinder_settings": MockColl("auto_leadfinder_settings"),
            "users": MockColl("users"),
            "leads": MockColl("leads"),
            "eas_schedules": MockColl("eas_schedules"),
            "scheduled_task_runs": MockColl("scheduled_task_runs"),
        }

        class MockDB:
            def __getitem__(self, k):
                return colls.get(k) or MockColl(k)

        mock_db = MockDB()

        # Delete all schedules ONLY for kutchtourguide@gmail.com
        res = await delete_user_schedules(kutch_email, db=mock_db)
        assert res["deleted_count"] == 1
        assert settings_by_email[kutch_email]["is_active"] is False
        assert settings_by_email[kutch_email]["schedules_cleared"] is True

        # Other user's run & active schedules MUST remain untouched
        assert len(runs) == 1 and runs[0]["user_email"] == other_email
        assert settings_by_email[other_email]["is_active"] is True

        # Kutch user's live scheduled tasks must be completely empty (0 scheduled, 0 completed)
        with patch("app.services.auto_leadfinder_service.get_or_create_settings", AsyncMock(return_value=settings_by_email[kutch_email])), \
             patch("app.services.auto_leadfinder_service.get_target_user", AsyncMock(return_value={"_id": "uid-kutch", "email": kutch_email, "role": "USER", "auto_leadfinder_access": True})):
            live_kutch = await get_live_scheduled_tasks(user_email=kutch_email, db=mock_db)
        assert live_kutch["lead_schedules"] == []
        assert live_kutch["summary"]["scheduled"] == 0
        assert live_kutch["summary"]["completed_runs"] == 0

        # Other user still sees their scheduled tasks
        with patch("app.services.auto_leadfinder_service.get_or_create_settings", AsyncMock(return_value=settings_by_email[other_email])), \
             patch("app.services.auto_leadfinder_service.get_target_user", AsyncMock(return_value={"_id": "uid-other", "email": other_email, "role": "USER", "auto_leadfinder_access": True})):
            live_other = await get_live_scheduled_tasks(user_email=other_email, db=mock_db)
        assert live_other["summary"]["scheduled"] == 1

        # Restoring schedules re-enables them for Kutch user
        await restore_user_schedules(kutch_email, db=mock_db)
        assert settings_by_email[kutch_email]["schedules_cleared"] is False
        assert settings_by_email[kutch_email]["is_active"] is True

    asyncio.run(_run())


def test_bidirectional_stop_from_search_job_halts_auto_leadfinder_pipeline():
    async def _run():
        from app.api.routes.search import stop_search_job

        # 1. Verify stopping a search job also stops the parent Auto LeadFinder run
        parent_run = {
            "_id": "507f1f77bcf86cd799439011",
            "user_email": "test@example.com",
            "active_job_id": "job-123",
            "status": "RUNNING",
        }
        mock_search_jobs_coll = MagicMock()
        mock_search_jobs_coll.find_one = AsyncMock(return_value={"_id": "job-123", "user_id": "uid-1"})
        mock_runs_coll = MagicMock()
        mock_runs_coll.find_one = AsyncMock(return_value=parent_run)

        class MockRawDB:
            def __getitem__(self, name):
                return mock_search_jobs_coll if name == "search_jobs" else mock_runs_coll

        mock_raw_db = MockRawDB()

        with patch("app.api.routes.search.search_api") as mock_search_api, \
             patch("app.db.database.get_db", return_value=mock_raw_db), \
             patch("app.services.auto_leadfinder_service.stop_running_schedule", AsyncMock(return_value={"stopped_count": 1})) as mock_stop_sched:
            mock_search_api.stop_job = AsyncMock(return_value={"status": "STOPPED"})

            fake_user = MagicMock(id="uid-1", role="USER", email="test@example.com")
            res = await stop_search_job("job-123", current_user=fake_user)

        assert res["status"] == "STOPPED"
        mock_stop_sched.assert_awaited_once_with(
            user_email="test@example.com",
            run_id="507f1f77bcf86cd799439011",
            db=mock_raw_db,
        )

        # 2. Verify _run_single_user_pipeline_locked stops immediately when job status becomes STOPPED
        settings_doc = {
            "user_email": "test@example.com",
            "is_configured": True,
            "is_active": True,
            "daily_limit": 200,
            "city": "Bhuj",
            "keyword": "Travel Agency",
            "discovered_areas": [
                {"name": "Bhuj", "city": "Bhuj"},
                {"name": "New Bhuj", "city": "Bhuj"},
            ],
            "completed_areas": [],
        }
        mock_db, job_to_area, _ = _make_mock_db(settings_doc, already_today=0, yields_by_area={"Bhuj": 0, "New Bhuj": 50})
        executed_areas = []

        async def fake_create_job(**kwargs):
            jid = f"job-{kwargs['area']}"
            job_to_area[jid] = kwargs["area"]
            return jid

        async def fake_execute_job(**kwargs):
            executed_areas.append(kwargs["area"])

        with patch("app.services.auto_leadfinder_service.get_or_create_settings", AsyncMock(return_value=settings_doc)), \
             patch("app.services.auto_leadfinder_service.get_target_user", AsyncMock(return_value={"_id": "uid-1", "email": "test@example.com", "auto_leadfinder_access": True, "role": "USER"})), \
             patch("app.services.auto_leadfinder_service.Progress") as MockProgress, \
             patch("app.services.auto_leadfinder_service._execute_job_with_heartbeat", side_effect=fake_execute_job):
            MockProgress.return_value.create_job = AsyncMock(side_effect=fake_create_job)
            MockProgress.return_value.get_job = AsyncMock(return_value={"status": "STOPPED", "duplicates": 0})

            pipe_res = await _run_single_user_pipeline_locked("test@example.com", "MANUAL", mock_db)

        assert executed_areas == ["Bhuj"]
        assert pipe_res["status"] == "cancelled"
        assert settings_doc["completed_areas"] == []

    asyncio.run(_run())


def test_area_timeout_marks_partial_and_continues_to_next_area():
    """When an area exceeds the timeout without finishing, it is marked PARTIAL and the next area runs."""
    async def _run():
        areas = [
            {"name": "Slow Area", "city": "Bhuj"},
            {"name": "Fast Area", "city": "Bhuj"},
        ]
        settings_doc = {
            "user_email": "test@example.com",
            "is_configured": True,
            "is_active": True,
            "daily_limit": 100,
            "city": "Bhuj",
            "state": "Gujarat",
            "country": "India",
            "keyword": "Travel Agency",
            "industry_keywords": ["Travel Agency"],
            "discovered_areas": areas,
            "current_area_index": 0,
            "area_batch_limit": 100,
            "area_retry_attempts": 1,
            "area_retry_delay_seconds": 0,
            "area_timeout_minutes": 1,
        }
        yields = {"Slow Area": 0, "Fast Area": 100}
        mock_db, job_to_area, _ = _make_mock_db(settings_doc, already_today=0, yields_by_area=yields)

        executed_areas = []

        async def fake_create_job(**kwargs):
            jid = f"job-{kwargs['area']}-{len(job_to_area)}"
            job_to_area[jid] = kwargs["area"]
            return jid

        async def fake_execute_job(**kwargs):
            executed_areas.append(kwargs["area"])
            if kwargs["area"] == "Slow Area":
                raise asyncio.TimeoutError()

        with patch("app.services.auto_leadfinder_service.get_or_create_settings", AsyncMock(return_value=settings_doc)), \
             patch("app.services.auto_leadfinder_service.get_target_user", AsyncMock(return_value={"_id": "uid-1", "email": "test@example.com", "auto_leadfinder_access": True, "role": "USER"})), \
             patch("app.services.credit_pricing_service.validate_credits_for_feature", AsyncMock(return_value=None)), \
             patch("app.services.credit_pricing_service.consume_credits_for_feature", AsyncMock(return_value=None)), \
             patch("app.services.auto_leadfinder_service.Progress") as MockProgress, \
             patch("app.services.auto_leadfinder_service._execute_job_with_heartbeat", side_effect=fake_execute_job):
            MockProgress.return_value.create_job = AsyncMock(side_effect=fake_create_job)
            MockProgress.return_value.get_job = AsyncMock(return_value={"duplicates": 0})

            res = await _run_single_user_pipeline_locked("test@example.com", "SCHEDULED", mock_db)

        assert executed_areas == ["Slow Area", "Fast Area"]
        assert res["status"] == "success"
        assert res["total_collected"] == 100
        assert res["localities_processed"][0]["status"] == "PARTIAL"
        assert "timeout" in (res["localities_processed"][0]["failure_reason"] or "").lower()
        assert res["localities_processed"][1]["status"] == "COMPLETED"

    asyncio.run(_run())


def test_cooldown_rotation_continues_to_reach_500_leads():
    """If primary areas finish before 500 leads, pipeline rotates into cooldown areas not searched today."""
    async def _run():
        areas = [
            {"name": "Primary Area", "city": "Bhuj"},
            {"name": "Cooldown Area", "city": "Bhuj"},
        ]
        settings_doc = {
            "user_email": "test@example.com",
            "is_configured": True,
            "is_active": True,
            "daily_limit": 500,
            "city": "Bhuj",
            "state": "Gujarat",
            "country": "India",
            "keyword": "Travel Agency",
            "industry_keywords": ["Travel Agency"],
            "discovered_areas": areas,
            "completed_areas": [
                {"name": "Cooldown Area", "city": "Bhuj", "completed_at": (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()}
            ],
            "current_area_index": 0,
            "area_batch_limit": 300,
            "area_retry_attempts": 0,
            "area_retry_delay_seconds": 0,
            "area_cooldown_days": 7,
        }
        yields = {"Primary Area": 250, "Cooldown Area": 250}
        mock_db, job_to_area, _ = _make_mock_db(settings_doc, already_today=0, yields_by_area=yields)

        executed_areas = []

        async def fake_create_job(**kwargs):
            jid = f"job-{kwargs['area']}-{len(job_to_area)}"
            job_to_area[jid] = kwargs["area"]
            return jid

        async def fake_execute_job(**kwargs):
            executed_areas.append(kwargs["area"])

        with patch("app.services.auto_leadfinder_service.get_or_create_settings", AsyncMock(return_value=settings_doc)), \
             patch("app.services.auto_leadfinder_service.get_target_user", AsyncMock(return_value={"_id": "uid-1", "email": "test@example.com", "auto_leadfinder_access": True, "role": "USER"})), \
             patch("app.services.credit_pricing_service.validate_credits_for_feature", AsyncMock(return_value=None)), \
             patch("app.services.credit_pricing_service.consume_credits_for_feature", AsyncMock(return_value=None)), \
             patch("app.services.auto_leadfinder_service.Progress") as MockProgress, \
             patch("app.services.auto_leadfinder_service._execute_job_with_heartbeat", side_effect=fake_execute_job):
            MockProgress.return_value.create_job = AsyncMock(side_effect=fake_create_job)
            MockProgress.return_value.get_job = AsyncMock(return_value={"duplicates": 0})

            res = await _run_single_user_pipeline_locked("test@example.com", "SCHEDULED", mock_db)

        assert "Primary Area" in executed_areas
        assert "Cooldown Area" in executed_areas
        assert res["status"] == "success"
        assert res["total_collected"] == 500
        assert res["remaining_leads"] == 0

    asyncio.run(_run())
