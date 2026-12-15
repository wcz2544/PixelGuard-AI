import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { labCases } from '../cases/lab-cases.js';
import { RunBatchSchema } from '../src/contracts.js';
import { summarizeBatch } from '../src/report/html-reporter.js';
import { runLabDemo } from '../src/runner.js';
import { JsonRunStore } from '../src/storage/json-store.js';

const expected = [
  ['LAB-01', 'SUCCESS', 'SUCCESS', 'PASS', false],
  ['LAB-02', 'SUCCESS', 'SUCCESS', 'PASS', true],
  ['LAB-03', 'SUCCESS', 'SUCCESS', 'BAD', false],
  ['LAB-04', 'TIMEOUT', 'SKIPPED', 'UNJUDGED', false],
  ['LAB-05', 'BLOCKED', 'SKIPPED', 'UNJUDGED', false],
];

async function assertPortClosed(url: string): Promise<void> {
  const { port, hostname } = new URL(url);
  await assert.rejects(new Promise<void>((resolve, reject) => {
    const socket = connect({ port: Number(port), host: hostname });
    socket.setTimeout(1000, () => socket.destroy(new Error('探测靶场监听端口超时。')));
    socket.once('error', reject);
    socket.once('connect', () => {
      socket.destroy();
      resolve();
    });
  }), { code: 'ECONNREFUSED' });
}

async function assertFilters(page: Page): Promise<void> {
  for (const { label, ids } of [
    { label: '画质坏例', ids: ['LAB-03'] },
    { label: '执行异常', ids: ['LAB-04', 'LAB-05'] },
    { label: '通过', ids: ['LAB-01', 'LAB-02'] },
    { label: '全部', ids: ['LAB-01', 'LAB-02', 'LAB-03', 'LAB-04', 'LAB-05'] },
  ]) {
    const button = page.getByRole('button', { name: label + ' ' + ids.length, exact: true });
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    const visible = await page.locator('article[data-case-id]:visible').evaluateAll(
      (cards) => cards.map((card) => card.getAttribute('data-case-id')),
    );
    assert.deepEqual(visible, ids);
    assert.equal(await page.locator('#filter-count').textContent(), ids.length + ' 条用例');
  }
}

test('连续三批离线执行、持久化与 file:// 报告回归（15 次用例）', { timeout: 120_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'PixelGuard 离线（回归） '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const browser = await chromium.launch();
  t.after(() => browser.close());

  assert.deepEqual(labCases.map(({ caseId, expectedExecutionStatus, expectedVerdict }) => [
    caseId, expectedExecutionStatus, expectedVerdict,
  ]), expected.map(([caseId, execution, , verdict]) => [caseId, execution, verdict]));

  for (let round = 1; round <= 3; round++) {
    await t.test('第 ' + round + ' 轮 · 5 条用例', async () => {
      const { batch, reportPath, labUrl } = await runLabDemo(root, false);
      await assertPortClosed(labUrl);
      assert.deepEqual(batch, await new JsonRunStore(root).load(batch.batchId));
      assert.deepEqual(batch.records.map(({ caseId, execution, judge }) => [
        caseId, execution.status, judge.status, judge.verdict, execution.fallbackUsed,
      ]), expected);

      for (const record of batch.records) {
        assert.equal(record.execution.locator, 'playwright');
        assert.equal(record.judge.source, 'replay');
        assert.equal(record.judge.model, 'offline-replay-v1');
        assert.equal(record.judge.rubricVersion, '1.0');
        if (record.execution.status === 'SUCCESS') {
          assert.equal(record.output.image?.captureMethod, 'lab_asset');
          assert.ok(record.judge.scores);
        } else {
          assert.equal(record.output.image, null);
          assert.equal(record.judge.scores, null);
        }
      }
      const timeout = batch.records.find(({ execution }) => execution.status === 'TIMEOUT')?.execution.generationMs;
      assert.ok(timeout !== undefined && timeout >= 2900 && timeout <= 4500, '超时应在约 3 秒触发，实际 ' + timeout);
      assert.deepEqual(batch.records.find(({ caseId }) => caseId === 'LAB-03')?.judge.defects.map(({ type }) => type),
        ['STRUCTURE_ERROR', 'SUBJECT_DRIFT', 'VISUAL_ARTIFACT']);
      const imagesDir = join(dirname(reportPath), 'images');
      const files = await readdir(imagesDir);
      assert.deepEqual(files.sort(), [
        'LAB-01-input.png', 'LAB-01-output.png', 'LAB-02-input.png', 'LAB-02-output.png',
        'LAB-03-input.png', 'LAB-03-output.png', 'LAB-04-input.png', 'LAB-05-input.png',
      ]);
      for (const file of files) assert.ok((await stat(join(imagesDir, file))).size < 100_000);
      const { averageDurationMs, ...metrics } = summarizeBatch(batch);
      assert.ok(averageDurationMs > 0);
      assert.deepEqual(metrics, {
        totalCases: 5, executionSuccessCount: 3, executionSuccessRate: 3 / 5,
        judgedCount: 3, badCount: 1, reviewCount: 0, passCount: 2, badRate: 1 / 3,
      });

      const context = await browser.newContext({ serviceWorkers: 'block' });
      try {
        const requests: string[] = [];
        const errors: Error[] = [];
        context.on('request', (request) => {
          if (/^https?:\/\//.test(request.url())) requests.push(request.url());
        });
        await context.route(/^https?:\/\//, (route) => route.abort());
        const page = await context.newPage();
        page.on('pageerror', (error) => errors.push(error));
        await page.goto(pathToFileURL(reportPath).href, { waitUntil: 'load' });
        assert.ok(await page.getByText('模拟裁判 / OFFLINE REPLAY', { exact: true }).isVisible());
        const imageStates = await page.locator('figure img').evaluateAll((images: HTMLImageElement[]) => (
          images.map(({ complete, naturalWidth, naturalHeight }) => ({ complete, naturalWidth, naturalHeight }))
        ));
        assert.deepEqual(imageStates, Array.from({ length: 8 }, () => ({
          complete: true, naturalWidth: 512, naturalHeight: 512,
        })));
        for (const path of await page.locator('figure img').evaluateAll((images) => images.map((img) => img.getAttribute('src')))) {
          assert.match(path ?? '', /^\.\/images\/LAB-\d\d-(input|output)\.png$/);
        }
        const embedded = RunBatchSchema.parse(JSON.parse(await page.locator('#pg-data').textContent() ?? ''));
        assert.equal(embedded.batchId, batch.batchId);
        assert.deepEqual(summarizeBatch(embedded), summarizeBatch(batch));
        await assertFilters(page);
        assert.deepEqual(requests, []);
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }
});
