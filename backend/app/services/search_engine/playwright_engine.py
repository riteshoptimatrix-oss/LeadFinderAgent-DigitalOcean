import asyncio
import logging
import functools
import sys
import threading
from typing import AsyncGenerator, Dict, Any, Tuple, Optional, Callable
from playwright.async_api import async_playwright, Browser, BrowserContext, Page, Playwright, Error as PlaywrightError

from app.core.search_config import search_config

logger = logging.getLogger(__name__)

def async_retry(retries=3, base_delay=2.0, max_delay=15.0):
    """Exponential backoff decorator for async functions."""
    def decorator(func):
        @functools.wraps(func)
        async def wrapper(*args, **kwargs):
            delay = base_delay
            last_exception = None
            for attempt in range(retries):
                try:
                    return await func(*args, **kwargs)
                except Exception as e:
                    last_exception = e
                    if attempt < retries - 1:
                        logger.warning(f"[RETRY] Attempt {attempt + 1}/{retries} failed for {func.__name__}: {str(e)}. Retrying in {delay}s...")
                        await asyncio.sleep(delay)
                        delay = min(delay * 2, max_delay)
                    else:
                        logger.error(f"[RETRY] All {retries} attempts failed for {func.__name__}.")
            
            if last_exception is not None:
                raise last_exception
            raise Exception(f"Execution failed for {func.__name__}")
        return wrapper
    return decorator

