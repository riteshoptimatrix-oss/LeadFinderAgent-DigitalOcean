import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatRelativeActivity,
  formatWorkspaceDate,
  formatWorkspaceDateTime,
  normalizeWorkspaceTimezone,
  parseSafeDate,
} from '../src/lib/dateUtils.ts';

test('parseSafeDate rejects null, empty strings, and malformed values without Invalid Date', () => {
  const invalidInputs = [
    null,
    undefined,
    '',
    '   ',
    'Invalid Date',
    'null',
    'undefined',
    'N/A',
    'Never',
    Number.NaN,
    Number.POSITIVE_INFINITY,
    true,
    false,
    '2026-02-31',
    'not-a-timestamp',
  ];

  for (const input of invalidInputs) {
    assert.equal(parseSafeDate(input), null, `Expected null for ${String(input)}`);
    assert.equal(formatWorkspaceDate(input, 'America/New_York', '—'), '—');
    assert.equal(formatWorkspaceDateTime(input, 'America/New_York', 'Never'), 'Never');
  }
});

test('parseSafeDate handles Unix epoch 0, seconds, milliseconds, and naive UTC ISO strings', () => {
  const epoch = parseSafeDate(0);
  assert.ok(epoch instanceof Date);
  assert.equal(epoch.toISOString(), '1970-01-01T00:00:00.000Z');

  const fromSeconds = parseSafeDate(1700000000);
  assert.equal(fromSeconds?.toISOString(), '2023-11-14T22:13:20.000Z');

  const fromMillis = parseSafeDate(1700000000000);
  assert.equal(fromMillis?.toISOString(), '2023-11-14T22:13:20.000Z');

  const fromNaiveIso = parseSafeDate('2026-12-02T15:30:00');
  assert.equal(fromNaiveIso?.toISOString(), '2026-12-02T15:30:00.000Z');

  const fromMongoWrapper = parseSafeDate({ $date: '2026-12-02T15:30:00Z' });
  assert.equal(fromMongoWrapper?.toISOString(), '2026-12-02T15:30:00.000Z');
});

test('normalizeWorkspaceTimezone converts legacy labels and falls back safely', () => {
  assert.equal(normalizeWorkspaceTimezone('UTC-08:00 (Pacific Time)'), 'America/Los_Angeles');
  assert.equal(normalizeWorkspaceTimezone('UTC-05:00 (Eastern Time)'), 'America/New_York');
  assert.equal(normalizeWorkspaceTimezone('UTC+05:30 (IST)'), 'Asia/Kolkata');
  assert.equal(normalizeWorkspaceTimezone('America/Chicago'), 'America/Chicago');
  assert.equal(normalizeWorkspaceTimezone('Invalid/Zone'), 'UTC');
  assert.equal(normalizeWorkspaceTimezone(null), 'UTC');
});

test('formatWorkspaceDate and formatWorkspaceDateTime convert UTC timestamps across timezones', () => {
  // 2026-12-03T02:30:00Z is still Dec 2 in America/New_York (9:30 PM EST) and Dec 3 in Asia/Kolkata (8:00 AM IST)
  const utcIso = '2026-12-03T02:30:00Z';

  assert.equal(formatWorkspaceDate(utcIso, 'America/New_York'), 'Dec 2, 2026');
  assert.equal(formatWorkspaceDate(utcIso, 'Asia/Kolkata'), 'Dec 3, 2026');

  const nyFormatted = formatWorkspaceDateTime(utcIso, 'America/New_York', 'Never', false);
  assert.match(nyFormatted, /Dec 2, 2026.*9:30 PM/);

  const istFormatted = formatWorkspaceDateTime(utcIso, 'Asia/Kolkata', 'Never', false);
  assert.match(istFormatted, /Dec 3, 2026.*8:00 AM/);
});

test('formatRelativeActivity formats relative windows cleanly', () => {
  const nowMs = Date.parse('2026-12-02T12:00:00Z');
  assert.equal(formatRelativeActivity('2026-12-02T11:55:00Z', nowMs), '5m ago');
  assert.equal(formatRelativeActivity('2026-12-02T09:00:00Z', nowMs), '3h ago');
  assert.equal(formatRelativeActivity('2026-11-30T12:00:00Z', nowMs), '2d ago');
  assert.equal(formatRelativeActivity(null, nowMs), 'Never');
});
