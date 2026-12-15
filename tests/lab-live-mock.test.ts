import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { parseLabCaseIds } from '../src/cli.js';
import { RunBatchSchema } from '../src/contracts.js';
import { runLabLive } from '../src/runner.js';
import { locateWithMidscene } from '../src/targets/midscene-locator.js';
import { goodScores, mockOpenAI, sendCompletion } from './mock-openai.js';

const model = 'qwen3-vl-plus';
const locatorModel = 'fixture-qwen-locator';
const judgeKey = 'fixture-live-judge-key';
const locateKey = 'fixture-live-locate-key';

function localConfig(baseUrl: string, root: string): NodeJS.ProcessEnv {
  return {
    DASHSCOPE_API_KEY: judgeKey,
    DASHSCOPE_BASE_URL: baseUrl,
    VLM_JUDGE_MODEL: model,
    MIDSCENE_MODEL_API_KEY: locateKey,
    MIDSCENE_MODEL_BASE_URL: baseUrl + '/locator',
    MIDSCENE_MODEL_NAME: locatorModel,
    MIDSCENE_MODEL_FAMILY: 'qwen3-vl',
    MIDSCENE_RUN_DIR: join(root, 'Midscene 产物'),
  };
}

test('lab 模式替换视觉定位器，串行保存五条用例的真实 HTTP 裁判记录与报告', { timeout: 90_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'PixelGuard 在线（本地验证） '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const badImage = await readFile(new URL('../lab/assets/bad-anatomy.png', import.meta.url));
  const server = await mockOpenAI(({ body }, response) => {
    const user = body.messages.find(({ role }) => role === 'user')?.content;
    const output = Array.isArray(user) ? user.filter(({ type }) => type === 'image_url').at(-1) : undefined;
    const isBad = output?.image_url?.url === 'data:image/png;base64,' + badImage.toString('base64');
    sendCompletion(response, JSON.stringify({
      scores: isBad ? { ...goodScores, structure: 1 } : goodScores,
      verdict: isBad ? 'PASS' : 'BAD',
      defects: isBad ? [{ type: 'STRUCTURE_ERROR', evidence: '商品出现了两个杯柄。' }] : [],
      summary: isBad ? '商品结构异常。' : '生成图通过。',
    }));
  });
  t.after(server.close);
  const env = localConfig(server.baseUrl, root);
  const visualPages: Page[] = [];
  const { batch, reportPath } = await runLabLive({
    runsDir: root, headed: false, env,
    visualLocator: async (page, description, config) => {
      visualPages.push(page);
      assert.equal(new URL(page.url()).searchParams.get('fault'), 'layout_shift');
      assert.match(description, /立即创作/);
      assert.equal(config.midsceneModelBaseUrl, env.MIDSCENE_MODEL_BASE_URL);
      // 浏览器只能访问靶场 origin。裁判的同一 Mock 端点由 Node 侧访问。
      await assert.rejects(page.evaluate((url) => fetch(url + '/browser-probe'), server.baseUrl));
      await page.getByRole('button', { name: '立即创作', exact: true }).click();
    },
  });
  assert.match(batch.batchId, /^\d{8}-lab-/);
  assert.equal(batch.mode, 'lab');
  assert.equal(visualPages.length, 1);
  assert.ok(visualPages[0]?.isClosed());
  assert.deepEqual(batch.records.map(({ caseId, execution, judge }) => [
    caseId, execution.status, execution.locator, execution.fallbackUsed, judge.status, judge.verdict,
  ]), [
    ['LAB-01', 'SUCCESS', 'playwright', false, 'SUCCESS', 'PASS'],
    ['LAB-02', 'SUCCESS', 'midscene', true, 'SUCCESS', 'PASS'],
    ['LAB-03', 'SUCCESS', 'playwright', false, 'SUCCESS', 'BAD'],
    ['LAB-04', 'TIMEOUT', 'playwright', false, 'SKIPPED', 'UNJUDGED'],
    ['LAB-05', 'BLOCKED', 'playwright', false, 'SKIPPED', 'UNJUDGED'],
  ]);
  assert.equal(server.requests.length, 3);
  for (const request of server.requests) {
    assert.match(request.path ?? '', /\/v1\/chat\/completions$/);
    assert.equal(request.authorization, 'Bearer ' + judgeKey);
  }

  const json = await readFile(join(root, batch.batchId, 'runs.json'), 'utf8');
  assert.deepEqual(RunBatchSchema.parse(JSON.parse(json)), batch);
  const html = await readFile(reportPath, 'utf8');
  assert.match(html, /class="mode live">实时多模态裁判 \/ LIVE VLM · qwen3-vl-plus</);
  assert.match(html, /裁判模型 qwen3-vl-plus/);
  assert.doesNotMatch(html, /OFFLINE REPLAY/);
  for (const key of [judgeKey, locateKey]) assert.ok(!json.includes(key) && !html.includes(key));
  const embedded = html.match(/<script id="pg-data" type="application\/json">(.*?)<\/script>/s)?.[1];
  assert.ok(embedded);
  const reportBatch = RunBatchSchema.parse(JSON.parse(embedded));
  assert.deepEqual(reportBatch.records.map(({ judge }) => judge), batch.records.map(({ judge }) => judge));
  assert.ok(reportBatch.records.every(({ judge }) => judge.source === 'live' && judge.model === model));

  const caseIds = parseLabCaseIds(['--case', 'LAB-02,LAB-03']);
  const filtered = await runLabLive({
    runsDir: root, headed: false, env, caseIds,
    visualLocator: async (page) => {
      visualPages.push(page);
      throw new Error('模拟定位服务失败 ' + locateKey);
    },
  });
  assert.deepEqual(filtered.batch.records.map(({ caseId, execution, output, judge }) => [
    caseId, execution.status, execution.errorCode, output.image !== null, judge.status, judge.verdict,
  ]), [
    ['LAB-02', 'FAILED', 'MIDSCENE_LOCATE_FAILED', false, 'SKIPPED', 'UNJUDGED'],
    ['LAB-03', 'SUCCESS', undefined, true, 'SUCCESS', 'BAD'],
  ]);
  assert.equal(filtered.batch.records[0]?.execution.locator, 'midscene');
  assert.equal(filtered.batch.records[0]?.execution.fallbackUsed, true);
  assert.ok(visualPages[1]?.isClosed());
  assert.equal(server.requests.length, 4);
  assert.ok(!JSON.stringify(filtered.batch).includes(locateKey));
  assert.deepEqual(parseLabCaseIds(['--case', 'LAB-01']), ['LAB-01']);
  assert.throws(() => parseLabCaseIds(['--case', 'LAB-01,']), /用法/);
  await assert.rejects(runLabLive({ runsDir: root, caseIds: ['LAB-99'], env: {} }), /有效的靶场用例/);
  await assert.rejects(runLabLive({ runsDir: root, caseIds: ['LAB-01'], env: {} }), /模式需要配置/);
  await assert.rejects(runLabLive({ runsDir: root, env: { ...env, MIDSCENE_RUN_DIR: 'midscene_run' } }), /仓库外/);
});