class PlaywrightEngine:
    """
    Handles browser automation and navigation using Playwright.
    """
    def __init__(self):
        self.playwright: Playwright = None
        self.browser: Browser = None
        self.context: BrowserContext = None
        self.page: Page = None
        self._worker_pages = []
        self._popups_checked = False

        self._needs_proactor = False
        if sys.platform == "win32":
            try:
                loop = asyncio.get_running_loop()
                # On Windows, SelectorEventLoop raises NotImplementedError on subprocesses
                if not isinstance(loop, getattr(asyncio, "ProactorEventLoop", ())):
                    self._needs_proactor = True
            except RuntimeError:
                pass

        self._proactor_loop: Optional[asyncio.AbstractEventLoop] = None
        self._proactor_thread: Optional[threading.Thread] = None
        
    async def start_browser(self):
        """Launches Chromium in headless mode."""
        if self._needs_proactor:
            if not self._proactor_loop:
                self._proactor_loop = asyncio.ProactorEventLoop()
                ready = threading.Event()
                def _runner():
                    asyncio.set_event_loop(self._proactor_loop)
                    ready.set()
                    self._proactor_loop.run_forever()
                self._proactor_thread = threading.Thread(target=_runner, daemon=True, name="PlaywrightProactorThread")
                self._proactor_thread.start()
                ready.wait()

            fut = asyncio.run_coroutine_threadsafe(self._start_browser_internal(), self._proactor_loop)
            return await asyncio.wrap_future(fut)
        return await self._start_browser_internal()

    async def _start_browser_internal(self):
        logger.info("[ENGINE] Starting Playwright Chromium (Turbo Mode: Images & Fonts Disabled)...")
        self.playwright = await async_playwright().start()
        self.browser = await self.playwright.chromium.launch(
            headless=True,
            args=[
                "--disable-blink-features=AutomationControlled",
                "--no-sandbox",
                "--disable-dev-shm-usage",
                "--disable-gpu",
                "--blink-settings=imagesEnabled=false",
                "--disable-remote-fonts",
                "--disable-background-networking",
                "--disable-default-apps",
                "--disable-extensions",
                "--disable-sync",
                "--mute-audio",
                "--no-first-run",
                "--js-flags=--max-old-space-size=512",
                "--disable-breakpad",
                "--disable-component-update",
                "--disable-renderer-backgrounding",
                "--disable-backgrounding-occluded-windows",
            ]
        )
        self.context = await self.browser.new_context(
            viewport={'width': 1280, 'height': 800},
            user_agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        )

    # Abort images, media, fonts, map tiles, and trackers at network layer across all tabs
        async def _block_heavy_resources(route):
            req = route.request
            rtype = req.resource_type
            if rtype in ("image", "media", "font", "manifest"):
                await route.abort()
                return
            url_low = req.url.lower()
            if any(blocked in url_low for blocked in (
                "google-analytics.com", "analytics.google.com", "doubleclick.net",
                "googletagmanager.com", "play.google.com/log", "ggpht.com",
                "lh3.googleusercontent.com", "lh4.googleusercontent.com", "lh5.googleusercontent.com",
                "streetviewpixels", "photometa", "/maps/vt", "khms", "geometry",
                "/maps/preview/log204", "gen_204", "ogs.google.com", "apis.google.com",
                "accounts.google.com", "clients1.google.com", "clients2.google.com",
                "fonts.gstatic.com"
            )):
                await route.abort()
            else:
                await route.continue_()

        await self.context.route("**/*", _block_heavy_resources)
        self.page = await self.context.new_page()
        logger.info("[ENGINE] Turbo browser started successfully.")
        
    async def close(self):
        """Closes every running resource: pages, context, browser and playwright."""
        if self._needs_proactor and self._proactor_loop:
            try:
                fut = asyncio.run_coroutine_threadsafe(self._close_internal(), self._proactor_loop)
                await asyncio.wrap_future(fut)
            except Exception as e:
                logger.warning(f"[ENGINE] Error during browser close in proactor thread: {e}")
            finally:
                if self._proactor_loop and self._proactor_loop.is_running():
                    self._proactor_loop.call_soon_threadsafe(self._proactor_loop.stop)
                if self._proactor_thread:
                    self._proactor_thread.join(timeout=3.0)
                self._proactor_loop = None
                self._proactor_thread = None
        else:
            await self._close_internal()

    async def _close_internal(self):
        for wp in getattr(self, "_worker_pages", []):
            try:
                await wp.close()
            except Exception:
                pass
        self._worker_pages = []

        if self.page:
            try:
                await self.page.close()
            except Exception:
                logger.debug("[ENGINE] Page already closed.")
            self.page = None

        if self.context:
            try:
                await self.context.close()
            except Exception:
                logger.debug("[ENGINE] Context already closed.")
            self.context = None

        if self.browser:
            try:
                await self.browser.close()
            except Exception:
                logger.warning("[ENGINE] Browser close raised; attempting to force-stop playwright.", exc_info=True)
            self.browser = None

        if self.playwright:
            try:
                await self.playwright.stop()
            except Exception:
                logger.warning("[ENGINE] Playwright stop raised.", exc_info=True)
            self.playwright = None

        await asyncio.sleep(0.05)
        logger.info("[ENGINE] Browser closed.")

    async def handle_popups(self):
        """Handles consent dialogs and sign-in popups on initial navigation with zero-wait fast-path."""
        if self._popups_checked and "consent.google" not in (self.page.url or ""):
            return
        try:
            # Fast count() check avoids waiting 1200ms+ when no dialog exists
            accept_button = self.page.locator('button:has-text("Accept all"), button:has-text("Agree"), button:has-text("I agree"), button[aria-label*="Accept all"]')
            if await accept_button.count() > 0:
                try:
                    await accept_button.first.click(timeout=1500)
                    await asyncio.sleep(0.3)
                except PlaywrightError:
                    pass

            dismiss_button = self.page.locator('button:has-text("No thanks"), button:has-text("Dismiss"), button:has-text("Skip")')
            if await dismiss_button.count() > 0:
                try:
                    await dismiss_button.first.click(timeout=1500)
                    await asyncio.sleep(0.2)
                except PlaywrightError:
                    pass
            self._popups_checked = True
        except Exception as e:
            logger.debug(f"[ENGINE] No popups handled or skipped: {e}")

    async def _accept_consent_page(self):
        """Handles the dedicated Google consent redirect page (consent.google.com)."""
        if "consent.google" not in self.page.url:
            return False
        logger.info("[ENGINE] On Google consent page, accepting...")
        try:
            accept = self.page.locator('button[aria-label*="Accept all"], button:has-text("Accept all"), form button:has-text("Agree")')
            await accept.first.wait_for(timeout=6000)
            await accept.first.click(timeout=3000)
            await asyncio.sleep(1.0)
            return True
        except PlaywrightError as e:
            logger.warning(f"[ENGINE] Could not accept consent page: {e}")
            return False

    async def check_rate_limits(self):
        """Fast check for CAPTCHAs or 429 Rate Limits without serializing the full DOM."""
        url = self.page.url or ""
        if "sorry/index" in url:
            logger.error("[ENGINE] CRITICAL: Google CAPTCHA or Rate Limit detected (URL).")
            raise Exception("RATE_LIMIT_DETECTED: Google has temporarily blocked this IP address (CAPTCHA).")
        try:
            snippet = await self.page.evaluate(
                "() => (document.body && document.body.innerText) ? document.body.innerText.slice(0, 1200).toLowerCase() : ''"
            )
            if "unusual traffic" in snippet or ("captcha" in snippet and "recaptcha" not in snippet):
                logger.error("[ENGINE] CRITICAL: Google CAPTCHA or Rate Limit detected.")
                raise Exception("RATE_LIMIT_DETECTED: Google has temporarily blocked this IP address (CAPTCHA).")
        except PlaywrightError:
            pass

    async def _wait_for_feed(self, timeout: float = None) -> bool:
        """Waits for the results feed to appear using multiple selectors."""
        if "/maps/place/" in self.page.url:
            logger.info("[ENGINE] Direct place detail page loaded.")
            return True

        wait_ms = int(timeout * 1000) if timeout is not None else int(getattr(search_config, "FEED_WAIT_TIMEOUT_MS", 8000) or 8000)
        last_error = None
        try:
            await self.page.wait_for_selector(
                'div[role="feed"], a[href*="/maps/place"], h1.DUwDvf, div[role="main"]',
                timeout=wait_ms
            )
            return True
        except PlaywrightError as e:
            last_error = e

        # Last resort: reload once and wait again for the feed
        logger.warning("[ENGINE] Feed not found on first load, reloading page and retrying...")
        try:
            await self.page.reload(wait_until="domcontentloaded", timeout=12000)
        except PlaywrightError as e:
            last_error = e
        self._popups_checked = False
        await self.handle_popups()
        try:
            await self.page.wait_for_selector('div[role="feed"], a[href*="/maps/place"], h1.DUwDvf', timeout=wait_ms)
            return True
        except PlaywrightError as e:
            last_error = e

        logger.error(f"[ENGINE] Feed container not found. DOM might have changed or page didn't load properly: {last_error}")
        return False

    async def navigate_to_maps(self, query: str) -> bool:
        """Navigates to Google Maps and executes the query, with auto-recovery."""
        if self._needs_proactor and self._proactor_loop:
            fut = asyncio.run_coroutine_threadsafe(self._navigate_to_maps_internal(query), self._proactor_loop)
            return await asyncio.wrap_future(fut)
        return await self._navigate_to_maps_internal(query)

    @async_retry(retries=2, base_delay=1.0, max_delay=4.0)
    async def _navigate_to_maps_internal(self, query: str) -> bool:
        url = f"https://www.google.com/maps/search/{query.replace(' ', '+')}"
        nav_timeout = int(getattr(search_config, "NAVIGATION_TIMEOUT_MS", 20000) or 20000)
        
        logger.info(f"[ENGINE] Navigating to Maps: {url}")
        try:
            await self.page.goto(url, wait_until="domcontentloaded", timeout=nav_timeout)
        except PlaywrightError as e:
            logger.warning(f"[ENGINE] Initial goto timed out, continuing anyway: {e}")

        # Handle the dedicated consent redirect page if it appears
        if "consent.google" in self.page.url:
            await self._accept_consent_page()
            if "consent.google" in self.page.url:
                await self.page.goto(url, wait_until="domcontentloaded", timeout=nav_timeout)

        await self.handle_popups()
        await self.check_rate_limits()

        if not await self._wait_for_feed():
            raise Exception("FEED_NOT_FOUND: The results feed did not load in time.")
        logger.info("[ENGINE] Navigation successful, feed container found.")
        return True
                
    async def _snapshot_scroll_state(self) -> Optional[dict]:
        """
        Captures the scroll position of every plausible scroll container on the page
        (the feed element, its ancestors, and the document). Used to reliably detect
        whether scrolling actually moved the results list.
        """
        try:
            return await self.page.evaluate(
                '''() => {
                    const snapshot = {};
                    const candidates = [];
                    const feed = document.querySelector('div[role="feed"]');
                    if (feed) candidates.push(feed);
                    let p = feed ? feed.parentElement : null;
                    while (p) { candidates.push(p); p = p.parentElement; }
                    candidates.push(document.scrollingElement);
                    candidates.push(document.documentElement);
                    candidates.push(document.body);
                    candidates.forEach((el, idx) => {
                        if (el) snapshot["c" + idx] = [el.scrollTop, el.scrollHeight];
                    });
                    return snapshot;
                }'''
            )
        except PlaywrightError:
            return None

    async def _scroll_feed(self, feed_locator) -> bool:
        """
        Scrolls the Google Maps results feed using fast JS evaluation first,
        falling back to mouse wheel / keyboard only if scroll position didn't move.
        """
        before = await self._snapshot_scroll_state()

        # Fast combined JS scroll: scrollIntoView on last card + scroll feed & ancestors
        try:
            await self.page.evaluate(
                '''() => {
                    const feed = document.querySelector('div[role="feed"]');
                    const cards = document.querySelectorAll('div[role="feed"] a[href*="/maps/place"]');
                    if (cards.length > 0) {
                        cards[cards.length - 1].scrollIntoView({ behavior: "instant", block: "end" });
                    }
                    if (feed) {
                        feed.scrollTop = feed.scrollHeight;
                        let parent = feed.parentElement;
                        while (parent) {
                            if (parent.scrollHeight > parent.clientHeight) {
                                parent.scrollTop = parent.scrollHeight;
                            }
                            parent = parent.parentElement;
                        }
                    }
                }'''
            )
        except PlaywrightError:
            pass

        after = await self._snapshot_scroll_state()
        if self._did_scroll_move(before, after):
            return True

        # Fallback: hover + mouse wheel + keyboard End/PageDown
        try:
            await feed_locator.hover(timeout=1000)
            await self.page.mouse.wheel(0, 5000)
        except PlaywrightError:
            pass

        try:
            last_card = self.page.locator('div[role="feed"] > div:has(a[href*="/maps/place"])').last
            if await last_card.count() > 0:
                await last_card.focus(timeout=1000)
                await self.page.keyboard.press("End")
                await self.page.keyboard.press("PageDown")
        except PlaywrightError:
            pass

        after_fallback = await self._snapshot_scroll_state()
        return self._did_scroll_move(before, after_fallback)

    @staticmethod
    def _did_scroll_move(before: Optional[dict], after: Optional[dict]) -> bool:
        if before is None or after is None:
            return True
        for key, value in before.items():
            other = after.get(key)
            if other is None:
                continue
            try:
                if other[0] > value[0] or other[1] > value[1]:
                    return True
            except (IndexError, TypeError):
                continue
        return False

    async def scroll_results(self, limit: int, status_callback: Optional[Callable[[str], None]] = None, seen_urls: Optional[set] = None) -> AsyncGenerator[Tuple[str, str], None]:
        """
        Continuous discovery loop over the Google Maps results feed.
        """
        if self._needs_proactor and self._proactor_loop:
            caller_loop = asyncio.get_running_loop()
            q: asyncio.Queue[Tuple[Optional[str], Optional[str], Optional[Exception]]] = asyncio.Queue()

            def safe_status_callback(stage: str):
                if status_callback:
                    try:
                        caller_loop.call_soon_threadsafe(status_callback, stage)
                    except Exception:
                        pass

            async def _producer():
                try:
                    async for detail_html, current_url in self._scroll_results_internal(limit, safe_status_callback, seen_urls=seen_urls):
                        caller_loop.call_soon_threadsafe(q.put_nowait, (detail_html, current_url, None))
                    caller_loop.call_soon_threadsafe(q.put_nowait, (None, None, None))
                except Exception as exc:
                    caller_loop.call_soon_threadsafe(q.put_nowait, (None, None, exc))

            asyncio.run_coroutine_threadsafe(_producer(), self._proactor_loop)

            while True:
                detail_html, current_url, exc = await q.get()
                if exc is not None:
                    raise exc
                if detail_html is None:
                    break
                yield detail_html, current_url
        else:
            async for item in self._scroll_results_internal(limit, status_callback, seen_urls=seen_urls):
                yield item

    async def _scroll_results_internal(self, limit: int, status_callback: Optional[Callable[[str], None]] = None, seen_urls: Optional[set] = None) -> AsyncGenerator[Tuple[str, str], None]:
        """
        Continuous discovery loop over the Google Maps results feed.

        Yields (detail_html, current_url) for every newly discovered business.
        The loop does NOT stop when ``len(discovered) == limit`` — the consumer
        (SearchService) decides when the target of valid unique saved leads has
        been reached and stops pulling. This generator only terminates when:

        * Google Maps indicates the end of the list, or
        * several consecutive discovery cycles return no new unique businesses
          (multi-signal source exhaustion detection).

        ``limit`` is used purely for progress logging / discovery expectations.
        """
        if status_callback: status_callback("INITIALIZING")
        logger.info(f"[ENGINE] Starting continuous discovery. Target: {limit} valid leads.")

        feed_locator = self.page.locator('div[role="feed"]')
        processed_links = set()

        # Check if Google Maps landed directly on a single place page
        if "/maps/place/" in self.page.url:
            current_place_url = self.page.url
            processed_links.add(current_place_url)
            logger.info(f"[ENGINE] Detected direct single place view ({current_place_url}). Extracting directly...")
            yield await self.page.content(), current_place_url
            return

        consecutive_empty_cycles = 0
        consecutive_unmoved_cycles = 0
        max_empty_cycles = max(1, int(getattr(search_config, "MAX_CONSECUTIVE_EMPTY_CYCLES", 6) or 6))
        max_unmoved_cycles = max(1, int(getattr(search_config, "MIN_UNMOVED_CYCLES", 3) or 3))

        while True:
            try:
                all_hrefs = await self.page.evaluate(
                    '''() => Array.from(document.querySelectorAll('div[role="feed"] a[href*="/maps/place"]'))
                        .map(a => a.getAttribute('href'))
                        .filter(Boolean)'''
                )
            except PlaywrightError:
                all_hrefs = []

            new_hrefs = []
            for href in all_hrefs:
                if href in processed_links or (seen_urls is not None and href in seen_urls):
                    continue
                processed_links.add(href)
                new_hrefs.append(href)

            new_links_found = len(new_hrefs) > 0

            # Extract details using persistent worker pool (5 concurrent tabs)
            if new_hrefs:
                # Ensure worker pages are ready in pool
                desired_workers = 5
                while len(self._worker_pages) < desired_workers:
                    try:
                        wp = await self.context.new_page()
                        self._worker_pages.append(wp)
                    except Exception as e:
                        logger.warning(f"[ENGINE] Failed to allocate worker tab: {e}")
                        break

                href_queue = asyncio.Queue()
                for h in new_hrefs:
                    href_queue.put_nowait(h)

                result_queue = asyncio.Queue()

                async def _worker_loop(wp: Page):
                    while not href_queue.empty():
                        try:
                            target_href = href_queue.get_nowait()
                        except asyncio.QueueEmpty:
                            break
                        try:
                            if wp.is_closed():
                                wp = await self.context.new_page()

                            await wp.goto(target_href, wait_until="domcontentloaded", timeout=10000)

                            # Fast check for detail title or item
                            try:
                                await wp.wait_for_selector('h1.DUwDvf, h1, [data-item-id]', timeout=2000)
                            except PlaywrightError:
                                pass

                            c_url = wp.url
                            c_html = await wp.content()
                            await result_queue.put((c_html, c_url))
                        except Exception as e:
                            logger.warning(f"[ENGINE] Failed to extract details for {target_href}: {e}")
                        finally:
                            href_queue.task_done()
                            await asyncio.sleep(0.03)  # Minimal spacing between tab navigations

                # Run worker loops across pooled worker pages
                active_workers = self._worker_pages[:desired_workers]
                worker_tasks = [asyncio.create_task(_worker_loop(wp)) for wp in active_workers]

                extracted_count = 0
                total_to_extract = len(new_hrefs)

                while extracted_count < total_to_extract and not (href_queue.empty() and result_queue.empty() and all(t.done() for t in worker_tasks)):
                    try:
                        res = await asyncio.wait_for(result_queue.get(), timeout=2.0)
                        extracted_count += 1
                        d_html, d_url = res
                        logger.info(f"[ENGINE] Fast-extracted business ({len(processed_links)} tracked, target {limit})...")
                        yield d_html, d_url
                    except asyncio.TimeoutError:
                        if href_queue.empty() and all(t.done() for t in worker_tasks):
                            break

                await asyncio.gather(*worker_tasks, return_exceptions=True)

                while not result_queue.empty():
                    d_html, d_url = result_queue.get_nowait()
                    logger.info(f"[ENGINE] Fast-extracted business ({len(processed_links)} tracked, target {limit})...")
                    yield d_html, d_url

            # End-of-list marker: Google explicitly signals there are no more results
            try:
                end_marker = self.page.locator('text="You\'ve reached the end of the list."')
                if await end_marker.count() > 0 and await end_marker.is_visible():
                    logger.info("[ENGINE] 'End of list' marker detected. Source exhausted.")
                    break
            except PlaywrightError:
                pass

            if new_links_found:
                consecutive_empty_cycles = 0
            else:
                consecutive_empty_cycles += 1

            if status_callback: status_callback("SCROLLING")
            logger.info(
                f"[ENGINE] Scrolling for more results... "
                f"(consecutive empty cycles: {consecutive_empty_cycles}/{max_empty_cycles})"
            )

            scroll_moved = await self._scroll_feed(feed_locator)
            await asyncio.sleep(0.25)  # Fast responsive wait for next feed batch

            if not scroll_moved:
                consecutive_unmoved_cycles += 1
            else:
                consecutive_unmoved_cycles = 0

            exhausted = consecutive_empty_cycles >= max_empty_cycles
            if not exhausted and consecutive_empty_cycles >= 3 and consecutive_unmoved_cycles >= 2:
                # Secondary multi-signal check: several empty cycles combined with a
                # feed whose scroll position no longer changes.
                exhausted = True

            if exhausted:
                logger.info(
                    f"[ENGINE] No new unique results after {consecutive_empty_cycles} consecutive scroll cycles "
                    f"(scroll moved: {scroll_moved}). Assuming source exhausted."
                )
                break

        logger.info(f"[ENGINE] Discovery finished. Discovered {len(processed_links)} unique businesses.")
