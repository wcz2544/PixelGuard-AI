import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { chromium } from 'playwright';
import type { BrowserContext, Page } from 'playwright';
import { build, createServer, preview } from 'vite';
import { labAssetFiles } from '../cases/lab-cases.js';
import { BatchDetailSchema, JobEventSchema, OverviewSchema } from '../src/shared/web-contracts.js';
import { MockApiClient } from '../web/src/api/mock-client.js';
import { makeHistory, makeRun, caseFixtures } from '../web/src/fixtures/mock-data.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const configFile = resolve(root, 'web/vite.config.ts');
const host = '127.0.0.1';
const mockBadge = '在线体验 · 互动工作台';
const recovery = 'Playwright 常规定位未命中，已通过 Midscene 视觉定位恢复操作';

async function assertImages(page: Page, selector: string, count: number) {
  const dimensions = await page.locator(selector).evaluateAll(async (nodes: HTMLImageElement[]) => {
    await Promise.all(nodes.map((node) => node.decode()));
    return nodes.map(({ naturalWidth, naturalHeight }) => [naturalWidth, naturalHeight]);
  });
  assert.deepEqual(dimensions, Array.from({ length: count }, () => [512, 512]));
}

async function watchRequests(context: BrowserContext) {
  const external: string[] = [];
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.hostname !== host) {
      external.push(url.href);
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  return external;
}

test('Web 契约、分母、任务互斥、停止归档和并发复核版本', { timeout: 15_000 }, async () => {
  const storage = new Map<string, string>();
  const local = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } };
  const api = new MockApiClient(local);
  const initial = OverviewSchema.parse(await api.getOverview());
  assert.equal(initial.recentBatches.length, 5);
  assert.equal(initial.metrics.totalCases, 26);
  assert.equal(initial.metrics.executionSuccessRate, 22 / 26);
  assert.equal(initial.metrics.badRate, 10 / 22);
  assert.equal(initial.metrics.pendingCount, 12);
  assert.equal((await api.getOverview({ range: '7d' })).trend.length, 4);

  const historical = BatchDetailSchema.parse(await api.getBatch('PG-LAB-126'));
  const bad = historical.records.find(({ record }) => record.caseId === 'LAB-03');
  const timeout = historical.records.find(({ record }) => record.caseId === 'LAB-04');
  assert.ok(bad && timeout);
  assert.equal(bad.record.judge.defects.length, 4);
  assert.equal(bad.marketing?.score, 3);
  const payload = { runId: bad.record.runId, decision: 'OVERRIDDEN_PASS' as const, note: '核对通过', judgeRevision: 1, expectedRevision: 0 };
  await assert.rejects(api.saveReview({ ...payload, runId: timeout.record.runId }), /422 NO_OUTPUT/);
  const saved = await api.saveReview(payload);
  assert.equal(saved.effectiveVerdict, 'PASS');
  assert.equal(saved.record.judge.verdict, 'BAD');
  assert.equal((await api.getOverview()).metrics.pendingCount, 11);
  assert.equal((await api.getOverview()).metrics.badRate, initial.metrics.badRate);
  await assert.rejects(api.saveReview(payload), /409 STALE_REVIEW/);
  const updated = await api.rejudgeCase({ runId: bad.record.runId, judgeRevision: 1 });
  assert.equal(updated.reviewOutdated, true);
  assert.equal(updated.humanReview?.judgeRevision, 1);
  assert.equal(updated.record.judgeRevision, 2);
  const redacted = await api.saveReview({ ...payload, note: '本机 D:\\example\\private.png', judgeRevision: 2, expectedRevision: 1 });
  assert.equal(redacted.humanReview?.note, '[REDACTED]');
  assert.doesNotMatch(await api.getBugReport(bad.record.runId), /private\.png/);

  const job = await api.startJob({ mode: 'demo', caseIds: ['LAB-02', 'LAB-03'], marketing: true });
  assert.equal((await api.getActiveJob())?.jobId, job.jobId);
  await assert.rejects(api.startJob({ mode: 'demo', caseIds: ['LAB-01'], marketing: false }), /409 JOB_BUSY/);
  const stopping = await api.stopAfterCurrentCase(job.jobId);
  assert.equal(stopping.stopRequested, true);
  const events = await new Promise<ReturnType<typeof JobEventSchema.parse>[]>((done) => {
    const collected: ReturnType<typeof JobEventSchema.parse>[] = [];
    api.subscribeJob(job.jobId, (event) => {
      collected.push(event);
      if (event.type === 'job.stopped' || event.type === 'job.failed' || event.type === 'job.completed') done(collected);
    });
  });
  events.forEach((event, index) => assert.equal(JobEventSchema.parse(event).sequence, index + 1));
  assert.ok(events.some(({ message }) => message === recovery));
  assert.equal(events.at(-1)?.type, 'job.stopped');
  const stopped = await api.getJob(job.jobId);
  assert.equal(stopped.completed, 1);
  assert.equal(stopped.cases[1]?.status, 'SKIPPED');
  assert.equal(await api.getActiveJob(), null);
  assert.ok(stopped.batchId);
  assert.equal((await new MockApiClient(local).getBatch(stopped.batchId)).records.length, 1);
  await api.resetDemoData();
  assert.deepEqual((await api.getOverview()).metrics, initial.metrics);
});

