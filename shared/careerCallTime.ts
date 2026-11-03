const formatters = new Map<string, Intl.DateTimeFormat>();
const candidateCache = new Map<string, string[]>();

export function validCallTimezone(zone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function zonedCallInput(value: string | number | Date, zone: string) {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
    formatters.set(zone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(new Date(value)).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** Return both instants during a repeated DST hour, and none for a skipped hour. */
export function callTimeCandidates(input: string, zone: string): string[] {
  const key = zone + ":" + input;
  const cached = candidateCache.get(key);
  if (cached) return cached;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) return [];
  const naive = Date.parse(input + ":00Z");
  if (!Number.isFinite(naive) || new Date(naive).toISOString().slice(0, 16) !== input) return [];
  const offsets = new Set<number>();
  for (let hour = -36; hour <= 36; hour += 6) {
    const sample = naive + hour * 3600000;
    offsets.add(Date.parse(zonedCallInput(sample, zone) + ":00Z") - sample);
  }
  const candidates = [...offsets].map(offset => new Date(naive - offset).toISOString())
    .filter(iso => zonedCallInput(iso, zone) === input).sort();
  if (candidateCache.size > 5000) candidateCache.clear();
  candidateCache.set(key, candidates);
  return candidates;
}

export function callTimeToIso(input: string, zone: string, preferred?: string) {
  const candidates = callTimeCandidates(input, zone);
  if (!candidates.length) throw new Error("This time does not exist in the selected timezone. Choose another time (daylight saving may skip this hour).");
  if (preferred && candidates.includes(new Date(preferred).toISOString())) return new Date(preferred).toISOString();
  return candidates[0];
}

export const callTimeLabel = (value: string | number | Date, zone: string, offset = false) =>
  new Date(value).toLocaleTimeString([], {
    timeZone: zone, hour: "numeric", minute: "2-digit", ...(offset ? { timeZoneName: "shortOffset" as const } : {}),
  });

export const callZoneLabel = (zone: string) => ({
  "America/Los_Angeles": "PT", "America/Denver": "MT", "America/Chicago": "CT",
  "America/New_York": "ET", "Europe/London": "UK", "Europe/Berlin": "CET",
  "Asia/Tokyo": "JST", "Asia/Kolkata": "IST", "UTC": "UTC",
}[zone] || zone.split("/").at(-1)!.replaceAll("_", " "));

export function shiftCallDate(key: string, days: number) {
  const date = new Date(key + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Find the actual boundary, including zones whose clocks jump at midnight. */
export function callDayStart(key: string, zone: string) {
  const naive = Date.parse(key + "T00:00:00Z");
  let lo = naive - 36 * 3600000, hi = naive + 36 * 3600000;
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2000) * 1000;
    if (zonedCallInput(mid, zone).slice(0, 10) < key) lo = mid + 1000;
    else hi = mid;
  }
  return zonedCallInput(lo, zone).slice(0, 10) >= key ? lo : hi;
}

type TimedCallBounds = { id: string; top: number; bottom: number; overlapBottom?: number };
export type TimedCallPlacement = TimedCallBounds & { lane: number; lanes: number };

/** Use unpadded bounds for collisions; minimum card height affects rendering only. */
export function layoutCallOverlaps(items: TimedCallBounds[]): TimedCallPlacement[] {
  const start = (item: TimedCallBounds) => item.top;
  const end = (item: TimedCallBounds) => item.overlapBottom ?? item.bottom;
  const sorted = [...items].sort((a, b) => start(a) - start(b) || end(a) - end(b));
  const result: TimedCallPlacement[] = [];
  let group: TimedCallPlacement[] = [], ends: number[] = [], groupEnd = -1;
  const finish = () => {
    for (const item of group) result.push({ ...item, lanes: ends.length });
    group = []; ends = []; groupEnd = -1;
  };
  for (const item of sorted) {
    if (start(item) >= groupEnd) finish();
    let lane = ends.findIndex(value => value <= start(item));
    if (lane < 0) lane = ends.length;
    ends[lane] = end(item);
    groupEnd = Math.max(groupEnd, end(item));
    group.push({ ...item, lane, lanes: 1 });
  }
  finish();
  // Minimum visual height must not extend into the next nonoverlapping call.
  for (let i = 0; i < result.length; i++) {
    const item = result[i];
    for (let j = i + 1; j < result.length; j++) {
      const next = result[j];
      if (next.top >= item.bottom) break;
      if (start(next) >= end(item) && next.top > item.top) { item.bottom = Math.min(item.bottom, next.top); break; }
    }
  }
  return result;
}
