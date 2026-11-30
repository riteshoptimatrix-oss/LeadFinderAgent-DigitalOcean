import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.services.search_engine.storage import (
    Storage,
    find_toll_free_number,
    is_toll_free_number,
)
from app.services.search_engine.validator import Validator


@pytest.mark.parametrize(
    "phone",
    [
        "+1-800-555-0199",
        "800-555-0199",
        "(888) 555-0199",
        "+1 877 555 0199",
        "1-833-555-0199",
        "001-844-555-0199",
        "855.555.0199",
        "8665550199",
        "+1 (888) 123-4567",
        "1800-123-456",
        "1800-103-1906",
    ],
)
def test_is_toll_free_number_detects_all_prefixes_and_formats(phone):
    assert is_toll_free_number(phone) is True


@pytest.mark.parametrize(
    "phone",
    [
        "+1-212-555-0199",
        "(415) 555-0188",
        "+91 98250 80012",
        "+91 80001 23456",
        "095582 25511",
        "212-800-1234",
        "",
        None,
        "N/A",
    ],
)
def test_is_toll_free_number_allows_valid_non_toll_free(phone):
    assert is_toll_free_number(phone) is False


def test_find_toll_free_number_across_phone_fields():
    assert find_toll_free_number({"name": "Acme", "phone": "+1-800-555-0100"}) == "+1-800-555-0100"
    assert find_toll_free_number({"name": "Acme", "phones": ["+1-212-555-0100", "(888) 555-0101"]}) == "(888) 555-0101"
    assert find_toll_free_number({"name": "Acme", "phone": "+1-212-555-0100"}) is None
    assert find_toll_free_number({"name": "Acme", "phone": None}) is None


def test_validator_rejects_toll_free_lead():
    validator = Validator()
    is_valid, reason = validator.validate(
        "plumber",
        {
            "name": "National Plumbing Co",
            "category": "Plumber",
            "phone": "+1-800-555-0199",
        },
    )
    assert is_valid is False
    assert "Toll-free" in reason


def test_validator_accepts_non_toll_free_lead():
    validator = Validator()
    is_valid, reason = validator.validate(
        "plumber",
        {
            "name": "Local Plumbing Co",
            "category": "Plumber",
            "phone": "+1-212-555-0199",
        },
    )
    assert is_valid is True
    assert reason == ""


def test_storage_save_lead_rejects_toll_free_without_db_insert():
    storage = Storage()
    mock_leads = MagicMock()
    mock_leads.find_one = AsyncMock(return_value=None)
    mock_leads.insert_one = AsyncMock()
    mock_db = {"leads": mock_leads}

    raw_data = {
        "name": "Toll Free Corp",
        "phone": "(877) 555-0144",
        "address": "123 Main St",
        "url": "https://maps.google.com/?cid=999",
    }

    with patch("app.services.search_engine.storage.get_db", return_value=mock_db):
        res = asyncio.run(
            storage.save_lead(
                "job1",
                raw_data,
                city="New York",
                state="NY",
                country="USA",
            )
        )

    assert res == "REJECTED_TOLL_FREE"
    mock_leads.insert_one.assert_not_called()