test('真实 PlaywrightAgent 向本地 Mock 发送截图并完成一次视觉点击', { timeout: 60_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'PixelGuard Midscene（本地验证） '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const server = await mockOpenAI(({ body }, response) => {
    if (body.model === locatorModel) {
      // 靶场在 Playwright 默认 1280×720 视口下，右侧“立即创作”按钮的归一化坐标范围。
      sendCompletion(response, JSON.stringify({ bbox_2d: [842, 265, 902, 310] }));
    } else {
      sendCompletion(response, JSON.stringify({ scores: goodScores, defects: [], summary: '成图通过。' }));
    }
  });
  t.after(server.close);
  const env = localConfig(server.baseUrl, root);
  const originalRunDir = process.env.MIDSCENE_RUN_DIR;
  let replayPath: string | undefined;
  const { batch, reportPath } = await runLabLive({
    runsDir: root, caseIds: ['LAB-02'], env, headed: false,
    visualLocator: async (...args) => {
      const result = await locateWithMidscene(...args);
      replayPath = result?.reportPath;
      return result;
    },
  });
  const record = batch.records[0];
  assert.equal(record?.execution.status, 'SUCCESS', record?.execution.errorCode ?? undefined);
  assert.equal(record?.execution.locator, 'midscene');
  assert.equal(record?.execution.fallbackUsed, true);
  assert.equal(record?.judge.verdict, 'PASS');
  assert.deepEqual(server.requests.map(({ path, authorization, body }) => [path, authorization, body.model]), [
    ['/workspace/compatible-mode/v1/locator/chat/completions', 'Bearer ' + locateKey, locatorModel],
    ['/workspace/compatible-mode/v1/chat/completions', 'Bearer ' + judgeKey, model],
  ]);
  assert.match(JSON.stringify(server.requests[0]?.body.messages), /data:image\/\w+;base64,/);
  assert.equal(process.env.MIDSCENE_RUN_DIR, originalRunDir);
  const reports = await readdir(join(root, 'Midscene 产物', 'report'));
  assert.ok(replayPath);
  assert.equal(dirname(replayPath), join(root, 'Midscene 产物', 'report'));
  assert.ok(reports.includes(basename(replayPath)) && replayPath.endsWith('.html'));

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(reportPath).href);
    const badge = page.getByText('实时多模态裁判 / LIVE VLM · qwen3-vl-plus', { exact: true });
    assert.ok(await badge.isVisible());
    assert.equal(await badge.evaluate((element) => getComputedStyle(element).backgroundColor), 'rgb(166, 229, 212)');
    assert.ok(await page.getByText('模式 lab · 裁判模型 qwen3-vl-plus', { exact: true }).isVisible());
  } finally {
    await browser.close();
  }
});
