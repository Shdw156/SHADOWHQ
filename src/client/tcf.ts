// TCF super-admin (/tcf): Shadow creates shops, sets plans and allowances, adds top-ups and sees usage.
import { $, api, esc, toast } from './_common.ts';
import { KINDS, KIND_ORDER, plural } from '../lib/words.ts';
import { checklist, checklistHtml, kitHtml, kitValue, makeLogin, newKit } from './_setup.ts';
import type { Kit, Setup } from './_setup.ts';

interface Shop {
  id: string; slug: string; name: string; plan: string; allowance: number; topup: number; used: number; concept: boolean; paused: boolean; senderRefused?: boolean; undelivered?: number;
  createdAt: string; ownerEmail: string | null; screens: number; barbers: number; today: { walkins: number; bookings: number }; joinUrl: string;
  staff: string; seat: string;
}
interface List { now: number; shops: Shop[]; plans: string[]; requests: { kind: string; at: number; shop: string; slug: string }[] }
interface Usage { configured: boolean; error?: string; days: { date: string; requests: number; errors: number }[]; freeLimit: number }
type Secret = { title: string; lines: [string, string][] };
interface Numbers {
  shop: { id: string; name: string; slug: string }; days: number; from: string; to: string; periods: number[]; sinceSetUp: string | null;
  walkins: { total: number; fromHome: number; atCounter: number; served: number; left: number; noShows: number; avgWaitMinutes: number | null };
  bookings: { total: number; online: number; byStaff: number; served: number; cancelled: number; noShows: number };
  texts: { sent: number; undelivered: number };
}

const app = document.getElementById('app') as HTMLElement;
let list: List | null = null;
let usage: Usage | null = null;
let creating = false;
let secret: Secret | null = null;
let err = '';
let numbers: Numbers | null = null;
let kit: Kit | null = null;
let setup: Setup | null = null;

async function load(recheck = false) {
  const r = await api<List>('/api/tcf/shops');
  // Not set up yet: show the page that makes the secrets, instead of a login nobody can use.
  const noSession = r.status === 503 && r.data.error === 'not_configured';
  if (noSession || (r.status === 403 && r.data.error === 'not_set_up')) {
    if (!kit || kit.mode !== 'first') kit = newKit('first', noSession);
    else if (!noSession) kit.session = null;
    else if (!kit.session) kit.session = newKit('first', true).session;
    render();
    if (recheck) toast("Not set up yet. Cloudflare can take a minute after Deploy: try again shortly.");
    else ($('#k-em') as HTMLInputElement | null)?.focus();
    return;
  }
  if (r.status === 401) return showLogin();
  if (!r.ok) { app.innerHTML = `<div class="loading">${esc((r.data as { message?: string }).message ?? 'Something went wrong.')}</div>`; return; }
  if (kit?.mode === 'first') { kit = null; toast('Chairline admin is set up.'); }
  list = r.data;
  render();
  const [u, s] = await Promise.all([api<Usage>('/api/tcf/usage'), api<Setup>('/api/tcf/setup')]);
  if (u.ok) usage = u.data;
  if (s.ok) setup = s.data;
  render();
}

function showLogin(msg = '') {
  list = null;
  kit = null;
  app.innerHTML = `<main class="login"><form id="login" novalidate>
    <div class="ad-kick">Chairline</div>
    <h1>Chairline admin</h1>
    <div class="field"><label class="lbl" for="em">Email</label><input id="em" class="input" type="email" autocomplete="username"></div>
    <div class="field"><label class="lbl" for="pw">Password</label><input id="pw" class="input" type="password" autocomplete="current-password"></div>
    <p class="err" id="login-err" role="alert">${esc(msg)}</p>
    <button class="btn" type="submit">Sign in</button>
  </form></main>`;
  ($('#em') as HTMLInputElement).focus();
}

