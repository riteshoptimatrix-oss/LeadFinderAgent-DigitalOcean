import json
import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.db.database import db_instance, get_db
from app.services.ai_content.gemini_service import gemini_service

logger = logging.getLogger("cron_leadfinder.areas")


def get_raw_db():
    """Return raw Motor database instance across tenant contexts."""
    if db_instance.db is not None:
        return db_instance.db
    db = get_db()
    if hasattr(db, "_db"):
        return db._db
    return db


def build_area_discovery_prompt(country: str, state: str, city: str) -> str:
    """Build the exhaustive area discovery prompt for Gemini Web."""
    clean_country = country.strip()
    clean_state = state.strip() or clean_country
    clean_city = city.strip()

    return f"""# ROLE & OBJECTIVE
Act as an expert Urban Geographer, GIS Data Analyst, and Postal Directory Specialist. Generate an exhaustive, deduplicated master list of residential localities, commercial hubs, sub-localities, neighborhoods, villages absorbed into the city, industrial estates (GIDC/MIDC/SEZ/Industrial Parks), and suburbs for the target city.

# TARGET LOCATION
- Country: {clean_country}
- State: {clean_state}
- City: {clean_city}
- Coverage boundary: {clean_city} municipal corporation / city limits PLUS metropolitan urban development authority fringe areas and adjoining urban-growth towns/corridors.

# EXECUTION STRATEGY (MANDATORY)
Scan the metropolitan area zone by zone, using {clean_city}'s administrative zones and cardinal directions as the base:
1. Central Zone / Old City / Downtown Core
2. East Zone & Eastern Suburbs
3. West Zone & Western Suburbs
4. New West / Extended Urban Growth Zones
5. North Zone & Northern Corridors
6. North-West Zone
7. South Zone & Southern Suburbs
8. South-West Zone
9. Outskirts, Suburbs & Industrial Estates (Ring Roads, Highways, Industrial Estates, Logistics & Tech Parks)

# MULTI-PASS PROCESS (INTERNAL, DO NOT PRINT)
- Pass 1: List candidate areas per zone.
- Pass 2: Cross-check candidates against municipal wards and postal pincodes to confirm they are real localities.
- Pass 3: Add missing micro-localities, absorbed villages, and new township pockets.
- Pass 4: Apply the Filter Rules below, deduplicate, normalize spelling, and remove anything outside the coverage boundary.

# FILTER RULES (CRITICAL)
A name is a LOCALITY only if it is a residential colony, neighborhood, pol/society-level cluster, village, market or business-area name, industrial estate, or township. Before including any item, check it against the rules below.

REMOVE all of the following:
- Roads, highways, lanes, ring roads, corridors, avenues, and any name ending in or containing "Road", "Marg", "Path", "Highway", "Cross Road", "Crossroad", "Corridor", "Avenue", "Lane", or "Bridge".
- Circles, chowks, naka, and crossroads named only after a junction (e.g. "Airport Circle", "Pankore Naka", "Vaishnodevi Circle", "Khokhra Circle", "Bhadaj Circle", "Subhash Chowk", "L G Corner", "Income Tax").
- Landmarks and single buildings: cinemas, malls, stadiums, hospitals, colleges, universities, schools, temples, bus/railway stations, bus stands (e.g. "S T Stand"), offices, bungalows, hotels, parks, and clubs.
- Institutions and government offices (e.g. "Income Tax", "Civil Hospital", "Judges Bungalow", "Gujarat University").
- Individual society, apartment, building, factory, or shop names.
- Any area outside the {clean_city} metropolitan region.

# DATA RULES
1. Zero duplicates: each locality appears exactly once, under its primary zone.
2. Merge variants into ONE entry: spelling variants (e.g. "Lapakaman" and "Lapkaman"), and an area with its GIDC, Gam, or Cross Road variant (e.g. "Vatva" and "Vatva GIDC" become "Vatva"; "Naroda" and "Naroda GIDC" become "Naroda"). Use the most widely recognized English spelling.
3. Granularity: include both macro-areas and micro-localities/pockets, but only if they pass the Filter Rules.
4. Include: residential colonies, named localities, sub-localities, neighborhoods, pol and society-level named clusters, commercial market or business-area names, industrial estates (GIDC/MIDC/SEZ/Industrial Parks), villages absorbed into the city, and new township areas.
5. Completeness over brevity: never summarize, never use "etc." or "and more". Do not skip valid localities just to shorten the list.
6. Self-check before output: scan the final list and remove any item that is a road, landmark, building, institution, or duplicate. Then output the final list.

# OUTPUT FORMAT (STRICT)
- Output ONLY one raw, valid JSON array of strings. No markdown code fences, no intro, no explanation, no closing text.
- Use double quotes only. No trailing commas.
- Every item is a plain string in Title Case, with no zone labels, pincodes, notes, or city name.
- Exact structure:

[
  "Area Name 1",
  "Area Name 2",
  "Area Name 3"
]"""


def _try_extract_json_value(text: str) -> Optional[Any]:
    """Attempt to parse a JSON array or object from raw text, tolerating surrounding prose."""
    cleaned = re.sub(r",\s*([}\]])", r"\1", text.strip())
    if not cleaned:
        return None

    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, (list, dict)):
            return parsed
    except json.JSONDecodeError:
        pass

    decoder = json.JSONDecoder()
    for idx, ch in enumerate(cleaned):
        if ch not in "[{":
            continue
        try:
            parsed, _ = decoder.raw_decode(cleaned, idx)
            if isinstance(parsed, (list, dict)):
                return parsed
        except json.JSONDecodeError:
            continue
    return None


