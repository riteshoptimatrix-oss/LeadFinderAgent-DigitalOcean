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
Act as an expert Urban Geographer, GIS Data Analyst, and Postal Directory Specialist. Generate an exhaustive, deduplicated master list of all residential localities, commercial hubs, sub-localities, neighborhoods, villages absorbed into the city, industrial estates (GIDC/MIDC/SEZ/Industrial Parks), and suburbs for the target city.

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
9. Outskirts, Suburbs & Industrial Corridors (Ring Roads, Highways, Industrial Estates, Logistics & Tech Parks)
10. Key Arterial Corridors, Major Crossroads, Transit Hubs & Riverfront/Waterfront belts to cross-check.

# MULTI-PASS PROCESS (INTERNAL, DO NOT PRINT)
- Pass 1: List all areas per zone.
- Pass 2: Cross-check against municipal wards, major bus stops, metro/transit stations, railway stations, and local postal pincodes/ZIP codes.
- Pass 3: Add missing micro-localities, absorbed villages, major crossroads, and new township pockets.
- Pass 4: Deduplicate and normalize spelling.

# DATA RULES
1. Zero duplicates: each area appears exactly once. Assign it to its primary zone only.
2. Standardized naming: use the most widely recognized English spelling. Merge spelling variants.
3. Granularity: include both macro-areas and micro-localities/pockets.
4. Include: residential colonies, commercial hubs, industrial estates, villages absorbed into the city, major crossroads, and new township areas.
5. Exclude: individual society/apartment/building names, shops, schools, hospitals, and areas outside the {clean_city} metropolitan region.
6. Completeness over brevity: never summarize, never use "etc." or "and more".

# OUTPUT FORMAT (STRICT)
- Output ONLY one raw, valid JSON object. No markdown code fences, no intro, no explanation, no closing text.
- Use double quotes only. No trailing commas.
- Every area name is a plain string in Title Case, with no zone labels, pincodes, or notes.
- Exact structure:

{{
  "city": "{clean_city}",
  "areas": [
    "Area Name 1",
    "Area Name 2",
    "Area Name 3"
  ]
}}"""


def parse_areas_from_gemini_output(raw_text: str, fallback_city: str) -> Dict[str, Any]:
    """Extract and deduplicate city & areas list from Gemini's raw response."""
    if not raw_text or not raw_text.strip():
        raise ValueError("Gemini returned an empty response.")

    cleaned = raw_text.strip()
    # Strip markdown code fences if Gemini included them despite instructions
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned)

    # Locate the JSON object boundaries
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("Could not find a valid JSON object in Gemini response.")

    json_slice = cleaned[start : end + 1]
    # Remove trailing commas before ] or } if any
    json_slice = re.sub(r",\s*([}\]])", r"\1", json_slice)

    data = json.loads(json_slice)
    raw_areas = data.get("areas")
    if not isinstance(raw_areas, list):
        raise ValueError("JSON response does not contain an 'areas' array.")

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
        raise ValueError("No valid area names were returned by Gemini.")

    city_name = str(data.get("city") or fallback_city).strip() or fallback_city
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
    Launch Playwright Chromium silently in background, open gemini.google.com,
    execute the area discovery prompt, and store the resulting areas per user in MongoDB.
    """
    prompt = build_area_discovery_prompt(country=country, state=state, city=city)

    # Launch Playwright Chromium in background (headless) & navigate to gemini.google.com
    await gemini_service.ensure_browser_preference(open_visible=False)
    raw_output = await gemini_service._send_prompt_and_extract_response(
        prompt,
        timeout_sec=120,
        max_attempts=1,
    )

    parsed = parse_areas_from_gemini_output(raw_output, fallback_city=city)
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
