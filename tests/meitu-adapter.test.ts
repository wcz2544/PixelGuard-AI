import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
import { RunBatchSchema, SCHEMA_VERSION } from '../src/contracts.js';
import { rejudgeBatch, runMeituReal } from '../src/runner.js';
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

const roboneoHtml = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>本地 Roboneo 测试页</title>
<style>
  [hidden], input[type=file] { display: none; }
  [contenteditable] { min-height: 30px; }
  img, canvas { width: 320px; height: 320px; }
  .preview, .avatar { width: 48px; height: 48px; }
  .answer { width: 420px; height: 380px; }
  #canvas-guide { position: absolute; top: 0; left: 0; background: magenta; width: 300px; height: 200px; }
</style>
<nav></nav><section class="x-design-template-list"><img src="/asset/old.png" alt="已有模板"></section>
<article>生成失败时，可以修改需求。请遵守敏感内容使用说明。</article>
<section id="conversation" style="position: relative"></section>
<button id="unrelated">我知道了</button>
<dialog id="notice"><p>设计室功能更新公告</p><button>我知道了</button></dialog>
<form class="x-design-roboneo-chat-form" hidden>
  <input type="file" id="unused">
  <input type="file" class="x-design-roboneo-file-input" multiple accept="image/png,image/jpeg">
  <div role="textbox" contenteditable="true" data-placeholder="请输入你的设计需求"></div>
  <p>请避免输入敏感内容。如果生成失败，可修改需求。</p>
  <button class="x-design-roboneo-button-primary" disabled>发送</button>
