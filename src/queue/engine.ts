// Chairline queue engine — pure functions, no database or network access.
// Source of truth: docs/BUILD_SPEC.md §7 (§7.8 covers bookings). All times are epoch milliseconds.

export type TicketStatus =
  | 'waiting' | 'near' | 'called' | 'seated' | 'done' | 'left' | 'no_show' | 'expired'
  | 'booked' | 'cancelled';

export interface Ticket {
  id: string;
  name: string;
  source: 'remote' | 'walkin';
  phone?: string | null;
  serviceId: string;
  barberPref: string | null; // barber id, or null for "First free"
  status: TicketStatus;
  joinedAt: number;
  lateUntil?: number | null; // set when the guest taps "Running late" (press time + 10 min)
  sortOverride?: number | null; // staff reordering; compared like joinedAt
  nearSentAt?: number | null;
  calledAt?: number | null;
  seatedAt?: number | null;
  chairBarberId?: string | null; // set when called or seated
  bookedAt?: number | null; // set for bookings: the booked start time
  arrivedAt?: number | null; // bookings: when the guest checked in at the shop
  bookedEnd?: number | null; // bookings: end of the reserved time, fixed when booked (§9)
}

export interface Barber {
  id: string;
  name: string;
  chair: number;
  working: boolean; // working today
  breakUntil?: number | null;
  services?: string[] | null; // service ids this barber does; null/undefined = all services
}

export interface Service {
  id: string;
  name: string;
  defaultMinutes: number;
}

/** barberId -> serviceId -> learned minutes */
export type Averages = Record<string, Record<string, number>>;

export interface ShopDay {
  opensAt: number;
  closesAt: number;
}

export interface Estimate {
  ticketId: string;
  position: number; // 1-based among open tickets
  startAt: number; // estimated time in the chair
  barberId: string; // chair the simulation assigned
}

const MIN = 60_000;
export const OPEN_STATUSES: TicketStatus[] = ['waiting', 'near', 'called'];
export const LATE_MINUTES = 10;
export const NEAR_MINUTES = 15;
export const IN_CHAIR_FLOOR_MINUTES = 2;
export const BOOKING_REMINDER_MINUTES = 60;
export const BOOKING_GRACE_MINUTES = 10;
export const BOOKING_DUE_MINUTES = 5;

export function isBooking(t: Ticket): boolean {
  return t.bookedAt != null;
}

/** When a booked guest can actually start: their booked time, or later if they said they're running late. */
export function bookingStart(t: Ticket): number {
  return Math.max(t.bookedAt as number, t.lateUntil ?? 0);
}

export function offers(b: Barber, serviceId: string): boolean {
  return !b.services || b.services.includes(serviceId);
}

/** Bookings still to happen or being called (not yet seated). */
export function activeBookings(tickets: Ticket[]): Ticket[] {
  return tickets.filter((t) => isBooking(t) && (t.status === 'booked' || t.status === 'called'))
    .slice().sort((a, b) => (a.bookedAt as number) - (b.bookedAt as number) || a.id.localeCompare(b.id));
}

export function isOpen(t: Ticket): boolean {
  return OPEN_STATUSES.includes(t.status);
}

/** §7.1 — open walk-in queue (remote + in-shop walk-ins) in order. Bookings are not in this list. */
export function orderQueue(tickets: Ticket[]): Ticket[] {
  return tickets
    .filter((t) => isOpen(t) && !isBooking(t))
    .slice()
    .sort((a, b) => {
      const ka = a.sortOverride ?? a.joinedAt;
      const kb = b.sortOverride ?? b.joinedAt;
      return ka - kb || a.id.localeCompare(b.id);
    });
}

export function serviceMinutes(averages: Averages, services: Service[], barberId: string, serviceId: string): number {
  const learned = averages[barberId]?.[serviceId];
  if (typeof learned === 'number') return learned;
  const svc = services.find((s) => s.id === serviceId);
  return svc ? svc.defaultMinutes : 30;
}

