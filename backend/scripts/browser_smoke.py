"""
Smoke test for the shared Playwright browser lifecycle.

Runs 20 sequential scrape calls and 10 concurrent scrape calls using
`new_browser_context`, then shuts down the shared browser and asserts
that zero orphan Chromium child processes remain.
"""

from __future__ import annotations

import asyncio
import os
import sys

# Ensure `backend/` is on sys.path
BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.core.browser import (
    close_browser,
    new_browser_context,
    shared_browser_manager,
    start_browser,
)


async def _scrape_one(idx: int) -> str:
    async with new_browser_context(viewport={"width": 1280, "height": 720}) as context:
        page = None
        try:
            page = await context.new_page()
            await page.set_content(f"<html><body><h1>Smoke #{idx}</h1></body></html>", timeout=10000)
            return await page.locator("h1").inner_text(timeout=5000)
        finally:
            if page is not None:
                try:
                    await page.close()
                except Exception:
                    pass


async def main() -> None:
    await start_browser()
    try:
        # 1. 20 sequential calls
        for i in range(20):
            text = await _scrape_one(i)
            assert text == f"Smoke #{i}", f"Unexpected text: {text}"
        print("[OK] 20 sequential scrapes succeeded.")

        # 2. 10 concurrent calls (bounded by BROWSER_MAX_CONCURRENCY)
        results = await asyncio.gather(*[_scrape_one(100 + i) for i in range(10)])
        for i, text in enumerate(results):
            assert text == f"Smoke #{100 + i}", f"Unexpected concurrent text: {text}"
        print("[OK] 10 concurrent scrapes succeeded.")
    finally:
        await close_browser()

    # Give OS a brief moment to reap child processes
    await asyncio.sleep(0.5)
    remaining = shared_browser_manager.count_chromium_processes()
    print(f"[CHECK] Remaining child Chromium processes after shutdown: {remaining}")
    assert remaining == 0, f"Orphan Chromium processes leaked: {remaining}"
    print("[PASS] browser_smoke.py passed with 0 leaked Chromium processes.")


if __name__ == "__main__":
    asyncio.run(main())