</form>
<script>
  const fault = new URLSearchParams(location.search).get('fault');
  const form = document.querySelector('form');
  const notice = document.querySelector('#notice');
  const editor = form.querySelector('[contenteditable]');
  const send = form.querySelector('button');
  const file = form.querySelector('.x-design-roboneo-file-input');
  const conversation = document.querySelector('#conversation');
  const previews = [];
  let files = [];
  let prompt = '';
  let latePreview;
  const addImage = (src, parent = conversation, className = '') => {
    const image = new Image();
    image.className = className;
    image.src = src;
    parent.append(image);
    return image;
  };
  const dataUrl = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  const trap = () => fetch('/unexpected-click', { method: 'POST' });
  document.querySelector('#unrelated').onclick = trap;
  notice.querySelector('button').onclick = () => {
    notice.close();
    document.body.dataset.noticeClosed = 'yes';
  };
  if (fault === 'login-dialog') {
    notice.innerHTML = '<p>请先登录</p><button>我知道了</button><button>登录</button><button>充值</button>';
    for (const button of notice.querySelectorAll('button')) button.onclick = trap;
  }
  const paint = (canvas, color) => {
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 320, 320);
    ctx.fillStyle = color; ctx.fillRect(30, 40, 180, 180);
  };
  const cleanClass = 'roboneo-ui-BaseMediaRenderer-image';
  const addGuide = (label) => {
    const guide = document.createElement('aside');
    guide.id = 'canvas-guide';
    guide.setAttribute('role', 'tooltip');
    guide.innerHTML = '<p>快捷生成功能上线啦</p><button>' + label + '</button>';
    guide.querySelector('button').onclick = () => {
      guide.remove();
      fetch('/guide-dismissed', { method: 'POST' });
    };
    conversation.append(guide);
  };
  if (location.pathname === '/chat/mock') {
    addImage(sessionStorage.getItem('reference'), conversation);
    setTimeout(() => addImage('/asset/final.png', conversation, 'answer'), 360);
  } else {
    setTimeout(() => { form.hidden = false; notice.showModal(); }, 120);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 320;
    conversation.append(canvas);
    paint(canvas, 'gray');
    if (fault?.startsWith('clean-')) addImage('/asset/old.png', conversation, cleanClass);
    file.onchange = async () => {
      files = Array.from(file.files);
      const sources = await Promise.all(files.map((item, index) => index === 0 ? URL.createObjectURL(item) : dataUrl(item)));
      setTimeout(() => {
        for (const source of sources) previews.push(addImage(source, form, 'preview'));
      }, 180);
    };
    editor.oninput = () => {
      prompt = editor.textContent;
      if (prompt.trim() && !latePreview) latePreview = addImage('/asset/late-preview.png', form, 'preview');
      send.disabled = !prompt.trim() || previews.length !== files.length || files.length === 0;
    };
    form.onsubmit = async (event) => {
      event.preventDefault();
      document.body.dataset.submitted = 'yes';
      await fetch('/roboneo-submit', { method: 'POST', body: JSON.stringify({
        files: files.map(({ name }) => name), prompt, noticeClosed: document.body.dataset.noticeClosed,
      }) });
      const message = { expired: '登录已过期，请先登录', quota: '生成权益不足', content: '包含敏感内容', failed: '未能生成图片' }[fault];
      if (message) {
        const alert = document.createElement('p');
        alert.setAttribute('role', 'alert');
        alert.textContent = message;
        (fault === 'quota' ? form : conversation).append(alert);
        return;
      }
      if (previews.length === 2) {
        sessionStorage.setItem('reference', previews[1].src);
        location.href = '/chat/mock';
        return;
      }
      // 提交后对话区会重用上传图，可能放大到符合结果图阈值。
      for (const preview of [...previews, latePreview]) addImage(preview.src);
      addImage('/asset/avatar.png', conversation, 'avatar');
      addImage('/thumbnail.svg');
      addImage('/asset/nav.png', document.querySelector('nav'));
      addImage('/asset/template.png', document.querySelector('.x-design-template-list'));
      if (fault === 'timeout') return;
      if (fault?.startsWith('clean-')) {
        const uploaded = addImage('/asset/other-upload.png', conversation, cleanClass + ' preview');
        uploaded.alt = files[0].name;
        const enlargedUpload = addImage('/asset/enlarged-upload.png', conversation, cleanClass);
        enlargedUpload.alt = files[0].name;
        const draft = addImage('/asset/clean-draft.png', conversation, cleanClass);
        draft.alt = '浅蓝背景红色马克杯';
        draft.style.width = fault === 'clean-png' ? '120px' : '320px';
        await draft.decode();
        addImage('/asset/ordinary-result.png');
        paint(canvas, 'orange');
        addGuide('我知道了');
        setTimeout(async () => {
          draft.src = fault === 'clean-blob'
            ? URL.createObjectURL(await (await fetch('/asset/clean.png')).blob())
            : fault === 'clean-jpeg' ? '/asset/clean.jpg' : '/asset/clean.png';
        }, 350);
      } else if (files[0].name.startsWith('MT-02')) {
        setTimeout(() => {
          paint(canvas, 'blue');
          addGuide('好的');
          const confirmation = document.createElement('div');
          confirmation.setAttribute('role', 'dialog');
          confirmation.innerHTML = '<p>是否删除历史？</p><button>好的</button>';
          confirmation.querySelector('button').onclick = trap;
          document.body.append(confirmation);
        }, 120);
        setTimeout(() => paint(canvas, 'orange'), 550);
      } else {
        const draft = addImage('/asset/draft.png');
        setTimeout(() => draft.remove(), 850);
        setTimeout(() => addImage('/asset/final.png', conversation, 'answer'), 360);
      }
    };
  }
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

interface RoboneoSubmission {
  files: string[];
  prompt: string;
  noticeClosed: string;
}

