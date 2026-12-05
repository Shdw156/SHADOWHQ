// npm run setup — one-time local setup: secrets file, database tables, demo shop.
import { existsSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

if (!existsSync('.dev.vars')) {
  const hash = execFileSync('node', ['--experimental-strip-types', 'scripts/hash-password.ts', 'tcf-local-password'], { encoding: 'utf8' }).trim();
  writeFileSync('.dev.vars', [
    '# Local only. Never commit. Production uses Wrangler secrets (see REVIEW.md).',
    `SESSION_SECRET=${randomBytes(32).toString('hex')}`,
    'TCF_ADMIN_EMAIL=tcf@local.test',
    `TCF_ADMIN_PASSWORD_HASH=${hash}`,
    'TEST_PHONE_ALLOWLIST=',
    ''
  ].join('\n'));
  console.log('Created .dev.vars (local secrets). TCF admin login: tcf@local.test / tcf-local-password');
}
const run = (args) => execFileSync('npx', args, { stdio: 'inherit' });
run(['wrangler', 'd1', 'migrations', 'apply', 'chairline-db', '--local']);
execFileSync('node', ['--experimental-strip-types', 'scripts/seed.ts', '--line'], { stdio: 'inherit' });
execFileSync('node', ['scripts/build-client.mjs'], { stdio: 'inherit' });
console.log('\nSetup done. Start Chairline with:  npm run dev');