app.addEventListener('submit', async (e) => {
  const f = e.target as HTMLFormElement;
  e.preventDefault();
  if (f.id === 'login') {
    const r = await api('/api/tcf/login', { email: ($('#em') as HTMLInputElement).value.trim(), password: ($('#pw') as HTMLInputElement).value });
    if (!r.ok) { ($('#login-err') as HTMLElement).textContent = (r.data as { message?: string }).message ?? 'Something went wrong.'; return; }
    return load();
  }
  if (f.id === 'kit' && kit) {
    const k = kit;
    const email = ($('#k-em') as HTMLInputElement | null)?.value ?? '';
    const pw = ($('#k-pw') as HTMLInputElement).value;
    const pw2 = ($('#k-pw2') as HTMLInputElement).value;
    k.busy = true; k.err = ''; render();
    k.err = await makeLogin(k, email, pw, pw2);
    k.busy = false;
    if (k.err) k.email = email.trim();
    render();
    if (k.err) ($('#k-pw') as HTMLInputElement | null)?.focus();
    return;
  }
  if (f.id === 'create') {
    const val = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
    const r = await api<List & { created?: { slug: string; name: string; ownerEmail: string; password: string; pin: string; joinUrl: string; adminUrl: string; boardUrl: string }; message?: string }>('/api/tcf/shops', {
      kind: val('kind'), name: val('name'), slug: val('slug'), ownerEmail: val('ownerEmail'), plan: val('plan'), allowance: Number(val('allowance')),
      concept: (f.elements.namedItem('concept') as HTMLInputElement).checked
    });
    if (!r.ok) { err = r.data.message ?? 'Something went wrong.'; return render(); }
    list = r.data; creating = false; err = '';
    const c = r.data.created!;
    secret = { title: `${c.name} is ready`, lines: [['Guest link', c.joinUrl], ['Owner settings', c.adminUrl], ['Owner email', c.ownerEmail], ['Owner password', c.password], ['Board', c.boardUrl], ['Board PIN', c.pin]] };
    return render();
  }
});

