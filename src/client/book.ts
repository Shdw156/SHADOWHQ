// Book a time: /s/{shop}/book (BUILD_SPEC §3.3, design/Book "book").
import { $, api, applyShop, brandHtml, esc, hm, ampm, localDate, localHour, pathParts, sheet, stateHtml, validName, validPhone } from './_common.ts';
import type { ShopHead } from './_common.ts';
import { aWord, cap } from '../lib/words.ts';

interface BookData {
  shop: ShopHead; now: number; today: string;
  services: { id: string; name: string; minutes: number }[];
  barbers: { id: string; name: string; initial: string; services: string[]; minutes: Record<string, number>; nextFree: number | null; days: boolean[] }[];
  days: { date: string; label: string; num: number; mid: string; long: string; open: boolean }[];
}
interface SlotData { date: string; slots: number[]; nextWithSpace: { date: string; mid: string } | null }

const app = document.getElementById('app') as HTMLElement;
const slug = pathParts()[1] ?? '';
let data: BookData | null = null;
const cache = new Map<string, SlotData>();
const st = {
  step: 1, barberId: '', serviceId: '', dayIdx: 0, time: null as number | null, name: '', phone: '',
  err: false, loading: false, sending: false, gone: null as { message: string; slots: number[] } | null
};

const barber = () => data?.barbers.find((b) => b.id === st.barberId);
const service = () => data?.services.find((s) => s.id === st.serviceId);
const day = () => data?.days[st.dayIdx];
const key = () => `${st.barberId}|${st.serviceId}|${day()?.date}`;
const dayOff = (i: number) => { const d = data?.days[i]; const b = barber(); return !d || !d.open || (!!b && !b.days[i]); };

function nextFreeLabel(epoch: number | null): string {
  if (epoch == null || !data) return 'FULLY BOOKED';
  const date = localDate(epoch, data.shop.tz);
  const d = data.days.find((x) => x.date === date);
  return `${date === data.today ? 'TODAY' : (d?.label ?? '')} ${hm(epoch, data.shop.tz)}`;
}

function listNames(names: string[]): string {
  return names.length <= 1 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}

function stepRow(n: number, label: string, value: string, mono = false): string {
  if (!(st.step > n && value)) return '';
  return `<button type="button" class="step-row" data-step="${n}"><span class="lbl">${esc(label)}</span><span class="val${mono ? ' mono' : ''}">${esc(value)}</span><span class="chg">Change</span></button>`;
}

function timeValue(): string {
  if (st.time == null || !data) return '';
  return `${day()?.mid ?? ''} · ${hm(st.time, data.shop.tz)} ${ampm(st.time, data.shop.tz)}`;
}

function barbersStep(d: BookData): string {
  const cols = Math.min(Math.max(d.barbers.length, 1), 3);
  const w = d.shop.staff;
  return `<div class="section-label">CHOOSE YOUR ${esc(w.toUpperCase())}</div>
    <div class="barbers" role="radiogroup" aria-label="${esc(cap(w))}" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${d.barbers.map((b) => {
      const on = b.id === st.barberId;
      return `<button type="button" class="barber tall${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-barber="${esc(b.id)}">
        <span class="avatar">${esc(b.initial)}</span><span class="nm">${esc(b.name)}</span>
        <span class="next">NEXT FREE<br><span>${esc(nextFreeLabel(b.nextFree))}</span></span></button>`;
    }).join('')}</div>
    <p class="note">Bookings are with a named ${esc(w)}. For whoever's free first, join the line.</p>`;
}

