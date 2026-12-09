import logging
import asyncio
import re
from datetime import datetime, timezone, timedelta
from typing import Dict, Any, List, Optional
from bson import ObjectId
import zoneinfo

from app.db.database import get_db, db_instance
from app.services.search_engine.progress import Progress
from app.services.search_engine.service import SearchService

logger = logging.getLogger(__name__)

TARGET_USER_EMAIL = "kutchtourguide@gmail.com"
KOLKATA_TZ = zoneinfo.ZoneInfo("Asia/Kolkata")


def format_clean_location(*args, **kwargs) -> str:
    """
    Normalizes and deduplicates location components into a clean, human-readable address.
    Eliminates case-insensitive duplicate components (e.g., area == city, or city == district)
    while preserving distinct locality, city, district, state, country.
    E.g. ('Ahmedabad', 'Ahmedabad', 'Ahmedabad', 'Gujarat', 'India') -> 'Ahmedabad, Gujarat, India'
    """
    parts = []
    seen = set()

    raw_candidates = list(args)
    for k in ["area_name", "locality", "city", "district", "state", "country"]:
        if k in kwargs and kwargs[k]:
            raw_candidates.append(kwargs[k])

    for item in raw_candidates:
        if not item:
            continue
        sub_items = [s.strip() for s in str(item).split(",") if s.strip()]
        for sub in sub_items:
            norm = sub.lower()
            if norm not in seen:
                seen.add(norm)
                parts.append(sub)

    return ", ".join(parts)

# Global async lock (legacy) and per-user locks to prevent concurrent runs for the same user
_scraping_lock = asyncio.Lock()
_user_scraping_locks: Dict[str, asyncio.Lock] = {}
_stopped_runs: set[str] = set()


def _get_user_scraping_lock(user_email: str) -> asyncio.Lock:
    key = (user_email or "").strip().lower()
    if key not in _user_scraping_locks:
        _user_scraping_locks[key] = asyncio.Lock()
    return _user_scraping_locks[key]


def _resolve_timezone(tz_name: Optional[str] = None) -> zoneinfo.ZoneInfo:
    """Resolve an IANA timezone name with safe fallback to Asia/Kolkata."""
    candidate = (tz_name or "Asia/Kolkata").strip()
    try:
        return zoneinfo.ZoneInfo(candidate)
    except Exception:
        return KOLKATA_TZ


def _parse_hhmm(time_str: Optional[str], default_hour: int = 0, default_minute: int = 0) -> tuple[int, int]:
    """Parse HH:MM (24-hour) string safely."""
    raw = (time_str or "").strip()
    match = re.match(r"^([0-1]?[0-9]|2[0-3]):([0-5][0-9])$", raw)
    if not match:
        return default_hour, default_minute
    return int(match.group(1)), int(match.group(2))

# Comprehensive and systematic catalog of all areas and localities within Kutch
KUTCH_LOCALITIES_CATALOG = [
    # 1. Bhuj City (Primary Capital & Tourism Nerve Center)
    {"city": "Bhuj", "locality": "Station Road", "zone": "Central Bhuj"},
    {"city": "Bhuj", "locality": "Jubilee Ground & Hospital Road", "zone": "Central Bhuj"},
    {"city": "Bhuj", "locality": "Old City & Darbargadh", "zone": "Heritage Bhuj"},
    {"city": "Bhuj", "locality": "Madhapar Highway", "zone": "Greater Bhuj"},
    {"city": "Bhuj", "locality": "Mirzapar Highway", "zone": "Greater Bhuj"},
    {"city": "Bhuj", "locality": "Mundra Road & College Road", "zone": "South Bhuj"},
    {"city": "Bhuj", "locality": "Airport Road & Air Force Area", "zone": "North Bhuj"},
    {"city": "Bhuj", "locality": "RTO Circle & Kodki Road", "zone": "West Bhuj"},
    {"city": "Bhuj", "locality": "Sanskar Nagar & Pramukh Swami Nagar", "zone": "Residential Bhuj"},
    {"city": "Bhuj", "locality": "Vaniyawad & Shroff Bazar", "zone": "Commercial Bhuj"},

    # 2. Gandhidham & Kandla (Major Transport & Commercial Hub)
    {"city": "Gandhidham", "locality": "Tagore Road & Oslo Circle", "zone": "Commercial Gandhidham"},
    {"city": "Gandhidham", "locality": "Sector 1 to Sector 5", "zone": "Central Gandhidham"},
    {"city": "Gandhidham", "locality": "Sector 6 to Sector 10", "zone": "North Gandhidham"},
    {"city": "Gandhidham", "locality": "Main Market & DC-5", "zone": "Business Gandhidham"},
    {"city": "Gandhidham", "locality": "Kandla Port Area & New Kandla", "zone": "Kandla Port"},
    {"city": "Gandhidham", "locality": "Gopalpuri & Shinay", "zone": "East Gandhidham"},

    # 3. Mandvi (Prime Coastal & Beach Tourism Destination)
    {"city": "Mandvi", "locality": "Mandvi Beach & Windmill Beach", "zone": "Coastal Mandvi"},
    {"city": "Mandvi", "locality": "Topansar Lake & Palace Road", "zone": "Central Mandvi"},
    {"city": "Mandvi", "locality": "Salaya Port & Ship Building Yard", "zone": "Harbor Mandvi"},
    {"city": "Mandvi", "locality": "Maska & Asambhia", "zone": "Rural Mandvi"},
    {"city": "Mandvi", "locality": "Koday & Layja", "zone": "Greater Mandvi"},

    # 4. White Desert & Rann of Kutch (World-Famous Tourism Hub)
    {"city": "Kutch", "locality": "Dhordo (Tent City & White Desert)", "zone": "Great Rann of Kutch"},
    {"city": "Kutch", "locality": "Hodka (Rural Tourism & Sham-e-Sarhad)", "zone": "Banni Grasslands"},
    {"city": "Kutch", "locality": "Bhirandiyara (Handicrafts & Highway Hub)", "zone": "Banni Grasslands"},
    {"city": "Kutch", "locality": "Khavda & Kala Dungar (Black Hill)", "zone": "North Kutch"},
    {"city": "Kutch", "locality": "Ludiya & Gandhi Nu Gam", "zone": "Artisan Kutch"},

    # 5. Anjar & Adipur (Historic & Industrial Hub)
    {"city": "Anjar", "locality": "Devaliya Colony & Ganga Naka", "zone": "Old Anjar"},
    {"city": "Anjar", "locality": "Sorthi Bazar & Khambhla Gate", "zone": "Commercial Anjar"},
    {"city": "Anjar", "locality": "Meghpar Borichi & Varsana", "zone": "Greater Anjar"},
    {"city": "Adipur", "locality": "Main Market & Railway Station", "zone": "Central Adipur"},
    {"city": "Adipur", "locality": "Rambaug Road & Ward 2A/3B", "zone": "Adipur Suburbs"},

    # 6. Mundra (Coast & Port Region)
    {"city": "Mundra", "locality": "Baroi Road & Old Town", "zone": "Central Mundra"},
    {"city": "Mundra", "locality": "Mundra Port SEZ & Zero Point", "zone": "Industrial Mundra"},
    {"city": "Mundra", "locality": "Dhrub & Nana Kapaya", "zone": "Greater Mundra"},

    # 7. Western Kutch Heritage, Spiritual & Border Circuit
    {"city": "Nakhatrana", "locality": "Main Town & ST Bus Station", "zone": "Central Nakhatrana"},
    {"city": "Kutch", "locality": "Mata no Madh (Ashapura Dham)", "zone": "Spiritual Kutch"},
    {"city": "Kutch", "locality": "Narayan Sarovar & Koteshwar", "zone": "Coastal Pilgrimage"},
    {"city": "Kutch", "locality": "Lakhpat Fort & Gurudwara", "zone": "Border Heritage"},
    {"city": "Naliya", "locality": "Naliya Town & Abdasa", "zone": "West Kutch"},
    {"city": "Kothara", "locality": "Kothara & Jakhau Port", "zone": "South-West Kutch"},

    # 8. World Heritage & Eastern Kutch
    {"city": "Dholavira", "locality": "UNESCO Harappan Site & Khadir Bet", "zone": "World Heritage Circuit"},
    {"city": "Kutch", "locality": "Road to Heaven (White Rann Highway)", "zone": "Scenic Highway Tourism"},
    {"city": "Bhachau", "locality": "Main Bazar & National Highway", "zone": "East Kutch"},
    {"city": "Rapar", "locality": "Rapar Town & Pragpar", "zone": "East Kutch"},

    # 9. Batch 1: Bhuj - Urban Core & Heritage (Central Kutch / Banni)
    {"city": "Bhuj", "locality": "Bhid Gate Area", "zone": "Banni / Central Kutch"},
    {"city": "Bhuj", "locality": "Old Dhatia Falia", "zone": "Banni / Central Kutch"},
    {"city": "Bhuj", "locality": "Lal Tekri", "zone": "Banni / Central Kutch"},
    {"city": "Bhuj", "locality": "Vijay Nagar", "zone": "Banni / Central Kutch"},
    {"city": "Bhuj", "locality": "Anjani Nagar", "zone": "Banni / Central Kutch"},
    {"city": "Bhuj", "locality": "Ghanashyam Nagar", "zone": "Banni / Central Kutch"},
    {"city": "Bhuj", "locality": "Indira Nagar", "zone": "Banni / Central Kutch"},
    {"city": "Bhuj", "locality": "Gujarat Housing Board", "zone": "Banni / Central Kutch"},
    {"city": "Bhuj", "locality": "Banker's Colony", "zone": "Banni / Central Kutch"},
    {"city": "Bhuj", "locality": "Bhujiyo Dungar / Smritivan Area", "zone": "Banni / Central Kutch"},
    {"city": "Bhuj", "locality": "RTO Relocation Site", "zone": "Banni / Central Kutch"},

    # 10. Batch 2: Bhuj - Eastern & Peripheral Expansion (Central Kutch / Banni)
    {"city": "Bhuj", "locality": "New Bhuj", "zone": "Banni / Central Kutch"},
    {"city": "Bhuj", "locality": "Madhapar", "zone": "Banni / Central Kutch"},
    {"city": "Bhuj", "locality": "Bhujodi", "zone": "Banni / Central Kutch"},
    {"city": "Bhuj", "locality": "Kukma", "zone": "Banni / Central Kutch"},

    # 11. Batch 3: Gandhidham - Residential & Central-North Sectors (Kanthi / East Kutch)
    {"city": "Gandhidham", "locality": "Rotary Circle Area", "zone": "Kanthi / East Kutch"},
    {"city": "Gandhidham", "locality": "Sector 12/B", "zone": "Kanthi / East Kutch"},
    {"city": "Gandhidham", "locality": "Sapnanagar", "zone": "Kanthi / East Kutch"},
    {"city": "Gandhidham", "locality": "Shakti Nagar", "zone": "Kanthi / East Kutch"},
    {"city": "Gandhidham", "locality": "Lilashah Nagar", "zone": "Kanthi / East Kutch"},
    {"city": "Gandhidham", "locality": "Apna Nagar", "zone": "Kanthi / East Kutch"},
    {"city": "Gandhidham", "locality": "Gujarat Housing Board", "zone": "Kanthi / East Kutch"},

    # 12. Batch 4: Gandhidham - Industrial, Railway & Port Fringe (Kanthi / East Kutch)
    {"city": "Gandhidham", "locality": "Railway Colony", "zone": "Kanthi / East Kutch"},
    {"city": "Gandhidham", "locality": "T.B.Z.", "zone": "Kanthi / East Kutch"},
    {"city": "Gandhidham", "locality": "Gandhidham-I Industrial Area", "zone": "Kanthi / East Kutch"},
    {"city": "Gandhidham", "locality": "IFFCO Colony", "zone": "Kanthi / East Kutch"},

    # 13. Batch 5: Adipur, Antarjal & Galpadar Urban Corridor (Kanthi / East Kutch)
    {"city": "Adipur", "locality": "DC-3 Area", "zone": "Kanthi / East Kutch"},
    {"city": "Adipur", "locality": "Maitri School / Adarsh Maha Vidyalaya Precinct", "zone": "Kanthi / East Kutch"},
    {"city": "Adipur", "locality": "Ward 5-A & 5-B Area", "zone": "Kanthi / East Kutch"},
    {"city": "Adipur", "locality": "Ward 6-A & 6-B Area", "zone": "Kanthi / East Kutch"},
    {"city": "Antarjal", "locality": "Antarjal Town Core", "zone": "Kanthi / East Kutch"},
    {"city": "Antarjal", "locality": "Antarjal Concept Plan Zone", "zone": "Kanthi / East Kutch"},
    {"city": "Galpadar", "locality": "Galpadar Urban Settlement", "zone": "Kanthi / East Kutch"},
    {"city": "Galpadar", "locality": "Kandla Airport Vicinity", "zone": "Kanthi / East Kutch"},

    # 14. Batch 6: Kandla (Kanthi / Gulf of Kutch Coast)
    {"city": "Kandla", "locality": "Port Residential & Timber Market Zone", "zone": "Kanthi / Gulf of Kutch Coast"},

    # 15. Batch 7: Anjar (Kanthi / East Kutch)
    {"city": "Anjar", "locality": "Old Town & Heritage Core", "zone": "Kanthi / East Kutch"},
    {"city": "Anjar", "locality": "Devaliya Gate Circle Area", "zone": "Kanthi / East Kutch"},
    {"city": "Anjar", "locality": "Anjar Industrial & Manufacturing Zone", "zone": "Kanthi / East Kutch"},
    {"city": "Anjar", "locality": "Meghpar Kumbhardi", "zone": "Kanthi / East Kutch"},
    {"city": "Anjar", "locality": "Varsamedi", "zone": "Kanthi / East Kutch"},

    # 16. Batch 8: Mundra (Kanthi / Gulf of Kutch Coast)
    {"city": "Mundra", "locality": "Bhadreshwar Precinct", "zone": "Kanthi / Gulf of Kutch Coast"},

    # 17. Batch 9: Mandvi - Town & Coastal Heritage (Kanthi / Gulf of Kutch Coast)
    {"city": "Mandvi", "locality": "Brahmapuri & Old Fort Wall Area", "zone": "Kanthi / Gulf of Kutch Coast"},
    {"city": "Mandvi", "locality": "Rukmavati Riverfront", "zone": "Kanthi / Gulf of Kutch Coast"},
    {"city": "Mandvi", "locality": "Layja Road & Shitla Mata Temple Area", "zone": "Kanthi / Gulf of Kutch Coast"},
    {"city": "Mandvi", "locality": "Vijay Vilas Palace Precinct", "zone": "Kanthi / Gulf of Kutch Coast"},

    # 18. Batch 10: Mandvi - Rural & Interior Belt (Kanthi / Gulf of Kutch Coast)
    {"city": "Mandvi", "locality": "Nagalpur", "zone": "Kanthi / Gulf of Kutch Coast"},
    {"city": "Mandvi", "locality": "Moti Rayan", "zone": "Kanthi / Gulf of Kutch Coast"},
    {"city": "Mandvi", "locality": "Bidada", "zone": "Kanthi / Gulf of Kutch Coast"},
    {"city": "Mandvi", "locality": "Gadhsisa", "zone": "Kanthi / Gulf of Kutch Coast"},

    # 19. Batch 11: Bhachau & Rapar (Wagad)
    {"city": "Bhachau", "locality": "Samakhiari (Samakhiali) Junction Area", "zone": "Wagad"},
    {"city": "Bhachau", "locality": "Lakadiya", "zone": "Wagad"},
    {"city": "Bhachau", "locality": "Adhoi", "zone": "Wagad"},
    {"city": "Bhachau", "locality": "Chobari", "zone": "Wagad"},
    {"city": "Rapar", "locality": "Adesar", "zone": "Wagad"},

    # 20. Batch 12: Nakhatrana & Lakhpat (Banni & Makpat / Northwestern Kutch)
    {"city": "Nakhatrana", "locality": "Chari-Dhand / Banni Fringe", "zone": "Banni / Makpat"},
    {"city": "Lakhpat", "locality": "Panandhro Mine & Power Corridor", "zone": "Makpat / Northwestern Kutch"},
]

# Targeted Tourism & Tour Guide keywords prioritized for Kutch
KUTCH_TOURISM_KEYWORDS = [
    "Tour Operators",
    "Travel Agency",
    "Tour Guides & Sightseeing",
    "Rann of Kutch Tour Organizers",
    "Travel Planners & Packages",
    "Car Rental & Taxi Service for Tourists",
    "Desert Safari & Tent Camp",
    "Resorts & Desert Camp Tour Desk",
    "Heritage & Cultural Tour Planners",
    "Holiday Booking Agents"
]


def get_raw_database():
    """Ensure database access across tenant contexts."""
    if db_instance.db is not None:
        return db_instance.db
    db = get_db()
    if hasattr(db, "_db"):
        return db._db
    return db


def get_today_midnight_utc(tz_name: Optional[str] = None, reset_time: Optional[str] = None) -> datetime:
    """Return the most recent daily reset boundary in UTC for the configured timezone and reset time."""
    tz = _resolve_timezone(tz_name)
    hour, minute = _parse_hhmm(reset_time, 0, 0)
    now_local = datetime.now(tz)
    reset_local = now_local.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if now_local < reset_local:
        reset_local -= timedelta(days=1)
    return reset_local.astimezone(timezone.utc)


def get_next_scheduled_run_ist(
    schedule_time: Optional[str] = None,
    tz_name: Optional[str] = None,
    now_ref: Optional[datetime] = None,
) -> datetime:
    """Calculate the next scheduled run datetime for the configured schedule_time and timezone."""
    tz = _resolve_timezone(tz_name)
    hour, minute = _parse_hhmm(schedule_time, 0, 0)
    now_local = (now_ref.astimezone(tz) if now_ref else datetime.now(tz))
    next_run = now_local.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if now_local >= next_run:
        next_run += timedelta(days=1)
    return next_run


