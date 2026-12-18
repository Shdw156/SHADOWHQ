// Join the line: /s/{shop} (BUILD_SPEC §3.1, design/Main "join").
import { $, api, applyShop, brandHtml, esc, hm, pathParts, poll, stateHtml, validName, validPhone } from './_common.ts';
import type { ShopHead } from './_common.ts';
import { cap } from '../lib/words.ts';

interface Choice { pref: string | null; wait: number; startAt: number }
interface PublicData {
  shop: ShopHead; now: number;
  live: { waiting: number; paused: boolean; open: boolean; reason: string | null; message: string | null };
  services: { id: string; name: string; minutes: number }[];
  barbers: { id: string; name: string; initial: string; services: string[] | null; onBreak: boolean }[];
  estimates: Record<string, Choice[]>;
  lineWait: number;
  mine: { url: string } | null;
}

const app = document.getElementById('app') as HTMLElement;
const slug = pathParts()[1] ?? '';
let data: PublicData | null = null;
const st = { serviceId: '', pref: null as string | null, prefChosen: false, name: '', phone: '', sending: false };
let shownOpen: boolean | null = null;

function choices(): Choice[] {
  return data?.estimates[st.serviceId] ?? [];
}
function choiceLabel(c: Choice) {
  if (c.pref == null) return { name: 'First free', initial: '1st' };
  const b = data?.barbers.find((x) => x.id === c.pref);
  return { name: b?.name ?? '', initial: b?.initial ?? '' };
}
function current(): Choice | undefined {
  const list = choices();
  let c = list.find((x) => x.pref === st.pref);
  if (!c) { c = list[0]; st.pref = c ? c.pref : null; }
  return c;
}

function chipHtml(d: PublicData) {
  if (d.live.paused) return '<div class="chip-live warn" id="chip"><span class="dot warn"></span>PAUSED</div>';
  if (!d.live.open && d.live.reason === 'closed') return '<div class="chip-live" id="chip"><span class="dot off"></span>CLOSED</div>';
  return `<div class="chip-live" id="chip"><span class="dot"></span>LIVE · ${d.live.waiting} WAITING</div>`;
}

function switchHtml(d: PublicData) {
  if (!d.shop.bookingsOn) return '';
  const sub = d.live.open ? `NOW · ≈ ${d.lineWait} MIN` : d.live.paused ? 'PAUSED' : d.live.reason === 'full' ? 'FULL TODAY' : 'CLOSED';
  return `<nav class="switch" aria-label="Join or book">
    <button type="button" class="on" aria-current="page"><b>Join the line</b><small id="line-wait">${esc(sub)}</small></button>
    <a href="/s/${esc(slug)}/book"><b>Book a time</b><small>PICK YOUR TIME</small></a>
  </nav>`;
}

function barbersHtml() {
  const list = choices();
  const cur = current();
  const cols = Math.min(Math.max(list.length, 1), 4);
  return `<div class="barbers" id="barbers" role="radiogroup" aria-label="${esc(cap(data?.shop.staff ?? 'barber'))}" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${list.map((c) => {
    const l = choiceLabel(c);
    const on = cur && c.pref === cur.pref;
    return `<button type="button" class="barber${on ? ' on' : ''}" role="radio" aria-checked="${on ? 'true' : 'false'}" data-pref="${esc(c.pref ?? '')}">
      <span class="avatar${l.initial.length > 1 ? ' small-text' : ''}">${esc(l.initial)}</span>
      <span class="nm">${esc(l.name)}</span>
      <span class="wait${c.pref == null ? ' accent' : ''}">${c.wait <= 0 ? 'NOW' : `${c.wait} MIN`}</span>
    </button>`;
  }).join('')}</div>`;
}

function servicesHtml(d: PublicData) {
  return `<div class="services" id="services" role="radiogroup" aria-label="Service">${d.services.map((s) => {
    const on = s.id === st.serviceId;
    return `<button type="button" class="svc${on ? ' on' : ''}" role="radio" aria-checked="${on ? 'true' : 'false'}" data-svc="${esc(s.id)}">
      <span class="radio"></span><span class="nm">${esc(s.name)}</span><span class="mins">${s.minutes} MIN</span></button>`;
  }).join('')}</div>`;
}

function footSummary(d: PublicData) {
  const c = current();
  const svc = d.services.find((s) => s.id === st.serviceId);
  const sum = $('#sum');
  const eta = $('#eta');
  if (sum) sum.textContent = `${c ? choiceLabel(c).name : ''} · ${svc?.name ?? ''}`;
  if (eta) eta.textContent = c ? `≈ ${hm(c.startAt, d.shop.tz)}` : '';
}

function renderLive() {
  if (!data) return;
  $('#chip')?.replaceWith(htmlEl(chipHtml(data)));
  const lw = $('#line-wait');
  if (lw && data.live.open) lw.textContent = `NOW · ≈ ${data.lineWait} MIN`;
  const b = $('#barbers');
  if (b) b.replaceWith(htmlEl(barbersHtml()));
  footSummary(data);
}

