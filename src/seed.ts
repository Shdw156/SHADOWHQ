// Seed for the Concept demo shop "Northgate Barbers" (slug northgate). BUILD_SPEC Phase 0.
// Pure: returns SQL statements. Times are relative to `now`, so the demo always has bookings coming up.
import { addDays, iso, localDate, localToEpoch, weekdayOf } from './lib/time.ts';
import { randomCode, randomToken, SHORT_ALPHABET } from './lib/crypto.ts';

const MIN = 60_000;
const TZ = 'Europe/London';
export const NORTHGATE_ID = 'shop_northgate';

// weekday: 0 = Sunday … 6 = Saturday. Mon–Fri 9–19, Sat 8:30–18, Sun 10–16.
export const NORTHGATE_HOURS: Record<number, [string, string]> = {
  0: ['10:00', '16:00'], 1: ['09:00', '19:00'], 2: ['09:00', '19:00'], 3: ['09:00', '19:00'],
  4: ['09:00', '19:00'], 5: ['09:00', '19:00'], 6: ['08:30', '18:00']
};

// working_days: 7 characters, Monday first ('1111110' = Mon–Sat). Reece doesn't work Sundays, and Kofi
// doesn't do skin fades — both as in the approved designs (Book, Admin), so services-per-barber shows in the demo.
export const NORTHGATE_BARBERS = [
  { id: 'brb_dan', name: 'Dan', chair: 1, days: '1111111', services: null as string[] | null },
  { id: 'brb_kofi', name: 'Kofi', chair: 2, days: '1111111', services: ['svc_cut', 'svc_beard'] },
  { id: 'brb_reece', name: 'Reece', chair: 3, days: '1111110', services: null }
];
export const NORTHGATE_SERVICES = [
  { id: 'svc_fade', name: 'Skin fade', minutes: 30, sort: 0 },
  { id: 'svc_cut', name: 'Haircut', minutes: 25, sort: 1 },
  { id: 'svc_beard', name: 'Beard trim', minutes: 15, sort: 2 }
];

