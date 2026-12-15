import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import type { Page } from 'playwright';
import { parseMeituArgs } from '../src/cli.js';
import { loadConfig } from '../src/config.js';
import { RunBatchSchema } from '../src/contracts.js';
import { runMeituReal } from '../src/runner.js';
import type { VisualLocator } from '../src/targets/midscene-locator.js';
import { goodScores, mockOpenAI, sendCompletion } from './mock-openai.js';

const assets = fileURLToPath(new URL('../lab/assets/', import.meta.url));
const cookieName = 'pixelguard-test-session';
const cookieValue = 'offline-fixture';
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>本地美图测试页</title>
<style>input[type=file], [hidden] { display: none; } img, canvas { width: 320px; height: 320px; }</style>
<div id="portal">商品工具卡片</div>
<main data-testid="product-workbench" hidden>
  <button id="upload-product">选择原图</button><input id="product" type="file" name="product">
  <button data-mode="solid">纯色背景</button><button data-mode="text">文字生场景</button>
  <button data-mode="reference">参考图生场景</button>
  <input id="color" aria-label="背景颜色" type="color" hidden>
  <textarea aria-label="场景描述" hidden></textarea>
  <button id="upload-reference" hidden>选择场景素材</button><input id="reference" type="file">
  <select aria-label="生成张数"><option value="1">1 张</option><option value="4" selected>4 张</option></select>
  <button id="generate">开始生成</button><p role="status"></p>
  <section data-testid="generation-result">
    <img id="old" src="/asset/old.png" alt="历史生成图">
    <img id="pending" alt="等待的新图" hidden>
    <canvas width="320" height="320"></canvas>
  </section>
</main>
<script>
  const byId = (id) => document.getElementById(id);
  const fault = new URLSearchParams(location.search).get('fault');
  const workspace = document.querySelector('main');
  const modeButtons = [...document.querySelectorAll('[data-mode]')];
  const status = document.querySelector('[role=status]');
  const prompt = document.querySelector('textarea');
  const color = byId('color');
  const canvas = document.querySelector('canvas');
  const paint = (background, foreground) => {
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = background; ctx.fillRect(0, 0, 320, 320);
    ctx.fillStyle = foreground; ctx.fillRect(100, 120, 160, 180);
  };
  paint('gray', 'black');
  let mode;
  byId('portal').onclick = () => { byId('portal').hidden = true; workspace.hidden = false; };
  byId('upload-product').onclick = () => byId('product').click();
  byId('upload-reference').onclick = () => byId('reference').click();
  for (const button of modeButtons) button.onclick = () => {
    mode = button.dataset.mode;
    color.hidden = mode !== 'solid';
    prompt.hidden = mode !== 'text';
    byId('upload-reference').hidden = mode !== 'reference';
  };
  byId('generate').onclick = async () => {
    document.body.dataset.submitted = 'yes';
    const response = await fetch('/submit', { method: 'POST', body: JSON.stringify({
      mode, fault, quantity: document.querySelector('select').value, color: color.value,
      product: byId('product').files[0]?.name, reference: byId('reference').files[0]?.name, prompt: prompt.value,
    }) });
    if (!response.ok) { status.textContent = '生成失败'; return; }
    if (fault === 'timeout') {
      // 新缩略图、非结果区的高清图和已存在的结果都不能被当作新成图。
      const small = byId('pending'); small.src = '/thumbnail.svg'; small.hidden = false;
      const unrelated = new Image(); unrelated.src = '/asset/unrelated.png'; document.body.append(unrelated);
      return;
    }
    const message = { expired: '登录已过期，请先登录', quota: '生成权益不足', content: '内容不合规', failed: '生成失败' }[fault];
    if (message) { status.textContent = message; return; }
    if (mode === 'text') {
      paint('#deb887', '#da8150');
      setTimeout(() => paint('#a67549', '#d43738'), 30);
    } else {
      const image = byId('pending'); image.src = '/asset/new.png'; image.hidden = false;
    }
  };