function render() {
  if (kit) { app.innerHTML = kitHtml(kit); return; }
  if (!list) return;
  const l = list;
  const ready = setup ? checklist(setup).ready : true;
  const max = usage?.days.length ? Math.max(...usage.days.map((d) => d.requests), 1) : 1;
  app.innerHTML = `<main class="ad">
  <header class="ad-top">
    <div><div class="ad-kick">Chairline admin · ${l.shops.length} shop${l.shops.length === 1 ? '' : 's'}</div><h1 class="ad-title">All shops</h1></div>
    <div class="ad-actions"><button type="button" class="signout" data-act="logout">Sign out</button><button type="button" class="btn" data-act="new">New shop</button></div>
  </header>
  ${err ? `<div class="banner" role="alert"><span>${esc(err)}</span><button type="button" class="link" data-act="dismiss">OK</button></div>` : ''}
  ${secret ? `<section class="sec"><div class="sec-h"><span class="t">${esc(secret.title)}</span><button type="button" class="link" data-act="copy">Copy all</button><button type="button" class="link quiet" data-act="hide">Done</button></div>
    <div class="secret">${secret.lines.map(([k, v]) => `${esc(k)}: ${esc(v)}`).join('<br>')}</div>
    <p class="note">Shown once. Send the owner their login and PIN privately; only hashes are stored.</p></section>` : ''}
  ${creating ? `<section class="sec"><div class="sec-h"><span class="t">New shop</span></div>
    <form id="create" class="grid" novalidate style="row-gap:14px">
      <div class="field"><label class="lbl" for="c-kind">Type of business</label><select id="c-kind" name="kind" class="input">${KIND_ORDER.map((k) => `<option value="${k}">${esc(KINDS[k].label)}</option>`).join('')}</select></div>
      <div class="field"><label class="lbl" for="c-name">Shop name</label><input id="c-name" name="name" class="input" maxlength="60" required></div>
      <div class="field"><label class="lbl" for="c-slug">Link name (/s/…)</label><input id="c-slug" name="slug" class="input" maxlength="40" pattern="[a-z0-9-]+" placeholder="eastside" required></div>
      <div class="field"><label class="lbl" for="c-email">Owner email</label><input id="c-email" name="ownerEmail" class="input" type="email" required></div>
      <div class="field"><label class="lbl" for="c-plan">Plan</label><select id="c-plan" name="plan" class="input">${l.plans.map((p) => `<option value="${esc(p)}">${esc(p.charAt(0).toUpperCase() + p.slice(1))}</option>`).join('')}</select></div>
      <div class="field"><label class="lbl" for="c-allow">Texts a month</label><input id="c-allow" name="allowance" class="input" type="number" min="0" value="200"></div>
      <div class="field"><label class="lbl" for="c-concept">Concept (demo) shop</label><label class="row"><span class="k">Only texts the test phones</span><input id="c-concept" name="concept" type="checkbox"></label></div>
      <div class="btns"><button type="submit" class="btn flex">Create shop</button><button type="button" class="btn line flex" data-act="cancel">Cancel</button></div>
      <p class="note">Starts with Monday–Saturday hours, starter services for that type of business, and one team member. The owner changes them in settings.</p>
    </form></section>` : ''}
  ${setup && !ready ? checklistHtml(setup) : ''}
  <section class="sec">
    <div class="tbl">
      <div class="tcf-row tbl-head"><span>Shop</span><span>Plan</span><span>Texts this month</span><span>Today</span><span>Setup</span><span></span></div>
      ${l.shops.map((s) => {
        const full = s.used >= s.allowance + s.topup;
        return `<div class="tcf-row" data-id="${esc(s.id)}">
          <span><a href="${esc(s.joinUrl)}" target="_blank" rel="noopener" class="serif" style="font-size:20px;text-decoration:none">${esc(s.name)}</a><br><span class="muted mono" style="font-size:11px">/s/${esc(s.slug)}${s.concept ? ' · CONCEPT' : ''}${s.paused ? ' · PAUSED' : ''}${s.senderRefused ? ' · <span style="color:var(--danger)" title="Twilio refused the name on texts in the last 30 days. Texts go from Chairline. Change the name on texts or register it.">NAME REFUSED</span>' : ''}${s.undelivered ? ` · <span style="color:var(--danger)" title="Texts the phone network didn't deliver in the last 30 days. Check Twilio's message log for the error.">${s.undelivered} NOT DELIVERED</span>` : ''}</span></span>
          <span><select class="q" data-plan>${l.plans.map((p) => `<option value="${esc(p)}"${p === s.plan ? ' selected' : ''}>${esc(p.charAt(0).toUpperCase() + p.slice(1))}</option>`).join('')}</select></span>
          <span${full ? ' style="color:var(--danger)"' : ''}>${s.used} of <input class="q mono" data-allow type="number" min="0" value="${s.allowance}" style="width:64px;text-align:left" aria-label="Monthly allowance">${s.topup ? ` <span class="muted">+${s.topup}</span>` : ''}</span>
          <span class="muted">${s.today.walkins} in line · ${s.today.bookings} booked</span>
          <span class="muted">${s.barbers} ${esc(s.barbers === 1 ? s.staff : plural(s.staff))} · ${s.screens} ${s.screens === 1 ? 'screen' : 'screens'}</span>
          <span class="acts"><button type="button" class="btn line sm" data-topup>+200 texts</button><button type="button" class="link quiet" data-numbers>Numbers</button><a class="link quiet" href="/s/${esc(s.slug)}/print" target="_blank" rel="noopener">Print</a><button type="button" class="link quiet" data-concept>${s.concept ? 'Make live' : 'Make concept'}</button><button type="button" class="link quiet" data-reset>Reset owner</button><button type="button" class="link danger" data-delete>Delete</button></span>
        </div>`;
      }).join('')}
    </div>
  </section>
  <div class="grid">
    <section class="sec">
      <div class="sec-h"><span class="t">Requests</span></div>
      ${l.requests.length ? l.requests.map((r) => `<div class="row"><span class="k">${esc(r.shop)}</span><span>${r.kind === 'pro' ? 'Move to Pro' : 'Add 200 texts'} · ${new Date(r.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span></div>`).join('') : '<p class="note">No requests in the last 30 days.</p>'}
    </section>
    <section class="sec span2">
      <div class="sec-h"><span class="t">Worker requests a day</span><span class="muted mono" style="font-size:11px">FREE PLAN: ${(usage?.freeLimit ?? 100000).toLocaleString('en-GB')} / DAY</span></div>
      ${!usage ? '<p class="note">Loading…</p>' : !usage.configured ? '<p class="note">Add CF_ACCOUNT_ID and CF_ANALYTICS_TOKEN (Account Analytics: Read) as secrets to see daily requests here. Move to Workers Paid before the 5th live shop or once a day passes 60,000.</p>'
        : usage.error ? `<p class="err">Couldn't read Cloudflare analytics: ${esc(usage.error)}</p>`
        : `<div class="usage">${usage.days.map((d) => `<div title="${d.requests.toLocaleString('en-GB')} requests"><span>${(d.requests / 1000).toFixed(1)}k</span><i style="height:${Math.max(2, (d.requests / max) * 60).toFixed(0)}px${d.requests > 60_000 ? ';background:var(--danger)' : ''}"></i><span>${esc(d.date.slice(5))}</span></div>`).join('')}</div>
           <p class="note">Move to Workers Paid ($5/month) once a day passes 60,000 requests.</p>`}
    </section>
  </div>
  ${setup && ready ? checklistHtml(setup) : ''}
</main>${numbers ? numbersPanel(numbers) : ''}`;
}

// ── Pilot numbers (day-14 review) ────────────────────────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dm = (date: string) => `${Number(date.slice(8))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
const mins = (m: number | null) => (m == null ? '—' : `${m} min`);

function numbersPanel(n: Numbers) {
  const row = (k: string, v: string | number) => `<div class="row"><span class="k">${esc(k)}</span><span class="mono">${esc(String(v))}</span></div>`;
  return `<div class="side-back"><aside class="side" role="dialog" aria-modal="true" aria-label="Numbers for ${esc(n.shop.name)}">
    <div class="side-head"><span class="serif">${esc(n.shop.name)}</span><button type="button" class="side-x" data-act="close-numbers" aria-label="Close">×</button></div>
    <div class="ad-kick">Last ${n.days} days · ${esc(dm(n.from))} – ${esc(dm(n.to))}</div>
    <div class="chips" role="group" aria-label="Period">${n.periods.map((d) => `<button type="button" class="chip${d === n.days ? ' on' : ''}" data-days="${d}" aria-pressed="${d === n.days}">${d} days</button>`).join('')}</div>
    <div class="grid" style="grid-template-columns:1fr 1fr;column-gap:20px;padding:6px 0 4px">
      <div><div class="big">${n.walkins.fromHome}</div><div class="note">joined from home</div></div>
      <div><div class="big">${n.walkins.avgWaitMinutes ?? '—'}${n.walkins.avgWaitMinutes != null ? '<small> min</small>' : ''}</div><div class="note">average wait to be seen</div></div>
    </div>
    <div class="sec-h"><span class="t">Walk-ins</span></div>
    ${row('Joined the line', n.walkins.total)}${row('Joined from home', n.walkins.fromHome)}${row('Added at the counter', n.walkins.atCounter)}
    ${row('Served', n.walkins.served)}${row('Left the line', n.walkins.left)}${row('No-shows', n.walkins.noShows)}${row('Average wait to be seen', mins(n.walkins.avgWaitMinutes))}
    <div class="sec-h"><span class="t">Bookings</span></div>
    ${row('Booked', n.bookings.total)}${row('Booked online', n.bookings.online)}${row('Added by staff', n.bookings.byStaff)}
    ${row('Served', n.bookings.served)}${row('Cancelled', n.bookings.cancelled)}${row('No-shows', n.bookings.noShows)}
    <div class="sec-h"><span class="t">Texts</span></div>
    ${row('Sent', n.texts.sent)}${row("Didn't arrive", n.texts.undelivered)}
    <p class="note">${n.sinceSetUp ? `Set up on ${esc(dm(n.sinceSetUp))}, so this covers less than ${n.days} days. ` : ''}Walk-outs aren't counted by Chairline: use the shop's tally sheet.</p>
    <button type="button" class="btn go" data-act="copy-numbers">Copy for WhatsApp</button>
  </aside></div>`;
}

/** Plain text for the owner (no internal figures such as texts that didn't arrive). */
function numbersText(n: Numbers) {
  return [
    `${n.shop.name} · Chairline, last ${n.days} days (${dm(n.from)} – ${dm(n.to)})`,
    `Walk-ins: ${n.walkins.total} (${n.walkins.fromHome} joined from home, ${n.walkins.atCounter} at the counter)`,
    `Average wait to be seen: ${mins(n.walkins.avgWaitMinutes)}`,
    `Served: ${n.walkins.served} · left the line: ${n.walkins.left} · no-shows: ${n.walkins.noShows}`,
    `Bookings: ${n.bookings.total} (${n.bookings.online} online, ${n.bookings.byStaff} by staff)`,
    `Served: ${n.bookings.served} · cancelled: ${n.bookings.cancelled} · no-shows: ${n.bookings.noShows}`,
    `Texts sent: ${n.texts.sent}`
  ].join('\n');
}

async function openNumbers(id: string, days = 14) {
  const r = await api<Numbers & { message?: string }>(`/api/tcf/shops/${encodeURIComponent(id)}/numbers?days=${days}`);
  if (r.status === 401) return showLogin('Your session ended. Sign in again.');
  if (!r.ok) { toast(r.data.message ?? 'Something went wrong.'); return; }
  numbers = r.data;
  render();
  (document.querySelector('.side-x') as HTMLElement | null)?.focus();
}

app.addEventListener('click', async (e) => {
  const t = e.target as HTMLElement;
  const a = (t.closest('[data-act]') as HTMLElement | null)?.dataset.act;
  if (a === 'logout') { await api('/api/tcf/logout', {}); return showLogin(); }
  if (a === 'kit-check') return load(true);
  if (a === 'kit-redo' && kit) { kit.hash = ''; render(); return (($('#k-em') ?? $('#k-pw')) as HTMLInputElement | null)?.focus(); }
  if (a === 'change-pw') { kit = newKit('password', false); render(); scrollTo(0, 0); return ($('#k-pw') as HTMLInputElement | null)?.focus(); }
  if (a === 'kit-back') { kit = null; return render(); }
  const copy = (t.closest('[data-copy]') as HTMLElement | null)?.dataset.copy;
  if (copy && kit) {
    try { await navigator.clipboard.writeText(kitValue(kit, copy)); toast('Copied. Paste it into Cloudflare as the Value.'); } catch { toast('Select the text and copy it.'); }
    return;
  }
  if (a === 'new') { creating = true; secret = null; render(); return ($('#c-name') as HTMLInputElement).focus(); }
  if (a === 'cancel') { creating = false; err = ''; return render(); }
  if (a === 'dismiss') { err = ''; return render(); }
  if (a === 'hide') { secret = null; return render(); }
  if (a === 'close-numbers' || t.classList.contains('side-back')) { numbers = null; return render(); }
  if (a === 'copy-numbers' && numbers) {
    try { await navigator.clipboard.writeText(numbersText(numbers)); toast('Copied. Paste it into WhatsApp.'); } catch { toast('Select the text and copy it.'); }
    return;
  }
  const period = t.closest('[data-days]') as HTMLElement | null;
  if (period && numbers) return openNumbers(numbers.shop.id, Number(period.dataset.days));
  if (a === 'copy' && secret) {
    const text = secret.lines.map(([k, v]) => `${k}: ${v}`).join('\n');
    try { await navigator.clipboard.writeText(text); toast('Copied.'); } catch { toast('Select the text and copy it.'); }
    return;
  }
  const row = t.closest('[data-id]') as HTMLElement | null;
  if (!row || !list) return;
  const id = row.dataset.id as string;
  const shop = list.shops.find((s) => s.id === id);
  if (t.closest('[data-topup]')) return update(`/api/tcf/shops/${id}/topup`, { texts: 200 });
  if (t.closest('[data-numbers]')) return openNumbers(id);
  if (t.closest('[data-concept]') && shop) {
    if (!confirm(shop.concept ? `Make ${shop.name} live? Its texts go to real guests.` : `Make ${shop.name} a concept shop? It will only text the test phones.`)) return;
    return update(`/api/tcf/shops/${id}`, { concept: !shop.concept });
  }
  if (t.closest('[data-delete]') && shop) {
    const typed = prompt(`Delete ${shop.name} and ALL its data: bookings, line history, staff, services, screens and the owner login. This can't be undone.\n\nOnly do this when the salon's agreement has ended. Type ${shop.slug} to confirm.`);
    if (typed == null) return;
    if (typed.trim().toLowerCase() !== shop.slug) { toast(`Not deleted: that wasn't ${shop.slug}.`); return; }
    return update(`/api/tcf/shops/${id}/delete`, { confirm: typed.trim().toLowerCase() });
  }
  if (t.closest('[data-reset]') && shop) {
    if (!confirm(`Reset the owner password for ${shop.name}? They will be signed out.`)) return;
    const r = await api<{ reset?: { email: string; password: string }; message?: string }>(`/api/tcf/shops/${id}/reset-owner`, {});
    if (!r.ok || !r.data.reset) { toast(r.data.message ?? 'Something went wrong.'); return; }
    secret = { title: `New owner password for ${shop.name}`, lines: [['Owner email', r.data.reset.email], ['Owner password', r.data.reset.password]] };
    return render();
  }
});

/** Texts a month that come with each plan (docs/LAUNCH_CHECK.md §5). Picking a plan sets them; the number can still be edited. */
const PLAN_TEXTS: Record<string, number> = { starter: 200, pro: 500 };

app.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement | HTMLSelectElement;
  if (t.id === 'c-plan') {
    const allow = document.getElementById('c-allow') as HTMLInputElement | null;
    if (allow && PLAN_TEXTS[t.value]) allow.value = String(PLAN_TEXTS[t.value]);
    return;
  }
  const row = t.closest('[data-id]') as HTMLElement | null;
  if (!row) return;
  const id = row.dataset.id as string;
  if (t.hasAttribute('data-plan')) update(`/api/tcf/shops/${id}`, { plan: t.value, ...(PLAN_TEXTS[t.value] ? { allowance: PLAN_TEXTS[t.value] } : {}) });
  if (t.hasAttribute('data-allow')) update(`/api/tcf/shops/${id}`, { allowance: Number(t.value) });
});

async function update(path: string, body: unknown) {
  const r = await api<List & { toast?: string; message?: string }>(path, body);
  if (r.status === 401) return showLogin('Your session ended. Sign in again.');
  if (!r.ok) { toast(r.data.message ?? 'Something went wrong.'); return; }
  list = r.data;
  render();
  if (r.data.toast) toast(r.data.toast);
}

document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && numbers) { numbers = null; render(); } });

load();
