import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { labAssetFiles } from '../cases/lab-cases.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = join(root, 'dist', 'pages');
const base = '/PixelGuard-AI/';
process.env.VITE_API_MODE = 'mock';
process.env.VITE_ROUTER_MODE = 'hash';
process.env.VITE_BASE_PATH = base;

await build({ configFile: join(root, 'web', 'vite.config.ts'), build: { outDir } });
const html = await readFile(join(outDir, 'index.html'), 'utf8');
const bundles = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(([, path]) => path!);
assert.ok(bundles.some((path) => path.endsWith('.js')) && bundles.some((path) => path.endsWith('.css')));
for (const path of bundles) {
  assert.ok(path.startsWith(base + 'assets/'), path);
  assert.ok((await stat(join(outDir, path.slice(base.length)))).size > 0, path);
}
for (const file of labAssetFiles) {
  const png = await readFile(join(outDir, 'lab-assets', file));
  assert.deepEqual(png, await readFile(join(root, 'lab', 'assets', file)), file);
}
console.log('Pages 构建已核验 · ' + base + ' · ' + labAssetFiles.length + ' 张 PNG');
