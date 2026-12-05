// Chairline Worker entry. Only /api/* and /t/* run here; every page is a static asset.
import type { Env } from './env.ts';
import { createApp } from './app.ts';
import { runCron } from './cron.ts';

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runCron(env, event.scheduledTime || Date.now()));
  }
} satisfies ExportedHandler<Env>;
