import asyncio
import logging
import functools
import random
import sys
import threading
from typing import AsyncGenerator, Dict, Any, Tuple, Optional, Callable
from playwright.async_api import Browser, BrowserContext, Page, Playwright, Error as PlaywrightError

from app.core.search_config import search_config

logger = logging.getLogger(__name__)

_USER_AGENTS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36",
]

_STEALTH_INIT_SCRIPT = """
Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
window.chrome = window.chrome || { runtime: {} };
"""


def _canonical_place_key(url: str) -> str:
    """Normalize a Google Maps /maps/place/... URL for fast deduplication."""
    if not url:
        return ""
    base = url.split("?")[0].split("#")[0].rstrip("/")
    idx = base.find("/maps/place/")
    return base[idx:] if idx != -1 else base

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
                    err_msg = str(e)
                    err_low = err_msg.lower()
                    if (
                        "NO_RESULTS_FOUND" in err_msg
                        or "RATE_LIMIT_DETECTED" in err_msg
                        or any(tok in err_low for tok in ("closed", "targetclosed", "disconnected"))
                    ):
                        raise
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
        self._uses_shared_browser: bool = False
        self._slot_acquired: bool = False
        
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
        from app.core.browser import get_browser, shared_browser_manager

        try:
            await asyncio.wait_for(shared_browser_manager.semaphore.acquire(), timeout=45.0)
        except asyncio.TimeoutError:
            raise Exception("BROWSER_BUSY_TIMEOUT: Timed out waiting for a free browser concurrency slot.")
        self._slot_acquired = True
        try:
            self.browser = await asyncio.wait_for(get_browser(), timeout=30.0)
            self._uses_shared_browser = True

            self.context = await asyncio.wait_for(
                self.browser.new_context(
                    viewport={'width': 1280, 'height': 800},
                    user_agent=random.choice(_USER_AGENTS),
                    locale='en-US',
                    extra_http_headers={'Accept-Language': 'en-US,en;q=0.9'},
                ),
                timeout=15.0,
            )
            await asyncio.wait_for(self.context.add_init_script(_STEALTH_INIT_SCRIPT), timeout=10.0)
        except Exception:
            if self.context:
                try:
                    await asyncio.wait_for(self.context.close(), timeout=5.0)
                except Exception:
                    pass
                self.context = None
            self._slot_acquired = False
            shared_browser_manager.semaphore.release()
            raise

        # Abort only heavy/tracking resources using targeted URL patterns so Google Maps
        # JS/CSS/XHR requests never stall on the Python-Playwright IPC bridge.
        import re as _re_route
        _BLOCKED_RESOURCE_PATTERN = _re_route.compile(
            r"(?:\.(?:png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot|mp4|webm)(?:\?|$)"
            r"|google-analytics\.com|analytics\.google\.com|doubleclick\.net"
            r"|googletagmanager\.com|play\.google\.com|ggpht\.com"
            r"|lh[3-6]\.googleusercontent\.com|streetviewpixels|photometa"
            r"|/maps/vt|khms|/maps/preview/log204|gen_204"
            r"|accounts\.google\.com|apis\.google\.com|youtube\.com|ytimg\.com"
            r"|staticmapservice|gstatic\.com/og|fonts\.googleapis\.com"
            r"|fonts\.gstatic\.com|ogs\.google\.com|csp\.withgoogle\.com)",
            _re_route.IGNORECASE,
        )

        async def _abort_route(route):
            try:
                await route.abort()
            except Exception:
                pass

        try:
            await asyncio.wait_for(self.context.route(_BLOCKED_RESOURCE_PATTERN, _abort_route), timeout=10.0)
            self.page = await asyncio.wait_for(self.context.new_page(), timeout=15.0)
        except Exception:
            if self.context:
                try:
                    await asyncio.wait_for(self.context.close(), timeout=5.0)
                except Exception:
                    pass
                self.context = None
            if self._slot_acquired:
                self._slot_acquired = False
                shared_browser_manager.semaphore.release()
            raise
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
        try:
            for wp in getattr(self, "_worker_pages", []):
                try:
                    if not wp.is_closed():
                        await asyncio.wait_for(wp.close(), timeout=3.0)
                except Exception:
                    pass
            self._worker_pages = []

            if self.page:
                try:
                    if not self.page.is_closed():
                        await asyncio.wait_for(self.page.close(), timeout=3.0)
                except Exception:
                    logger.debug("[ENGINE] Page already closed.")
                self.page = None

            if self.context:
                try:
                    await asyncio.wait_for(self.context.close(), timeout=5.0)
                except Exception:
                    logger.debug("[ENGINE] Context already closed.")
                self.context = None
        finally:
            self.browser = None
            self.playwright = None

            if self._slot_acquired:
                self._slot_acquired = False
                try:
                    from app.core.browser import shared_browser_manager
                    shared_browser_manager.semaphore.release()
                except Exception:
                    pass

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
            await asyncio.sleep(0.3)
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
        """Waits for the results feed or place detail cards to actually hydrate."""
        if "/maps/place/" in self.page.url:
            logger.info("[ENGINE] Direct place detail page loaded.")
            return True

        wait_ms = int(timeout * 1000) if timeout is not None else int(getattr(search_config, "FEED_WAIT_TIMEOUT_MS", 8000) or 8000)
        # Never match generic `div[role="main"]` — Google Maps renders it on the empty
        # loading shell before `div[role="feed"]` or place links populate, causing
        # `_scroller_loop` to see 0 cards and exit prematurely.
        card_selector = 'div[role="feed"] a[href*="/maps/place"], a[href*="/maps/place"], h1.DUwDvf'
        feed_or_card_selector = f'{card_selector}, div[role="feed"]'
        last_error = None
        try:
            await self.page.wait_for_selector(feed_or_card_selector, timeout=wait_ms)
            if await self.page.locator(card_selector).count() == 0:
                try:
                    await self.page.wait_for_selector(card_selector, timeout=min(4000, wait_ms))
                except PlaywrightError:
                    pass
            return True
        except PlaywrightError as e:
            if any(tok in str(e).lower() for tok in ("closed", "targetclosed", "disconnected")):
                raise
            last_error = e

        # Immediately check for rate limit / CAPTCHA before wasting time on reload
        if "sorry/index" in (self.page.url or "").lower():
            raise Exception("RATE_LIMIT_DETECTED: Google has temporarily blocked this IP address (CAPTCHA).")

        # Fast-exit if Google Maps explicitly rendered a "No results" state (avoid 15s+ reload/retry)
        try:
            body_text = await asyncio.wait_for(
                self.page.evaluate(
                    "() => (document.body && document.body.innerText) ? document.body.innerText.slice(0, 1500).toLowerCase() : ''"
                ),
                timeout=1.5,
            )
            if "no results found" in body_text or "google maps can't find" in body_text or "try a different search" in body_text:
                logger.info("[ENGINE] Google Maps returned explicit 'No results' state; skipping reload.")
                raise Exception("NO_RESULTS_FOUND: Google Maps returned no results for this query.")
        except Exception as no_res_exc:
            if "NO_RESULTS_FOUND" in str(no_res_exc):
                raise

        # Last resort: reload once and wait again for the feed
        logger.warning("[ENGINE] Feed not found on first load, reloading page and retrying...")
        try:
            await self.page.reload(wait_until="domcontentloaded", timeout=12000)
        except PlaywrightError as e:
            last_error = e
        self._popups_checked = False
        try:
            await self.page.wait_for_selector(feed_or_card_selector, timeout=wait_ms)
            if await self.page.locator(card_selector).count() == 0:
                try:
                    await self.page.wait_for_selector(card_selector, timeout=min(4000, wait_ms))
                except PlaywrightError:
                    pass
            await self.handle_popups()
            return True
        except PlaywrightError as e:
            if any(tok in str(e).lower() for tok in ("closed", "targetclosed", "disconnected")):
                raise
            last_error = e

        logger.error(f"[ENGINE] Feed container not found. DOM might have changed or page didn't load properly: {last_error}")
        return False

    async def navigate_to_maps(self, query: str) -> bool:
        """Navigates to Google Maps and executes the query, with auto-recovery."""
        if self._needs_proactor and self._proactor_loop:
            fut = asyncio.run_coroutine_threadsafe(self._navigate_to_maps_internal(query), self._proactor_loop)
            return await asyncio.wrap_future(fut)
        return await self._navigate_to_maps_internal(query)

    async def _navigate_to_maps_internal(self, query: str) -> bool:
        if not self.page or self.page.is_closed():
            raise Exception("TargetClosed: browser page is closed")
        url = f"https://www.google.com/maps/search/{query.replace(' ', '+')}"
        nav_timeout = int(getattr(search_config, "NAVIGATION_TIMEOUT_MS", 18000) or 18000)
        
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

        if not await self._wait_for_feed():
            await self.handle_popups()
            await self.check_rate_limits()
            raise Exception("FEED_NOT_FOUND: The results feed did not load in time.")

        await self.handle_popups()
        await self.check_rate_limits()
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
        Scrolls the Google Maps results feed using a single combined JS evaluation
        (capturing before/after scroll state in one IPC roundtrip), falling back to
        mouse wheel / keyboard only if scroll position didn't move.
        """
        try:
            moved = await self.page.evaluate(
                '''() => {
                    const feed = document.querySelector('div[role="feed"]');
                    const candidates = [];
                    if (feed) candidates.push(feed);
                    let p = feed ? feed.parentElement : null;
                    while (p) { candidates.push(p); p = p.parentElement; }
                    candidates.push(document.scrollingElement, document.documentElement, document.body);
                    const before = candidates.map(el => el ? [el.scrollTop, el.scrollHeight] : null);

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

                    for (let i = 0; i < candidates.length; i++) {
                        const el = candidates[i];
                        const b = before[i];
                        if (el && b && (el.scrollTop > b[0] || el.scrollHeight > b[1])) {
                            return true;
                        }
                    }
                    return false;
                }'''
            )
            if moved:
                return True
        except PlaywrightError:
            pass

        try:
            if await feed_locator.count() == 0:
                return False
        except PlaywrightError:
            return False

        before = await self._snapshot_scroll_state()

        # Fallback: hover + mouse wheel + keyboard End/PageDown
        try:
            await feed_locator.hover(timeout=400)
            await self.page.mouse.wheel(0, 5000)
        except PlaywrightError:
            pass

        try:
            last_card = self.page.locator('div[role="feed"] > div:has(a[href*="/maps/place"])').last
            if await last_card.count() > 0:
                await last_card.focus(timeout=400)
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

    _JS_EXTRACT_BUSINESS = '''() => {
        const excluded = new Set(["results", "search", "directions", "overview"]);
        let name = null;
        const primaryH1 = document.querySelector('h1.DUwDvf, h1[class*="fontHeadlineLarge"], div[role="main"] h1');
        if (primaryH1) {
            const t = (primaryH1.innerText || primaryH1.textContent || "").trim();
            if (t && !excluded.has(t.toLowerCase())) name = t;
        }
        if (!name) {
            for (const h1 of document.querySelectorAll('h1')) {
                const t = (h1.innerText || h1.textContent || "").trim();
                if (t && !excluded.has(t.toLowerCase())) { name = t; break; }
            }
        }
        if (!name) return null;

        const url = window.location.href;
        let coordinates = null;
        const m = url.match(/@(-?\\d+\\.\\d+),(-?\\d+\\.\\d+)/);
        if (m) coordinates = { latitude: parseFloat(m[1]), longitude: parseFloat(m[2]) };

        let rating = null;
        for (const sp of document.querySelectorAll('span')) {
            const txt = (sp.textContent || "").trim();
            if (/^\\d\\.\\d$/.test(txt)) { rating = parseFloat(txt); break; }
        }

        let reviews_count = null;
        for (const el of document.querySelectorAll('button, span')) {
            const txt = (el.textContent || "").trim();
            if (/^\\([\\d,]+\\)$/.test(txt)) {
                reviews_count = parseInt(txt.replace(/[(),]/g, ''), 10);
                break;
            }
        }
        if (reviews_count === null) {
            const revEl = document.querySelector('[aria-label*="review" i]');
            if (revEl) {
                const mRev = (revEl.getAttribute('aria-label') || '').match(/([\\d,]+)\\s+review/i);
                if (mRev) reviews_count = parseInt(mRev[1].replace(/,/g, ''), 10);
            }
        }

        let category = null;
        for (const sel of ['button[jsaction*="category"]', 'button.DkEaL']) {
            const el = document.querySelector(sel);
            if (el) {
                const t = (el.textContent || "").trim();
                if (t && t.length > 2 && t.length < 60) { category = t; break; }
            }
        }
        if (!category) {
            for (const btn of document.querySelectorAll('button[class*="fontBodyMedium"]')) {
                const t = (btn.textContent || "").trim();
                if (t && !/^[\\d.,()]+$/.test(t) && !t.includes('·') && t.length > 3 && t.length < 40) {
                    category = t; break;
                }
            }
        }

        let address = null, phone = null, website = null;
        for (const el of document.querySelectorAll('[data-item-id]')) {
            const itemId = el.getAttribute('data-item-id') || '';
            const text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
            if (itemId.startsWith('address:')) {
                address = text;
            } else if (itemId.startsWith('phone:')) {
                phone = text.replace('Phone:', '').trim();
            } else if (itemId.startsWith('authority:')) {
                website = el.getAttribute('href') || text.replace('Website:', '').trim();
            }
        }

        if (!website) {
            for (const a of document.querySelectorAll('a[href^="http"]')) {
                const href = a.getAttribute('href') || '';
                if (href.includes('google.com') || href.includes('gstatic')) continue;
                const aria = (a.getAttribute('aria-label') || '').toLowerCase();
                const txt = (a.textContent || '').toLowerCase();
                if (aria.includes('website') || txt.includes('website') || aria.includes('visit')) {
                    website = href; break;
                }
            }
        }

        if (!phone) {
            const pBtn = document.querySelector('[aria-label^="Phone" i]');
            if (pBtn) {
                const lbl = pBtn.getAttribute('aria-label') || '';
                phone = lbl.replace(/Phone:?/i, '').trim() || (pBtn.innerText || '').trim();
            }
        }
        if (!address) {
            const aBtn = document.querySelector('[aria-label^="Address:" i]');
            if (aBtn) {
                const lbl = aBtn.getAttribute('aria-label') || '';
                address = lbl.replace(/Address:/i, '').trim() || (aBtn.innerText || '').trim();
            }
        }
        if (phone) phone = phone.replace(/\\ue0b0/g, '').trim();
        if (address) address = address.replace(/\\ue0c8/g, '').trim();

        const opening_hours = [];
        const table = document.querySelector('table');
        if (table) {
            for (const row of table.querySelectorAll('tr')) {
                const cols = row.querySelectorAll('td');
                if (cols.length >= 2) {
                    const day = (cols[0].textContent || '').trim();
                    const hrs = (cols[1].textContent || '').trim();
                    if (day || hrs) opening_hours.push(day + ': ' + hrs);
                }
            }
        }

        const images = [];
        for (const img of document.querySelectorAll('img[src*="ggpht.com"]')) {
            const src = img.getAttribute('src');
            if (src && !images.includes(src)) {
                images.push(src);
                if (images.length >= 5) break;
            }
        }

        return {
            name, category, url, rating, reviews_count,
            phone, website, address, coordinates, opening_hours, images
        };
    }'''

    async def scroll_and_extract(
        self,
        limit: int,
        status_callback: Optional[Callable[[str], None]] = None,
        seen_urls: Optional[set] = None,
    ) -> AsyncGenerator[Tuple[Dict[str, Any], str], None]:
        """
        High-speed pipelined discovery + in-browser JS extraction.
        Yields (extracted_data_dict, current_url) without serializing full HTML.
        """
        async for item, current_url in self._run_pipeline(
            limit=limit, status_callback=status_callback, seen_urls=seen_urls, extract_data=True
        ):
            yield item, current_url

    async def scroll_results(
        self,
        limit: int,
        status_callback: Optional[Callable[[str], None]] = None,
        seen_urls: Optional[set] = None,
    ) -> AsyncGenerator[Tuple[str, str], None]:
        """
        Continuous discovery loop over the Google Maps results feed (HTML mode).
        """
        async for item, current_url in self._run_pipeline(
            limit=limit, status_callback=status_callback, seen_urls=seen_urls, extract_data=False
        ):
            yield item, current_url

    async def _run_pipeline(
        self,
        limit: int,
        status_callback: Optional[Callable[[str], None]] = None,
        seen_urls: Optional[set] = None,
        extract_data: bool = True,
    ) -> AsyncGenerator[Tuple[Any, str], None]:
        if self._needs_proactor and self._proactor_loop:
            caller_loop = asyncio.get_running_loop()
            q: asyncio.Queue[Tuple[Any, Optional[str], Optional[Exception]]] = asyncio.Queue()
            proactor_stop_flag = {"stopped": False}

            def safe_status_callback(stage: str):
                if status_callback:
                    try:
                        caller_loop.call_soon_threadsafe(status_callback, stage)
                    except Exception:
                        pass

            stop_evt_holder: Dict[str, Optional[asyncio.Event]] = {"evt": None}

            async def _producer():
                evt = asyncio.Event()
                stop_evt_holder["evt"] = evt
                if proactor_stop_flag["stopped"]:
                    evt.set()
                try:
                    async for payload, current_url in self._scroll_pipeline_internal(
                        limit, safe_status_callback, seen_urls=seen_urls, extract_data=extract_data, stop_event=evt
                    ):
                        if proactor_stop_flag["stopped"]:
                            break
                        caller_loop.call_soon_threadsafe(q.put_nowait, (payload, current_url, None))
                    caller_loop.call_soon_threadsafe(q.put_nowait, (None, None, None))
                except Exception as exc:
                    caller_loop.call_soon_threadsafe(q.put_nowait, (None, None, exc))

            asyncio.run_coroutine_threadsafe(_producer(), self._proactor_loop)

            try:
                while True:
                    payload, current_url, exc = await q.get()
                    if exc is not None:
                        raise exc
                    if payload is None:
                        break
                    yield payload, current_url
            finally:
                proactor_stop_flag["stopped"] = True
                if stop_evt_holder["evt"] is not None and self._proactor_loop:
                    try:
                        self._proactor_loop.call_soon_threadsafe(stop_evt_holder["evt"].set)
                    except Exception:
                        pass
        else:
            stop_evt = asyncio.Event()
            try:
                async for item in self._scroll_pipeline_internal(
                    limit, status_callback, seen_urls=seen_urls, extract_data=extract_data, stop_event=stop_evt
                ):
                    yield item
            finally:
                stop_evt.set()

    async def _scroll_pipeline_internal(
        self,
        limit: int,
        status_callback: Optional[Callable[[str], None]] = None,
        seen_urls: Optional[set] = None,
        extract_data: bool = True,
        stop_event: Optional[asyncio.Event] = None,
    ) -> AsyncGenerator[Tuple[Any, str], None]:
        """
        True producer-consumer discovery pipeline:
        - Main feed page continuously scrolls and pushes new place hrefs into `href_queue`.
        - N concurrent worker tabs pop hrefs immediately without waiting for batch boundaries.
        - Extracts structured dicts via in-browser JS (`extract_data=True`) or raw HTML (`extract_data=False`).
        """
        if status_callback:
            status_callback("INITIALIZING")
        logger.info(f"[ENGINE] Starting pipelined discovery (fast_js={extract_data}). Target: {limit} valid leads.")

        feed_locator = self.page.locator('div[role="feed"]')
        processed_links = set()
        seen_canonical = {_canonical_place_key(u) for u in seen_urls} if seen_urls else set()

        # Direct single place page
        if "/maps/place/" in self.page.url:
            current_place_url = self.page.url
            processed_links.add(_canonical_place_key(current_place_url))
            logger.info(f"[ENGINE] Detected direct single place view ({current_place_url}). Extracting directly...")
            if extract_data:
                data = await self.page.evaluate(self._JS_EXTRACT_BUSINESS)
                if data:
                    yield data, current_place_url
            else:
                yield await self.page.content(), current_place_url
            return

        desired_workers = max(1, int(getattr(search_config, "EXTRACTION_WORKERS", 8) or 8))
        try:
            from app.core.browser import shared_browser_manager
            from app.core.config import settings as _app_settings
            max_conc = max(1, int(getattr(_app_settings, "BROWSER_MAX_CONCURRENCY", 1) or 1))
            active_slots = max_conc - int(shared_browser_manager.semaphore._value)
            if active_slots >= 2:
                desired_workers = min(desired_workers, 3)
        except Exception:
            pass
        while len(self._worker_pages) < desired_workers:
            try:
                wp = await self.context.new_page()
                self._worker_pages.append(wp)
            except Exception as e:
                logger.warning(f"[ENGINE] Failed to allocate worker tab: {e}")
                break

        active_workers = self._worker_pages[:desired_workers]
        href_queue: asyncio.Queue = asyncio.Queue()
        result_queue: asyncio.Queue = asyncio.Queue()
        scroller_done = asyncio.Event()
        rate_limit_error: Dict[str, Optional[Exception]] = {"exc": None}
        if stop_event is None:
            stop_event = asyncio.Event()

        max_empty_cycles = max(1, int(getattr(search_config, "MAX_CONSECUTIVE_EMPTY_CYCLES", 4) or 4))
        max_unmoved_cycles = max(1, int(getattr(search_config, "MIN_UNMOVED_CYCLES", 2) or 2))
        scroll_sleep = max(0.08, float(getattr(search_config, "SCROLL_SPEED_MS", 180) or 180) / 1000.0)
        scroll_idle_wait = max(scroll_sleep, float(getattr(search_config, "SCROLL_IDLE_WAIT_MS", 420) or 420) / 1000.0)
        worker_goto_timeout = int(getattr(search_config, "WORKER_GOTO_TIMEOUT_MS", 9000) or 9000)
        worker_sel_timeout = int(getattr(search_config, "WORKER_SELECTOR_TIMEOUT_MS", 1800) or 1800)
        jitter_min = max(0.0, float(getattr(search_config, "WORKER_JITTER_MIN_MS", 35) or 35) / 1000.0)
        jitter_max = max(jitter_min, float(getattr(search_config, "WORKER_JITTER_MAX_MS", 110) or 110) / 1000.0)

        async def _scroller_loop():
            consecutive_empty_cycles = 0
            consecutive_unmoved_cycles = 0
            prev_dom_card_count = 0
            try:
                while not stop_event.is_set():
                    try:
                        feed_cards = await asyncio.wait_for(
                            self.page.evaluate(
                                '''() => {
                                    const out = [];
                                    const links = document.querySelectorAll('div[role="feed"] a[href*="/maps/place"]');
                                    for (const a of links) {
                                        const href = a.getAttribute('href');
                                        if (!href) continue;
                                        const card = a.closest('div[jsaction]') || a.parentElement?.parentElement;
                                        let name = a.getAttribute('aria-label') || '';
                                        let phone = null;
                                        let website = null;
                                        let rating = null;
                                        let reviews_count = null;
                                        let category = null;
                                        if (card) {
                                            const wLink = card.querySelector('a[data-value="Website"], a[aria-label*="Website" i]');
                                            if (wLink) {
                                                const wh = wLink.getAttribute('href') || '';
                                                if (wh.startsWith('http') && !wh.includes('google.com')) website = wh;
                                            }
                                            const txt = card.innerText || '';
                                            const lines = txt.split('\\n').map(s => s.trim()).filter(Boolean);
                                            for (const ln of lines) {
                                                const rMatch = ln.match(/^(\\d\\.\\d)\\s*\\(([\\d,]+)\\)/);
                                                if (rMatch && rating === null) {
                                                    rating = parseFloat(rMatch[1]);
                                                    reviews_count = parseInt(rMatch[2].replace(/,/g, ''), 10);
                                                    continue;
                                                }
                                                if (!category && ln.includes('·') && !/^\\d\\.\\d/.test(ln)) {
                                                    const part = ln.split('·')[0].trim();
                                                    if (part && part.length <= 50 && !/\\d{5,}/.test(part)) {
                                                        category = part;
                                                    }
                                                }
                                            }
                                            const pMatches = txt.match(/(?:\\+?\\d[\\d\\s\\-().]{6,}\\d)/g) || [];
                                            for (const pm of pMatches) {
                                                const digits = pm.replace(/\\D/g, '');
                                                if (digits.length >= 7 && digits.length <= 15) {
                                                    phone = pm.trim();
                                                    break;
                                                }
                                            }
                                        }
                                        out.push({ href, name: name.trim(), phone, website, rating, reviews_count, category });
                                    }
                                    return out;
                                }'''
                            ),
                            timeout=10.0,
                        )
                    except (PlaywrightError, asyncio.TimeoutError):
                        feed_cards = []

                    new_count = 0
                    for card in feed_cards:
                        href = card.get("href")
                        if not href:
                            continue
                        ckey = _canonical_place_key(href)
                        if ckey in processed_links or ckey in seen_canonical or (seen_urls is not None and href in seen_urls):
                            continue
                        processed_links.add(ckey)
                        new_count += 1

                        # Fast-path: if feed card already has name + phone, yield immediately
                        # without opening a worker tab (fewer Google requests = faster + safer against IP blocks).
                        if extract_data and card.get("name") and card.get("phone"):
                            import re as _re
                            coords = None
                            cm = _re.search(r'!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)', href)
                            if cm:
                                coords = {"latitude": float(cm.group(1)), "longitude": float(cm.group(2))}
                            await result_queue.put(({
                                "name": card["name"],
                                "phone": card["phone"],
                                "website": card.get("website"),
                                "category": card.get("category"),
                                "rating": card.get("rating"),
                                "reviews_count": card.get("reviews_count"),
                                "url": href,
                                "coordinates": coords,
                            }, href))
                        else:
                            await href_queue.put(href)

                    # Check explicit end-of-list marker
                    try:
                        end_visible = await asyncio.wait_for(
                            self.page.evaluate(
                                '''() => {
                                    const els = document.querySelectorAll('div[role="feed"] span, div[role="feed"] p');
                                    for (const el of els) {
                                        if ((el.textContent || '').includes("You've reached the end of the list.")) return true;
                                    }
                                    return false;
                                }'''
                            ),
                            timeout=6.0,
                        )
                        if end_visible:
                            logger.info("[ENGINE] 'End of list' marker detected. Source exhausted.")
                            break
                    except (PlaywrightError, asyncio.TimeoutError):
                        pass

                    dom_card_count = len(feed_cards)
                    if new_count > 0 or dom_card_count > prev_dom_card_count:
                        consecutive_empty_cycles = 0
                    else:
                        consecutive_empty_cycles += 1
                    prev_dom_card_count = max(prev_dom_card_count, dom_card_count)

                    if stop_event.is_set():
                        break

                    if status_callback:
                        status_callback("SCROLLING")

                    try:
                        scroll_moved = await asyncio.wait_for(self._scroll_feed(feed_locator), timeout=10.0)
                    except asyncio.TimeoutError:
                        scroll_moved = False
                    await asyncio.sleep(scroll_sleep if (new_count > 0 or scroll_moved) else scroll_idle_wait)

                    if not scroll_moved:
                        consecutive_unmoved_cycles += 1
                    else:
                        consecutive_unmoved_cycles = 0

                    # If Google Maps is still showing a loading spinner inside the feed,
                    # wait for the XHR batch instead of prematurely declaring exhaustion.
                    is_loading_more = False
                    if new_count == 0 and not scroll_moved:
                        try:
                            is_loading_more = await asyncio.wait_for(
                                self.page.evaluate(
                                    '''() => Boolean(document.querySelector('div[role="feed"] div[role="progressbar"], div[role="feed"] [aria-label*="Loading" i]'))'''
                                ),
                                timeout=2.0,
                            )
                        except (PlaywrightError, asyncio.TimeoutError):
                            is_loading_more = False

                    if is_loading_more:
                        consecutive_empty_cycles = max(0, consecutive_empty_cycles - 1)
                        consecutive_unmoved_cycles = max(0, consecutive_unmoved_cycles - 1)
                        await asyncio.sleep(0.6)
                        continue

                    # Only declare feed exhausted when DOM stops growing AND either
                    # consecutive empty cycles exceed limit without scroll movement,
                    # or we've had sustained empty+unmoved cycles.
                    if (consecutive_empty_cycles >= max_empty_cycles and not scroll_moved) or (
                        consecutive_empty_cycles >= max_empty_cycles + 2
                    ) or (
                        consecutive_empty_cycles >= 3 and consecutive_unmoved_cycles >= max_unmoved_cycles
                    ):
                        logger.info(
                            f"[ENGINE] Feed exhausted after {consecutive_empty_cycles} empty cycles "
                            f"(unmoved: {consecutive_unmoved_cycles})."
                        )
                        break
            finally:
                scroller_done.set()

        async def _worker_loop(wp: Page):
            while not stop_event.is_set():
                try:
                    target_href = await asyncio.wait_for(href_queue.get(), timeout=0.25)
                except asyncio.TimeoutError:
                    if scroller_done.is_set() and href_queue.empty():
                        break
                    continue

                try:
                    if stop_event.is_set():
                        break

                    # Micro-jitter prevents all worker tabs from hitting Google simultaneously
                    if jitter_max > 0:
                        await asyncio.sleep(random.uniform(jitter_min, jitter_max))

                    extracted_ok = False
                    for attempt in range(2):
                        if stop_event.is_set():
                            break
                        if wp.is_closed():
                            wp = await asyncio.wait_for(self.context.new_page(), timeout=8.0)
                        try:
                            await wp.goto(target_href, wait_until="commit", timeout=worker_goto_timeout)
                            c_url = wp.url or ""
                            if "sorry/index" in c_url:
                                rate_limit_error["exc"] = Exception("RATE_LIMIT_DETECTED: Google has temporarily blocked this IP address (CAPTCHA).")
                                stop_event.set()
                                break
                            try:
                                await wp.wait_for_selector(
                                    'h1.DUwDvf, div[role="main"] h1, [data-item-id^="phone:"]',
                                    timeout=worker_sel_timeout,
                                )
                            except PlaywrightError:
                                pass

                            c_url = wp.url
                            if "sorry/index" in (c_url or ""):
                                rate_limit_error["exc"] = Exception("RATE_LIMIT_DETECTED: Google has temporarily blocked this IP address (CAPTCHA).")
                                stop_event.set()
                                break
                            if extract_data:
                                extracted = await asyncio.wait_for(
                                    wp.evaluate(self._JS_EXTRACT_BUSINESS),
                                    timeout=5.0,
                                )
                                if extracted:
                                    await result_queue.put((extracted, c_url))
                            else:
                                c_html = await asyncio.wait_for(wp.content(), timeout=5.0)
                                await result_queue.put((c_html, c_url))
                            extracted_ok = True
                            break
                        except Exception as nav_err:
                            err_low = str(nav_err).lower()
                            is_tab_crash = any(tok in err_low for tok in ("closed", "targetclosed", "crashed", "disconnected"))
                            if is_tab_crash:
                                try:
                                    if not wp.is_closed():
                                        await asyncio.wait_for(wp.close(), timeout=2.0)
                                except Exception:
                                    pass
                                if attempt == 0 and not stop_event.is_set():
                                    try:
                                        wp = await asyncio.wait_for(self.context.new_page(), timeout=5.0)
                                        continue
                                    except Exception:
                                        break
                            logger.debug(f"[ENGINE] Worker failed for {target_href}: {nav_err}")
                            break
                except Exception as e:
                    logger.debug(f"[ENGINE] Worker failed for {target_href}: {e}")
                finally:
                    href_queue.task_done()

        scroller_task = asyncio.create_task(_scroller_loop())
        worker_tasks = [asyncio.create_task(_worker_loop(wp)) for wp in active_workers]

        loop = asyncio.get_running_loop()
        last_activity = loop.time()

        try:
            while True:
                if rate_limit_error["exc"] is not None:
                    raise rate_limit_error["exc"]
                if stop_event.is_set():
                    break
                try:
                    payload, d_url = await asyncio.wait_for(result_queue.get(), timeout=0.3)
                    last_activity = loop.time()
                    yield payload, d_url
                except asyncio.TimeoutError:
                    if rate_limit_error["exc"] is not None:
                        raise rate_limit_error["exc"]
                    if scroller_done.is_set() and href_queue.empty() and all(t.done() for t in worker_tasks) and result_queue.empty():
                        break
                    idle_secs = loop.time() - last_activity
                    if scroller_done.is_set() and href_queue.empty() and result_queue.empty() and idle_secs > 10.0:
                        logger.warning(
                            f"[ENGINE] Pipeline drain stalled for {idle_secs:.1f}s after scroller finished; cancelling hung workers."
                        )
                        stop_event.set()
                        break
                    if idle_secs > 25.0:
                        logger.warning(
                            f"[ENGINE] Pipeline produced no results for {idle_secs:.1f}s; aborting stalled query."
                        )
                        stop_event.set()
                        break
        finally:
            stop_event.set()
            scroller_task.cancel()
            for wt in worker_tasks:
                wt.cancel()
            await asyncio.gather(scroller_task, *worker_tasks, return_exceptions=True)

        while not result_queue.empty():
            payload, d_url = result_queue.get_nowait()
            yield payload, d_url

        logger.info(f"[ENGINE] Pipeline finished. Discovered {len(processed_links)} unique businesses.")
