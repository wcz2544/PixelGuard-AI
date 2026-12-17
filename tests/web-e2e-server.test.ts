import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { extendedLabCases, labCases } from '../cases/lab-cases.js';
import { startLabServer } from '../lab/server.js';
import { createApp } from '../src/server/app.js';
import { loadRunBatch } from '../src/storage/json-store.js';
import { seedV1 } from './server-fixtures.js';

test('真实 Fastify、Chromium、巡检 SSE、卷帘对比与刷新后人工复核', { timeout: 90_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'PixelGuard （全栈）-'));
  const runsDir = join(root, 'runs');
  try {
    await seedV1(runsDir, 'PixelGuard-V1-Offline');
    const app = await createApp({ runsDir, lockDir: join(root, 'locks'), env: {} });
    try {
      const origin = await app.listen({ host: '127.0.0.1', port: 0 });
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
        const external: string[] = [];
        const errors: string[] = [];
        const sse: string[] = [];
        await context.route('**/*', (route) => {
          const url = new URL(route.request().url());
          if (['https:', 'http:'].includes(url.protocol) && url.origin !== origin) {
            external.push(url.href);
            return route.abort();
          }
          return route.continue();
        });
        const page = await context.newPage();
        page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
        page.on('pageerror', (error) => errors.push(error.message));
        page.on('response', (response) => {
          if (response.headers()['content-type']?.startsWith('text/event-stream')) sse.push(response.url());
        });

        assert.equal((await page.goto(origin + '/live-test'))?.status(), 200);
        await page.getByRole('button', { name: '红杯双柄变形' }).click();
        await page.getByRole('img', { name: '商品原图预览' }).waitFor();
        await page.getByRole('navigation', { name: '一级导航' }).getByRole('link', { name: '质量概览' }).click();
        await page.getByText('本地服务 · 完整模式', { exact: true }).waitFor();
        await page.getByRole('row').filter({ hasText: 'PixelGuard-V1-Offline' }).getByRole('link', { name: '进入复核' }).waitFor();
        assert.equal(await page.getByRole('button', { name: '重置体验数据' }).count(), 0);
        await page.getByRole('button', { name: '刷新历史' }).click();
        await page.getByText('历史批次已刷新').waitFor();

        await page.getByRole('link', { name: '巡检控制台' }).click();
        const marketing = page.getByRole('switch', { name: /开启营销表现辅助评分/ });
        assert.equal(await marketing.isChecked(), false);
        await marketing.check();
        for (const { caseId } of extendedLabCases) {
          const caseOption = page.getByRole('checkbox', { name: new RegExp(caseId) });
          assert.equal(await caseOption.isEnabled(), true);
          assert.equal(await caseOption.isChecked(), false);
        }
        for (const { caseId } of labCases) {
          assert.equal(await page.getByRole('checkbox', { name: new RegExp(caseId) }).isChecked(), true);
        }
        await page.getByRole('button', { name: '开始巡检' }).click();
        const log = page.getByRole('log', { name: '实时运行日志' });
        await log.getByText('开始自动化执行并等待成图', { exact: false }).first().waitFor();
        await page.reload();
        await page.getByRole('button', { name: '完成当前用例后停止' }).waitFor();
        await log.getByText('巡检已完成，批次已归档', { exact: false }).waitFor();
        assert.ok(sse.length >= 2, '刷新前后均连接真实 SSE');
        const result = page.getByRole('link', { name: /前往复核工作台查看结果/ });
        await result.click();
        const batchId = new URL(page.url()).pathname.split('/').at(-1)!;
        const batch = await loadRunBatch(join(runsDir, batchId));
        assert.equal(batch.records.length, 5);
        assert.equal(batch.schemaVersion, '1.0.0');

        const badCase = page.getByRole('button', { name: /LAB-03.*杯体结构异常/ });
        await badCase.click();
        await page.waitForURL((url) => url.searchParams.get('run')?.endsWith('-LAB-03-1') === true);
        await badCase.and(page.locator('[aria-current="true"]')).waitFor();
        const assessment = page.getByText('营销表现辅助评估（不改变五维画质判定） · 2/5', { exact: true });
        await assessment.click();
        await page.getByText('多余杯柄和破损标贴影响购买判断。', { exact: true }).waitFor();
        const wipe = page.getByRole('button', { name: '卷帘对比', exact: true });
        assert.equal(await wipe.getAttribute('aria-pressed'), 'true');
        await wipe.getByText('推荐').waitFor();
        assert.ok(await wipe.evaluate((button) => button.getBoundingClientRect().height) >= 54);
        assert.equal(await wipe.getAttribute('aria-describedby'), 'wipe-mode-help');
        await wipe.click();
        const slider = page.getByRole('slider', { name: '卷帘裁剪比例' });
        await slider.scrollIntoViewIfNeeded();
        const bounds = await slider.boundingBox();
        assert.ok(bounds);
        const y = bounds.y + bounds.height / 2;
        await page.mouse.move(bounds.x + bounds.width * 0.5, y);
        await page.mouse.down();
        await page.mouse.move(bounds.x + bounds.width * 0.73, y, { steps: 6 });
        await page.mouse.up();
        assert.equal(await slider.getAttribute('aria-valuenow'), '73');
        await page.getByRole('button', { name: '切换浅色主题' }).click();
        await wipe.waitFor();
        await page.setViewportSize({ width: 390, height: 844 });
        await wipe.scrollIntoViewIfNeeded();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);

        // 拉大历史批次选项的固有宽度，在 Windows 上也能覆盖字体回退造成的溢出。
        const wideFont = await page.addStyleTag({
          content: ':root { font-family: monospace } select { letter-spacing: 1px }',
        });
        const { scrollWidth, outsideViewport } = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          outsideViewport: [...document.querySelectorAll('body *')].flatMap((element) => {
            const { left, right, width } = element.getBoundingClientRect();
            if (width === 0 || (left >= 0 && right <= window.innerWidth)) return [];
            return [{ tag: element.tagName, className: element.getAttribute('class'), left, right }];
          }),
        }));
        await wideFont.evaluate((style) => { style.parentNode?.removeChild(style); });
        assert.equal(scrollWidth, 390, JSON.stringify(outsideViewport));
        assert.deepEqual(outsideViewport, []);

        const note = '确认杯柄变形，保留本条坏例。';
        await page.getByRole('button', { name: '确认坏例', exact: true }).click();
        await page.getByRole('textbox', { name: '复核备注' }).fill(note);
        await page.getByRole('button', { name: '保存复核' }).click();
        await page.getByText('人工复核已保存', { exact: true }).waitFor();
        await page.reload();
        const field = page.getByRole('textbox', { name: '复核备注' });
        await field.waitFor();
        assert.equal(await field.inputValue(), note);
        assert.equal(await page.getByRole('button', { name: '确认坏例', exact: true }).getAttribute('aria-pressed'), 'true');
        const stored = JSON.parse(await readFile(join(runsDir, batchId, 'reviews.json'), 'utf8'));
        assert.equal(stored.reviews[0].note, note);
        assert.equal(stored.reviews[0].decision, 'CONFIRMED_BAD');
        assert.deepEqual(external, []);
        assert.deepEqual(errors, []);
      } finally { await browser.close(); }
    } finally { await app.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('靶场显式拒绝未知 scenario，并兼容旧 fault 入口', async (t) => {
  const lab = await startLabServer();
  t.after(lab.close);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  for (const scenario of ['', 'unknown', 'constructor', '__proto__']) {
    await page.goto(lab.url + '/?fault=text_corruption&scenario=' + scenario);
    assert.match(await page.getByRole('status').innerText(), /未知靶场场景/);
    assert.equal(await page.getByRole('button', { name: '开始生成' }).isDisabled(), true);
    assert.equal(await page.locator('#result-image').getAttribute('src'), null);
  }
  for (const query of ['fault=text_corruption', 'scenario=text_corruption']) {
    await page.goto(lab.url + '/?' + query);
    await page.locator('#product-upload').setInputFiles({
      name: 'product.png', mimeType: 'image/png',
      buffer: await readFile(new URL('../lab/assets/skincare-input.png', import.meta.url)),
    });
    await page.locator('#prompt-input').fill('保留商品标签。');
    await page.getByRole('button', { name: '开始生成' }).click();
    const result = page.getByRole('img', { name: '生成的商品图' });
    await result.waitFor();
    assert.equal(await result.getAttribute('src'), '/assets/skincare-bad-text.png');
  }
});
