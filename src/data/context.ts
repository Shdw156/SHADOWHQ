// Thin data layer: loads one shop's state from D1 in one round trip and calls the line engine.
// Every query is scoped by shop_id. The maths lives in src/queue/engine.ts — never re-implemented here.
import {
  availableSlots, estimateQueue, isBookingOverdue, joinEstimates, nextForChair, runsIntoBooking, seatTarget,
  serviceMinutes, shouldSendNear, orderQueue
} from '../queue/engine.ts';
import type { Averages, Barber, Estimate, Service, ShopDay, Ticket } from '../queue/engine.ts';
import { addDays, iso, localDate, localToEpoch, weekdayOf } from '../lib/time.ts';
import {
  SHOP_COLS, toBarber, toService, toTicket, worksOnWeekday
} from './rows.ts';
import type { BarberRow, ServiceRow, ShopRow, TicketRow } from './rows.ts';

const MIN = 60_000;

export interface HoursRow { weekday: number; opens: string | null; closes: string | null }

export interface ShopContext {
  shop: ShopRow;
  tz: string;
  now: number;
  today: string;
  day: ShopDay | null; // today's opening hours, or null if closed today
  hours: HoursRow[];
  barberRows: BarberRow[];
  barbers: Barber[]; // engine barbers; `working` = active, works today, and the shop is open today
  serviceRows: ServiceRow[]; // all, including inactive (old tickets still need their length)
  services: Service[];
  averages: Averages;
  ticketRows: TicketRow[];
  tickets: Ticket[]; // open walk-ins, called/seated guests, and today's bookings
}

export async function getShopBySlug(db: D1Database, slug: string): Promise<ShopRow | null> {
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) return null;
  return db.prepare(`SELECT ${SHOP_COLS} FROM shops WHERE slug = ?`).bind(slug).first<ShopRow>();
}

export async function getShopById(db: D1Database, id: string): Promise<ShopRow | null> {
  return db.prepare(`SELECT ${SHOP_COLS} FROM shops WHERE id = ?`).bind(id).first<ShopRow>();
}

/** Opening window for a local date, or null when closed (weekly hours or a holiday closure). */
export function dayWindow(hours: HoursRow[], closedDates: Set<string>, date: string, tz: string): ShopDay | null {
  if (closedDates.has(date)) return null;
  const h = hours.find((x) => x.weekday === weekdayOf(date));
  if (!h || !h.opens || !h.closes) return null;
  const opensAt = localToEpoch(date, h.opens, tz);
  const closesAt = localToEpoch(date, h.closes, tz);
  return closesAt > opensAt ? { opensAt, closesAt } : null;
}

/** Start and end instants of a local date (for "today's bookings" range queries). */
export function dateRange(date: string, tz: string): [number, number] {
  return [localToEpoch(date, '00:00', tz), localToEpoch(addDays(date, 1), '00:00', tz)];
}

export async function loadContext(db: D1Database, shop: ShopRow, now: number): Promise<ShopContext> {
  const tz = shop.timezone || 'Europe/London';
  const today = localDate(now, tz);
  const [from, to] = dateRange(today, tz);
  const [barbersR, servicesR, avgR, hoursR, closedR, openR, bookedR] = await db.batch([
    db.prepare('SELECT * FROM barbers WHERE shop_id = ? ORDER BY chair, name').bind(shop.id),
    db.prepare('SELECT * FROM services WHERE shop_id = ? ORDER BY sort, name').bind(shop.id),
    db.prepare('SELECT barber_id, service_id, minutes FROM averages WHERE shop_id = ?').bind(shop.id),
    db.prepare('SELECT weekday, opens, closes FROM hours WHERE shop_id = ?').bind(shop.id),
    db.prepare('SELECT date FROM closures WHERE shop_id = ? AND date = ?').bind(shop.id, today),
    db.prepare(`SELECT * FROM tickets WHERE shop_id = ? AND status IN ('waiting','near','called','seated')`).bind(shop.id),
    db.prepare(`SELECT * FROM tickets WHERE shop_id = ? AND booked_at IS NOT NULL AND status = 'booked'
      AND booked_at >= ? AND booked_at < ?`).bind(shop.id, iso(from), iso(to))
  ]);
  const hours = hoursR.results as unknown as HoursRow[];
  const closed = new Set((closedR.results as { date: string }[]).map((r) => r.date));
  const day = dayWindow(hours, closed, today, tz);
  const barberRows = barbersR.results as unknown as BarberRow[];
  const wd = weekdayOf(today);
  const barbers = barberRows.map((r) => toBarber(r, !!r.active && day !== null && worksOnWeekday(r.working_days, wd)));
  const serviceRows = servicesR.results as unknown as ServiceRow[];
  const averages: Averages = {};
  for (const a of avgR.results as { barber_id: string; service_id: string; minutes: number }[]) {
    (averages[a.barber_id] ??= {})[a.service_id] = a.minutes;
  }
  const seen = new Set<string>();
  const ticketRows: TicketRow[] = [];
  for (const r of [...(openR.results as unknown as TicketRow[]), ...(bookedR.results as unknown as TicketRow[])]) {
    if (!seen.has(r.id)) { seen.add(r.id); ticketRows.push(r); }
  }
  return {
    shop, tz, now, today, day, hours, barberRows, barbers, serviceRows, services: serviceRows.map(toService),
    averages, ticketRows, tickets: ticketRows.map(toTicket)
  };
}

