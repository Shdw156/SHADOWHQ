// The Hono app: API routes and the SMS shortlink. Pages are static assets and never reach this code.
import { Hono } from 'hono';
import type { AppEnv } from './api/util.ts';
import { guest } from './api/guest.ts';
import { board } from './api/board.ts';
import { tv } from './api/tv.ts';
import { owner } from './api/owner.ts';
import { tcf } from './api/tcf.ts';

export function createApp() {
  const app = new Hono<AppEnv>();

  // Clock + basic protections for every API response.
  app.use('*', async (c, next) => {
    let now = Date.now();
    const testNow = c.req.header('x-test-now');
    if (c.env.TEST_CLOCK === '1' && testNow) now = Number(testNow);
    c.set('now', now);
    // Same-origin only: a cross-site page can't make state-changing calls (§11, CORS).
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const origin = c.req.header('origin');
      if (origin && new URL(origin).host !== new URL(c.req.url).host) {
        return c.json({ error: 'forbidden', message: 'Not allowed.' }, 403);
      }
    }
    await next();
    const h = c.res.headers;
    if (!h.has('cache-control')) h.set('cache-control', 'no-store');
    h.set('x-content-type-options', 'nosniff');
    h.set('referrer-policy', 'same-origin');
    h.set('x-frame-options', 'DENY');
    if (!h.has('content-security-policy')) h.set('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    h.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  });

  app.get('/api/health', (c) => c.json({ ok: true }));
  app.route('/', guest);
  app.route('/', board);
  app.route('/', tv);
  app.route('/', owner);
  app.route('/', tcf);

  app.notFound((c) => c.json({ error: 'not_found', message: 'Not found.' }, 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: 'server', message: 'Something went wrong. Please try again.' }, 500);
  });
  return app;
}
