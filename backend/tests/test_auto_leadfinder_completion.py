from app.services.auto_leadfinder_service import _get_run_completion_state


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
