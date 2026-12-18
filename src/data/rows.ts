// Database rows (BUILD_SPEC §9) and conversion to the engine's types. Times in the database are ISO strings.
import type { Barber, Service, Ticket, TicketStatus } from '../queue/engine.ts';
import { fromIso } from '../lib/time.ts';

export interface ShopRow {
  id: string; slug: string; name: string; short_name: string | null; colour: string | null; review_url: string | null;
  plan: string; text_allowance: number; text_topup: number; hold_minutes: number; paused: number;
  bookings_on: number; first_free_on: number; book_days_ahead: number; book_notice_minutes: number; last_booking: string | null;
  board_pin_hash: string | null; display_key: string; timezone: string; is_concept: number; created_at: string;
  staff_word: string; seat_word: string; has_mark: number;
}

/** Every column except mark_url (an uploaded logo can be large; it's served by its own endpoint). */
export const SHOP_COLS = `id, slug, name, short_name, colour, review_url, plan, text_allowance, text_topup, hold_minutes, paused,
  bookings_on, first_free_on, book_days_ahead, book_notice_minutes, last_booking, board_pin_hash, display_key, timezone,
  is_concept, created_at, staff_word, seat_word, (mark_url IS NOT NULL) AS has_mark`;

export interface BarberRow {
  id: string; shop_id: string; name: string; chair: number; working_days: string | null; active: number;
  break_until: string | null; takes_bookings: number; services: string | null;
}

export interface ServiceRow { id: string; shop_id: string; name: string; default_minutes: number; sort: number; active: number }

export interface TicketRow {
  id: string; shop_id: string; token: string; shortcode: string | null; display_no: number; day: string;
  name: string; phone: string | null; source: 'remote' | 'walkin'; service_id: string; barber_pref: string | null;
  status: TicketStatus; late_until: string | null; on_the_way: number; sort_override: number | null;
  joined_at: string; near_sent_at: string | null; called_at: string | null; seated_at: string | null;
  finished_at: string | null; closed_at: string | null; chair_barber_id: string | null;
  booked_at: string | null; booked_end: string | null; arrived_at: string | null; added_by: 'guest' | 'staff' | null;
}

export function barberServices(r: BarberRow): string[] | null {
  if (!r.services) return null;
  try {
    const v = JSON.parse(r.services);
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : null;
  } catch { return null; }
}

/** working_days is 7 characters, Monday first. weekday: 0 = Sunday. */
export function worksOnWeekday(workingDays: string | null, weekday: number): boolean {
  const days = workingDays && workingDays.length === 7 ? workingDays : '1111110';
  return days[(weekday + 6) % 7] === '1';
}

export function toBarber(r: BarberRow, working: boolean): Barber {
  return {
    id: r.id, name: r.name, chair: r.chair, working,
    breakUntil: fromIso(r.break_until), services: barberServices(r)
  };
}

export function toService(r: ServiceRow): Service {
  return { id: r.id, name: r.name, defaultMinutes: r.default_minutes };
}

export function toTicket(r: TicketRow): Ticket {
  return {
    id: r.id, name: r.name, source: r.source, phone: r.phone, serviceId: r.service_id, barberPref: r.barber_pref,
    status: r.status, joinedAt: fromIso(r.joined_at) as number, lateUntil: fromIso(r.late_until),
    sortOverride: r.sort_override, nearSentAt: fromIso(r.near_sent_at), calledAt: fromIso(r.called_at),
    seatedAt: fromIso(r.seated_at), chairBarberId: r.chair_barber_id, bookedAt: fromIso(r.booked_at),
    arrivedAt: fromIso(r.arrived_at), bookedEnd: fromIso(r.booked_end)
  };
}