</script></html>`;

interface Submission {
  mode: string;
  fault: string | null;
  quantity: string;
  color: string;
  product: string;
  reference?: string;
  prompt: string;
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'PixelGuard Meitu（离线验证） '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const good = await readFile(join(assets, 'good.png'));
  const input = await readFile(join(assets, 'input.png'));
  const submissions: Submission[] = [];
  const visits: string[] = [];
  const target = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/submit' && request.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      submissions.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Submission);
      response.writeHead(204).end();
    } else if (url.pathname === '/thumbnail.svg') {
      response.writeHead(200, { 'Content-Type': 'image/svg+xml' })
        .end('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="red"/></svg>');
    } else if (url.pathname.startsWith('/asset/')) {
      response.writeHead(200, { 'Content-Type': 'image/png' }).end(url.pathname === '/asset/old.png' ? input : good);
    } else if (url.pathname === '/') {
      visits.push(url.pathname);
      const loggedIn = request.headers.cookie?.includes(`${cookieName}=${cookieValue}`);
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const fault = url.searchParams.get('fault');
      if (!loggedIn || fault === 'auth') {
        response.end('<!doctype html><meta charset="utf-8"><section role="dialog">请先登录 · 扫码登录</section>');
      } else if (fault === 'qr') {
        response.end('<!doctype html><meta charset="utf-8"><img alt="微信登录二维码" src="/thumbnail.svg" width="128" height="128">');
      } else {
        response.end(html);
      }
    } else {
      response.writeHead(404).end();
    }
  });
  await once(target.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise<void>((resolve, reject) => {
    target.close((error) => error ? reject(error) : resolve());
    target.closeAllConnections();
  }));
  const { port } = target.address() as AddressInfo;
  const entryUrl = `http://127.0.0.1:${port}/`;

  const vlm = await mockOpenAI(({ body }, response) => {
    assert.equal(body.model, 'fixture-meitu-judge');
    sendCompletion(response, JSON.stringify({ scores: goodScores, defects: [], summary: '本地样例通过。' }));
  });
  t.after(vlm.close);
  const statePath = join(root, 'fixture-state.json');
  await writeFile(statePath, JSON.stringify({
    cookies: [{ name: cookieName, value: cookieValue, domain: '127.0.0.1', path: '/', expires: -1,
      httpOnly: true, secure: false, sameSite: 'Lax' }], origins: [],
  }), 'utf8');
  const reportPath = join(root, 'private-midscene-report.html');
  await writeFile(reportPath, '<title>Mock Midscene</title>', 'utf8');
  const visualCalls: Array<{ page: Page; description: string }> = [];
  const visualLocator: VisualLocator = async (page, description) => {
    visualCalls.push({ page, description });
    assert.equal(await page.locator('body').getAttribute('data-submitted'), null);
    if (description.includes('工作台')) await page.locator('#portal').click();
    else if (description.includes('参考场景图')) await page.locator('#upload-reference').click();
    else assert.fail(`没有相应的 Mock 视觉控件 ${description}`);
    return { reportPath };
  };

  const options = {
    runsDir: join(root, 'runs'), headed: false, visualLocator, generationTimeoutMs: 2500, pollIntervalMs: 40,
    env: {
      DASHSCOPE_API_KEY: 'fixture-meitu-judge-key', DASHSCOPE_BASE_URL: vlm.baseUrl, VLM_JUDGE_MODEL: 'fixture-meitu-judge',
      MIDSCENE_MODEL_BASE_URL: vlm.baseUrl, MEITU_ENTRY_URL: entryUrl, PIXELGUARD_AUTH_PATH: statePath,
      MIDSCENE_RUN_DIR: join(root, 'private-midscene'), LOCALAPPDATA: root,
    },
  };
  return { root, options, submissions, visits, visualCalls, vlm, reportPath };
}

test('美图缺失登录态时给出中文扫码指引，浏览器和裁判均无请求', async (t) => {
  const { root, options, visits, vlm } = await fixture(t);
  await assert.rejects(runMeituReal({ ...options, env: {
    ...options.env, PIXELGUARD_AUTH_PATH: join(root, 'missing-state.json'),
  } }), /请先运行 npm\.cmd run login 手动扫码登录/);
  assert.equal(visits.length, 0);
  assert.equal(vlm.requests.length, 0);
});

test('美图三个场景离线成图、裁判和参考图报告', { timeout: 60_000 }, async (t) => {
  const { options, submissions, visualCalls, vlm, reportPath: privateReport } = await fixture(t);
  const result = await runMeituReal({ ...options, ...parseMeituArgs(['--all']) });
  const { batch, reportPath } = result;
  assert.match(batch.batchId, /^\d{8}-real-/);
  assert.equal(batch.target, 'meitu');
  assert.deepEqual(batch.records.map(({ caseId, execution, output, judge }) => [
    caseId, execution.status, execution.locator, execution.fallbackUsed, output.image?.captureMethod, judge.verdict,
  ]), [
    ['MT-01', 'SUCCESS', 'midscene', true, 'element_screenshot', 'PASS'],
    ['MT-02', 'SUCCESS', 'midscene', true, 'canvas_screenshot', 'PASS'],
    ['MT-03', 'SUCCESS', 'midscene', true, 'element_screenshot', 'PASS'],
  ]);
  assert.deepEqual(submissions.map(({ mode, product, quantity, reference }) => [mode, product, quantity, reference]), [
    ['solid', 'MT-01-input.png', '1', undefined], ['text', 'MT-02-input.png', '1', undefined],
    ['reference', 'MT-03-input.png', '1', 'MT-03-ref.png'],
  ]);
  assert.equal(submissions[0]?.color, '#add8e6');
  assert.equal(submissions[1]?.prompt, batch.records[1]?.input.prompt);
  assert.equal(visualCalls.length, 4);
  assert.ok(visualCalls.every(({ page }) => page.isClosed()));
  assert.equal(vlm.requests.length, 3);
  const lastContent = vlm.requests.at(-1)?.body.messages[1]?.content;
  assert.ok(Array.isArray(lastContent));
  assert.deepEqual(lastContent.filter(({ type }) => type === 'text').slice(1).map(({ text }) => text), ['商品原图', '参考场景图', '生成图']);
  const batchDir = join(options.runsDir, batch.batchId);
  const persisted = JSON.parse(await readFile(join(batchDir, 'runs.json'), 'utf8'));
  assert.deepEqual(RunBatchSchema.parse(persisted), batch);
  assert.ok(batch.records.every(({ midsceneReportPath }) => midsceneReportPath === privateReport));
  const reference = await readFile(join(batchDir, 'images', 'MT-03-ref.png'));
  assert.deepEqual(reference, await readFile(join(assets, 'ref-scene.png')));
  assert.deepEqual([reference.readUInt32BE(16), reference.readUInt32BE(20)], [512, 512]);
  assert.ok(reference.length < 100_000);
  const report = await readFile(reportPath, 'utf8');
  const embedded = report.match(/<script id="pg-data" type="application\/json">(.*?)<\/script>/s)?.[1];
  assert.ok(embedded);
  const publicBatch = RunBatchSchema.parse(JSON.parse(embedded));
  assert.ok(publicBatch.records.every((record) => record.midsceneReportPath === undefined));
  assert.ok(!report.includes('private-midscene-report') && !report.includes(cookieValue));

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(reportPath).href);
    const comparison = page.locator('[data-case-id="MT-03"] .comparison');
    const images = comparison.locator('img');
    assert.deepEqual(await comparison.locator('figcaption').allTextContents(), ['商品原图', '参考场景图', '生成图']);
    assert.ok(await images.evaluateAll((nodes: HTMLImageElement[]) => nodes.every((image) => image.complete && image.naturalWidth >= 256)));
    assert.equal(await comparison.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length), 3);
    await page.setViewportSize({ width: 400, height: 800 });
    assert.equal(await comparison.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length), 1);
  } finally {
    await browser.close();
  }
});

