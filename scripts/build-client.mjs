// Bundles each page script in src/client/ into public/js/ (minified ES modules). Run by wrangler on dev/deploy.
import { build } from 'esbuild';
import { readdirSync } from 'node:fs';

const pages = readdirSync('src/client').filter((f) => f.endsWith('.ts') && !f.startsWith('_') && !f.endsWith('.test.ts'));
await build({
  entryPoints: pages.map((f) => 'src/client/' + f),
  outdir: 'public/js',
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['safari15', 'chrome100'],
  sourcemap: false,
  logLevel: 'warning'
});
console.log('Built page scripts:', pages.join(', '));
