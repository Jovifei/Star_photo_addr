// Night-window helpers (ported from star-weather's time.js, timezone-aware).
//
// Times coming from Open-Meteo (`timezone=auto`) are already expressed in the
// location's LOCAL wall-clock as "YYYY-MM-DDTHH:mm". The observation window is
// faithful to perseids: 20:00 of the evening date → 05:00 the next morning
// (NOT the old 18:00–06:00 window).
//
// To compute astronomy we must recover the true UTC instant behind a local
// wall-clock string. We do that with the location's `utcOffsetSeconds`.

import {
  CHINA_BOUNDS,
  METEOR_SHOWER_NIGHTS,
  NIGHT_END,
  NIGHT_START,
} from "./constants";

/** Parse a local "YYYY-MM-DDTHH:mm" string into the true UTC instant. */
export function parseProviderTime(
  value: string,
  utcOffsetSeconds = 0,
): Date {
  const normalized = value.length === 16 ? `${value}:00` : value;
  const asIfUtc = Date.parse(`${normalized}Z`);
  return new Date(asIfUtc - utcOffsetSeconds * 1000);
}

// A formatter is reusable across dates. Creating one for every forecast hour
// makes seven-night candidate comparison block the browser's main thread.
const dateKeyFormatters = new Map<string, Intl.DateTimeFormat>();
const DATE_KEY_FORMATTER_LIMIT = 32;
const hourFormatters = new Map<string, Intl.DateTimeFormat>();
let calendarWeekdayFormatter: Intl.DateTimeFormat | undefined;

function localHour(date: Date, timeZone: string): number {
  let formatter = hourFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone, hour: "2-digit", hourCycle: "h23",
    });
    hourFormatters.set(timeZone, formatter);
    if (hourFormatters.size > DATE_KEY_FORMATTER_LIMIT) {
      hourFormatters.delete(hourFormatters.keys().next().value!);
    }
  }
  return Number(formatter.format(date));
}

/** Local date key (en-CA => YYYY-MM-DD) for a given Date in a timezone. */
export function localDateKey(date: Date, timeZone = "UTC"): string {
  // Calendar arithmetic uses UTC repeatedly for every forecast hour. Avoid an
  // ICU format call for ordinary ISO years, retaining Intl's error/era behavior
  // for invalid dates and years outside the product's four-digit date keys.
  const year = date.getUTCFullYear();
  if (timeZone === "UTC" && year >= 1000 && year <= 9999) {
    return `${String(year).padStart(4, "0")}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
  }
  let formatter = dateKeyFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    });
    dateKeyFormatters.set(timeZone, formatter);
    if (dateKeyFormatters.size > DATE_KEY_FORMATTER_LIMIT) {
      dateKeyFormatters.delete(dateKeyFormatters.keys().next().value!);
    }
  }
  return formatter.format(date);
}

export function addDays(dateKey: string, count: number, timeZone = "UTC"): string {
  const base = new Date(`${dateKey}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + count);
  return localDateKey(base, timeZone);
}

/** The fixed 11 Perseids observation nights (evening-date keys). */
export function meteorShowerNightKeys(): string[] {
  return [...METEOR_SHOWER_NIGHTS];
}

/**
 * Upcoming nights relative to `now`. If it is already past the local 07:00 the
 * first night is "today" (evening), otherwise we start from "yesterday" so the
 * current ongoing night is included. Falls back to the fixed shower window.
 */
export function nextNightKeys(days: number, now = new Date()): string[] {
  const timeZone = "Asia/Shanghai";
  const today = localDateKey(now, timeZone);
  const hour = localHour(now, timeZone);
  const first = hour >= 7 ? today : addDays(today, -1, timeZone);
  return Array.from({ length: days }, (_, index) =>
    addDays(first, index, timeZone),
  );
}

/** The evening-date key for the currently running night, or tonight in daytime. */
export function currentNightKey(
  now = new Date(),
  timeZone = "Asia/Shanghai",
): string {
  const today = localDateKey(now, timeZone);
  const hour = localHour(now, timeZone);
  if (hour <= NIGHT_END) return addDays(today, -1, timeZone);
  return today;
}

