// Shared helpers for the guest pages: API calls, polling, toasts, sheets, formatting. No framework.

export interface ShopHead {
  slug: string; name: string; short: string; initial: string; mark: string | null;
  accent: string; accentBone: string; concept: boolean; bookingsOn: boolean; firstFreeOn: boolean; tz: string;
  /** The salon's words: "nail tech" and "desk", or "barber" and "chair" (src/lib/words.ts). */
  staff: string; seat: string;
  reviewUrl?: string | null;
}

export interface ApiResult<T> { ok: boolean; status: number; data: T & { error?: string; message?: string } }

export async function api<T = Record<string, unknown>>(path: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, body === undefined
      ? { headers: { accept: 'application/json' }, credentials: 'same-origin' }
      : { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
    const data = (await res.json().catch(() => ({}))) as ApiResult<T>['data'];
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: 'offline', message: "Can't reach the shop right now. Check your signal." } as T & { error: string; message: string } };
  }
}

export const $ = <E extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as E | null;

export function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string));
}

/** Path segments: /s/{shop}/t/{token} → ['s', shop, 't', token]. */
export function pathParts(): string[] {
  return location.pathname.split('/').filter(Boolean).map(decodeURIComponent);
}

export function applyShop(shop: ShopHead, page: string) {
  const r = document.documentElement.style;
  r.setProperty('--accent', shop.accent);
  r.setProperty('--accent-bone', shop.accentBone);
  document.title = `${shop.name} · ${page}`;
}

export function markHtml(shop: ShopHead, small = false): string {
  const cls = small ? 'mark sm' : 'mark';
  return shop.mark ? `<div class="${cls}"><img src="${esc(shop.mark)}" alt=""></div>` : `<div class="${cls}" aria-hidden="true">${esc(shop.initial)}</div>`;
}

export function brandHtml(shop: ShopHead, small = false): string {
  return `<div class="brand">${markHtml(shop, small)}<div class="brand-text"><div class="brand-name${small ? ' sm' : ''}">${esc(shop.short)}</div>${shop.concept ? '<span class="concept">CONCEPT</span>' : ''}</div></div>`;
}

export function setBone(on: boolean) {
  document.body.classList.toggle('on-bone', on);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', on ? '#F1EEE7' : '#0B0B0C');
}

// ── Time (always in the shop's time zone) ──
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function parts(epoch: number, tz: string, h23 = false) {
  const key = tz + (h23 ? ':24' : ':12');
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', h23
      ? { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
      : { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true });
    fmtCache.set(key, f);
  }
  const out: Record<string, string> = {};
  for (const p of f.formatToParts(new Date(epoch))) out[p.type] = p.value;
  return out;
}
/** "3:40" */
export function hm(epoch: number, tz: string): string {
  const p = parts(epoch, tz);
  return `${Number(p.hour) || 12}:${p.minute}`;
}
/** "PM" */
export function ampm(epoch: number, tz: string): string {
  return Number(parts(epoch, tz, true).hour) >= 12 ? 'PM' : 'AM';
}
/** Local calendar date "2026-12-05" in the shop's time zone. */
export function localDate(epoch: number, tz: string): string {
  const out: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(epoch))) out[p.type] = p.value;
  return `${out.year}-${out.month}-${out.day}`;
}
/** Local hour 0–23. */
export function localHour(epoch: number, tz: string): number {
  return Number(parts(epoch, tz, true).hour) % 24;
}
export function mmss(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export function ordinal(n: number): string {
  const t = n % 100;
  if (t >= 11 && t <= 13) return n + 'th';
  return n + (n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th');
}
export function ticketNo(n: number): string {
  return 'NO. ' + String(n).padStart(4, '0');
}

/** Server clock, so countdowns are right even when the phone's clock is off. */
let skew = 0;
export function syncClock(serverNow: number) { if (Number.isFinite(serverNow)) skew = serverNow - Date.now(); }
export function serverNow(): number { return Date.now() + skew; }

// ── Validation (same rule as the server, §3.1) ──
export function cleanPhone(s: string): string { return s.replace(/[\s\-().]/g, ''); }
export function validPhone(s: string): boolean { return /^(\+44|0044|0)7\d{9}$/.test(cleanPhone(s)); }
export function validName(s: string): boolean { const t = s.trim(); return t.length >= 1 && t.length <= 30; }

// ── Polling: every N s while visible, every 30 s when hidden, at once when the page comes back ──
export function poll(fn: () => Promise<number | void>, visibleMs: () => number, hiddenMs = 30_000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let stopped = false;
  const schedule = (ms?: number) => {
    clearTimeout(timer);
    if (stopped) return;
    timer = setTimeout(tick, ms ?? (document.hidden ? hiddenMs : visibleMs()));
  };
  async function tick() {
    if (busy || stopped) return;
    busy = true;
    let retry: number | void = undefined;
    try { retry = await fn(); } catch { /* keep the last screen */ }
    busy = false;
    schedule(typeof retry === 'number' ? retry : undefined);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); else schedule(); });
  window.addEventListener('pageshow', (e) => { if ((e as PageTransitionEvent).persisted) tick(); });
  tick();
  return { now: tick, stop: () => { stopped = true; clearTimeout(timer); } };
}

// ── Toast ──
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.body.appendChild(el);
  toastTimer = setTimeout(() => el.remove(), 2600);
}

// ── Bottom sheet: resolves true for the primary choice ──
export function sheet(o: { title: string; body: string; keep: string; act: string; actDanger?: boolean; actHref?: string }): Promise<boolean> {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'backdrop';
    const actEl = o.actHref
      ? `<a class="btn h52" href="${esc(o.actHref)}" data-act="1">${esc(o.act)}</a>`
      : `<button type="button" class="${o.actDanger ? 'textbtn danger' : 'btn h52'}" data-act="1">${esc(o.act)}</button>`;
    const keepEl = `<button type="button" class="${o.actHref ? 'textbtn' : 'btn h52'}" data-keep="1">${esc(o.keep)}</button>`;
    back.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-t">
      <div class="handle"></div><h2 id="sheet-t">${esc(o.title)}</h2>${o.body ? `<p>${esc(o.body)}</p>` : ''}
      ${o.actHref ? actEl + keepEl : keepEl + actEl}</div>`;
    const done = (v: boolean) => { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') done(false); };
    back.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t === back || t.closest('[data-keep]')) done(false);
      else if (t.closest('[data-act]')) { if (!o.actHref) done(true); }
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(back);
    (back.querySelector('[data-keep]') as HTMLElement | null)?.focus();
  });
}

/** Simple full-screen message (not found, closed…). */
export function stateHtml(title: string, body: string, button?: { label: string; href: string; ghost?: boolean }): string {
  return `<main class="state"><h1>${esc(title)}</h1><p>${esc(body)}</p>${button ? `<a class="btn ${button.ghost ? 'ghost' : ''} h52" href="${esc(button.href)}">${esc(button.label)}</a>` : ''}</main>`;
}
