from datetime import datetime, timedelta, timezone

from app.services.auto_leadfinder_service import (
    _dedupe_area_candidates,
    _get_run_completion_state,
    is_run_stale,
)


def test_run_is_completed_after_reaching_target():
    assert _get_run_completion_state(500, 500) == {
        "status": "COMPLETED",
        "remaining_leads": 0,
        "error_message": None,
    }


def test_partial_or_exhausted_run_completes_without_failed_status():
    assert _get_run_completion_state(155, 500) == {
        "status": "COMPLETED",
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