// ── Engine calls ─────────────────────────────────────────────────────────────

export function estimatesById(ctx: ShopContext): Map<string, Estimate> {
  const est = estimateQueue({ now: ctx.now, barbers: ctx.barbers, services: ctx.services, averages: ctx.averages, tickets: ctx.tickets });
  return new Map(est.map((e) => [e.ticketId, e]));
}

export function walkinQueue(ctx: ShopContext): Ticket[] {
  return orderQueue(ctx.tickets);
}

export function activeServices(ctx: ShopContext): ServiceRow[] {
  return ctx.serviceRows.filter((s) => s.active);
}

/** Join-page estimates for one service: First free (if on) plus each working barber who does it. */
export function joinChoices(ctx: ShopContext, serviceId: string) {
  return joinEstimates({
    now: ctx.now, barbers: ctx.barbers, services: ctx.services, averages: ctx.averages, tickets: ctx.tickets,
    serviceId, allowFirstFree: !!ctx.shop.first_free_on
  });
}

export function minutesFor(ctx: Pick<ShopContext, 'averages' | 'services'>, barberId: string, serviceId: string): number {
  return serviceMinutes(ctx.averages, ctx.services, barberId, serviceId);
}

export function nextFor(ctx: ShopContext, barberId: string): Ticket | null {
  return nextForChair(barberId, ctx.tickets, { now: ctx.now, barbers: ctx.barbers, services: ctx.services, averages: ctx.averages });
}

export function seatTargetFor(ctx: ShopContext, t: Ticket): string | null {
  return seatTarget(t, ctx.barbers, ctx.tickets, ctx.now);
}

export function runsInto(ctx: ShopContext, barberId: string, serviceId: string): Ticket | null {
  return runsIntoBooking({ now: ctx.now, barberId, serviceId, tickets: ctx.tickets, services: ctx.services, averages: ctx.averages });
}

export function overdue(ctx: ShopContext, t: Ticket): boolean {
  return isBookingOverdue(t, ctx.now);
}

/** Tickets that should get their one text now (§7.5). `allowanceLeft` is shared, so stop when it runs out. */
export function textsDue(ctx: ShopContext, allowanceLeft: number): Ticket[] {
  const est = estimatesById(ctx);
  const open = ctx.day !== null && ctx.now >= ctx.day.opensAt && ctx.now < ctx.day.closesAt;
  const out: Ticket[] = [];
  let left = allowanceLeft;
  for (const t of ctx.tickets) {
    if (shouldSendNear({ ticket: t, estimate: est.get(t.id), now: ctx.now, allowanceLeft: left, shopOpen: open })) {
      out.push(t);
      left -= 1;
    }
  }
  return out;
}

export function isOpenNow(ctx: ShopContext): boolean {
  return ctx.day !== null && ctx.now >= ctx.day.opensAt && ctx.now < ctx.day.closesAt;
}

/** Next opening after now, e.g. for "We're closed. Opens {day} {time}." */
export async function nextOpening(db: D1Database, ctx: ShopContext): Promise<number | null> {
  const end = addDays(ctx.today, 14);
  const closed = await db.prepare('SELECT date FROM closures WHERE shop_id = ? AND date >= ? AND date <= ?')
    .bind(ctx.shop.id, ctx.today, end).all<{ date: string }>();
  const set = new Set(closed.results.map((r) => r.date));
  for (let i = 0; i <= 14; i++) {
    const d = addDays(ctx.today, i);
    const w = dayWindow(ctx.hours, set, d, ctx.tz);
    if (w && w.opensAt > ctx.now) return w.opensAt;
  }
  return null;
}

// ── Bookings (§7.8) ──────────────────────────────────────────────────────────

