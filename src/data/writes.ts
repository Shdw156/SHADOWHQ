// Writes. Every statement is shop-scoped. Bookings use a single conditional insert so two people can never
// hold the same time (BUILD_SPEC §9). Every write also records an `events` row (audit + undo, §10).
import { iso } from '../lib/time.ts';
import { newId, randomCode, randomToken, SHORT_ALPHABET } from '../lib/crypto.ts';
import type { TicketRow } from './rows.ts';

export interface NewTicketRef { id: string; token: string; shortcode: string }

function newRef(): NewTicketRef {
  return { id: newId('tkt'), token: randomToken(18), shortcode: randomCode(10, SHORT_ALPHABET) };
}

export function eventStmt(db: D1Database, shopId: string, ticketId: string | null, type: string, data: unknown, now: number): D1PreparedStatement {
  return db.prepare('INSERT INTO events (id, shop_id, ticket_id, type, data, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(newId('evt'), shopId, ticketId, type, data == null ? null : JSON.stringify(data), iso(now));
}

/** Records an event only if the ticket row exists (used in the same batch as a conditional insert). */
function eventIfTicketStmt(db: D1Database, shopId: string, ticketId: string, type: string, data: unknown, now: number): D1PreparedStatement {
  return db.prepare(`INSERT INTO events (id, shop_id, ticket_id, type, data, created_at)
      SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tickets WHERE id = ? AND shop_id = ?)`)
    .bind(newId('evt'), shopId, ticketId, type, data == null ? null : JSON.stringify(data), iso(now), ticketId, shopId);
}

export const ACTIVE_WALKIN = `status IN ('waiting','near','called','seated')`;

export async function findActiveTicketByPhone(db: D1Database, shopId: string, phone: string): Promise<TicketRow | null> {
  return db.prepare(`SELECT * FROM tickets WHERE shop_id = ? AND phone = ? AND booked_at IS NULL AND ${ACTIVE_WALKIN}
      ORDER BY joined_at DESC LIMIT 1`).bind(shopId, phone).first<TicketRow>();
}

export async function findUpcomingBookingByPhone(db: D1Database, shopId: string, phone: string): Promise<TicketRow | null> {
  return db.prepare(`SELECT * FROM tickets WHERE shop_id = ? AND phone = ? AND booked_at IS NOT NULL
      AND status IN ('booked','called') ORDER BY booked_at LIMIT 1`).bind(shopId, phone).first<TicketRow>();
}

export interface NewWalkin {
  shopId: string; day: string; name: string; phone: string | null; source: 'remote' | 'walkin';
  serviceId: string; barberPref: string | null; addedBy: 'guest' | 'staff'; now: number; position: number;
}

/** Adds a walk-in at the back of the line. A phone number can only hold one active place per shop:
 * if it already has one, nothing is inserted and the existing ticket is returned. */
export async function createWalkin(db: D1Database, w: NewWalkin): Promise<{ created: boolean; ticket: TicketRow }> {
  const ref = newRef();
  const now = iso(w.now);
  const phoneGuard = w.phone
    ? `AND NOT EXISTS (SELECT 1 FROM tickets WHERE shop_id = ?2 AND phone = ?6 AND booked_at IS NULL AND ${ACTIVE_WALKIN})`
    : '';
  const [ins] = await db.batch([
    db.prepare(`INSERT INTO tickets (id, shop_id, token, shortcode, display_no, day, name, phone, source, service_id, barber_pref,
        status, joined_at, added_by)
      SELECT ?1, ?2, ?3, ?4, (SELECT COALESCE(MAX(display_no), 0) + 1 FROM tickets WHERE shop_id = ?2 AND day = ?5), ?5, ?7,
        ?6, ?8, ?9, ?10, 'waiting', ?11, ?12
      WHERE 1 ${phoneGuard}`)
      .bind(ref.id, w.shopId, ref.token, ref.shortcode, w.day, w.phone, w.name, w.source, w.serviceId, w.barberPref, now, w.addedBy),
    eventIfTicketStmt(db, w.shopId, ref.id, 'join', { position: w.position, source: w.source, by: w.addedBy }, w.now)
  ]);
  if ((ins.meta.changes ?? 0) === 1) {
    const t = await db.prepare('SELECT * FROM tickets WHERE id = ? AND shop_id = ?').bind(ref.id, w.shopId).first<TicketRow>();
    return { created: true, ticket: t as TicketRow };
  }
  const existing = await findActiveTicketByPhone(db, w.shopId, w.phone as string);
  if (!existing) throw new Error('walk-in insert failed');
  return { created: false, ticket: existing };
}

export interface NewBooking {
  shopId: string; barberId: string; serviceId: string; date: string; startAt: number; minutes: number;
  name: string; phone: string | null; addedBy: 'guest' | 'staff'; now: number;
}

export type BookingResult =
  | { ok: true; ticket: TicketRow }
  | { ok: false; reason: 'taken' }
  | { ok: false; reason: 'has_booking'; existing: TicketRow };

/** Saves a booking with ONE conditional insert (§9): no row is written if the barber already has an overlapping
 * booked/called/seated booking, or if this phone already has an upcoming booking at the shop. */
export async function createBooking(db: D1Database, b: NewBooking): Promise<BookingResult> {
  const ref = newRef();
  const start = iso(b.startAt);
  const end = iso(b.startAt + b.minutes * 60_000);
  const phoneGuard = b.phone
    ? `AND NOT EXISTS (SELECT 1 FROM tickets WHERE shop_id = ?2 AND phone = ?7 AND booked_at IS NOT NULL AND status IN ('booked','called'))`
    : '';
  const [ins] = await db.batch([
    db.prepare(`INSERT INTO tickets (id, shop_id, token, shortcode, display_no, day, name, phone, source, service_id, barber_pref,
        status, joined_at, booked_at, booked_end, added_by)
      SELECT ?1, ?2, ?3, ?4, (SELECT COALESCE(MAX(display_no), 0) + 1 FROM tickets WHERE shop_id = ?2 AND day = ?5), ?5, ?6,
        ?7, ?8, ?9, ?10, 'booked', ?11, ?12, ?13, ?14
      WHERE NOT EXISTS (
        SELECT 1 FROM tickets WHERE shop_id = ?2 AND barber_pref = ?10 AND booked_at IS NOT NULL
          AND status IN ('booked','called','seated')
          AND booked_at < ?13 AND COALESCE(booked_end, booked_at) > ?12
      ) ${phoneGuard}`)
      .bind(ref.id, b.shopId, ref.token, ref.shortcode, b.date, b.name, b.phone, b.phone ? 'remote' : 'walkin',
        b.serviceId, b.barberId, iso(b.now), start, end, b.addedBy),
    eventIfTicketStmt(db, b.shopId, ref.id, 'book', { at: start, by: b.addedBy }, b.now)
  ]);
  if ((ins.meta.changes ?? 0) === 1) {
    const t = await db.prepare('SELECT * FROM tickets WHERE id = ? AND shop_id = ?').bind(ref.id, b.shopId).first<TicketRow>();
    return { ok: true, ticket: t as TicketRow };
  }
  if (b.phone) {
    const existing = await findUpcomingBookingByPhone(db, b.shopId, b.phone);
    if (existing) return { ok: false, reason: 'has_booking', existing };
  }
  return { ok: false, reason: 'taken' };
}

/** Conditional status change: only applies if the ticket is still in one of `from`. Returns true if it changed. */
export async function transition(
  db: D1Database, shopId: string, ticketId: string, from: string[], set: Record<string, string | number | null>,
  event: { type: string; data?: unknown; now: number },
  guard?: { sql: string; args: (string | number | null)[] }
): Promise<boolean> {
  const cols = Object.keys(set);
  const placeholders = from.map(() => '?').join(',');
  const [upd] = await db.batch([
    db.prepare(`UPDATE tickets SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND shop_id = ? AND status IN (${placeholders})${guard ? ` AND ${guard.sql}` : ''}`)
      .bind(...cols.map((c) => set[c]), ticketId, shopId, ...from, ...(guard?.args ?? [])),
    // Logged only if the update above changed the row (same batch = same transaction and connection).
    db.prepare('INSERT INTO events (id, shop_id, ticket_id, type, data, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1')
      .bind(newId('evt'), shopId, ticketId, event.type, event.data == null ? null : JSON.stringify(event.data), iso(event.now))
  ]);
  return (upd.meta.changes ?? 0) === 1;
}

/** Fixed-window rate limit in D1: returns true while the key is within its limit (§11). One statement. */
export async function rateHit(db: D1Database, key: string, limit: number, windowSeconds: number, now: number): Promise<boolean> {
  const cutoff = iso(now - windowSeconds * 1000);
  const row = await db.prepare(`INSERT INTO rate_limits (key, count, window_start) VALUES (?1, 1, ?2)
      ON CONFLICT(key) DO UPDATE SET
        count = CASE WHEN rate_limits.window_start < ?3 THEN 1 ELSE rate_limits.count + 1 END,
        window_start = CASE WHEN rate_limits.window_start < ?3 THEN ?2 ELSE rate_limits.window_start END
      RETURNING count`).bind(key, iso(now), cutoff).first<{ count: number }>();
  return (row?.count ?? 1) <= limit;
}

/** Reads a rate-limit counter without adding to it (for lockouts). */
export async function rateCount(db: D1Database, key: string, windowSeconds: number, now: number): Promise<number> {
  const row = await db.prepare('SELECT count, window_start FROM rate_limits WHERE key = ?').bind(key).first<{ count: number; window_start: string }>();
  if (!row || row.window_start < iso(now - windowSeconds * 1000)) return 0;
  return row.count;
}

export async function rateClear(db: D1Database, key: string): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run();
}
