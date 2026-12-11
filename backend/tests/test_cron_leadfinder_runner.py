import asyncio

from datetime import datetime, timezone

from app.services.cron_leadfinder_runner import (
    AREA_MAX_DURATION_SECONDS,
    _build_ordered_areas,
    _finalize_running_area_results,
    compute_area_quota,
    normalize_keywords,
    parse_iana_timezone,
    parse_schedule_to_24h,
)


def test_compute_area_quota_dynamic_distribution():
    assert AREA_MAX_DURATION_SECONDS == 900
    assert compute_area_quota(0, 10) == 0
    assert compute_area_quota(500, 100) == 500
    assert compute_area_quota(300, 10) == 300
    assert compute_area_quota(100, 5) == 100


def test_normalize_keywords_dedup_and_split():
    assert normalize_keywords("IT Company, Digital Marketing, it company") == [
        "IT Company",
        "Digital Marketing",
    ]
    assert normalize_keywords(None, ["Plumber", "Electrician, Plumber"]) == [
        "Plumber",
        "Electrician",
    ]


def test_schedule_parsing():
    assert parse_schedule_to_24h("12", "05", "AM") == (0, 5)
    assert parse_schedule_to_24h("12", "30", "PM") == (12, 30)
    assert parse_schedule_to_24h("09", "15", "PM") == (21, 15)
    assert parse_iana_timezone("Asia/Kolkata (IST)") == "Asia/Kolkata"
    assert parse_iana_timezone("Invalid/Zone") == "UTC"


def test_build_ordered_areas_selection_and_rotation():
    stored = {"areas": ["Area A", "Area B", "Area C", "Area D"]}
    cfg = {"selected_areas": ["Area B", "Area C", "Area D"], "area_cursor_index": 1, "exhausted_areas": ["Area C"]}
    ordered = asyncio.run(_build_ordered_areas(cfg, stored))
    assert ordered == ["Area D", "Area B", "Area C"]


def test_finalize_running_area_results_marks_running_as_terminal():
    ended = datetime(2026, 12, 10, 13, 30, 0, tzinfo=timezone.utc)
    areas = [
        {"area": "Pankore Naka", "status": "COMPLETED", "completed_at": "2026-12-10T13:10:00+00:00"},
        {"area": "Teen Darwaja", "status": "RUNNING", "started_at": "2026-12-10T13:20:00+00:00", "completed_at": None, "duration_seconds": 0},
        {"area": "Manek Chowk", "status": "PENDING", "completed_at": None},
    ]
    result = _finalize_running_area_results(areas, "STOPPED", ended)
    assert result[0]["status"] == "COMPLETED"
    assert result[1]["status"] == "STOPPED"
    assert result[1]["completed_at"] == ended.isoformat()
    assert result[1]["duration_seconds"] == 600
    assert result[2]["status"] == "PENDING"
