import asyncio
import json
import logging
import os
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from playwright.async_api import async_playwright, TimeoutError as PlaywrightTimeout

from app.db.database import db_instance, get_db
from app.services.auto_leadfinder_service import format_clean_location
from app.utils.async_loop_helper import run_in_proactor

logger = logging.getLogger(__name__)

GEMINI_URL = "https://gemini.google.com"

EXHAUSTIVE_LOCATION_PROMPT_TEMPLATE = """Find the MOST COMPLETE and EXHAUSTIVE possible list of all geographical locations associated with:

City: {City} State: {State} Country: {Country}

1. EXHAUSTIVE LOCATION DISCOVERY

Do not limit the search to famous, popular, major, or commonly known locations.

Identify ALL available geographical places, including:

All towns and small towns
All villages and gram panchayat villages
All localities and sub-localities
All neighborhoods and residential areas
All colonies and housing areas
All suburbs and settlements
All societies and residential pockets with recognized geographical names
All industrial areas and GIDC areas
All commercial areas and market localities
All developing and newly established areas
All peripheral and surrounding settlements
All smaller and lesser-known geographical locations
2. MULTI-PASS DISCOVERY METHOD

Search and compile locations through multiple independent discovery passes:

PASS 1: Identify all major and minor urban localities.

PASS 2: Identify all villages, including small villages and rural settlements.

PASS 3: Identify all surrounding towns, suburbs, and peripheral settlements.

PASS 4: Identify all colonies, residential pockets, neighborhoods, and sub-localities.

PASS 5: Identify all industrial, commercial, and developing areas.

PASS 6: Cross-check administrative village lists, municipal records, census records, maps, and other reliable geographical sources.

PASS 7: Compare all collected results and identify missing locations that were not included in previous passes.

3. COMPLETENESS AND VERIFICATION
Never stop after finding the first 50, 100, or 200 locations.
Do not impose an arbitrary maximum limit on the number of results.
Do not skip smaller locations just because they are less popular.
Do not assume that a list of major localities represents all localities.
Include every distinct, verifiable geographical name found during research.
Check spelling variations and remove duplicate entries.
Preserve genuinely different locations even if their names are similar.
Do not fabricate names to increase the number of results.
If the output is too large, continue generating the remaining results instead of silently truncating the list.
4. OUTPUT FORMAT — STRICTLY FOLLOW

Return ONLY this JSON structure:

{{ "city": "{City}", "state": "{State}", "country": "{Country}", "areas": [ "Area Name 1", "Area Name 2", "Village Name 1", "Locality Name 1", "Town Name 1", "Area Name 3" ] }}

5. ABSOLUTE JSON RULES
The "areas" field MUST contain one single flat array of strings.
Every array element must be an actual geographical place name.
Never create categories, zones, regions, or group headings.
Never use nested objects or nested arrays.
Never use "category", "localities", "zone", "region", "district", or "taluka" as additional JSON keys.
Do not include descriptions, explanations, or metadata.
Do not use Markdown or code fences.
Return valid JSON only.
FINAL INSTRUCTION

Prioritize COMPLETENESS over brevity.

Perform multiple discovery and verification passes before producing the final output. Include as many distinct, reliably verifiable geographical locations as possible. Do not knowingly omit any identified locality, village, town, colony, neighborhood, or settlement.

Return ONLY the final JSON object. No additional text."""


def _get_raw_database():
    """Return raw Motor database instance safely."""
    try:
        if db_instance.db is not None:
            return db_instance.db
        db = get_db()
        if hasattr(db, "_db"):
            return db._db
        return db
    except Exception:
        return None


def build_location_prompt(city: str, state: str, country: str) -> str:
    """Build the exhaustive location discovery prompt for Gemini."""
    return EXHAUSTIVE_LOCATION_PROMPT_TEMPLATE.format(
        City=city.strip(),
        State=state.strip(),
        Country=country.strip(),
    )


