// Records the real app on three screens at once (client phone, staff board phone, TV) with CDP screencasts.
// Writes frames + timings to ./cap/ for compose.html.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const st = require('./state.json');
const BASE = 'http://127.0.0.1:8787';
const DIR = __dirname + '/cap';
fs.rmSync(DIR, { recursive: true, force: true });
for (const d of ['g', 'b', 'tv']) fs.mkdirSync(`${DIR}/${d}`, { recursive: true });
let T0 = 0;
const now = () => Date.now() - T0;
const marks = {}, taps = [];
const mark = (k) => { marks[k] = now(); console.log('mark', k, marks[k]); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cast(page, name, maxWidth, maxHeight) {
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', (f) => {
    const t = f.metadata && f.metadata.timestamp ? f.metadata.timestamp * 1000 - T0 : now();
    const file = `${name}/${String(frames.length).padStart(5, '0')}.jpg`;
    fs.writeFileSync(`${DIR}/${file}`, Buffer.from(f.data, 'base64'));
    frames.push([t, file]);
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth, maxHeight, everyNthFrame: 1 });
  return { frames, stop: () => cdp.send('Page.stopScreencast').catch(() => {}) };
}
async function tap(dev, page, loc) {
  await loc.scrollIntoViewIfNeeded();
  const b = await loc.boundingBox();
  taps.push([dev, now(), b.x + b.width / 2, b.y + b.height / 2]);
  await sleep(140);
  await loc.click();
}
const refresh = (p) => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
let gLast = 0; const gStates = [];
// The ticket page may only ask once every 5 s (the server says "slow down" otherwise), so wait for that.
async function refreshG(g) { const w = gLast + 5200 - now(); if (w > 0) await sleep(w); await refresh(g); }
const smooth = (p, y) => p.evaluate((y) => window.scrollTo({ top: y, behavior: 'smooth' }), y);

