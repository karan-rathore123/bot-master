import * as chrono from 'chrono-node';

// Chrono normally treats words like "eat", "est" or "pst" as timezone names, so
// "4:16pm eat snacks" became 4:16pm East Africa Time and lost the word "eat".
// Times always use the bot's timezone, so we turn timezone detection off.
const parser = chrono.casual.clone();
parser.refiners = parser.refiners.filter((r) => !/timezone/i.test(r.constructor.name));
export const timezoneDetectionDisabled = parser.refiners.length < chrono.casual.refiners.length;

const MAX_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;

/** Offset of an IANA timezone (e.g. "Asia/Kolkata") from UTC in minutes, at the given moment. */
export function timezoneOffsetMinutes(timeZone, at = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(at);
  const name = parts.find((p) => p.type === 'timeZoneName')?.value || 'GMT';
  const m = name.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  if (!m) return 0;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3] || 0));
}

/**
 * Parses things like "tomorrow 9am pay fees", "in 10 minutes drink water",
 * or "pay fees on 15 Dec at 6pm".
 * Returns { remindAt, text } or { error }.
 */
export function parseReminder(input, { now = new Date(), timezone = 'UTC' } = {}) {
  const raw = (input || '').trim();
  if (!raw) return { error: 'empty' };

  const results = parser.parse(raw, { instant: now, timezone: timezoneOffsetMinutes(timezone, now) }, { forwardDate: true });
  if (!results.length) return { error: 'no_time' };

  const hit = results[0];
  const remindAt = hit.start.date();

  const text = (raw.slice(0, hit.index) + ' ' + raw.slice(hit.index + hit.text.length))
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(to|that|about|,|-|:)\s+/i, '')
    .replace(/\s+(at|on|by)$/i, '')
    .trim();

  if (!text) return { error: 'no_text' };
  if (remindAt.getTime() <= now.getTime()) return { error: 'past' };
  if (remindAt.getTime() - now.getTime() > MAX_AHEAD_MS) return { error: 'too_far' };
  return { remindAt, text: text.slice(0, 1000) };
}

export function formatWhen(date, timezone) {
  return new Intl.DateTimeFormat('en-IN', { timeZone: timezone, dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