def parse_gemini_areas_response(raw_text: str) -> List[str]:
    """
    Parse Gemini's generated response into a deduplicated flat list of area names.
    Handles pure JSON, markdown-fenced JSON, and partially truncated JSON arrays.
    """
    if not raw_text or not raw_text.strip():
        return []

    cleaned = raw_text.strip()
    # Strip markdown code fences if Gemini included them despite instructions
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    cleaned = cleaned.strip()

    extracted_names: List[str] = []

    # 1. Try parsing full JSON object
    first_brace = cleaned.find("{")
    last_brace = cleaned.rfind("}")
    if first_brace != -1 and last_brace != -1 and last_brace > first_brace:
        json_candidate = cleaned[first_brace : last_brace + 1]
        try:
            parsed = json.loads(json_candidate)
            if isinstance(parsed, dict) and isinstance(parsed.get("areas"), list):
                for item in parsed["areas"]:
                    if isinstance(item, str) and item.strip():
                        extracted_names.append(item.strip())
        except json.JSONDecodeError:
            pass

    # 2. Fallback: extract quoted strings from "areas": [...] if JSON was truncated
    if not extracted_names:
        areas_match = re.search(r'"areas"\s*:\s*\[(.*)', cleaned, flags=re.DOTALL)
        if areas_match:
            array_body = areas_match.group(1)
            for match in re.findall(r'"([^"\r\n]{2,120})"', array_body):
                candidate = match.strip()
                if candidate and candidate.lower() not in {"areas", "city", "state", "country"}:
                    extracted_names.append(candidate)

    # 3. Case-insensitive deduplication preserving order
    seen = set()
    unique_areas: List[str] = []
    for name in extracted_names:
        norm = re.sub(r"\s+", " ", name).strip()
        key = norm.casefold()
        if norm and key not in seen:
            seen.add(key)
            unique_areas.append(norm)

    return unique_areas