test('美图登录、合规、额度和生成异常映射，所有已提交用例只点击一次', { timeout: 60_000 }, async (t) => {
  const { options, submissions, visualCalls, vlm } = await fixture(t);
  for (const [fault, status, code] of [
    ['auth', 'BLOCKED', 'AUTH_REQUIRED'], ['qr', 'BLOCKED', 'AUTH_REQUIRED'], ['expired', 'BLOCKED', 'AUTH_REQUIRED'],
    ['quota', 'BLOCKED', 'QUOTA_EXHAUSTED'], ['content', 'BLOCKED', 'CONTENT_BLOCKED'],
    ['failed', 'FAILED', 'GENERATION_FAILED'], ['timeout', 'TIMEOUT', 'GENERATION_TIMEOUT'],
  ] as const) {
    const previousSubmissions = submissions.length;
    const previousVisualCalls = visualCalls.length;
    const { batch } = await runMeituReal({ ...options, entryUrl: `${options.env.MEITU_ENTRY_URL}?fault=${fault}` });
    assert.deepEqual(batch.records.map(({ caseId, execution, output, judge }) => [
      caseId, execution.status, execution.errorCode, output.image, judge.status,
    ]), [['MT-01', status, code, null, 'SKIPPED']]);
    assert.equal(vlm.requests.length, 0);
    const expectedSubmissions = fault === 'auth' || fault === 'qr' ? 0 : 1;
    assert.equal(submissions.length - previousSubmissions, expectedSubmissions);
    assert.equal(visualCalls.length - previousVisualCalls, expectedSubmissions);
  }
  assert.ok(visualCalls.every(({ page }) => page.isClosed()));
});

test('美图专用持久化配置可复用本地会话', { timeout: 30_000 }, async (t) => {
  const { root, options, submissions, vlm } = await fixture(t);
  const env = { ...options.env, PIXELGUARD_AUTH_PATH: join(root, 'unused-state.json'), PIXELGUARD_MEITU_PERSISTENT: '1' };
  const { meituProfileDir } = loadConfig('real', env);
  const context = await chromium.launchPersistentContext(meituProfileDir, { headless: true });
  try {
    await context.addCookies([{ name: cookieName, value: cookieValue, url: env.MEITU_ENTRY_URL,
      expires: Math.floor(Date.now() / 1000) + 60 * 60 }]);
  } finally {
    await context.close();
  }
  const { batch } = await runMeituReal({ ...options, env });
  assert.deepEqual(batch.records.map(({ caseId, execution }) => [caseId, execution.status]), [['MT-01', 'SUCCESS']]);
  assert.equal(submissions.length, 1);
  assert.equal(vlm.requests.length, 1);
});

test('美图 CLI 仅在显式选择时扩展用例范围', async () => {
  assert.deepEqual(parseMeituArgs([]), {});
  assert.deepEqual(parseMeituArgs(['--case', 'MT-01,MT-02,MT-03']), { caseIds: ['MT-01', 'MT-02', 'MT-03'] });
  assert.throws(() => parseMeituArgs(['--all', '--case', 'MT-02']), /用法/);
  assert.throws(() => parseMeituArgs(['--case', 'MT-99']), /用法/);
  await assert.rejects(runMeituReal({ caseIds: ['MT-01', 'MT-99'], env: {} }), /有效的美图用例/);
});
