"""
Automatic Phone Number Validation & Website-Based Missing Number Resolution
===========================================================================
1. Strictly validates phone numbers so CSS/HTML/code/placeholder garbage
   (e.g. `.875rem}.text-lg{font-size:1.125rem}...`) is never accepted as a phone.
2. Preserves valid international and domestic phone formats (E.164, spaced,
   parenthesized, dotted, leading-zero domestic).
3. Discovers publicly listed business phone numbers from a lead's website
   (Contact Us, About Us, headers, footers, tel: links, JSON-LD schema).
4. Automatically cleans and resolves both New Leads and Existing Leads in
   bounded background batches without overwriting manually edited/verified phones.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urljoin, urlparse

from bson import ObjectId

logger = logging.getLogger(__name__)

_PLACEHOLDER_PHONES = {
    "null", "undefined", "n/a", "na", "none", "unknown", "-", "--", "---",
    "phone missing", "no phone", "not available", "0000000000", "1234567890",
}

# Patterns that immediately disqualify a string as a phone number (CSS, HTML, JS, URLs, emails)
_GARBAGE_MARKERS_RE = re.compile(
    r"(\{|\}|;|rem\b|px\b|em\b|vh\b|vw\b|font-size|line-height|margin|padding|"
    r"rgb\(|rgba\(|var\(|https?://|<|>|=|@|\.css\b|\.js\b|\.png\b|\.jpg\b|\.svg\b)",
    re.IGNORECASE,
)

# Valid phone strings may only contain digits, spaces, +, -, ., (, ), / and optional tel: or ext/x suffix
_ALLOWED_PHONE_CHARS_RE = re.compile(r"^[+\d\s().\-/]+$")

# Regex to find candidate phone numbers in clean visible text
_TEXT_PHONE_RE = re.compile(
    r"(?:(?:\+|00)\d{1,3}[\s.-]?)?(?:\(?\d{2,5}\)?[\s.-]?){2,4}\d{2,6}"
)


def is_plausible_phone_string(value: Any) -> bool:
    """
    Returns True only if `value` looks like a genuine phone number (any standard
    international or domestic format) and NOT CSS/HTML/code/dummy digits.
    """
    if value is None:
        return False
    raw = str(value).strip()
    if not raw or raw.lower() in _PLACEHOLDER_PHONES:
        return False
    if len(raw) > 36:
        return False
    if _GARBAGE_MARKERS_RE.search(raw):
        return False

    # Strip optional leading "tel:" and trailing extension ("ext 123", "x123")
    cleaned = re.sub(r"^tel:\s*", "", raw, flags=re.IGNORECASE).strip()
    cleaned = re.sub(r"(?:ext\.?|x)\s*\d{1,6}$", "", cleaned, flags=re.IGNORECASE).strip()

    if not cleaned or not _ALLOWED_PHONE_CHARS_RE.match(cleaned):
        return False

    digits = re.sub(r"\D", "", cleaned)
    if digits.startswith("00") and len(digits) > 2:
        digits = digits[2:]

    if not (7 <= len(digits) <= 15):
        return False

    # Reject all-identical digits (e.g. 0000000000, 9999999999) or trivial sequences
    if len(set(digits)) <= 1:
        return False
    if digits in ("1234567890", "0123456789", "9876543210"):
        return False

    return True


def validate_and_clean_phone(value: Any, default_country: Any = None) -> Optional[str]:
    """
    Validates `value` with `is_plausible_phone_string` and normalizes it via
    `contact_deduplication.normalize_phone`. Returns None if invalid/unusable.
    """
    if not is_plausible_phone_string(value):
        return None
    from app.services.contact_deduplication import normalize_phone
    return normalize_phone(value, default_country=default_country)


def _normalize_website_url(website: Optional[str]) -> Optional[str]:
    if not website or not isinstance(website, str):
        return None
    raw = website.strip()
    if not raw or raw.lower() in _PLACEHOLDER_PHONES:
        return None
    if not raw.startswith(("http://", "https://")):
        raw = f"https://{raw}"
    try:
        parsed = urlparse(raw)
        if not parsed.netloc or "." not in parsed.netloc:
            return None
        return raw
    except Exception:
        return None


class WebsitePhoneDiscoverer:
    """
    Fetches a business website (homepage + Contact/About pages) and extracts the
    most relevant publicly listed business phone number.
    """

    def __init__(self, timeout_sec: float = 8.0, max_pages: int = 4):
        self.timeout_sec = timeout_sec
        self.max_pages = max_pages

    def _extract_candidates_from_html(
        self, html: str, page_url: str, default_country: Any = None
    ) -> List[Tuple[int, str]]:
        """
        Extracts `(score, normalized_phone)` candidates from a single HTML page.
        Strips `<script>` and `<style>` tags so CSS/JS numbers never leak in.
        """
        from bs4 import BeautifulSoup

        soup = BeautifulSoup(html, "html.parser")
        candidates: List[Tuple[int, str]] = []
        is_contact_page = any(k in page_url.lower() for k in ("contact", "reach", "support", "get-in-touch"))
        page_bonus = 20 if is_contact_page else (10 if "about" in page_url.lower() else 0)

        # 1. tel: links (highest confidence)
        for a in soup.find_all("a", href=True):
            href = str(a["href"]).strip()
            if href.lower().startswith("tel:"):
                norm = validate_and_clean_phone(href, default_country=default_country)
                if norm:
                    candidates.append((100 + page_bonus, norm))

        # 2. JSON-LD / Schema.org telephone fields
        for script in soup.find_all("script", attrs={"type": re.compile("ld\\+json", re.I)}):
            try:
                raw_json = script.string or script.get_text() or ""
                if not raw_json.strip():
                    continue
                data = json.loads(raw_json)
                items = data if isinstance(data, list) else [data]
                for item in items:
                    if not isinstance(item, dict):
                        continue
                    for key in ("telephone", "phone"):
                        val = item.get(key)
                        if val:
                            norm = validate_and_clean_phone(val, default_country=default_country)
                            if norm:
                                candidates.append((95 + page_bonus, norm))
                    cp = item.get("contactPoint")
                    if isinstance(cp, dict) and cp.get("telephone"):
                        norm = validate_and_clean_phone(cp["telephone"], default_country=default_country)
                        if norm:
                            candidates.append((95 + page_bonus, norm))
            except Exception:
                continue

        # Strip non-visible tags before scanning text
        for tag in soup(["script", "style", "noscript", "svg", "code", "pre"]):
            tag.decompose()

        # 3. Header / Footer / Address blocks
        for section in soup.find_all(["header", "footer", "address"]):
            sec_text = section.get_text(" ", strip=True)
            for m in _TEXT_PHONE_RE.finditer(sec_text):
                norm = validate_and_clean_phone(m.group(0), default_country=default_country)
                if norm:
                    candidates.append((80 + page_bonus, norm))

        # 4. General visible body text
        body_text = soup.get_text(" ", strip=True)
        for m in _TEXT_PHONE_RE.finditer(body_text):
            norm = validate_and_clean_phone(m.group(0), default_country=default_country)
            if norm:
                candidates.append((60 + page_bonus, norm))

        return candidates

    def _find_contact_links(self, html: str, base_url: str) -> List[str]:
        from bs4 import BeautifulSoup

        soup = BeautifulSoup(html, "html.parser")
        base_host = urlparse(base_url).netloc.lower()
        prioritized: List[Tuple[int, str]] = []
        seen = {base_url.rstrip("/")}

        for a in soup.find_all("a", href=True):
            href = str(a["href"]).strip()
            if not href or href.startswith(("#", "mailto:", "tel:", "javascript:")):
                continue
            full_url = urljoin(base_url, href)
            parsed = urlparse(full_url)
            if parsed.scheme not in ("http", "https") or parsed.netloc.lower() != base_host:
                continue
            clean_url = f"{parsed.scheme}://{parsed.netloc}{parsed.path}".rstrip("/")
            if clean_url in seen:
                continue

            hint = (href + " " + a.get_text(" ", strip=True)).lower()
            score = 0
            if any(k in hint for k in ("contact", "reach-us", "get-in-touch")):
                score = 3
            elif any(k in hint for k in ("about", "support", "help")):
                score = 2
            if score > 0:
                seen.add(clean_url)
                prioritized.append((score, clean_url))

        prioritized.sort(key=lambda x: x[0], reverse=True)
        return [u for _, u in prioritized[: max(0, self.max_pages - 1)]]

    async def discover_phone(
        self, website: str, default_country: Any = None
    ) -> Optional[str]:
        """
        Visits the website's homepage and Contact/About pages to find and return
        the highest-confidence validated phone number, or None if not found.
        """
        base_url = _normalize_website_url(website)
        if not base_url:
            return None

        import httpx

        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
            ),
            "Accept": "text/html,application/xhtml+xml",
        }

        all_candidates: List[Tuple[int, str]] = []
        try:
            async with httpx.AsyncClient(
                timeout=self.timeout_sec,
                follow_redirects=True,
                headers=headers,
            ) as client:
                resp = await client.get(base_url)
                if resp.status_code >= 400 or not resp.text:
                    return None
                home_html = resp.text
                all_candidates.extend(
                    self._extract_candidates_from_html(home_html, str(resp.url), default_country)
                )

                # Only crawl Contact/About subpages if no high-confidence tel:/schema hit on homepage
                best_so_far = max((s for s, _ in all_candidates), default=0)
                if best_so_far < 95:
                    sub_urls = self._find_contact_links(home_html, str(resp.url))
                    for sub_url in sub_urls:
                        try:
                            sub_resp = await client.get(sub_url)
                            if sub_resp.status_code < 400 and sub_resp.text:
                                all_candidates.extend(
                                    self._extract_candidates_from_html(
                                        sub_resp.text, str(sub_resp.url), default_country
                                    )
                                )
                        except Exception:
                            continue
        except Exception as exc:
            logger.debug(f"[PHONE_DISCOVERY] Failed fetching {base_url}: {exc}")
            return None

        if not all_candidates:
            return None

        # Aggregate scores by phone number and pick the strongest business contact
        score_map: Dict[str, int] = {}
        for score, phone in all_candidates:
            score_map[phone] = max(score_map.get(phone, 0), score)

        best_phone = max(score_map.items(), key=lambda kv: kv[1])[0]
        return best_phone


class PhoneResolutionService:
    """
    Coordinates automatic phone validation, 'Phone Missing' marking, and
    website-based phone discovery for both newly created and existing leads.
    """

    def __init__(self):
        self.discoverer = WebsitePhoneDiscoverer()

    def _pick_valid_phone_from_lead(self, lead: Dict[str, Any]) -> Optional[str]:
        """Inspects existing phone fields on a lead and returns the first valid phone, or None."""
        default_country = lead.get("country")
        candidates: List[Any] = [
            lead.get("phone"),
            lead.get("primary_phone"),
            lead.get("phone_number"),
            lead.get("whatsapp_number"),
        ]
        for arr_key in ("phones", "all_phones"):
            arr = lead.get(arr_key)
            if isinstance(arr, list):
                candidates.extend(arr)

        for cand in candidates:
            cleaned = validate_and_clean_phone(cand, default_country=default_country)
            if cleaned:
                return cleaned
        return None

    async def resolve_single_lead(self, db: Any, lead_id: Any) -> Dict[str, Any]:
        """
        Validates a single lead's phone number. If invalid/missing, marks it
        'Phone Missing' and attempts website discovery if a website URL exists.
        """
        if db is None:
            return {"status": "skipped", "reason": "no_db"}

        oid = ObjectId(lead_id) if isinstance(lead_id, str) and ObjectId.is_valid(lead_id) else lead_id
        lead = await db["leads"].find_one({"_id": oid})
        if not lead:
            return {"status": "not_found"}

        # Never overwrite manually corrected or already verified leads
        if lead.get("phone_manually_edited") or lead.get("phone_verified_by_system"):
            existing_valid = self._pick_valid_phone_from_lead(lead)
            if existing_valid:
                return {"status": "already_verified", "phone": existing_valid}

        now = datetime.now(timezone.utc)
        valid_existing = self._pick_valid_phone_from_lead(lead)
        if valid_existing:
            digits = re.sub(r"\D", "", valid_existing)
            await db["leads"].update_one(
                {"_id": oid},
                {
                    "$set": {
                        "phone": valid_existing,
                        "primary_phone": valid_existing,
                        "phone_digits": digits,
                        "phone_status": "VALID",
                        "phone_verified_by_system": True,
                        "updated_at": now,
                    }
                },
            )
            return {"status": "validated", "phone": valid_existing}

        # Invalid or missing -> clear garbage and mark "Phone Missing"
        website = lead.get("website")
        attempts = int(lead.get("phone_resolution_attempts") or 0)

        discovered: Optional[str] = None
        if website and attempts < 3:
            discovered = await self.discoverer.discover_phone(
                website, default_country=lead.get("country")
            )

        if discovered:
            digits = re.sub(r"\D", "", discovered)
            await db["leads"].update_one(
                {"_id": oid},
                {
                    "$set": {
                        "phone": discovered,
                        "primary_phone": discovered,
                        "phone_number": discovered,
                        "phones": [discovered],
                        "all_phones": [discovered],
                        "phone_digits": digits,
                        "phone_status": "VALID",
                        "phone_source": "website_discovery",
                        "phone_verified_by_system": True,
                        "phone_resolution_status": "RESOLVED",
                        "phone_resolved_at": now,
                        "updated_at": now,
                    }
                },
            )
            logger.info(f"[PHONE_RESOLUTION] Discovered phone {discovered} from {website} for lead={oid}")
            return {"status": "resolved_from_website", "phone": discovered}

        await db["leads"].update_one(
            {"_id": oid},
            {
                "$set": {
                    "phone": None,
                    "primary_phone": None,
                    "phone_number": None,
                    "phones": [],
                    "all_phones": [],
                    "phone_digits": None,
                    "phone_status": "Phone Missing",
                    "phone_verified_by_system": False,
                    "phone_resolution_status": "NOT_FOUND" if website else "NO_WEBSITE",
                    "phone_last_attempt_at": now,
                    "updated_at": now,
                },
                "$inc": {"phone_resolution_attempts": 1 if website else 0},
            },
        )
        return {"status": "phone_missing", "website_checked": bool(website)}

    async def process_existing_leads_batch(
        self,
        db: Any,
        batch_size: int = 50,
        max_batches: int = 5,
        concurrency: int = 5,
    ) -> Dict[str, int]:
        """
        Scans existing leads in batches:
        - Cleans invalid/garbage phone strings immediately and sets 'Phone Missing'.
        - Attempts website phone discovery for leads with websites (respecting retry limits).
        - Skips already verified/manually edited leads.
        """
        stats = {"scanned": 0, "validated": 0, "resolved": 0, "marked_missing": 0}
        if db is None:
            return stats

        retry_cutoff = datetime.now(timezone.utc) - timedelta(hours=6)
        query = {
            "phone_verified_by_system": {"$ne": True},
            "phone_manually_edited": {"$ne": True},
            "$or": [
                {"phone_status": {"$ne": "VALID"}},
                {"phone": {"$in": [None, ""]}},
                {"phone_digits": {"$in": [None, ""]}},
            ],
        }

        sem = asyncio.Semaphore(concurrency)

        for _ in range(max_batches):
            batch = await db["leads"].find(
                query,
                {
                    "_id": 1, "phone": 1, "primary_phone": 1, "phone_number": 1,
                    "whatsapp_number": 1, "phones": 1, "all_phones": 1,
                    "website": 1, "country": 1, "phone_resolution_attempts": 1,
                    "phone_last_attempt_at": 1, "phone_status": 1,
                },
            ).limit(batch_size).to_list(batch_size)

            if not batch:
                break

            tasks = []
            for lead in batch:
                stats["scanned"] += 1
                last_try = lead.get("phone_last_attempt_at")
                if last_try and last_try.tzinfo is None:
                    last_try = last_try.replace(tzinfo=timezone.utc)
                attempts = int(lead.get("phone_resolution_attempts") or 0)

                # If already marked Phone Missing and recently attempted (or maxed retries), skip website fetch
                if (
                    lead.get("phone_status") == "Phone Missing"
                    and (attempts >= 3 or (last_try and last_try > retry_cutoff))
                ):
                    continue

                async def _run(lid=lead["_id"]):
                    async with sem:
                        return await self.resolve_single_lead(db, lid)

                tasks.append(_run())

            if not tasks:
                break

            results = await asyncio.gather(*tasks, return_exceptions=True)
            for res in results:
                if isinstance(res, dict):
                    st = res.get("status")
                    if st == "validated":
                        stats["validated"] += 1
                    elif st == "resolved_from_website":
                        stats["resolved"] += 1
                    elif st == "phone_missing":
                        stats["marked_missing"] += 1

        logger.info(f"[PHONE_RESOLUTION] Batch complete: {stats}")
        return stats


phone_resolution_service = PhoneResolutionService()


async def schedule_phone_resolution_for_lead(lead_id: Any) -> None:
    """Non-blocking helper to validate/discover phone for a newly inserted lead."""
    try:
        from app.db.database import get_db
        db = get_db()
        if db is not None:
            await phone_resolution_service.resolve_single_lead(db, lead_id)
    except Exception as exc:
        logger.debug(f"[PHONE_RESOLUTION] Background resolution failed for {lead_id}: {exc}")
