// Saves the film's sound cues (window.CUES in compose.html) to sound.json for score.py.
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.goto('file://' + path.join(__dirname, 'compose.html') + '?render=1'); await p.waitForTimeout(300);
  require('fs').writeFileSync(path.join(__dirname, 'sound.json'), JSON.stringify(await p.evaluate(() => window.CUES), null, 1));
  await b.close();
})();
