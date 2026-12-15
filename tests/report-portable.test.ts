import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { RunBatchSchema } from '../src/contracts.js';
import { HtmlReporter } from '../src/report/html-reporter.js';
import { runLabDemo } from '../src/runner.js';

const replayHtml = '<!doctype html><meta charset="utf-8"><title>离线定位回放</title><h1>本地 Midscene 回放夹具</h1>';
const replayHref = './replays/LAB-03-midscene.html';
const sourcePrefix = 'PixelGuard 源目录（A） ';
const destinationPrefix = 'PixelGuard 迁移验收（Midscene.js 报告） ';

async function temporaryRoot(t: TestContext, prefix: string) {
  const parent = await realpath(tmpdir());
  const root = await mkdtemp(join(parent, prefix));
  const remove = async () => {
    const actual = await realpath(root);
    assert.equal(dirname(actual), parent);
    assert.ok(relative(parent, actual).startsWith(prefix));
    await rm(actual, { recursive: true });
  };
  let removed = false;
  t.after(async () => { if (!removed) await remove(); });
  return { root, remove: async () => { await remove(); removed = true; } };
}

async function makeReports(root: string) {
  const { batch, reportPath } = await runLabDemo(root, false);
  const replayDir = join(root, '模拟回放批次');
  await mkdir(replayDir);
  await cp(join(dirname(reportPath), 'images'), join(replayDir, 'images'), { recursive: true });
  const sourceReplay = join(root, '模拟 Midscene 源文件.html');
  await writeFile(sourceReplay, replayHtml, 'utf8');
  const review = batch.records.find(({ caseId }) => caseId === 'LAB-02');
  const bad = batch.records.find(({ caseId }) => caseId === 'LAB-03');
  assert.ok(review?.judge.scores && bad);
  review.judge.scores.visual = 3;
  review.judge.verdict = 'REVIEW';
  bad.midsceneReportPath = sourceReplay;
  bad.execution.message = '源文件 ' + sourceReplay + '；用户数据 C:\\Users\\' + userInfo().username + '\\private.txt';
  const replayReport = await new HtmlReporter(replayDir).render({ ...batch, batchId: 'portable-replay-test' });
  assert.equal(await readFile(join(replayDir, replayHref), 'utf8'), replayHtml);
  return { demo: reportPath, replay: replayReport, sourceReplay };
}

async function assertImages(page: Page) {
  const dimensions = await page.locator('article img').evaluateAll(async (nodes: HTMLImageElement[]) => {
    await Promise.all(nodes.map((node) => node.decode()));
    return nodes.map(({ naturalWidth, naturalHeight }) => [naturalWidth, naturalHeight]);
  });
  assert.deepEqual(dimensions, Array.from({ length: 8 }, () => [512, 512]));
}

