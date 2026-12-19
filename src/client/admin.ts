// Owner settings (/admin) — BUILD_SPEC §6, design/Admin. One page, eight numbered sections. Edits go into a
// draft and the Save button sends them in one go; uploads, PIN, backup link, screens and "add" buttons act at once.
import { $, api, esc, toast } from './_common.ts';
import { SEAT_WORDS, STAFF_WORDS, aWord, cap, plural } from '../lib/words.ts';

interface Barber { id: string; name: string; chair: number; workingDays: string; active: boolean; takesBookings: boolean; services: string[] | null; today: string; averages: Record<string, number> }
interface Service { id: string; name: string; minutes: number; active: boolean }
interface Hours { weekday: number; opens: string | null; closes: string | null }
interface Screen { id: string; name: string; pairedAt: number; lastSeenAt: number | null; pending: boolean }
interface View {
  now: number; today: string; tz: string; owner: { email: string };
  shop: {
    slug: string; name: string; short: string; colour: string; accent: string; reviewUrl: string; mark: string | null; initial: string;
    plan: string; concept: boolean; holdMinutes: number; bookingsOn: boolean; firstFreeOn: boolean; bookDaysAhead: number;
    bookNoticeMinutes: number; lastBooking: string | null; joinUrl: string; tvUrl: string; backupTvUrl: string;
    staff: string; seat: string;
  };
  texts: { allowance: number; topup: number; used: number };
  hours: Hours[]; closures: string[]; barbers: Barber[]; services: Service[]; screens: Screen[]; contact: string | null; presets: string[];
}
interface Draft {
  name: string; short: string; colour: string; reviewUrl: string; staff: string; seat: string; hours: Hours[]; closures: string[];
  bookingsOn: boolean; firstFreeOn: boolean; bookDaysAhead: number; bookNoticeMinutes: number; lastBooking: string | null; holdMinutes: number;
  barbers: { id: string; name: string; chair: number; workingDays: string; active: boolean; takesBookings: boolean; services: string[] | null }[];
  services: { id: string; name: string; minutes: number; active: boolean }[];
}
type Panel = { kind: 'barber'; id: string } | { kind: 'hours' } | { kind: 'services' } | { kind: 'screen' } | { kind: 'pin' }
  | { kind: 'addBarber' } | { kind: 'confirm'; title: string; body: string; act: string; run: () => Promise<void> };

const app = document.getElementById('app') as HTMLElement;
const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY3 = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
let view: View | null = null;
let draft: Draft | null = null;
let panel: Panel | null = null;
let saving = false;
let error = '';
const pf = { code: '', name: '', err: '', pin: '', pin2: '', svcName: '', svcMin: '20', newBarber: '', closure: '' };

function toDraft(v: View): Draft {
  return {
    name: v.shop.name, short: v.shop.short, colour: v.shop.colour, reviewUrl: v.shop.reviewUrl, staff: v.shop.staff, seat: v.shop.seat,
    hours: v.hours.map((h) => ({ ...h })), closures: [...v.closures],
    bookingsOn: v.shop.bookingsOn, firstFreeOn: v.shop.firstFreeOn, bookDaysAhead: v.shop.bookDaysAhead,
    bookNoticeMinutes: v.shop.bookNoticeMinutes, lastBooking: v.shop.lastBooking, holdMinutes: v.shop.holdMinutes,
    barbers: v.barbers.map((b) => ({ id: b.id, name: b.name, chair: b.chair, workingDays: b.workingDays, active: b.active, takesBookings: b.takesBookings, services: b.services ? [...b.services] : null })),
    services: v.services.map((s) => ({ id: s.id, name: s.name, minutes: s.minutes, active: s.active }))
  };
}
const dirty = () => !!view && !!draft && JSON.stringify(draft) !== JSON.stringify(toDraft(view));

/** A fresh view from an immediate action: keep unsaved edits, add any new barbers or services. */
function takeView(v: View) {
  const keep = draft && dirty() ? draft : null;
  view = v;
  draft = toDraft(v);
  if (keep) {
    const fresh = draft;
    keep.barbers.push(...fresh.barbers.filter((b) => !keep.barbers.some((x) => x.id === b.id)));
    keep.services.push(...fresh.services.filter((s) => !keep.services.some((x) => x.id === s.id)));
    draft = keep;
  }
  document.documentElement.style.setProperty('--accent', v.shop.accent);
}

// ── Load / login ──
async function load() {
  const r = await api<View>('/api/owner/settings');
  if (r.status === 401) return showLogin();
  if (!r.ok) { app.innerHTML = `<div class="loading">${esc((r.data as { message?: string }).message ?? 'Something went wrong.')}</div>`; return; }
  takeView(r.data);
  document.title = `${r.data.shop.name} · Settings · Chairline`;
  render();
}