/** Pick the first useful local forecast hour for the home page. */
export function initialForecastTime(
  now = new Date(),
  timeZone = "Asia/Shanghai",
): string {
  const today = localDateKey(now, timeZone);
  const hour = localHour(now, timeZone);
  // The map is a current-conditions surface first.  The hourly matrix keeps
  // its fixed 20:00–05:00 night window, but the map must not jump forward to
  // 20:00 while the user is still in the daytime (or to the previous night
  // after 05:00).  The forecast API provides daytime hours as well, so retain
  // the current local hour and let the matrix remain an independent view.
  return `${today}T${pad2(hour)}:00`;
}

/** Matrix position for a night-window hour (20:00..05:00). */
export function nightHourIndex(timeString: string): number {
  const hour = Number(timeString.slice(11, 13));
  if (!Number.isFinite(hour)) return 0;
  if (hour >= NIGHT_START) return hour - NIGHT_START;
  if (hour <= NIGHT_END) return 24 - NIGHT_START + hour;
  return 0;
}

/** Whether a local hourly time string belongs to the night of `nightKey`. */
export function isInNight(timeString: string, nightKey: string): boolean {
  const next = addDays(nightKey, 1);
  const hour = Number(timeString.slice(11, 13));
  return (
    (timeString.startsWith(nightKey) && hour >= NIGHT_START) ||
    (timeString.startsWith(next) && hour <= NIGHT_END)
  );
}

/** The `count` consecutive night keys starting at `startKey` (inclusive). */
export function nightRangeKeys(startKey: string, count: number): string[] {
  return Array.from({ length: Math.max(1, count) }, (_, i) =>
    addDays(startKey, i),
  );
}

/** Add hours to a provider wall-clock value without using the browser timezone. */
export function addForecastHours(timeString: string, hours: number): string {
  const value = timeString.slice(0, 16);
  const date = new Date(`${value}:00Z`);
  if (!Number.isFinite(date.getTime())) return timeString;
  date.setUTCHours(date.getUTCHours() + hours);
  return date.toISOString().slice(0, 16);
}

/** Build a contiguous hourly window for the score-time control. */
export function forecastTimeWindow(startTime: string, hours = 72): string[] {
  return Array.from({ length: Math.max(1, hours + 1) }, (_, index) =>
    addForecastHours(startTime, index),
  );
}

/**
 * Return the evening-date key whose 07:00–next-day 15:00 provider slice
 * contains a selected forecast hour. Hours before 07:00 belong to the
 * previous evening's slice so 00:00–06:00 can still be scored.
 */
export function scoreDateForForecastTime(
  timeString: string | null | undefined,
  fallback: string,
): string {
  if (!timeString || timeString.length < 13) return fallback;
  const date = timeString.slice(0, 10);
  const hour = Number(timeString.slice(11, 13));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(hour)) return fallback;
  return hour < 7 ? addDays(date, -1) : date;
}

/** Whether an hourly string belongs to ANY of the given night keys. */
export function isInNightRange(timeString: string, nightKeys: string[]): boolean {
  return nightKeys.some((key) => isInNight(timeString, key));
}

/** Number of hourly ticks in a single night window: 20→23 (4h) + 00→05 (6h) = 10. */
export const HOURS_PER_NIGHT = (24 - NIGHT_START) + (NIGHT_END + 1);

