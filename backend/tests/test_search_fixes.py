import asyncio
import time
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from pymongo.errors import DuplicateKeyError

from app.services.search_engine.playwright_engine import PlaywrightEngine
from app.services.search_engine.query_expander import QueryExpander
from app.services.search_engine.storage import Storage
from app.services.search_engine.ws import ConnectionManager


def test_query_expander_focused_for_small_target():
    queries = QueryExpander.generate_query_plan(
        keyword="Gym",
        area="Hanspura",
        city="Ahmedabad",
        state="Gujarat",
        country="India",
        target_limit=20,
        exhaustive=False,
    )
    assert len(queries) >= 1
    assert len(queries) <= 12
    assert any("Hanspura" in q for q in queries)


def test_ws_broadcast_uses_epoch_timestamp():
    mgr = ConnectionManager()
    sent = []

    class DummyWS:
        async def send_text(self, text: str):
            sent.append(text)

    async def _run():
        mgr.active_connections["job1"] = [DummyWS()]
        await mgr.broadcast_event("job1", "business_discovered", {"business": {"name": "Test"}})

    asyncio.run(_run())
    assert len(sent) == 1
    import json
    payload = json.loads(sent[0])
    assert payload["timestamp"] > 1_700_000_000
    assert abs(payload["timestamp"] - time.time()) < 10


def test_storage_duplicate_key_error_returns_duplicate():
    storage = Storage()
    mock_leads = MagicMock()
    mock_leads.find_one = AsyncMock(return_value=None)
    mock_leads.insert_one = AsyncMock(side_effect=DuplicateKeyError("E11000 duplicate key"))
    mock_db = {"leads": mock_leads}

    raw_data = {
        "name": "Fitness Fuel",
        "phone": "095582 25511",
        "address": "Ahmedabad",
        "url": "https://maps.google.com/?cid=123",
    }

    with patch("app.services.search_engine.storage.get_db", return_value=mock_db):
        res = asyncio.run(storage.save_lead("job1", raw_data, city="Ahmedabad", state="Gujarat", country="India"))
    assert res == "DUPLICATE"


def test_storage_attaches_id_on_insert():
    storage = Storage()
    mock_leads = MagicMock()
    mock_leads.find_one = AsyncMock(return_value=None)
    insert_res = MagicMock()
    insert_res.acknowledged = True
    insert_res.inserted_id = "65f000000000000000000001"
    mock_leads.insert_one = AsyncMock(return_value=insert_res)
    mock_db = {"leads": mock_leads}

    raw_data = {
        "name": "Fitness Fuel",
        "phone": "095582 25511",
        "address": "Ahmedabad",
        "url": "https://maps.google.com/?cid=123",
    }

    with patch("app.services.search_engine.storage.get_db", return_value=mock_db):
        res = asyncio.run(storage.save_lead("job1", raw_data, city="Ahmedabad", state="Gujarat", country="India"))
    assert res == "INSERTED"
    assert raw_data["_id"] == "65f000000000000000000001"
    assert raw_data["google_maps_url"] == "https://maps.google.com/?cid=123"


def test_playwright_close_releases_semaphore_on_context_error():
    from app.core.browser import shared_browser_manager

    engine = PlaywrightEngine()
    engine._slot_acquired = True
    mock_page = MagicMock()
    mock_page.is_closed.return_value = False
    mock_page.close = AsyncMock(return_value=None)
    engine.page = mock_page

    mock_ctx = MagicMock()
    mock_ctx.close = AsyncMock(side_effect=RuntimeError("context hung"))
    engine.context = mock_ctx

    async def _run():
        await shared_browser_manager.semaphore.acquire()
        before = shared_browser_manager.semaphore._value
        await engine._close_internal()
        after = shared_browser_manager.semaphore._value
        assert after == before + 1
        assert engine._slot_acquired is False

    asyncio.run(_run())


def test_scroller_continues_past_seen_urls_to_extract_new_leads():
    engine = PlaywrightEngine()
    engine._needs_proactor = False

    seen_url_1 = "https://www.google.com/maps/place/Old+Biz+1"
    seen_url_2 = "https://www.google.com/maps/place/Old+Biz+2"
    new_url_1 = "https://www.google.com/maps/place/New+Biz+1"

    cycle_state = {"n": 0}

    async def fake_page_evaluate(script):
        if "You've reached the end" in script:
            return cycle_state["n"] >= 3
        cycle_state["n"] += 1
        if cycle_state["n"] == 1:
            return [{"href": seen_url_1, "name": "Old Biz 1", "phone": None, "website": None}]
        if cycle_state["n"] == 2:
            return [
                {"href": seen_url_1, "name": "Old Biz 1", "phone": None, "website": None},
                {"href": seen_url_2, "name": "Old Biz 2", "phone": None, "website": None},
            ]
        return [
            {"href": seen_url_1, "name": "Old Biz 1", "phone": None, "website": None},
            {"href": seen_url_2, "name": "Old Biz 2", "phone": None, "website": None},
            {
                "href": new_url_1,
                "name": "New Biz 1",
                "phone": "+91 9876543210",
                "website": "https://newbiz1.example.com",
            },
        ]

    mock_page = MagicMock()
    mock_page.url = "https://www.google.com/maps/search/travel+agency"
    mock_page.evaluate = AsyncMock(side_effect=fake_page_evaluate)
    mock_locator = MagicMock()
    mock_locator.count = AsyncMock(return_value=1)
    mock_page.locator.return_value = mock_locator
    engine.page = mock_page
    engine._scroll_feed = AsyncMock(return_value=True)

    mock_worker_page = MagicMock()
    mock_worker_page.is_closed.return_value = False
    mock_ctx = MagicMock()
    mock_ctx.new_page = AsyncMock(return_value=mock_worker_page)
    engine.context = mock_ctx

    async def _run():
        results = []
        async for item, url in engine.scroll_and_extract(
            limit=10,
            seen_urls={seen_url_1, seen_url_2},
        ):
            results.append((item, url))
        return results

    extracted = asyncio.run(_run())
    assert len(extracted) == 1
    assert extracted[0][1] == new_url_1
    assert extracted[0][0]["name"] == "New Biz 1"




def test_playwright_engine_init():
    eng = PlaywrightEngine()
    assert eng._popups_checked is False
