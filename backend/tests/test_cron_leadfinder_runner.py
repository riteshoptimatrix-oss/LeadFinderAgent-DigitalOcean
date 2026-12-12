import asyncio

from datetime import datetime, timezone

from app.services.cron_leadfinder_runner import (
    AREA_MAX_DURATION_SECONDS,
    _build_ordered_areas,
    _finalize_running_area_results,
    _map_legacy_auto_run_to_cron_record,
    _map_legacy_search_job_to_cron_record,
    build_city_progression_summary,
    compute_area_quota,
    compute_next_area_cursor,
    find_next_actionable_city,
    find_next_pending_city,
    init_city_progress,
    normalize_city_queue,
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


def test_compute_next_area_cursor_handles_stop_and_rotation():
    all_raw = ["Abhilasha Township", "Adhewada", "Ajabpura", "Aksharwadi"]
    # Completed Adhewada -> advances to Ajabpura (index 2), even if ordered_areas was rotated (fallback_idx=0)
    assert compute_next_area_cursor(all_raw, "Adhewada", "COMPLETED", fallback_idx=0) == 2
    # Stopped mid-way on Adhewada -> stays on Adhewada (index 1) so Resume retries it
    assert compute_next_area_cursor(all_raw, "Adhewada", "STOPPED", fallback_idx=0) == 1
    # Completed last area -> wraps around to 0
    assert compute_next_area_cursor(all_raw, "Aksharwadi", "COMPLETED", fallback_idx=3) == 0


def test_legacy_auto_run_and_job_mapping():
    legacy_run = {
        "_id": "6b18f631df82f89ae595d406",
        "trigger_type": "MANUAL",
        "status": "CANCELLED",
        "target_city": "Mahesana",
        "areas_scheduled": 400,
        "daily_limit_target": 500,
        "total_collected": 2,
        "started_at": datetime(2026, 12, 9, 6, 33, 21, tzinfo=timezone.utc),
        "completed_at": datetime(2026, 12, 9, 6, 43, 16, tzinfo=timezone.utc),
        "localities_processed": [
            {
                "area": "Aalampur",
                "status": "ZERO_LEADS",
                "leads_collected": 0,
                "actual_started_at": "2026-12-09T06:33:21+00:00",
                "completed_at": "2026-12-09T06:34:38+00:00",
            },
            {
                "area": "Aanandpura (Nandasan)",
                "status": "PARTIAL",
                "leads_collected": 2,
                "actual_started_at": "2026-12-09T06:34:38+00:00",
                "completed_at": "2026-12-09T06:39:33+00:00",
            },
        ],
    }
    mapped_run = _map_legacy_auto_run_to_cron_record(legacy_run, default_keywords=["Travel Agency"])
    assert mapped_run["is_legacy"] is True
    assert mapped_run["city"] == "Mahesana"
    assert mapped_run["leads_collected"] == 2
    assert mapped_run["total_areas"] == 400
    assert mapped_run["completed_areas"] == 2
    assert mapped_run["area_results"][0]["status"] == "EXHAUSTED"
    assert mapped_run["area_results"][1]["status"] == "COMPLETED"
    assert mapped_run["area_results"][1]["leads_saved"] == 2

    legacy_job = {
        "_id": "6b18f0000000000000000001",
        "city": "Mahesana",
        "area": "Adesar",
        "keyword": "Travel Agency",
        "status": "COMPLETED",
        "completed_leads": 15,
        "limit": 500,
        "created_at": datetime(2026, 12, 9, 5, 0, 0, tzinfo=timezone.utc),
    }
    mapped_job = _map_legacy_search_job_to_cron_record(legacy_job)
    assert mapped_job["is_legacy"] is True
    assert mapped_job["leads_collected"] == 15
    assert mapped_job["area_results"][0]["job_id"] == "6b18f0000000000000000001"


def test_city_queue_and_progression_helpers():
    queue = normalize_city_queue(["Pune", "Mumbai", "Nashik", "Nagpur", "mumbai"], initial_city="Mumbai")
    assert queue == ["Mumbai", "Nashik", "Nagpur", "Pune"]

    progress = init_city_progress(queue)
    assert progress["mumbai"]["status"] == "Pending"
    assert progress["pune"]["order"] == 4

    progress["mumbai"]["status"] = "Completed"
    progress["mumbai"]["total_areas"] = 2
    progress["mumbai"]["completed_areas_list"] = ["Andheri", "Bandra"]

    progress["nashik"]["status"] = "In Progress"
    progress["nashik"]["total_areas"] = 3
    progress["nashik"]["completed_areas_list"] = ["Panchavati"]

    assert find_next_pending_city(queue, progress, after_city="Nashik") == "Nagpur"
    assert find_next_actionable_city(queue, progress, preferred_city="Mumbai") == "Nashik"

    summary = build_city_progression_summary(
        config={
            "country": "India",
            "state": "Maharashtra",
            "city": "Nashik",
            "city_queue": queue,
            "city_progress": progress,
        },
        stored_areas={"city": "Nashik", "areas": ["Panchavati", "Cidco", "Satpur"]},
        active_run=None,
    )
    assert summary["current_city"] == "Nashik"
    assert summary["current_status"] == "In Progress"
    assert summary["next_city"] == "Nagpur"
    assert summary["completed_cities"] == ["Mumbai"]
    assert summary["workflow_completed"] is False

    # Mark remaining cities Completed
    for k, areas in [("nashik", ["Panchavati", "Cidco", "Satpur"]), ("nagpur", ["Dharampeth"]), ("pune", ["Kothrud"])]:
        progress[k]["status"] = "Completed"
        progress[k]["total_areas"] = len(areas)
        progress[k]["completed_areas_list"] = areas

    done_summary = build_city_progression_summary(
        config={
            "country": "India",
            "state": "Maharashtra",
            "city": "Pune",
            "city_queue": queue,
            "city_progress": progress,
        },
        stored_areas={"city": "Pune", "areas": ["Kothrud"]},
        active_run=None,
    )
    assert done_summary["workflow_completed"] is True
    assert done_summary["next_city"] is None
    assert done_summary["completed_cities_count"] == 4