/** A barber's bookings that hold time on a local date (booked, called or seated). Reads one barber's day only. */
export async function barberBookings(db: D1Database, shopId: string, barberId: string, date: string, tz: string): Promise<Ticket[]> {
  const [from, to] = dateRange(date, tz);
  const r = await db.prepare(`SELECT * FROM tickets WHERE shop_id = ? AND barber_pref = ? AND booked_at IS NOT NULL
      AND booked_at >= ? AND booked_at < ? AND status IN ('booked','called','seated')`)
    .bind(shopId, barberId, iso(from - 3 * 60 * MIN), iso(to)).all<TicketRow>();
  return r.results.map(toTicket);
}

export interface SlotQuery { barberId: string; serviceId: string; date: string }

/** Bookings and holiday closures for a date range, loaded once (optionally for one barber). */
export interface BookingWindow { closed: Set<string>; bookings: Ticket[] }

export async function loadBookingWindow(db: D1Database, ctx: ShopContext, fromDate: string, toDate: string, barberId?: string): Promise<BookingWindow> {
  const from = dateRange(fromDate, ctx.tz)[0] - 3 * 60 * MIN;
  const to = dateRange(toDate, ctx.tz)[1];
  const byBarber = barberId ? ' AND barber_pref = ?' : '';
  const args: unknown[] = barberId ? [ctx.shop.id, barberId, iso(from), iso(to)] : [ctx.shop.id, iso(from), iso(to)];
  const [closedR, bookR] = await db.batch([
    db.prepare('SELECT date FROM closures WHERE shop_id = ? AND date >= ? AND date <= ?').bind(ctx.shop.id, fromDate, toDate),
    db.prepare(`SELECT * FROM tickets WHERE shop_id = ?${byBarber} AND booked_at IS NOT NULL
      AND booked_at >= ? AND booked_at < ? AND status IN ('booked','called','seated')`).bind(...args)
  ]);
  return {
    closed: new Set((closedR.results as { date: string }[]).map((r) => r.date)),
    bookings: (bookR.results as unknown as TicketRow[]).map(toTicket)
  };
}

/** Free booking start times — availableSlots() plus the shop's booking rules (days ahead, notice, last booking). */
export function slotsFromWindow(ctx: ShopContext, win: BookingWindow, q: SlotQuery): number[] {
  const shop = ctx.shop;
  if (!shop.bookings_on) return [];
  const ahead = Math.max(1, Math.min(60, shop.book_days_ahead || 14));
  if (q.date < ctx.today || q.date > addDays(ctx.today, ahead - 1)) return [];
  const row = ctx.barberRows.find((b) => b.id === q.barberId);
  const svc = ctx.serviceRows.find((s) => s.id === q.serviceId && s.active);
  if (!row || !row.active || !row.takes_bookings || !svc) return [];
  const day = dayWindow(ctx.hours, win.closed, q.date, ctx.tz);
  if (!day) return [];
  const barber = toBarber(row, worksOnWeekday(row.working_days, weekdayOf(q.date)));
  let slots = availableSlots({
    now: ctx.now, day, barber, serviceId: q.serviceId, services: ctx.services, averages: ctx.averages,
    tickets: win.bookings.filter((t) => t.barberPref === q.barberId),
    stepMinutes: 15, minNoticeMinutes: shop.book_notice_minutes ?? 30
  });
  if (shop.last_booking && /^\d{2}:\d{2}$/.test(shop.last_booking)) {
    const last = localToEpoch(q.date, shop.last_booking, ctx.tz);
    slots = slots.filter((s) => s <= last);
  }
  return slots;
}

/** Free times for one barber on one day. Reads only that barber's bookings for that day. */
export async function slotsFor(db: D1Database, ctx: ShopContext, q: SlotQuery): Promise<number[]> {
  const win = await loadBookingWindow(db, ctx, q.date, q.date, q.barberId);
  return slotsFromWindow(ctx, win, q);
}

/** First free time for a barber within the book-ahead window, or null. */
export function nextFreeFromWindow(ctx: ShopContext, win: BookingWindow, barberId: string, serviceId: string): number | null {
  const ahead = Math.max(1, Math.min(60, ctx.shop.book_days_ahead || 14));
  for (let i = 0; i < ahead; i++) {
    const s = slotsFromWindow(ctx, win, { barberId, serviceId, date: addDays(ctx.today, i) });
    if (s.length) return s[0];
  }
  return null;
}

/** Today's estimates for bookings: how far behind each booked guest's barber is running. */
export function bookingDelayMinutes(ctx: ShopContext, ticketId: string): number {
  const t = ctx.tickets.find((x) => x.id === ticketId);
  if (!t || t.bookedAt == null) return 0;
  const e = estimatesById(ctx).get(ticketId);
  if (!e) return 0;
  return Math.max(0, Math.round((e.startAt - Math.max(t.bookedAt, t.lateUntil ?? 0)) / MIN));
}
