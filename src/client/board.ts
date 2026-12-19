// Barber board: /s/{shop}/board (BUILD_SPEC §4, design/Board). Polls every 5 s; every action returns the
// fresh board from the server, which replaces what's on screen.
import { $, api, applyShop, esc, hm, ampm, mmss, pathParts, poll, serverNow, syncClock, markHtml, validPhone } from './_common.ts';
import type { ShopHead } from './_common.ts';
import { cap, inSeat, seatTag } from '../lib/words.ts';

interface Chair {
  barberId: string; name: string; chair: number; state: 'busy' | 'free' | 'break' | 'called'; breakUntil: number | null;
  nextBooking: { name: string; at: number } | null;
  seated?: { ticketId: string; name: string; service: string; seatedAt: number; booked: boolean; runsInto: { name: string; at: number } | null };
  called?: { ticketId: string; name: string; service: string; holdUntil: number; onTheWay: boolean; booked: boolean; at: number | null; arrived: boolean };
  next?: { kind: 'booking' | 'walkin' | 'keep' | 'none'; ticketId?: string; name?: string; service?: string; at?: number; arrived?: boolean; doneBy?: number; before?: { name: string; at: number } | null };
}
interface LineRow {
  id: string; pos: number; no: number; name: string; remote: boolean; service: string; serviceId: string; pref: string; prefId: string | null;
  joinedAt: number; status: string; late: boolean; texted: boolean; noText?: boolean; onTheWay: boolean; holdUntil: number | null; chair: number | null;
}
interface BookingCard {
  id: string; at: number; name: string; barberId: string; barber: string; service: string; status: string; arrived: boolean;
  late: boolean; reminded: boolean; noText?: boolean; overdue: number; holdUntil: number | null; onTheWay: boolean;
}
interface View {
  shop: ShopHead & { holdMinutes: number }; now: number; today: string; open: boolean; paused: boolean; waiting: number; lineWait: number;
  chairs: Chair[]; line: LineRow[]; bookings: BookingCard[]; bookingsLeft: number;
  day: { id: string; at: number; name: string; barber: string; service: string; status: string; arrived: boolean }[];
  services: { id: string; name: string; minutes: number }[];
  barbers: { id: string; name: string; chair: number; services: string[] | null; working: boolean; takesBookings: boolean; days: boolean[] }[];
  bookDays: { date: string; label: string; num: number; mid: string; long: string; open: boolean }[];
}
type Res = { ok?: boolean; toast?: string | null; undo?: string; view?: View; error?: string; message?: string; action?: string; shop?: ShopHead };

const app = document.getElementById('app') as HTMLElement;
const slug = pathParts()[1] ?? '';
const API = `/api/s/${encodeURIComponent(slug)}/board`;
let view: View | null = null;
let lastJson = '';
const tz = () => view?.shop.tz ?? 'Europe/London';
const t12 = (e: number) => hm(e, tz());
const two = (n: number) => String(n).padStart(2, '0');