STALE_RUN_MAX_RUNTIME = timedelta(hours=6)
STALE_RUN_HEARTBEAT_TIMEOUT = timedelta(minutes=30)
DEFAULT_AREA_TIMEOUT_MINUTES = 30


def is_run_stale(run_doc: Dict[str, Any], now_utc: Optional[datetime] = None) -> bool:
    """Return True only if a RUNNING job has exceeded max runtime or stopped sending heartbeats."""
    if now_utc is None:
        now_utc = datetime.now(timezone.utc)
    run_start = run_doc.get("started_at") or now_utc
    if run_start.tzinfo is None:
        run_start = run_start.replace(tzinfo=timezone.utc)
    last_hb = run_doc.get("last_heartbeat") or run_start
    if last_hb.tzinfo is None:
        last_hb = last_hb.replace(tzinfo=timezone.utc)
    return (now_utc - run_start) > STALE_RUN_MAX_RUNTIME or (now_utc - last_hb) > STALE_RUN_HEARTBEAT_TIMEOUT


def _get_run_completion_state(total_collected: int, target: int) -> Dict[str, Any]:
    remaining = max(target - total_collected, 0)
    target_reached = remaining == 0
    return {
        "status": "COMPLETED" if target_reached else "PARTIALLY_COMPLETED",
        "completion_reason": "TARGET_REACHED" if target_reached else "TARGET_NOT_REACHED",
        "target_reached": target_reached,
        "target_not_reached": not target_reached,
        "remaining_leads": remaining,
        "error_message": None,
    }


def _dedupe_area_candidates(
    areas: List[Dict[str, Any]],
    default_city: str,
    default_state: str,
    default_country: str,
) -> List[Dict[str, Any]]:
    unique_areas: List[Dict[str, Any]] = []
    seen = set()
    for area in areas:
        name = str(area.get("name") or area.get("locality") or "").strip()
        city = str(area.get("city") or default_city).strip()
        if not name or not city:
            continue
        key = (name.casefold(), city.casefold())
        if key in seen:
            continue
        seen.add(key)
        unique_areas.append({
            **area,
            "name": name,
            "city": city,
            "state": area.get("state") or default_state,
            "country": area.get("country") or default_country,
        })
    return unique_areas


def has_auto_leadfinder_user_access(user: Optional[Dict[str, Any]], clean_email: str) -> bool:
    """Consistent access check matching API layer (Admin/SuperAdmin/Superuser, explicit access, or default target user)."""
    is_kutch_target = (clean_email or "").strip().lower() == TARGET_USER_EMAIL.lower()
    if not user:
        return is_kutch_target
    role = (user.get("role") or "").strip().upper()
    if role in ("ADMIN", "SUPER_ADMIN") or user.get("is_superuser") is True or user.get("is_platform_admin") is True:
        return True
    access_flag = user.get("auto_leadfinder_access")
    if access_flag is True:
        return True
    if is_kutch_target and access_flag is not False:
        return True
    return False


async def get_target_user(user_email: Optional[str] = None, db = None) -> Optional[Dict[str, Any]]:
    """Look up user from database by email (defaults to TARGET_USER_EMAIL)."""
    if db is None:
        db = get_raw_database()
    if db is None:
        return None
    target_email = (user_email or TARGET_USER_EMAIL).strip()
    user = await db["users"].find_one({"email": {"$regex": f"^{re.escape(target_email)}$", "$options": "i"}})
    return user


async def get_or_create_settings(user_email: Optional[str] = None, db = None) -> Dict[str, Any]:
    """
    Retrieve or initialize isolated Auto LeadFinder settings for a specific user.
    - kutchtourguide@gmail.com: keeps existing predefined/fixed configuration and "Travel Agency" keyword.
    - Normal users: initialized fresh with NO hardcoded city, keywords, or preferences.
    """
    if db is None:
        db = get_raw_database()
    if db is None:
        raise RuntimeError("Database connection unavailable")

    clean_email = (user_email or TARGET_USER_EMAIL).strip().lower()
    user = await get_target_user(user_email=clean_email, db=db)
    user_id = str(user["_id"]) if user else None

    settings = await db["auto_leadfinder_settings"].find_one(
        {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}}
    )

    is_kutch_target = clean_email == TARGET_USER_EMAIL.lower()

    if not settings:
        if is_kutch_target:
            # Kutchtourguide: Keep its existing predefined/fixed configuration exactly as it is
            default_doc = {
                "user_email": TARGET_USER_EMAIL,
                "user_id": user_id,
                "is_configured": True,
                "is_active": True,
                "daily_limit": 500,
                "priority_region": "Kutch City & District",
                "country": "India",
                "country_code": "IN",
                "state": "Gujarat",
                "state_code": "GJ",
                "city": "Kutch district",
                "district": "Kachchh",
                "location_mode": "kutch_systematic",
                "target_cities": [
                    {"country": "India", "country_code": "IN", "state": "Gujarat", "state_code": "GJ", "city": "Kutch district"}
                ],
                "current_locality_index": 0,
                "current_area_index": 0,
                "covered_localities": [],
                "industry_keywords": ["Travel Agency"],
                "keyword": "Travel Agency",
                "niche": "Tourism & Travel Agency",
                "category": "Travel & Tourism",
                "assigned_user_id": user_id,
                "assigned_user_email": TARGET_USER_EMAIL,
                "default_visibility": "visible",
                "timezone": "Asia/Kolkata",
                "schedule_time": "00:00",
                "last_run_at": None,
                "created_at": datetime.now(timezone.utc),
                "updated_at": datetime.now(timezone.utc),
            }
        else:
            # Normal Users: completely dynamic, unconfigured initially, NO hardcoded city or keywords
            default_doc = {
                "user_email": clean_email,
                "user_id": user_id,
                "is_configured": False,
                "is_active": True,
                "daily_limit": 500,
                "priority_region": "",
                "country": "",
                "country_code": "",
                "state": "",
                "state_code": "",
                "city": "",
                "district": "",
                "location_mode": "custom_city",
                "target_cities": [],
                "current_locality_index": 0,
                "current_area_index": 0,
                "discovered_areas": [],
                "discovered_pincodes": [],
                "industry_keywords": [],
                "keyword": "",
                "niche": "",
                "category": "",
                "assigned_user_id": user_id,
                "assigned_user_email": clean_email,
                "default_visibility": "visible",
                "timezone": "Asia/Kolkata",
                "schedule_time": "00:00",
                "last_run_at": None,
                "created_at": datetime.now(timezone.utc),
                "updated_at": datetime.now(timezone.utc),
            }
        res = await db["auto_leadfinder_settings"].insert_one(default_doc)
        default_doc["_id"] = str(res.inserted_id)
        return default_doc

    # Backfill sync for existing documents
    needs_sync = {}
    if not settings.get("user_id") and user_id:
        needs_sync["user_id"] = user_id
        needs_sync["assigned_user_id"] = user_id
    if not settings.get("assigned_user_email"):
        needs_sync["assigned_user_email"] = clean_email

    if is_kutch_target:
        needs_sync["is_configured"] = True
        if not settings.get("keyword") and not settings.get("industry_keywords"):
            needs_sync["industry_keywords"] = ["Travel Agency"]
            needs_sync["keyword"] = "Travel Agency"
    else:
        # For normal users: only scrub if they inherited legacy Kutch systematic defaults
        if settings.get("priority_region") == "Kutch City & District" and settings.get("location_mode") == "kutch_systematic":
            needs_sync["city"] = ""
            needs_sync["state"] = ""
            needs_sync["district"] = ""
            needs_sync["priority_region"] = ""
            needs_sync["discovered_areas"] = []
            needs_sync["discovered_pincodes"] = []
            needs_sync["location_mode"] = "custom_city"
            needs_sync["keyword"] = ""
            needs_sync["industry_keywords"] = []
            needs_sync["is_configured"] = False
        else:
            # Determine is_configured for normal users
            current_city = needs_sync.get("city", settings.get("city", ""))
            current_kw = needs_sync.get("keyword", settings.get("keyword", ""))
            has_city = bool(current_city and str(current_city).strip())
            has_kw = bool(current_kw and str(current_kw).strip())
            needs_sync["is_configured"] = bool(has_city and has_kw)

    if needs_sync:
        settings.update(needs_sync)
        await db["auto_leadfinder_settings"].update_one(
            {"_id": settings["_id"]},
            {"$set": needs_sync}
        )

    settings["_id"] = str(settings["_id"])
    return settings


