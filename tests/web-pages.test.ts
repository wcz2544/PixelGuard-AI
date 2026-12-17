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
import type { Page, Request } from 'playwright';

test('Pages 静态子路径下 11 组卷帘图对可解码，Hash 深链接刷新无 404 或外部请求', { timeout: 60_000 }, async (t) => {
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
    await page.getByText('在线体验 · 互动工作台', { exact: true }).waitFor();
    await page.getByRole('heading', { name: '质量概览' }).waitFor();
    const batch = page.getByRole('row').filter({ hasText: 'PG-DEMO-142' });
    await batch.getByRole('link', { name: '进入复核' }).click();
    const current = page.locator('button[aria-current="true"]');
    await current.filter({ hasText: 'LAB-10' }).waitFor();
    const wipe = page.getByRole('button', { name: '卷帘对比', exact: true });
    assert.equal(await wipe.getAttribute('aria-pressed'), 'true');
    await page.getByRole('button', { name: '待复核', exact: true }).click();
    await current.filter({ hasText: 'LAB-08' }).waitFor();
    await page.getByRole('button', { name: '全部', exact: true }).click();

    for (const [caseId, input, output] of [
      ['LAB-10', 'cream-mug-input.png', 'cream-mug-good.png'],
      ['LAB-08', 'thermos-input.png', 'thermos-bad-color.png'],
      ['LAB-12', 'headphone-input.png', 'headphone-bad.png'],
      ['LAB-13', 'perfume-input.png', 'perfume-good.png'],
      ['LAB-09', 'glass-cup-input.png', 'glass-cup-bad.png'],
      ['LAB-14', 'sneaker-input.png', 'sneaker-bad-prompt.png'],
      ['LAB-15', 'watch-input.png', 'watch-review-glare.png'],
      ['LAB-11', 'teacup-input.png', 'teacup-bad-warp.png'],
      ['LAB-03', 'input.png', 'bad-anatomy.png'],
      ['LAB-06', 'skincare-input.png', 'skincare-bad-text.png'],
      ['LAB-07', 'hand-input.png', 'hand-bad-fingers.png'],
    ]) {
      const button = page.getByRole('button', { name: new RegExp(caseId!) });
      await button.click();
      await button.and(page.locator('[aria-current="true"]')).waitFor();
      assert.equal(await wipe.getAttribute('aria-pressed'), 'true');
      const slider = page.getByRole('slider', { name: '卷帘裁剪比例' });
      await slider.press('ArrowRight');
      const images = await page.locator('.comparison img').evaluateAll(async (nodes: HTMLImageElement[]) => {
        await Promise.all(nodes.map((node) => node.decode()));
        return nodes.map(({ currentSrc, naturalWidth, naturalHeight }) => [new URL(currentSrc).pathname, naturalWidth, naturalHeight]);
      });
      assert.deepEqual(images.sort(), [input, output].map((file) => [mount + 'lab-assets/' + file, 512, 512]).sort());
      if (caseId === 'LAB-10' || caseId === 'LAB-13') {
        const [a, b] = await page.locator('.comparison img').evaluateAll((nodes: HTMLImageElement[]) => nodes.map((node) => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 512;
          const context = canvas.getContext('2d')!;
          context.drawImage(node, 0, 0);
          return Array.from(context.getImageData(188, 226, 125, 135).data);
        }));
        assert.deepEqual(a, b);
      }
    }
    assert.match(new URL(page.url()).hash, /^#\/batches\/PG-DEMO-142\?run=PG-DEMO-142-LAB-07/);
    assert.equal((await page.reload())?.status(), 200);
    await page.getByRole('button', { name: /LAB-07.*手持六指畸形/ })
      .and(page.locator('[aria-current="true"]')).waitFor();
    await page.getByText('营销表现辅助评估（不改变五维画质判定） · 2/5', { exact: true }).click();
    await page.getByText('饮品标签尚可识别，变形的手部会分散对商品的注意力。', { exact: true }).waitFor();
    await page.getByRole('link', { name: '用例与素材', exact: true }).click();
    await page.getByRole('button', { name: /LAB-13.*琥珀玻璃香水瓶/ }).click();
    await page.getByRole('dialog').getByRole('slider', { name: '卷帘裁剪比例' }).waitFor();
    await page.keyboard.press('Escape');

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
    await t.test('现场实测的 Pages 素材、浏览器请求、错误与 390px 布局', async () => {
      await verifyLiveTest(page, origin, mount);
    });
    assert.deepEqual(missing, []);
    assert.deepEqual(external, []);
    assert.deepEqual(pageErrors, []);
  } finally {
    await browser.close();
  }
});

