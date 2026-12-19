// Shop TV (BUILD_SPEC §5, §5.1). Two modes on one page:
//  • /tv — paired by code: shows the pairing screen until staff claim the code, then the shop display.
//    The screen token is kept in an HttpOnly cookie (set by the server) and in localStorage as a backup.
//  • /s/{shop}/tv/{displayKey} — the owner's backup link; no pairing.
// Any screen works: a TV (laid out 1600×900, landscape), or a tablet or old phone stood upright (900 wide,
// as tall as the screen allows). Phones and tablets are asked to keep the screen awake.
// Built to run unattended for days: one timer chain, the DOM is only touched when something changed,
// and the page reloads itself once a night (around 4am, shop time).
import { esc, localHour, mmss, pathParts, serverNow, syncClock } from './_common.ts';
import { cap, inSeat } from '../lib/words.ts';

interface Chair { barber: string; state: 'busy' | 'called' | 'break' | 'free'; guest?: string; back?: string }
interface Next { name: string; booked: boolean; time?: string; wait?: number; who: string }
interface View {
  shop: { slug: string; name: string; initial: string; mark: string | null; accent: string; concept: boolean; bookingsOn: boolean; tz: string; staff: string; seat: string };
  now: number; open: boolean; message: string | null; lineWait: number; chairs: Chair[]; upNext: Next[]; qr: string;
}
interface Pairing { code: string; nonce: string; expiresAt: number }

const STORE = 'chairline.tv';
const SHOW_MS = 10_000;
const PAIR_MS = 3_000;
const PAIR_SLOW_MS = 10_000; // after an hour on the pairing screen, poll less (request budget)
const loadedAt = Date.now();
const stage = document.getElementById('stage') as HTMLElement;
const parts = pathParts();
const backup = parts[0] === 's' && parts[2] === 'tv' && parts[3] ? `/api/s/${encodeURIComponent(parts[1])}/tv/${encodeURIComponent(parts[3])}` : null;

let timer: ReturnType<typeof setTimeout> | undefined;
let pairing: Pairing | null = null;
let pairingSince = Date.now();
let tz: string | null = null;
let offlineSince = 0;
let drawn = { mode: '', left: '', panel: '', pair: '' };

// ── Helpers ──
function stored(): string | null { try { return localStorage.getItem(STORE); } catch { return null; } }
function store(token: string | null) {
  try { if (token) localStorage.setItem(STORE, token); else localStorage.removeItem(STORE); } catch { /* private mode */ }
}

async function call<T>(path: string, method = 'GET'): Promise<{ ok: boolean; status: number; data: T }> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const tok = stored();
  if (tok && path.indexOf('/api/tv') === 0) headers.authorization = 'Bearer ' + tok;
  try {
    const res = await fetch(path, { method, headers, credentials: 'same-origin', cache: 'no-store' });
    const data = (await res.json().catch(() => ({}))) as T;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: {} as T };
  }
}

function next(fn: () => void, ms: number) {
  clearTimeout(timer);
  timer = setTimeout(fn, ms);
}

/** The visible area. Not innerWidth: on a phone that grows to the stage's 1600px and pushes it off-screen. */
function viewport(): { w: number; h: number } {
  const d = document.documentElement;
  return { w: d.clientWidth || window.innerWidth, h: d.clientHeight || window.innerHeight };
}

/** Upright screens (a phone or tablet stood on the desk) get the stacked layout: 900 wide (780 on a phone, so
 *  the type is bigger), as tall as the screen's shape, between 1300 and 2000. */
function fit() {
  const vp = viewport();
  const w = vp.w, h = vp.h;
  const tall = h > w * 1.05;
  const W = tall ? (w < 600 ? 780 : 900) : 1600;
  const H = tall ? Math.round(Math.min(2000, Math.max(1300, (W * h) / w))) : 900;
  stage.classList.toggle('tall', tall);
  stage.style.width = W + 'px';
  stage.style.height = H + 'px';
  const s = Math.min(w / W, h / H);
  stage.style.transform = `translate(${(w - W * s) / 2}px, ${(h - H * s) / 2}px) scale(${s})`;
}

