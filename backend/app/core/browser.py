"""
Shared Playwright Browser Lifecycle & Concurrency Manager
=========================================================
Owns a single Playwright instance and a single Chromium browser process for
the entire FastAPI application, preventing per-request browser leaks and OOM
crashes on memory-constrained servers.
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from typing import AsyncIterator, Optional

import psutil
from playwright.async_api import Browser, BrowserContext, Playwright, async_playwright

from app.core.config import settings
from app.core.logger import logger

_DEFAULT_LAUNCH_ARGS = [
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-gpu",
    "--disable-setuid-sandbox",
    "--disable-background-networking",
    "--disable-default-apps",
    "--disable-extensions",
    "--disable-sync",
    "--mute-audio",
    "--no-first-run",
    "--js-flags=--max-old-space-size=512",
]


class SharedBrowserManager:
    """Manages a single shared Chromium browser, concurrency semaphore, and watchdog."""

    def __init__(self) -> None:
        self._playwright: Optional[Playwright] = None
        self._browser: Optional[Browser] = None
        self._lock = asyncio.Lock()
        self._semaphore: Optional[asyncio.Semaphore] = None
        self._watchdog_task: Optional[asyncio.Task] = None
        self._watchdog_running = False

    @property
    def semaphore(self) -> asyncio.Semaphore:
        if self._semaphore is None:
            limit = max(1, int(settings.BROWSER_MAX_CONCURRENCY))
            self._semaphore = asyncio.Semaphore(limit)
        return self._semaphore

    async def start(self) -> Browser:
        """Start Playwright and launch the shared Chromium browser if not connected."""
        async with self._lock:
            return await self._ensure_browser_locked()

    async def _ensure_browser_locked(self) -> Browser:
        if self._browser is not None:
            try:
                if self._browser.is_connected():
                    return self._browser
            except Exception:
                pass
            logger.warning("[BROWSER] Shared Chromium disconnected; restarting...")
            await self._close_locked()

        if self._playwright is None:
            self._playwright = await asyncio.wait_for(async_playwright().start(), timeout=20.0)

        logger.info("[BROWSER] Launching shared headless Chromium instance...")
        self._browser = await asyncio.wait_for(
            self._playwright.chromium.launch(
                headless=True,
                args=_DEFAULT_LAUNCH_ARGS,
            ),
            timeout=30.0,
        )
        logger.info("[BROWSER] Shared Chromium launched and connected.")
        return self._browser

    async def get_browser(self) -> Browser:
        """Return the shared Chromium browser, restarting it if disconnected."""
        if self._browser is not None:
            try:
                if self._browser.is_connected():
                    return self._browser
            except Exception:
                pass
        async with self._lock:
            return await self._ensure_browser_locked()

    async def restart(self) -> Browser:
        """Force-close and relaunch the shared Chromium browser."""
        async with self._lock:
            logger.warning("[BROWSER] Restarting shared Chromium browser...")
            await self._close_locked()
            return await self._ensure_browser_locked()

    async def _close_locked(self) -> None:
        if self._browser is not None:
            try:
                await asyncio.wait_for(self._browser.close(), timeout=5.0)
            except Exception as exc:
                logger.warning(f"[BROWSER] Error closing shared browser: {exc}")
            self._browser = None

        if self._playwright is not None:
            try:
                await asyncio.wait_for(self._playwright.stop(), timeout=5.0)
            except Exception as exc:
                logger.warning(f"[BROWSER] Error stopping Playwright: {exc}")
            self._playwright = None

    async def close(self) -> None:
        """Stop watchdog, close shared browser, and stop Playwright."""
        await self.stop_watchdog()
        async with self._lock:
            await self._close_locked()
            logger.info("[BROWSER] Shared Chromium browser and Playwright stopped.")

    @asynccontextmanager
    async def acquire_slot(self) -> AsyncIterator[Browser]:
        """Acquire a concurrency slot and yield the connected shared browser."""
        async with self.semaphore:
            browser = await self.get_browser()
            yield browser

    @asynccontextmanager
    async def new_context(self, **kwargs) -> AsyncIterator[BrowserContext]:
        """Acquire a concurrency slot, create an isolated BrowserContext, and always close it."""
        async with self.acquire_slot() as browser:
            context = await browser.new_context(**kwargs)
            try:
                yield context
            finally:
                try:
                    await context.close()
                except Exception as exc:
                    logger.debug(f"[BROWSER] Context close error: {exc}")

    @staticmethod
    def count_chromium_processes() -> int:
        """Count child processes related to Chromium/Chrome for leak detection."""
        try:
            proc = psutil.Process()
            children = proc.children(recursive=True)
            count = 0
            for child in children:
                try:
                    name = (child.name() or "").lower()
                    if any(tok in name for tok in ("chrom", "headless_shell")):
                        count += 1
                except (psutil.NoSuchProcess, psutil.AccessDenied):
                    continue
            return count
        except Exception:
            return 0

    def start_watchdog(self) -> None:
        """Start periodic watchdog checking child Chromium process count."""
        if self._watchdog_running:
            return
        self._watchdog_running = True
        self._watchdog_task = asyncio.create_task(
            self._watchdog_loop(), name="BrowserWatchdog"
        )
        logger.info(
            f"[BROWSER] Watchdog started (interval={settings.BROWSER_WATCHDOG_INTERVAL_SECONDS}s, "
            f"max_children={settings.BROWSER_MAX_CHILD_PROCESSES})"
        )

    async def stop_watchdog(self) -> None:
        self._watchdog_running = False
        if self._watchdog_task is not None:
            self._watchdog_task.cancel()
            try:
                await self._watchdog_task
            except asyncio.CancelledError:
                pass
            self._watchdog_task = None

    async def _watchdog_loop(self) -> None:
        interval = max(30, int(settings.BROWSER_WATCHDOG_INTERVAL_SECONDS))
        max_children = max(3, int(settings.BROWSER_MAX_CHILD_PROCESSES))
        while self._watchdog_running:
            try:
                await asyncio.sleep(interval)
                if not self._watchdog_running:
                    break
                count = self.count_chromium_processes()
                logger.info(f"[BROWSER_WATCHDOG] Active child Chromium processes: {count}")
                if count > max_children:
                    # Never kill the shared browser while active scraping/discovery holds a slot
                    if self._semaphore is not None and self._semaphore._value < max(1, int(settings.BROWSER_MAX_CONCURRENCY)):
                        logger.info(
                            f"[BROWSER_WATCHDOG] Child Chromium count ({count}) > {max_children}, "
                            f"but browser slot(s) are actively in use; skipping restart."
                        )
                        continue
                    logger.warning(
                        f"[BROWSER_WATCHDOG] Child Chromium count ({count}) exceeded threshold "
                        f"({max_children}); restarting shared browser."
                    )
                    await self.restart()
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.error(f"[BROWSER_WATCHDOG] Error: {exc}")


shared_browser_manager = SharedBrowserManager()


async def start_browser() -> Browser:
    return await shared_browser_manager.start()


async def get_browser() -> Browser:
    return await shared_browser_manager.get_browser()


async def close_browser() -> None:
    await shared_browser_manager.close()


def acquire_browser_slot():
    return shared_browser_manager.acquire_slot()


def new_browser_context(**kwargs):
    return shared_browser_manager.new_context(**kwargs)


def start_browser_watchdog() -> None:
    shared_browser_manager.start_watchdog()


async def stop_browser_watchdog() -> None:
    await shared_browser_manager.stop_watchdog()
