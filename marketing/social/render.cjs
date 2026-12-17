// Render Chairline social ads.
//   node render.cjs video <page.html> <out.mp4> [coverSeconds] [cover.png]
//   node render.cjs still <page.html> <out.png> [width] [height] [seconds | ?query]
// Video: steps the page's renderAt(t) frame by frame at 30 fps and pipes PNG frames to ffmpeg
// (H.264, yuv420p, faststart, with a silent audio track so every app accepts it).
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');

async function open(file, w, h, query) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.goto('file://' + path.resolve(file) + query);
  await page.evaluate(async () => {
    const faces = ['400 100px "Instrument Serif"', 'italic 400 100px "Instrument Serif"', '400 40px "Geist"', '500 40px "Geist"', '600 40px "Geist"', '400 30px "Geist Mono"'];
    await Promise.all(faces.map((f) => document.fonts.load(f)));
    await document.fonts.ready;
  });
  await page.waitForTimeout(300);
  return { browser, page };
}

async function video(file, out, coverT, coverOut) {
  const fps = 30;
  const { browser, page } = await open(file, 1080, 1920, '?render=1');
  const dur = await page.evaluate(() => window.DUR);
  const n = Math.round(dur * fps);
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-shortest',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-r', String(fps),
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    await page.evaluate((t) => window.renderAt(t), i / fps);
    const buf = await page.screenshot({ type: 'png' });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  const code = await new Promise((r) => ff.on('close', r));
  if (coverOut) {
    await page.evaluate((t) => window.renderAt(t), +coverT);
    await page.screenshot({ path: coverOut, type: 'png' });
  }
  await browser.close();
  console.log(`${path.basename(out)}: ${n} frames, ${dur}s, ${((Date.now() - t0) / 1000).toFixed(0)}s to render, ffmpeg ${code}`);
  if (code !== 0) process.exit(1);
}

async function still(file, out, w = 1080, h = 1350, t = null) {
  const q = t == null ? '' : String(t).startsWith('?') ? t : '?t=' + t;
  const { browser, page } = await open(file, +w, +h, q);
  await page.screenshot({ path: out, type: 'png' });
  await browser.close();
  console.log(path.basename(out));
}

const [mode, ...a] = process.argv.slice(2);
(mode === 'video' ? video(...a) : still(...a)).catch((e) => { console.error(e); process.exit(1); });