async function verifyLiveTest(page: Page, origin: string, mount: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + mount);
  await page.getByRole('main').getByRole('link', { name: '现场实测', exact: true }).click();
  await page.waitForURL(origin + mount + '#/live-test');
  assert.equal((await page.reload())?.status(), 200);
  await page.getByRole('heading', { name: '现场实测' }).waitFor();

  const nav = page.getByRole('navigation', { name: '一级导航' });
  assert.deepEqual((await nav.getByRole('link').allTextContents()), ['质量概览', '巡检控制台', '现场实测', '批次与复核', '用例与素材']);
  const prompt = page.getByRole('textbox', { name: '提示词' });
  const start = page.getByRole('button', { name: '开始评测' });
  const keyField = page.getByLabel('API Key', { exact: true });
  const marketing = page.getByRole('switch', { name: /开启营销表现辅助评分/ });
  assert.equal(await marketing.isChecked(), false);
  assert.equal(await keyField.getAttribute('type'), 'password');
  assert.equal(await page.getByLabel('接口地址（Base URL）').inputValue(), 'https://dashscope.aliyuncs.com/compatible-mode/v1');
  assert.equal(await page.getByLabel('模型名称').inputValue(), 'qwen3.8-max');

  for (const [sample, phrase, input, output] of [
    ['保温杯色彩与配件漂移', /FOREST 500ML/, 'thermos-input.png', 'thermos-bad-color.png'],
    ['冰拿铁玻璃杯材质失真', /咖啡奶液分层/, 'glass-cup-input.png', 'glass-cup-bad.png'],
    ['奶白金边马克杯高保真换景', /NORDIC 320ML/, 'cream-mug-input.png', 'cream-mug-good.png'],
    ['青瓷带盖茶杯压扁穿模', /单颗杯盖顶珠/, 'teacup-input.png', 'teacup-bad-warp.png'],
    ['无线头戴耳机对称损坏', /实体控制按键/, 'headphone-input.png', 'headphone-bad.png'],
    ['琥珀玻璃香水瓶商业大片', /LUMIERE 50 mL/, 'perfume-input.png', 'perfume-good.png'],
    ['复古运动鞋场景跑偏串色', /红色户外塑胶跑道/, 'sneaker-input.png', 'sneaker-bad-prompt.png'],
    ['机械腕表表镜反光疑点', /12\/3\/6\/9/, 'watch-input.png', 'watch-review-glare.png'],
    ['红杯双柄变形', /单侧杯柄/, 'input.png', 'bad-anatomy.png'],
    ['护肤品中文乱码', /30 mL/, 'skincare-input.png', 'skincare-bad-text.png'],
    ['手持六指畸形', /330 mL/, 'hand-input.png', 'hand-bad-fingers.png'],
  ] as const) {
    const images = Promise.all([input, output].map((file) =>
      page.waitForResponse(origin + mount + 'lab-assets/' + file)));
    await page.getByRole('button', { name: sample, exact: true }).click();
    for (const response of await images) assert.equal(response.status(), 200);
    await start.waitFor();
    await page.waitForFunction(() => document.querySelector('fieldset')?.disabled === false);
    assert.match(await prompt.inputValue(), phrase);
    for (const label of ['商品原图预览', 'AI 生成图预览']) {
      const image = page.getByRole('img', { name: label });
      assert.equal(await image.evaluate(async (item: HTMLImageElement) => {
        await item.decode();
        return item.naturalWidth;
      }), 512);
    }
  }
  await assertNarrowLayout(page);

  const endpoint = 'https://vision.example.test/v1/chat/completions';
  const fixtureKey = 'pixelguard-browser-test-credential';
  const requests: { authorization?: string; body: {
    model: string; temperature: number; enable_thinking: boolean; response_format: object;
    messages: [ { content: string; role: string }, { content: (
      { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
    )[]; role: string } ];
  } }[] = [];
  const scores = { adherence: 4, fidelity: 5, structure: 2, visual: 3, coherence: 4 };
  let responseMode: 'ok' | 'unauthorized' | 'invalid' | 'blocked' = 'ok';
  await page.route(endpoint, async (route) => {
    const request = route.request();
    requests.push({ authorization: request.headers().authorization, body: request.postDataJSON() });
    const headers = { 'access-control-allow-origin': origin };
    if (responseMode === 'blocked') return route.abort();
    if (responseMode === 'unauthorized') return route.fulfill({ status: 401, body: fixtureKey, headers });
    if (responseMode === 'invalid') return route.fulfill({ body: fixtureKey, headers });
    const content = JSON.stringify({
      scores, defects: [
        { type: 'STRUCTURE_ERROR', evidence: '杯体有两个杯柄。' },
        { type: 'OTHER', evidence: fixtureKey },
      ],
      summary: '杯柄数量与商品原图不一致。',
      marketing: { score: 3, rationale: '商品标签清晰，但杯柄变形。', suggestion: '保持单侧杯柄。' },
    });
    return route.fulfill({ headers, json: { choices: [{ message: { content } }] } });
  });

  await page.getByLabel('接口地址（Base URL）').fill('https://vision.example.test/v1/');
  await page.getByLabel('模型名称').fill('vision-test');
  const outgoing: string[] = [];
  const track = (request: Request) => outgoing.push(request.url());
  page.on('request', track);
  await start.click();
  const alert = page.getByRole('alert');
  await alert.getByText('请填写 API Key 后再开始评测。').waitFor();
  page.off('request', track);
  assert.deepEqual(outgoing, []);
  assert.equal(requests.length, 0);

  await keyField.fill(fixtureKey);
  await prompt.fill('保留单侧杯柄和清晰标贴。');
  await start.click();
  await page.getByText('杯柄数量与商品原图不一致。').waitFor();
  assert.equal(await page.getByText(/营销表现辅助评估/).count(), 0);
  const first = requests[0]!;
  assert.equal(first.authorization, 'Bearer ' + fixtureKey);
  const { messages, ...parameters } = first.body;
  assert.deepEqual(parameters, { model: 'vision-test', temperature: 0, enable_thinking: false, response_format: { type: 'json_object' } });
  const [system, user] = messages;
  assert.equal(system.role, 'system');
  assert.equal(user.role, 'user');
  for (const line of ['adherence（提示遵循）', 'fidelity（主体保真）', 'structure（结构合理）', 'visual（视觉质量）', 'coherence（场景协调）']) {
    assert.ok(system.content.includes(line), line);
  }
  assert.doesNotMatch(system.content, /营销/);
  assert.deepEqual(user.content.filter((entry) => entry.type === 'text').map(({ text }) => text),
    ['生成提示词：保留单侧杯柄和清晰标贴。', '商品原图', '生成图']);

  // 用本地 PNG 替换商品原图，并验证长边缩放和可选参考图的位置。
  const upload = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1400;
    canvas.height = 700;
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  const imageFile = { name: 'local-image.png', mimeType: 'image/png', buffer: Buffer.from(upload, 'base64') };
  await page.getByLabel('商品原图 必填').setInputFiles(imageFile);
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>('img[alt="商品原图预览"]')?.naturalWidth === 1024);
  await page.getByLabel('参考场景图 可选').setInputFiles(imageFile);
  await page.getByRole('img', { name: '参考场景图预览' }).waitFor();
  await marketing.check();
  await start.click();
  const result = page.locator('.live-test-results');
  await result.getByText('画质坏例', { exact: true }).waitFor();
  assert.equal(await result.getByRole('progressbar').count(), 5);
  for (const [dimension, expected] of Object.entries({
    提示遵循: 4, 主体保真: 5, 结构合理: 2, 视觉质量: 3, 场景协调: 4,
  })) {
    assert.equal(await result.getByRole('progressbar', { name: dimension }).getAttribute('aria-valuenow'), String(expected));
  }
  await result.getByText('杯体有两个杯柄。').waitFor();
  await result.getByText('[REDACTED]', { exact: true }).waitFor();
  await result.getByText(/营销表现辅助评估.*3\/5/).click();
  await result.getByText('商品标签清晰，但杯柄变形。').waitFor();

  const second = requests[1]!.body.messages;
  assert.ok(second[0].content.startsWith(system.content));
  assert.match(second[0].content, /marketing.*营销分不得影响上述五维评分/);
  const secondContent = second[1].content;
  assert.deepEqual(secondContent.filter((entry) => entry.type === 'text').map(({ text }) => text),
    ['生成提示词：保留单侧杯柄和清晰标贴。', '商品原图', '参考场景图', '生成图']);
  for (const content of [user.content, secondContent]) {
    assert.equal(content.length, content === user.content ? 5 : 7);
    for (const entry of content.filter((item) => item.type === 'image_url')) {
      assert.match(entry.image_url.url, /^data:image\/(?:png|jpeg);base64,/);
    }
  }
  assert.deepEqual(await page.evaluate(async (data) => Promise.all(data.map(async (url) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  })), secondContent.filter((item) => item.type === 'image_url').map(({ image_url }) => image_url.url)),
  [[1024, 512], [1024, 512], [512, 512]]);

  const slider = result.getByRole('slider', { name: '卷帘裁剪比例' });
  await slider.press('ArrowRight');
  assert.equal(await slider.getAttribute('aria-valuenow'), '52');
  await result.getByRole('button', { name: '并排对比' }).click();
  assert.equal(await result.locator('.comparison img').count(), 3);
  await result.getByRole('button', { name: '放大查细节' }).click();
  await result.getByRole('button', { name: '150%' }).click();
  const zoomed = result.locator('.pan-stage').first();
  assert.deepEqual(await zoomed.evaluate((stage) => {
    const viewport = stage.getBoundingClientRect();
    const image = stage.querySelector('img')!.getBoundingClientRect();
    return {
      clipped: getComputedStyle(stage).overflow === 'hidden' && image.width > viewport.width,
      withinScreen: viewport.left >= 0 && viewport.right <= innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
    };
  }), { clipped: true, withinScreen: true, scrollWidth: 390 });
  await result.getByRole('button', { name: '100%' }).click();

  // 通过 Chromium 的实际剪贴板读回 Markdown。
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await result.getByRole('button', { name: '复制标准 Bug 单' }).click();
  await result.getByRole('status').getByText('已复制标准 Bug 单').waitFor();
  const markdown = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(markdown, /现场实测[\s\S]+五维评分[\s\S]+杯体有两个杯柄/);
  assert.ok(!markdown.includes(fixtureKey));
  await assertNarrowLayout(page);

  for (const [mode, message] of [
    ['unauthorized', /鉴权失败/], ['invalid', /JSON 格式或评分字段/], ['blocked', /CORS/],
  ] as const) {
    responseMode = mode;
    await start.click();
    await alert.getByText(message).waitFor();
    assert.ok(!(await alert.innerText()).includes(fixtureKey));
  }

  // 让下一次 90 秒模型计时立即到期，验证独立于网络错误的超时提示。
  await page.evaluate(() => {
    const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (delay) => {
      if (delay !== 90_000) return originalTimeout(delay);
      AbortSignal.timeout = originalTimeout;
      return AbortSignal.abort(new DOMException('测试超时', 'TimeoutError'));
    };
  });
  await start.click();
  await alert.getByText(/模型响应超时/).waitFor();
  assert.equal(requests.length, 5);

  const stored = await page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)]);
  assert.ok(stored.every((value) => !value.includes(fixtureKey)));
  await page.getByRole('button', { name: '清除密钥' }).click();
  assert.equal(await keyField.inputValue(), '');
  await keyField.fill(fixtureKey);
  await page.reload();
  assert.equal(await keyField.inputValue(), '');
  await nav.getByRole('link', { name: '巡检控制台' }).click();
  await page.getByText('标准靶场回放', { exact: true }).waitFor();
  await page.getByRole('link', { name: '「现场实测」', exact: true }).click();
  await page.getByRole('heading', { name: '现场实测' }).waitFor();
}

async function assertNarrowLayout(page: Page) {
  const layout = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    outside: [...document.querySelectorAll('body *')].flatMap((element) => {
      const { left, right, width } = element.getBoundingClientRect();
      return width > 0 && (left < 0 || right > innerWidth)
        ? [{ tag: element.tagName, className: element.getAttribute('class'), left, right }] : [];
    }),
  }));
  assert.deepEqual(layout, { scrollWidth: 390, outside: [] });
}
