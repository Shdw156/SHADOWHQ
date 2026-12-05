// Test helpers: a real local D1 database (Miniflare / workerd), with the migrations and the Northgate seed.
import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { seedStatements } from '../src/seed.ts';
import { hashPassword } from '../src/lib/crypto.ts';

export const TEST_PIN = '123456';
export const TEST_OWNER = { email: 'owner@northgate.test', password: 'northgate-demo' };
const MIN = 60_000;
export { MIN };

/** Saturday 5 December 2026, 2:20pm UK (GMT, so the same in UTC). */
export const SAT_1420 = Date.UTC(2026, 11, 5, 14, 20);

export function migrationStatements(): string[] {
  const out: string[] = [];
  for (const f of readdirSync('migrations').filter((x) => x.endsWith('.sql')).sort()) {
    const sql = readFileSync('migrations/' + f, 'utf8')
      .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    for (const s of sql.split(/;\s*(?:\n|$)/)) if (s.trim()) out.push(s.trim());
  }
  return out;
}

export interface TestDb { mf: Miniflare; db: D1Database }

export async function makeDb(): Promise<TestDb> {
  const mf = new Miniflare({
    modules: true,
    compatibilityDate: '2026-08-01',
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: { DB: 'test-' + Math.random().toString(36).slice(2) }
  });
  const db = (await mf.getD1Database('DB')) as unknown as D1Database;
  await db.batch(migrationStatements().map((s) => db.prepare(s)));
  return { mf, db };
}

export async function seed(db: D1Database, now: number, withLine = false): Promise<void> {
  const stmts = seedStatements({
    now,
    pinHash: await hashPassword(TEST_PIN, 1000),
    ownerEmail: TEST_OWNER.email,
    ownerPasswordHash: await hashPassword(TEST_OWNER.password, 1000),
    displayKey: 'display-key-northgate-0000000000',
    withLine
  });
  await db.batch(stmts.map((s) => db.prepare(s)));
}