function servicesStep(d: BookData): string {
  const b = barber();
  if (!b) return '';
  const offered = d.services.filter((s) => b.services.includes(s.id));
  const missing = d.services.filter((s) => !b.services.includes(s.id));
  const notes = missing.map((s) => {
    const others = d.barbers.filter((x) => x.id !== b.id && x.services.includes(s.id)).map((x) => x.name);
    return others.length ? `${b.name} doesn't do ${s.name.toLowerCase()}. ${listNames(others)} do${others.length === 1 ? 'es' : ''}.` : '';
  }).filter(Boolean);
  return `<div class="section-label">SERVICE WITH ${esc(b.name.toUpperCase())}</div>
    <div class="services" role="radiogroup" aria-label="Service">${offered.map((s) => {
      const on = s.id === st.serviceId;
      return `<button type="button" class="svc tall${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-svc="${esc(s.id)}">
        <span class="radio"></span><span class="nm">${esc(s.name)}</span><span class="mins">${b.minutes[s.id] ?? s.minutes} MIN</span></button>`;
    }).join('')}</div>
    ${notes.length ? `<p class="note">${esc(notes.join(' '))}</p>` : ''}`;
}

function groupsHtml(slots: number[], tz: string): string {
  const groups: [string, number, number][] = [['MORNING', 0, 12], ['AFTERNOON', 12, 17], ['EVENING', 17, 24]];
  return groups.map(([label, a, z]) => {
    const list = slots.filter((t) => { const h = localHour(t, tz); return h >= a && h < z; });
    if (!list.length) return '';
    return `<div class="time-group"><span class="mono-label">${label}</span><div class="time-grid">${list.map((t) =>
      `<button type="button" class="slot${t === st.time ? ' on' : ''}" data-time="${t}" aria-label="${hm(t, tz)} ${ampm(t, tz)}">${hm(t, tz)}</button>`).join('')}</div></div>`;
  }).join('');
}

function timesStep(d: BookData): string {
  const b = barber();
  const days = `<div class="days" role="radiogroup" aria-label="Day">${d.days.map((x, i) => {
    const off = dayOff(i);
    const on = i === st.dayIdx;
    return `<button type="button" class="day${on ? ' on' : ''}${off ? ' off' : ''}" ${off ? 'disabled' : ''} role="radio" aria-checked="${on}" aria-label="${esc(x.long)}" data-day="${i}">
      <span class="wd">${esc(x.label)}</span><span class="num">${x.num}</span></button>`;
  }).join('')}</div>`;
  let body = '';
  if (st.gone) {
    body = `<p class="err">${esc(st.gone.message)}</p>${groupsHtml(st.gone.slots, d.shop.tz)}`;
  } else {
    const s = cache.get(key());
    if (!s) body = '<p class="mono-label" style="padding:18px 0">LOADING TIMES…</p>';
    else if (!s.slots.length) {
      const dd = day();
      const on = dd && dd.date === d.today ? 'today' : dd?.mid ?? '';
      body = `<div class="full">${esc(`${b?.name ?? ''} is fully booked on ${on}.`)}${s.nextWithSpace
        ? `<button type="button" data-goto="${esc(s.nextWithSpace.date)}">Next with space: ${esc(s.nextWithSpace.mid)}</button>` : ''}</div>`;
    } else body = groupsHtml(s.slots, d.shop.tz);
  }
  return `${days}<div class="times" id="times">${body}</div>`;
}

function detailsStep(): string {
  return `<div class="fields">
      <div class="field"><label for="bk-name">NAME</label><input id="bk-name" class="input" type="text" name="given-name" autocomplete="given-name" autocapitalize="words" maxlength="30" placeholder="First name" enterkeyhint="next"></div>
      <div class="field"><label for="bk-phone">MOBILE</label><input id="bk-phone" class="input" type="tel" name="tel" autocomplete="tel" inputmode="tel" maxlength="20" placeholder="07…" enterkeyhint="go"></div>
    </div>
    <div class="err${st.err ? '' : ' hidden'}" id="err" role="alert">Add your first name and a UK mobile to hold your booking.</div>`;
}