async function assertDashboard(page: Page, hasReplay: boolean) {
  assert.equal(await page.getByText('模拟裁判 / OFFLINE REPLAY', { exact: true }).isVisible(), true);
  await assertImages(page);
  for (const chart of ['radar', 'defects']) {
    const svg = page.locator('svg[data-chart="' + chart + '"]');
    assert.equal(await svg.isVisible(), true);
    const bounds = await svg.boundingBox();
    assert.ok(bounds && bounds.width > 0 && bounds.height > 0);
  }
  const pass = hasReplay ? ['LAB-01'] : ['LAB-01', 'LAB-02'];
  const review = hasReplay ? ['LAB-02'] : [];
  for (const [label, ids] of [
    ['画质坏例', ['LAB-03']],
    ['待复核', review],
    ['执行异常', ['LAB-04', 'LAB-05']],
    ['通过', pass],
    ['全部', ['LAB-01', 'LAB-02', 'LAB-03', 'LAB-04', 'LAB-05']],
  ] as const) {
    const button = page.getByRole('button', { name: label + ' ' + ids.length, exact: true });
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await page.locator('article[data-case-id]:visible').evaluateAll(
      (cards) => cards.map((card) => card.getAttribute('data-case-id')),
    ), ids);
    assert.equal(await page.locator('#filter-count').textContent(), ids.length + ' 条用例');
  }

  const card = page.locator('article[data-case-id="LAB-03"]');
  const dialog = page.getByRole('dialog', { name: 'LAB-03 · 放大对比' });
  const open = card.getByRole('button', { name: '放大对比', exact: true });
  await open.click();
  await dialog.waitFor({ state: 'visible' });
  assert.equal(await dialog.locator('.prompt').textContent(), await card.locator('.prompt').textContent());
  assert.equal(await dialog.locator('.scores dt').count(), 5);
  assert.equal(await dialog.getByText(/STRUCTURE_ERROR/).isVisible(), true);
  assert.deepEqual(await dialog.locator('img').evaluateAll(async (images: HTMLImageElement[]) => {
    await Promise.all(images.map((image) => image.decode()));
    return images.map(({ alt, naturalWidth, naturalHeight }) => [alt, naturalWidth, naturalHeight]);
  }), [['商品原图', 512, 512], ['生成图', 512, 512]]);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await card.getByRole('button', { name: '放大生成图' }).click();
  await dialog.getByRole('button', { name: '关闭' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await open.click();
  await dialog.waitFor({ state: 'visible' });
  await page.mouse.click(2, 2);
  await dialog.waitFor({ state: 'hidden' });

  const copy = card.locator('button[data-bug-markdown]');
  const markdown = await copy.getAttribute('data-bug-markdown');
  assert.ok(markdown);
  assert.match(markdown, /LAB-03/);
  assert.match(markdown, /## 五维评分/);
  assert.match(markdown, /\|结构合理\|1\|/);
  assert.match(markdown, /STRUCTURE_ERROR/);
  await copy.click();
  await card.getByRole('button', { name: '已复制 ✓' }).waitFor({ state: 'visible' });
}

async function inspectReports(
  paths: { demo: string; replay: string; sourceReplay: string },
  forceClipboardFallback: boolean,
) {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const requests: string[] = [];
    const errors: Error[] = [];
    context.on('request', (request) => {
      if (/^https?:\/\//.test(request.url())) requests.push(request.url());
    });
    context.on('weberror', (error) => errors.push(error.error()));
    await context.route(/^https?:\/\//, (route) => route.abort());
    if (forceClipboardFallback) {
      await context.addInitScript(() => {
        if (navigator.clipboard) {
          navigator.clipboard.writeText = async () => { throw new Error('测试 file:// 剪贴板权限拒绝'); };
        }
        document.addEventListener('copy', () => {
          const buffer = document.activeElement;
          if (buffer instanceof HTMLTextAreaElement) document.body.dataset.copiedMarkdown = buffer.value;
        });
      });
    }
    const page = await context.newPage();
    await page.goto(pathToFileURL(paths.demo).href);
    await assertDashboard(page, false);
    assert.equal(await page.getByRole('link', { name: '查看 Midscene 视觉回放' }).count(), 0);
    if (forceClipboardFallback) {
      const markdown = await page.locator('[data-case-id="LAB-03"] [data-bug-markdown]').getAttribute('data-bug-markdown');
      assert.equal(await page.locator('body').getAttribute('data-copied-markdown'), markdown);
    }

    await page.goto(pathToFileURL(paths.replay).href);
    await assertDashboard(page, true);
    const source = await readFile(paths.replay, 'utf8');
    const embedded = await page.locator('#pg-data').textContent() ?? '';
    const record = RunBatchSchema.parse(JSON.parse(embedded)).records.find(({ caseId }) => caseId === 'LAB-03');
    assert.ok(record);
    assert.equal(record.execution.message, '[REDACTED]');
    assert.equal(record.midsceneReportPath, undefined);
    for (const content of [source, embedded]) {
      assert.doesNotMatch(content, /[a-z]:\\/i);
      assert.ok(!content.includes(paths.sourceReplay) && !content.includes('private.txt'));
      if (process.platform === 'win32') assert.ok(!content.includes(userInfo().username));
    }

    const link = page.getByRole('link', { name: '查看 Midscene 视觉回放' });
    assert.equal(await link.getAttribute('href'), replayHref);
    assert.equal(await link.getAttribute('target'), '_blank');
    assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
    const [replayPage] = await Promise.all([context.waitForEvent('page'), link.click()]);
    await replayPage.getByRole('heading', { name: '本地 Midscene 回放夹具' }).waitFor({ state: 'visible' });
    assert.equal(replayPage.url(), new URL(replayHref, pathToFileURL(paths.replay)).href);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

test('报告交互 · file:// 图表、筛选、对比、Bug 单和 Midscene 回放', { timeout: 90_000 }, async (t) => {
  const source = await temporaryRoot(t, sourcePrefix);
  await inspectReports(await makeReports(source.root), true);
});

test('迁移验收 · 删除源目录后从中文和全角括号路径离线访问', { timeout: 90_000 }, async (t) => {
  const source = await temporaryRoot(t, sourcePrefix);
  const destination = await temporaryRoot(t, destinationPrefix);
  const reports = await makeReports(source.root);
  const relocated = { ...reports };
  for (const key of ['demo', 'replay'] as const) {
    const from = dirname(reports[key]);
    const to = join(destination.root, relative(source.root, from));
    await cp(from, to, { recursive: true });
    relocated[key] = join(to, 'index.html');
  }
  await source.remove();
  await assert.rejects(stat(source.root), { code: 'ENOENT' });
  await inspectReports(relocated, false);
});