(async () => {
  // Real pixel density in the recording: the window itself is a 390×844 phone at 3.6×, and the TV is 1600×900 at 1.2×.
  // Each phone gets its own browser, so the two screencasts don't share one renderer and drop frames.
  const phoneArgs = { args: ['--window-size=390,844', '--force-device-scale-factor=3.6'] };
  const browser = await chromium.launch(phoneArgs), boardBrowser = await chromium.launch(phoneArgs);
  const tvBrowser = await chromium.launch({ args: ['--window-size=1600,900', '--force-device-scale-factor=1.2'] });
  const ua = devices['iPhone 13'].userAgent;
  const errs = [];
  const g = await (await browser.newContext({ viewport: null, userAgent: ua })).newPage();
  const b = await (await boardBrowser.newContext({ viewport: null, userAgent: ua })).newPage();
  const tv = await (await tvBrowser.newContext({ viewport: null })).newPage();
  for (const [n, p] of [['g', g], ['b', b], ['tv', tv]]) {
    p.on('pageerror', (e) => errs.push(n + ': ' + e.message));
    // Keep the page drawing every frame, so the screencast never lags behind a change.
    await p.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
      const k = document.createElement('div');
      k.style.cssText = 'position:fixed;right:0;bottom:0;width:2px;height:2px;background:#000;opacity:.02;z-index:2147483647;pointer-events:none';
      document.body.appendChild(k);
      let i = 0; (function f() { k.style.opacity = (i++ % 2 ? '.02' : '.03'); requestAnimationFrame(f); })();
    }));
  }

  g.on('request', (r) => { if (r.url().includes('/api/t/')) gLast = now(); });
  g.on('response', async (r) => {
    if (!r.url().includes('/api/t/') || r.status() !== 200) return;
    try { const j = await r.json(); gStates.push([now(), j.ticket.status, j.ticket.position]); } catch {}
  });
  await tv.clock.install();
  await tv.goto(st.tvUrl.replace(/^https?:\/\/[^/]+/, BASE));
  await b.goto(BASE + '/s/yoursalon/board');
  await b.fill('#pin', st.pin); await b.keyboard.press('Enter');
  await g.goto(BASE + '/s/yoursalon');
  await sleep(2500);
  T0 = Date.now();
  const cg = await cast(g, 'g', 1500, 3200), cb = await cast(b, 'b', 1500, 3200), ct = await cast(tv, 'tv', 1920, 1080);
  await sleep(2500); mark('start');

  // 1. She joins
  await smooth(g, 400); await sleep(900);
  const nameIn = g.getByPlaceholder('First name');
  await tap('g', g, nameIn); await sleep(300);
  await nameIn.pressSequentially('Priya', { delay: 130 }); await sleep(250);
  const phoneIn = g.getByPlaceholder('07…').or(g.getByPlaceholder('07...')).first();
  await tap('g', g, phoneIn); await sleep(250);
  await phoneIn.pressSequentially('07700 900123', { delay: 75 }); await sleep(500);
  await g.evaluate(() => document.activeElement && document.activeElement.blur());
  await sleep(400);
  mark('join');
  await tap('g', g, g.getByRole('button', { name: 'Take my place' }));
  await g.waitForURL(/\/t\//); await sleep(2200);
  mark('joined');

  // 2. The board and the screen update by themselves
  await refresh(b); await tv.clock.fastForward(10_000);
  await sleep(700);
  const lineY = await b.evaluate(() => document.body.scrollHeight - innerHeight);
  await smooth(b, lineY); await sleep(2300);
  mark('seen');
  await smooth(b, 0); await sleep(1000);

  // 3. Desk 1 finishes: Finished, Call Hannah, Seat. Everyone moves up.
  const [mia, leah, jade] = st.techs.map((t) => t.id);
  const cycle = async (id) => {
    await tap('b', b, b.locator(`[data-finish="${id}"]`)); await sleep(1300);
    await tap('b', b, b.locator(`[data-call][data-chair="${id}"]`)); await sleep(1100);
    await tap('b', b, b.locator(`.cb[data-seat][data-chair="${id}"]`)); await sleep(500);
    await tv.clock.fastForward(10_000); await refreshG(g);
  };
  mark('cycle1');
  await cycle(mia); await sleep(1800);
  mark('afterHannah');
  await sleep(1800);
  mark('cycle2');
  await cycle(leah); await sleep(2000);
  mark('afterAma');
  // 4. Her turn: Jade finishes, Call Priya
  const y3 = await b.evaluate((id) => { const e = document.querySelector(`[data-finish="${id}"]`); return e.getBoundingClientRect().top + scrollY - 330; }, jade);
  await smooth(b, y3); await sleep(900);
  await tap('b', b, b.locator(`[data-finish="${jade}"]`)); await sleep(1300);
  mark('callPriya');
  await tap('b', b, b.locator(`[data-call][data-chair="${jade}"]`)); await sleep(400);
  await tv.clock.fastForward(10_000); await refreshG(g);
  await sleep(3200);
  mark('seatPriya');
  await tap('b', b, b.locator(`.cb[data-seat][data-chair="${jade}"]`)); await sleep(600);
  await tv.clock.fastForward(10_000); await refreshG(g);
  await sleep(2500);
  mark('end');
  await cg.stop(); await cb.stop(); await ct.stop();
  const ticket = await g.evaluate(() => location.pathname);
  const tl = { marks, taps, gStates, frames: { g: cg.frames, b: cb.frames, tv: ct.frames }, ticket };
  fs.writeFileSync(`${DIR}/timeline.json`, JSON.stringify(tl, null, 1));
  fs.writeFileSync(`${DIR}/timeline.js`, 'window.TLDATA=' + JSON.stringify(tl) + ';');   // compose.html reads this (works from file://)
  console.log('frames', cg.frames.length, cb.frames.length, ct.frames.length, 'errors', errs);
  await browser.close(); await boardBrowser.close(); await tvBrowser.close();
})().catch((e) => { console.error(e); process.exit(1); });