// ── Toast (4 s, optional action) ──
let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(text: string, action?: { label: string; run: () => void }) {
  document.querySelector('.bd-toast')?.remove();
  clearTimeout(toastTimer);
  const el = document.createElement('div');
  el.className = 'bd-toast';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span>${esc(text)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
  if (action) el.querySelector('button')!.addEventListener('click', () => { el.remove(); action.run(); });
  document.body.appendChild(el);
  toastTimer = setTimeout(() => el.remove(), action ? 4000 : 3200);
}

// ── Server calls ──
async function act(path: string, body: Record<string, unknown> = {}, opts: { retryLabel?: string } = {}) {
  const res = await api<Res>(API + path, body);
  const d = res.data;
  if (d.view) setView(d.view);
  if (res.status === 401) { showPin(); return; }
  if (res.ok) {
    if (d.toast) {
      if (d.undo) toast(d.toast, { label: 'Undo', run: () => act(`/tickets/${d.undo}/undo`) });
      else toast(d.toast);
    }
    return;
  }
  if (d.error === 'confirm' && d.action) {
    toast(d.message ?? '', { label: d.action, run: () => act(path, { ...body, force: true }) });
    return;
  }
  if (!d.view) refresh();
  toast(d.message ?? opts.retryLabel ?? 'Something went wrong. Try again.');
}

async function refresh(): Promise<number | void> {
  const res = await api<View & Res>(API);
  if (res.status === 401) { if (!$('#pin-form')) showPin(res.data.shop); return 60_000; }
  if (!res.ok) return;
  setView(res.data);
}

function setView(v: View) {
  syncClock(v.now);
  const first = !view;
  view = v;
  if (first) {
    applyShop(v.shop, 'Board');
    document.title = `${v.shop.short} · Board`;
  }
  const json = JSON.stringify({ ...v, now: 0 });
  if (json === lastJson && !first) return;
  lastJson = json;
  render();
}

// ── Chips ──
function lineChip(r: LineRow): string {
  if (r.status === 'called') {
    if (r.onTheWay) return '<span class="chip ok">ON THE WAY</span>';
    return r.holdUntil && r.holdUntil > serverNow()
      ? `<span class="chip accent" data-until="${r.holdUntil}" data-prefix="CALLED ">CALLED ${mmss(r.holdUntil - serverNow())}</span>`
      : '<span class="chip danger">HOLD EXPIRED</span>';
  }
  if (r.late) return '<span class="chip warn">LATE +10</span>';
  if (r.texted) return '<span class="chip warn">TEXTED</span>';
  if (r.noText) return '<span class="chip danger">NO TEXT – ALLOWANCE USED</span>';
  if (!r.remote) return '<span class="chip ok">IN SHOP</span>';
  return '<span class="chip">AWAY</span>';
}

function bookingChip(b: BookingCard): string {
  if (b.status === 'called') {
    if (b.onTheWay) return '<span class="chip sm ok">ON THE WAY</span>';
    return b.holdUntil && b.holdUntil > serverNow()
      ? `<span class="chip sm accent" data-until="${b.holdUntil}" data-prefix="CALLED ">CALLED ${mmss(b.holdUntil - serverNow())}</span>`
      : '<span class="chip sm danger">HOLD EXPIRED</span>';
  }
  if (b.arrived) return '<span class="chip sm ok">ARRIVED</span>';
  if (b.overdue > 0) return `<span class="chip sm danger">NOT ARRIVED +${b.overdue}</span>`;
  if (b.late) return '<span class="chip sm warn">LATE +10</span>';
  if (b.at <= serverNow() + 5 * 60_000) return '<span class="chip sm warn">DUE</span>';
  if (b.reminded) return '<span class="chip sm info">REMINDED</span>';
  if (b.noText) return '<span class="chip sm danger">NO TEXT – ALLOWANCE USED</span>';
  return '<span class="chip sm">BOOKED</span>';
}

// ── Render ──
function statusHtml(v: View) {
  if (v.paused) return '<div class="bd-status paused"><span class="dot warn"></span>PAUSED · NOT TAKING NEW GUESTS</div>';
  if (!v.open) return `<div class="bd-status"><span class="dot off"></span>CLOSED · ${v.waiting} WAITING</div>`;
  return `<div class="bd-status"><span class="dot"></span>OPEN · ${v.waiting} WAITING · ~${v.lineWait} MIN</div>`;
}

function clockText() {
  const now = serverNow();
  const wd = new Intl.DateTimeFormat('en-GB', { timeZone: tz(), weekday: 'short' }).format(new Date(now)).toUpperCase();
  return `${wd} ${t12(now)} ${ampm(now, tz())}`;
}

function chairHtml(c: Chair) {
  const seat = (view as View).shop.seat;
  const nb = c.nextBooking ? `NEXT BOOKING ${t12(c.nextBooking.at)} · ${esc(c.nextBooking.name.toUpperCase())}` : '';
  const tag = { busy: seatTag(seat), free: 'FREE', break: 'BREAK', called: 'CALLED' }[c.state];
  const brk = c.state === 'free' || c.state === 'busy' ? `<button type="button" class="brk" data-break="${esc(c.barberId)}" aria-label="Start a break for ${esc(c.name)}">BREAK</button>` : '';
  let body = '';
  if (c.state === 'busy' && c.seated) {
    const s = c.seated;
    body = `<div class="chair-line"><span>${esc(s.name)} <span class="dim">· ${esc(s.service)}</span></span><span class="timer" data-since="${s.seatedAt}">${mmss(serverNow() - s.seatedAt)}</span></div>
      ${s.runsInto ? `<div class="amber">Running into ${esc(s.runsInto.name)}'s ${t12(s.runsInto.at)}</div>` : ''}
      <button type="button" class="cb ghost" data-finish="${esc(c.barberId)}">Finished</button>`;
  } else if (c.state === 'called' && c.called) {
    const k = c.called;
    const hold = k.onTheWay ? 'ON THE WAY' : k.holdUntil > serverNow()
      ? `<span data-until="${k.holdUntil}" data-prefix="PLACE HELD ">PLACE HELD ${mmss(k.holdUntil - serverNow())}</span>` : '<span class="amber">HOLD EXPIRED</span>';
    body = `<div class="chair-next"><span>${esc(k.name)} · ${esc(k.service)}${k.booked && k.at ? ` · booked ${t12(k.at)}` : ''}</span><span>${hold}</span></div>
      <div class="cb-row"><button type="button" class="cb" data-seat="${esc(k.ticketId)}" data-chair="${esc(c.barberId)}">Seat</button>
      <button type="button" class="cb quiet" data-noshow="${esc(k.ticketId)}">No-show</button></div>`;
  } else if (c.state === 'break') {
    body = `<div class="chair-line dim">On break · back ${c.breakUntil ? t12(c.breakUntil) : ''}</div>
      <button type="button" class="cb quiet" data-back="${esc(c.barberId)}">Back ${esc(inSeat(seat))}</button>`;
  } else {
    const n = c.next ?? { kind: 'none' };
    let text = `Nobody waiting for ${esc(c.name)}`;
    let sub = 'NOTHING BOOKED';
    let btn = '<button type="button" class="cb off" disabled>Nobody to call</button>';
    if (n.kind === 'booking') {
      text = `Booked ${t12(n.at as number)}: ${esc(n.name)} · ${esc(n.service)}`;
      sub = n.arrived ? 'ARRIVED' : 'DUE · NOT HERE YET';
      btn = `<button type="button" class="cb" data-call="${esc(n.ticketId)}" data-chair="${esc(c.barberId)}">Call ${esc(n.name)}</button>`;
    } else if (n.kind === 'walkin') {
      text = `Next for ${esc(c.name)}: ${esc(n.name)} · ${esc(n.service)}`;
      sub = n.before ? `DONE BY ${t12(n.doneBy as number)}, BEFORE ${esc(n.before.name.toUpperCase())} AT ${t12(n.before.at)}` : 'FROM THE LINE';
      btn = `<button type="button" class="cb" data-call="${esc(n.ticketId)}" data-chair="${esc(c.barberId)}">Call ${esc(n.name)}</button>`;
    } else if (n.kind === 'keep') {
      text = `Keeping free for ${esc(n.name)} · booked ${t12(n.at as number)}`;
      sub = 'NO WALK-IN FITS BEFORE THEN';
      btn = `<button type="button" class="cb off" disabled>Waiting for ${esc(n.name)}</button>`;
    }
    body = `<div class="chair-next"><span>${text}</span><span>${sub}</span></div>${btn}`;
  }
  return `<section class="chair ${c.state}" aria-label="${esc(cap(seat))} ${c.chair}, ${esc(c.name)}">
    <div class="chair-top"><span>${esc(seat.toUpperCase())} ${c.chair}</span>${brk}<span class="tag">${tag}</span></div>
    <div class="chair-who"><span class="serif">${esc(c.name)}</span><span class="nb">${nb}</span></div>
    ${body}
  </section>`;
}

function stripHtml(v: View) {
  if (!v.shop.bookingsOn && !v.bookings.length) return '';
  const cards = v.bookings.map((b) => {
    const main = b.arrived || b.status === 'called'
      ? `<button type="button" class="cb" data-seat="${esc(b.id)}">Seat</button>`
      : `<button type="button" class="cb ghost" data-arrived="${esc(b.id)}">Arrived</button>`;
    return `<div class="bk">
      <div class="bk-top"><span class="mono">${t12(b.at)}</span>${bookingChip(b)}</div>
      <div class="bk-who"><span class="serif">${esc(b.name)}</span><span class="meta">${esc(b.barber)} · ${esc(b.service)}</span></div>
      <div class="bk-btns">${main}<button type="button" class="cb quiet" data-noshow="${esc(b.id)}">No-show</button></div>
    </div>`;
  }).join('');
  return `<section class="strip" aria-label="Bookings">
    <div class="strip-head"><button type="button" data-open="day">BOOKED · NEXT 3 HOURS</button><span>${v.bookingsLeft} ${v.bookingsLeft === 1 ? 'BOOKING' : 'BOOKINGS'} LEFT TODAY</span></div>
    ${cards ? `<div class="strip-grid">${cards}</div>` : '<div class="strip-empty">No more bookings in the next 3 hours.</div>'}
  </section>`;
}

function lineHtml(v: View) {
  const rows = v.line.map((r) => {
    const waited = Math.max(0, Math.floor((serverNow() - r.joinedAt) / 60_000));
    const w = waited ? `${waited} MIN` : 'NOW';
    return `<div class="line-row">
      <span class="no">${two(r.pos)}</span>
      <div class="who"><span class="serif">${esc(r.name)}</span><small>${r.remote ? 'Joined from home' : 'Walked in'}</small></div>
      <span class="lsvc">${esc(r.service)}<span class="ph"> · ${esc(r.pref)} · ${w}</span></span>
      <span class="pref">${esc(r.pref)}</span>
      <span class="waited">${w}</span>
      ${lineChip(r)}
      <div class="acts">
        <button type="button" class="sb" data-seat="${esc(r.id)}">Seat</button>
        <button type="button" class="sb quiet" data-noshow="${esc(r.id)}">No-show</button>
        <button type="button" class="sb quiet more" data-row="${esc(r.id)}" aria-label="More for ${esc(r.name)}">⋯</button>
      </div>
    </div>`;
  }).join('');
  return `<section class="line" aria-label="The line">
    <div class="line-head"><span>NO.</span><span>THE LINE</span><span>SERVICE</span><span>${esc((view as View).shop.staff.toUpperCase())}</span><span>WAITED</span><span>STATUS</span><span></span></div>
    ${rows || '<div class="line-empty">The list is clear.</div>'}
  </section>`;
}

function render() {
  const v = view as View;
  const s = v.shop;
  app.innerHTML = `<main class="bd">
    <header class="bd-top">
      ${markHtml(s)}
      <div class="bd-name">${esc(s.short)}${s.concept ? '<small>CONCEPT</small>' : ''}</div>
      ${statusHtml(v)}
      <div class="bd-grow"></div>
      <span class="bd-clock" id="clock">${clockText()}</span>
      <button type="button" class="tb" data-open="${v.paused ? 'resume' : 'pause'}">${v.paused ? 'Resume list' : 'Pause list'}</button>
      <button type="button" class="tb" data-open="tv">Screens</button>
      ${s.bookingsOn ? '<button type="button" class="tb strong" data-open="book">+ Add booking</button>' : ''}
      <button type="button" class="tb fill" data-open="walk">+ Add walk-in</button>
    </header>
    <div class="chairs" style="--cols:${Math.min(Math.max(v.chairs.length, 1), 4)}">${v.chairs.map(chairHtml).join('')}</div>
    ${stripHtml(v)}
    ${lineHtml(v)}
  </main>`;
}

function tick() {
  const now = serverNow();
  const clock = $('#clock');
  if (clock) clock.textContent = clockText();
  document.querySelectorAll<HTMLElement>('[data-since]').forEach((el) => { el.textContent = mmss(now - Number(el.dataset.since)); });
  document.querySelectorAll<HTMLElement>('[data-until]').forEach((el) => {
    const left = Number(el.dataset.until) - now;
    if (left <= 0) { if (view) render(); return; }
    el.textContent = (el.dataset.prefix ?? '') + mmss(left);
  });
}

// ── Side panels ──
type Panel = 'walk' | 'book' | 'day' | 'break' | 'row' | 'tv';
interface Screen { id: string; name: string; pairedAt: number; lastSeenAt: number | null; pending: boolean }
const form = {
  walk: { name: '', serviceId: '', pref: null as string | null },
  book: { name: '', phone: '', barberId: '', serviceId: '', dayIdx: 0, time: null as number | null, slots: null as number[] | null, err: '' },
  breakFor: '', breakMins: 15, rowId: '',
  tv: { code: '', name: '', err: '', busy: false, screens: null as Screen[] | null }
};
let panel: Panel | null = null;

function closePanel() { panel = null; document.querySelector('.side-back')?.remove(); }

function openPanel(p: Panel) {
  panel = p;
  const v = view as View;
  if (p === 'walk') form.walk = { name: '', serviceId: v.services[0]?.id ?? '', pref: null };
  if (p === 'book') {
    const b = v.barbers.find((x) => x.takesBookings && x.working) ?? v.barbers.find((x) => x.takesBookings);
    form.book = { name: '', phone: '', barberId: b?.id ?? '', serviceId: '', dayIdx: 0, time: null, slots: null, err: '' };
    form.book.serviceId = v.services.find((s) => !b?.services || b.services.includes(s.id))?.id ?? '';
    if (b && !b.days[0]) form.book.dayIdx = Math.max(0, b.days.findIndex(Boolean));
    loadSlots();
  }
  if (p === 'tv') { form.tv = { code: '', name: '', err: '', busy: false, screens: null }; loadScreens(); }
  drawPanel();
  ($('.side input') as HTMLInputElement | null)?.focus();
}

const offers = (b: View['barbers'][number] | undefined, sid: string) => !!b && (!b.services || b.services.includes(sid));

function panelBody(p: Panel): { title: string; html: string } {
  const v = view as View;
  if (p === 'walk') {
    const f = form.walk;
    const barbers = v.barbers.filter((b) => b.working);
    return {
      title: 'Add a walk-in',
      html: `<div class="field"><label class="lbl" for="wk-name">NAME</label><input id="wk-name" class="input" type="text" maxlength="30" autocomplete="off" placeholder="First name" value="${esc(f.name)}"></div>
        <div class="lbl">SERVICE</div>
        <div class="pills">${v.services.map((s) => `<button type="button" class="pill${s.id === f.serviceId ? ' on' : ''}" data-wsvc="${esc(s.id)}">${esc(s.name)}</button>`).join('')}</div>
        <div class="lbl">${esc(v.shop.staff.toUpperCase())}</div>
        <div class="pills"><button type="button" class="pill${f.pref == null ? ' on' : ''}" data-wpref="">First free</button>${barbers.map((b) => {
          const can = offers(b, f.serviceId);
          return `<button type="button" class="pill${f.pref === b.id ? ' on' : ''}${can ? '' : ' dim'}" ${can ? '' : 'disabled'} data-wpref="${esc(b.id)}">${esc(b.name)}</button>`;
        }).join('')}</div>
        <div class="note">Walk-ins go to the back of the line. No phone number needed.</div>
        <button type="button" class="go" data-go="walk">Add to the line</button>`
    };
  }
  if (p === 'book') {
    const f = form.book;
    const barbers = v.barbers.filter((b) => b.takesBookings);
    const b = barbers.find((x) => x.id === f.barberId);
    const d = v.bookDays[f.dayIdx];
    const ready = !!f.name.trim() && f.time != null;
    const times = f.slots == null ? '<div class="lbl" style="grid-column:1/-1">LOADING…</div>'
      : f.slots.length ? f.slots.map((t) => `<button type="button" class="tpill${t === f.time ? ' on' : ''}" data-btime="${t}">${t12(t)}</button>`).join('')
        : `<div class="note" style="grid-column:1/-1;margin:0">${esc(b?.name ?? '')} is fully booked on ${f.dayIdx === 0 ? 'today' : esc(d?.mid ?? '')}.</div>`;
    const hasPhone = validPhone(f.phone);
    return {
      title: 'Add a booking',
      html: `<div class="row2">
          <div class="field"><label class="lbl" for="bk-name">NAME</label><input id="bk-name" class="input" type="text" maxlength="30" autocomplete="off" placeholder="First name" value="${esc(f.name)}"></div>
          <div class="field"><label class="lbl" for="bk-phone">MOBILE (OPTIONAL)</label><input id="bk-phone" class="input" type="tel" inputmode="tel" maxlength="20" autocomplete="off" placeholder="07…" value="${esc(f.phone)}"></div>
        </div>
        <div class="lbl">${esc(v.shop.staff.toUpperCase())}</div>
        <div class="pills">${barbers.map((x) => `<button type="button" class="pill${x.id === f.barberId ? ' on' : ''}" data-bbarber="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>
        <div class="lbl">SERVICE</div>
        <div class="pills">${v.services.map((s) => {
          const can = offers(b, s.id);
          return `<button type="button" class="pill${s.id === f.serviceId ? ' on' : ''}${can ? '' : ' dim'}" ${can ? '' : 'disabled'} data-bsvc="${esc(s.id)}">${esc(s.name)}</button>`;
        }).join('')}</div>
        <div class="lbl">DAY</div>
        <div class="days-mini">${v.bookDays.map((x, i) => {
          const off = !x.open || !b?.days[i];
          return `<button type="button" class="day${i === f.dayIdx ? ' on' : ''}${off ? ' off' : ''}" ${off ? 'disabled' : ''} data-bday="${i}"><span class="wd">${esc(x.label)}</span><span class="num">${x.num}</span></button>`;
        }).join('')}</div>
        <div class="lbl">FREE TIMES ${f.dayIdx === 0 ? 'TODAY' : esc((d?.mid ?? '').toUpperCase())}</div>
        <div class="tgrid">${times}</div>
        ${f.err ? `<p class="err">${esc(f.err)}</p>` : ''}
        <div class="note">${hasPhone ? "They'll get one reminder text an hour before. Never marketing." : 'No mobile, no reminder text. Add one if they want it.'}</div>
        <button type="button" class="go${ready ? '' : ' off'}" data-go="book">${f.time != null ? `Book ${t12(f.time)} with ${esc(b?.name ?? '')}` : 'Pick a time'}</button>`
    };
  }
  if (p === 'day') {
    const rows = v.day.map((d) => {
      const chip = { booked: 'BOOKED', called: 'CALLED', seated: seatTag(v.shop.seat), done: 'DONE', cancelled: 'CANCELLED', no_show: 'NO-SHOW', expired: 'EXPIRED' }[d.status] ?? d.status.toUpperCase();
      const cls = d.status === 'seated' || d.status === 'done' ? 'ok' : d.status === 'no_show' || d.status === 'cancelled' ? 'danger' : '';
      return `<div class="day-row"><span class="mono">${t12(d.at)}</span>
        <div class="who"><span>${esc(d.name)}</span><span>${esc(d.barber)} · ${esc(d.service)}${d.arrived && d.status === 'booked' ? ' · arrived' : ''}</span></div>
        ${d.status === 'booked' ? `<button type="button" class="sb quiet" data-cancel="${esc(d.id)}">Cancel</button>` : `<span class="chip sm ${cls}">${chip}</span>`}</div>`;
    }).join('');
    return { title: 'Bookings today', html: `<div class="day-rows">${rows || '<p class="note" style="margin:0">No bookings today.</p>'}</div>` };
  }
  if (p === 'break') {
    const b = v.barbers.find((x) => x.id === form.breakFor);
    return {
      title: `${b?.name ?? ''}'s break`,
      html: `<div class="lbl">HOW LONG</div>
        <div class="pills">${[15, 30, 45].map((m) => `<button type="button" class="pill${form.breakMins === m ? ' on' : ''}" data-bmins="${m}">${m} min</button>`).join('')}</div>
        <div class="field"><label class="lbl" for="brk-mins">OR MINUTES</label><input id="brk-mins" class="input" type="number" inputmode="numeric" min="5" max="240" placeholder="e.g. 60" value="${[15, 30, 45].includes(form.breakMins) ? '' : form.breakMins}"></div>
        <div class="note">The line and the join page allow for the break straight away.</div>
        <button type="button" class="go" data-go="break">Start break</button>`
    };
  }
  if (p === 'tv') {
    const f = form.tv;
    const seen = (s: Screen) => s.pending ? 'PAIRING… LOOK AT THE SCREEN'
      : s.lastSeenAt == null ? `PAIRED ${t12(s.pairedAt)} ${ampm(s.pairedAt, tz())}`
      : serverNow() - s.lastSeenAt < 5 * 60_000 ? "ON NOW" : `LAST SEEN ${t12(s.lastSeenAt)} ${ampm(s.lastSeenAt, tz())}`;
    const list = f.screens == null ? '<div class="lbl">LOADING…</div>'
      : f.screens.map((s) => `<div class="scr-row"><div class="who"><span class="serif">${esc(s.name)}</span><span class="mono">${seen(s)}</span></div>
          <button type="button" class="sb quiet" data-rmscreen="${esc(s.id)}">Remove</button></div>`).join('') || '<p class="note" style="margin:0">No screens yet.</p>';
    return {
      title: 'Screens',
      html: `<div class="scr-list">${list}</div>
        <div class="serif" style="font-size:24px;margin-top:6px">Add a screen</div>
        <div class="note" style="margin:0">A TV, a tablet or an old phone. Open ${esc(location.host)}/tv in its browser and type the code it shows.</div>
        <div class="field"><label class="lbl" for="tv-code">CODE ON THE SCREEN</label><input id="tv-code" class="input code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="9" placeholder="K7P 2QD" value="${esc(f.code)}"></div>
        <div class="field"><label class="lbl" for="tv-name">NAME THIS SCREEN</label><input id="tv-name" class="input" type="text" maxlength="30" autocomplete="off" placeholder="Front window" value="${esc(f.name)}"></div>
        ${f.err ? `<p class="err">${esc(f.err)}</p>` : ''}
        <div class="note" style="margin-top:auto">The screen switches over within a few seconds and stays paired after it's switched off.</div>
        <button type="button" class="go${f.busy ? ' off' : ''}" data-go="tv">Pair screen</button>`
    };
  }
  const r = v.line.find((x) => x.id === form.rowId);
  return {
    title: r ? esc(r.name) : 'Guest',
    html: r ? `<p class="note" style="margin:0">No. ${two(r.pos)} · ${esc(r.service)} · ${esc(r.pref)}</p>
      <button type="button" class="cb ghost" data-move="up" ${r.pos === 1 ? 'disabled' : ''}>Move up</button>
      <button type="button" class="cb ghost" data-move="down" ${r.pos === v.line.length ? 'disabled' : ''}>Move down</button>` : '<p class="note">They have left the line.</p>'
  };
}

function drawPanel() {
  if (!panel || !view) return;
  const { title, html } = panelBody(panel);
  let back = document.querySelector('.side-back') as HTMLElement | null;
  const focusId = (document.activeElement as HTMLElement | null)?.id;
  if (!back) {
    back = document.createElement('div');
    back.className = 'side-back';
    back.addEventListener('click', onPanelClick);
    back.addEventListener('input', onPanelInput);
    document.body.appendChild(back);
  }
  back.innerHTML = `<aside class="side" role="dialog" aria-modal="true" aria-label="${title}">
    <div class="side-head"><span class="serif">${title}</span><button type="button" class="side-x" data-close="1" aria-label="Close">×</button></div>${html}</aside>`;
  if (focusId) { const el = document.getElementById(focusId) as HTMLInputElement | null; if (el) { el.focus(); el.setSelectionRange?.(el.value.length, el.value.length); } }
}

async function loadScreens() {
  const res = await api<{ screens: Screen[] }>(API + '/screens');
  form.tv.screens = res.ok ? res.data.screens : [];
  if (panel === 'tv') drawPanel();
}

async function send<T>(method: string, path: string): Promise<{ ok: boolean; data: T }> {
  try {
    const r = await fetch(path, { method, headers: { accept: 'application/json' }, credentials: 'same-origin' });
    return { ok: r.ok, data: (await r.json().catch(() => ({}))) as T };
  } catch {
    return { ok: false, data: { message: "Can't reach the shop right now." } as T };
  }
}

async function loadSlots() {
  const v = view as View;
  const f = form.book;
  f.slots = null; f.time = null;
  const d = v.bookDays[f.dayIdx];
  if (!f.barberId || !f.serviceId || !d) { f.slots = []; return; }
  const key = `${f.barberId}|${f.serviceId}|${d.date}`;
  const res = await api<{ slots: number[] }>(`/api/s/${encodeURIComponent(slug)}/slots?barber=${encodeURIComponent(f.barberId)}&service=${encodeURIComponent(f.serviceId)}&date=${d.date}`);
  if (`${f.barberId}|${f.serviceId}|${v.bookDays[f.dayIdx]?.date}` !== key) return;
  f.slots = res.ok ? res.data.slots : [];
  if (panel === 'book') drawPanel();
}

function onPanelInput(e: Event) {
  const t = e.target as HTMLInputElement;
  if (t.id === 'wk-name') form.walk.name = t.value;
  if (t.id === 'bk-name') { form.book.name = t.value; form.book.err = ''; }
  if (t.id === 'bk-phone') { form.book.phone = t.value; form.book.err = ''; }
  if (t.id === 'brk-mins') form.breakMins = Number(t.value) || 15;
  if (t.id === 'tv-code') { form.tv.code = t.value; if (form.tv.err) { form.tv.err = ''; drawPanel(); } }
  if (t.id === 'tv-name') form.tv.name = t.value;
  if (t.id === 'bk-name' || t.id === 'bk-phone') {
    // Only the button and note depend on these; redraw without losing focus.
    drawPanel();
  }
}

async function onPanelClick(e: Event) {
  const t = e.target as HTMLElement;
  if (t.classList.contains('side-back') || t.closest('[data-close]')) { closePanel(); return; }
  const v = view as View;
  const el = (a: string) => t.closest(`[${a}]`) as HTMLElement | null;
  let x: HTMLElement | null;
  if ((x = el('data-wsvc'))) {
    form.walk.serviceId = x.dataset.wsvc as string;
    if (form.walk.pref && !offers(v.barbers.find((b) => b.id === form.walk.pref), form.walk.serviceId)) form.walk.pref = null;
    drawPanel(); return;
  }
  if ((x = el('data-wpref'))) { form.walk.pref = x.dataset.wpref || null; drawPanel(); return; }
  if ((x = el('data-bbarber'))) {
    form.book.barberId = x.dataset.bbarber as string;
    const b = v.barbers.find((y) => y.id === form.book.barberId);
    if (!offers(b, form.book.serviceId)) form.book.serviceId = v.services.find((s) => offers(b, s.id))?.id ?? '';
    if (b && !b.days[form.book.dayIdx]) form.book.dayIdx = Math.max(0, b.days.findIndex(Boolean));
    drawPanel(); await loadSlots(); return;
  }
  if ((x = el('data-bsvc'))) { form.book.serviceId = x.dataset.bsvc as string; drawPanel(); await loadSlots(); return; }
  if ((x = el('data-bday'))) { form.book.dayIdx = Number(x.dataset.bday); drawPanel(); await loadSlots(); return; }
  if ((x = el('data-btime'))) { form.book.time = Number(x.dataset.btime); drawPanel(); return; }
  if ((x = el('data-bmins'))) { form.breakMins = Number(x.dataset.bmins); drawPanel(); return; }
  if ((x = el('data-rmscreen'))) {
    const res = await send<{ toast?: string; screens?: Screen[]; message?: string }>('DELETE', `${API}/screens/${encodeURIComponent(x.dataset.rmscreen as string)}`);
    if (res.ok && res.data.screens) form.tv.screens = res.data.screens;
    else await loadScreens();
    toast(res.data.toast ?? res.data.message ?? 'Something went wrong. Try again.');
    drawPanel(); return;
  }
  if ((x = el('data-cancel'))) { const id = x.dataset.cancel as string; closePanel(); await act(`/tickets/${id}/cancel`); return; }
  if ((x = el('data-move'))) { const id = form.rowId; await act(`/tickets/${id}/move`, { dir: x.dataset.move }); drawPanel(); return; }
  if ((x = el('data-go'))) {
    const what = x.dataset.go;
    if (what === 'walk') {
      closePanel();
      await act('/walkins', { name: form.walk.name.trim(), serviceId: form.walk.serviceId, barberPref: form.walk.pref });
    } else if (what === 'book') {
      const f = form.book;
      if (f.time == null) return;
      if (!f.name.trim()) { f.err = 'Add their first name.'; drawPanel(); return; }
      if (f.phone.trim() && !validPhone(f.phone)) { f.err = "That mobile doesn't look right. Leave it empty for no reminder text."; drawPanel(); return; }
      const d = v.bookDays[f.dayIdx];
      const res = await api<Res & { slots?: number[] }>(API + '/bookings', { name: f.name.trim(), phone: f.phone.trim(), barberId: f.barberId, serviceId: f.serviceId, date: d.date, startAt: f.time });
      if (res.ok) {
        closePanel();
        if (res.data.view) setView(res.data.view);
        if (res.data.toast) toast(res.data.toast);
      } else {
        f.err = res.data.message ?? 'Something went wrong. Try again.';
        if (res.data.error === 'slot_gone') { await loadSlots(); }
        drawPanel();
      }
    } else if (what === 'tv') {
      const f = form.tv;
      const code = f.code.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (code.length !== 6) { f.err = 'Enter the 6-character code on the screen.'; drawPanel(); return; }
      if (f.busy) return;
      f.busy = true; drawPanel();
      const res = await api<{ toast?: string; screens?: Screen[]; message?: string }>(API + '/screens/claim', { code, name: f.name.trim() });
      f.busy = false;
      if (res.ok) {
        f.code = ''; f.name = ''; f.err = '';
        if (res.data.screens) f.screens = res.data.screens;
        toast(res.data.toast ?? 'Paired. Look at the screen.');
        setTimeout(() => { if (panel === 'tv') loadScreens(); }, 5000);
      } else {
        f.err = res.data.message ?? 'Something went wrong. Try again.';
      }
      drawPanel();
    } else if (what === 'break') {
      const id = form.breakFor;
      const mins = Math.round(form.breakMins);
      closePanel();
      await act(`/chairs/${id}/break`, { minutes: mins });
    }
  }
}

// ── Board clicks ──
app.addEventListener('click', async (e) => {
  const t = e.target as HTMLElement;
  const el = (a: string) => t.closest(`[${a}]`) as HTMLElement | null;
  let x: HTMLElement | null;
  if (!view) return;
  if ((x = el('data-open'))) {
    const what = x.dataset.open;
    if (what === 'pause' || what === 'resume') { await act('/' + what); return; }
    openPanel(what as Panel);
    return;
  }
  const busy = (b: HTMLElement) => { if (b instanceof HTMLButtonElement) b.disabled = true; };
  if ((x = el('data-call'))) { busy(x); await act(`/tickets/${x.dataset.call}/call`, { barberId: x.dataset.chair }); return; }
  if ((x = el('data-seat'))) { busy(x); await act(`/tickets/${x.dataset.seat}/seat`, x.dataset.chair ? { barberId: x.dataset.chair } : {}); return; }
  if ((x = el('data-noshow'))) {
    const id = x.dataset.noshow as string;
    // Optimistic: drop the row/card at once; the server's answer replaces the board.
    view = { ...view, line: view.line.filter((r) => r.id !== id), bookings: view.bookings.filter((b) => b.id !== id) };
    render();
    await act(`/tickets/${id}/no-show`);
    return;
  }
  if ((x = el('data-arrived'))) {
    const id = x.dataset.arrived as string;
    view = { ...view, bookings: view.bookings.map((b) => (b.id === id ? { ...b, arrived: true } : b)) };
    render();
    await act(`/tickets/${id}/arrived`);
    return;
  }
  if ((x = el('data-finish'))) { busy(x); await act(`/chairs/${x.dataset.finish}/finish`); return; }
  if ((x = el('data-back'))) { busy(x); await act(`/chairs/${x.dataset.back}/back`); return; }
  if ((x = el('data-break'))) { form.breakFor = x.dataset.break as string; form.breakMins = 15; openPanel('break'); return; }
  if ((x = el('data-row'))) { form.rowId = x.dataset.row as string; openPanel('row'); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panel) closePanel(); });

// ── PIN screen ──
function showPin(shop?: ShopHead) {
  view = null;
  lastJson = '';
  closePanel();
  if (shop) applyShop(shop, 'Board');
  app.innerHTML = `<form class="pin" id="pin-form" novalidate>
    ${shop ? `<div class="brand">${markHtml(shop)}<div class="brand-text"><div class="brand-name">${esc(shop.short)}</div>${shop.concept ? '<span class="concept">CONCEPT</span>' : ''}</div></div>` : ''}
    <h1>${shop && shop.staff !== 'barber' ? 'Staff' : 'Barber'} board</h1>
    <p class="sub" style="margin:0">Enter the shop's 6-digit PIN. This device stays signed in for 90 days.</p>
    <input id="pin" class="input" type="password" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" aria-label="PIN" placeholder="••••••">
    <p class="err hidden" id="pin-err" role="alert"></p>
    <button type="submit" class="btn">Open the board</button>
  </form>`;
  ($('#pin') as HTMLInputElement).focus();
}

app.addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#pin') as HTMLInputElement | null;
  if (!input) return;
  const res = await api<Res>(`/api/s/${encodeURIComponent(slug)}/board/login`, { pin: input.value });
  if (res.ok) { poller.now(); return; }
  const err = $('#pin-err') as HTMLElement;
  err.textContent = res.data.message ?? "That PIN isn't right.";
  err.classList.remove('hidden');
  input.value = '';
  input.focus();
});

const poller = poll(refresh, () => 5000, 30_000);
setInterval(tick, 1000);