async function fixture(t: TestContext, jpeg?: Buffer) {
  const root = await mkdtemp(join(tmpdir(), 'PixelGuard Meitu（离线验证） '));
  t.after(() => rm(root, { recursive: true, force: true }));
  const good = await readFile(join(assets, 'good.png'));
  const input = await readFile(join(assets, 'input.png'));
  const submissions: Submission[] = [];
  const roboneoSubmissions: RoboneoSubmission[] = [];
  const visits: string[] = [];
  const unexpectedClicks: string[] = [];
  const guideDismissals: string[] = [];
  const assetRequests: string[] = [];
  const target = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'POST' && (url.pathname === '/submit' || url.pathname === '/roboneo-submit')) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const payload: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (url.pathname === '/submit') submissions.push(payload as Submission);
      else roboneoSubmissions.push(payload as RoboneoSubmission);
      response.writeHead(204).end();
    } else if (url.pathname === '/unexpected-click' && request.method === 'POST') {
      unexpectedClicks.push(url.pathname);
      response.writeHead(204).end();
    } else if (url.pathname === '/guide-dismissed' && request.method === 'POST') {
      guideDismissals.push(url.pathname);
      response.writeHead(204).end();
    } else if (url.pathname === '/thumbnail.svg') {
      response.writeHead(200, { 'Content-Type': 'image/svg+xml' })
        .end('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="red"/></svg>');
    } else if (url.pathname.startsWith('/asset/')) {
      assetRequests.push(url.pathname);
      if (url.pathname === '/asset/clean.jpg') {
        response.writeHead(jpeg ? 200 : 404, { 'Content-Type': 'image/jpeg' }).end(jpeg);
      } else {
        const image = ['/asset/old.png', '/asset/clean-draft.png', '/asset/ordinary-result.png',
          '/asset/other-upload.png', '/asset/enlarged-upload.png'].includes(url.pathname) ? input : good;
        response.writeHead(200, { 'Content-Type': 'image/png' }).end(image);
      }
    } else if (url.pathname === '/' || url.pathname === '/chat/mock') {
      visits.push(url.pathname);
      const loggedIn = request.headers.cookie?.includes(`${cookieName}=${cookieValue}`);
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const fault = url.searchParams.get('fault');
      if (!loggedIn || fault === 'auth') {
        response.end('<!doctype html><meta charset="utf-8"><section role="dialog">请先登录 · 扫码登录</section>');
      } else if (fault === 'qr') {
        response.end('<!doctype html><meta charset="utf-8"><img alt="微信登录二维码" src="/thumbnail.svg" width="128" height="128">');
      } else if (url.searchParams.has('roboneo') || url.pathname === '/chat/mock') {
        response.end(roboneoHtml);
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
    else if (description.includes('参考场景图')) {
      if (new URL(page.url()).searchParams.get('fault') === 'slow-chooser') {
        await new Promise<void>((resolve) => setTimeout(resolve, 5200));
      }
      await page.locator('#upload-reference').click();
    } else if (description === '点击页面中央的「请输入你的设计需求」输入框区域') {
      const previews = page.locator('form img.preview');
      const count = await page.locator('input.x-design-roboneo-file-input')
        .evaluate((input: HTMLInputElement) => input.files?.length);
      assert.ok(count && count > 0);
      assert.equal(await previews.count(), count);
      assert.equal(await page.locator('#notice').isVisible(), false);
      if (count === 2) await page.getByRole('textbox').click();
      // 单图用例模拟视觉定位未聚焦，并移除原预览，检验第一次快照仍可排除原图。
      else await previews.evaluateAll((nodes) => nodes.forEach((node) => node.remove()));
    }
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
  return { root, options, submissions, roboneoSubmissions, unexpectedClicks, visits, visualCalls, vlm, reportPath,
    assetRequests, guideDismissals };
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
    await page.locator('[data-case-id="MT-03"]').getByRole('button', { name: '放大对比', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'MT-03 · 放大对比' });
    assert.deepEqual(await dialog.locator('figcaption').allTextContents(), ['商品原图', '参考场景图', '生成图']);
    assert.equal(await dialog.locator('.comparison').evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length), 3);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 400, height: 800 });
    assert.equal(await comparison.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length), 1);
  } finally {
    await browser.close();
  }
});

test('美图登录、合规、额度和生成异常映射，所有已提交用例只点击一次', async (t) => {
  const { options, submissions, visualCalls, vlm } = await fixture(t);
  for (const [fault, status, code] of [
    ['auth', 'BLOCKED', 'AUTH_REQUIRED'], ['qr', 'BLOCKED', 'AUTH_REQUIRED'], ['expired', 'BLOCKED', 'AUTH_REQUIRED'],
    ['quota', 'BLOCKED', 'QUOTA_EXHAUSTED'], ['content', 'BLOCKED', 'CONTENT_BLOCKED'],
    ['failed', 'FAILED', 'GENERATION_FAILED'], ['timeout', 'TIMEOUT', 'GENERATION_TIMEOUT'],
  ] as const) {
    await t.test(fault, { timeout: 20_000 }, async () => {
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
    });
  }
  assert.ok(visualCalls.every(({ page }) => page.isClosed()));
});

