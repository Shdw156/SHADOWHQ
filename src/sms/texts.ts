// Placeholder until Phase 6 (texts). Called after every queue change and by the cron.
import type { Env } from '../env.ts';
export async function runTextChecks(_env: Env, _shopId: string, _now: number): Promise<number> {
  return 0;
}
