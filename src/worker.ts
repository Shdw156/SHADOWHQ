// Chairline Worker entry. Only /api/* and /t/* run here; every page is a static asset.
import { Hono } from 'hono';
import type { Env } from './env.ts';

const app = new Hono<{ Bindings: Env }>();

app.get('/api/health', async (c) => {
  const row = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM shops').first<{ n: number }>();
  return c.json({ ok: true, shops: row?.n ?? 0 });
});

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, _env: Env, _ctx: ExecutionContext) {
    // Phase 6: texts, end-of-day expiry, retention.
  }
} satisfies ExportedHandler<Env>;