test('旧版体验批次按 runId 补全，保留已复核、已重评记录和自建批次', async () => {
  const [showcase, ...history] = makeHistory();
  assert.ok(showcase);
  const [redCup, skincare, hand] = ['LAB-03', 'LAB-06', 'LAB-07'].map((id) =>
    showcase.records.find(({ record }) => record.caseId === id));
  assert.ok(redCup && skincare && hand);
  skincare.record.judgeRevision = 3;
  skincare.humanReview = {
    runId: skincare.record.runId, decision: 'CONFIRMED_BAD', note: '已核对净含量与品牌',
    reviewedAt: showcase.createdAt, revision: 2, judgeRevision: 2,
  };
  skincare.reviewOutdated = true;
  const custom = {
    ...showcase, batchId: 'PG-DEMO-CUSTOM',
    records: [makeRun('PG-DEMO-CUSTOM', caseFixtures[0]!, 'demo', showcase.createdAt)],
  };
  let stored = JSON.stringify([{ ...showcase, records: [redCup, skincare, hand] }, custom, ...history]);
  let writes = 0;
  const local = { getItem: () => stored, setItem: (_key: string, value: string) => { stored = value; writes++; } };
  const api = new MockApiClient(local);
  const upgraded = BatchDetailSchema.parse(await api.getBatch(showcase.batchId));
  assert.deepEqual(upgraded.records.map(({ record }) => record.caseId),
    ['LAB-10', 'LAB-08', 'LAB-12', 'LAB-13', 'LAB-09', 'LAB-14', 'LAB-15', 'LAB-11', 'LAB-06', 'LAB-07', 'LAB-03']);
  assert.deepEqual(upgraded.records[8], JSON.parse(JSON.stringify(skincare)));
  assert.equal(upgraded.metrics.totalCases, 11);
  assert.equal(writes, 1);
  const reloaded = new MockApiClient(local);
  assert.deepEqual(await reloaded.getBatch(showcase.batchId), JSON.parse(JSON.stringify(upgraded)));
  assert.deepEqual((await reloaded.getBatch(custom.batchId)).records, JSON.parse(JSON.stringify(custom.records)));
  assert.equal(writes, 1);

  const watch = upgraded.records[6]!;
  await reloaded.saveReview({
    runId: watch.record.runId, decision: 'PENDING', note: '核对表镜反光', judgeRevision: 1, expectedRevision: 0,
  });
  const revised = await reloaded.rejudgeCase({ runId: watch.record.runId, judgeRevision: 1 });
  assert.equal(revised.record.judge.verdict, 'REVIEW');
  assert.deepEqual(revised.record.judge.scores, watch.record.judge.scores);
  assert.deepEqual(revised.record.judge.defects, watch.record.judge.defects);
  assert.equal(revised.record.judgeRevision, 2);
  assert.equal(revised.reviewOutdated, true);
  assert.equal(revised.humanReview?.note, '核对表镜反光');
});

