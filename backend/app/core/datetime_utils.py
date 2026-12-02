import math
import re
from datetime import date, datetime, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from bson import ObjectId

DEFAULT_WORKSPACE_TIMEZONE = "UTC"

SUPPORTED_WORKSPACE_TIMEZONES = [
    {"value": "America/New_York", "label": "Eastern Time (US & Canada) — ET"},
    {"value": "America/Chicago", "label": "Central Time (US & Canada) — CT"},
    {"value": "America/Denver", "label": "Mountain Time (US & Canada) — MT"},
    {"value": "America/Los_Angeles", "label": "Pacific Time (US & Canada) — PT"},
    {"value": "UTC", "label": "Coordinated Universal Time — UTC"},
    {"value": "Europe/London", "label": "London — GMT / BST"},
    {"value": "Europe/Berlin", "label": "Central European Time — CET"},
    {"value": "Asia/Dubai", "label": "Gulf Standard Time — GST"},
    {"value": "Asia/Kolkata", "label": "India Standard Time — IST"},
    {"value": "Asia/Singapore", "label": "Singapore Time — SGT"},
    {"value": "Asia/Tokyo", "label": "Japan Standard Time — JST"},
    {"value": "Australia/Sydney", "label": "Australian Eastern Time — AET"},
]

LEGACY_TIMEZONE_ALIASES = {
    "utc-08:00 (pacific time)": "America/Los_Angeles",
    "utc-07:00 (mountain time)": "America/Denver",
    "utc-06:00 (central time)": "America/Chicago",
    "utc-05:00 (eastern time)": "America/New_York",
    "utc+00:00 (gmt)": "UTC",
    "utc+05:30 (ist)": "Asia/Kolkata",
    "pacific time": "America/Los_Angeles",
    "eastern time": "America/New_York",
    "central time": "America/Chicago",
    "mountain time": "America/Denver",
    "pst": "America/Los_Angeles",
    "pdt": "America/Los_Angeles",
    "est": "America/New_York",
    "edt": "America/New_York",
    "cst": "America/Chicago",
    "cdt": "America/Chicago",
    "mst": "America/Denver",
    "mdt": "America/Denver",
    "ist": "Asia/Kolkata",
    "gmt": "UTC",
    "utc": "UTC",
    "z": "UTC",
}

_OFFSET_TO_IANA = {
    "-08:00": "America/Los_Angeles",
    "-07:00": "America/Denver",
    "-06:00": "America/Chicago",
    "-05:00": "America/New_York",
    "+00:00": "UTC",
    "-00:00": "UTC",
    "+01:00": "Europe/Berlin",
    "+04:00": "Asia/Dubai",
    "+05:30": "Asia/Kolkata",
    "+08:00": "Asia/Singapore",
    "+09:00": "Asia/Tokyo",
    "+10:00": "Australia/Sydney",
}

_INVALID_DATE_STRINGS = {
    "",
    "null",
    "none",
    "undefined",
    "nan",
    "invalid date",
    "n/a",
    "na",
    "never",
    "-",
    "—",
}

_NUMERIC_RE = re.compile(r"^-?\d+(\.\d+)?$")
_OFFSET_LABEL_RE = re.compile(r"(?:UTC|GMT)\s*([+-]\d{2}:\d{2})", re.IGNORECASE)


def normalize_workspace_timezone(raw_tz: Optional[str]) -> str:
    """Normalize display labels or IANA timezone strings to a valid IANA zone name."""
    if not raw_tz or not isinstance(raw_tz, str):
        return DEFAULT_WORKSPACE_TIMEZONE

    cleaned = raw_tz.strip()
    if not cleaned:
        return DEFAULT_WORKSPACE_TIMEZONE

    alias = LEGACY_TIMEZONE_ALIASES.get(cleaned.lower())
    if alias:
        return alias

    offset_match = _OFFSET_LABEL_RE.search(cleaned)
    if offset_match:
        mapped = _OFFSET_TO_IANA.get(offset_match.group(1))
        if mapped:
            return mapped

    try:
        ZoneInfo(cleaned)
        return cleaned
    except (ZoneInfoNotFoundError, ValueError, KeyError):
        return DEFAULT_WORKSPACE_TIMEZONE


def parse_safe_utc_datetime(value: Any) -> Optional[datetime]:
    """
    Defensively parse datetimes, ISO strings, Unix epochs (seconds or ms),
    and Mongo {$date} wrappers into timezone-aware UTC datetime objects.
    Returns None for null/empty/malformed inputs instead of raising.
    """
    if value is None or isinstance(value, bool):
        return None

    if isinstance(value, dict) and "$date" in value:
        return parse_safe_utc_datetime(value.get("$date"))

    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)

    if isinstance(value, date):
        return datetime(value.year, value.month, value.day, tzinfo=timezone.utc)

    if isinstance(value, (int, float)):
        if not math.isfinite(value):
            return None
        seconds = value / 1000.0 if abs(value) >= 1e12 else float(value)
        try:
            return datetime.fromtimestamp(seconds, tz=timezone.utc)
        except (OSError, OverflowError, ValueError):
            return None

    if isinstance(value, str):
        text = value.strip()
        if text.lower() in _INVALID_DATE_STRINGS:
            return None

        if _NUMERIC_RE.match(text):
            try:
                return parse_safe_utc_datetime(float(text))
            except ValueError:
                return None

        iso_candidate = text[:-1] + "+00:00" if text.endswith(("Z", "z")) else text
        try:
            parsed = datetime.fromisoformat(iso_candidate)
            if parsed.tzinfo is None:
                return parsed.replace(tzinfo=timezone.utc)
            return parsed.astimezone(timezone.utc)
        except ValueError:
            pass

        for fmt in ("%Y-%m-%d %H:%M:%S.%f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
            try:
                return datetime.strptime(text, fmt).replace(tzinfo=timezone.utc)
            except ValueError:
                continue

        return None

    return None


def format_utc_iso(value: Any) -> Optional[str]:
    """Serialize any valid date-like value as a canonical UTC ISO-8601 Z string."""
    dt = parse_safe_utc_datetime(value)
    if dt is None:
        return None
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def format_datetime_in_timezone(
    value: Any,
    tz_name: Optional[str] = None,
    fmt: str = "%Y-%m-%d %H:%M %Z",
) -> Optional[str]:
    """Format a timestamp into the target workspace timezone (returning None if invalid)."""
    dt = parse_safe_utc_datetime(value)
    if dt is None:
        return None
    normalized_tz = normalize_workspace_timezone(tz_name)
    try:
        zone = ZoneInfo(normalized_tz)
    except (ZoneInfoNotFoundError, ValueError, KeyError):
        zone = timezone.utc
    return dt.astimezone(zone).strftime(fmt)


def sanitize_mongo_doc(doc: Any) -> Any:
    """Recursively convert ObjectIds to strings and datetimes to UTC Z ISO strings."""
    if isinstance(doc, dict):
        cleaned = {}
        for k, v in doc.items():
            if isinstance(v, ObjectId):
                cleaned[k] = str(v)
            elif isinstance(v, datetime):
                cleaned[k] = format_utc_iso(v)
            elif isinstance(v, (dict, list)):
                cleaned[k] = sanitize_mongo_doc(v)
            else:
                cleaned[k] = v
        return cleaned
    if isinstance(doc, list):
        return [sanitize_mongo_doc(item) for item in doc]
    if isinstance(doc, ObjectId):
        return str(doc)
    if isinstance(doc, datetime):
        return format_utc_iso(doc)
    return doc
