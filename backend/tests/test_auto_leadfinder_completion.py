from app.services.auto_leadfinder_service import (
    _dedupe_area_candidates,
    _get_run_completion_state,
)


def test_run_is_completed_only_after_reaching_target():
    assert _get_run_completion_state(500, 500) == {
        "status": "COMPLETED",
        "remaining_leads": 0,
        "error_message": None,
    }


def test_exhausted_run_reports_remaining_leads_as_failed():
    assert _get_run_completion_state(155, 500) == {
        "status": "FAILED",
        "remaining_leads": 345,
        "error_message": (
            "Target not met: collected 155 of 500 valid unique leads; "
            "345 remaining."
        ),
    }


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