/** Keep a phone or tablet screen on (Screen Wake Lock: Safari 16.4+, Chrome). TVs ignore it. */
let wake: WakeLockSentinel | null = null;
async function keepAwake() {
  if (wake || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
  try {
    wake = await navigator.wakeLock.request('screen');
    wake.addEventListener('release', () => { wake = null; });
  } catch { /* not allowed until a tap, or not supported: the setup steps say to turn auto-lock off */ }
}

/** Once a night, around 4am shop time, start fresh (clears any slow memory growth in old TV browsers). */
function nightlyReload() {
  const hour = tz ? localHour(serverNow(), tz) : new Date().getHours();
  if (hour === 4 && Date.now() - loadedAt > 2 * 3600_000) location.reload();
}

// ── Shop display ──
function leftHtml(v: View): string {
  const s = v.shop;
  const mark = s.mark ? `<img src="${esc(s.mark)}" alt="">` : esc(s.initial);
  const wait = v.open
    ? `<span class="lbl">Wait if you join now</span><span class="big">${v.lineWait} <i>minute${v.lineWait === 1 ? '' : 's'}</i></span>`
    : `<span class="lbl">${v.message && /isn't taking/.test(v.message) ? 'Online places paused' : 'Closed now'}</span><span class="msg">${esc(v.message ?? '')}</span>`;
  const many = v.chairs.length > 3;
  const chairs = v.chairs.map((c) => {
    if (c.state === 'called') return `<div class="tv-chair called"><span class="who ell">${esc(c.barber)} · calling</span><span class="g ell">${esc(c.guest)}, you're up</span></div>`;
    if (c.state === 'busy') return `<div class="tv-chair"><span class="who ell">${esc(c.barber)}</span><span class="g ell">${esc(c.guest)}</span></div>`;
    if (c.state === 'break') return `<div class="tv-chair dim"><span class="who ell">${esc(c.barber)}</span><span class="g ell">Back ${esc(c.back)}</span></div>`;
    return `<div class="tv-chair dim"><span class="who ell">${esc(c.barber)}</span><span class="g ell">Free</span></div>`;
  }).join('');
  const rows = v.upNext.map((r) => r.booked
    ? `<div class="tv-row bk"><span class="t">${esc(r.time)}</span><span class="n ell">${esc(r.name)}</span><span class="s">Booked · ${esc(r.who)}</span></div>`
    : `<div class="tv-row"><span class="t">${r.wait ? `≈ ${r.wait} min` : 'Next'}</span><span class="n ell">${esc(r.name)}</span><span class="s">In line · ${esc(r.who)}</span></div>`
  ).join('');
  return `<div class="tv-head"><div class="tv-mark"><div>${mark}</div></div><div class="tv-name ell">${esc(s.name)}</div><div class="tv-wait">${wait}</div></div>
    ${chairs ? `<div class="lbl" style="margin-top:30px">${esc(cap(inSeat(s.seat)))}</div><div class="tv-chairs${many ? ' many' : ''}" style="--n:${Math.min(Math.max(v.chairs.length, 1), 6)};--nt:${Math.min(Math.max(v.chairs.length, 1), 3)}">${chairs}</div>` : ''}
    <div class="lbl tv-nexthead"><span>Up next</span><span>Walk-ins and bookings, one line</span></div>
    <div class="tv-next">${rows || '<div class="tv-empty">The list is clear.</div>'}</div>`;
}

function panelHtml(v: View): string {
  const line = v.shop.bookingsOn ? 'Scan to join the line, or book a time.' : 'Scan, go about your day.';
  return `<div><div class="k">Don't wait here</div><div class="h">Take your place<br><i>from anywhere.</i></div></div>
    <img class="qr" src="${esc(v.qr)}" alt="QR code: scan to join the line at ${esc(v.shop.name)}">
    <div><div class="p">${line}<br>We text you when you're nearly up.</div><div class="f">Chairline${v.shop.concept ? ' · Concept demo' : ''}</div></div>`;
}

function drawShow(v: View) {
  tz = v.shop.tz;
  document.documentElement.style.setProperty('--accent', v.shop.accent);
  document.title = `${v.shop.name} · Chairline TV`;
  if (drawn.mode !== 'show') {
    stage.innerHTML = '<div class="tv"><div class="tv-left" id="tv-left"></div><div class="tv-panel" id="tv-panel"></div></div><div class="tv-off" id="tv-off"></div>';
    drawn = { mode: 'show', left: '', panel: '', pair: '' };
  }
  const left = leftHtml(v);
  if (left !== drawn.left) { (document.getElementById('tv-left') as HTMLElement).innerHTML = left; drawn.left = left; }
  const panel = panelHtml(v);
  if (panel !== drawn.panel) { (document.getElementById('tv-panel') as HTMLElement).innerHTML = panel; drawn.panel = panel; }
}

function setOffline(off: boolean) {
  const el = document.getElementById('tv-off');
  if (!off) { offlineSince = 0; if (el) el.textContent = ''; return; }
  if (!offlineSince) offlineSince = Date.now();
  if (el && Date.now() - offlineSince > 30_000) el.textContent = 'RECONNECTING…';
}

async function showTick() {
  const r = await call<View & { error?: string; message?: string }>(backup ?? '/api/tv');
  if (r.ok) {
    syncClock(r.data.now);
    setOffline(false);
    drawShow(r.data);
  } else if (!backup && r.status === 401) {
    store(null);
    return startPairing();
  } else if (backup && r.status === 404) {
    drawMessage(r.data.message || "This TV link isn't right.");
    return next(showTick, 60_000);
  } else {
    setOffline(true);
  }
  nightlyReload();
  next(showTick, SHOW_MS);
}

function drawMessage(text: string) {
  drawn = { mode: 'msg', left: '', panel: '', pair: '' };
  stage.innerHTML = `<div class="tv-loading">${esc(text)}</div>`;
}

// ── Pairing ──
function pairHtml(err: string | null): string {
  const code = pairing?.code ?? '';
  const left = pairing ? Math.max(0, pairing.expiresAt - serverNow()) : 0;
  const card = pairing
    ? `<div class="k">Your code</div>
       <div class="pair-code"><span>${esc(code.slice(0, 3))}</span><span>${esc(code.slice(3))}</span></div>
       <div><div class="pair-bar"><div id="pair-bar" style="width:${(left / 6000).toFixed(2)}%"></div></div>
         <div class="pair-meta"><span>NEW CODE IN <span id="pair-left">${mmss(left)}</span></span><span>SINGLE USE</span></div></div>
       <div class="pair-note">The code changes every 10 minutes. Once it's paired, this screen remembers the shop, even after it's switched off.</div>`
    : `<div class="k">Your code</div><div class="pair-err">${esc(err ?? 'Getting a code…')}</div>`;
  return `<div class="pair">
    <div class="pair-top"><div class="pair-brand"><span class="w">Chairline</span><span class="by">BY TCF</span></div>
      <div class="pair-chip"><i></i>SCREEN NOT PAIRED</div></div>
    <div class="pair-mid">
      <div class="pair-l"><div class="pair-h">Pair this<br><i>screen.</i></div>
        <div class="pair-steps">
          <div class="pair-step"><span class="n">1</span><span class="x">On the staff board, tap Screens.</span></div>
          <div class="pair-step"><span class="n">2</span><span class="x">Tap Add a screen and type this code.</span></div>
          <div class="pair-step"><span class="n">3</span><span class="x">This screen switches to your shop by itself.</span></div>
        </div></div>
      <div class="pair-card">${card}</div>
    </div>
    <div class="pair-foot"><span>${esc(location.host.toUpperCase())}/TV</span><span>NOTHING TO TYPE HERE · NO LOGIN</span></div>
  </div>`;
}

function drawPair(err: string | null = null) {
  const html = pairHtml(err);
  if (drawn.mode === 'pair' && html === drawn.pair) return;
  stage.innerHTML = html;
  drawn = { mode: 'pair', left: '', panel: '', pair: html };
}

/** The once-a-second countdown on the pairing card (text and bar only). */
function tickCountdown() {
  if (drawn.mode !== 'pair' || !pairing) return;
  const left = Math.max(0, pairing.expiresAt - serverNow());
  const l = document.getElementById('pair-left');
  const b = document.getElementById('pair-bar');
  if (l) l.textContent = mmss(left);
  if (b) b.style.width = (left / 6000).toFixed(2) + '%';
}

async function startPairing() {
  if (drawn.mode !== 'pair') pairingSince = Date.now();
  document.title = 'Chairline · Pair this screen';
  pairing = null;
  const r = await call<{ code: string; nonce: string; expiresAt: number; now: number; message?: string }>('/api/tv/pair', 'POST');
  if (!r.ok) {
    drawPair(r.status === 0 ? "Can't reach Chairline. Check this screen's internet connection." : r.data.message || 'Something went wrong. Trying again…');
    return next(startPairing, 20_000);
  }
  syncClock(r.data.now);
  pairing = { code: r.data.code, nonce: r.data.nonce, expiresAt: r.data.expiresAt };
  drawPair();
  next(pairTick, PAIR_MS);
}

async function pairTick() {
  nightlyReload();
  if (!pairing || serverNow() >= pairing.expiresAt) return startPairing();
  const r = await call<{ status: string; token?: string; now: number }>(`/api/tv/pair/${pairing.code}?nonce=${encodeURIComponent(pairing.nonce)}`);
  if (r.ok && r.data.status === 'paired' && r.data.token) {
    store(r.data.token);
    pairing = null;
    return showTick();
  }
  if (r.ok && r.data.status === 'expired') return startPairing();
  next(pairTick, Date.now() - pairingSince < 3600_000 ? PAIR_MS : PAIR_SLOW_MS);
}

// ── Boot ──
async function boot() {
  if (backup) return showTick();
  const r = await call<View>('/api/tv?boot=1');
  if (r.ok) { syncClock(r.data.now); drawShow(r.data); nightlyReload(); return next(showTick, SHOW_MS); }
  if (r.status === 401) { store(null); return startPairing(); }
  drawMessage("Can't reach Chairline. Trying again…");
  next(boot, 15_000);
}

fit();
window.addEventListener('resize', fit);
document.addEventListener('visibilitychange', keepAwake);
document.addEventListener('pointerdown', keepAwake);
setInterval(tickCountdown, 1000);
keepAwake();
boot();
