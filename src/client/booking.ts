// Booking page: /s/{shop}/b/{token} (BUILD_SPEC §3.4, design/Book "booked").
import { api, applyShop, brandHtml, esc, hm, pathParts, poll, serverNow, setBone, sheet, stateHtml, syncClock, toast } from './_common.ts';
import type { ShopHead } from './_common.ts';
import { endHtml, tickHold, turnHtml } from './_states.ts';

interface BookingView {
  shop: ShopHead; now: number;
  booking: {
    status: string; no: number; name: string; service: string; barber: string;
    at: number; date: string; today: boolean; dayLong: string; dayMid: string; time: string; ampm: string; windowFrom: number;
    reminder: { text: string; sentAt: number } | null; behind: number; late: boolean; arrived: boolean; onTheWay: boolean;
    called: { chair: number; barber: string; holdUntil: number } | null;
    seated: { chair: number; barber: string } | null; ics: string;
  };
}

const app = document.getElementById('app') as HTMLElement;
const parts = pathParts();
const slug = parts[1] ?? '';
const token = parts[3] ?? '';
let view: BookingView | null = null;
let busy = false;
let inWindow = false;

function bookedHtml(v: BookingView): string {
  const b = v.booking;
  const s = v.shop;
  const chip = b.arrived
    ? '<div class="chip-live"><span class="dot"></span>ARRIVED</div>'
    : b.late ? '<div class="chip-live warn"><span class="dot warn"></span>LATE +10</div>'
      : '<div class="chip-live"><span class="dot accent"></span>BOOKED</div>';
  const sms = b.reminder ? `<div class="sms" aria-label="The text we sent you">
      <div class="sms-head"><span>TEXT MESSAGE · ${esc(s.short.toUpperCase())}</span><span>${serverNow() - b.reminder.sentAt < 60_000 ? 'NOW' : hm(b.reminder.sentAt, s.tz)}</span></div>
      <div class="sms-body">${esc(b.reminder.text)}</div></div>` : '';
  const dayLine = b.today ? `Today, ${b.dayLong}` : b.dayLong;
  const open = serverNow() >= b.windowFrom;
  inWindow = open;
  const actions = open
    ? `<div class="row2">
        <button type="button" class="btn ghost h52${b.arrived ? ' dim' : ''}" data-act="here" ${b.arrived ? 'disabled' : ''}>${b.arrived ? 'Here ✓' : "I'm here"}</button>
        <button type="button" class="btn ghost h52${b.late ? ' dim' : ''}" data-act="late" ${b.late ? 'disabled' : ''}>${b.late ? 'Late noted' : 'Running late'}</button>
      </div>`
    : `<div class="not-yet"><span>From ${b.today ? '' : esc(b.dayMid) + ', '}${hm(b.windowFrom, s.tz)} you can tell us you're here, or running late.</span><span>I'M HERE · LATE</span></div>`;
  return `<div class="page pad">
    <header class="top">${brandHtml(s, true)}${chip}</header>
    ${sms}
    <section class="ticket" aria-label="Your booking">
      <div class="ticket-main tight">
        <div class="ticket-title"><span class="serif">${esc(s.name)}</span><span class="mono caps">BOOKED</span></div>
        <div class="booked-time"><span class="serif">${esc(b.time)}</span><span class="mono">${esc(b.ampm)}</span></div>
        <div class="booked-day">${esc(dayLine)}</div>
        ${b.behind ? `<div class="behind">${esc(b.barber.toUpperCase())} IS RUNNING ≈ ${b.behind} MIN BEHIND</div>` : ''}
      </div>
      <div class="perf"></div><div class="notch l"></div><div class="notch r"></div>
      <div class="stub">
        <div><span>${esc(s.staff.toUpperCase())}</span><span>${esc(b.barber)}</span></div>
        <div><span>SERVICE</span><span>${esc(b.service)}</span></div>
        <div><span>NAME</span><span>${esc(b.name)}</span></div>
      </div>
    </section>
    <p class="helper">We'll text you an hour before. Nothing else.</p>
    ${actions}
    <div class="bottom">
      <a class="btn ghost h56" href="${esc(b.ics)}" download="chairline-booking.ics">Add to calendar</a>
      <button type="button" class="textbtn danger" data-act="cancel">Cancel booking</button>
    </div>
  </div>`;
}

