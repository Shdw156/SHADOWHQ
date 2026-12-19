// Poster and cards (/s/{shop}/print): what a salon puts up so clients can see the wait and take a place,
// with or without a screen. Page 1 is the A4 door or window poster; page 2 is four A6 desk cards to cut out.
// Based on design/Card. Everything on it is public (it's the join link), so it needs no login.
// Printed on white, with the salon's accent darkened for paper (accentBone).
import { $, api, esc, pathParts } from './_common.ts';
import type { ShopHead } from './_common.ts';

const slug = pathParts()[1] ?? '';
const app = $('#app') as HTMLElement;

function mark(s: ShopHead, cls: string): string {
  const inner = s.mark ? `<img src="${esc(s.mark)}" alt="">` : esc(s.initial);
  return `<div class="pk-mark ${cls}"><div>${inner}</div></div>`;
}

const STEPS = ['Scan the code', 'Add your name', 'Come back when we text'];
const steps = () => `<div class="pk-steps">${STEPS.map((x, i) => `<div><span class="n">${['i.', 'ii.', 'iii.'][i]}</span><span>${x}</span></div>`).join('')}</div>`;

function poster(s: ShopHead, qr: string, link: string): string {
  return `<div class="pk-frame"><div class="pk-in poster">
    ${mark(s, 'lg')}
    <div class="pk-name">${esc(s.name)}</div>
    <div class="pk-h">See the wait.</div>
    <div class="pk-sub">Take your place from anywhere.</div>
    <img class="pk-qr" src="${esc(qr)}" alt="QR code to join the line at ${esc(s.name)}">
    <div class="pk-cue">Point your phone camera here</div>
    ${steps()}
    ${s.bookingsOn ? '<div class="pk-note">Want a set time? Scan, then tap Book a time.</div>' : ''}
    <div class="pk-foot">No app · No account · ${esc(link)}${s.concept ? ' · Concept demo' : ''}</div>
  </div></div>`;
}

function card(s: ShopHead, qr: string): string {
  return `<div class="pk-card"><div class="pk-frame"><div class="pk-in">
    ${mark(s, '')}
    <div class="pk-name">${esc(s.name)}</div>
    <div class="pk-h">${s.staff === 'barber' ? 'Skip the bench.' : 'Skip the wait.'}</div>
    <div class="pk-sub">Take your place from anywhere.</div>
    <img class="pk-qr" src="${esc(qr)}" alt="QR code to join the line at ${esc(s.name)}">
    ${steps()}
    <div class="pk-foot">No app · No account · Chairline</div>
  </div></div></div>`;
}

/** On screen the A4 sheets shrink to fit the window (a phone too); printing always uses the real size. */
function fitSheets() {
  const w = document.documentElement.clientWidth;
  const z = Math.min(1, (w - 32) / 794);
  document.documentElement.style.setProperty('--z', z.toFixed(3));
}

async function main() {
  const r = await api<{ shop: ShopHead }>(`/api/s/${encodeURIComponent(slug)}/public`);
  if (!r.ok || !r.data.shop) {
    app.innerHTML = `<main class="pk-msg"><h1>This salon link isn't right.</h1><p>Open Poster and cards from owner settings.</p></main>`;
    return;
  }
  const s = r.data.shop;
  document.documentElement.style.setProperty('--accent', s.accentBone);
  document.title = `${s.name} · Poster and cards`;
  const qr = `/api/s/${encodeURIComponent(s.slug)}/qr.svg?src=print`;
  const link = `${location.host}/s/${s.slug}`;
  app.innerHTML = `<header class="pk-bar">
      <div><div class="pk-t">Poster and cards</div>
        <p>Print on A4 at 100% (“Actual size”). Page 1 goes on the door or in the window, where people can scan it from outside. Page 2 is four cards for the ${esc(s.seat)}s and the counter: cut along the dashed lines.</p></div>
      <button type="button" class="pk-btn" id="pk-print" disabled>Print</button>
    </header>
    <div class="sheets">
      <section class="sheet">${poster(s, qr, link)}</section>
      <section class="sheet pk-cards">${card(s, qr).repeat(4)}</section>
    </div>`;
  fitSheets();
  window.addEventListener('resize', fitSheets);
  const btn = $('#pk-print') as HTMLButtonElement;
  btn.addEventListener('click', () => window.print());
  // Print only once the fonts are in, or the first print comes out in a fallback font.
  await document.fonts.ready;
  btn.disabled = false;
}

main();