/** §7.2 — learned service time update. Returns the old value for mis-taps under 3 minutes. */
export function updateAverage(oldMinutes: number, actualMinutes: number): number {
  if (actualMinutes < 3) return oldMinutes;
  const clamped = Math.min(120, Math.max(5, actualMinutes));
  return Math.round(0.7 * oldMinutes + 0.3 * clamped);
}

function workingChairs(barbers: Barber[]): Barber[] {
  return barbers.filter((b) => b.working).slice().sort((a, b) => a.chair - b.chair);
}

interface SimInput {
  now: number;
  barbers: Barber[];
  services: Service[];
  averages: Averages;
  tickets: Ticket[];
}

/** Starting free-at time for each working chair. */
function chairFreeAt(input: SimInput): Map<string, number> {
  const { now, barbers, services, averages, tickets } = input;
  const free = new Map<string, number>();
  for (const b of workingChairs(barbers)) {
    const seated = tickets.find((t) => t.status === 'seated' && t.chairBarberId === b.id);
    let at = now;
    if (seated && seated.seatedAt != null) {
      const end = seated.seatedAt + serviceMinutes(averages, services, b.id, seated.serviceId) * MIN;
      at = Math.max(end, now + IN_CHAIR_FLOOR_MINUTES * MIN);
    } else if (b.breakUntil != null && b.breakUntil > now) {
      at = b.breakUntil;
    }
    free.set(b.id, at);
  }
  return free;
}

/** §7.3 + §7.8 — the one wait-estimate function used everywhere.
 * Walk-ins get a position (1-based); bookings get position 0 and their estimated start. */
export function estimateQueue(input: SimInput): Estimate[] {
  const { now, barbers, services, averages, tickets } = input;
  const chairs = workingChairs(barbers);
  if (chairs.length === 0) return [];
  const free = chairFreeAt(input);
  const dur = (chairId: string, t: Ticket) => serviceMinutes(averages, services, chairId, t.serviceId) * MIN;
  const result = new Map<string, Estimate>();

  // Called guests (walk-in or booking) already own a chair: place them first.
  for (const t of tickets.filter((x) => x.status === 'called' && x.chairBarberId && free.has(x.chairBarberId))) {
    const b = t.chairBarberId as string;
    const start = Math.max(free.get(b) as number, now);
    free.set(b, start + dur(b, t));
    result.set(t.id, { ticketId: t.id, position: 0, startAt: start, barberId: b });
  }

  // Bookings reserve time on their barber's chair.
  const res = new Map<string, Ticket[]>();
  for (const c of chairs) res.set(c.id, []);
  for (const t of activeBookings(tickets)) {
    if (t.status !== 'booked') continue;
    const list = t.barberPref ? res.get(t.barberPref) : undefined;
    if (list) list.push(t);
    else result.set(t.id, { ticketId: t.id, position: 0, startAt: t.bookedAt as number, barberId: t.barberPref ?? '' });
  }

  // Chair-driven simulation: the chair that frees up first takes the next guest who can use it.
  // A walk-in only goes in before a booking if their cut will finish by the booked time.
  // A late guest who isn't ready yet is skipped for now, so people behind them can go first (§7.4).
  const ordered = orderQueue(tickets);
  const earliestOf = (t: Ticket) => Math.max(now, t.lateUntil ?? 0);
  const eligible = (t: Ticket, c: Barber) => {
    if (!offers(c, t.serviceId)) return false;
    const pref = t.barberPref == null ? null : chairs.find((x) => x.id === t.barberPref);
    return t.barberPref == null || t.barberPref === c.id || !pref || !offers(pref, t.serviceId);
  };
  let remaining = ordered.filter((t) => !result.has(t.id));
  while (true) {
    let chair: Barber | null = null;
    for (const c of chairs) {
      const has = remaining.some((t) => eligible(t, c)) || (res.get(c.id) as Ticket[]).length > 0;
      if (!has) continue;
      if (!chair || (free.get(c.id) as number) < (free.get(chair.id) as number)) chair = c;
    }
    if (!chair) break;
    const c = chair;
    const at = free.get(c.id) as number;
    const queue = res.get(c.id) as Ticket[];
    const nextB = queue[0];
    const mine = remaining.filter((t) => eligible(t, c));
    const ready = mine.filter((t) => earliestOf(t) <= at);
    const fits = (t: Ticket) => !nextB || Math.max(at, earliestOf(t)) + dur(c.id, t) <= bookingStart(nextB);
    // A booking that's already due never "fits" behind anyone, so it goes first automatically.
    const pick: Ticket = ready.find(fits) ?? nextB
      ?? (ready.length ? ready[0] : mine.reduce((p, q) => (earliestOf(q) < earliestOf(p) ? q : p)));
    const start = isBooking(pick) ? Math.max(at, bookingStart(pick)) : Math.max(at, earliestOf(pick));
    free.set(c.id, start + dur(c.id, pick));
    result.set(pick.id, { ticketId: pick.id, position: 0, startAt: start, barberId: c.id });
    if (isBooking(pick)) queue.shift();
    else remaining = remaining.filter((t) => t.id !== pick.id);
  }

  const walkins = ordered.map((t, i) => (result.has(t.id) ? { ...(result.get(t.id) as Estimate), position: i + 1 } : null))
    .filter((e): e is Estimate => e !== null);
  const bookings = tickets.filter((t) => isBooking(t) && result.has(t.id) && !ordered.includes(t))
    .map((t) => result.get(t.id) as Estimate);
  return [...walkins, ...bookings];
}

