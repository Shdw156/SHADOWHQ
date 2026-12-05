// Runs after every queue change (join, seat, finish, leave, no-show…): the near-text / reminder check (§7.5).
// In the Worker the check is handed to waitUntil, so the response isn't delayed. Without an execution
// context (tests) it runs inline, so the response already reflects any text sent.
import type { C } from './util.ts';
import { runTextChecks } from '../sms/texts.ts';

export async function afterChange(c: C, shopId: string): Promise<void> {
  const p = runTextChecks(c.env, shopId, c.get('now') ?? Date.now()).catch((e) => console.error('text check failed', e));
  let waitUntil: ((p: Promise<unknown>) => void) | null = null;
  try { const ctx = c.executionCtx; waitUntil = ctx.waitUntil.bind(ctx); } catch { waitUntil = null; }
  if (waitUntil) waitUntil(p);
  else await p;
}