function render() {
  if (!view) return;
  const v = view;
  const b = v.booking;
  setBone(b.status === 'called');
  switch (b.status) {
    case 'booked':
      app.innerHTML = bookedHtml(v);
      break;
    case 'called':
      app.innerHTML = turnHtml(v.shop, `BOOKED ${b.time} · ${b.name.toUpperCase()}`, b.called, b.onTheWay, "I can't make it", 'cancel');
      tickHold();
      break;
    case 'cancelled':
      app.innerHTML = stateHtml('Booking cancelled.', 'Thanks for letting us know. Your time is free for someone else.', { label: 'Book another time', href: `/s/${slug}/book`, ghost: true });
      break;
    default:
      app.innerHTML = endHtml(v.shop, b.status, b.seated, { label: 'Book another time', href: `/s/${slug}/book` });
  }
}

/** Every 30 s until an hour before the booking, then every 10 s (§3.4). */
function every(): number {
  const b = view?.booking;
  if (!b) return 30_000;
  if (b.status === 'called' || b.status === 'seated') return 10_000;
  return b.at - serverNow() <= 60 * 60_000 ? 10_000 : 30_000;
}

async function load(): Promise<number | void> {
  const res = await api<BookingView>(`/api/b/${encodeURIComponent(token)}`);
  if (res.status === 429) return 5000;
  if (!res.ok) {
    if (!view && res.status === 404) app.innerHTML = stateHtml("We can't find that booking.", 'It may have been cancelled. You can book another time.', { label: 'Book a time', href: `/s/${slug}/book` });
    return;
  }
  if (!view) applyShop(res.data.shop, 'Your booking');
  if (busy) return;
  syncClock(res.data.now);
  view = res.data;
  render();
}

async function act(path: string): Promise<boolean> {
  busy = true;
  const res = await api<BookingView>(path, {});
  busy = false;
  if (res.ok) { syncClock(res.data.now); view = res.data; render(); }
  else toast(res.data.message ?? 'Something went wrong. Please try again.');
  return res.ok;
}

app.addEventListener('click', async (e) => {
  const btn = (e.target as HTMLElement).closest('[data-act]') as HTMLButtonElement | null;
  if (!btn || !view || btn.disabled) return;
  const a = btn.dataset.act;
  const barber = view.booking.called?.barber ?? view.booking.barber;
  const base = `/api/b/${encodeURIComponent(token)}`;
  if (a === 'here') {
    btn.disabled = true;
    if (await act(`${base}/here`)) toast(`${barber} knows you're here.`);
  } else if (a === 'late') {
    btn.disabled = true;
    if (await act(`${base}/late`)) toast(`${barber} knows you're running late.`);
  } else if (a === 'coming') {
    btn.disabled = true;
    if (await act(`/api/t/${encodeURIComponent(token)}/on-the-way`)) toast(`${barber} knows you're on your way.`);
  } else if (a === 'cancel') {
    const yes = await sheet({
      title: 'Cancel your booking?', body: 'Your time goes back on the list for someone else.',
      keep: 'Keep it', act: 'Cancel booking', actDanger: true
    });
    if (yes) await act(`${base}/cancel`);
  }
});

if (!token) app.innerHTML = stateHtml("We can't find that booking.", 'Check the link in your text.');
else poll(load, every, 30_000);
setInterval(() => {
  if (!view) return;
  if (view.booking.status === 'called') tickHold();
  // Show "I'm here / Running late" the moment the 15-minute window opens, without waiting for a poll.
  else if (view.booking.status === 'booked' && !inWindow && serverNow() >= view.booking.windowFrom) render();
}, 1000);