/** Rounds a wait up to the nearest 5 minutes, for display. */
export function displayWaitMinutes(startAt: number, now: number): number {
  const mins = Math.max(0, (startAt - now) / MIN);
  return Math.ceil(mins / 5) * 5;
}

/** §7.3.4 — estimated wait for a new guest, for each barber choice on the join page. */
export function joinEstimates(input: SimInput & { serviceId: string; allowFirstFree?: boolean }): { barberPref: string | null; startAt: number; waitMinutes: number }[] {
  const able = workingChairs(input.barbers).filter((b) => offers(b, input.serviceId)).map((b) => b.id);
  const choices: (string | null)[] = [...(input.allowFirstFree === false || able.length === 0 ? [] : [null]), ...able];
  return choices.map((pref) => {
    const probe: Ticket = {
      id: '__probe__', name: 'probe', source: 'remote', serviceId: input.serviceId, barberPref: pref,
      status: 'waiting', joinedAt: Number.MAX_SAFE_INTEGER
    };
    const est = estimateQueue({ ...input, tickets: [...input.tickets, probe] }).find((e) => e.ticketId === '__probe__');
    const startAt = est ? est.startAt : input.now;
    return { barberPref: pref, startAt, waitMinutes: displayWaitMinutes(startAt, input.now) };
  });
}

/** §3.1 — can a new guest join right now? */
export function canJoin(args: { paused: boolean; now: number; day: ShopDay | null; newGuestStartAt: number }):
  { ok: true } | { ok: false; reason: 'paused' | 'closed' | 'full' } {
  if (args.paused) return { ok: false, reason: 'paused' };
  if (!args.day || args.now < args.day.opensAt || args.now >= args.day.closesAt) return { ok: false, reason: 'closed' };
  if (args.newGuestStartAt >= args.day.closesAt) return { ok: false, reason: 'full' };
  return { ok: true };
}

/** §7.4 — guest taps "Running late" (once per ticket). */
export function applyLate(t: Ticket, now: number): Ticket {
  if (t.lateUntil != null) return t;
  // A booked guest who's running late gets 10 minutes past their booked time (or past now, if that's later).
  const base = isBooking(t) ? Math.max(now, t.bookedAt as number) : now;
  return { ...t, lateUntil: base + LATE_MINUTES * MIN };
}

