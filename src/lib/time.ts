// Time-zone helpers. Shop hours and bookings are UK local time (BUILD_SPEC §15): store hours as local "HH:MM",
// compute each day's open/close and slot times with the shop's time zone. All instants are epoch milliseconds.

const MIN = 60_000;
const DAY = 86_400_000;
const fmtCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    fmtCache.set(tz, f);
  }
  return f;
}

export interface ZonedParts { y: number; m: number; d: number; hh: number; mm: number; ss: number }

export function zonedParts(epoch: number, tz: string): ZonedParts {
  const out: Record<string, number> = {};
  for (const p of partsFormatter(tz).formatToParts(new Date(epoch))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return { y: out.year, m: out.month, d: out.day, hh: out.hour === 24 ? 0 : out.hour, mm: out.minute, ss: out.second };
}

/** Offset of local time from UTC at this instant, in ms (BST = +3,600,000). */
export function tzOffset(epoch: number, tz: string): number {
  const p = zonedParts(epoch, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm, p.ss);
  return asUtc - (epoch - (((epoch % 1000) + 1000) % 1000));
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar date "YYYY-MM-DD" of an instant. */
export function localDate(epoch: number, tz: string): string {
  const p = zonedParts(epoch, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

/** Local "HH:MM" of an instant. */
export function localHHMM(epoch: number, tz: string): string {
  const p = zonedParts(epoch, tz);
  return `${pad(p.hh)}:${pad(p.mm)}`;
}

/** The instant of a local wall-clock time on a local date ("2026-11-28", "09:30"). */
export function localToEpoch(date: string, hhmm: string, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off1 = tzOffset(guess, tz);
  let t = guess - off1;
  const off2 = tzOffset(t, tz);
  if (off2 !== off1) t = guess - off2;
  return t;
}

/** 0 = Sunday … 6 = Saturday, for a "YYYY-MM-DD" date. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + n * DAY);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export function isDateStr(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return addDays(s, 0) === s;
}

export function isHHMM(s: unknown): s is string {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

/** Days between two dates (b − a). */
export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / DAY);
}

/** Start of the current month in the shop's time zone (allowances reset on the 1st, UK time). */
export function monthStart(epoch: number, tz: string): number {
  const p = zonedParts(epoch, tz);
  return localToEpoch(`${p.y}-${pad(p.m)}-01`, '00:00', tz);
}

export const iso = (epoch: number) => new Date(epoch).toISOString();
export const fromIso = (s: string | null | undefined): number | null => (s ? Date.parse(s) : null);
export { MIN, DAY };