class GeminiPlaywrightDiscoveryService:
    """
    Launches a Playwright Chromium browser, opens https://gemini.google.com,
    submits the exhaustive geographical discovery prompt, fetches the generated
    response, and converts it into structured city-wise areas for Auto LeadFinder.
    """

    async def _dismiss_optional_dialogs(self, page) -> None:
        """Dismiss non-blocking cookie/welcome banners if they appear."""
        dismiss_selectors = [
            'button:has-text("Accept all")',
            'button:has-text("I agree")',
            'button:has-text("Got it")',
            'button:has-text("Stay signed out")',
            'button:has-text("No thanks")',
            'button:has-text("Dismiss")',
        ]
        for selector in dismiss_selectors:
            try:
                btn = page.locator(selector).first
                if await btn.is_visible(timeout=1200):
                    await btn.click()
                    await page.wait_for_timeout(500)
            except Exception:
                continue

    async def _find_prompt_input(self, page):
        """Locate the Gemini prompt input element."""
        input_selectors = [
            'rich-textarea div[contenteditable="true"]',
            'div.ql-editor[contenteditable="true"]',
            'div[contenteditable="true"][role="textbox"]',
            '[aria-label*="Enter a prompt" i]',
            'textarea[placeholder*="Ask" i]',
            "textarea",
        ]
        for selector in input_selectors:
            try:
                loc = page.locator(selector).first
                await loc.wait_for(state="visible", timeout=6000)
                return loc, selector
            except Exception:
                continue
        return None, ""

    async def _check_for_gate(self, page) -> Optional[str]:
        """Detect if Gemini redirected to sign-in or presented a verification gate."""
        current_url = (page.url or "").lower()
        if "accounts.google.com" in current_url:
            return "OptiAI redirected to Google Sign-In (accounts.google.com). An authenticated session is required."
        try:
            has_captcha = await page.locator(
                'iframe[src*="recaptcha"], iframe[title*="reCAPTCHA"], #captcha-form'
            ).count()
            if has_captcha > 0:
                return "OptiAI presented a verification challenge in the automated browser."
        except Exception:
            pass
        return None

    async def _fetch_gemini_response_playwright(self, prompt: str) -> str:
        """
        Execute the Playwright browser session against https://gemini.google.com
        and return Gemini's raw generated text response.
        """
        from app.core.browser import acquire_browser_slot, get_browser
        headless = os.getenv("GEMINI_PLAYWRIGHT_HEADLESS", "true").strip().lower() != "false"
        timeout_seconds = int(os.getenv("GEMINI_PLAYWRIGHT_TIMEOUT_SECONDS", "150"))

        async with acquire_browser_slot():
            browser = None
            own_browser = False
            context = None
            page = None
            playwright_ctx = None
            try:
                if headless:
                    browser = await get_browser()
                else:
                    playwright_ctx = await async_playwright().start()
                    browser = await playwright_ctx.chromium.launch(
                        headless=False,
                        args=[
                            "--no-sandbox",
                            "--disable-dev-shm-usage",
                            "--disable-gpu",
                            "--disable-blink-features=AutomationControlled",
                        ],
                    )
                    own_browser = True

                context = await browser.new_context(
                    viewport={"width": 1280, "height": 900},
                    locale="en-US",
                    user_agent=(
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                        "AppleWebKit/537.36 (KHTML, like Gecko) "
                        "Chrome/131.0.0.0 Safari/537.36"
                    ),
                )
                page = await context.new_page()

                logger.info(f"[GEMINI_PLAYWRIGHT] Navigating to {GEMINI_URL}")
                await page.goto(GEMINI_URL, wait_until="domcontentloaded", timeout=30000)
                await page.wait_for_timeout(2500)

                gate_error = await self._check_for_gate(page)
                if gate_error:
                    raise RuntimeError(gate_error)

                await self._dismiss_optional_dialogs(page)

                input_loc, matched_selector = await self._find_prompt_input(page)
                if input_loc is None:
                    gate_error = await self._check_for_gate(page)
                    if gate_error:
                        raise RuntimeError(gate_error)
                    raise RuntimeError(
                        "Could not locate the prompt input box on https://gemini.google.com."
                    )

                logger.info(f"[GEMINI_PLAYWRIGHT] Found prompt input via selector: {matched_selector}")
                await input_loc.click()
                await page.wait_for_timeout(300)

                if matched_selector.startswith("textarea"):
                    await input_loc.fill(prompt)
                else:
                    await page.keyboard.insert_text(prompt)

                await page.wait_for_timeout(600)

                # Click Send button or press Enter
                sent = False
                send_selectors = [
                    'button[aria-label*="Send" i]',
                    'button.send-button',
                    'button[data-test-id="send-button"]',
                ]
                for send_sel in send_selectors:
                    try:
                        send_btn = page.locator(send_sel).first
                        if await send_btn.is_visible(timeout=1500) and await send_btn.is_enabled():
                            await send_btn.click()
                            sent = True
                            break
                    except Exception:
                        continue

                if not sent:
                    await page.keyboard.press("Enter")

                logger.info("[OPTIAI_PLAYWRIGHT] Prompt submitted. Waiting for OptiAI response...")

                response_selectors = [
                    "model-response message-content",
                    "model-response .model-response-text",
                    "model-response",
                    '[data-message-author-role="model"]',
                    ".response-container-content",
                ]

                last_text = ""
                stable_polls = 0
                max_polls = max(20, int(timeout_seconds / 1.5))

                for _ in range(max_polls):
                    await page.wait_for_timeout(1500)

                    current_text = ""
                    for r_sel in response_selectors:
                        try:
                            els = page.locator(r_sel)
                            count = await els.count()
                            if count > 0:
                                candidate = (await els.nth(count - 1).inner_text()).strip()
                                if candidate:
                                    current_text = candidate
                                    break
                        except Exception:
                            continue

                    is_generating = False
                    try:
                        stop_btn = page.locator('button[aria-label*="Stop" i]').first
                        if await stop_btn.is_visible(timeout=300):
                            is_generating = True
                    except Exception:
                        pass

                    if current_text:
                        if current_text == last_text:
                            stable_polls += 1
                        else:
                            last_text = current_text
                            stable_polls = 0

                        # Finished if generation stopped and text stabilized for 2 polls (3s)
                        if not is_generating and stable_polls >= 2:
                            logger.info(
                                f"[GEMINI_PLAYWRIGHT] Response complete ({len(current_text)} chars)."
                            )
                            return current_text

                        # Safety: if text ends with '}' and has been stable for 5 polls (7.5s)
                        if current_text.rstrip().endswith("}") and stable_polls >= 5:
                            logger.info(
                                f"[GEMINI_PLAYWRIGHT] Response stabilized with closing brace ({len(current_text)} chars)."
                            )
                            return current_text

                if last_text:
                    logger.warning(
                        f"[GEMINI_PLAYWRIGHT] Returning partial/timed-out response ({len(last_text)} chars)."
                    )
                    return last_text

                raise PlaywrightTimeout(
                    f"Timed out after {timeout_seconds}s waiting for OptiAI response."
                )
            finally:
                if page:
                    try:
                        await page.close()
                    except Exception:
                        pass
                if context:
                    try:
                        await context.close()
                    except Exception:
                        pass
                if own_browser and browser:
                    try:
                        await browser.close()
                    except Exception:
                        pass
                if playwright_ctx:
                    try:
                        await playwright_ctx.stop()
                    except Exception:
                        pass

    async def discover_city_areas_via_gemini(
        self,
        city: str,
        state: str,
        country: str,
        keyword: str = "Travel Agency",
        force_refresh: bool = False,
    ) -> Dict[str, Any]:
        """
        Discover all geographical areas for City/State/Country using Gemini via Playwright.
        Caches results in MongoDB (`gemini_areas_cache`) and returns structured area records.
        """
        clean_city = (city or "").strip()
        clean_state = (state or "").strip()
        clean_country = (country or "").strip()
        if not clean_city or not clean_state or not clean_country:
            raise ValueError("Country, State, and City are all required for OptiAI discovery.")

        cache_key = f"{clean_country.lower()}::{clean_state.lower()}::{clean_city.lower()}"
        db = _get_raw_database()

        if not force_refresh and db is not None:
            try:
                cached = await db["gemini_areas_cache"].find_one({"cache_key": cache_key})
                if cached and cached.get("areas"):
                    logger.info(
                        f"[GEMINI_PLAYWRIGHT] Cache HIT for {clean_city}, {clean_state}, {clean_country} "
                        f"({len(cached['areas'])} areas)."
                    )
                    return {
                        "city": clean_city,
                        "state": clean_state,
                        "country": clean_country,
                        "total_areas": len(cached["areas"]),
                        "areas": cached["areas"],
                        "raw_response": cached.get("raw_response", ""),
                        "source": "gemini_playwright",
                        "cached": True,
                        "discovered_at": cached.get("discovered_at"),
                    }
            except Exception as cache_err:
                logger.warning(f"[GEMINI_PLAYWRIGHT] Cache lookup failed: {cache_err}")

        prompt = build_location_prompt(clean_city, clean_state, clean_country)
        raw_response = await run_in_proactor(self._fetch_gemini_response_playwright, prompt)
        area_names = parse_gemini_areas_response(raw_response)

        if not area_names:
            raise RuntimeError(
                f"OptiAI returned a response for {clean_city}, but no valid areas could be parsed."
            )

        structured_areas: List[Dict[str, Any]] = []
        clean_kw = (keyword or "Travel Agency").strip()
        for area_name in area_names:
            maps_query = format_clean_location(area_name, clean_city, clean_state, clean_country)
            structured_areas.append(
                {
                    "name": area_name,
                    "pincode": "",
                    "block": clean_city,
                    "district": clean_city,
                    "city": clean_city,
                    "state": clean_state,
                    "country": clean_country,
                    "source": "gemini_playwright",
                    "maps_query": maps_query,
                    "travel_agency_query": f"{clean_kw} in {maps_query}",
                }
            )

        discovered_at = datetime.now(timezone.utc).isoformat()
        result_doc = {
            "cache_key": cache_key,
            "city": clean_city,
            "state": clean_state,
            "country": clean_country,
            "total_areas": len(structured_areas),
            "areas": structured_areas,
            "raw_response": raw_response,
            "source": "gemini_playwright",
            "cached": False,
            "discovered_at": discovered_at,
        }

        if db is not None:
            try:
                await db["gemini_areas_cache"].update_one(
                    {"cache_key": cache_key},
                    {"$set": result_doc},
                    upsert=True,
                )
            except Exception as persist_err:
                logger.warning(f"[GEMINI_PLAYWRIGHT] Failed to persist cache: {persist_err}")

        return result_doc


gemini_playwright_discovery_service = GeminiPlaywrightDiscoveryService()