export function buildNightTimes(nightKey: string): string[] {
  const [year, month, day] = nightKey.split("-").map(Number);
  return Array.from({ length: HOURS_PER_NIGHT }, (_, index) => {
    const hour = (NIGHT_START + index) % 24;
    const offset = hour <= NIGHT_END ? 1 : 0;
    const date = new Date(Date.UTC(year, month - 1, day + offset));
    return `${date.toISOString().slice(0, 10)}T${pad2(hour)}:00`;
  });
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Human-readable night window, e.g. "20:00–次日05:00". */
const NIGHT_WINDOW_TEXT = `${pad2(NIGHT_START)}:00–次日${pad2(NIGHT_END)}:00`;

/**
 * Night label anchored on the EVENING date (the night of 8/7 runs 8/7 20:00 →
 * 8/8 05:00, and is always keyed by "2026-08-07").
 *
 * - `compact = false` → "8月7日 周三 夜间（20:00–次日05:00）" (full, for tooltips)
 * - `compact = true`  → "8月7日 周五" (short, with the full calendar date)
 *
 * The explicit "夜间（…）" suffix makes the cross-midnight semantics obvious so
 * users never mistake a 01:00 reading for the same calendar day.
 */
export function formatNightLabel(dateKey: string, compact = false): string {
  const calendarDate = formatCalendarDate(dateKey);
  if (calendarDate === dateKey) return dateKey;
  if (compact) return calendarDate;
  return `${calendarDate} 夜间（${NIGHT_WINDOW_TEXT}）`;
}

/** Calendar date label shared by all four product entry points. */
export function formatCalendarDate(dateKey: string): string {
  const [, m, d] = dateKey.split("-");
  const month = Number(m);
  const day = Number(d);
  if (!Number.isFinite(month) || !Number.isFinite(day)) return dateKey;
  calendarWeekdayFormatter ??= new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    weekday: "short",
  });
  const weekday = calendarWeekdayFormatter.format(new Date(`${dateKey}T12:00:00Z`));
  return `${month}月${day}日 ${weekday}`;
}

export function formatCompactCalendarDate(dateKey: string): string {
  const calendar = formatCalendarDate(dateKey);
  if (calendar === dateKey) return dateKey;
  const [, month, day] = dateKey.split("-").map(Number);
  return `${month}.${day} ${calendar.slice(calendar.indexOf(" ") + 1)}`;
}

/** Relative selector label, retaining the actual calendar date for clarity. */
export function formatRelativeDateLabel(dateKey: string, referenceDate: string): string {
  const target = Date.parse(`${dateKey}T12:00:00Z`);
  const reference = Date.parse(`${referenceDate}T12:00:00Z`);
  const offset = Number.isFinite(target) && Number.isFinite(reference)
    ? Math.round((target - reference) / 86_400_000)
    : null;
  const relative = offset === 0 ? "今日" : offset === 1 ? "明日" : offset === 2 ? "后日" : null;
  return relative ? `${relative} · ${formatCompactCalendarDate(dateKey)}` : formatCompactCalendarDate(dateKey);
}

/**
 * "HH:mm" from a local hourly time string.
 *
 * Kept for backwards compatibility — `scoring.ts` builds `windowLabel` with it
 * (e.g. "20:00–02:00（6h）") and compact UI slots (timeline endpoints) rely on
 * the un-suffixed form. Do NOT change this signature or behaviour; use
 * `formatHourWithDate` when a next-day hint is needed.
 */
export function formatHour(timeString: string): string {
  return timeString.slice(11, 16);
}

/**
 * Hour label with an explicit cross-midnight hint, relative to `nightKey`.
 *
 *   20:00–23:00 → "20:00"
 *   00:00–05:00 → "01:00（次日）"
 *
 * Resolution order:
 *   1. If both the time string's date part and `nightKey` are full "YYYY-MM-DD"
 *      keys, a mismatch means the reading belongs to the morning after.
 *   2. Otherwise fall back to the hour: anything at or before `NIGHT_END` is
 *      treated as next-day.
 */
export function formatHourWithDate(timeString: string, nightKey: string): string {
  const hhmm = timeString.slice(11, 16);
  const datePart = timeString.slice(0, 10);
  const hour = Number(timeString.slice(11, 13));
  const isNextDay =
    datePart.length === 10 && nightKey.length === 10
      ? datePart !== nightKey
      : Number.isFinite(hour) && hour <= NIGHT_END;
  return isNextDay ? `${hhmm}（次日）` : hhmm;
}

export function relativeFreshness(isoString?: string | null): string {
  if (!isoString) return "尚未更新";
  const minutes = Math.max(
    0,
    Math.round((Date.now() - new Date(isoString).getTime()) / 60000),
  );
  if (minutes < 1) return "刚刚更新";
  if (minutes < 60) return `${minutes} 分钟前更新`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时前更新`;
}

/** Whether a coordinate falls inside the China VIIRS enhancement bounds. */
export function isInChinaBounds(latitude: number, longitude: number): boolean {
  return (
    longitude >= CHINA_BOUNDS.west &&
    longitude <= CHINA_BOUNDS.east &&
    latitude >= CHINA_BOUNDS.south &&
    latitude <= CHINA_BOUNDS.north
  );
}