async def update_settings(payload: Dict[str, Any], user_email: Optional[str] = None, db = None) -> Dict[str, Any]:
    """Update settings for a specific user account in an isolated manner."""
    if db is None:
        db = get_raw_database()
    if db is None:
        raise RuntimeError("Database connection unavailable")

    clean_email = (user_email or payload.get("assigned_user_email") or TARGET_USER_EMAIL).strip().lower()
    await get_or_create_settings(user_email=clean_email, db=db)
    update_data: Dict[str, Any] = {"updated_at": datetime.now(timezone.utc)}

    if "is_configured" in payload and payload["is_configured"] is not None:
        update_data["is_configured"] = bool(payload["is_configured"])

    if "is_active" in payload and payload["is_active"] is not None:
        update_data["is_active"] = bool(payload["is_active"])
        if update_data["is_active"]:
            update_data["schedules_cleared"] = False

    if "daily_limit" in payload and payload["daily_limit"] is not None:
        try:
            val = int(payload["daily_limit"])
            if val > 0:
                update_data["daily_limit"] = min(max(val, 1), 5000)
        except (ValueError, TypeError):
            pass

    if "schedule_time" in payload and payload["schedule_time"]:
        h, m = _parse_hhmm(str(payload["schedule_time"]), 0, 0)
        update_data["schedule_time"] = f"{h:02d}:{m:02d}"
    if "timezone" in payload and payload["timezone"]:
        tz_str = str(payload["timezone"]).strip()
        try:
            zoneinfo.ZoneInfo(tz_str)
            update_data["timezone"] = tz_str
        except Exception:
            pass
    if "daily_reset_time" in payload and payload["daily_reset_time"]:
        rh, rm = _parse_hhmm(str(payload["daily_reset_time"]), 0, 0)
        update_data["daily_reset_time"] = f"{rh:02d}:{rm:02d}"
    if "area_batch_limit" in payload and payload["area_batch_limit"] is not None:
        try:
            update_data["area_batch_limit"] = min(max(int(payload["area_batch_limit"]), 10), 500)
        except (ValueError, TypeError):
            pass
    if "area_retry_attempts" in payload and payload["area_retry_attempts"] is not None:
        try:
            update_data["area_retry_attempts"] = min(max(int(payload["area_retry_attempts"]), 0), 5)
        except (ValueError, TypeError):
            pass
    if "area_retry_delay_seconds" in payload and payload["area_retry_delay_seconds"] is not None:
        try:
            update_data["area_retry_delay_seconds"] = min(max(int(payload["area_retry_delay_seconds"]), 0), 120)
        except (ValueError, TypeError):
            pass
    if "area_execution_delay_seconds" in payload and payload["area_execution_delay_seconds"] is not None:
        try:
            update_data["area_execution_delay_seconds"] = min(max(int(payload["area_execution_delay_seconds"]), 0), 300)
        except (ValueError, TypeError):
            pass
    if "max_areas_per_run" in payload:
        if payload["max_areas_per_run"] is None:
            update_data["max_areas_per_run"] = None
        else:
            try:
                update_data["max_areas_per_run"] = min(max(int(payload["max_areas_per_run"]), 1), 500)
            except (ValueError, TypeError):
                pass
    if "area_cooldown_days" in payload and payload["area_cooldown_days"] is not None:
        try:
            update_data["area_cooldown_days"] = min(max(int(payload["area_cooldown_days"]), 0), 90)
        except (ValueError, TypeError):
            pass
    if "auto_send_eas_mode" in payload and payload["auto_send_eas_mode"] is not None:
        mode = str(payload["auto_send_eas_mode"]).strip().lower()
        if mode not in ("disabled", "after_completion", "custom_time"):
            mode = "disabled"
        update_data["auto_send_eas_mode"] = mode
        update_data["auto_send_eas"] = (mode == "after_completion")
    elif "auto_send_eas" in payload and payload["auto_send_eas"] is not None:
        enabled = bool(payload["auto_send_eas"])
        update_data["auto_send_eas"] = enabled
        update_data["auto_send_eas_mode"] = "after_completion" if enabled else "disabled"

    if "auto_send_eas_time" in payload and payload["auto_send_eas_time"]:
        update_data["auto_send_eas_time"] = str(payload["auto_send_eas_time"]).strip()

    if "country" in payload and payload["country"]:
        update_data["country"] = str(payload["country"]).strip()
    if "country_code" in payload and payload["country_code"]:
        update_data["country_code"] = str(payload["country_code"]).strip()
    if "state" in payload and payload["state"]:
        update_data["state"] = str(payload["state"]).strip()
    if "state_code" in payload and payload["state_code"]:
        update_data["state_code"] = str(payload["state_code"]).strip()
    if "city" in payload and payload["city"]:
        clean_city = str(payload["city"]).strip()
        if clean_city.lower().endswith(" district"):
            clean_city = clean_city[:-9].strip()
        update_data["city"] = clean_city
        update_data["priority_region"] = f"{clean_city} Priority Coverage"
    if "district" in payload and payload["district"]:
        update_data["district"] = str(payload["district"]).strip()
    if "location_mode" in payload and payload["location_mode"]:
        update_data["location_mode"] = str(payload["location_mode"]).strip()

    if "niche" in payload and payload["niche"]:
        update_data["niche"] = str(payload["niche"]).strip()
    if "category" in payload and payload["category"]:
        update_data["category"] = str(payload["category"]).strip()

    if "target_cities" in payload and isinstance(payload["target_cities"], list):
        update_data["target_cities"] = payload["target_cities"]

    if "discovered_areas" in payload and isinstance(payload["discovered_areas"], list):
        update_data["discovered_areas"] = payload["discovered_areas"]
    if "discovered_pincodes" in payload and isinstance(payload["discovered_pincodes"], list):
        update_data["discovered_pincodes"] = payload["discovered_pincodes"]
    if "gemini_raw_response" in payload and payload["gemini_raw_response"] is not None:
        update_data["gemini_raw_response"] = str(payload["gemini_raw_response"])
    if "last_discovery_source" in payload and payload["last_discovery_source"]:
        update_data["last_discovery_source"] = str(payload["last_discovery_source"]).strip()
    if "current_area_index" in payload and payload["current_area_index"] is not None:
        try:
            update_data["current_area_index"] = max(0, int(payload["current_area_index"]))
        except (ValueError, TypeError):
            pass

    if "current_locality_index" in payload and payload["current_locality_index"] is not None:
        try:
            update_data["current_locality_index"] = max(0, int(payload["current_locality_index"]))
        except (ValueError, TypeError):
            pass

    if "assigned_user_id" in payload:
        update_data["assigned_user_id"] = str(payload["assigned_user_id"]).strip() if payload["assigned_user_id"] else None
    if "assigned_user_email" in payload:
        update_data["assigned_user_email"] = str(payload["assigned_user_email"]).strip() if payload["assigned_user_email"] else None
    if "default_visibility" in payload and payload["default_visibility"]:
        update_data["default_visibility"] = str(payload["default_visibility"]).strip().lower()

    # Dynamic keywords & niche handling: preserve multi-keyword list when provided
    cleaned_kws = (
        [str(k).strip() for k in payload["industry_keywords"] if str(k).strip()]
        if ("industry_keywords" in payload and isinstance(payload["industry_keywords"], list))
        else []
    )
    if cleaned_kws:
        update_data["industry_keywords"] = cleaned_kws
        update_data["keyword"] = cleaned_kws[0]
    elif "keyword" in payload and payload["keyword"]:
        kw = str(payload["keyword"]).strip()
        if kw:
            update_data["industry_keywords"] = [kw]
            update_data["keyword"] = kw

    # Auto-mark as configured if city and keyword are present
    if update_data.get("city") and (update_data.get("keyword") or update_data.get("industry_keywords")):
        update_data["is_configured"] = True

    await db["auto_leadfinder_settings"].update_one(
        {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
        {"$set": update_data}
    )

    return await get_or_create_settings(user_email=clean_email, db=db)


async def delete_user_schedules(user_email: str, db = None) -> Dict[str, Any]:
    """
    Delete all schedules and execution runs belonging to the currently selected user only.
    Must NOT delete schedules belonging to other users.
    Scoped strictly to the user's ID/email.
    """
    if db is None:
        db = get_raw_database()
    if db is None:
        raise RuntimeError("Database unavailable")

    clean_email = user_email.strip().lower()
    await get_or_create_settings(user_email=clean_email, db=db)
    user = await get_target_user(user_email=clean_email, db=db)
    user_id = str(user["_id"]) if user else None

    # Deletion query strictly scoped to this user only
    del_filters = [
        {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}}
    ]
    if user_id:
        del_filters.append({"user_id": user_id})

    # Stop any currently running jobs for this user before deleting
    running_docs = await db["auto_leadfinder_runs"].find({"$or": del_filters, "status": "RUNNING"}).to_list(length=50)
    if running_docs:
        from app.services.search_engine.stop import stop_registry
        from app.services.search_engine.api import search_api
        for rdoc in running_docs:
            _stopped_runs.add(str(rdoc["_id"]))
            if rdoc.get("active_job_id"):
                active_jid = str(rdoc["active_job_id"])
                stop_registry.request_stop(active_jid)
                try:
                    await search_api.stop_job(active_jid)
                except Exception as stop_err:
                    logger.warning(f"[AUTO_LEADFINDER] Failed stopping search job {active_jid} during delete_all: {stop_err}")

    del_result = await db["auto_leadfinder_runs"].delete_many({"$or": del_filters})

    # Pause automation and mark schedules_cleared for this user only so upcoming
    # schedules are not immediately regenerated on next poll.
    await db["auto_leadfinder_settings"].update_one(
        {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
        {"$set": {
            "is_active": False,
            "is_running": False,
            "active_run_id": None,
            "schedules_cleared": True,
            "current_area_index": 0,
            "current_locality_index": 0,
            "skipped_schedule_dates": [],
            "completed_areas": [],
            "last_run_at": None,
            "updated_at": datetime.now(timezone.utc)
        }}
    )

    try:
        from app.main import scheduler
        from app.services.scheduled_tasks_service import schedule_auto_leadfinder_job
        schedule_auto_leadfinder_job(scheduler, user_email=clean_email, is_active=False)
    except Exception as sched_rm_err:
        logger.warning(f"[AUTO_LEADFINDER] Failed removing Auto LeadFinder scheduler job for {clean_email}: {sched_rm_err}")

    if user_id:
        await db["eas_schedules"].delete_one({"user_id": user_id})
        try:
            from app.main import scheduler
            from app.api.routes.easyadserver import remove_eas_jobs
            remove_eas_jobs(scheduler, user_id=user_id)
        except Exception as eas_rm_err:
            logger.warning(f"[AUTO_LEADFINDER] Failed removing EAS jobs for {clean_email}: {eas_rm_err}")

    logger.info(f"[AUTO_LEADFINDER] Deleted {del_result.deleted_count} schedules/runs for user {clean_email}")
    return {
        "deleted_count": del_result.deleted_count,
        "user_email": clean_email
    }


async def delete_selected_schedules(
    user_email: str,
    schedule_ids: List[str],
    scheduled_dates: Optional[List[str]] = None,
    areas: Optional[List[Dict[str, Optional[str]]]] = None,
    db = None,
) -> Dict[str, Any]:
    """
    Delete specific selected schedules/runs belonging strictly to the target user.
    - ObjectId IDs delete matching documents from auto_leadfinder_runs.
    - Upcoming schedule areas (`areas`) add (area_name, city) to `skipped_schedule_areas`
      so the deleted area is removed from the queue and remaining areas shift forward dynamically.
    - Legacy upcoming schedule IDs without `areas` fall back to `skipped_schedule_dates`.
    """
    if db is None:
        db = get_raw_database()
    if db is None:
        raise RuntimeError("Database unavailable")

    clean_email = user_email.strip().lower()
    user = await get_target_user(user_email=clean_email, db=db)
    user_id = str(user["_id"]) if user else None

    run_object_ids: List[ObjectId] = []
    dates_to_skip: set[str] = set()
    areas_to_skip: List[Dict[str, str]] = []
    seen_area_keys: set[tuple[str, str]] = set()

    for raw_area in (areas or []):
        if not isinstance(raw_area, dict):
            continue
        nm = str(raw_area.get("area_name") or raw_area.get("name") or "").strip()
        ct = str(raw_area.get("city") or "").strip()
        if nm:
            key = (nm.casefold(), ct.casefold())
            if key not in seen_area_keys:
                seen_area_keys.add(key)
                areas_to_skip.append({"name": nm, "city": ct})

    for raw_d in (scheduled_dates or []):
        d_str = str(raw_d or "").strip()
        if re.match(r"^\d{4}-\d{2}-\d{2}$", d_str):
            dates_to_skip.add(d_str)

    for raw_id in (schedule_ids or []):
        sid = str(raw_id or "").strip()
        if not sid:
            continue
        if sid.startswith("upcoming_"):
            # Only skip the date if no area_name was provided (legacy fallback)
            if not areas_to_skip:
                maybe_date = sid[len("upcoming_"):]
                if re.match(r"^\d{4}-\d{2}-\d{2}$", maybe_date):
                    dates_to_skip.add(maybe_date)
        elif ObjectId.is_valid(sid):
            run_object_ids.append(ObjectId(sid))

    deleted_runs_count = 0
    if run_object_ids:
        user_scope: List[Dict[str, Any]] = [
            {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}}
        ]
        if user_id:
            user_scope.append({"user_id": user_id})

        # Stop any running jobs being deleted
        running_docs = await db["auto_leadfinder_runs"].find({
            "_id": {"$in": run_object_ids},
            "$or": user_scope,
            "status": "RUNNING",
        }).to_list(length=50)
        if running_docs:
            from app.services.search_engine.stop import stop_registry
            for rdoc in running_docs:
                _stopped_runs.add(str(rdoc["_id"]))
                if rdoc.get("active_job_id"):
                    stop_registry.request_stop(str(rdoc["active_job_id"]))

        del_res = await db["auto_leadfinder_runs"].delete_many({
            "_id": {"$in": run_object_ids},
            "$or": user_scope,
        })
        deleted_runs_count = del_res.deleted_count

        # If the user's active_run_id was deleted, clear running flags
        settings = await db["auto_leadfinder_settings"].find_one(
            {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}}
        )
        if settings and settings.get("active_run_id") in {str(oid) for oid in run_object_ids}:
            await db["auto_leadfinder_settings"].update_one(
                {"_id": settings["_id"]},
                {"$set": {"is_running": False, "active_run_id": None, "updated_at": datetime.now(timezone.utc)}},
            )

    if dates_to_skip or areas_to_skip:
        await get_or_create_settings(user_email=clean_email, db=db)
        add_to_set_ops: Dict[str, Any] = {}
        if dates_to_skip:
            add_to_set_ops["skipped_schedule_dates"] = {"$each": sorted(dates_to_skip)}
        if areas_to_skip:
            add_to_set_ops["skipped_schedule_areas"] = {"$each": areas_to_skip}
        set_ops: Dict[str, Any] = {"updated_at": datetime.now(timezone.utc)}
        if areas_to_skip and not dates_to_skip:
            # Clear legacy date gaps so remaining areas shift immediately to the next upcoming slot
            set_ops["skipped_schedule_dates"] = []
        update_doc: Dict[str, Any] = {"$set": set_ops}
        if add_to_set_ops:
            update_doc["$addToSet"] = add_to_set_ops
        await db["auto_leadfinder_settings"].update_one(
            {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
            update_doc,
        )

    total_removed = deleted_runs_count + len(dates_to_skip) + len(areas_to_skip)
    logger.info(
        f"[AUTO_LEADFINDER] Selective delete for {clean_email}: "
        f"{deleted_runs_count} run(s) deleted, {len(areas_to_skip)} area(s) skipped, {len(dates_to_skip)} date(s) skipped."
    )
    return {
        "deleted_runs": deleted_runs_count,
        "skipped_areas": areas_to_skip,
        "skipped_dates": sorted(dates_to_skip),
        "deleted_count": total_removed,
        "user_email": clean_email,
    }


async def stop_running_schedule(
    user_email: str,
    run_id: Optional[str] = None,
    db = None,
) -> Dict[str, Any]:
    """Stop an active RUNNING Auto LeadFinder run for the target user immediately."""
    if db is None:
        db = get_raw_database()
    if db is None:
        raise RuntimeError("Database unavailable")

    clean_email = user_email.strip().lower()
    query: Dict[str, Any] = {
        "user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"},
        "status": "RUNNING",
    }
    if run_id and ObjectId.is_valid(run_id):
        query["_id"] = ObjectId(run_id)

    running_docs = await db["auto_leadfinder_runs"].find(query).to_list(length=20)
    from app.services.search_engine.stop import stop_registry

    stopped_ids: List[str] = []
    now_utc = datetime.now(timezone.utc)
    for rdoc in running_docs:
        rid_str = str(rdoc["_id"])
        _stopped_runs.add(rid_str)
        stopped_ids.append(rid_str)
        if rdoc.get("active_job_id"):
            active_jid = str(rdoc["active_job_id"])
            stop_registry.request_stop(active_jid)
            try:
                from app.services.search_engine.api import search_api
                await search_api.stop_job(active_jid)
            except Exception:
                pass

        # Also stop ANY search_jobs linked to this campaign or active Auto LeadFinder jobs for this user
        # so Search History never leaves an area job stuck in Processing/Running.
        try:
            from app.services.search_engine.api import search_api
            active_statuses = ["RUNNING", "QUEUED", "PENDING", "PROCESSING"]
            sj_cursor = db["search_jobs"].find(
                {
                    "status": {"$in": active_statuses},
                    "$or": [
                        {"campaign_id": rid_str},
                        {"is_auto_lead": True, "user_id": rdoc.get("user_id")} if rdoc.get("user_id") else {"campaign_id": rid_str},
                    ],
                },
                {"_id": 1},
            )
            linked_jobs = await sj_cursor.to_list(length=50)
            for sj in linked_jobs:
                sj_id = str(sj["_id"])
                stop_registry.request_stop(sj_id)
                try:
                    await search_api.stop_job(sj_id)
                except Exception:
                    await db["search_jobs"].update_one(
                        {"_id": sj["_id"], "status": {"$in": active_statuses}},
                        {"$set": {"status": "STOPPED", "completed_at": now_utc, "updated_at": now_utc}},
                    )
        except Exception as sj_stop_err:
            logger.warning(f"[AUTO_LEADFINDER] Failed stopping linked search_jobs for run {rid_str}: {sj_stop_err}")

        await db["auto_leadfinder_runs"].update_one(
            {"_id": rdoc["_id"]},
            {"$set": {
                "status": "CANCELLED",
                "completed_at": now_utc,
                "error_message": "Stopped by user",
            }},
        )

    await db["auto_leadfinder_settings"].update_one(
        {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
        {"$set": {"is_running": False, "active_run_id": None, "updated_at": now_utc}},
    )

    logger.info(f"[AUTO_LEADFINDER] Stopped {len(stopped_ids)} running schedule(s) for {clean_email}: {stopped_ids}")
    return {
        "stopped_count": len(stopped_ids),
        "stopped_run_ids": stopped_ids,
        "user_email": clean_email,
    }


async def restore_user_schedules(
    user_email: str,
    restore_skipped_dates: bool = True,
    reset_completed_areas: bool = False,
    db = None,
) -> Dict[str, Any]:
    """Restore skipped upcoming schedule dates and/or reset completed areas without deleting run history."""
    if db is None:
        db = get_raw_database()
    if db is None:
        raise RuntimeError("Database unavailable")

    clean_email = user_email.strip().lower()
    settings_doc = await get_or_create_settings(user_email=clean_email, db=db)
    update_fields: Dict[str, Any] = {
        "updated_at": datetime.now(timezone.utc),
        "schedules_cleared": False,
        "is_active": True,
    }
    if restore_skipped_dates:
        update_fields["skipped_schedule_dates"] = []
        update_fields["skipped_schedule_areas"] = []
    if reset_completed_areas:
        update_fields["completed_areas"] = []
        update_fields["current_area_index"] = 0

    await db["auto_leadfinder_settings"].update_one(
        {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
        {"$set": update_fields},
    )

    try:
        from app.main import scheduler
        from app.services.scheduled_tasks_service import schedule_auto_leadfinder_job
        schedule_auto_leadfinder_job(
            scheduler,
            user_email=clean_email,
            schedule_time=settings_doc.get("schedule_time") or "00:00",
            is_active=True,
            tz_name=settings_doc.get("timezone") or "Asia/Kolkata",
        )
    except Exception as sched_err:
        logger.warning(f"[AUTO_LEADFINDER] Failed restoring scheduler job for {clean_email}: {sched_err}")
    logger.info(
        f"[AUTO_LEADFINDER] Restored schedules for {clean_email} "
        f"(skipped_dates={restore_skipped_dates}, completed_areas={reset_completed_areas})"
    )
    return {
        "user_email": clean_email,
        "restored_skipped_dates": restore_skipped_dates,
        "reset_completed_areas": reset_completed_areas,
    }


async def get_kpi_stats(user_email: Optional[str] = None, db = None) -> Dict[str, Any]:
    """Compute KPI metrics, coverage progress, status, and stats for a specific user."""
    if db is None:
        db = get_raw_database()
    if db is None:
        raise RuntimeError("Database connection unavailable")

    clean_email = (user_email or TARGET_USER_EMAIL).strip().lower()
    settings = await get_or_create_settings(user_email=clean_email, db=db)
    user = await get_target_user(user_email=clean_email, db=db)
    user_id = str(user["_id"]) if user else None

    user_tz = settings.get("timezone") or "Asia/Kolkata"
    daily_reset_time = settings.get("daily_reset_time") or "00:00"
    sched_time = settings.get("schedule_time") or "00:00"
    today_midnight_utc = get_today_midnight_utc(tz_name=user_tz, reset_time=daily_reset_time)

    total_leads_collected = 0
    today_leads_collected = 0

    lead_source_or = [
        {"source": "auto_leadfinder"},
        {"requested_provider": "Auto LeadFinder"},
        {"is_auto_lead": True}
    ]

    user_match_filters = [
        {"assigned_user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}}
    ]
    if user_id:
        user_match_filters.append({"user_id": user_id})
        user_match_filters.append({"assigned_to": user_id})

    total_leads_collected = await db["leads"].count_documents({
        "$or": user_match_filters,
        "$and": [{"$or": lead_source_or}]
    })

    today_leads_collected = await db["leads"].count_documents({
        "created_at": {"$gte": today_midnight_utc},
        "$or": user_match_filters,
        "$and": [{"$or": lead_source_or}]
    })

    # Active run check & stale cleanup
    active_run = await db["auto_leadfinder_runs"].find_one({
        "status": "RUNNING",
        "user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}
    })

    now_utc = datetime.now(timezone.utc)
    if active_run:
        run_start = active_run.get("started_at") or now_utc
        if run_start.tzinfo is None:
            run_start = run_start.replace(tzinfo=timezone.utc)
        
        last_hb = active_run.get("last_heartbeat") or run_start
        if last_hb.tzinfo is None:
            last_hb = last_hb.replace(tzinfo=timezone.utc)

        # Stale run cleanup: ONLY if running for more than 6 hours or no heartbeat for 30 mins
        if is_run_stale(active_run, now_utc):
            run_target = active_run.get("target_for_this_run") or active_run.get("daily_limit_target") or settings.get("daily_limit", 500)
            completion_state = _get_run_completion_state(active_run.get("total_collected", 0), run_target)
            await db["auto_leadfinder_runs"].update_one(
                {"_id": active_run["_id"]},
                {"$set": {**completion_state, "completed_at": now_utc}}
            )
            await db["auto_leadfinder_settings"].update_one(
                {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                {"$set": {"is_running": False, "active_run_id": None}}
            )
            is_running = False
        else:
            is_running = True
            active_job_id = active_run.get("active_job_id")
            if active_job_id:
                job_cnt = await db["leads"].count_documents({"source_job_id": active_job_id})
                live_run_total = max(active_run.get("total_collected", 0), active_run.get("batch_base_collected", 0) + job_cnt)
                today_leads_collected = max(today_leads_collected, live_run_total)
    else:
        is_running = False

    latest_run = await db["auto_leadfinder_runs"].find(
        {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}}
    ).sort("started_at", -1).limit(1).to_list(1)

    last_run_data = None
    if latest_run:
        lr = latest_run[0]
        lr["_id"] = str(lr["_id"])
        last_run_data = lr

    next_run_ist = get_next_scheduled_run_ist(schedule_time=sched_time, tz_name=user_tz)
    curr_idx = settings.get("current_locality_index", 0) % len(KUTCH_LOCALITIES_CATALOG)
    current_locality = KUTCH_LOCALITIES_CATALOG[curr_idx]

    is_kutch_target = clean_email == TARGET_USER_EMAIL.lower()
    is_configured = settings.get("is_configured", True if is_kutch_target else False)

    effective_keywords = (settings.get("industry_keywords") or [settings.get("keyword") or ""]) if (settings.get("keyword") or settings.get("industry_keywords")) else (["Travel Agency"] if is_kutch_target else [""])
    keyword_str = settings.get("keyword") or (effective_keywords[0] if effective_keywords and effective_keywords[0] else ("Travel Agency" if is_kutch_target else ""))

    user_display_name = user.get("full_name") or clean_email if user else clean_email

    user_access = has_auto_leadfinder_user_access(user, clean_email)

    effective_is_active = bool(settings.get("is_active", True)) and user_access
    easyadserver_access = bool(user.get("easyadserver_access", False)) if user else False

    if not easyadserver_access:
        eas_mode = "disabled"
        eas_time = settings.get("auto_send_eas_time") or "18:00"
    else:
        eas_mode = settings.get("auto_send_eas_mode")
        eas_time = settings.get("auto_send_eas_time") or "18:00"
        if not eas_mode:
            if user_id:
                eas_doc = await db["eas_schedules"].find_one({"user_id": user_id})
                if eas_doc and eas_doc.get("is_active") and eas_doc.get("schedule_time"):
                    eas_mode = "custom_time"
                    eas_time = eas_doc["schedule_time"]
            if not eas_mode:
                eas_mode = "after_completion" if settings.get("auto_send_eas") else "disabled"

    effective_daily_limit = int(settings.get("daily_limit", 500) or 500)
    remaining_daily_target = max(effective_daily_limit - today_leads_collected, 0)
    target_completion_pct = (
        min(100.0, round((today_leads_collected / effective_daily_limit) * 100, 1))
        if effective_daily_limit > 0
        else 0.0
    )

    ref_run = active_run or last_run_data
    ref_queue: List[Dict[str, Any]] = []
    if ref_run:
        ref_queue = list(ref_run.get("area_queue_items") or ref_run.get("localities_processed") or [])

    ref_status = str((ref_run or {}).get("status") or "").upper()
    target_done_now = (not is_running) and (
        (effective_daily_limit > 0 and remaining_daily_target == 0)
        or ref_status == "COMPLETED"
        or bool((ref_run or {}).get("target_reached"))
    )

    areas_scheduled = len(ref_queue)
    areas_completed = sum(
        1 for a in ref_queue
        if str(a.get("status") or "").lower() in ("completed", "partially completed", "partial")
    )
    areas_running = (
        0
        if not is_running
        else sum(1 for a in ref_queue if str(a.get("status") or "").lower() == "running")
    )
    areas_failed = sum(1 for a in ref_queue if str(a.get("status") or "").lower() == "failed")
    areas_no_results = sum(
        1 for a in ref_queue
        if str(a.get("status") or "").lower() in ("no results", "zero_leads", "skipped", "skipped (target reached)")
    )
    areas_remaining = (
        0
        if target_done_now
        else sum(
            1 for a in ref_queue
            if str(a.get("status") or "").lower() in ("pending", "scheduled", "running")
        )
    )
    display_area_rows: List[Dict[str, Any]] = []
    for item in ref_queue:
        row_copy = dict(item)
        if target_done_now and str(row_copy.get("status") or "").lower() in ("pending", "scheduled", "running"):
            row_copy["status"] = "Skipped (Target Reached)"
        display_area_rows.append(row_copy)
    duplicates_excluded_today = int((ref_run or {}).get("duplicates_filtered") or 0)

    return {
        "user_email": clean_email,
        "user_name": user_display_name,
        "is_configured": is_configured,
        "is_active": effective_is_active,
        "easyadserver_access": easyadserver_access,
        "daily_limit": effective_daily_limit,
        "schedule_time": sched_time,
        "timezone": user_tz,
        "daily_reset_time": daily_reset_time,
        "area_batch_limit": settings.get("area_batch_limit", 500),
        "area_retry_attempts": settings.get("area_retry_attempts", 2),
        "area_retry_delay_seconds": settings.get("area_retry_delay_seconds", 5),
        "area_execution_delay_seconds": settings.get("area_execution_delay_seconds", 0),
        "max_areas_per_run": settings.get("max_areas_per_run"),
        "area_cooldown_days": settings.get("area_cooldown_days", 7),
        "auto_send_eas": bool(settings.get("auto_send_eas", False)) and easyadserver_access,
        "auto_send_eas_mode": eas_mode,
        "auto_send_eas_time": eas_time,
        "priority_region": settings.get("priority_region") or ("Kutch City & District" if is_kutch_target else ""),
        "country": settings.get("country", "India" if is_kutch_target else ""),
        "country_code": settings.get("country_code", "IN" if is_kutch_target else ""),
        "state": settings.get("state", "Gujarat" if is_kutch_target else ""),
        "state_code": settings.get("state_code", "GJ" if is_kutch_target else ""),
        "city": settings.get("city", "Kutch district" if is_kutch_target else ""),
        "district": settings.get("district", "Kachchh" if is_kutch_target else ""),
        "niche": settings.get("niche", "Tourism & Travel Agency" if is_kutch_target else ""),
        "category": settings.get("category", "Travel & Tourism" if is_kutch_target else ""),
        "location_mode": settings.get("location_mode", "kutch_systematic" if is_kutch_target else "custom_city"),
        "target_cities": settings.get("target_cities", []),
        "discovered_areas": settings.get("discovered_areas", []),
        "discovered_pincodes": settings.get("discovered_pincodes", []),
        "gemini_raw_response": settings.get("gemini_raw_response", ""),
        "last_discovery_source": settings.get("last_discovery_source", ""),
        "current_area_index": settings.get("current_area_index", 0),
        "current_locality_index": curr_idx,
        "current_locality_name": f"{current_locality['locality']}, {current_locality['city']}" if is_kutch_target else (settings.get("city") or "Pending Setup"),
        "total_kutch_localities": len(KUTCH_LOCALITIES_CATALOG),
        "kutch_localities_catalog": KUTCH_LOCALITIES_CATALOG,
        "industry_keywords": effective_keywords,
        "keyword": keyword_str,
        "is_keyword_fixed": False,
        "fixed_keyword": None,
        "assigned_user_id": user_id,
        "assigned_user_email": clean_email,
        "default_visibility": settings.get("default_visibility", "visible"),
        "total_leads_collected": total_leads_collected,
        "today_leads_collected": today_leads_collected,
        "remaining_daily_target": remaining_daily_target,
        "target_completion_pct": target_completion_pct,
        "areas_scheduled": areas_scheduled,
        "areas_completed": areas_completed,
        "areas_running": areas_running,
        "areas_remaining": areas_remaining,
        "areas_failed": areas_failed,
        "areas_no_results": areas_no_results,
        "duplicates_excluded_today": duplicates_excluded_today,
        "area_execution_rows": display_area_rows,
        "is_running": is_running,
        "active_run_id": str(active_run["_id"]) if (is_running and active_run) else None,
        "current_area": (active_run or {}).get("current_area") if is_running else None,
        "next_run_ist": next_run_ist.strftime("%Y-%m-%d %I:%M %p %Z"),
        "last_run": last_run_data,
        "updated_at": settings.get("updated_at")
    }


async def get_run_history(user_email: Optional[str] = None, limit: int = 20, skip: int = 0, db = None) -> List[Dict[str, Any]]:
    """Retrieve history of automated and manual scraping runs for a specific user."""
    if db is None:
        db = get_raw_database()
    if db is None:
        return []

    filter_q: Dict[str, Any] = {}
    if user_email and user_email.strip():
        filter_q["user_email"] = {"$regex": f"^{re.escape(user_email.strip())}$", "$options": "i"}

    cursor = db["auto_leadfinder_runs"].find(filter_q).sort("started_at", -1).skip(skip).limit(limit)
    runs = []
    async for run in cursor:
        run["_id"] = str(run["_id"])
        runs.append(run)
    return runs


async def _execute_job_with_heartbeat(
    db,
    run_id: ObjectId,
    search_service: SearchService,
    **execute_kwargs: Any,
) -> None:
    """Run search_service.execute_job while keeping auto_leadfinder_runs.last_heartbeat fresh."""
    stop_event = asyncio.Event()

    async def _heartbeat_loop() -> None:
        while not stop_event.is_set():
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=30)
                break
            except asyncio.TimeoutError:
                try:
                    await db["auto_leadfinder_runs"].update_one(
                        {"_id": run_id, "status": "RUNNING"},
                        {"$set": {"last_heartbeat": datetime.now(timezone.utc)}},
                    )
                except Exception as hb_err:
                    logger.debug(f"[AUTO_LEADFINDER] Heartbeat update skipped for {run_id}: {hb_err}")

    hb_task = asyncio.create_task(_heartbeat_loop())
    try:
        await search_service.execute_job(**execute_kwargs)
    finally:
        stop_event.set()
        try:
            await hb_task
        except Exception:
            pass


async def _count_today_leads(
    db,
    clean_email: str,
    user_id: Optional[str],
    today_midnight_utc: Optional[datetime] = None,
    tz_name: Optional[str] = None,
    daily_reset_time: Optional[str] = None,
) -> int:
    """Count valid unique Auto LeadFinder leads collected since the configured daily reset boundary."""
    if today_midnight_utc is None:
        today_midnight_utc = get_today_midnight_utc(tz_name=tz_name, reset_time=daily_reset_time)

    user_match_filters: List[Dict[str, Any]] = [
        {"assigned_user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}}
    ]
    if user_id:
        user_match_filters.append({"user_id": user_id})
        user_match_filters.append({"assigned_to": user_id})

    return await db["leads"].count_documents({
        "created_at": {"$gte": today_midnight_utc},
        "$or": user_match_filters,
        "$and": [{
            "$or": [
                {"source": "auto_leadfinder"},
                {"requested_provider": "Auto LeadFinder"},
                {"is_auto_lead": True},
            ]
        }],
    })


async def _upsert_daily_lead_stats(
    db,
    clean_email: str,
    user_id: Optional[str],
    run_date: str,
    daily_target: int,
    unique_leads_generated: int,
    areas_processed: int,
    duplicates_excluded: int = 0,
) -> None:
    """Persist daily lead target statistics in daily_lead_stats for reporting and reliability."""
    try:
        coll = db["daily_lead_stats"]
        if not hasattr(coll, "update_one"):
            return
        remaining = max(daily_target - unique_leads_generated, 0)
        completion_status = (
            "COMPLETED" if remaining == 0 and daily_target > 0
            else ("IN_PROGRESS" if unique_leads_generated > 0 else "PENDING")
        )
        now_utc = datetime.now(timezone.utc)
        await coll.update_one(
            {"user_email": clean_email, "date": run_date},
            {
                "$set": {
                    "user_email": clean_email,
                    "user_id": user_id,
                    "date": run_date,
                    "daily_target": daily_target,
                    "unique_leads_generated": unique_leads_generated,
                    "unique_leads_reserved": unique_leads_generated,
                    "remaining_leads": remaining,
                    "areas_processed": areas_processed,
                    "duplicates_excluded": duplicates_excluded,
                    "target_completion_status": completion_status,
                    "updated_at": now_utc,
                },
                "$setOnInsert": {"created_at": now_utc},
            },
            upsert=True,
        )
    except Exception as stats_err:
        logger.debug(f"[AUTO_LEADFINDER] Failed updating daily_lead_stats for {clean_email}: {stats_err}")


async def _reserve_daily_lead_budget(
    db,
    clean_email: str,
    user_id: Optional[str],
    run_date: str,
    daily_target: int,
    requested: int,
    current_generated: int = 0,
) -> int:
    """
    Atomically reserve up to `requested` lead slots for `run_date` in `daily_lead_stats`
    so concurrent workers cannot overshoot `daily_target`.
    """
    if requested <= 0 or daily_target <= 0:
        return 0
    try:
        coll = db["daily_lead_stats"]
        if not hasattr(coll, "find_one_and_update"):
            return min(requested, max(daily_target - current_generated, 0))

        now_utc = datetime.now(timezone.utc)
        await coll.update_one(
            {"user_email": clean_email, "date": run_date},
            {
                "$setOnInsert": {
                    "user_email": clean_email,
                    "user_id": user_id,
                    "date": run_date,
                    "daily_target": daily_target,
                    "unique_leads_generated": current_generated,
                    "unique_leads_reserved": current_generated,
                    "remaining_leads": max(daily_target - current_generated, 0),
                    "areas_processed": 0,
                    "duplicates_excluded": 0,
                    "target_completion_status": "PENDING",
                    "created_at": now_utc,
                    "updated_at": now_utc,
                }
            },
            upsert=True,
        )

        # Ensure unique_leads_reserved is synced with actual generated leads when no stale reservation should block
        doc = await coll.find_one({"user_email": clean_email, "date": run_date})
        reserved_now = int((doc or {}).get("unique_leads_reserved") or (doc or {}).get("unique_leads_generated") or 0)
        if reserved_now != current_generated:
            await coll.update_one(
                {"user_email": clean_email, "date": run_date},
                {"$set": {
                    "unique_leads_generated": current_generated,
                    "unique_leads_reserved": current_generated,
                    "remaining_leads": max(daily_target - current_generated, 0),
                    "updated_at": now_utc,
                }},
            )
            reserved_now = current_generated
        effective_used = max(reserved_now, current_generated)
        grant = min(requested, max(daily_target - effective_used, 0))
        if grant <= 0:
            return 0

        from pymongo import ReturnDocument
        updated = await coll.find_one_and_update(
            {
                "user_email": clean_email,
                "date": run_date,
                "$or": [
                    {"unique_leads_reserved": {"$lte": daily_target - grant}},
                    {"unique_leads_reserved": {"$exists": False}},
                ],
            },
            {
                "$inc": {"unique_leads_reserved": grant},
                "$set": {"updated_at": now_utc},
            },
            return_document=ReturnDocument.AFTER,
        )
        if updated is not None:
            return grant
        # Re-read remaining budget if another worker raced
        latest = await coll.find_one({"user_email": clean_email, "date": run_date})
        latest_used = int((latest or {}).get("unique_leads_reserved") or current_generated)
        return max(min(requested, daily_target - latest_used), 0)
    except Exception as res_err:
        logger.debug(f"[AUTO_LEADFINDER] Atomic budget reservation fallback for {clean_email}: {res_err}")
        return min(requested, max(daily_target - current_generated, 0))


def _build_ordered_area_queue(
    discovered_areas: List[Dict[str, Any]],
    start_area_idx: int,
    fallback_areas: List[Dict[str, Any]],
    default_city: str,
    default_state: str,
    default_country: str,
    completed_area_keys: Optional[set] = None,
) -> List[Dict[str, Any]]:
    """Order discovered areas alphabetically (A-Z), append/merge fallbacks, and exclude already-completed areas."""
    ordered: List[Dict[str, Any]] = []
    if discovered_areas:
        ordered.extend(discovered_areas)
    ordered.extend(fallback_areas)
    deduped = _dedupe_area_candidates(ordered, default_city, default_state, default_country)
    deduped.sort(
        key=lambda a: (
            str(a.get("name") or "").strip().casefold(),
            str(a.get("city") or default_city).strip().casefold(),
        )
    )
    if not completed_area_keys:
        return deduped
    return [
        a for a in deduped
        if (str(a.get("name") or "").strip().casefold(), str(a.get("city") or default_city).strip().casefold()) not in completed_area_keys
    ]


def _parse_optional_utc_dt(value: Any) -> Optional[datetime]:
    if isinstance(value, datetime):
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
    if isinstance(value, str) and value.strip():
        try:
            raw = value.strip()
            if raw.endswith("Z"):
                raw = raw[:-1] + "+00:00"
            dt = datetime.fromisoformat(raw)
            return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)
        except Exception:
            return None
    return None


async def _get_completed_area_keys(
    db,
    clean_email: str,
    settings: Optional[Dict[str, Any]] = None,
    default_city: str = "",
    cooldown_days: int = 7,
    since_utc: Optional[datetime] = None,
) -> set[tuple[str, str]]:
    """
    Return normalized (area_name, city) keys for areas completed within the cooldown window
    (or since `since_utc` if explicitly provided).
    """
    completed: set[tuple[str, str]] = set()
    now_utc = datetime.now(timezone.utc)
    cutoff_utc = since_utc if since_utc is not None else (
        now_utc - timedelta(days=max(int(cooldown_days or 0), 0))
        if cooldown_days is not None and cooldown_days > 0
        else None
    )

    if settings:
        for entry in (settings.get("skipped_schedule_areas") or []):
            if isinstance(entry, dict):
                nm = str(entry.get("name") or entry.get("area_name") or "").strip().casefold()
                ct = str(entry.get("city") or default_city).strip().casefold()
                if nm:
                    completed.add((nm, ct))
            elif isinstance(entry, str) and entry.strip():
                completed.add((entry.strip().casefold(), default_city.strip().casefold()))

        for entry in (settings.get("completed_areas") or []):
            if isinstance(entry, dict):
                nm = str(entry.get("name") or entry.get("locality") or "").strip().casefold()
                ct = str(entry.get("city") or default_city).strip().casefold()
                entry_dt = _parse_optional_utc_dt(entry.get("last_searched_at") or entry.get("completed_at"))
                if nm:
                    if cutoff_utc is None or entry_dt is None or entry_dt >= cutoff_utc:
                        completed.add((nm, ct))
            elif isinstance(entry, str) and entry.strip():
                if since_utc is None:
                    completed.add((entry.strip().casefold(), default_city.strip().casefold()))

    # Also inspect historical auto_leadfinder_runs so recently completed areas are not re-run
    try:
        runs_coll = db["auto_leadfinder_runs"]
        if hasattr(runs_coll, "find"):
            cursor = runs_coll.find(
                {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                {"localities_processed": 1, "target_city": 1, "started_at": 1, "completed_at": 1},
            )
            if hasattr(cursor, "to_list"):
                past_runs = await cursor.to_list(length=500)
                for r in past_runs:
                    r_city = str(r.get("target_city") or default_city).strip()
                    run_dt = _parse_optional_utc_dt(r.get("completed_at") or r.get("started_at"))
                    for loc in (r.get("localities_processed") or []):
                        if not isinstance(loc, dict):
                            continue
                        loc_status = str(loc.get("status") or "").strip().upper()
                        if loc_status == "FAILED":
                            continue
                        loc_dt = _parse_optional_utc_dt(loc.get("completed_at") or loc.get("actual_started_at")) or run_dt
                        if cutoff_utc is not None and loc_dt is not None and loc_dt < cutoff_utc:
                            continue
                        nm = str(loc.get("locality") or loc.get("area") or loc.get("name") or "").strip().casefold()
                        ct = str(loc.get("city") or r_city or default_city).strip().casefold()
                        if nm:
                            completed.add((nm, ct))
    except Exception as err:
        logger.debug(f"[AUTO_LEADFINDER] Failed scanning past completed areas for {clean_email}: {err}")

    return completed


async def _run_single_user_pipeline(clean_email: str, trigger_type: str = "SCHEDULED", db = None, existing_run_id: Optional[ObjectId] = None) -> Dict[str, Any]:
    """Execute scraping pipeline specifically for a single user with per-user concurrency control."""
    if db is None:
        db = get_raw_database()
    if db is None:
        logger.error(f"[AUTO_LEADFINDER] Database connection unavailable for {clean_email}")
        if existing_run_id:
            try:
                raw_db = get_raw_database()
                if raw_db:
                    await raw_db["auto_leadfinder_runs"].update_one(
                        {"_id": existing_run_id},
                        {"$set": {"status": "FAILED", "completed_at": datetime.now(timezone.utc), "error_message": "Database unavailable"}}
                    )
                    await raw_db["auto_leadfinder_settings"].update_one(
                        {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                        {"$set": {"is_running": False, "active_run_id": None}}
                    )
            except Exception:
                pass
        return {"status": "error", "message": "Database unavailable"}

    user_lock = _get_user_scraping_lock(clean_email)
    if user_lock.locked():
        logger.info(f"[AUTO_LEADFINDER] [{clean_email}] Skipping {trigger_type} run: another run is already in progress.")
        return {"status": "already_running", "message": f"Scraping is already active for {clean_email}."}

    async with user_lock:
        return await _run_single_user_pipeline_locked(
            clean_email=clean_email,
            trigger_type=trigger_type,
            db=db,
            existing_run_id=existing_run_id,
        )


async def _run_single_user_pipeline_locked(
    clean_email: str,
    trigger_type: str,
    db,
    existing_run_id: Optional[ObjectId] = None,
) -> Dict[str, Any]:
    """Inner pipeline execution guarded by per-user lock."""
    # Guard against overlapping DB runs (e.g., if triggered by another worker/scheduler)
    if existing_run_id is None:
        active_run = await db["auto_leadfinder_runs"].find_one({
            "status": "RUNNING",
            "user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"},
        })
        if active_run and not is_run_stale(active_run):
            logger.info(f"[AUTO_LEADFINDER] [{clean_email}] Active non-stale run {active_run['_id']} already running. Skipping duplicate trigger.")
            return {"status": "already_running", "run_id": str(active_run["_id"]), "message": "Run already in progress."}

    user = await get_target_user(user_email=clean_email, db=db)
    user_id = str(user["_id"]) if user else None

    user_access = has_auto_leadfinder_user_access(user, clean_email)

    settings = await get_or_create_settings(user_email=clean_email, db=db)
    is_kutch_target = clean_email == TARGET_USER_EMAIL.lower()
    is_active = bool(settings.get("is_active", True)) and user_access
    daily_limit = max(int(settings.get("daily_limit") or 500), 1)
    user_tz_name = settings.get("timezone") or "Asia/Kolkata"
    user_tz = _resolve_timezone(user_tz_name)
    daily_reset_time = settings.get("daily_reset_time") or "00:00"
    sched_time = settings.get("schedule_time") or "00:00"
    area_batch_limit = max(int(settings.get("area_batch_limit") or 500), 10)
    area_retry_attempts = max(int(settings.get("area_retry_attempts") if settings.get("area_retry_attempts") is not None else 1), 0)
    area_retry_delay_seconds = max(int(settings.get("area_retry_delay_seconds") if settings.get("area_retry_delay_seconds") is not None else 2), 0)
    area_execution_delay_seconds = max(int(settings.get("area_execution_delay_seconds") or 0), 0)
    max_areas_per_run = settings.get("max_areas_per_run")
    start_locality_idx = settings.get("current_locality_index", 0)

    # Lead Visibility
    default_visibility = settings.get("default_visibility", "visible")
    if user and user.get("auto_leadfinder_visibility"):
        default_visibility = user.get("auto_leadfinder_visibility")

    # CRITICAL RULE: For normal users, do NOT start automated lead searching until configuration is provided
    if not is_kutch_target:
        is_configured = settings.get("is_configured", False)
        target_city = (settings.get("city") or "").strip()
        target_kw = (settings.get("keyword") or "").strip()

        if not is_configured or not target_city or not target_kw:
            logger.info(f"[AUTO_LEADFINDER] Skipping run for {clean_email}: Search preferences unconfigured (City: '{target_city}', Keyword: '{target_kw}', Configured: {is_configured})")
            if existing_run_id:
                await db["auto_leadfinder_runs"].update_one(
                    {"_id": existing_run_id},
                    {"$set": {"status": "FAILED", "completed_at": datetime.now(timezone.utc), "error_message": "Search preferences unconfigured"}}
                )
                await db["auto_leadfinder_settings"].update_one(
                    {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                    {"$set": {"is_running": False, "active_run_id": None}}
                )
            return {
                "status": "unconfigured",
                "message": f"Auto LeadFinder for {clean_email} is unconfigured. Target city and search keywords are required before searching."
            }

    if user and user.get("auto_leadfinder_keyword"):
        active_keywords = [str(user.get("auto_leadfinder_keyword")).strip()]
    elif settings.get("industry_keywords") or settings.get("keyword"):
        raw_kws = settings.get("industry_keywords")
        active_keywords = [str(k).strip() for k in raw_kws if str(k).strip()] if raw_kws else [str(settings.get("keyword")).strip()]
    elif is_kutch_target:
        active_keywords = ["Travel Agency"]
    else:
        active_keywords = [settings.get("keyword", "Business")]

    if not is_active and trigger_type == "SCHEDULED":
        logger.info(f"[AUTO_LEADFINDER] Automation is toggled OFF for {clean_email}. Skipping scheduled run.")
        if existing_run_id:
            await db["auto_leadfinder_runs"].update_one(
                {"_id": existing_run_id},
                {"$set": {"status": "CANCELLED", "completed_at": datetime.now(timezone.utc), "error_message": "Automation inactive"}}
            )
            await db["auto_leadfinder_settings"].update_one(
                {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                {"$set": {"is_running": False, "active_run_id": None}}
            )
        return {"status": "skipped", "message": "Automation is currently inactive."}

    # Check if today's date was explicitly deleted/skipped by the user
    if trigger_type == "SCHEDULED":
        today_local_str = datetime.now(user_tz).strftime("%Y-%m-%d")
        skipped_dates = set(settings.get("skipped_schedule_dates") or [])
        if today_local_str in skipped_dates:
            logger.info(f"[AUTO_LEADFINDER] Scheduled run for {clean_email} on {today_local_str} was deleted/skipped by user.")
            return {"status": "skipped", "message": f"Schedule for {today_local_str} was deleted by user."}

    # Real-time daily lead count & remaining target calculation
    today_midnight_utc = get_today_midnight_utc(tz_name=user_tz_name, reset_time=daily_reset_time)
    already_collected_today = await _count_today_leads(db, clean_email, user_id, today_midnight_utc)
    remaining_daily_target = max(daily_limit - already_collected_today, 0)

    if remaining_daily_target <= 0:
        logger.info(
            f"[AUTO_LEADFINDER] [{clean_email}] Daily target already achieved "
            f"({already_collected_today}/{daily_limit} leads collected today). Skipping unnecessary execution."
        )
        if existing_run_id:
            existing_done_doc = await db["auto_leadfinder_runs"].find_one({"_id": existing_run_id})
            preserved_collected = int((existing_done_doc or {}).get("total_collected") or 0)
            await db["auto_leadfinder_runs"].update_one(
                {"_id": existing_run_id},
                {"$set": {
                    "status": "COMPLETED",
                    "completion_reason": "TARGET_REACHED",
                    "target_reached": True,
                    "target_not_reached": False,
                    "completed_at": datetime.now(timezone.utc),
                    "total_collected": preserved_collected,
                    "daily_collected_today": already_collected_today,
                    "remaining_leads": 0,
                    "error_message": None,
                }}
            )
            await db["auto_leadfinder_settings"].update_one(
                {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                {"$set": {"is_running": False, "active_run_id": None}}
            )
        return {
            "status": "target_already_met",
            "user_email": clean_email,
            "daily_collected_today": already_collected_today,
            "daily_limit": daily_limit,
            "remaining_leads": 0,
            "message": f"Daily target of {daily_limit} leads already completed ({already_collected_today}/{daily_limit}).",
        }

    # Pre-flight validate credits for Auto LeadFinder execution (deducted only after run completes)
    if user_id:
        from app.services.credit_service import (
            CreditAccountLockedError,
            FEATURE_AUTO_LEADFINDER,
            InsufficientCreditsError,
        )
        from app.services.credit_pricing_service import (
            FeatureDisabledError,
            FeaturePricingMissingError,
            validate_credits_for_feature,
        )
        try:
            await validate_credits_for_feature(
                db,
                user_id=user_id,
                feature_key=FEATURE_AUTO_LEADFINDER,
                quantity=1,
            )
        except (InsufficientCreditsError, CreditAccountLockedError, FeatureDisabledError, FeaturePricingMissingError) as cred_err:
            logger.warning(f"[AUTO_LEADFINDER] [{clean_email}] Execution blocked by credit/account check: {cred_err.detail}")
            if existing_run_id:
                await db["auto_leadfinder_runs"].update_one(
                    {"_id": existing_run_id},
                    {"$set": {
                        "status": "FAILED",
                        "completed_at": datetime.now(timezone.utc),
                        "error_message": cred_err.detail.get("message") if isinstance(cred_err.detail, dict) else str(cred_err.detail),
                    }}
                )
                await db["auto_leadfinder_settings"].update_one(
                    {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                    {"$set": {"is_running": False, "active_run_id": None}}
                )
            return {
                "status": "skipped",
                "user_email": clean_email,
                "message": cred_err.detail.get("message") if isinstance(cred_err.detail, dict) else "Insufficient credits or account locked.",
            }

    target_for_this_run = remaining_daily_target
    daily_collected_before_run = already_collected_today

    now_utc = datetime.now(timezone.utc)
    now_local = datetime.now(user_tz)

    location_mode = settings.get("location_mode", "custom_city" if not is_kutch_target else "kutch_systematic")
    target_country = settings.get("country") or ("India" if is_kutch_target else "")
    target_state = settings.get("state") or ("Gujarat" if is_kutch_target else "")
    target_city = settings.get("city") or ("Kutch district" if is_kutch_target else "")
    is_custom_city = location_mode == "custom_city" and target_city and "kutch" not in target_city.lower()

    campaign_name = f"Auto LeadFinder · {target_city or 'All Areas'} ({now_local.strftime('%Y-%m-%d')})"
    total_collected = 0
    total_duplicates = 0
    localities_processed = []
    existing_area_queue_items: List[Dict[str, Any]] = []

    if existing_run_id:
        run_id = existing_run_id
        existing_run_doc = await db["auto_leadfinder_runs"].find_one({"_id": existing_run_id})
        if existing_run_doc:
            campaign_name = existing_run_doc.get("campaign_name") or campaign_name
            total_collected = int(existing_run_doc.get("total_collected") or 0)
            total_duplicates = int(existing_run_doc.get("duplicates_filtered") or 0)
            localities_processed = list(existing_run_doc.get("localities_processed") or [])
            existing_area_queue_items = list(existing_run_doc.get("area_queue_items") or [])
            # Recompute daily_collected_before_run & target_for_this_run without double-counting
            # leads already collected by this resumed run today.
            daily_collected_before_run = max(already_collected_today - total_collected, 0)
            target_for_this_run = max(daily_limit - daily_collected_before_run, 0)

        await db["auto_leadfinder_runs"].update_one(
            {"_id": existing_run_id},
            {"$set": {
                "campaign_name": campaign_name,
                "status": "RUNNING",
                "last_heartbeat": now_utc,
                "target_for_this_run": target_for_this_run,
                "daily_limit_target": daily_limit,
                "daily_collected_before_run": daily_collected_before_run,
                "scheduled_time": sched_time,
                "timezone": user_tz_name,
                "target_city": target_city,
                "target_state": target_state,
                "target_country": target_country
            }}
        )
    else:
        run_id = ObjectId()
        run_doc = {
            "_id": run_id,
            "campaign_id": str(run_id),
            "campaign_name": campaign_name,
            "source": "Auto LeadFinder",
            "user_id": user_id,
            "user_email": clean_email,
            "run_date": now_local.strftime("%Y-%m-%d"),
            "trigger_type": trigger_type,
            "status": "RUNNING",
            "started_at": now_utc,
            "last_heartbeat": now_utc,
            "completed_at": None,
            "daily_limit_target": daily_limit,
            "target_for_this_run": target_for_this_run,
            "daily_collected_before_run": already_collected_today,
            "scheduled_time": sched_time,
            "timezone": user_tz_name,
            "location_mode": "custom_city" if is_custom_city else "kutch_systematic",
            "target_country": target_country,
            "target_state": target_state,
            "target_city": target_city,
            "total_collected": 0,
            "duplicates_filtered": 0,
            "localities_processed": [],
            "area_queue_items": [],
            "error_message": None,
        }
        await db["auto_leadfinder_runs"].insert_one(run_doc)

    await db["auto_leadfinder_settings"].update_one(
        {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
        {"$set": {"is_running": True, "active_run_id": str(run_id)}}
    )
    logger.info(
        f"[AUTO_LEADFINDER] Started run {run_id} for {clean_email} | "
        f"Already today: {already_collected_today}/{daily_limit} | Remaining target: {target_for_this_run} | "
        f"City: {target_city} | Keywords: {active_keywords} | Schedule: {sched_time} ({user_tz_name})"
    )

    progress_service = Progress()
    search_service = SearchService()

    discovered_areas = settings.get("discovered_areas") or []
    start_area_idx = settings.get("current_area_index", 0)
    target_district = settings.get("district") or ("Kachchh" if "bhuj" in target_city.lower() or "kutch" in target_city.lower() else target_city)

    # On the fly discovery if no areas exist yet for this user's target city
    if not discovered_areas and target_city:
        try:
            from app.services.postal_discovery_service import postal_discovery_service
            disco_res = await postal_discovery_service.discover_city_areas(
                city=target_city,
                state=target_state or "Gujarat",
                country=target_country or "India",
                district=target_district
            )
            if disco_res and disco_res.get("areas"):
                discovered_areas = disco_res["areas"]
                await db["auto_leadfinder_settings"].update_one(
                    {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                    {"$set": {
                        "discovered_areas": discovered_areas,
                        "discovered_pincodes": disco_res.get("pincodes", []),
                        "current_area_index": 0
                    }}
                )
                logger.info(f"[AUTO_LEADFINDER] On-the-fly postal discovery completed for {clean_email}: {len(discovered_areas)} areas discovered.")
        except Exception as disco_err:
            logger.warning(f"[AUTO_LEADFINDER] On-the-fly area discovery error for {clean_email}: {disco_err}")

    candidate_areas = list(discovered_areas)
    if is_kutch_target:
        candidate_areas.extend({
            "name": locality["locality"],
            "city": locality["city"],
            "district": "Kachchh",
            "state": "Gujarat",
            "country": "India",
        } for locality in KUTCH_LOCALITIES_CATALOG)
    elif is_custom_city:
        candidate_areas.extend({
            "name": area_name,
            "city": target_city,
            "district": target_district,
            "state": target_state,
            "country": target_country,
        } for area_name in [
            f"{target_city} Center",
            f"{target_city} Commercial Hub",
            f"{target_city} Railway Station & Transit Area",
            f"{target_city} Main Market & Business District",
            f"{target_city} Suburbs & Outskirts",
            target_city,
        ])

    configured_cities = settings.get("target_cities") or []
    if isinstance(configured_cities, list):
        from app.services.postal_discovery_service import postal_discovery_service

        known_cities = {str(target_city).strip().casefold()}
        for city_config in configured_cities:
            if isinstance(city_config, dict):
                extra_city = str(city_config.get("city") or "").strip()
                extra_state = str(city_config.get("state") or target_state or "").strip()
                extra_country = str(city_config.get("country") or target_country or "").strip()
                extra_district = str(city_config.get("district") or extra_city).strip()
            else:
                extra_city = str(city_config).strip()
                extra_state = target_state
                extra_country = target_country
                extra_district = extra_city
            if not extra_city or extra_city.casefold() in known_cities:
                continue
            known_cities.add(extra_city.casefold())
            try:
                discovery = await postal_discovery_service.discover_city_areas(
                    city=extra_city,
                    state=extra_state or "Gujarat",
                    country=extra_country or "India",
                    district=extra_district or extra_city,
                )
                candidate_areas.extend(
                    {**area, "city": extra_city}
                    for area in (discovery.get("areas") or [])
                )
            except Exception as discovery_error:
                logger.warning(
                    f"[AUTO_LEADFINDER] Additional area discovery failed for "
                    f"{extra_city}, {extra_state}: {discovery_error}"
                )

    discovered_areas = _dedupe_area_candidates(
        candidate_areas,
        target_city,
        target_state,
        target_country,
    )
    if discovered_areas:
        await db["auto_leadfinder_settings"].update_one(
            {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
            {"$set": {
                "discovered_areas": discovered_areas,
                "current_area_index": start_area_idx % len(discovered_areas),
                "updated_at": datetime.now(timezone.utc),
            }}
        )

    # Build unified ordered area queue: discovered areas (starting at start_area_idx) + fallback areas
    fallback_areas: List[Dict[str, Any]] = []
    if is_kutch_target:
        fallback_areas.extend({
            "name": loc["locality"],
            "city": loc["city"],
            "district": "Kachchh",
            "state": "Gujarat",
            "country": "India",
            "zone": loc.get("zone", "Kutch Catalog"),
        } for loc in KUTCH_LOCALITIES_CATALOG)
    elif target_city:
        fallback_areas.extend({
            "name": area_name,
            "city": target_city,
            "district": target_district,
            "state": target_state,
            "country": target_country,
            "zone": "Custom Selection",
        } for area_name in [
            f"{target_city} Center",
            f"{target_city} Commercial Hub",
            f"{target_city} Railway Station & Transit Area",
            f"{target_city} Main Market & Business District",
            f"{target_city} Suburbs & Outskirts",
            target_city,
        ])

    area_cooldown_days = int(settings.get("area_cooldown_days") if settings.get("area_cooldown_days") is not None else 7)
    completed_area_keys = await _get_completed_area_keys(
        db,
        clean_email,
        settings=settings,
        default_city=target_city,
        cooldown_days=area_cooldown_days,
    )
    area_queue = _build_ordered_area_queue(
        discovered_areas=discovered_areas,
        start_area_idx=start_area_idx,
        fallback_areas=fallback_areas,
        default_city=target_city,
        default_state=target_state or "Gujarat",
        default_country=target_country or "India",
        completed_area_keys=completed_area_keys,
    )
    # Build rotation candidates (all areas not yet searched today) so that if primary
    # cooldown-filtered areas finish before reaching daily_limit (e.g. 500), we continue
    # rotating through remaining areas instead of stopping short.
    today_area_keys = await _get_completed_area_keys(
        db,
        clean_email,
        settings=None,
        default_city=target_city,
        cooldown_days=0,
        since_utc=today_midnight_utc,
    )
    rotation_candidates = _build_ordered_area_queue(
        discovered_areas=discovered_areas,
        start_area_idx=start_area_idx,
        fallback_areas=fallback_areas,
        default_city=target_city,
        default_state=target_state or "Gujarat",
        default_country=target_country or "India",
        completed_area_keys=today_area_keys,
    )
    if not area_queue:
        area_queue = rotation_candidates
        rotation_extras: List[Dict[str, Any]] = []
        if area_queue:
            logger.info(
                f"[AUTO_LEADFINDER] [{clean_email}] All areas were within {area_cooldown_days}d cooldown; "
                f"auto-rotating {len(area_queue)} areas not yet searched today."
            )
    else:
        primary_keys = {
            (str(a.get("name") or "").strip().casefold(), str(a.get("city") or target_city).strip().casefold())
            for a in area_queue
        }
        rotation_extras = [
            a for a in rotation_candidates
            if (str(a.get("name") or "").strip().casefold(), str(a.get("city") or target_city).strip().casefold()) not in primary_keys
        ]
    if max_areas_per_run and int(max_areas_per_run) > 0:
        area_queue = area_queue[:int(max_areas_per_run)]
        rotation_extras = []

    discovered_index_map = {
        (str(a.get("name", "")).casefold(), str(a.get("city") or target_city).casefold()): idx
        for idx, a in enumerate(discovered_areas)
    }

    try:
        total_queue_len = len(area_queue)

        # Initialize or merge full area_queue_items for real-time Area-Wise Execution Monitor.
        # Preserve already-finished areas from existing_area_queue_items when resuming.
        finished_prior_items: List[Dict[str, Any]] = []
        seen_finished_keys: set = set()
        for it in existing_area_queue_items:
            st_low = str(it.get("status") or "").lower()
            had_jobs = bool(it.get("search_job_ids"))
            if st_low not in ("pending", "scheduled", "running") or (st_low == "running" and had_jobs):
                k = (str(it.get("area") or it.get("locality") or "").casefold(), str(it.get("city") or target_city).casefold())
                if k[0] and k not in seen_finished_keys:
                    seen_finished_keys.add(k)
                    if st_low == "running":
                        it = {**it, "status": "Partially Completed"}
                    finished_prior_items.append(it)

        area_queue_items: List[Dict[str, Any]] = list(finished_prior_items)
        queue_offset = len(finished_prior_items)
        for idx, a in enumerate(area_queue):
            area_queue_items.append({
                "area_id": f"{run_id}:{queue_offset + idx}",
                "area": a["name"],
                "locality": a["name"],
                "city": a.get("city") or target_city,
                "pincode": a.get("pincode", ""),
                "priority": queue_offset + idx + 1,
                "status": "Pending",
                "leads_collected": 0,
                "duplicates": 0,
                "search_job_ids": [],
                "started_at": None,
                "completed_at": None,
                "failure_reason": None,
            })

        await db["auto_leadfinder_runs"].update_one(
            {"_id": run_id},
            {"$set": {
                "area_queue_items": area_queue_items,
                "areas_scheduled": len(area_queue_items),
            }},
        )

        logger.info(
            f"[AUTO_LEADFINDER] [{clean_email}] Executing unified area-to-area queue: "
            f"{total_queue_len} eligible areas, target={target_for_this_run} remaining leads "
            f"(already today={already_collected_today}/{daily_limit})."
        )

        was_stopped = False
        was_paused = False

        async def _check_cancelled() -> bool:
            nonlocal was_paused
            if str(run_id) in _stopped_runs:
                return True
            cur_doc = await db["auto_leadfinder_runs"].find_one({"_id": run_id}, {"status": 1})
            if cur_doc is None:
                return True
            st = str(cur_doc.get("status") or "").upper()
            if st == "PAUSED":
                was_paused = True
                return True
            if st in ("CANCELLED", "STOPPED"):
                return True
            return False

        area_timeout_minutes = max(int(settings.get("area_timeout_minutes") or DEFAULT_AREA_TIMEOUT_MINUTES), 1)
        area_timeout_seconds = area_timeout_minutes * 60
        deep_pass_triggered = False
        q_idx = 0
        while q_idx < len(area_queue):
            area_item = area_queue[q_idx]
            area_exhaustive = bool(area_item.get("_exhaustive", True))
            if await _check_cancelled():
                if not was_paused:
                    was_stopped = True
                logger.info(f"[AUTO_LEADFINDER] [{clean_email}] Run {run_id} {'paused' if was_paused else 'stopped'} by user. Halting area loop.")
                break

            live_today = await _count_today_leads(
                db=db,
                clean_email=clean_email,
                user_id=user_id,
                today_midnight_utc=today_midnight_utc,
            )
            if live_today >= daily_limit or total_collected >= target_for_this_run:
                logger.info(
                    f"[AUTO_LEADFINDER] [{clean_email}] Daily target achieved "
                    f"({max(live_today, daily_collected_before_run + total_collected)}/{daily_limit}). Stopping further area executions."
                )
                break

            # Mark area Running in live queue
            area_started_utc = datetime.now(timezone.utc)
            monitor_idx = queue_offset + q_idx
            area_queue_items[monitor_idx]["status"] = "Running"
            area_queue_items[monitor_idx]["started_at"] = area_started_utc.isoformat()
            await db["auto_leadfinder_runs"].update_one(
                {"_id": run_id},
                {"$set": {
                    "area_queue_items": area_queue_items,
                    "current_area": area_item["name"],
                    "last_heartbeat": area_started_utc,
                }},
            )

            area_name = area_item["name"]
            area_pin = area_item.get("pincode", "")
            area_city = area_item.get("city") or target_city
            area_state = area_item.get("state") or target_state or "Gujarat"
            area_country = area_item.get("country") or target_country or "India"
            area_district = area_item.get("district") or target_district
            area_zone = area_item.get("zone") or (f"PIN {area_pin}" if area_pin else "Discovered Area")
            maps_query = (
                format_clean_location(area_item.get("maps_query"))
                if area_item.get("maps_query")
                else format_clean_location(area_name, area_city, area_district, area_state, area_country)
            )
            next_area_item = (
                area_queue[q_idx + 1]
                if (q_idx + 1) < len(area_queue)
                else (rotation_extras[0] if rotation_extras else None)
            )
            next_area_name = next_area_item["name"] if next_area_item else None

            area_saved = 0
            area_dups = 0
            area_job_ids: List[str] = []
            area_failure_reason: Optional[str] = None
            area_had_error = False
            area_timed_out = False
            area_deadline = asyncio.get_running_loop().time() + area_timeout_seconds

            for keyword in active_keywords:
                if await _check_cancelled():
                    was_stopped = True
                    break
                live_today_batch = await _count_today_leads(
                    db=db,
                    clean_email=clean_email,
                    user_id=user_id,
                    today_midnight_utc=today_midnight_utc,
                )
                needed = min(
                    max(target_for_this_run - total_collected, 0),
                    max(daily_limit - live_today_batch, 0),
                )
                if needed <= 0:
                    break

                requested_batch = min(needed, area_batch_limit)
                batch_limit = await _reserve_daily_lead_budget(
                    db=db,
                    clean_email=clean_email,
                    user_id=user_id,
                    run_date=now_local.strftime("%Y-%m-%d"),
                    daily_target=daily_limit,
                    requested=requested_batch,
                    current_generated=max(live_today_batch, daily_collected_before_run + total_collected),
                )
                if batch_limit <= 0:
                    break
                kw_clean = str(keyword or "").strip()
                kw_category = (kw_clean.title() if kw_clean.islower() else kw_clean) if kw_clean else None

                batch_succeeded = False
                last_err_msg: Optional[str] = None

                effective_grid_size = 1
                for attempt in range(area_retry_attempts + 1):
                    if await _check_cancelled():
                        was_stopped = True
                        break
                    remaining_area_seconds = area_deadline - asyncio.get_running_loop().time()
                    if remaining_area_seconds <= 1:
                        area_timed_out = True
                        area_failure_reason = (
                            f"Area exceeded {area_timeout_minutes}m timeout; "
                            "marked as partially completed and continuing to next area."
                        )
                        batch_succeeded = True
                        break
                    job_id: Optional[str] = None
                    auto_update_fields: Dict[str, Any] = {
                        "is_auto_lead": True,
                        "source": "auto_leadfinder",
                        "requested_provider": "Auto LeadFinder",
                        "campaign_id": str(run_id),
                        "campaign_name": campaign_name,
                        "assigned_to": user_id,
                        "assigned_user_email": clean_email,
                        "user_id": user_id,
                        "visibility": default_visibility,
                        "assigned_at": datetime.now(timezone.utc),
                        "assigned_by": "AUTO_LEADFINDER",
                        "auto_scraped_area": area_name,
                        "auto_scraped_locality": area_name,
                        "auto_scraped_pincode": area_pin,
                        "auto_scraped_city": area_city,
                        "auto_scraped_district": area_district,
                        "auto_scraped_state": area_state,
                        "auto_scraped_country": area_country,
                        "auto_scraped_zone": area_zone,
                        "auto_scraped_query": maps_query,
                        "auto_scraped_at": datetime.now(timezone.utc),
                    }
                    if kw_clean:
                        auto_update_fields["search_keyword"] = kw_clean
                        auto_update_fields["category"] = kw_category
                    try:
                        search_name = f"Auto LeadFinder · {area_name} ({kw_clean or keyword})"
                        job_id = await progress_service.create_job(
                            keyword=kw_clean or keyword,
                            area=area_name,
                            city=area_city,
                            state=area_state,
                            country=area_country,
                            limit=batch_limit,
                            provider="Auto LeadFinder",
                            user_id=user_id or "system",
                            exhaustive=area_exhaustive,
                            grid_size=effective_grid_size,
                            target_cap="ALL",
                            campaign_id=str(run_id),
                            campaign_name=campaign_name,
                            search_name=search_name,
                        )
                        area_job_ids.append(job_id)

                        await db["auto_leadfinder_runs"].update_one(
                            {"_id": run_id},
                            {"$set": {
                                "active_job_id": job_id,
                                "batch_base_collected": total_collected,
                                "current_area": area_name,
                                "next_area": next_area_name,
                                "current_keyword": keyword,
                                "last_heartbeat": datetime.now(timezone.utc),
                            }},
                        )

                        await asyncio.wait_for(
                            _execute_job_with_heartbeat(
                                db=db,
                                run_id=run_id,
                                search_service=search_service,
                                job_id=job_id,
                                keyword=kw_clean or keyword,
                                area=area_name,
                                city=area_city,
                                state=area_state,
                                country=area_country,
                                limit=batch_limit,
                                provider="Auto LeadFinder",
                                user_id=user_id or "system",
                                exhaustive=area_exhaustive,
                                grid_size=effective_grid_size,
                                target_cap="ALL",
                                max_consecutive_zero_queries=2,
                                max_consecutive_skipped=40 if area_exhaustive else 25,
                            ),
                            timeout=remaining_area_seconds,
                        )

                        await db["leads"].update_many(
                            {"source_job_id": job_id},
                            {"$set": auto_update_fields},
                        )

                        newly_saved = await db["leads"].count_documents({"source_job_id": job_id})
                        job_progress = await progress_service.get_job(job_id)
                        job_duplicates = job_progress.get("duplicates", 0) if job_progress else 0
                        job_status_upper = str((job_progress or {}).get("status") or "").strip().upper()

                        area_saved += newly_saved
                        area_dups += job_duplicates
                        total_collected += newly_saved
                        total_duplicates += job_duplicates
                        batch_succeeded = True

                        if job_status_upper in ("STOPPED", "CANCELLED") or await _check_cancelled():
                            was_stopped = True
                        break
                    except asyncio.TimeoutError:
                        area_timed_out = True
                        area_failure_reason = (
                            f"Area exceeded {area_timeout_minutes}m timeout; "
                            "marked as partially completed and continuing to next area."
                        )
                        logger.warning(
                            f"[AUTO_LEADFINDER] [{clean_email}] Area '{area_name}' ({area_city}) "
                            f"timed out after {area_timeout_minutes} minutes. Marking as PARTIAL and moving to next area."
                        )
                        if job_id:
                            try:
                                from app.services.search_engine.stop import stop_registry
                                stop_registry.request_stop(job_id)
                            except Exception:
                                pass
                            try:
                                await db["leads"].update_many(
                                    {"source_job_id": job_id},
                                    {"$set": auto_update_fields},
                                )
                                newly_saved = await db["leads"].count_documents({"source_job_id": job_id})
                                job_progress = await progress_service.get_job(job_id)
                                job_duplicates = job_progress.get("duplicates", 0) if job_progress else 0
                                area_saved += newly_saved
                                area_dups += job_duplicates
                                total_collected += newly_saved
                                total_duplicates += job_duplicates
                                await db["search_jobs"].update_one(
                                    {"_id": ObjectId(job_id) if ObjectId.is_valid(job_id) else job_id},
                                    {"$set": {
                                        "status": "PARTIALLY_COMPLETED",
                                        "source_exhausted": True,
                                        "target_reached": False,
                                        "completed_at": datetime.now(timezone.utc),
                                        "updated_at": datetime.now(timezone.utc),
                                        "message": (
                                            f"Timed out after {area_timeout_minutes}m; "
                                            f"saved {newly_saved} leads and moved to next area."
                                        ),
                                    }},
                                )
                            except Exception as timeout_cleanup_err:
                                logger.debug(f"[AUTO_LEADFINDER] Timeout cleanup warning for {job_id}: {timeout_cleanup_err}")
                        batch_succeeded = True
                        break
                    except Exception as exec_err:
                        last_err_msg = str(exec_err)
                        logger.warning(
                            f"[AUTO_LEADFINDER] [{clean_email}] Area '{area_name}' ({area_city}) attempt "
                            f"{attempt + 1}/{area_retry_attempts + 1} failed: {exec_err}"
                        )
                        if "RATE_LIMIT_DETECTED" in last_err_msg:
                            logger.warning(f"[AUTO_LEADFINDER] [{clean_email}] Rate limit detected; cooling down 45s to protect IP.")
                            await asyncio.sleep(45)
                            break
                        if attempt < area_retry_attempts and area_retry_delay_seconds > 0:
                            await asyncio.sleep(area_retry_delay_seconds)

                if was_stopped or await _check_cancelled():
                    was_stopped = True
                    break
                if area_timed_out:
                    break
                if not batch_succeeded:
                    area_had_error = True
                    area_failure_reason = last_err_msg or "Area batch execution failed"

            area_completed_utc = datetime.now(timezone.utc)
            remaining_after_area = max(target_for_this_run - total_collected, 0)
            total_today_now = daily_collected_before_run + total_collected

            if area_timed_out:
                area_status = "PARTIAL"
                queue_display_status = "Partially Completed"
            elif area_had_error and area_saved == 0:
                area_status = "FAILED"
                queue_display_status = "Failed"
            elif area_saved == 0:
                area_status = "ZERO_LEADS"
                queue_display_status = "No Results"
            elif remaining_after_area > 0:
                area_status = "PARTIAL"
                queue_display_status = "Partially Completed"
            else:
                area_status = "COMPLETED"
                queue_display_status = "Completed"

            area_queue_items[monitor_idx].update({
                "status": queue_display_status,
                "leads_collected": area_saved,
                "duplicates": area_dups,
                "search_job_ids": area_job_ids,
                "completed_at": area_completed_utc.isoformat(),
                "failure_reason": area_failure_reason,
            })

            planned_next_area = next_area_name if remaining_after_area > 0 else None

            localities_processed.append({
                "city": area_city,
                "locality": area_name,
                "area": area_name,
                "pincode": area_pin,
                "zone": area_zone,
                "maps_query": maps_query,
                "scheduled_time": f"{sched_time} ({user_tz_name})",
                "actual_started_at": area_started_utc.isoformat(),
                "completed_at": area_completed_utc.isoformat(),
                "leads_collected": area_saved,
                "total_collected_today": total_today_now,
                "remaining_target": remaining_after_area,
                "duplicates": area_dups,
                "status": area_status,
                "failure_reason": area_failure_reason,
                "next_area": planned_next_area,
            })

            logger.info(
                f"[AUTO_LEADFINDER] [{clean_email}] Area '{area_name}' ({area_status}): "
                f"+{area_saved} unique ({area_dups} dups) | Today: {total_today_now}/{daily_limit} | "
                f"Remaining: {remaining_after_area} | Next: {planned_next_area or 'Done'}"
            )

            # Advance area pointer & persist completed area so it is never re-scheduled
            settings_update_ops: Dict[str, Any] = {
                "$set": {"updated_at": datetime.now(timezone.utc)}
            }
            if discovered_areas:
                matched_idx = discovered_index_map.get((area_name.casefold(), area_city.casefold()))
                if matched_idx is not None:
                    settings_update_ops["$set"]["current_area_index"] = (matched_idx + 1) % len(discovered_areas)
            if area_status != "FAILED" and not was_stopped:
                settings_update_ops["$addToSet"] = {
                    "completed_areas": {"name": area_name, "city": area_city}
                }
            await db["auto_leadfinder_settings"].update_one(
                {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                settings_update_ops,
            )

            await db["auto_leadfinder_runs"].update_one(
                {"_id": run_id},
                {"$set": {
                    "area_queue_items": area_queue_items,
                    "localities_processed": localities_processed,
                    "current_area": planned_next_area or area_name,
                    "next_area": planned_next_area,
                    "total_collected": total_collected,
                    "total_results_found": total_collected + total_duplicates,
                    "remaining_leads": remaining_after_area,
                    "daily_collected_today": total_today_now,
                    "duplicates_filtered": total_duplicates,
                    "last_heartbeat": datetime.now(timezone.utc),
                }},
            )
            await _upsert_daily_lead_stats(
                db=db,
                clean_email=clean_email,
                user_id=user_id,
                run_date=now_local.strftime("%Y-%m-%d"),
                daily_target=daily_limit,
                unique_leads_generated=total_today_now,
                areas_processed=len(localities_processed),
                duplicates_excluded=total_duplicates,
            )

            if was_stopped or was_paused or await _check_cancelled():
                if not was_paused:
                    was_stopped = True
                break

            # If primary cooldown-filtered queue finished before reaching 500 leads,
            # automatically rotate into remaining areas not yet searched today.
            if (q_idx + 1) >= len(area_queue) and remaining_after_area > 0 and rotation_extras:
                logger.info(
                    f"[AUTO_LEADFINDER] [{clean_email}] Primary queue finished with "
                    f"{total_today_now}/{daily_limit} leads ({remaining_after_area} remaining). "
                    f"Rotating {len(rotation_extras)} additional areas not yet searched today."
                )
                base_idx = len(area_queue_items)
                for r_idx, r_area in enumerate(rotation_extras):
                    area_queue.append(r_area)
                    area_queue_items.append({
                        "area_id": f"{run_id}:{base_idx + r_idx}",
                        "area": r_area["name"],
                        "locality": r_area["name"],
                        "city": r_area.get("city") or target_city,
                        "pincode": r_area.get("pincode", ""),
                        "priority": base_idx + r_idx + 1,
                        "status": "Pending",
                        "leads_collected": 0,
                        "duplicates": 0,
                        "search_job_ids": [],
                        "started_at": None,
                        "completed_at": None,
                        "failure_reason": None,
                    })
                total_queue_len = len(area_queue)
                next_rotated_name = rotation_extras[0]["name"]
                rotation_extras = []
                await db["auto_leadfinder_runs"].update_one(
                    {"_id": run_id},
                    {"$set": {
                        "area_queue_items": area_queue_items,
                        "areas_scheduled": len(area_queue_items),
                        "next_area": next_rotated_name,
                    }},
                )
            elif (
                (q_idx + 1) >= len(area_queue)
                and remaining_after_area > 0
                and not rotation_extras
                and not deep_pass_triggered
                and not (max_areas_per_run and int(max_areas_per_run) > 0)
            ):
                deep_pass_triggered = True
                yield_by_key = {
                    (str(loc.get("area") or loc.get("locality") or "").casefold(), str(loc.get("city") or target_city).casefold()): int(loc.get("leads_collected") or 0)
                    for loc in localities_processed
                }
                deep_candidates = sorted(
                    area_queue,
                    key=lambda a: yield_by_key.get(
                        (str(a.get("name") or "").casefold(), str(a.get("city") or target_city).casefold()), 0
                    ),
                    reverse=True,
                )
                # Prioritize areas that yielded leads; fallback to top 10 if none yielded
                productive = [
                    a for a in deep_candidates
                    if yield_by_key.get((str(a.get("name") or "").casefold(), str(a.get("city") or target_city).casefold()), 0) > 0
                ]
                deep_pass_areas = [{**a, "_exhaustive": True} for a in (productive or deep_candidates[:10])]
                if deep_pass_areas:
                    logger.info(
                        f"[AUTO_LEADFINDER] [{clean_email}] All {len(area_queue)} areas completed with "
                        f"{total_today_now}/{daily_limit} leads ({remaining_after_area} remaining). "
                        f"Starting Pass 2 deep search across {len(deep_pass_areas)} areas to complete {daily_limit} leads."
                    )
                    base_idx = len(area_queue_items)
                    for r_idx, r_area in enumerate(deep_pass_areas):
                        area_queue.append(r_area)
                        area_queue_items.append({
                            "area_id": f"{run_id}:{base_idx + r_idx}",
                            "area": r_area["name"],
                            "locality": r_area["name"],
                            "city": r_area.get("city") or target_city,
                            "pincode": r_area.get("pincode", ""),
                            "priority": base_idx + r_idx + 1,
                            "status": "Pending",
                            "leads_collected": 0,
                            "duplicates": 0,
                            "search_job_ids": [],
                            "started_at": None,
                            "completed_at": None,
                            "failure_reason": None,
                        })
                    total_queue_len = len(area_queue)
                    await db["auto_leadfinder_runs"].update_one(
                        {"_id": run_id},
                        {"$set": {
                            "area_queue_items": area_queue_items,
                            "areas_scheduled": len(area_queue_items),
                            "next_area": deep_pass_areas[0]["name"],
                        }},
                    )

            if remaining_after_area > 0 and (q_idx + 1) < len(area_queue) and area_execution_delay_seconds > 0:
                await asyncio.sleep(area_execution_delay_seconds)

            q_idx += 1

        if was_paused:
            await db["auto_leadfinder_runs"].update_one(
                {"_id": run_id},
                {"$set": {
                    "status": "PAUSED",
                    "area_queue_items": area_queue_items,
                    "localities_processed": localities_processed,
                    "total_collected": total_collected,
                    "remaining_leads": max(target_for_this_run - total_collected, 0),
                    "duplicates_filtered": total_duplicates,
                    "last_heartbeat": datetime.now(timezone.utc),
                }},
            )
            await db["auto_leadfinder_settings"].update_one(
                {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                {"$set": {"is_running": False, "active_run_id": None}}
            )
            return {
                "status": "paused",
                "run_id": str(run_id),
                "user_email": clean_email,
                "total_collected": total_collected,
                "localities_processed": localities_processed,
            }

        if was_stopped or await _check_cancelled():
            _stopped_runs.discard(str(run_id))
            await db["auto_leadfinder_settings"].update_one(
                {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                {"$set": {"is_running": False, "active_run_id": None}}
            )
            return {
                "status": "cancelled",
                "run_id": str(run_id),
                "user_email": clean_email,
                "total_collected": total_collected,
                "localities_processed": localities_processed,
            }

        live_today_final = await _count_today_leads(
            db=db,
            clean_email=clean_email,
            user_id=user_id,
            today_midnight_utc=today_midnight_utc,
        )
        total_today_final = max(daily_collected_before_run + total_collected, live_today_final)
        effective_collected_for_state = (
            target_for_this_run if (daily_limit > 0 and total_today_final >= daily_limit) else total_collected
        )
        completion_state = _get_run_completion_state(effective_collected_for_state, target_for_this_run)
        end_utc = datetime.now(timezone.utc)
        await db["auto_leadfinder_runs"].update_one(
            {"_id": run_id},
            {"$set": {
                **completion_state,
                "areas_exhausted": bool(completion_state.get("target_not_reached")),
                "completed_at": end_utc,
                "total_collected": total_collected,
                "daily_collected_today": total_today_final,
                "duplicates_filtered": total_duplicates,
                "localities_processed": localities_processed,
                "area_queue_items": area_queue_items,
            }}
        )
        # Synchronize linked search_jobs in Search History:
        # Once the 500-lead target is reached, finalize all non-failed jobs as COMPLETED
        # so Search History never leaves earlier area jobs stuck as PARTIALLY_COMPLETED.
        job_sync_fields: Dict[str, Any] = {
            "campaign_status": completion_state["status"],
            "campaign_target_reached": bool(completion_state["target_reached"]),
            "updated_at": end_utc,
        }
        if completion_state["target_reached"]:
            job_sync_fields["status"] = "COMPLETED"
            job_sync_fields["source_exhausted"] = False
        try:
            sj_coll = db["search_jobs"]
            if hasattr(sj_coll, "update_many"):
                await sj_coll.update_many(
                    {
                        "campaign_id": str(run_id),
                        "status": {"$nin": ["FAILED", "CANCELLED", "STOPPED"]},
                    },
                    {"$set": job_sync_fields},
                )
        except Exception as sj_err:
            logger.debug(f"[AUTO_LEADFINDER] Failed syncing search_jobs for {clean_email}: {sj_err}")
        await _upsert_daily_lead_stats(
            db=db,
            clean_email=clean_email,
            user_id=user_id,
            run_date=now_local.strftime("%Y-%m-%d"),
            daily_target=daily_limit,
            unique_leads_generated=total_today_final,
            areas_processed=len(localities_processed),
            duplicates_excluded=total_duplicates,
        )
        await db["auto_leadfinder_settings"].update_one(
            {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
            {"$set": {"is_running": False, "active_run_id": None}}
        )

        # Background auto-enrichment for leads with a website but missing email
        if total_collected > 0 and user_id:
            async def _auto_enrich_missing_emails():
                try:
                    leads_coll = db["leads"]
                    if not hasattr(leads_coll, "find"):
                        return
                    missing_cursor = leads_coll.find({
                        "campaign_id": str(run_id),
                        "website": {"$nin": [None, ""]},
                        "$and": [
                            {"$or": [{"email": {"$in": [None, ""]}}, {"email": {"$exists": False}}]},
                            {"$or": [{"contact_discovery.primary_email": {"$in": [None, ""]}}, {"contact_discovery.primary_email": {"$exists": False}}]},
                        ],
                    }, {"_id": 1}).limit(30)
                    if not hasattr(missing_cursor, "to_list"):
                        return
                    candidates = await missing_cursor.to_list(length=30)
                    if not candidates:
                        return
                    from app.services.contact_discovery_service import ContactDiscoveryService
                    discovery_svc = ContactDiscoveryService()
                    sem = asyncio.Semaphore(3)

                    async def _enrich_one(lid: str):
                        async with sem:
                            try:
                                await discovery_svc.execute_discovery(job_id=f"auto-enrich-{run_id}", lead_id=lid)
                            except Exception:
                                pass

                    await asyncio.gather(*[_enrich_one(str(c["_id"])) for c in candidates])
                    logger.info(
                        f"[AUTO_LEADFINDER] [{clean_email}] Auto-enriched {len(candidates)} leads with missing emails for campaign {run_id}."
                    )
                except Exception as enrich_err:
                    logger.debug(f"[AUTO_LEADFINDER] [{clean_email}] Auto-enrichment skipped: {enrich_err}")

            asyncio.create_task(_auto_enrich_missing_emails())

        # Option 1: If user enabled automatic dispatch to EasyAdServer upon run completion
        # Chain: Auto LeadFinder Completed -> Bulk AI Analysis (pending leads) -> EasyAdServer Dispatch
        user_has_eas_access = bool(user.get("easyadserver_access", False)) if user else False
        eas_mode = settings.get("auto_send_eas_mode") or ("after_completion" if settings.get("auto_send_eas") else "disabled")
        if total_collected > 0 and completion_state["status"] in ("COMPLETED", "PARTIALLY_COMPLETED") and user_has_eas_access and eas_mode == "after_completion" and user_id:
            async def _post_scrape_bulk_ai_and_eas():
                try:
                    # 1. Find all non-hidden, unsent leads for this user
                    uid_conditions: List[Dict[str, Any]] = [
                        {"user_id": user_id},
                        {"assigned_to": user_id},
                        {"assigned_user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
                    ]
                    if ObjectId.is_valid(user_id):
                        uid_conditions.append({"user_id": ObjectId(user_id)})
                        uid_conditions.append({"created_by": user_id})
                        uid_conditions.append({"created_by": ObjectId(user_id)})

                    pending_leads = await db["leads"].find({
                        "$and": [
                            {"$or": uid_conditions},
                            {"visibility": {"$ne": "hidden"}},
                            {"easyadserver_sent": {"$ne": True}},
                        ]
                    }).to_list(length=None)

                    if pending_leads:
                        lead_ids = [str(l["_id"]) for l in pending_leads]
                        try:
                            from app.services.bulk_ai_analysis_service import create_bulk_queue
                            queue, report = await create_bulk_queue(
                                db=db,
                                user_id=user_id,
                                name="Auto LeadFinder Post-Scrape Bulk AI Analysis",
                                lead_ids=lead_ids,
                                filters=None,
                                concurrency=3,
                                reanalyze=False,
                            )
                            if queue:
                                qid_str = str(queue.id)
                                qid_oid = ObjectId(qid_str) if ObjectId.is_valid(qid_str) else qid_str
                                await db["auto_leadfinder_runs"].update_one(
                                    {"_id": run_id},
                                    {"$set": {"eas_bulk_queue_id": qid_str}},
                                )
                                logger.info(
                                    f"[AUTO_LEADFINDER] [{clean_email}] Started post-scrape Bulk AI Analysis queue {qid_str} "
                                    f"for {len(report.get('websites', []))} website(s) before EAS dispatch."
                                )
                                # Poll until Bulk AI Analysis finishes (safety cap: 90 minutes)
                                deadline = asyncio.get_running_loop().time() + 5400
                                while asyncio.get_running_loop().time() < deadline:
                                    await asyncio.sleep(5)
                                    q_doc = await db["ai_analysis_queues"].find_one({"_id": qid_oid})
                                    if not q_doc:
                                        break
                                    q_status = str(q_doc.get("status") or "").strip().upper()
                                    if q_status in ("COMPLETED", "FAILED", "CANCELLED"):
                                        logger.info(
                                            f"[AUTO_LEADFINDER] [{clean_email}] Post-scrape Bulk AI Analysis queue {qid_str} "
                                            f"finished with status '{q_status}'. Proceeding to EAS dispatch."
                                        )
                                        break
                            else:
                                logger.info(
                                    f"[AUTO_LEADFINDER] [{clean_email}] No unanalyzed websites found; proceeding directly to EAS dispatch."
                                )
                        except Exception as bulk_err:
                            logger.warning(
                                f"[AUTO_LEADFINDER] [{clean_email}] Post-scrape Bulk AI Analysis failed/skipped: {bulk_err}. "
                                f"Proceeding to EAS dispatch."
                            )

                    # 2. Dispatch eligible leads to EasyAdServer (duplicates automatically skipped)
                    from app.services.easyadserver_service import dispatch_user_leads_to_easyadserver
                    eas_res = await dispatch_user_leads_to_easyadserver(
                        db=db,
                        user_id=user_id,
                        user_email=clean_email,
                        skip_already_sent=True,
                    )
                    await db["auto_leadfinder_runs"].update_one(
                        {"_id": run_id},
                        {"$set": {
                            "eas_dispatched_at": datetime.now(timezone.utc),
                            "eas_dispatch_result": eas_res.get("message") or ("Success" if eas_res.get("success") else "Failed"),
                        }},
                    )
                    logger.info(f"[AUTO_LEADFINDER] [{clean_email}] Auto EAS dispatch after run {run_id}: {eas_res.get('message')}")
                except Exception as eas_err:
                    logger.warning(f"[AUTO_LEADFINDER] [{clean_email}] Post-scrape Bulk AI + EAS dispatch failed after run {run_id}: {eas_err}")

            asyncio.create_task(_post_scrape_bulk_ai_and_eas())

        if user_id:
            try:
                from app.services.credit_service import FEATURE_AUTO_LEADFINDER
                from app.services.credit_pricing_service import consume_credits_for_feature

                await consume_credits_for_feature(
                    db,
                    user_id=user_id,
                    feature_key=FEATURE_AUTO_LEADFINDER,
                    quantity=1,
                    operation_id=str(run_id),
                    idempotency_key=f"auto_lf:{str(run_id)}",
                    metadata={"trigger_type": trigger_type, "user_email": clean_email, "total_collected": total_collected},
                )
            except Exception as cred_exc:
                logger.warning(f"[AUTO_LEADFINDER] [{clean_email}] Post-run credit deduction warning for run {run_id}: {cred_exc}")

        logger.info(
            f"[AUTO_LEADFINDER] [{clean_email}] Systematic run {run_id} ended with status "
            f"{completion_state['status']}. Total unique: {total_collected}/{target_for_this_run}, "
            f"remaining: {completion_state['remaining_leads']}, duplicates: {total_duplicates}."
        )
        return {
            "status": "success" if completion_state["status"] == "COMPLETED" else "incomplete",
            "run_id": str(run_id),
            "user_email": clean_email,
            "total_collected": total_collected,
            "target_for_this_run": target_for_this_run,
            "remaining_leads": completion_state["remaining_leads"],
            "duplicates_filtered": total_duplicates,
            "localities_processed": localities_processed,
        }

    except Exception as e:
        logger.error(f"[AUTO_LEADFINDER] Error during scraping run for {clean_email}: {e}", exc_info=True)
        final_status = "PARTIALLY_COMPLETED" if total_collected > 0 else "FAILED"
        remaining_target = max(target_for_this_run - total_collected, 0)
        await db["auto_leadfinder_runs"].update_one(
            {"_id": run_id},
            {"$set": {
                "status": final_status,
                "completed_at": datetime.now(timezone.utc),
                "error_message": (
                    f"Partial ({total_collected} leads collected) before error: {e}"
                    if total_collected > 0
                    else f"{e}; {remaining_target} target leads remaining."
                ),
                "total_collected": total_collected,
                "remaining_leads": remaining_target,
                "duplicates_filtered": total_duplicates,
                "localities_processed": localities_processed
            }}
        )
        await db["auto_leadfinder_settings"].update_one(
            {"user_email": {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}},
            {"$set": {"is_running": False, "active_run_id": None}}
        )
        if user_id and total_collected > 0:
            try:
                from app.services.credit_service import FEATURE_AUTO_LEADFINDER
                from app.services.credit_pricing_service import consume_credits_for_feature

                await consume_credits_for_feature(
                    db,
                    user_id=user_id,
                    feature_key=FEATURE_AUTO_LEADFINDER,
                    quantity=1,
                    operation_id=str(run_id),
                    idempotency_key=f"auto_lf:{str(run_id)}",
                    metadata={"trigger_type": trigger_type, "user_email": clean_email, "total_collected": total_collected},
                )
            except Exception as cred_exc:
                logger.warning(f"[AUTO_LEADFINDER] [{clean_email}] Post-partial-run credit deduction warning for run {run_id}: {cred_exc}")

        return {"status": "error", "message": str(e)}


async def run_auto_leadfinder_pipeline(
    trigger_type: str = "SCHEDULED",
    target_user_email: Optional[str] = None,
    run_id: Optional[ObjectId] = None
) -> Dict[str, Any]:
    """
    Main lead discovery pipeline.
    If target_user_email is specified, runs specifically for that user.
    If target_user_email is None (e.g. midnight scheduled job), iterates over all active users with Auto LeadFinder enabled.
    """
    db = get_raw_database()
    if db is None:
        logger.error("[AUTO_LEADFINDER] Database connection unavailable. Aborting.")
        return {"status": "error", "message": "Database unavailable"}

    if target_user_email:
        return await _run_single_user_pipeline(
            clean_email=target_user_email.strip().lower(),
            trigger_type=trigger_type,
            db=db,
            existing_run_id=run_id,
        )

    async with _scraping_lock:
        # Multi-user scheduled execution:
        cursor = db["users"].find({
            "$or": [
                {"email": {"$regex": f"^{re.escape(TARGET_USER_EMAIL)}$", "$options": "i"}},
                {"auto_leadfinder_access": True}
            ],
            "account_status": {"$ne": "Deactivated"}
        })
        users = await cursor.to_list(length=200)

        emails_to_run = set()
        for u in users:
            em = (u.get("email") or "").strip().lower()
            if em:
                # Target user or user with access must not be explicitly disabled
                if em == TARGET_USER_EMAIL.lower() and u.get("auto_leadfinder_access") is False:
                    continue
                if u.get("auto_leadfinder_access") is True or em == TARGET_USER_EMAIL.lower():
                    emails_to_run.add(em)

        logger.info(f"[AUTO_LEADFINDER] Executing scheduled multi-user pipeline for {len(emails_to_run)} accounts: {list(emails_to_run)}")
        results = {}
        for email in sorted(list(emails_to_run)):
            try:
                res = await _run_single_user_pipeline(clean_email=email, trigger_type=trigger_type, db=db)
                results[email] = res
            except Exception as e:
                logger.error(f"[AUTO_LEADFINDER] Pipeline execution failed for {email}: {e}", exc_info=True)
                results[email] = {"status": "error", "message": str(e)}

        return {"status": "completed", "results": results}


def _map_campaign_display_status(run_doc: Dict[str, Any]) -> str:
    raw = str(run_doc.get("status") or "").strip().upper()
    if raw == "RUNNING":
        return "Running"
    if raw == "PAUSED":
        return "Paused"
    if raw == "SCHEDULED":
        return "Scheduled"
    if raw in ("CANCELLED", "STOPPED"):
        return "Cancelled"
    if raw == "FAILED":
        return "Failed"
    if raw == "PARTIALLY_COMPLETED" or run_doc.get("target_not_reached") is True or run_doc.get("completion_reason") == "TARGET_NOT_REACHED":
        return "Target Not Reached"
    if raw == "COMPLETED":
        target = int(run_doc.get("daily_limit_target") or run_doc.get("target_for_this_run") or 500)
        collected = int(run_doc.get("daily_collected_today") or run_doc.get("total_collected") or 0)
        if target > 0 and collected < target and run_doc.get("target_reached") is False:
            return "Target Not Reached"
        return "Completed"
    return raw.title() if raw else "Scheduled"


def _normalize_campaign_record(
    run_doc: Dict[str, Any],
    settings_doc: Optional[Dict[str, Any]] = None,
    linked_jobs: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    cid = str(run_doc.get("_id") or run_doc.get("campaign_id") or "")
    daily_target = int(run_doc.get("daily_limit_target") or (settings_doc or {}).get("daily_limit") or 500)
    unique_leads = int(run_doc.get("total_collected") or 0)
    dups = int(run_doc.get("duplicates_filtered") or 0)

    queue_items = list(run_doc.get("area_queue_items") or run_doc.get("localities_processed") or [])
    areas_scheduled = int(run_doc.get("areas_scheduled") or len(queue_items))
    areas_completed = sum(
        1 for a in queue_items
        if str(a.get("status") or "").lower() in ("completed", "partially completed", "partial")
    )
    areas_failed = sum(1 for a in queue_items if str(a.get("status") or "").lower() == "failed")
    raw_status = str(run_doc.get("status") or "").upper()
    target_reached = bool(run_doc.get("target_reached")) or (daily_target > 0 and unique_leads >= daily_target)
    areas_pending = (
        0
        if (target_reached or raw_status in ("COMPLETED", "CANCELLED", "STOPPED", "FAILED", "PARTIALLY_COMPLETED"))
        else sum(
            1 for a in queue_items
            if str(a.get("status") or "").lower() in ("pending", "scheduled", "running")
        )
    )
    areas_no_results = sum(
        1 for a in queue_items
        if str(a.get("status") or "").lower() in ("no results", "zero_leads", "skipped", "skipped (target reached)")
    )

    progress_pct = min(100.0, round((unique_leads / daily_target) * 100, 1)) if daily_target > 0 else 0.0

    sched_time = run_doc.get("scheduled_time") or (settings_doc or {}).get("schedule_time") or "00:00"
    tz_name = run_doc.get("timezone") or (settings_doc or {}).get("timezone") or "Asia/Kolkata"
    next_exec = get_next_scheduled_run_ist(schedule_time=sched_time, tz_name=tz_name)

    started_at = run_doc.get("started_at")
    completed_at = run_doc.get("completed_at")
    last_exec = completed_at or run_doc.get("last_heartbeat") or started_at

    return {
        "campaign_id": cid,
        "campaign_name": run_doc.get("campaign_name") or f"Auto LeadFinder · {run_doc.get('target_city') or 'All Areas'} ({run_doc.get('run_date') or ''})",
        "source": "Auto LeadFinder",
        "user_email": run_doc.get("user_email"),
        "target_city": run_doc.get("target_city"),
        "daily_target": daily_target,
        "total_leads_generated": unique_leads + dups,
        "unique_leads_count": unique_leads,
        "duplicate_leads_count": dups,
        "areas_scheduled": areas_scheduled,
        "areas_completed": areas_completed,
        "areas_pending": areas_pending,
        "areas_failed": areas_failed,
        "areas_no_results": areas_no_results,
        "campaign_start_at": started_at.isoformat() if isinstance(started_at, datetime) else started_at,
        "last_execution_at": last_exec.isoformat() if isinstance(last_exec, datetime) else last_exec,
        "completed_at": completed_at.isoformat() if isinstance(completed_at, datetime) else completed_at,
        "next_scheduled_execution": next_exec.isoformat(),
        "status": _map_campaign_display_status(run_doc),
        "raw_status": run_doc.get("status"),
        "progress_pct": progress_pct,
        "current_area": run_doc.get("current_area"),
        "next_area": run_doc.get("next_area"),
        "area_queue_items": queue_items,
        "linked_jobs_count": len(linked_jobs) if linked_jobs is not None else len(queue_items),
        "error_message": run_doc.get("error_message"),
    }


async def get_auto_leadfinder_campaigns(
    user_email: Optional[str] = None,
    is_admin: bool = False,
    skip: int = 0,
    limit: int = 20,
    db=None,
) -> Dict[str, Any]:
    if db is None:
        db = get_raw_database()
    if db is None:
        return {"data": [], "total": 0}

    query: Dict[str, Any] = {}
    if not is_admin and user_email:
        clean_email = user_email.strip().lower()
        query["user_email"] = {"$regex": f"^{re.escape(clean_email)}$", "$options": "i"}

    total = await db["auto_leadfinder_runs"].count_documents(query)
    runs = (
        await db["auto_leadfinder_runs"]
        .find(query)
        .sort("started_at", -1)
        .skip(skip)
        .limit(limit)
        .to_list(length=limit)
    )

    settings_cache: Dict[str, Any] = {}
    campaigns = []
    for r in runs:
        em = str(r.get("user_email") or "").strip().lower()
        if em not in settings_cache:
            settings_cache[em] = await db["auto_leadfinder_settings"].find_one(
                {"user_email": {"$regex": f"^{re.escape(em)}$", "$options": "i"}}
            )
        cid = str(r.get("_id"))
        linked_jobs = await db["search_jobs"].find({"campaign_id": cid}, {"_id": 1}).to_list(length=500)
        campaigns.append(_normalize_campaign_record(r, settings_cache.get(em), linked_jobs))

    return {"data": campaigns, "total": total}


async def get_auto_leadfinder_campaign_detail(
    campaign_id: str,
    user_email: Optional[str] = None,
    is_admin: bool = False,
    db=None,
) -> Optional[Dict[str, Any]]:
    if db is None:
        db = get_raw_database()
    if db is None:
        return None
    if not ObjectId.is_valid(campaign_id):
        return None

    run_doc = await db["auto_leadfinder_runs"].find_one({"_id": ObjectId(campaign_id)})
    if not run_doc:
        return None
    if not is_admin and user_email:
        if str(run_doc.get("user_email") or "").strip().lower() != user_email.strip().lower():
            return None

    em = str(run_doc.get("user_email") or "").strip().lower()
    settings_doc = await db["auto_leadfinder_settings"].find_one(
        {"user_email": {"$regex": f"^{re.escape(em)}$", "$options": "i"}}
    )
    linked_jobs = await db["search_jobs"].find({"campaign_id": str(run_doc["_id"])}).sort("created_at", 1).to_list(length=500)
    for j in linked_jobs:
        j["_id"] = str(j["_id"])
        j["job_id"] = j["_id"]

    detail = _normalize_campaign_record(run_doc, settings_doc, linked_jobs)
    detail["search_jobs"] = linked_jobs
    return detail


async def pause_campaign_run(campaign_id: str, user_email: Optional[str] = None, is_admin: bool = False, db=None) -> Dict[str, Any]:
    if db is None:
        db = get_raw_database()
    if not ObjectId.is_valid(campaign_id):
        raise ValueError("Invalid campaign ID")
    run_oid = ObjectId(campaign_id)
    run_doc = await db["auto_leadfinder_runs"].find_one({"_id": run_oid})
    if not run_doc:
        raise ValueError("Campaign not found")
    if not is_admin and user_email and str(run_doc.get("user_email") or "").lower() != user_email.strip().lower():
        raise PermissionError("Not authorized to pause this campaign")

    await db["auto_leadfinder_runs"].update_one(
        {"_id": run_oid},
        {"$set": {"status": "PAUSED", "last_heartbeat": datetime.now(timezone.utc)}},
    )
    if run_doc.get("active_job_id"):
        try:
            from app.services.search_engine.api import search_api
            await search_api.stop_job(str(run_doc["active_job_id"]))
        except Exception:
            pass
    try:
        from app.services.search_engine.api import search_api
        from app.services.search_engine.stop import stop_registry
        active_statuses = ["RUNNING", "QUEUED", "PENDING", "PROCESSING"]
        linked_jobs = await db["search_jobs"].find(
            {"campaign_id": str(run_oid), "status": {"$in": active_statuses}},
            {"_id": 1},
        ).to_list(length=50)
        for sj in linked_jobs:
            sj_id = str(sj["_id"])
            stop_registry.request_stop(sj_id)
            try:
                await search_api.stop_job(sj_id)
            except Exception:
                await db["search_jobs"].update_one(
                    {"_id": sj["_id"], "status": {"$in": active_statuses}},
                    {"$set": {"status": "STOPPED", "completed_at": datetime.now(timezone.utc), "updated_at": datetime.now(timezone.utc)}},
                )
    except Exception:
        pass
    return {"status": "paused", "campaign_id": campaign_id}


async def resume_campaign_run(campaign_id: str, user_email: Optional[str] = None, is_admin: bool = False, db=None) -> Dict[str, Any]:
    if db is None:
        db = get_raw_database()
    if not ObjectId.is_valid(campaign_id):
        raise ValueError("Invalid campaign ID")
    run_oid = ObjectId(campaign_id)
    run_doc = await db["auto_leadfinder_runs"].find_one({"_id": run_oid})
    if not run_doc:
        raise ValueError("Campaign not found")
    if not is_admin and user_email and str(run_doc.get("user_email") or "").lower() != user_email.strip().lower():
        raise PermissionError("Not authorized to resume this campaign")

    target_email = str(run_doc.get("user_email") or user_email or TARGET_USER_EMAIL).strip().lower()
    _stopped_runs.discard(str(run_oid))
    await db["auto_leadfinder_runs"].update_one(
        {"_id": run_oid},
        {"$set": {"status": "RUNNING", "last_heartbeat": datetime.now(timezone.utc)}},
    )
    asyncio.create_task(
        run_auto_leadfinder_pipeline(
            trigger_type="RESUMED",
            target_user_email=target_email,
            run_id=run_oid,
        )
    )
    return {"status": "resumed", "campaign_id": campaign_id}


async def cancel_campaign_run(campaign_id: str, user_email: Optional[str] = None, is_admin: bool = False, db=None) -> Dict[str, Any]:
    if db is None:
        db = get_raw_database()
    if not ObjectId.is_valid(campaign_id):
        raise ValueError("Invalid campaign ID")
    run_oid = ObjectId(campaign_id)
    run_doc = await db["auto_leadfinder_runs"].find_one({"_id": run_oid})
    if not run_doc:
        raise ValueError("Campaign not found")
    if not is_admin and user_email and str(run_doc.get("user_email") or "").lower() != user_email.strip().lower():
        raise PermissionError("Not authorized to cancel this campaign")

    _stopped_runs.add(str(run_oid))
    await db["auto_leadfinder_runs"].update_one(
        {"_id": run_oid},
        {"$set": {"status": "CANCELLED", "completed_at": datetime.now(timezone.utc)}},
    )
    if run_doc.get("active_job_id"):
        try:
            from app.services.search_engine.api import search_api
            await search_api.stop_job(str(run_doc["active_job_id"]))
        except Exception:
            pass
    try:
        from app.services.search_engine.api import search_api
        from app.services.search_engine.stop import stop_registry
        active_statuses = ["RUNNING", "QUEUED", "PENDING", "PROCESSING"]
        linked_jobs = await db["search_jobs"].find(
            {"campaign_id": str(run_oid), "status": {"$in": active_statuses}},
            {"_id": 1},
        ).to_list(length=50)
        for sj in linked_jobs:
            sj_id = str(sj["_id"])
            stop_registry.request_stop(sj_id)
            try:
                await search_api.stop_job(sj_id)
            except Exception:
                await db["search_jobs"].update_one(
                    {"_id": sj["_id"], "status": {"$in": active_statuses}},
                    {"$set": {"status": "STOPPED", "completed_at": datetime.now(timezone.utc), "updated_at": datetime.now(timezone.utc)}},
                )
    except Exception:
        pass
    em = str(run_doc.get("user_email") or "").strip().lower()
    if em:
        await db["auto_leadfinder_settings"].update_one(
            {"user_email": {"$regex": f"^{re.escape(em)}$", "$options": "i"}},
            {"$set": {"is_running": False, "active_run_id": None}},
        )
    return {"status": "cancelled", "campaign_id": campaign_id}


async def resume_interrupted_auto_leadfinder_runs(db=None) -> int:
    """
    Resume any Auto LeadFinder runs that were RUNNING when the server restarted,
    as well as any PARTIALLY_COMPLETED runs from today whose daily target (e.g. 500)
    is still incomplete.
    """
    if db is None:
        db = get_raw_database()
    if db is None:
        return 0

    interrupted = await db["auto_leadfinder_runs"].find({"status": "RUNNING"}).to_list(length=50)
    resumed = 0
    resumed_emails: set[str] = set()
    for run_doc in interrupted:
        em = str(run_doc.get("user_email") or "").strip().lower()
        if not em:
            continue
        resumed += 1
        resumed_emails.add(em)
        logger.info(f"[AUTO_LEADFINDER] Resuming interrupted campaign {run_doc['_id']} for {em} after server restart.")
        asyncio.create_task(
            run_auto_leadfinder_pipeline(
                trigger_type="RESUMED_AFTER_RESTART",
                target_user_email=em,
                run_id=run_doc["_id"],
            )
        )

    # Also auto-resume today's PARTIALLY_COMPLETED runs that fell short of daily_limit
    try:
        active_settings = await db["auto_leadfinder_settings"].find({"is_active": True}).to_list(length=100)
        for s_doc in active_settings:
            em = str(s_doc.get("user_email") or "").strip().lower()
            if not em or em in resumed_emails:
                continue
            is_kutch = em == TARGET_USER_EMAIL.lower()
            if not is_kutch and not s_doc.get("is_configured", False):
                continue

            user_tz_name = s_doc.get("timezone") or "Asia/Kolkata"
            user_tz = _resolve_timezone(user_tz_name)
            today_str = datetime.now(user_tz).strftime("%Y-%m-%d")
            skipped_dates = set(s_doc.get("skipped_schedule_dates") or [])
            if today_str in skipped_dates:
                continue

            daily_limit = max(int(s_doc.get("daily_limit") or 500), 1)
            today_midnight_utc = get_today_midnight_utc(
                tz_name=user_tz_name,
                reset_time=s_doc.get("daily_reset_time") or "00:00",
            )
            user_obj = await get_target_user(user_email=em, db=db)
            uid = str(user_obj["_id"]) if user_obj else None
            today_count = await _count_today_leads(db, em, uid, today_midnight_utc)
            if today_count >= daily_limit:
                continue

            partial_run = await db["auto_leadfinder_runs"].find_one(
                {
                    "user_email": {"$regex": f"^{re.escape(em)}$", "$options": "i"},
                    "$or": [
                        {"run_date": today_str},
                        {"started_at": {"$gte": today_midnight_utc}},
                    ],
                    "status": {"$in": ["PARTIALLY_COMPLETED", "COMPLETED"]},
                    "target_reached": {"$ne": True},
                    "total_collected": {"$lt": daily_limit},
                },
                sort=[("started_at", -1)],
            )
            if partial_run:
                resumed += 1
                resumed_emails.add(em)
                logger.info(
                    f"[AUTO_LEADFINDER] Auto-resuming today's PARTIALLY_COMPLETED campaign "
                    f"{partial_run['_id']} for {em} ({today_count}/{daily_limit} leads collected today)."
                )
                asyncio.create_task(
                    run_auto_leadfinder_pipeline(
                        trigger_type="RESUMED_PARTIAL_TODAY",
                        target_user_email=em,
                        run_id=partial_run["_id"],
                    )
                )
    except Exception as partial_resume_err:
        logger.warning(f"[AUTO_LEADFINDER] Partial-run startup resume check warning: {partial_resume_err}")

    return resumed