test('Roboneo 单图、双图与画布离线成图，每个用例只视觉聚焦和提交一次', { timeout: 60_000 }, async (t) => {
  const { options, submissions, roboneoSubmissions, visits, visualCalls, vlm, reportPath,
    guideDismissals, unexpectedClicks } = await fixture(t);
  const result = await runMeituReal({ ...options, all: true, generationTimeoutMs: 8000,
    entryUrl: `${options.env.MEITU_ENTRY_URL}?roboneo=1` });
  assert.deepEqual(result.batch.records.map(({ caseId, execution, output, judge, midsceneReportPath }) => [
    caseId, execution.status, execution.locator, execution.fallbackUsed, output.image?.captureMethod, judge.verdict,
    midsceneReportPath,
  ]), [
    ['MT-01', 'SUCCESS', 'midscene', true, 'element_screenshot', 'PASS', reportPath],
    ['MT-02', 'SUCCESS', 'midscene', true, 'canvas_screenshot', 'PASS', reportPath],
    ['MT-03', 'SUCCESS', 'midscene', true, 'element_screenshot', 'PASS', reportPath],
  ]);
  assert.equal(submissions.length, 0);
  assert.deepEqual(roboneoSubmissions.map(({ files, noticeClosed }) => [files, noticeClosed]), [
    [['MT-01-input.png'], 'yes'],
    [['MT-02-input.png'], 'yes'],
    [['MT-03-input.png', 'MT-03-ref.png'], 'yes'],
  ]);
  assert.equal(visualCalls.length, 3);
  assert.ok(visualCalls.every(({ description, page }) => (
    description === '点击页面中央的「请输入你的设计需求」输入框区域' && page.isClosed()
  )));
  assert.ok(visits.includes('/chat/mock'));
  assert.equal(guideDismissals.length, 1);
  assert.deepEqual(unexpectedClicks, []);
  assert.equal(vlm.requests.length, 3);
  for (const [index, record] of result.batch.records.entries()) {
    const submission = roboneoSubmissions[index];
    assert.ok(submission);
    const referenceHint = record.caseId === 'MT-03' ? ' 第一张上传图是商品原图，第二张是参考场景图。' : '';
    assert.equal(submission.prompt, `${record.input.prompt}${referenceHint} 请直接生成 1 张高清商品图，不要生成多张套图。`);
    assert.equal(record.output.image?.path, `images/${record.caseId}-output.png`);
    const png = await readFile(join(options.runsDir, result.batch.batchId, record.output.image.path));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], record.caseId === 'MT-02' ? [320, 320] : [420, 380]);
  }
  const referenceContent = vlm.requests.at(-1)?.body.messages[1]?.content;
  assert.ok(Array.isArray(referenceContent));
  assert.deepEqual(referenceContent.filter(({ type }) => type === 'text').slice(1).map(({ text }) => text), [
    '商品原图', '参考场景图', '生成图',
  ]);
});

