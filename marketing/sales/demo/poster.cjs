// The door poster as the salon would print it, with its real address (served from the local app).
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 1300 }, deviceScaleFactor: 2 });
  await ctx.route('https://chairline.shdw.studios/**', async (route) => {
    const url = route.request().url().replace('https://chairline.shdw.studios', 'http://127.0.0.1:8787');
    const resp = await route.fetch({ url });
    await route.fulfill({ response: resp });
  });
  const p = await ctx.newPage();
  await p.goto('https://chairline.shdw.studios/s/yoursalon/print'); await p.waitForTimeout(1500);
  const el = p.locator('section.sheet').first();
  await el.screenshot({ path: __dirname + '/cap/poster.png' });
  console.log(await p.locator('.pk-foot').first().innerText());
  await browser.close();
})();
