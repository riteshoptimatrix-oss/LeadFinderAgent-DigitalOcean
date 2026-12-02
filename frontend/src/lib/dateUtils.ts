export interface TimezoneOption {
  value: string;
  label: string;
}

export const DEFAULT_WORKSPACE_TIMEZONE = 'UTC';

export const WORKSPACE_TIMEZONE_OPTIONS: TimezoneOption[] = [
  { value: 'America/New_York', label: 'Eastern Time (ET)' },
  { value: 'America/Chicago', label: 'Central Time (CT)' },
  { value: 'America/Denver', label: 'Mountain Time (MT)' },
  { value: 'America/Los_Angeles', label: 'Pacific Time (PT)' },
  { value: 'UTC', label: 'UTC (GMT)' },
  { value: 'Europe/London', label: 'London (GMT/BST)' },
  { value: 'Europe/Berlin', label: 'Berlin (CET/CEST)' },
  { value: 'Asia/Dubai', label: 'Dubai (GST)' },
  { value: 'Asia/Kolkata', label: 'India (IST)' },
  { value: 'Asia/Singapore', label: 'Singapore (SGT)' },
  { value: 'Asia/Tokyo', label: 'Tokyo (JST)' },
  { value: 'Australia/Sydney', label: 'Sydney (AET)' },
];

const LEGACY_TIMEZONE_MAP: Record<string, string> = {
  'utc-08:00 (pacific time)': 'America/Los_Angeles',
  'utc-07:00 (mountain time)': 'America/Denver',
  'utc-06:00 (central time)': 'America/Chicago',
  'utc-05:00 (eastern time)': 'America/New_York',
  'utc+00:00 (gmt)': 'UTC',
  'utc+05:30 (ist)': 'Asia/Kolkata',
  'pacific time': 'America/Los_Angeles',
  'eastern time': 'America/New_York',
  'central time': 'America/Chicago',
  'mountain time': 'America/Denver',
  pst: 'America/Los_Angeles',
  pdt: 'America/Los_Angeles',
  est: 'America/New_York',
  edt: 'America/New_York',
  cst: 'America/Chicago',
  cdt: 'America/Chicago',
  mst: 'America/Denver',
  mdt: 'America/Denver',
  ist: 'Asia/Kolkata',
  gmt: 'UTC',
  utc: 'UTC',
  z: 'UTC',
};

const OFFSET_TO_IANA: Record<string, string> = {
  '-08:00': 'America/Los_Angeles',
  '-07:00': 'America/Denver',
  '-06:00': 'America/Chicago',
  '-05:00': 'America/New_York',
  '+00:00': 'UTC',
  '-00:00': 'UTC',
  '+01:00': 'Europe/Berlin',
  '+04:00': 'Asia/Dubai',
  '+05:30': 'Asia/Kolkata',
  '+08:00': 'Asia/Singapore',
  '+09:00': 'Asia/Tokyo',
  '+10:00': 'Australia/Sydney',
};

const INVALID_DATE_STRINGS = new Set([
  '',
  'null',
  'none',
  'undefined',
  'nan',
  'invalid date',
  'n/a',
  'na',
  'never',
  '-',
  '—',
]);

const NUMERIC_RE = /^-?\d+(\.\d+)?$/;
const OFFSET_RE = /(?:UTC|GMT)\s*([+-]\d{2}:\d{2})/i;
const NAIVE_ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})/;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/**
 * Normalize legacy labels ("UTC-08:00 (Pacific Time)"), abbreviations, or IANA strings
 * into a guaranteed valid IANA timezone identifier for Intl.DateTimeFormat.
 */
export function normalizeWorkspaceTimezone(rawTz?: string | null): string {
  if (!rawTz || typeof rawTz !== 'string') return DEFAULT_WORKSPACE_TIMEZONE;
  const trimmed = rawTz.trim();
  if (!trimmed) return DEFAULT_WORKSPACE_TIMEZONE;

  const mapped = LEGACY_TIMEZONE_MAP[trimmed.toLowerCase()];
  if (mapped) return mapped;

  const offsetMatch = OFFSET_RE.exec(trimmed);
  if (offsetMatch && OFFSET_TO_IANA[offsetMatch[1]]) {
    return OFFSET_TO_IANA[offsetMatch[1]];
  }

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed }).format(new Date(0));
    return trimmed;
  } catch {
    return DEFAULT_WORKSPACE_TIMEZONE;
  }
}