test('Roboneo 优先保存稳定的对话流成图，PNG、JPEG 和 Blob 均输出无遮挡 PNG', { timeout: 60_000 }, async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const jpegUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 320;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#add8e6';
    context.fillRect(0, 0, 320, 320);
    context.fillStyle = '#bc3030';
    context.fillRect(100, 100, 120, 120);
    return canvas.toDataURL('image/jpeg', 0.95);
  });
  const { options, assetRequests, roboneoSubmissions, guideDismissals, vlm } = await fixture(t, Buffer.from(jpegUrl.split(',')[1]!, 'base64'));
  const good = await readFile(join(assets, 'good.png'));
  for (const [format, method] of [['png', 'download'], ['jpeg', 'download'], ['blob', 'element_screenshot']] as const) {
    assetRequests.length = 0;
    const { batch } = await runMeituReal({ ...options, generationTimeoutMs: 8000,
      entryUrl: `${options.env.MEITU_ENTRY_URL}?roboneo=1&fault=clean-${format}` });
    const record = batch.records[0];
    assert.equal(record?.execution.status, 'SUCCESS');
    assert.equal(record.output.image?.captureMethod, method);
    assert.equal(record.output.image.path, 'images/MT-01-output.png');
    assert.equal(record.judge.status, 'SUCCESS');
    const png = await readFile(join(options.runsDir, batch.batchId, record.output.image.path));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    if (format === 'png') assert.deepEqual(png, good);
    const decoded = await page.evaluate(async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return { size: [canvas.width, canvas.height], corner: [...context.getImageData(5, 5, 1, 1).data],
        center: [...context.getImageData(150, 150, 1, 1).data] };
    }, 'data:image/png;base64,' + png.toString('base64'));
    if (format === 'jpeg') {
      assert.deepEqual(decoded.size, [320, 320]);
      assert.ok(decoded.corner[2]! > 210 && decoded.center[0]! > 170 && decoded.center[2]! < 60);
    } else {
      assert.deepEqual(decoded.size, [512, 512]);
    }
    assert.equal(assetRequests.filter((path) => path === '/asset/clean-draft.png').length, 1);
    assert.equal(assetRequests.filter((path) => path === (format === 'jpeg' ? '/asset/clean.jpg' : '/asset/clean.png')).length,
      format === 'blob' ? 1 : 2);
  }
  assert.equal(roboneoSubmissions.length, 3);
  assert.equal(vlm.requests.length, 3);
  assert.deepEqual(guideDismissals, []);
});

test('重评复用本地批次，更新裁判与报告，跳过执行异常和默认跳过已评分用例', async (t) => {
  const { root, options, visits, submissions, roboneoSubmissions, vlm } = await fixture(t);
  const batchDir = join(root, '迁移的批次（离线重评）');
  const images = join(batchDir, 'images');
  await mkdir(images, { recursive: true });
  const then = new Date().toISOString();
  const common = { schemaVersion: SCHEMA_VERSION, mode: 'real', target: 'meitu' } as const;
  const skipped = { source: 'live', model: 'old-judge', rubricVersion: '1.0', status: 'SKIPPED',
    scores: null, verdict: 'UNJUDGED', defects: [] } as const;
  const original = RunBatchSchema.parse({ ...common, batchId: 'existing-batch', createdAt: then, records: [
    { execution: { status: 'SUCCESS', generationMs: 69_000 },
      output: { image: { path: 'images/MT-01-output.png', captureMethod: 'download' } },
      judge: { ...skipped, status: 'FAILED', errorCode: 'JUDGE_TIMEOUT' } },
    { execution: { status: 'SUCCESS' }, output: { image: { path: 'images/MT-02-output.png', captureMethod: 'download' } },
      judge: { ...skipped, status: 'SUCCESS', verdict: 'PASS', scores: goodScores } },
    { execution: { status: 'BLOCKED', errorCode: 'QUOTA_EXHAUSTED' }, output: { image: null }, judge: skipped },
  ].map((record, index) => ({ ...common, runId: `original-${index}`, caseId: `MT-0${index + 1}`,
    attempt: 1, startedAt: then, durationMs: 70_000, input: { prompt: `样例 ${index + 1}` }, ...record })) });
  const runsPath = join(batchDir, 'runs.json');
  const reportPath = join(batchDir, 'index.html');
  await writeFile(runsPath, JSON.stringify(original), 'utf8');
  await writeFile(reportPath, '<title>重评前</title>', 'utf8');
  const image = await readFile(join(assets, 'good.png'));
  await writeFile(join(images, 'MT-01-output.png'), image);
  await writeFile(join(images, 'MT-02-output.png'), image);

  const updated = await rejudgeBatch(batchDir, { env: options.env });
  assert.equal(updated.reportPath, reportPath);
  assert.deepEqual(updated.batch.records[0]?.judge, { ...skipped, model: 'fixture-meitu-judge', status: 'SUCCESS',
    scores: goodScores, verdict: 'PASS', summary: '本地样例通过。' });
  assert.deepEqual(updated.batch.records.slice(1), original.records.slice(1));
  assert.deepEqual(updated.batch.records[0]?.execution, original.records[0]?.execution);
  assert.deepEqual(updated.batch.records[0]?.output, original.records[0]?.output);
  assert.deepEqual(await readFile(join(images, 'MT-01-output.png')), image);
  assert.deepEqual(RunBatchSchema.parse(JSON.parse(await readFile(runsPath, 'utf8'))), updated.batch);
  const report = await readFile(reportPath, 'utf8');
  assert.match(report, /本地样例通过。/);
  assert.doesNotMatch(report, /JUDGE_TIMEOUT|重评前/);
  assert.equal(vlm.requests.length, 1);
  assert.deepEqual(await rejudgeBatch(batchDir, { env: {} }), updated);
  assert.equal(vlm.requests.length, 1);

  const forced = await rejudgeBatch(batchDir, { force: true, env: options.env });
  assert.deepEqual(forced.batch.records.map(({ judge }) => [judge.status, judge.model]), [
    ['SUCCESS', 'fixture-meitu-judge'], ['SUCCESS', 'fixture-meitu-judge'], ['SKIPPED', 'old-judge'],
  ]);
  assert.equal(vlm.requests.length, 3);
  assert.deepEqual([visits.length, submissions.length, roboneoSubmissions.length], [0, 0, 0]);
});