function renderSteps() {
  const d = data as BookData;
  const b = barber();
  const s = service();
  const mins = b && s ? (b.minutes[s.id] ?? s.minutes) : 0;
  let current = '';
  if (st.step === 1) current = barbersStep(d);
  else if (st.step === 2) current = servicesStep(d);
  else if (st.step === 3) current = timesStep(d);
  else current = detailsStep();
  ($('#steps') as HTMLElement).innerHTML = stepRow(1, d.shop.staff.toUpperCase(), b?.name ?? '') + stepRow(2, 'SERVICE', s ? `${s.name} · ${mins} min` : '')
    + stepRow(3, 'TIME', timeValue(), true) + `<div class="step-body">${current}</div>`;
  if (st.step === 4) {
    ($('#bk-name') as HTMLInputElement).value = st.name;
    ($('#bk-phone') as HTMLInputElement).value = st.phone;
  }
  if (st.step === 3) ($('.day.on') as HTMLElement | null)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  renderFoot();
}

function renderFoot() {
  const d = data as BookData;
  const b = barber();
  const s = service();
  ($('#sum') as HTMLElement).textContent = b ? b.name + (s ? ` · ${s.name}` : '') : `Choose ${aWord(d.shop.staff)}`;
  ($('#sumtime') as HTMLElement).textContent = st.time != null ? `${(day()?.mid ?? '').toUpperCase()} · ${hm(st.time, d.shop.tz)} ${ampm(st.time, d.shop.tz)}` : '';
  const go = $('#go') as HTMLButtonElement;
  const ready = st.time != null;
  go.textContent = st.sending ? 'Booking…' : ready ? `Book ${hm(st.time as number, d.shop.tz)}` : 'Pick a time';
  go.classList.toggle('off', !ready);
  go.setAttribute('aria-disabled', ready ? 'false' : 'true');
}

async function loadSlots() {
  const k = key();
  if (cache.has(k) || !st.barberId || !st.serviceId || !day()) return;
  const d = day() as BookData['days'][number];
  const res = await api<SlotData>(`/api/s/${encodeURIComponent(slug)}/slots?barber=${encodeURIComponent(st.barberId)}&service=${encodeURIComponent(st.serviceId)}&date=${d.date}`);
  if (res.ok) cache.set(k, res.data);
  else cache.set(k, { date: d.date, slots: [], nextWithSpace: null });
  if (key() === k && st.step === 3) renderSteps();
}

function goStep(n: number) {
  st.step = n;
  st.err = false;
  renderSteps();
  if (n === 3) loadSlots();
}

function firstOpenDay(from = 0): number {
  if (!data) return 0;
  for (let i = from; i < data.days.length; i++) if (!dayOff(i)) return i;
  return from;
}

async function submit() {
  if (!data || st.sending) return;
  if (st.time == null) { if (st.step < 3) return; goStep(3); return; }
  if (!validName(st.name) || !validPhone(st.phone)) { st.err = true; if (st.step !== 4) st.step = 4; renderSteps(); return; }
  st.sending = true;
  renderFoot();
  ($('#go') as HTMLButtonElement).disabled = true;
  const d = day() as BookData['days'][number];
  const res = await api<{ url: string; slots?: number[] }>(`/api/s/${encodeURIComponent(slug)}/bookings`, {
    barberId: st.barberId, serviceId: st.serviceId, date: d.date, startAt: st.time, name: st.name.trim(), phone: st.phone
  });
  st.sending = false;
  ($('#go') as HTMLButtonElement).disabled = false;
  if (res.ok && res.data.url) { location.assign(res.data.url); return; }
  if (res.data.error === 'slot_gone') {
    cache.delete(key());
    st.time = null;
    st.gone = { message: res.data.message ?? "That time's just gone. Here are the nearest free times.", slots: res.data.slots ?? [] };
    goStep(3);
    return;
  }
  if (res.data.error === 'has_booking') {
    renderFoot();
    await sheet({ title: res.data.message ?? "You've already got a booking.", body: '', keep: 'Close', act: 'View booking', actHref: (res.data as { url?: string }).url ?? `/s/${slug}` });
    return;
  }
  renderFoot();
  const err = $('#err');
  if (err) { err.textContent = res.data.message ?? 'Something went wrong. Please try again.'; err.classList.remove('hidden'); }
  else sheet({ title: res.data.message ?? 'Something went wrong. Please try again.', body: '', keep: 'OK', act: 'OK', actHref: location.pathname });
}