function showLogin(msg = '') {
  view = null; draft = null; panel = null;
  document.title = 'Owner settings · Chairline';
  app.innerHTML = `<main class="login"><form id="login" novalidate>
    <div class="ad-kick">Chairline · Owner settings</div>
    <h1>Sign in to your<br><i>house settings.</i></h1>
    <div class="field"><label class="lbl" for="em">Email</label><input id="em" class="input" type="email" autocomplete="username" required></div>
    <div class="field"><label class="lbl" for="pw">Password</label><input id="pw" class="input" type="password" autocomplete="current-password" required></div>
    <p class="err" id="login-err" role="alert">${esc(msg)}</p>
    <button class="btn" type="submit">Sign in</button>
    <p class="note">Your team use the board PIN instead. Forgotten your password? Contact Chairline and we'll reset it.</p>
  </form></main>`;
  ($('#em') as HTMLInputElement).focus();
}

app.addEventListener('submit', async (e) => {
  if ((e.target as HTMLElement).id !== 'login') return;
  e.preventDefault();
  const email = ($('#em') as HTMLInputElement).value.trim();
  const password = ($('#pw') as HTMLInputElement).value;
  if (!email || !password) { ($('#login-err') as HTMLElement).textContent = 'Add your email and password.'; return; }
  const r = await api('/api/owner/login', { email, password });
  if (!r.ok) { ($('#login-err') as HTMLElement).textContent = (r.data as { message?: string }).message ?? 'Something went wrong.'; return; }
  await load();
});