test('Chromium 验收静态构建、全站巡检与人工复核闭环', { timeout: 90_000 }, async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
  const external = await watchRequests(context);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });

  const server = await createServer({ configFile, mode: 'mock', server: { host, port: 0, strictPort: false } });
  t.after(() => server.close());
  await server.listen(0);
  const dev = server.resolvedUrls?.local[0];
  assert.ok(dev);
  await page.goto(new URL('/batches/PG-REAL-131?run=PG-REAL-131-MT-03', dev).href);
  await page.getByRole('img', { name: '生成图', exact: true }).waitFor();
  await assertImages(page, '.comparison img', 3);
  await page.goto('about:blank');
  await server.close();

  const outDir = await mkdtemp(resolve(tmpdir(), 'pixelguard-web-mock-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await build({ configFile, mode: 'mock', build: { outDir }, logLevel: 'error' });
  assert.equal(new Set(labAssetFiles).size, 24);
  for (const image of labAssetFiles) {
    assert.deepEqual(await readFile(resolve(outDir, 'demo-assets', image)), await readFile(resolve(root, 'lab/assets', image)));
  }
  const served = await preview({ configFile, mode: 'mock', build: { outDir }, preview: { host, port: 0, strictPort: false }, logLevel: 'error' });
  t.after(() => served.close());
  const origin = served.resolvedUrls?.local[0];
  assert.ok(origin);
  await page.goto(origin);
  await page.getByText(mockBadge, { exact: true }).waitFor();
  await page.getByRole('heading', { name: '质量概览', exact: true }).waitFor();
  assert.equal(await page.title(), 'PixelGuard AI · AIGC 商品图质检工作台');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.getByRole('button', { name: '切换浅色主题' }).click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await page.reload();
  await page.getByRole('button', { name: '切换深色主题' }).click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  for (const kpi of ['巡检用例数', '生成成功率', '画质坏例率', '待人工复核']) {
    await page.locator('.kpi-label').getByText(kpi, { exact: true }).waitFor();
  }
  for (const chart of ['trend', 'radar', 'defects']) {
    await page.locator('svg[data-chart="' + chart + '"]').waitFor();
  }
  await page.locator('svg[data-chart="trend"] rect[tabindex]').first().hover();
  assert.match(await page.locator('.chart-tooltip').innerText(), /PG-DEMO-104.*Demo[\s\S]+3\/3/);
  await page.getByRole('link', { name: /待人工复核/ }).click();
  await page.getByRole('heading', { name: '批次与复核' }).waitFor();
  assert.equal(await page.getByRole('button', { name: '待复核', exact: true }).getAttribute('aria-pressed'), 'true');

  await page.getByRole('link', { name: '用例与素材', exact: true }).click();
  await page.getByRole('heading', { name: '用例与素材', exact: true }).waitFor();
  await page.getByRole('searchbox', { name: '搜索用例' }).fill('MT-03');
  await page.getByRole('button', { name: /MT-03.*参考图场景迁移/ }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('heading', { name: '完整提示词' }).waitFor();
  await assertImages(page, 'dialog img', 2);
  await drawer.getByRole('link', { name: /去控制台运行此用例/ }).waitFor();
  await page.keyboard.press('Escape');

  await page.getByRole('link', { name: '巡检控制台', exact: true }).click();
  await page.getByRole('heading', { name: '巡检控制台' }).waitFor();
  await page.getByRole('button', { name: '开始巡检' }).click();
  await page.getByRole('button', { name: '完成当前用例后停止' }).waitFor();
  await page.getByRole('link', { name: '质量概览', exact: true }).click();
  const active = page.getByRole('link', { name: /巡检中/ });
  await active.waitFor();
  await active.click();
  const log = page.getByRole('log', { name: '实时运行日志' });
  await log.getByText(recovery, { exact: false }).waitFor();
  await page.getByRole('status').getByText(recovery, { exact: false }).waitFor();
  const result = page.getByRole('link', { name: /前往复核工作台查看结果/ });
  await result.waitFor();
  assert.equal(await page.getByRole('progressbar', { name: '巡检总进度' }).getAttribute('value'), '5');
  await page.waitForFunction(() => {
    const log = document.querySelector('[role="log"]');
    return log && log.scrollHeight > log.clientHeight && Math.abs(log.scrollHeight - log.clientHeight - log.scrollTop) <= 2;
  });
  await result.click();
  assert.match(new URL(page.url()).pathname, /^\/batches\/PG-DEMO-[A-F0-9]{8}$/);
  const newBatchPath = new URL(page.url()).pathname;
  await page.getByRole('button', { name: /LAB-02.*布局漂移/ }).click();
  await page.getByRole('button', { name: '查看 Midscene 视觉回放' }).click();
  await page.getByRole('dialog').getByText('视觉恢复', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.keyboard.press('ArrowRight');
  await page.waitForURL((url) => url.searchParams.get('run')?.endsWith('-LAB-03') === true);
  await page.getByRole('button', { name: /LAB-03.*杯体结构异常/ })
    .and(page.locator('[aria-current="true"]')).waitFor({ timeout: 5000 });
  await assertImages(page, '.comparison img', 2);

  await page.getByRole('button', { name: '卷帘对比' }).click();
  const slider = page.getByRole('slider', { name: '卷帘裁剪比例' });
  const bounds = await slider.boundingBox();
  assert.ok(bounds);
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(bounds.x + bounds.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .77, y, { steps: 6 });
  await page.mouse.up();
  assert.equal(await slider.getAttribute('aria-valuenow'), '77');
  assert.equal(await page.locator('.wipe-layer').evaluate((element) => getComputedStyle(element).clipPath), 'inset(0px 23% 0px 0px)');
  await slider.focus();
  await slider.press('ArrowLeft');
  assert.equal(await slider.getAttribute('aria-valuenow'), '75');
  await page.getByRole('button', { name: '放大查细节' }).click();
  await page.getByRole('button', { name: '200%' }).click();
  assert.match(await page.locator('.pan-stage img').first().getAttribute('style') ?? '', /scale\(2\)/);
  await page.getByRole('button', { name: '全屏灯箱' }).click();
  await page.getByRole('dialog', { name: '放大查细节' }).waitFor();
  await page.keyboard.press('Escape');

  const remark = '检查商品结构，确认多余杯柄';
  await page.getByRole('button', { name: '确认坏例', exact: true }).click();
  await page.getByRole('textbox', { name: '复核备注' }).fill(remark);
  await page.getByRole('button', { name: '保存复核' }).click();
  await page.getByText('人工复核已保存', { exact: true }).waitFor();
  await page.reload();
  const note = page.getByRole('textbox', { name: '复核备注' });
  await note.waitFor();
  assert.equal(await note.inputValue(), remark);
  assert.equal(await page.getByRole('button', { name: '确认坏例', exact: true }).getAttribute('aria-pressed'), 'true');

  await page.evaluate("Object.defineProperty(navigator.clipboard, 'writeText', { value: () => Promise.reject(new Error('剪贴板授权被拒绝')) })");
  await page.getByRole('button', { name: '复制标准 Bug 单' }).click();
  const bug = page.getByRole('dialog', { name: '标准 Bug 单 Markdown' });
  await bug.getByText('已复制 ✓', { exact: true }).waitFor();
  assert.match(await bug.getByRole('textbox', { name: 'Bug 单 Markdown' }).inputValue(),
    /人工复核结论 确认坏例[\s\S]+检查商品结构，确认多余杯柄/);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '单条重新评估' }).click();
  await page.getByText('裁判结果已更新，请重新确认', { exact: true }).waitFor();

  await page.getByRole('button', { name: /LAB-04.*生成等待超时/ }).click();
  await page.getByText('生成超时 · 无生成图', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'AI 误判，改为通过' }).isDisabled(), true);
  assert.equal(await page.getByRole('button', { name: '单条重新评估' }).isDisabled(), true);
  await page.getByRole('button', { name: '单条重跑' }).click();
  await page.getByRole('link', { name: newBatchPath.split('/').at(-1) }).waitFor();
  await page.getByRole('link', { name: /前往复核工作台查看结果/ }).click();
  assert.notEqual(new URL(page.url()).pathname, newBatchPath);
  await page.getByRole('button', { name: '重置体验数据' }).click();
  await page.getByRole('button', { name: '确认重置' }).click();
  await page.getByText('已重置体验数据').waitFor();
  await page.getByRole('link', { name: '质量概览', exact: true }).click();
  await page.getByText('5 个批次 · 按执行次数计').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);

  assert.deepEqual(external, [], '不得尝试访问外部 HTTP/S');
  assert.deepEqual(errors, [], '浏览器控制台或页面异常');
});
