// Display formatting shared by the Worker and the page scripts. UK time, 12-hour clock (BUILD_SPEC §7.3.7).
import { zonedParts } from './time.ts';

export const TZ_DEFAULT = 'Europe/London';
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "3:40" */
export function hm(epoch: number, tz = TZ_DEFAULT): string {
  const p = zonedParts(epoch, tz);
  return ((p.hh + 11) % 12 + 1) + ':' + String(p.mm).padStart(2, '0');
}

/** "PM" */
export function ampm(epoch: number, tz = TZ_DEFAULT): string {
  return zonedParts(epoch, tz).hh >= 12 ? 'PM' : 'AM';
}

/** "3:40pm" — used in the booking reminder text. */
export function hmLower(epoch: number, tz = TZ_DEFAULT): string {
  return hm(epoch, tz) + ampm(epoch, tz).toLowerCase();
}

/** "HH:MM" 24h → "9:00" / "19:00" style for settings lists. */
export function hhmm24(s: string | null | undefined): string {
  if (!s) return '';
  const [h, m] = s.split(':');
  return Number(h) + ':' + m;
}

/** "Saturday 28 November" for a "YYYY-MM-DD" date. */
export function dayLong(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${WEEKDAYS[wd]} ${d} ${MONTHS[m - 1]}`;
}

/** "Sat 28" */
export function dayMid(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${WEEKDAYS[wd].slice(0, 3)} ${d}`;
}

/** "SAT" */
export function dayShort(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()].slice(0, 3).toUpperCase();
}

export function weekdayName(wd: number): string {
  return WEEKDAYS[wd];
}

/** "4:05" for a countdown in seconds. */
export function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

export function firstName(name: string): string {
  return (name || '').trim().split(/\s+/)[0] || '';
}

export function initial(name: string): string {
  return (name || '?').trim().charAt(0).toUpperCase() || '?';
}

// ── Colour: the shop's house colour, adjusted so text stays readable (DESIGN_SYSTEM: contrast ≥ 4.5:1) ──

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: number[]): string {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function luminance([r, g, b]: number[]): number {
  const f = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrast(a: string, b: string): number {
  const ra = hexToRgb(a), rb = hexToRgb(b);
  if (!ra || !rb) return 1;
  const la = luminance(ra), lb = luminance(rb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function mix(rgb: number[], target: number, t: number): number[] {
  return rgb.map((c) => c + (target - c) * t);
}

export const INK = '#0B0B0C';
export const BONE = '#F1EEE7';
export const DEFAULT_ACCENT = '#C9A96E';

/** The house colour for dark screens and for bone (light) cards, each readable on its background. */
export function accentPair(hex: string | null | undefined): { dark: string; bone: string } {
  const base = hexToRgb(hex || DEFAULT_ACCENT) ?? (hexToRgb(DEFAULT_ACCENT) as number[]);
  const norm = rgbToHex(base);
  if (norm === DEFAULT_ACCENT) return { dark: DEFAULT_ACCENT, bone: '#7D5F2C' };
  let dark = norm;
  for (let t = 0.05; contrast(dark, INK) < 4.5 && t <= 1; t += 0.05) dark = rgbToHex(mix(base, 255, t));
  let bone = norm;
  for (let t = 0.05; contrast(bone, BONE) < 4.5 && t <= 1; t += 0.05) bone = rgbToHex(mix(base, 0, t));
  return { dark, bone };
}

export function isHexColour(s: unknown): s is string {
  return typeof s === 'string' && /^#[0-9a-fA-F]{6}$/.test(s);
}
