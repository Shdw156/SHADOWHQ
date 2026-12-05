// TCF super-admin (/tcf): Shadow creates shops, sets plans and allowances, adds top-ups and sees usage.
import { $, api, esc, toast } from './_common.ts';

interface Shop {
  id: string; slug: string; name: string; plan: string; allowance: number; topup: number; used: number; concept: boolean; paused: boolean; senderRefused?: boolean;
  createdAt: string; ownerEmail: string | null; screens: number; barbers: number; today: { walkins: number; bookings: number }; joinUrl: string;
}
interface List { now: number; shops: Shop[]; plans: string[]; requests: { kind: string; at: number; shop: string; slug: string }[] }
interface Usage { configured: boolean; error?: string; days: { date: string; requests: number; errors: number }[]; freeLimit: number }
type Secret = { title: string; lines: [string, string][] };

const app = document.getElementById('app') as HTMLElement;
let list: List | null = null;
let usage: Usage | null = null;
let creating = false;
let secret: Secret | null = null;
let err = '';

async function load() {
  const r = await api<List>('/api/tcf/shops');
  if (r.status === 401) return showLogin();
  if (!r.ok) { app.innerHTML = `<div class="loading">${esc((r.data as { message?: string }).message ?? 'Something went wrong.')}</div>`; return; }
  list = r.data;
  render();
  const u = await api<Usage>('/api/tcf/usage');
  if (u.ok) { usage = u.data; render(); }
}