test('Roboneo 超时只提交一次，预览、头像和模板都不触发裁判', { timeout: 30_000 }, async (t) => {
  const { options, roboneoSubmissions, visualCalls, vlm, unexpectedClicks } = await fixture(t);
  const { batch } = await runMeituReal({ ...options, entryUrl: `${options.env.MEITU_ENTRY_URL}?roboneo=1&fault=timeout` });
  assert.deepEqual(batch.records.map(({ execution, output, judge }) => [
    execution.status, execution.errorCode, output.image, judge.status,
  ]), [['TIMEOUT', 'GENERATION_TIMEOUT', null, 'SKIPPED']]);
  assert.equal(roboneoSubmissions.length, 1);
  assert.equal(visualCalls.length, 1);
  assert.equal(vlm.requests.length, 0);
  assert.deepEqual(unexpectedClicks, []);
});

test('Roboneo 识别登录弹窗和生成中断提示', { timeout: 60_000 }, async (t) => {
  const { options, roboneoSubmissions, visualCalls, vlm, unexpectedClicks } = await fixture(t);
  for (const [fault, status, code] of [
    ['login-dialog', 'BLOCKED', 'AUTH_REQUIRED'], ['expired', 'BLOCKED', 'AUTH_REQUIRED'],
    ['quota', 'BLOCKED', 'QUOTA_EXHAUSTED'], ['content', 'BLOCKED', 'CONTENT_BLOCKED'],
    ['failed', 'FAILED', 'GENERATION_FAILED'],
  ] as const) {
    const before = roboneoSubmissions.length;
    const { batch } = await runMeituReal({ ...options,
      entryUrl: `${options.env.MEITU_ENTRY_URL}?roboneo=1&fault=${fault}` });
    assert.deepEqual(batch.records.map(({ execution, output, judge }) => [
      execution.status, execution.errorCode, output.image, judge.status,
    ]), [[status, code, null, 'SKIPPED']]);
    assert.equal(roboneoSubmissions.length - before, fault === 'login-dialog' ? 0 : 1);
  }
  assert.equal(visualCalls.length, 4);
  assert.equal(vlm.requests.length, 0);
  assert.deepEqual(unexpectedClicks, []);
});

test('旧工作台文件选择器能等待超过五秒的视觉定位', { timeout: 30_000 }, async (t) => {
  const { options, submissions, visualCalls } = await fixture(t);
  const { batch } = await runMeituReal({ ...options, caseIds: ['MT-03'],
    entryUrl: `${options.env.MEITU_ENTRY_URL}?fault=slow-chooser` });
  assert.equal(batch.records[0]?.execution.status, 'SUCCESS');
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0]?.reference, 'MT-03-ref.png');
  assert.equal(visualCalls.length, 2);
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
