import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

test('Pages 静态子路径下六张商品图可解码，Hash 深链接刷新无 404 或外部请求', { timeout: 60_000 }, async (t) => {
  const root = fileURLToPath(new URL('../dist/pages/', import.meta.url));
  const mount = '/PixelGuard-AI/';
  const index = join(root, 'index.html');
  const html = await readFile(index).catch(async (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    const build = fileURLToPath(new URL('../scripts/build-pages.ts', import.meta.url));
    await promisify(execFile)(process.execPath, ['--import', import.meta.resolve('tsx'), build], { timeout: 30_000 });
    return readFile(index);
  });
  const files = new Map([[mount, html]]);
  for (const directory of ['assets', 'lab-assets']) {
    for (const name of await readdir(join(root, directory))) {
      files.set(mount + directory + '/' + name, await readFile(join(root, directory, name)));
    }
  }
  const types = new Map([['.js', 'text/javascript'], ['.css', 'text/css'], ['.png', 'image/png']]);
  const missing: string[] = [];
  const server = createServer((request, response) => {
    const path = request.url?.split('?')[0] ?? '';
    const file = files.get(path);
    if (!file) {
      missing.push(path);
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': types.get(extname(path)) ?? 'text/html; charset=utf-8' }).end(file);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const external: string[] = [];
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (/^https?:$/.test(url.protocol) && url.origin !== origin) {
        external.push(url.href);
        return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(origin + mount);
    await page.getByText('模拟数据 · MOCK', { exact: true }).waitFor();
    await page.getByRole('heading', { name: '质量概览' }).waitFor();
    const batch = page.getByRole('row').filter({ hasText: 'PG-DEMO-142' });
    await batch.getByRole('link', { name: '进入复核' }).click();

    for (const [caseId, input, output] of [
      ['LAB-03', 'input.png', 'bad-anatomy.png'],
      ['LAB-06', 'skincare-input.png', 'skincare-bad-text.png'],
      ['LAB-07', 'hand-input.png', 'hand-bad-fingers.png'],
    ]) {
      const button = page.getByRole('button', { name: new RegExp(caseId!) });
      await button.click();
      await button.and(page.locator('[aria-current="true"]')).waitFor();
      await page.getByRole('button', { name: '卷帘对比', exact: true }).click();
      const slider = page.getByRole('slider', { name: '卷帘裁剪比例' });
      await slider.press('ArrowRight');
      const images = await page.locator('.comparison img').evaluateAll(async (nodes: HTMLImageElement[]) => {
        await Promise.all(nodes.map((node) => node.decode()));
        return nodes.map(({ currentSrc, naturalWidth, naturalHeight }) => [new URL(currentSrc).pathname, naturalWidth, naturalHeight]);
      });
      assert.deepEqual(images.sort(), [input, output].map((file) => [mount + 'lab-assets/' + file, 512, 512]).sort());
    }
    assert.match(new URL(page.url()).hash, /^#\/batches\/PG-DEMO-142\?run=PG-DEMO-142-LAB-07/);
    assert.equal((await page.reload())?.status(), 200);
    await page.getByRole('button', { name: /LAB-07.*手持六指畸形/ })
      .and(page.locator('[aria-current="true"]')).waitFor();
    await page.getByText('营销表现辅助评估（不改变五维画质判定） · 2/5', { exact: true }).click();
    await page.getByText('饮品标签尚可识别，变形的手部会分散对商品的注意力。', { exact: true }).waitFor();

    await page.getByRole('link', { name: '巡检控制台', exact: true }).click();
    for (const name of [/LAB-01/, /LAB-02/, /LAB-03/, /LAB-04/, /LAB-05/]) {
      await page.getByRole('checkbox', { name }).uncheck();
    }
    await page.getByRole('checkbox', { name: /LAB-06/ }).check();
    await page.getByRole('checkbox', { name: /LAB-07/ }).check();
    await page.getByRole('button', { name: '开始巡检' }).click();
    await page.getByRole('link', { name: /前往复核工作台查看结果/ }).click();
    await page.getByRole('button', { name: /LAB-06.*护肤品中文乱码/ }).waitFor();
    await page.getByRole('button', { name: /LAB-07.*手持六指畸形/ }).waitFor();
    assert.deepEqual(missing, []);
    assert.deepEqual(external, []);
    assert.deepEqual(pageErrors, []);
  } finally {
    await browser.close();
  }
});