/** §7.5 — should the "nearly up" text be sent for this ticket now? */
export function shouldSendNear(args: {
  ticket: Ticket; estimate: Estimate | undefined; now: number; allowanceLeft: number; shopOpen: boolean;
}): boolean {
  const { ticket: t, estimate: e, now } = args;
  if (t.source !== 'remote' || !t.phone) return false;
  if (t.nearSentAt != null) return false; // one service text per ticket, ever
  if (args.allowanceLeft <= 0) return false;
  if (isBooking(t)) {
    // §7.8 — the booking reminder, 60 min before. Sent even before opening time (an early booking still needs it).
    const at = t.bookedAt as number;
    return t.status === 'booked' && at > now && at - now <= BOOKING_REMINDER_MINUTES * MIN;
  }
  if (!args.shopOpen || !e) return false;
  if (t.status !== 'waiting') return false;
  return e.position <= 2 || e.startAt - now <= NEAR_MINUTES * MIN;
}

/** §4 Seat — which chair should this guest go to? null = no matching free chair. */
export function seatTarget(t: Ticket, barbers: Barber[], tickets: Ticket[], now: number): string | null {
  const busy = new Set(
    tickets.filter((x) => (x.status === 'seated' || x.status === 'called') && x.id !== t.id && x.chairBarberId)
      .map((x) => x.chairBarberId as string)
  );
  if (t.chairBarberId && !tickets.some((x) => x.status === 'seated' && x.chairBarberId === t.chairBarberId)) {
    return t.chairBarberId; // a called guest goes to the chair they were called to
  }
  const free = workingChairs(barbers)
    .filter((b) => !busy.has(b.id) && !(b.breakUntil != null && b.breakUntil > now) && offers(b, t.serviceId));
  const match = t.barberPref ? free.filter((b) => b.id === t.barberPref) : free;
  if (isBooking(t) || match.length < 2) return match.length ? match[0].id : null;
  // A walk-in prefers a chair whose next booking isn't due in the next 5 minutes.
  const dueSoon = (b: Barber) => tickets.some((x) => isBooking(x) && x.status === 'booked' && x.barberPref === b.id
    && bookingStart(x) <= now + BOOKING_DUE_MINUTES * MIN);
  return (match.find((b) => !dueSoon(b)) ?? match[0]).id;
}

/** §4 / §7.8 — the booking a walk-in would run into if seated in this chair now (the board asks first), or null. */
export function runsIntoBooking(args: {
  now: number; barberId: string; serviceId: string; tickets: Ticket[]; services: Service[]; averages: Averages;
}): Ticket | null {
  const { now, barberId, serviceId, tickets, services, averages } = args;
  const end = now + serviceMinutes(averages, services, barberId, serviceId) * MIN;
  return activeBookings(tickets).find((t) => t.status === 'booked' && t.barberPref === barberId && bookingStart(t) < end) ?? null;
}

/** §4 / §7.8 — who should this barber take next? A due booking comes first; otherwise the next walk-in
 * whose cut finishes before the barber's next booking. Pass ctx to make it booking- and service-aware. */
