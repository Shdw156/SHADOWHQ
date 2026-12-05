// Runs after every queue change (join, seat, finish, leave, no-show…): the near-text / reminder check (§7.5).
// Work is handed to waitUntil so the response isn't delayed. In tests there is no execution context, so it
// runs inline and is awaited by the caller through `pending`.
import type { C } from './util.ts';
import { runTextChecks } from '../sms/texts.ts';

export const pending: Promise<unknown>[] = [];

export function afterChange(c: C, shopId: string): void {
  const p = runTextChecks(c.env, shopId, c.get('now') ?? Date.now()).catch((e) => console.error('text check failed', e));
  try {
    c.executionCtx.waitUntil(p);
  } catch {
    pending.push(p);
  }
}
