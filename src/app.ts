// The Hono app: API routes and the SMS shortlink. Pages are static assets and never reach this code.
import { Hono } from 'hono';
import type { AppEnv } from './api/util.ts';
import { guest } from './api/guest.ts';
import { board } from './api/board.ts';
import { tv } from './api/tv.ts';
import { owner } from './api/owner.ts';
import { tcf } from './api/tcf.ts';
import { sms } from './api/sms.ts';

export const MAX_BODY_BYTES = 1_000_000;

export function createApp() {
  const app = new Hono<AppEnv>();

  // Clock + basic protections for every API response.
  app.use('*', async (c, next) => {
    let now = Date.now();
    const testNow = c.req.header('x-test-now');
    if (c.env.TEST_CLOCK === '1' && testNow) now = Number(testNow);
    c.set('now', now);
    // Fail closed until the session secret is set (npx wrangler secret put SESSION_SECRET): nothing can be signed without it.
    if ((c.env.SESSION_SECRET ?? '').length < 32 && c.req.path !== '/api/health') {
      return c.json({ error: 'not_configured', message: "Chairline isn't set up yet." }, 503);
    }
    // Same-origin only: a cross-site page can't make state-changing calls (§11, CORS).
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      // The largest real request is a 500 KB logo; anything much bigger is refused before it's read.
      if (Number(c.req.header('content-length') ?? 0) > MAX_BODY_BYTES) {
        return c.json({ error: 'too_large', message: 'That is too big to send.' }, 413);
      }
      const origin = c.req.header('origin');
      if (origin && hostOf(origin) !== new URL(c.req.url).host) {
        return c.json({ error: 'forbidden', message: 'Not allowed.' }, 403); // includes "Origin: null" and junk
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

  app.get('/api/health', (c) => c.json({ ok: true, configured: (c.env.SESSION_SECRET ?? '').length >= 32 }));
  app.route('/', guest);
  app.route('/', board);
  app.route('/', tv);
  app.route('/', owner);
  app.route('/', tcf);
  app.route('/', sms);

  app.notFound((c) => c.json({ error: 'not_found', message: 'Not found.' }, 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: 'server', message: 'Something went wrong. Please try again.' }, 500);
  });
  return app;
}

/** The host of an Origin header, or null when it isn't a URL (e.g. "null" from a sandboxed page). */
function hostOf(origin: string): string | null {
  try { return new URL(origin).host; } catch { return null; }
}