export function nextForChair(
  barberId: string, tickets: Ticket[],
  ctx?: { now: number; barbers: Barber[]; services: Service[]; averages: Averages }
): Ticket | null {
  const open = orderQueue(tickets).filter((t) => t.status !== 'called');
  if (!ctx) return open.find((t) => t.barberPref === null || t.barberPref === barberId) ?? null;
  const me = ctx.barbers.find((b) => b.id === barberId);
  // Same eligibility as estimateQueue: their choice, First free, or a choice who isn't working / doesn't do the service.
  const mine = open.filter((t) => {
    if (me && !offers(me, t.serviceId)) return false;
    if (t.barberPref === null || t.barberPref === barberId) return true;
    const pref = ctx.barbers.find((b) => b.id === t.barberPref);
    return !pref || !pref.working || !offers(pref, t.serviceId);
  });
  const books = activeBookings(tickets).filter((t) => t.status === 'booked' && t.barberPref === barberId);
  const due = books.find((t) => bookingStart(t) <= ctx.now + BOOKING_DUE_MINUTES * MIN);
  if (due) return due;
  const nextB = books[0];
  if (!nextB) return mine[0] ?? null;
  const fit = mine.find((t) => ctx.now + serviceMinutes(ctx.averages, ctx.services, barberId, t.serviceId) * MIN <= bookingStart(nextB));
  return fit ?? (nextB.arrivedAt != null ? nextB : null);
}

/** §7.8 — free booking start times for one barber on one day. */
export function availableSlots(args: {
  now: number; day: ShopDay; barber: Barber; serviceId: string; services: Service[]; averages: Averages;
  tickets: Ticket[]; stepMinutes?: number; minNoticeMinutes?: number;
}): number[] {
  const { now, day, barber, serviceId, services, averages, tickets } = args;
  if (!barber.working || !offers(barber, serviceId)) return [];
  const step = (args.stepMinutes ?? 15) * MIN;
  const d = serviceMinutes(averages, services, barber.id, serviceId) * MIN;
  const busy = tickets
    .filter((t) => isBooking(t) && t.barberPref === barber.id && ['booked', 'called', 'seated'].includes(t.status))
    .map((t) => [t.bookedAt as number,
      t.bookedEnd ?? (t.bookedAt as number) + serviceMinutes(averages, services, barber.id, t.serviceId) * MIN]);
  const earliest = Math.max(day.opensAt, now + (args.minNoticeMinutes ?? 30) * MIN);
  const first = day.opensAt + Math.ceil((earliest - day.opensAt) / step) * step;
  const out: number[] = [];
  for (let s = first; s + d <= day.closesAt; s += step) {
    if (!busy.some(([a, b]) => s < b && a < s + d)) out.push(s);
  }
  return out;
}

/** §7.8 — a booked guest who hasn't arrived 10 minutes after their time (the board flags it). */
export function isBookingOverdue(t: Ticket, now: number): boolean {
  return isBooking(t) && t.status === 'booked' && t.arrivedAt == null && now > bookingStart(t) + BOOKING_GRACE_MINUTES * MIN;
}

/** §7.7 — tickets to expire at closing + 60 minutes. */
export function ticketsToExpire(tickets: Ticket[], now: number, day: ShopDay): string[] {
  if (now < day.closesAt + 60 * MIN) return [];
  return tickets.filter((t) => isOpen(t) || t.status === 'booked').map((t) => t.id);
}

/** §3.1 — UK mobile → E.164, or null if invalid. */
export function normaliseUkMobile(input: string): string | null {
  const s = input.replace(/[\s\-().]/g, '');
  const m = s.match(/^(?:\+44|0044|0)(7\d{9})$/);
  return m ? '+44' + m[1] : null;
}

export function ordinal(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return n + 'th';
  return n + (n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th');
}

/** §8 — the one SMS body. Keep it GSM-7 and one segment. */
export function nearTextBody(args: { name: string; shop: string; holdMinutes: number; link: string }): string {
  return `${args.name}, you're nearly up at ${args.shop}. Head back now - we'll hold your place for ${args.holdMinutes} min. ${args.link}`;
}

/** §7.8 — the one booking reminder (sent 60 minutes before). GSM-7, one segment. */
export function bookingReminderBody(args: { name: string; shop: string; time: string; barber: string; link: string }): string {
  return `${args.name}, see you at ${args.shop} at ${args.time} with ${args.barber}. Running late or can't make it? ${args.link}`;
}
