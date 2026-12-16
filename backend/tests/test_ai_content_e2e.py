"""
End-to-end verification script for AI Content Generator API and Gemini Playwright service.
"""

import sys
import os
import asyncio
import pytest
from fastapi.testclient import TestClient

# Ensure backend root is in sys.path
backend_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_root not in sys.path:
    sys.path.insert(0, backend_root)

from app.main import app
from app.api.dependencies import get_current_user
from app.models.user import UserInDB, UserRole


def test_ai_content_routes_exist():
    app.dependency_overrides[get_current_user] = lambda: UserInDB(
        _id="000000000000000000000001",
        email="test@example.com",
        full_name="Test User",
        role=UserRole.USER,
        hashed_password="x",
    )
    try:
        client = TestClient(app)

        # 1. Test Session Status
        res_status = client.get("/api/ai-content/session/status")
        print(f"GET /api/ai-content/session/status: {res_status.status_code}")
        print(res_status.json())
        assert res_status.status_code == 200
        assert res_status.json()["success"] is True

        # Also test /api/v1/ai-content/session/status
        res_status_v1 = client.get("/api/v1/ai-content/session/status")
        assert res_status_v1.status_code == 200
        assert res_status_v1.json()["success"] is True
        print("Session status endpoint verified successfully!")

        # 2. Test Empty Query Validation on Generate
        res_empty = client.post("/api/ai-content/generate", json={"user_query": ""})
        print(f"POST /api/ai-content/generate (empty): {res_empty.status_code}")
        assert res_empty.status_code in [400, 422]
        print("Empty validation verified!")

        # 3. Test Empty Query Validation on Modify
        res_empty_mod = client.post("/api/ai-content/modify", json={"response": "", "user_query": ""})
        print(f"POST /api/ai-content/modify (empty): {res_empty_mod.status_code}")
        assert res_empty_mod.status_code in [400, 422]
        print("Empty modify validation verified!")
    finally:
        app.dependency_overrides.clear()


def test_ai_content_async_jobs_flow(monkeypatch):
    import time
    from app.services.ai_content import gemini_service as gs_module

    async def fake_generate(query: str) -> str:
        return f"Generated: {query}"

    async def fake_modify(existing: str, query: str) -> str:
        return f"Modified({query}): {existing}"

    monkeypatch.setattr(gs_module.gemini_service, "generate_content", fake_generate)
    monkeypatch.setattr(gs_module.gemini_service, "modify_content", fake_modify)

    client = TestClient(app)

    # 1. Start async generate job
    res = client.post("/api/v1/ai-content/generate-async", json={"user_query": "Launch post"})
    assert res.status_code == 200
    job_id = res.json()["job_id"]
    assert job_id

    # 2. Poll until completed
    final_data = None
    for _ in range(20):
        poll = client.get(f"/api/v1/ai-content/jobs/{job_id}")
        assert poll.status_code == 200
        data = poll.json()
        if data["status"] in ("completed", "failed"):
            final_data = data
            break
        time.sleep(0.05)

    assert final_data is not None
    assert final_data["status"] == "completed"
    assert final_data["success"] is True
    assert final_data["response"] == "Generated: Launch post"

    # 3. Start async modify job
    mod_res = client.post(
        "/api/v1/ai-content/modify-async",
        json={"response": "Old text", "user_query": "Make shorter"},
    )
    assert mod_res.status_code == 200
    mod_job_id = mod_res.json()["job_id"]

    mod_final = None
    for _ in range(20):
        poll = client.get(f"/api/v1/ai-content/jobs/{mod_job_id}")
        assert poll.status_code == 200
        data = poll.json()
        if data["status"] in ("completed", "failed"):
            mod_final = data
            break
        time.sleep(0.05)

    assert mod_final is not None
    assert mod_final["status"] == "completed"
    assert mod_final["response"] == "Modified(Make shorter): Old text"

    # 4. Non-existent job returns 404
    missing = client.get("/api/v1/ai-content/jobs/does_not_exist")
    assert missing.status_code == 404


@pytest.mark.anyio
async def test_hidden_stop_button_does_not_hang():
    from app.services.ai_content.gemini_service import GeminiBrowserService

    class FakeBtn:
        def __init__(self, visible: bool):
            self._visible = visible
        async def is_visible(self):
            return self._visible

    class FakePage:
        async def query_selector_all(self, selector: str):
            return [FakeBtn(False)]

    svc = GeminiBrowserService()
    assert await svc._is_stop_button_visible(FakePage()) is False


@pytest.mark.anyio
async def test_full_playwright_e2e():
    from app.services.ai_content.gemini_service import gemini_service

    status = await gemini_service.get_status()
    if not status.get("is_logged_in"):
        pytest.skip("Gemini Web session requires active Google account login. Skipping live browser E2E in non-interactive test.")

    print("\n--- Testing Gemini Playwright Content Generation ---")
    query = "Autonomous AI agents revolutionizing B2B sales lead generation"
    result = await gemini_service.generate_social_media_post(query)
    print("\nGenerated Post:")
    print("="*60)
    print(result)
    print("="*60)
    assert result and len(result) > 50
    assert "#" in result, "Generated post should contain hashtags"

    print("\n--- Testing Gemini Playwright Content Modification ---")
    mod_query = "Emphasize 24/7 automated qualification and add a strong call-to-action to book a live demo"
    modified = await gemini_service.modify_content(result, mod_query)
    print("\nModified Post:")
    print("="*60)
    print(modified)
    print("="*60)
    assert modified and len(modified) > 50

    print("\n--- Testing Consecutive Modification ---")
    mod_query_2 = "Add 2 more hashtags for #SalesAutomation and #B2BGrowth"
    consecutive_modified = await gemini_service.modify_content(modified, mod_query_2)
    print("\nConsecutive Modified Post:")
    print("="*60)
    print(consecutive_modified)
    print("="*60)
    assert consecutive_modified and len(consecutive_modified) > 50
    assert "#" in consecutive_modified

    print("\nALL PLAYWRIGHT TESTS PASSED SUCCESSFULLY!")
    await gemini_service.close()


if __name__ == "__main__":
    print("Running Route Verification...")
    test_ai_content_routes_exist()

    print("\nRunning End-to-End Gemini Playwright Verification...")
    asyncio.run(test_full_playwright_e2e())