// ── Render ──
const hm = (s: string | null) => (s ? String(Number(s.slice(0, 2))) + s.slice(2) : '');
const t12 = (ms: number, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(ms).replace(/\s?([ap])m$/i, (_, a) => ' ' + a.toUpperCase() + 'M');
const dayLabel = (d: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(Date.parse(d + 'T12:00:00Z'));

function hoursSummary(hours: Hours[]): string {
  const groups: { from: number; to: number; h: Hours }[] = [];
  for (const h of hours) {
    const last = groups[groups.length - 1];
    if (last && last.h.opens === h.opens && last.h.closes === h.closes) last.to = h.weekday;
    else groups.push({ from: h.weekday, to: h.weekday, h });
  }
  return groups.map((g) => `<div class="row"><span class="k">${g.from === g.to ? DAY[g.from] : `${DAY[g.from]} – ${DAY[g.to]}`}</span><span>${g.h.opens ? `${hm(g.h.opens)} – ${hm(g.h.closes)}` : 'Closed'}</span></div>`).join('');
}

function tog(on: boolean, attr: string, label?: [string, string]) {
  const [yes, no] = label ?? ['On', 'Off'];
  return `<button type="button" class="tog ${on ? 'on' : 'off'}" ${attr} aria-pressed="${on}">${on ? yes : no}</button>`;
}

function sel(attr: string, options: [string | number, string][], value: string | number | null) {
  return `<select class="q" ${attr}>${options.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(value ?? '') ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
}

function render() {
  if (!view || !draft) return;
  const v = view, d = draft;
  const plan = v.shop.plan.charAt(0).toUpperCase() + v.shop.plan.slice(1);
  const activeSvc = d.services.filter((s) => s.active);
  const cols = `1.1fr ${activeSvc.map(() => '1fr').join(' ')} 0.9fr 0.8fr`;
  const used = v.texts.used;
  const total = v.texts.allowance;
  const out = used >= total + v.texts.topup;
  const pct = total ? Math.min(100, (used / total) * 100) : 100;
  const lastOpts: [string, string][] = [['', 'Finishes by closing']];
  for (let m = 10 * 60; m <= 21 * 60 + 45; m += 15) lastOpts.push([`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`]);

  app.innerHTML = `<main class="ad">
  <header class="ad-top">
    <div><div class="ad-kick">${esc(v.shop.name)} · ${esc(plan)}${v.shop.concept ? ' · Concept' : ''} · /s/${esc(v.shop.slug)}</div><h1 class="ad-title">The House Settings</h1></div>
    <div class="ad-actions">
      <a class="link quiet" href="/s/${esc(v.shop.slug)}/board">Open the board</a>
      <button type="button" class="signout" data-act="logout">Sign out</button>
      <button type="button" class="btn" data-act="save" ${dirty() && !saving ? '' : 'disabled'}>${saving ? 'Saving…' : dirty() ? 'Save' : 'Saved'}</button>
    </div>
  </header>
  ${error ? `<div class="banner" role="alert"><span>${esc(error)}</span><button type="button" class="link" data-act="dismiss">OK</button></div>` : ''}
  ${out ? `<div class="banner"><span>Your texts have run out for this month. The live page carries on; texts start again on the 1st, or as soon as you add more.</span><button type="button" class="btn sm" data-req="topup">Add 200 · £15</button></div>` : ''}
  <div class="grid">
    <section class="sec">
      <div class="sec-h"><span class="n">I.</span><span class="t">Identity</span></div>
      <div class="mark-row">
        <div class="mark">${v.shop.mark ? `<img src="${esc(v.shop.mark)}" alt="">` : esc(d.name.trim().charAt(0).toUpperCase() || v.shop.initial)}</div>
        <button type="button" class="btn line sm" data-act="mark">${v.shop.mark ? 'Replace mark' : 'Upload mark'}</button>
        ${v.shop.mark ? '<button type="button" class="link quiet" data-act="unmark">Use the letter</button>' : ''}
        <input type="file" id="mark-file" accept="image/png,image/svg+xml" class="hidden">
      </div>
      <div class="field"><label class="lbl" for="f-name">Shop name</label><input id="f-name" class="input" data-f="name" maxlength="60" value="${esc(d.name)}"></div>
      <div class="field"><label class="lbl" for="f-short">Name on texts (max 11)</label><input id="f-short" class="input" data-f="short" maxlength="11" placeholder="${esc(d.name.split(' ')[0].slice(0, 11))}" value="${esc(d.short)}"></div>
      <div class="lbl">House colour</div>
      <div class="swatches">${v.presets.map((c) => `<button type="button" class="sw${c.toUpperCase() === d.colour.toUpperCase() ? ' on' : ''}" style="background:${esc(c)}" data-colour="${esc(c)}" aria-label="Colour ${esc(c)}"></button>`).join('')}
        <input class="input hex${/^#[0-9a-f]{6}$/i.test(d.colour) ? '' : ' bad'}" data-f="colour" maxlength="7" aria-label="Custom colour (hex)" value="${esc(d.colour)}"></div>
      <div class="field"><label class="lbl" for="f-review">Google review link (optional)</label><input id="f-review" class="input" data-f="reviewUrl" type="url" placeholder="https://g.page/r/…" value="${esc(d.reviewUrl)}"></div>
      <div class="row"><span class="k">Your team are called</span>${sel('data-s="staff" aria-label="What your team are called"', STAFF_WORDS.map((w) => [w, cap(plural(w))]), d.staff)}</div>
      <div class="row"><span class="k">Their places are called</span>${sel('data-s="seat" aria-label="What their places are called"', SEAT_WORDS.map((w) => [w, cap(plural(w))]), d.seat)}</div>
      <p class="note">Clients see these words on their phone, the board and any screen.</p>
    </section>

    <section class="sec">
      <div class="sec-h"><span class="n">II.</span><span class="t">Hours</span><button type="button" class="link" data-panel="hours">Edit</button></div>
      ${hoursSummary(d.hours)}
      <div class="row"><span class="k">Closed days</span><span>${d.closures.length ? d.closures.slice(0, 2).map(dayLabel).join(', ') + (d.closures.length > 2 ? ` +${d.closures.length - 2}` : '') : 'None'}</span></div>
      <p class="note">The list closes itself when the last wait would run past closing.</p>
    </section>

    <section class="sec">
      <div class="sec-h"><span class="n">III.</span><span class="t">Texts</span></div>
      <div class="row"><span class="big">${used} <small>of ${total}</small></span><span class="muted" style="font-size:12px">this month</span></div>
      <div class="bar${out ? ' full' : ''}"><div style="width:${pct.toFixed(1)}%"></div></div>
      ${v.texts.topup ? `<div class="row"><span class="k">Extra texts (don't reset)</span><span>${v.texts.topup}</span></div>` : ''}
      <p class="note">One text per guest. If they run out, the live page carries on.</p>
      <div class="btns"><button type="button" class="btn sm flex" data-req="topup">Add 200 · £15</button>${v.shop.plan === 'pro' ? '' : '<button type="button" class="btn line sm flex" data-req="pro">Move to Pro</button>'}</div>
    </section>

    <section class="sec span2">
      <div class="sec-h"><span class="n">IV.</span><span class="t">${d.staff === 'barber' ? 'Chairs' : esc(cap(plural(d.staff)))} &amp; services</span><button type="button" class="link" data-panel="addBarber">Add ${esc(aWord(d.staff))}</button></div>
      <div class="tbl" style="--cols:${cols}">
        <div class="tbl-row tbl-head"><span>${esc(cap(d.staff))}</span>${activeSvc.map((s) => `<span>${esc(s.name)}</span>`).join('')}<span>Bookings</span><span>Today</span></div>
        ${d.barbers.map((b) => {
          const vb = v.barbers.find((x) => x.id === b.id);
          const cells = activeSvc.map((s) => {
            const does = !b.services || b.services.includes(s.id);
            if (!does) return '<span class="not">Not offered</span>';
            const learned = vb?.averages[s.id];
            return learned != null
              ? `<span class="cell-svc"><button type="button" class="avg learned" data-reset="${esc(b.id)}|${esc(s.id)}" title="Learned from Finished taps. Tap to reset.">${learned} min</button></span>`
              : `<span class="cell-svc">${s.minutes} min</span>`;
          }).join('');
          const today = !b.active ? 'Removed' : vb?.today ?? 'Working';
          return `<div class="tbl-row${b.active ? '' : ' off'}"><button type="button" class="nm" data-panel="barber" data-id="${esc(b.id)}">${esc(b.name)}</button>${cells}
            <span>${b.takesBookings ? 'Takes bookings' : '<span class="st-muted">No bookings</span>'}</span><span class="${today === 'Working' ? 'st-ok' : 'st-muted'}">${esc(today)}</span></div>`;
        }).join('')}
      </div>
      <p class="note" style="padding-top:4px">Averages learn from every Finished tap. ${esc(cap(aWord(d.staff)))} is only offered for the services ticked here, in the line and for bookings. Tap a name to edit; tap a learned time to reset it.</p>
      <div class="adders"><button type="button" class="link" data-panel="services">Edit services</button></div>
    </section>

    <section class="sec">
      <div class="sec-h"><span class="n">V.</span><span class="t">Bookings</span></div>
      <div class="row"><span class="k">Bookings</span>${tog(d.bookingsOn, 'data-t="bookingsOn"')}</div>
      <div class="row"><span class="k">First free on the join page</span>${tog(d.firstFreeOn, 'data-t="firstFreeOn"')}</div>
      <div class="row"><span class="k">Book ahead</span>${sel('data-s="bookDaysAhead"', [[7, '7 days'], [14, '14 days'], [28, '28 days']], d.bookDaysAhead)}</div>
      <div class="row"><span class="k">Minimum notice</span>${sel('data-s="bookNoticeMinutes"', [[0, 'None'], [15, '15 min'], [30, '30 min'], [60, '1 hour'], [120, '2 hours']], d.bookNoticeMinutes)}</div>
      <div class="row"><span class="k">Last booking</span>${sel('data-s="lastBooking"', lastOpts, d.lastBooking)}</div>
      <p class="note">Bookings hold their time. Walk-ins are fitted around them, so every wait is real.</p>
    </section>

    <section class="sec">
      <div class="sec-h"><span class="n">VI.</span><span class="t">Guest data</span></div>
      <div class="row"><span class="k">Numbers deleted after</span><span>30 days</span></div>
      <div class="row"><span class="k">Promotional texts</span><span>Never</span></div>
      <div class="row"><span class="k">Texts per guest</span><span>One</span></div>
      <div class="row"><span class="k">Privacy notice</span><a href="/s/${esc(v.shop.slug)}/privacy" target="_blank" rel="noopener">Always on</a></div>
      <p class="note">Review requests appear on screen after the cut, never by text.</p>
    </section>

    <section class="sec">
      <div class="sec-h"><span class="n">VII.</span><span class="t">Screens</span><button type="button" class="link" data-panel="screen">Add a screen</button></div>
      ${v.screens.length ? v.screens.map((s) => `<div class="row"><span class="k">${esc(s.name)}</span><span>${s.pending ? 'Pairing…' : s.lastSeenAt ? (v.now - s.lastSeenAt < 5 * 60_000 ? 'On now' : 'Last seen ' + t12(s.lastSeenAt, v.tz)) : 'Paired'} · <button type="button" class="link quiet" data-rmscreen="${esc(s.id)}">Remove</button></span></div>`).join('') : '<div class="row"><span class="k">No screens yet</span></div>'}
      <div class="row"><span class="k">Backup screen link</span><span><button type="button" class="link" data-act="copy">Copy</button> · <button type="button" class="link" data-act="rotate">Rotate</button></span></div>
      <p class="note">Optional. A TV, a tablet or an old phone by the door: open ${esc(v.shop.tvUrl.replace(/^https?:\/\//, ''))} on it and type its code here or on the board. No screen? The printed poster does the same job.</p>
    </section>

    <section class="sec">
      <div class="sec-h"><span class="n">VIII.</span><span class="t">Board &amp; print</span></div>
      <div class="row"><span class="k">Board PIN</span><button type="button" class="link" data-panel="pin">Change</button></div>
      <div class="row"><span class="k">Hold a called place for</span>${sel('data-s="holdMinutes"', [[5, '5 min'], [10, '10 min'], [15, '15 min']], d.holdMinutes)}</div>
      <div class="row"><span class="k">Poster and cards</span><a href="/s/${esc(v.shop.slug)}/print" target="_blank" rel="noopener">Open to print</a></div>
      <div class="row"><span class="k">Shop QR code</span><span><a href="/api/s/${esc(v.shop.slug)}/qr.svg?src=print&amp;download=1" download>SVG</a> · <a href="/api/s/${esc(v.shop.slug)}/qr.png?download=1" download>PNG</a></span></div>
      <p class="note">The QR opens the join page: clients see the wait before they join, with Book a time one tap away. The poster goes on the door or in the window; the cards go on the desks.</p>
    </section>
  </div>
  <p class="note">Signed in as ${esc(v.owner.email)}. Guest link: <a href="${esc(v.shop.joinUrl)}" target="_blank" rel="noopener">${esc(v.shop.joinUrl.replace(/^https?:\/\//, ''))}</a></p>
</main>`;
  drawPanel();
}

/** Only the Save button changes as you type, so typing never loses focus. */
function refreshSave() {
  const b = $('[data-act="save"]') as HTMLButtonElement | null;
  if (!b) return;
  b.disabled = !dirty() || saving;
  b.textContent = saving ? 'Saving…' : dirty() ? 'Save' : 'Saved';
}

// ── Side panels ──
function panelHtml(p: Panel): { title: string; html: string } {
  const v = view as View, d = draft as Draft;
  if (p.kind === 'barber') {
    const b = d.barbers.find((x) => x.id === p.id);
    if (!b) return { title: esc(cap(d.staff)), html: '' };
    const days = 'MTWTFSS'.split('').map((ch, i) => `<button type="button" class="day${b.workingDays[i] === '1' ? ' on' : ''}" data-bday="${i}" aria-pressed="${b.workingDays[i] === '1'}">${ch}</button>`).join('');
    const svc = d.services.filter((s) => s.active).map((s) => {
      const on = !b.services || b.services.includes(s.id);
      return `<button type="button" class="tick${on ? ' on' : ''}" data-bsvc="${esc(s.id)}"><span>${esc(s.name)}</span><span class="box">${on ? '✓' : ''}</span></button>`;
    }).join('');
    return {
      title: esc(b.name || cap(d.staff)),
      html: `<div class="field"><label class="lbl" for="b-name">Name</label><input id="b-name" class="input" data-bf="name" maxlength="30" value="${esc(b.name)}"></div>
        <div class="field"><label class="lbl" for="b-chair">${esc(cap(d.seat))} number</label><input id="b-chair" class="input" data-bf="chair" type="number" inputmode="numeric" min="1" max="30" value="${b.chair}"></div>
        <div class="lbl">Works on</div><div class="days">${days}</div>
        <div class="row"><span class="k">Takes bookings</span>${tog(b.takesBookings, 'data-bt="takesBookings"')}</div>
        <div class="lbl">Services they do</div><div class="ticks">${svc}</div>
        <p class="note">Changes are kept here until you press Save.</p>
        <div class="btns go">${b.active ? `<button type="button" class="btn line sm danger flex" data-bt="active">Remove ${esc(d.staff)}</button>` : '<button type="button" class="btn line sm flex" data-bt="active">Bring back</button>'}<button type="button" class="btn sm flex" data-close="1">Done</button></div>`
    };
  }
  if (p.kind === 'addBarber') {
    return {
      title: `Add ${aWord(d.staff)}`,
      html: `<div class="field"><label class="lbl" for="nb">Name</label><input id="nb" class="input" data-pf="newBarber" maxlength="30" value="${esc(pf.newBarber)}"></div>
        ${pf.err ? `<p class="err">${esc(pf.err)}</p>` : ''}
        <p class="note">They start on the next free ${esc(d.seat)}, working Monday to Saturday, doing every service and taking bookings. Change any of that after.</p>
        <button type="button" class="btn go" data-go="addBarber">Add ${esc(d.staff)}</button>`
    };
  }
  if (p.kind === 'hours') {
    const rows = d.hours.map((h) => `<div class="hrow"><span class="mono">${DAY3[h.weekday]}</span><div class="times">
        ${tog(!!h.opens, `data-hopen="${h.weekday}"`, ['Open', 'Closed'])}
        ${h.opens ? `<input type="time" step="900" data-hfrom="${h.weekday}" value="${esc(h.opens)}" aria-label="${DAY[h.weekday]} opens"><span class="muted">–</span><input type="time" step="900" data-hto="${h.weekday}" value="${esc(h.closes)}" aria-label="${DAY[h.weekday]} closes">` : ''}
      </div></div>`).join('');
    return {
      title: 'Hours',
      html: `<div>${rows}</div>
        <div class="lbl" style="margin-top:8px">Closed days (holidays)</div>
        <div class="chips">${d.closures.map((c) => `<span class="chip">${esc(dayLabel(c))}<button type="button" data-unclose="${esc(c)}" aria-label="Remove">×</button></span>`).join('') || '<span class="note">None coming up.</span>'}</div>
        <div class="svc-edit" style="grid-template-columns:1fr auto"><input class="input" type="date" data-pf="closure" min="${esc(v.today)}" value="${esc(pf.closure)}" style="color-scheme:dark"><button type="button" class="btn line sm" data-go="close">Add</button></div>
        <p class="note">Bookings can't be made on closed days. Changes are kept here until you press Save.</p>
        <button type="button" class="btn go" data-close="1">Done</button>`
    };
  }
  if (p.kind === 'services') {
    const rows = d.services.map((s, i) => `<div class="svc-edit"><input class="input" data-sf="name" data-i="${i}" maxlength="30" value="${esc(s.name)}" ${s.active ? '' : 'disabled'}>
        <input class="input" data-sf="minutes" data-i="${i}" type="number" inputmode="numeric" min="5" max="240" value="${s.minutes}" aria-label="Minutes" ${s.active ? '' : 'disabled'}>
        <button type="button" class="link${s.active ? ' quiet' : ''}" data-sact="${i}">${s.active ? 'Remove' : 'Bring back'}</button></div>`).join('');
    return {
      title: 'Services',
      html: `<div class="lbl">Name · usual minutes</div>${rows}
        <div class="lbl" style="margin-top:10px">Add a service</div>
        <div class="svc-edit"><input class="input" data-pf="svcName" maxlength="30" placeholder="Kids cut" value="${esc(pf.svcName)}"><input class="input" data-pf="svcMin" type="number" min="5" max="240" value="${esc(pf.svcMin)}" aria-label="Minutes"><button type="button" class="btn line sm" data-go="addService">Add</button></div>
        ${pf.err ? `<p class="err">${esc(pf.err)}</p>` : ''}
        <p class="note">The usual time is used until each ${esc(d.staff)}'s own average is learned. Changes are kept here until you press Save.</p>
        <button type="button" class="btn go" data-close="1">Done</button>`
    };
  }
  if (p.kind === 'screen') {
    return {
      title: 'Add a screen',
      html: `<p class="note">On the TV, tablet or phone, open ${esc(v.shop.tvUrl.replace(/^https?:\/\//, ''))} in its browser. Type the code it shows.</p>
        <div class="field"><label class="lbl" for="tv-code">Code on the screen</label><input id="tv-code" class="input code" data-pf="code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="9" placeholder="K7P 2QD" value="${esc(pf.code)}"></div>
        <div class="field"><label class="lbl" for="tv-name">Name this screen</label><input id="tv-name" class="input" data-pf="name" maxlength="30" placeholder="Front window" value="${esc(pf.name)}"></div>
        ${pf.err ? `<p class="err">${esc(pf.err)}</p>` : ''}
        <p class="note go">The screen switches over within a few seconds and stays paired after it's switched off.</p>
        <button type="button" class="btn" data-go="pair">Pair screen</button>`
    };
  }
  if (p.kind === 'pin') {
    return {
      title: 'Board PIN',
      html: `<div class="field"><label class="lbl" for="pin1">New PIN (6 numbers)</label><input id="pin1" class="input code" data-pf="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" value="${esc(pf.pin)}"></div>
        <div class="field"><label class="lbl" for="pin2">Type it again</label><input id="pin2" class="input code" data-pf="pin2" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" value="${esc(pf.pin2)}"></div>
        ${pf.err ? `<p class="err">${esc(pf.err)}</p>` : ''}
        <p class="note go">Every board device signs out and needs the new PIN.</p>
        <button type="button" class="btn" data-go="pin">Change PIN</button>`
    };
  }
  return {
    title: esc(p.title),
    html: `<p class="note" style="font-size:15px;color:var(--text-2)">${esc(p.body)}</p>
      <div class="btns go"><button type="button" class="btn line sm flex" data-close="1">Keep it</button><button type="button" class="btn sm flex" data-go="confirm">${esc(p.act)}</button></div>`
  };
}

function drawPanel() {
  document.querySelector('.side-back')?.remove();
  if (!panel || !view) return;
  const { title, html } = panelHtml(panel);
  const back = document.createElement('div');
  back.className = 'side-back';
  back.innerHTML = `<aside class="side" role="dialog" aria-modal="true" aria-label="${title}"><div class="side-head"><span class="serif">${title}</span><button type="button" class="side-x" data-close="1" aria-label="Close">×</button></div>${html}</aside>`;
  document.body.appendChild(back);
}

function openPanel(p: Panel) {
  panel = p;
  pf.err = '';
  if (p.kind === 'screen') { pf.code = ''; pf.name = ''; }
  if (p.kind === 'pin') { pf.pin = ''; pf.pin2 = ''; }
  if (p.kind === 'addBarber') pf.newBarber = '';
  render();
  (document.querySelector('.side input:not([disabled])') as HTMLInputElement | null)?.focus();
}
function closePanel() { panel = null; render(); }

// ── Actions ──
type Res = { ok?: boolean; toast?: string; view?: View; message?: string; contact?: string | null; screens?: Screen[]; field?: string };

async function act(path: string, body: unknown = {}): Promise<Res | null> {
  const r = await api<Res>(path, body);
  if (r.status === 401) { showLogin('Your session ended. Sign in again.'); return null; }
  if (r.data.view) takeView(r.data.view);
  if (!r.ok) { pf.err = r.data.message ?? 'Something went wrong. Try again.'; render(); return null; }
  if (r.data.toast) toast(r.data.toast);
  return r.data;
}

async function save() {
  if (!draft || saving) return;
  saving = true; error = ''; refreshSave();
  const r = await api<Res>('/api/owner/settings', draft);
  saving = false;
  if (r.status === 401) return showLogin('Your session ended. Sign in again. Your changes were not saved.');
  if (!r.ok) { error = r.data.message ?? 'Something went wrong. Try again.'; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  takeView(r.data.view as View);
  draft = toDraft(r.data.view as View);
  render();
  toast(r.data.toast ?? 'Saved.');
}

async function sendScreen(method: string, path: string) {
  try {
    const r = await fetch(path, { method, headers: { accept: 'application/json' }, credentials: 'same-origin' });
    return (await r.json().catch(() => ({}))) as Res;
  } catch { return { message: "Can't reach Chairline right now." } as Res; }
}

app.addEventListener('click', onClick);
document.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('.side-back')) onClick(e); });

async function onClick(e: Event) {
  const t = e.target as HTMLElement;
  if (!view || !draft) return;
  const d = draft;
  if (t.classList.contains('side-back') || t.closest('[data-close]')) { closePanel(); return; }
  const el = (a: string) => t.closest(`[${a}]`) as HTMLElement | null;
  let x: HTMLElement | null;
  if ((x = el('data-act'))) {
    const a = x.dataset.act;
    if (a === 'save') return save();
    if (a === 'dismiss') { error = ''; return render(); }
    if (a === 'logout') {
      if (dirty() && !confirm('You have unsaved changes. Sign out anyway?')) return;
      await api('/api/owner/logout', {}); return showLogin();
    }
    if (a === 'mark') return ($('#mark-file') as HTMLInputElement).click();
    if (a === 'unmark') { await act('/api/owner/mark', { remove: true }); return render(); }
    if (a === 'copy') {
      try { await navigator.clipboard.writeText(view.shop.backupTvUrl); toast('Backup screen link copied. Open it on the screen and bookmark it.'); }
      catch { window.prompt('Backup TV link (keep it private):', view.shop.backupTvUrl); }
      return;
    }
    if (a === 'rotate') {
      return openPanel({ kind: 'confirm', title: 'Make a new backup link?', body: 'Any screen using the old backup link stops showing the shop until you open the new one on it. Paired screens are not affected.', act: 'Make new link', run: async () => { await act('/api/owner/display-key', {}); } });
    }
  }
  if ((x = el('data-panel'))) {
    const k = x.dataset.panel as Panel['kind'];
    if (k === 'barber') return openPanel({ kind: 'barber', id: x.dataset.id as string });
    return openPanel({ kind: k } as Panel);
  }
  if ((x = el('data-req'))) {
    const r = await act('/api/owner/request', { kind: x.dataset.req });
    if (r?.contact) window.open(r.contact, '_blank', 'noopener');
    return;
  }
  if ((x = el('data-colour'))) { d.colour = x.dataset.colour as string; return render(); }
  if ((x = el('data-t'))) { const k = x.dataset.t as 'bookingsOn' | 'firstFreeOn'; d[k] = !d[k]; return render(); }
  if ((x = el('data-reset'))) {
    const [barberId, serviceId] = (x.dataset.reset as string).split('|');
    const b = view.barbers.find((y) => y.id === barberId);
    const s = view.services.find((y) => y.id === serviceId);
    return openPanel({ kind: 'confirm', title: `Reset ${b?.name ?? ''}'s ${s?.name.toLowerCase() ?? ''}?`, body: `Go back to the usual ${s?.minutes ?? ''} minutes. It learns again from the next Finished tap.`, act: 'Reset', run: async () => { await act('/api/owner/averages/reset', { barberId, serviceId }); } });
  }
  if ((x = el('data-rmscreen'))) {
    const id = x.dataset.rmscreen as string;
    const r = await sendScreen('DELETE', `/api/s/${encodeURIComponent(view.shop.slug)}/board/screens/${encodeURIComponent(id)}`);
    if (r.screens) view.screens = r.screens;
    toast(r.toast ?? r.message ?? 'Something went wrong.');
    return render();
  }
  // Panel controls
  const b = panel?.kind === 'barber' ? d.barbers.find((y) => y.id === (panel as { id: string }).id) : null;
  if (b && (x = el('data-bday'))) {
    const i = Number(x.dataset.bday);
    b.workingDays = b.workingDays.slice(0, i) + (b.workingDays[i] === '1' ? '0' : '1') + b.workingDays.slice(i + 1);
    return render();
  }
  if (b && (x = el('data-bsvc'))) {
    const id = x.dataset.bsvc as string;
    const all = d.services.filter((s) => s.active).map((s) => s.id);
    const cur = b.services ?? all;
    const next = cur.includes(id) ? cur.filter((s) => s !== id) : [...cur, id];
    b.services = all.every((s) => next.includes(s)) ? null : next;
    return render();
  }
  if (b && (x = el('data-bt'))) { const k = x.dataset.bt as 'takesBookings' | 'active'; b[k] = !b[k]; return render(); }
  if ((x = el('data-hopen'))) {
    const h = d.hours.find((y) => y.weekday === Number(x?.dataset.hopen));
    if (h) { if (h.opens) { h.opens = null; h.closes = null; } else { h.opens = '09:00'; h.closes = '18:00'; } }
    return render();
  }
  if ((x = el('data-unclose'))) { d.closures = d.closures.filter((c) => c !== x?.dataset.unclose); return render(); }
  if ((x = el('data-sact'))) { const s = d.services[Number(x.dataset.sact)]; s.active = !s.active; return render(); }
  if ((x = el('data-go'))) {
    const g = x.dataset.go;
    if (g === 'confirm' && panel?.kind === 'confirm') { const run = panel.run; panel = null; await run(); return render(); }
    if (g === 'close') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(pf.closure)) { pf.err = 'Pick a date.'; return render(); }
      if (!d.closures.includes(pf.closure)) d.closures = [...d.closures, pf.closure].sort();
      pf.closure = ''; return render();
    }
    if (g === 'addBarber') {
      const r = await act('/api/owner/barbers', { name: pf.newBarber.trim() });
      if (r?.view) { const nb = r.view.barbers.find((y) => !view?.barbers.some((z) => z.id === y.id) || y.name === pf.newBarber.trim()); panel = nb ? { kind: 'barber', id: nb.id } : null; }
      return render();
    }
    if (g === 'addService') {
      const r = await act('/api/owner/services', { name: pf.svcName.trim(), minutes: Number(pf.svcMin) });
      if (r) { pf.svcName = ''; pf.err = ''; }
      return render();
    }
    if (g === 'pin') {
      if (!/^\d{6}$/.test(pf.pin)) { pf.err = 'The PIN is 6 numbers.'; return render(); }
      if (pf.pin !== pf.pin2) { pf.err = "The two PINs don't match."; return render(); }
      const r = await act('/api/owner/pin', { pin: pf.pin });
      if (r) { panel = null; pf.pin = pf.pin2 = ''; }
      return render();
    }
    if (g === 'pair') {
      const code = pf.code.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (code.length !== 6) { pf.err = 'Enter the 6-character code on the screen.'; return render(); }
      const r = await api<Res>(`/api/s/${encodeURIComponent(view.shop.slug)}/board/screens/claim`, { code, name: pf.name.trim() });
      if (!r.ok) { pf.err = r.data.message ?? 'Something went wrong.'; return render(); }
      if (r.data.screens) view.screens = r.data.screens;
      panel = null; toast(r.data.toast ?? 'Paired. Look at the screen.');
      setTimeout(refreshScreens, 5000);
      return render();
    }
  }
}

async function refreshScreens() {
  if (!view) return;
  const r = await api<{ screens: Screen[] }>(`/api/s/${encodeURIComponent(view.shop.slug)}/board/screens`);
  if (r.ok && view) { view.screens = r.data.screens; if (!panel) render(); }
}

function onInput(e: Event) {
  const t = e.target as HTMLInputElement;
  if (!draft) return;
  const d = draft;
  if (t.dataset.f) {
    const k = t.dataset.f as 'name' | 'short' | 'colour' | 'reviewUrl';
    d[k] = k === 'colour' ? t.value.trim().toUpperCase() : t.value;
    if (k === 'colour') { t.classList.toggle('bad', !/^#[0-9A-F]{6}$/.test(d.colour)); document.querySelectorAll('.sw').forEach((s) => s.classList.toggle('on', (s as HTMLElement).dataset.colour?.toUpperCase() === d.colour)); }
    if (k === 'name') { const m = $('.mark'); if (m && !view?.shop.mark) m.textContent = t.value.trim().charAt(0).toUpperCase(); }
    return refreshSave();
  }
  if (t.dataset.pf) { (pf as Record<string, string>)[t.dataset.pf] = t.value; if (pf.err) { pf.err = ''; const er = $('.side .err'); if (er) er.remove(); } return; }
  const b = panel?.kind === 'barber' ? d.barbers.find((y) => y.id === (panel as { id: string }).id) : null;
  if (b && t.dataset.bf === 'name') { b.name = t.value; const h = $('.side-head .serif'); if (h) h.textContent = t.value || cap(d.staff); return refreshSave(); }
  if (b && t.dataset.bf === 'chair') { b.chair = Number(t.value); return refreshSave(); }
  if (t.dataset.hfrom || t.dataset.hto) {
    const h = d.hours.find((y) => y.weekday === Number(t.dataset.hfrom ?? t.dataset.hto));
    if (h) { if (t.dataset.hfrom) h.opens = t.value || h.opens; else h.closes = t.value || h.closes; }
    return refreshSave();
  }
  if (t.dataset.sf) {
    const s = d.services[Number(t.dataset.i)];
    if (t.dataset.sf === 'name') s.name = t.value; else s.minutes = Number(t.value);
    return refreshSave();
  }
}
document.addEventListener('input', onInput);

document.addEventListener('change', async (e) => {
  const t = e.target as HTMLInputElement | HTMLSelectElement;
  if (!draft) return;
  if (t.dataset.s) {
    const k = t.dataset.s;
    if (k === 'staff' || k === 'seat') { draft[k] = t.value; render(); return refreshSave(); }
    if (k === 'lastBooking') draft.lastBooking = t.value || null;
    else if (k === 'bookDaysAhead' || k === 'bookNoticeMinutes' || k === 'holdMinutes') draft[k] = Number(t.value);
    return refreshSave();
  }
  if (t.id === 'mark-file') {
    const file = (t as HTMLInputElement).files?.[0];
    if (!file) return;
    if (file.size > 500 * 1024) { toast('That file is over 500 KB. Try a smaller one.'); return; }
    if (!/^image\/(png|svg\+xml)$/.test(file.type)) { toast('Upload a PNG or SVG file.'); return; }
    const dataUrl = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(file); });
    const r = await act('/api/owner/mark', { dataUrl });
    if (!r && pf.err) { toast(pf.err); pf.err = ''; }
    render();
  }
});

document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panel) closePanel(); });
window.addEventListener('beforeunload', (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });

load();