function showLogin(msg = '') {
  list = null;
  app.innerHTML = `<main class="login"><form id="login" novalidate>
    <div class="ad-kick">TCF Firm Ltd · Chairline</div>
    <h1>TCF admin</h1>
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
  if (f.id === 'create') {
    const val = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
    const r = await api<List & { created?: { slug: string; name: string; ownerEmail: string; password: string; pin: string; joinUrl: string; adminUrl: string; boardUrl: string }; message?: string }>('/api/tcf/shops', {
      name: val('name'), slug: val('slug'), ownerEmail: val('ownerEmail'), plan: val('plan'), allowance: Number(val('allowance')),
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
  if (!list) return;
  const l = list;
  const max = usage?.days.length ? Math.max(...usage.days.map((d) => d.requests), 1) : 1;
  app.innerHTML = `<main class="ad">
  <header class="ad-top">
    <div><div class="ad-kick">TCF Firm Ltd · Chairline · ${l.shops.length} shop${l.shops.length === 1 ? '' : 's'}</div><h1 class="ad-title">All shops</h1></div>
    <div class="ad-actions"><button type="button" class="signout" data-act="logout">Sign out</button><button type="button" class="btn" data-act="new">New shop</button></div>
  </header>
  ${err ? `<div class="banner" role="alert"><span>${esc(err)}</span><button type="button" class="link" data-act="dismiss">OK</button></div>` : ''}
  ${secret ? `<section class="sec"><div class="sec-h"><span class="t">${esc(secret.title)}</span><button type="button" class="link" data-act="copy">Copy all</button><button type="button" class="link quiet" data-act="hide">Done</button></div>
    <div class="secret">${secret.lines.map(([k, v]) => `${esc(k)}: ${esc(v)}`).join('<br>')}</div>
    <p class="note">Shown once. Send the owner their login and PIN privately; only hashes are stored.</p></section>` : ''}
  ${creating ? `<section class="sec"><div class="sec-h"><span class="t">New shop</span></div>
    <form id="create" class="grid" novalidate style="row-gap:14px">
      <div class="field"><label class="lbl" for="c-name">Shop name</label><input id="c-name" name="name" class="input" maxlength="60" required></div>
      <div class="field"><label class="lbl" for="c-slug">Link name (/s/…)</label><input id="c-slug" name="slug" class="input" maxlength="40" pattern="[a-z0-9-]+" placeholder="eastside" required></div>
      <div class="field"><label class="lbl" for="c-email">Owner email</label><input id="c-email" name="ownerEmail" class="input" type="email" required></div>
      <div class="field"><label class="lbl" for="c-plan">Plan</label><select id="c-plan" name="plan" class="input">${l.plans.map((p) => `<option value="${esc(p)}">${esc(p.charAt(0).toUpperCase() + p.slice(1))}</option>`).join('')}</select></div>
      <div class="field"><label class="lbl" for="c-allow">Texts a month</label><input id="c-allow" name="allowance" class="input" type="number" min="0" value="200"></div>
      <div class="field"><label class="lbl" for="c-concept">Concept (demo) shop</label><label class="row"><span class="k">Only texts the test phones</span><input id="c-concept" name="concept" type="checkbox"></label></div>
      <div class="btns"><button type="submit" class="btn flex">Create shop</button><button type="button" class="btn line flex" data-act="cancel">Cancel</button></div>
      <p class="note">Starts with Monday–Saturday hours, three services and one barber. The owner changes them in settings.</p>
    </form></section>` : ''}
  <section class="sec">
    <div class="tbl">
      <div class="tcf-row tbl-head"><span>Shop</span><span>Plan</span><span>Texts this month</span><span>Today</span><span>Setup</span><span></span></div>
      ${l.shops.map((s) => {
        const full = s.used >= s.allowance + s.topup;
        return `<div class="tcf-row" data-id="${esc(s.id)}">
          <span><a href="${esc(s.joinUrl)}" target="_blank" rel="noopener" class="serif" style="font-size:20px;text-decoration:none">${esc(s.name)}</a><br><span class="muted mono" style="font-size:11px">/s/${esc(s.slug)}${s.concept ? ' · CONCEPT' : ''}${s.paused ? ' · PAUSED' : ''}${s.senderRefused ? ' · <span style="color:var(--danger)" title="Twilio refused the name on texts in the last 30 days. Texts go from TCF. Change the name on texts or register it.">NAME REFUSED</span>' : ''}</span></span>
          <span><select class="q" data-plan>${l.plans.map((p) => `<option value="${esc(p)}"${p === s.plan ? ' selected' : ''}>${esc(p.charAt(0).toUpperCase() + p.slice(1))}</option>`).join('')}</select></span>
          <span${full ? ' style="color:var(--danger)"' : ''}>${s.used} of <input class="q mono" data-allow type="number" min="0" value="${s.allowance}" style="width:64px;text-align:left" aria-label="Monthly allowance">${s.topup ? ` <span class="muted">+${s.topup}</span>` : ''}</span>
          <span class="muted">${s.today.walkins} in line · ${s.today.bookings} booked</span>
          <span class="muted">${s.barbers} barber${s.barbers === 1 ? '' : 's'} · ${s.screens} TV</span>
          <span class="acts"><button type="button" class="btn line sm" data-topup>+200 texts</button><button type="button" class="link quiet" data-concept>${s.concept ? 'Make live' : 'Make concept'}</button><button type="button" class="link quiet" data-reset>Reset owner</button></span>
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
</main>`;
}

app.addEventListener('click', async (e) => {
  const t = e.target as HTMLElement;
  const a = (t.closest('[data-act]') as HTMLElement | null)?.dataset.act;
  if (a === 'logout') { await api('/api/tcf/logout', {}); return showLogin(); }
  if (a === 'new') { creating = true; secret = null; render(); return ($('#c-name') as HTMLInputElement).focus(); }
  if (a === 'cancel') { creating = false; err = ''; return render(); }
  if (a === 'dismiss') { err = ''; return render(); }
  if (a === 'hide') { secret = null; return render(); }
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
  if (t.closest('[data-concept]') && shop) {
    if (!confirm(shop.concept ? `Make ${shop.name} live? Its texts go to real guests.` : `Make ${shop.name} a concept shop? It will only text the test phones.`)) return;
    return update(`/api/tcf/shops/${id}`, { concept: !shop.concept });
  }
  if (t.closest('[data-reset]') && shop) {
    if (!confirm(`Reset the owner password for ${shop.name}? They will be signed out.`)) return;
    const r = await api<{ reset?: { email: string; password: string }; message?: string }>(`/api/tcf/shops/${id}/reset-owner`, {});
    if (!r.ok || !r.data.reset) { toast(r.data.message ?? 'Something went wrong.'); return; }
    secret = { title: `New owner password for ${shop.name}`, lines: [['Owner email', r.data.reset.email], ['Owner password', r.data.reset.password]] };
    return render();
  }
});

app.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement | HTMLSelectElement;
  const row = t.closest('[data-id]') as HTMLElement | null;
  if (!row) return;
  const id = row.dataset.id as string;
  if (t.hasAttribute('data-plan')) update(`/api/tcf/shops/${id}`, { plan: t.value });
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

load();
