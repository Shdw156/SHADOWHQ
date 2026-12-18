// Walk-in ticket: /s/{shop}/t/{token} (BUILD_SPEC §3.2, design/Main "ticket", "near", "called").
import {
  api, applyShop, brandHtml, esc, hm, ampm, ordinal, pathParts, poll, serverNow, setBone, sheet, stateHtml,
  syncClock, ticketNo, toast
} from './_common.ts';
import type { ShopHead } from './_common.ts';
import { turnHtml, endHtml, tickHold } from './_states.ts';
import { inSeat } from '../lib/words.ts';

interface TicketView {
  shop: ShopHead; now: number;
  ticket: {
    status: string; no: number; name: string; service: string; barber: string; position: number; startPos: number;
    eta: number | null; late: boolean; onTheWay: boolean;
    near: { text: string; sentAt: number } | null;
    called: { chair: number; barber: string; holdUntil: number } | null;
    seated: { chair: number; barber: string } | null;
  };
}

const app = document.getElementById('app') as HTMLElement;
const parts = pathParts();
const slug = parts[1] ?? '';
const token = parts[3] ?? '';
let view: TicketView | null = null;
let busy = false;

function sentLabel(at: number, tz: string) {
  return serverNow() - at < 60_000 ? 'NOW' : hm(at, tz);
}

function ticketHtml(v: TicketView) {
  const t = v.ticket;
  const s = v.shop;
  const near = t.status === 'near';
  const pos = Math.max(t.position, 1);
  const total = Math.max(t.startPos, pos, 1);
  const moved = total - pos;
  const segs = Array.from({ length: total }, (_, i) => `<span class="seg${i < moved ? ' on' : ''}"></span>`).join('');
  const ahead = pos - 1;
  const aheadText = ahead <= 0 ? "YOU'RE NEXT" : `${ahead} ${ahead === 1 ? 'PERSON' : 'PEOPLE'} AHEAD`;
  const eta = t.eta != null ? `≈ ${hm(t.eta, s.tz)} ${ampm(t.eta, s.tz)}` : '≈ SOON';
  const sms = near && t.near ? `<div class="sms" aria-label="The text we sent you">
      <div class="sms-head"><span>TEXT MESSAGE · ${esc(s.short.toUpperCase())}</span><span>${sentLabel(t.near.sentAt, s.tz)}</span></div>
      <div class="sms-body">${esc(t.near.text)}</div></div>` : '';
  const head = near
    ? `<div class="near-head"><span class="serif">Head back now.</span><span class="near-sub">You're ${ordinal(pos)} in line.</span></div>`
    : `<div class="big-pos"><span class="serif">${ordinal(pos)}</span><em>in line</em></div>`;
  return `<div class="page pad">
    <header class="top">${brandHtml(s, true)}<div class="chip-live bare"><span class="dot"></span>LIVE</div></header>
    ${sms}
    <section class="ticket" aria-label="Your ticket">
      <div class="ticket-main">
        <div class="ticket-title"><span class="serif">${esc(s.name)}</span><span class="mono">${ticketNo(t.no)}</span></div>
        ${head}
        <div class="chair-row"><span class="lbl">${esc(inSeat(s.seat).toUpperCase())}</span><span class="val">${eta}</span></div>
      </div>
      <div class="perf"></div><div class="notch l"></div><div class="notch r"></div>
      <div class="stub">
        <div><span>${esc(s.staff.toUpperCase())}</span><span>${esc(t.barber)}</span></div>
        <div><span>SERVICE</span><span>${esc(t.service)}</span></div>
        <div><span>NAME</span><span>${esc(t.name)}</span></div>
      </div>
    </section>
    <div class="progress" aria-label="${esc(aheadText.toLowerCase())}">
      <div class="segs">${segs}</div>
      <div class="progress-row"><span>${aheadText}</span><span>UPDATES BY ITSELF</span></div>
    </div>
    <p class="helper">Lock your phone and go about your day. We'll text you when you're nearly up.</p>
    <div class="bottom row2">
      <button type="button" class="btn ghost h52${t.late ? ' dim' : ''}" data-act="late" ${t.late ? 'disabled' : ''}>${t.late ? 'Late noted' : 'Running late'}</button>
      <button type="button" class="btn quiet h52" data-act="leave">Leave queue</button>
    </div>
  </div>`;
}

function render() {
  if (!view) return;
  const v = view;
  const t = v.ticket;
  const s = v.shop;
  setBone(t.status === 'called');
  switch (t.status) {
    case 'waiting':
    case 'near':
      app.innerHTML = ticketHtml(v);
      break;
    case 'called':
      app.innerHTML = turnHtml(s, `${ticketNo(t.no)} · ${t.name.toUpperCase()}`, t.called, t.onTheWay, "I can't make it");
      tickHold();
      break;
    case 'left':
      app.innerHTML = stateHtml('Place released.', 'Thanks for letting us know. The next person has moved up.', { label: 'Rejoin the queue', href: `/s/${slug}`, ghost: true });
      break;
    default:
      app.innerHTML = endHtml(s, t.status, t.seated, { label: 'Join the line', href: `/s/${slug}` });
  }
}

async function load(): Promise<number | void> {
  const res = await api<TicketView>(`/api/t/${encodeURIComponent(token)}`);
  if (res.status === 429) return 5000;
  if (!res.ok) {
    if (!view && res.status === 404) app.innerHTML = stateHtml("We can't find that ticket.", 'It may have ended. You can join the line again.', { label: 'Join the line', href: `/s/${slug}` });
    return;
  }
  if (!view) applyShop(res.data.shop, 'Your ticket');
  if (busy) return;
  syncClock(res.data.now);
  view = res.data;
  render();
}

async function act(path: string) {
  busy = true;
  const res = await api<TicketView>(`/api/t/${encodeURIComponent(token)}/${path}`, {});
  busy = false;
  if (res.ok) { syncClock(res.data.now); view = res.data; render(); }
  else toast(res.data.message ?? 'Something went wrong. Please try again.');
  return res.ok;
}

app.addEventListener('click', async (e) => {
  const b = (e.target as HTMLElement).closest('[data-act]') as HTMLButtonElement | null;
  if (!b || !view || b.disabled) return;
  const a = b.dataset.act;
  if (a === 'late') {
    b.disabled = true;
    if (await act('late')) toast('Pushed back 10 minutes. Your place is safe.');
  } else if (a === 'leave') {
    const yes = await sheet({
      title: 'Give up your place?', body: "Everyone behind you moves up. If you rejoin, you'll go to the back.",
      keep: 'Keep my place', act: 'Give it up', actDanger: true
    });
    if (yes) await act('leave');
  } else if (a === 'coming') {
    b.disabled = true;
    const barber = view.ticket.called?.barber ?? `Your ${view.shop.staff}`;
    if (await act('on-the-way')) toast(`${barber} knows you're on your way.`);
  }
});

if (!token) app.innerHTML = stateHtml("We can't find that ticket.", 'Check the link in your text.');
else poll(load, () => 10_000, 30_000);
setInterval(() => { if (view?.ticket.status === 'called') tickHold(); }, 1000);