function htmlEl(html: string): Element {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as Element;
}

function render() {
  const d = data as PublicData;
  shownOpen = d.live.open;
  const mine = d.mine ? `<a class="btn ghost h52 mine-link" href="${esc(d.mine.url)}">You're already in — view your ticket</a>` : '';
  const head = `<header class="top">${brandHtml(d.shop)}${chipHtml(d)}</header>${mine}${switchHtml(d)}`;
  if (!d.live.open) {
    app.innerHTML = `<div class="page">${head}
      <div class="closed"><p class="closed-msg">${esc(d.live.message ?? "We're closed.")}</p>
      ${d.shop.bookingsOn ? `<a class="btn h52" href="/s/${esc(slug)}/book">Book a time instead</a>` : ''}</div>
      <div class="spacer"></div></div>`;
    return;
  }
  app.innerHTML = `<form class="page" id="form" novalidate>${head}
    <h1 class="headline">Take your place.</h1>
    <p class="sub">No app, no account. One text when you're nearly up.</p>
    <div class="section-label">CHOOSE YOUR ${esc(d.shop.staff.toUpperCase())}</div>
    ${barbersHtml()}
    <div class="section-label">SERVICE</div>
    ${servicesHtml(d)}
    <div class="fields">
      <div class="field"><label for="cl-name">NAME</label><input id="cl-name" class="input" type="text" name="given-name" autocomplete="given-name" autocapitalize="words" maxlength="30" placeholder="First name" enterkeyhint="next"></div>
      <div class="field"><label for="cl-phone">MOBILE</label><input id="cl-phone" class="input" type="tel" name="tel" autocomplete="tel" inputmode="tel" maxlength="20" placeholder="07…" enterkeyhint="go"></div>
    </div>
    <div class="err hidden" id="err" role="alert"></div>
    <div class="spacer"></div>
    <div class="foot">
      <div class="foot-sum"><span id="sum"></span><span class="mono" id="eta"></span></div>
      <button type="submit" class="btn" id="go">Take my place</button>
      <div class="fine">One text only, never marketing. Number deleted after 30 days. <a href="/s/${esc(slug)}/privacy">Privacy</a></div>
    </div>
  </form>`;
  ($('#cl-name') as HTMLInputElement).value = st.name;
  ($('#cl-phone') as HTMLInputElement).value = st.phone;
  footSummary(d);
}

function showErr(msg: string | null) {
  const e = $('#err');
  if (!e) return;
  e.textContent = msg ?? '';
  e.classList.toggle('hidden', !msg);
}

async function submit() {
  if (!data || st.sending) return;
  if (!validName(st.name) || !validPhone(st.phone)) { showErr('Add your first name and a UK mobile to hold your place.'); return; }
  showErr(null);
  const c = current();
  if (!c) return;
  st.sending = true;
  const btn = $('#go') as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = 'Holding your place…';
  const res = await api<{ url: string }>(`/api/s/${encodeURIComponent(slug)}/tickets`, {
    name: st.name.trim(), phone: st.phone, serviceId: st.serviceId, barberPref: c.pref
  });
  st.sending = false;
  if (res.ok && res.data.url) { location.assign(res.data.url); return; }
  if (res.status === 409) { await load(); if (data && !data.live.open) return; }
  btn.disabled = false;
  btn.textContent = 'Take my place';
  showErr(res.data.message ?? 'Something went wrong. Please try again.');
}

app.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const b = t.closest('[data-pref]') as HTMLElement | null;
  if (b) {
    st.pref = b.dataset.pref || null;
    st.prefChosen = true;
    renderLive();
    return;
  }
  const s = t.closest('[data-svc]') as HTMLElement | null;
  if (s && data) {
    st.serviceId = s.dataset.svc as string;
    $('#services')?.replaceWith(htmlEl(servicesHtml(data)));
    renderLive();
  }
});
app.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === 'cl-name') st.name = t.value;
  if (t.id === 'cl-phone') st.phone = t.value;
  showErr(null);
});
app.addEventListener('submit', (e) => { e.preventDefault(); submit(); });

async function load(): Promise<number | void> {
  const res = await api<PublicData>(`/api/s/${encodeURIComponent(slug)}/public`);
  if (!res.ok) {
    if (!data) app.innerHTML = stateHtml("This shop link isn't right.", 'Check the link or scan the code in the shop again.');
    return;
  }
  const first = !data;
  data = res.data;
  if (first) {
    applyShop(data.shop, 'Take your place');
    st.serviceId = data.services[0]?.id ?? '';
    const list = choices();
    st.pref = list[0]?.pref ?? null;
  }
  if (!data.services.some((s) => s.id === st.serviceId)) st.serviceId = data.services[0]?.id ?? '';
  if (first || shownOpen !== data.live.open) render();
  else renderLive();
}

if (!slug) app.innerHTML = stateHtml("This shop link isn't right.", 'Check the link or scan the code in the shop again.');
else poll(load, () => 30_000, 60_000);