const q = (v: string | number | null) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`);

function worksOn(days: string, date: string): boolean {
  return days[(weekdayOf(date) + 6) % 7] === '1';
}

/** The day and first start time for the sample bookings: today if there's room, else the next open day. */
export function sampleBookingDay(now: number): { date: string; base: number; opens: number; closes: number } {
  const today = localDate(now, TZ);
  for (let i = 0; i < 8; i++) {
    const date = addDays(today, i);
    const [o, c] = NORTHGATE_HOURS[weekdayOf(date)];
    const opens = localToEpoch(date, o, TZ);
    const closes = localToEpoch(date, c, TZ);
    const earliest = i === 0 ? Math.max(opens, now + 35 * MIN) : opens + 60 * MIN;
    const base = opens + Math.ceil((earliest - opens) / (15 * MIN)) * 15 * MIN;
    if (base + 120 * MIN <= closes) return { date, base, opens, closes };
  }
  throw new Error('no open day');
}

export interface SeedOptions {
  now: number;
  pinHash: string; // board PIN hash
  ownerEmail: string;
  ownerPasswordHash: string;
  displayKey?: string;
  withLine?: boolean; // also put a few walk-ins in the line (demo only)
}

export function seedStatements(o: SeedOptions): string[] {
  const s: string[] = [];
  const id = NORTHGATE_ID;
  const created = iso(o.now);
  // Start clean (shop-scoped deletes only).
  for (const t of ['tickets', 'events', 'text_log', 'screens', 'averages', 'services', 'barbers', 'closures', 'hours', 'owners']) {
    s.push(`DELETE FROM ${t} WHERE shop_id = ${q(id)};`);
  }
  s.push(`DELETE FROM shops WHERE id = ${q(id)};`);
  s.push(`INSERT INTO shops (id, slug, name, short_name, colour, plan, text_allowance, text_topup, hold_minutes, paused,
    bookings_on, first_free_on, book_days_ahead, book_notice_minutes, last_booking, board_pin_hash, display_key, timezone, is_concept, created_at)
    VALUES (${q(id)}, 'northgate', 'Northgate Barbers', 'Northgate', '#C9A96E', 'starter', 200, 0, 10, 0,
    1, 1, 14, 30, NULL, ${q(o.pinHash)}, ${q(o.displayKey ?? randomToken(24))}, ${q(TZ)}, 1, ${q(created)});`);
  s.push(`INSERT INTO owners (id, shop_id, email, password_hash, created_at) VALUES ('own_northgate', ${q(id)}, ${q(o.ownerEmail)}, ${q(o.ownerPasswordHash)}, ${q(created)});`);
  for (const [wd, [opens, closes]] of Object.entries(NORTHGATE_HOURS)) {
    s.push(`INSERT INTO hours (shop_id, weekday, opens, closes) VALUES (${q(id)}, ${wd}, ${q(opens)}, ${q(closes)});`);
  }
  for (const b of NORTHGATE_BARBERS) {
    s.push(`INSERT INTO barbers (id, shop_id, name, chair, working_days, active, break_until, takes_bookings, services)
      VALUES (${q(b.id)}, ${q(id)}, ${q(b.name)}, ${b.chair}, ${q(b.days)}, 1, NULL, 1, ${q(b.services ? JSON.stringify(b.services) : null)});`);
  }
  for (const v of NORTHGATE_SERVICES) {
    s.push(`INSERT INTO services (id, shop_id, name, default_minutes, sort, active) VALUES (${q(v.id)}, ${q(id)}, ${q(v.name)}, ${v.minutes}, ${v.sort}, 1);`);
  }

  // Four sample bookings spread across the barbers. Lengths use the service defaults (no learned averages yet).
  const { date, base } = sampleBookingDay(o.now);
  const reeceIn = worksOn('1111110', date);
  const plan = [
    { barber: 'brb_dan', svc: 'svc_fade', off: 0, name: 'Theo', phone: '+447700900101' },
    { barber: 'brb_kofi', svc: 'svc_cut', off: 15, name: 'Ellis', phone: '+447700900102' },
    { barber: reeceIn ? 'brb_reece' : 'brb_dan', svc: 'svc_fade', off: reeceIn ? 45 : 60, name: 'Kwame', phone: '+447700900103' },
    { barber: 'brb_kofi', svc: 'svc_beard', off: 90, name: 'Nia', phone: null } // added by staff on the phone: no reminder text
  ];
  let no = 0;
  for (const b of plan) {
    no += 1;
    const at = base + b.off * MIN;
    const mins = NORTHGATE_SERVICES.find((v) => v.id === b.svc)!.minutes;
    s.push(`INSERT INTO tickets (id, shop_id, token, shortcode, display_no, day, name, phone, source, service_id, barber_pref, status,
      joined_at, booked_at, booked_end, added_by)
      VALUES (${q('tkt_seed_b' + no)}, ${q(id)}, ${q(randomToken())}, ${q(randomCode(10, SHORT_ALPHABET))}, ${no}, ${q(date)}, ${q(b.name)},
      ${q(b.phone)}, ${q(b.phone ? 'remote' : 'walkin')}, ${q(b.svc)}, ${q(b.barber)}, 'booked',
      ${q(iso(o.now - 26 * 60 * MIN))}, ${q(iso(at))}, ${q(iso(at + mins * MIN))}, ${q(b.phone ? 'guest' : 'staff')});`);
  }

  if (o.withLine && date === localDate(o.now, TZ)) {
    const line = [
      { name: 'Leon', svc: 'svc_cut', pref: 'brb_kofi', ago: 22, phone: '+447700900111' },
      { name: 'Amir', svc: 'svc_fade', pref: null, ago: 19, phone: null },
      { name: 'Sam', svc: 'svc_beard', pref: 'brb_dan', ago: 15, phone: '+447700900113' },
      { name: 'Jordan', svc: 'svc_fade', pref: null, ago: 9, phone: '+447700900114' },
      { name: 'Tyler', svc: 'svc_cut', pref: reeceIn ? 'brb_reece' : null, ago: 6, phone: null }
    ];
    for (const w of line) {
      no += 1;
      s.push(`INSERT INTO tickets (id, shop_id, token, shortcode, display_no, day, name, phone, source, service_id, barber_pref, status, joined_at, added_by)
        VALUES (${q('tkt_seed_w' + no)}, ${q(id)}, ${q(randomToken())}, ${q(randomCode(10, SHORT_ALPHABET))}, ${no}, ${q(date)}, ${q(w.name)},
        ${q(w.phone)}, ${q(w.phone ? 'remote' : 'walkin')}, ${q(w.svc)}, ${q(w.pref)}, 'waiting', ${q(iso(o.now - w.ago * MIN))}, ${q(w.phone ? 'guest' : 'staff')});`);
    }
  }
  return s;
}