def parse_areas_from_gemini_output(raw_text: str, fallback_city: str) -> Dict[str, Any]:
    """Extract and deduplicate city & areas list from Opti Scrapper's raw response."""
    if not raw_text or not raw_text.strip():
        raise ValueError("Opti Scrapper returned an empty response.")

    cleaned = raw_text.strip()
    candidates: List[str] = []

    # Prefer fenced code blocks if present, even when wrapped in intro/outro prose
    fenced_blocks = re.findall(r"```(?:json)?\s*([\s\S]*?)```", cleaned, flags=re.IGNORECASE)
    candidates.extend(fenced_blocks)

    # Fallback: strip outer fences if any and inspect the full text
    stripped = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    stripped = re.sub(r"\s*```$", "", stripped)
    candidates.append(stripped)

    data: Optional[Any] = None
    for candidate in candidates:
        data = _try_extract_json_value(candidate)
        if data is not None:
            break

    if data is None:
        # Salvage complete quoted string items from a truncated JSON array if generation hit a timeout/limit
        array_start = stripped.find("[")
        if array_start != -1:
            salvaged = re.findall(r'"((?:[^"\\]|\\.)+)"', stripped[array_start:])
            cleaned_salvaged = [
                s.encode("utf-8").decode("unicode_escape") if "\\" in s else s
                for s in salvaged
            ]
            if len(cleaned_salvaged) >= 5:
                logger.warning(
                    f"Recovered {len(cleaned_salvaged)} areas from truncated JSON response for city={fallback_city}"
                )
                data = cleaned_salvaged

    if data is None:
        raise ValueError("Could not find a valid JSON array or object in Opti Scrapper response.")

    if isinstance(data, list):
        raw_areas = data
        city_name = fallback_city.strip() or fallback_city
    elif isinstance(data, dict):
        raw_areas = data.get("areas")
        if not isinstance(raw_areas, list):
            raise ValueError("JSON response does not contain an 'areas' array.")
        city_name = str(data.get("city") or fallback_city).strip() or fallback_city
    else:
        raise ValueError("Could not find a valid JSON array or object in Opti Scrapper response.")

    seen = set()
    deduped_areas: List[str] = []
    for item in raw_areas:
        if not isinstance(item, str):
            continue
        name = re.sub(r"\s+", " ", item).strip()
        if not name:
            continue
        key = name.casefold()
        if key not in seen:
            seen.add(key)
            deduped_areas.append(name)

    if not deduped_areas:
        raise ValueError("No valid area names were returned by Opti Scrapper.")

    return {"city": city_name, "areas": deduped_areas}


async def discover_and_store_user_areas(
    *,
    user_id: str,
    user_email: str,
    country: str,
    country_code: str,
    state: str,
    state_code: str,
    city: str,
) -> Dict[str, Any]:
    """
    Discover city localities via the official Gemini API fast-path when configured,
    falling back to headless Playwright Chromium on gemini.google.com, and store
    the resulting areas per user in MongoDB.
    """
    prompt = build_area_discovery_prompt(country=country, state=state, city=city)
    parsed: Optional[Dict[str, Any]] = None

    # Fast-path: use official API if GEMINI_API_KEY / GOOGLE_API_KEY is configured
    api_output = await gemini_service._generate_via_api(
        prompt,
        timeout_sec=60.0,
        max_output_tokens=16384,
    )
    if api_output:
        try:
            parsed = parse_areas_from_gemini_output(api_output, fallback_city=city)
            logger.info(
                f"Area discovery via API fast-path succeeded for city={city} ({len(parsed['areas'])} areas)."
            )
        except Exception as api_parse_exc:
            logger.warning(
                f"API fast-path area output could not be parsed for city={city} ({api_parse_exc}); falling back to Playwright."
            )

    if parsed is None:
        # Fallback: Launch Playwright Chromium in background (headless) & navigate to gemini.google.com
        try:
            await gemini_service.ensure_browser_preference(open_visible=False)
            raw_output = await gemini_service._send_prompt_and_extract_response(
                prompt,
                timeout_sec=180,
                max_attempts=2,
            )
            parsed = parse_areas_from_gemini_output(raw_output, fallback_city=city)
        finally:
            # Release idle Chromium process after area discovery (persistent profile stays saved on disk)
            await gemini_service.close()

    now_utc = datetime.now(timezone.utc)

    doc: Dict[str, Any] = {
        "user_id": user_id,
        "user_email": user_email,
        "country": country.strip(),
        "country_code": country_code.strip(),
        "state": state.strip(),
        "state_code": state_code.strip(),
        "city": parsed["city"],
        "areas": parsed["areas"],
        "total_areas": len(parsed["areas"]),
        "updated_at": now_utc,
    }

    db = get_raw_db()
    await db["cron_leadfinder_areas"].update_one(
        {"user_id": user_id},
        {"$set": doc},
        upsert=True,
    )

    return {
        **doc,
        "updated_at": now_utc.isoformat(),
    }


async def get_user_stored_areas(user_id: str) -> Optional[Dict[str, Any]]:
    """Fetch the user's stored Cron LeadFinder areas from MongoDB."""
    db = get_raw_db()
    doc = await db["cron_leadfinder_areas"].find_one(
        {"user_id": user_id},
        {"_id": 0},
    )
    if not doc:
        return None
    updated_at = doc.get("updated_at")
    if isinstance(updated_at, datetime):
        doc["updated_at"] = updated_at.isoformat()
    return doc


async def delete_user_stored_areas(user_id: str) -> None:
    """Delete the user's stored Cron LeadFinder areas from MongoDB."""
    db = get_raw_db()
    await db["cron_leadfinder_areas"].delete_one({"user_id": user_id})