function render() {
  const d = data as BookData;
  app.innerHTML = `<form class="page" id="form" novalidate>
    <header class="top">${brandHtml(d.shop)}<a class="pill-link" href="/s/${esc(slug)}">JOIN THE LINE INSTEAD</a></header>
    <h1 class="headline book">Book a time.</h1>
    <p class="sub tight">Pick your ${esc(d.shop.staff)}, then a time that suits you.</p>
    <div class="steps" id="steps"></div>
    <div class="spacer"></div>
    <div class="foot">
      <div class="foot-sum"><span id="sum"></span><span class="mono" id="sumtime"></span></div>
      <button type="submit" class="btn off" id="go">Pick a time</button>
      <div class="fine">One reminder text an hour before. Never marketing. Number deleted 30 days after your visit. <a href="/s/${esc(slug)}/privacy">Privacy</a></div>
    </div>
  </form>`;
  renderSteps();
}

app.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const el = (sel: string) => t.closest(sel) as HTMLElement | null;
  let x: HTMLElement | null;
  if ((x = el('[data-step]'))) { goStep(Number(x.dataset.step)); return; }
  if ((x = el('[data-barber]'))) {
    st.barberId = x.dataset.barber as string;
    const b = barber();
    st.time = null; st.gone = null;
    if (dayOff(st.dayIdx)) st.dayIdx = firstOpenDay();
    if (st.serviceId && b?.services.includes(st.serviceId)) goStep(3);
    else { st.serviceId = ''; goStep(2); }
    return;
  }
  if ((x = el('[data-svc]'))) { st.serviceId = x.dataset.svc as string; st.time = null; st.gone = null; goStep(3); return; }
  if ((x = el('[data-day]'))) {
    const i = Number(x.dataset.day);
    if (dayOff(i)) return;
    st.dayIdx = i; st.time = null; st.gone = null;
    goStep(3);
    return;
  }
  if ((x = el('[data-goto]'))) {
    const i = data?.days.findIndex((d) => d.date === x?.dataset.goto) ?? -1;
    if (i >= 0) { st.dayIdx = i; st.time = null; goStep(3); }
    return;
  }
  if ((x = el('[data-time]'))) {
    st.time = Number(x.dataset.time);
    if (st.gone && data) {
      // A "nearest free" time may be on the same day only; keep the chosen day.
      st.gone = null;
    }
    goStep(4);
    const n = $('#bk-name') as HTMLInputElement | null;
    if (n && !st.name) n.focus();
  }
});
app.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === 'bk-name') st.name = t.value;
  if (t.id === 'bk-phone') st.phone = t.value;
  if (st.err) { st.err = false; $('#err')?.classList.add('hidden'); }
});
app.addEventListener('submit', (e) => { e.preventDefault(); submit(); });

async function load() {
  const res = await api<BookData>(`/api/s/${encodeURIComponent(slug)}/book`);
  if (!res.ok) {
    app.innerHTML = res.data.error === 'bookings_off'
      ? stateHtml(res.data.message ?? "This shop isn't taking bookings online.", 'You can still join the line from your phone.', { label: 'Join the line', href: `/s/${slug}` })
      : stateHtml("This shop link isn't right.", 'Check the link or scan the code in the shop again.');
    return;
  }
  data = res.data;
  applyShop(data.shop, 'Book a time');
  st.dayIdx = firstOpenDay();
  render();
}

if (!slug) app.innerHTML = stateHtml("This shop link isn't right.", 'Check the link or scan the code in the shop again.');
else load();
