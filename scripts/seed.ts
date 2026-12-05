// npm run seed            → reloads the Northgate Concept shop into the LOCAL database.
// npm run seed -- --line  → also puts five walk-ins in the line (nice for a demo).
// Local development only. It never touches the live database.
import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { seedStatements } from '../src/seed.ts';
import { hashPassword } from '../src/lib/crypto.ts';

export const DEV_PIN = '123456';
export const DEV_OWNER_EMAIL = 'owner@northgate.test';
export const DEV_OWNER_PASSWORD = 'northgate-demo';

const sql = seedStatements({
  now: Date.now(),
  pinHash: await hashPassword(DEV_PIN),
  ownerEmail: DEV_OWNER_EMAIL,
  ownerPasswordHash: await hashPassword(DEV_OWNER_PASSWORD),
  withLine: process.argv.includes('--line')
}).join('\n');
mkdirSync('.wrangler', { recursive: true });
writeFileSync('.wrangler/seed.sql', sql + '\n');
execFileSync('npx', ['wrangler', 'd1', 'execute', 'chairline-db', '--local', '--file', '.wrangler/seed.sql'], { stdio: 'inherit' });
console.log(`\nNorthgate Barbers (Concept) loaded.
  Join page:   http://localhost:8787/s/northgate
  Board:       http://localhost:8787/s/northgate/board   (PIN ${DEV_PIN})
  Owner:       http://localhost:8787/admin               (${DEV_OWNER_EMAIL} / ${DEV_OWNER_PASSWORD})
  TV:          http://localhost:8787/tv
These are local demo logins only.`);