/**
 * Defensively parse Date instances, UTC/offset ISO strings, naive ISO timestamps,
 * Unix epoch numbers (seconds or milliseconds, including 0), and Mongo {$date} wrappers.
 * Returns null instead of producing an Invalid Date.
 */
export function parseSafeDate(value: unknown): Date | null {
  if (value === null || value === undefined || typeof value === 'boolean') {
    return null;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }

  if (typeof value === 'object') {
    const maybeMongoDate = (value as Record<string, unknown>)?.$date;
    if (maybeMongoDate !== undefined) {
      return parseSafeDate(maybeMongoDate);
    }
    return null;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    // Treat magnitude below 1e12 as Unix seconds (~up to year 33658 in seconds vs 1970-2001+ ms)
    const ms = Math.abs(value) < 1e12 ? value * 1000 : value;
    const dt = new Date(ms);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  if (typeof value === 'string') {
    const text = value.trim();
    if (INVALID_DATE_STRINGS.has(text.toLowerCase())) {
      return null;
    }

    if (NUMERIC_RE.test(text)) {
      const numeric = Number(text);
      return parseSafeDate(numeric);
    }

    const prefixMatch = ISO_PREFIX_RE.exec(text);
    if (prefixMatch) {
      const year = Number(prefixMatch[1]);
      const month = Number(prefixMatch[2]);
      const day = Number(prefixMatch[3]);
      if (!isValidCalendarDate(year, month, day)) {
        return null;
      }
    }

    let normalized = text;
    if (DATE_ONLY_RE.test(text)) {
      normalized = `${text}T00:00:00Z`;
    } else if (NAIVE_ISO_DATETIME_RE.test(text)) {
      normalized = `${text.replace(' ', 'T')}Z`;
    }

    const dt = new Date(normalized);
    if (Number.isNaN(dt.getTime())) {
      return null;
    }
    return dt;
  }

  return null;
}

export function formatWorkspaceDate(
  value: unknown,
  timeZone?: string | null,
  fallback = '—'
): string {
  const dt = parseSafeDate(value);
  if (!dt) return fallback;

  const tz = normalizeWorkspaceTimezone(timeZone);
  try {
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(dt);
    return !formatted || formatted === 'Invalid Date' ? fallback : formatted;
  } catch {
    return fallback;
  }
}

export function formatWorkspaceDateTime(
  value: unknown,
  timeZone?: string | null,
  fallback = 'Never',
  includeZone = true
): string {
  const dt = parseSafeDate(value);
  if (!dt) return fallback;

  const tz = normalizeWorkspaceTimezone(timeZone);
  try {
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      ...(includeZone ? { timeZoneName: 'short' } : {}),
    }).format(dt);
    return !formatted || formatted === 'Invalid Date' ? fallback : formatted;
  } catch {
    return fallback;
  }
}

export function formatWorkspaceDateTooltip(
  value: unknown,
  timeZone?: string | null
): string | undefined {
  const dt = parseSafeDate(value);
  if (!dt) return undefined;
  const localStr = formatWorkspaceDateTime(dt, timeZone, '', true);
  if (!localStr) return undefined;
  return `${localStr} (UTC: ${dt.toISOString()})`;
}

export function formatRelativeActivity(
  value: unknown,
  nowRef: Date | number = Date.now()
): string {
  const dt = parseSafeDate(value);
  if (!dt) return 'Never';
  const nowMs = nowRef instanceof Date ? nowRef.getTime() : nowRef;
  const diffSec = Math.max(0, Math.floor((nowMs - dt.getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays <= 7) return `${diffDays}d ago`;
  return formatWorkspaceDate(dt, 'UTC', '—');
}

export function getTimezoneShortCode(timeZone?: string | null): string {
  const tz = normalizeWorkspaceTimezone(timeZone);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'short',
    }).formatToParts(new Date());
    return parts.find((p) => p.type === 'timeZoneName')?.value || tz;
  } catch {
    return tz;
  }
}
