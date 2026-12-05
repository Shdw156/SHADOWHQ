// Bundles each page script in src/client/ into public/js/ (minified). Run by wrangler on dev/deploy.
// Phone and tablet pages are ES modules for current Safari/Chrome. The TV page is a classic script built for
// older browsers too, because smart TVs and TV sticks often run an old Chromium.
import { build } from 'esbuild';
import { readdirSync } from 'node:fs';

const TV = ['tv.ts'];
const pages = readdirSync('src/client').filter((f) => f.endsWith('.ts') && !f.startsWith('_') && !f.endsWith('.test.ts'));
const common = { outdir: 'public/js', bundle: true, minify: true, sourcemap: false, logLevel: 'warning' };
await build({ ...common, entryPoints: pages.filter((f) => !TV.includes(f)).map((f) => 'src/client/' + f), format: 'esm', target: ['safari15', 'chrome100'] });
await build({ ...common, entryPoints: TV.map((f) => 'src/client/' + f), format: 'iife', target: ['chrome61', 'safari12', 'firefox60'] });
console.log('Built page scripts:', pages.join(', '));
