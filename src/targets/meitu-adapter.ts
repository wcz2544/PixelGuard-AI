import { createHash } from 'node:crypto';
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { errors } from 'playwright';
import type { Locator, Page } from 'playwright';
import { meituCases } from '../../cases/meitu-cases.js';
import type { MeituCase } from '../../cases/meitu-cases.js';
import { withMeituPage } from '../auth/meitu-browser.js';
import { assertAuthStatePath, assertMidsceneRunDir } from '../config.js';
import type { Config } from '../config.js';
import type { ExecutionResult, TargetAdapter, TestCase } from '../contracts.js';
import { locateWithMidscene } from './midscene-locator.js';
import type { VisualLocator } from './midscene-locator.js';

interface MeituAdapterOptions {
  config: Config;
  batchDir: string;
  headed?: boolean;
  entryUrl?: string;
  locate?: VisualLocator;
  generationTimeoutMs?: number;
  pollIntervalMs?: number;
}

const assets = fileURLToPath(new URL('../../lab/assets/', import.meta.url));
const uiTimeoutMs = 5000;
const navigationTimeoutMs = 30_000;
const modeLabels = {
  solid_color: ['纯色背景', /^(纯色背景|纯色|换背景)$/],
  text_scene: ['文字生场景', /^(文字生场景|文字描述|文本生场景)$/],
  reference_scene: ['参考图生场景', /^(参考图生场景|参考图|图片生场景)$/],
} as const;
const productInput = 'input[type="file"]:is([name="product"], [aria-label*="商品"], [data-testid="product-upload"]), '
  + '[data-testid="product-upload"] input[type="file"]';
const referenceInput = 'input[type="file"]:is([name="reference"], [aria-label*="参考"], [data-testid="reference-upload"]), '
  + '[data-testid="reference-upload"] input[type="file"]';
const results = ':is([data-testid*="result" i], [id*="result" i], [aria-label*="结果"], [aria-label*="生成图"], '
  + '[class*="generation-result" i], [class*="result-image" i])';
const resultMedia = `${results}:is(img, canvas), ${results} :is(img, canvas)`;

type Outcome = Pick<ExecutionResult, 'execution' | 'output'>;
const stop = {
  auth: ['BLOCKED', 'AUTH_REQUIRED'],
  quota: ['BLOCKED', 'QUOTA_EXHAUSTED'],
  content: ['BLOCKED', 'CONTENT_BLOCKED'],
  generation: ['FAILED', 'GENERATION_FAILED'],
} as const;
type Stop = (typeof stop)[keyof typeof stop];
type ResultCandidate = { index: number; type: 'img' | 'canvas'; signature: string };

class AuthenticationRequired extends Error {}

function controls(page: Page, names: RegExp): Locator {
  return page.getByRole('button', { name: names }).or(page.getByRole('tab', { name: names }))
    .or(page.getByRole('radio', { name: names })).or(page.getByRole('option', { name: names }));
}

function visible(locator: Locator): Locator {
  return locator.filter({ visible: true });
}

async function authRequired(page: Page): Promise<boolean> {
  const url = new URL(page.url());
  if (/(?:^|\/)(?:login|sign[-_]?in|passport|oauth|sso)(?:[/.]|$)/i.test(url.pathname)
    || /^(?:passport|login|auth|sso)\./i.test(url.hostname)) return true;
  const dialog = page.locator('[role="dialog"], [aria-modal="true"], dialog[open], [data-testid="login-modal"]');
  const loginFields = page.locator('input[type="password"], input[autocomplete="one-time-code"], '
    + 'img[alt*="登录"][alt*="二维码"], img[aria-label*="扫码登录"], [data-testid="login-qr"]');
  const auth = dialog.filter({ hasText: /登录|扫码|验证码/ }).or(loginFields).or(page.getByText(
    /请先登录|请登录后|登录(?:已)?(?:过期|失效)|扫码登录|登录后继续|账号登录|手机号登录/,
  ));
  return visible(auth).first().isVisible();
}

async function generationStop(page: Page): Promise<Stop | undefined> {
  if (await authRequired(page)) return stop.auth;
  for (const [pattern, result] of [
    [/额度不足|权益不足|积分不足|次数不足|余额不足|次数(?:已)?用完|达到.{0,8}上限/, stop.quota],
    [/内容不合规|内容违规|合规拦截|审核不通过|不符合.{0,8}规范|敏感内容/, stop.content],
    [/生成失败|生成出错|创作失败|未能生成/, stop.generation],
  ] as const) {
    if (await visible(page.getByText(pattern)).first().isVisible()) return result;
  }
  return undefined;
}

async function knownInput(primary: Locator, fallback?: Locator): Promise<Locator | undefined> {
  if (await primary.count() === 1) return primary;
  if (fallback && await fallback.count() === 1) return fallback;
  return undefined;
}

async function snapshotSources(page: Page): Promise<Set<string>> {
  return new Set(await page.locator('img').evaluateAll((images: HTMLImageElement[]) => (
    images.flatMap((image) => [image.currentSrc, image.src]).filter(Boolean)
  )));
}

async function resultCandidates(media: Locator, timeout: number): Promise<ResultCandidate[]> {
  const candidates = await media.evaluateAll((elements: (HTMLImageElement | HTMLCanvasElement)[]) => elements.flatMap<ResultCandidate>((element, index) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    if (!box.width || !box.height || style.visibility !== 'visible' || style.opacity === '0') return [];
    if (element instanceof HTMLImageElement) {
      return element.complete && element.naturalWidth >= 256 && element.currentSrc
        ? [{ index, type: 'img' as const, signature: element.currentSrc }] : [];
    }
    if (element.width < 256 || element.height < 256) return [];
    const sample = document.createElement('canvas');
    sample.width = sample.height = 24;
    const context = sample.getContext('2d');
    if (!context) return [];
    context.drawImage(element, 0, 0, 24, 24);
    try {
      const pixels = new Uint32Array(context.getImageData(0, 0, 24, 24).data.buffer);
      // 排除空白画布，并对画面内容取样，避免只比较尺寸或 DOM 节点是否重建。
      if (pixels.every((pixel) => pixel === pixels[0])) return [];
      let fingerprint = 2166136261;
      for (const pixel of pixels) fingerprint = Math.imul(fingerprint ^ pixel, 16777619);
      return [{ index, type: 'canvas' as const, signature: `${element.width}x${element.height}:${fingerprint}` }];
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'SecurityError') throw error;
      return [{ index, type: 'canvas', signature: '' }];
    }
  }));
  // 跨源素材可能禁止读回 Canvas 像素，使用 Chromium 的元素截图比对画面。
  const deadline = performance.now() + timeout;
  for (const candidate of candidates) {
    if (!candidate.signature) {
      const remaining = deadline - performance.now();
      if (remaining <= 0) break;
      const pixels = await media.nth(candidate.index).screenshot({ timeout: Math.ceil(remaining) });
      candidate.signature = createHash('sha256').update(pixels).digest('hex');
    }
  }
  return candidates.filter(({ signature }) => signature);
}

function failed(status: 'BLOCKED' | 'FAILED' | 'TIMEOUT', errorCode: string): Outcome {
  return { execution: { status, errorCode }, output: { image: null } };
}

const interrupted = ([status, code]: Stop) => failed(status, code);

async function generateOnce(
  page: Page, batchDir: string, caseId: string, generationTimeoutMs: number, pollIntervalMs: number,
): Promise<Outcome> {
  const generate = visible(page.getByRole('button', { name: /^(开始生成|立即生成|生成商品图|生成)$/ }));
  try {
    await generate.click({ trial: true, timeout: uiTimeoutMs });
  } catch (error) {
    const status = await generationStop(page);
    if (status) return interrupted(status);
    throw error;
  }
  const oldSources = await snapshotSources(page);
  const media = page.locator(resultMedia);
  const oldCanvases = new Set((await resultCandidates(media, uiTimeoutMs)).filter(({ type }) => type === 'canvas')
    .map(({ signature }) => signature));
  const preSubmitStop = await generationStop(page);
  if (preSubmitStop) return interrupted(preSubmitStop);

  let submitted = false;
  const submit = async () => {
    if (submitted) throw new Error('本次用例已提交。');
    // 点击派发后 Playwright 仍可能抛错。派发前先上锁，异常也只能向后观察。
    submitted = true;
    await generate.click({ timeout: Math.min(uiTimeoutMs, generationTimeoutMs) });
  };
  const started = performance.now();
  const deadline = started + generationTimeoutMs;
  const finish = (result: Outcome): Outcome => ({
    ...result, execution: { ...result.execution, generationMs: Math.round(performance.now() - started) },
  });
  let clickUnconfirmed = false;
  try {
    await submit();
  } catch {
    // 页面导航可能让点击返回异常，先检查是否已有结果或失败提示。
    clickUnconfirmed = true;
  }

  let previousCanvas = new Set<string>();
  try {
    while (performance.now() < deadline) {
      const status = await generationStop(page);
      if (status) return finish(interrupted(status));
      const remaining = deadline - performance.now();
      if (remaining <= 0) break;
      const candidates = await resultCandidates(media, remaining);
      const candidate = candidates.find(({ type, signature }) => type === 'img'
        ? !oldSources.has(signature) : !oldCanvases.has(signature) && previousCanvas.has(signature));
      const captureBudget = deadline - performance.now();
      if (candidate && captureBudget > 0) {
        const image = await media.nth(candidate.index).screenshot({ type: 'png', timeout: Math.ceil(captureBudget) });
        const checkBudget = deadline - performance.now();
        if (checkBudget <= 0) break;
        const afterward = (await resultCandidates(media, checkBudget)).find(({ index }) => index === candidate.index);
        if (afterward?.signature === candidate.signature && afterward.type === candidate.type) {
          const stop = await generationStop(page);
          if (stop) return finish(interrupted(stop));
          const path = `images/${caseId}-output.png`;
          await writeFile(join(batchDir, path), image);
          return finish({ execution: { status: 'SUCCESS' }, output: { image: {
            path, captureMethod: candidate.type === 'img' ? 'element_screenshot' : 'canvas_screenshot',
          } } });
        }
      }
      previousCanvas = new Set(candidates.filter(({ type }) => type === 'canvas').map(({ signature }) => signature));
      const wait = deadline - performance.now();
      if (wait > 0) await delay(Math.min(pollIntervalMs, wait));
    }
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) {
      return finish(failed('FAILED', clickUnconfirmed ? 'MEITU_SUBMIT_UNCONFIRMED' : 'MEITU_RESULT_CAPTURE_FAILED'));
    }
  }
  return finish(failed('TIMEOUT', 'GENERATION_TIMEOUT'));
}

export class MeituAdapter implements TargetAdapter {
  readonly target = 'meitu';

  constructor(private readonly options: MeituAdapterOptions) {}

  async execute(testCase: TestCase & { sceneMode?: MeituCase['sceneMode'] }): Promise<ExecutionResult> {
    const started = performance.now();
    const { config, batchDir, headed = config.meituHeaded, entryUrl = config.meituEntryUrl } = this.options;
    const entry = new URL(entryUrl);
    const expected = meituCases.find(({ caseId }) => testCase.caseId === caseId);
    if (!expected || testCase.target !== this.target || testCase.sceneMode !== expected.sceneMode
      || testCase.input.imagePath !== expected.input.imagePath
      || testCase.input.referenceImagePath !== expected.input.referenceImagePath) {
      throw new Error('美图用例编号、场景模式或批次图片路径无效。');
    }
    assertAuthStatePath(config.authStatePath);
    assertAuthStatePath(config.meituProfileDir);
    let storageState: string | undefined;
    if (!config.meituUsePersistentProfile) {
      storageState = config.authStatePath;
      const state = await stat(storageState).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (!state?.isFile() || state.size === 0) {
        throw new Error('美图登录态文件缺失或为空，请先运行 npm.cmd run login 手动扫码登录。');
      }
    }

    const { caseId, input } = testCase;
    const inputPath = join(batchDir, 'images', `${caseId}-input.png`);
    const referencePath = input.referenceImagePath && join(batchDir, input.referenceImagePath);
    await mkdir(join(batchDir, 'images'), { recursive: true });
    await copyFile(join(assets, 'input.png'), inputPath);
    if (referencePath) await copyFile(join(assets, 'ref-scene.png'), referencePath);

    let midsceneReportPath: string | undefined;
    let fallbackUsed = false;
    let stage = 'MEITU_BROWSER_FAILED';
    let result: Outcome;
    try {
      result = await withMeituPage(config, entry, headed, storageState, async (page, context) => {
        const requireAuth = async () => {
          if (await authRequired(page)) throw new AuthenticationRequired();
        };
        const tap = async (description: string) => {
          await requireAuth();
          fallbackUsed = true;
          stage = 'MIDSCENE_LOCATE_FAILED';
          const located = await (this.options.locate ?? locateWithMidscene)(page, description, config);
          if (located?.reportPath) {
            try {
              assertMidsceneRunDir(located.reportPath);
              midsceneReportPath = located.reportPath;
            } catch {
              // 注入的定位器也只能提供仓库外绝对路径。
            }
          }
          await requireAuth();
        };
        const click = async (locator: Locator, description: string) => {
          const match = visible(locator).first();
          if (await match.isVisible()) await match.click({ timeout: uiTimeoutMs });
          else await tap(description);
          await requireAuth();
        };
        const upload = async (locator: Locator | undefined, path: string, description: string) => {
          if (locator) {
            await locator.setInputFiles(path, { timeout: uiTimeoutMs });
          } else {
            const [chooser] = await Promise.all([
              page.waitForEvent('filechooser', { timeout: uiTimeoutMs }), tap(description),
            ]);
            await chooser.setFiles(path, { timeout: uiTimeoutMs });
          }
          await requireAuth();
        };

        stage = 'MEITU_NAVIGATION_FAILED';
        await page.goto(entry.href, { waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs });
        await requireAuth();
        stage = 'MEITU_WORKBENCH_UNAVAILABLE';
        const workbench = page.locator('[data-testid="product-workbench"]').or(controls(page, modeLabels.solid_color[1]))
          .or(page.locator(productInput));
        if (!await visible(workbench).first().isVisible()) {
          const name = /^AI\s*商品图$/i;
          await click(page.getByRole('link', { name }).or(controls(page, name)), '进入「AI 商品图」工作台的入口卡片');
          const active = context.pages().at(-1);
          if (active && active !== page) {
            await active.waitForLoadState('domcontentloaded', { timeout: navigationTimeoutMs });
            page = active;
            await requireAuth();
          }
        }

        stage = 'MEITU_PRODUCT_UPLOAD_FAILED';
        const product = await knownInput(page.locator(productInput), page.locator(`input[type="file"]:not(:is(${referenceInput}))`));
        await upload(product, inputPath, '商品原图上传区或上传商品按钮');
        stage = 'MEITU_SCENE_SETUP_FAILED';
        const [label, mode] = modeLabels[expected.sceneMode];
        await click(controls(page, mode).or(page.getByText(mode)), `商品图生成方式中的「${label}」选项`);
        stage = 'MEITU_SCENE_SETUP_FAILED';
        if (expected.sceneMode === 'text_scene') {
          const prompt = visible(page.getByRole('textbox', { name: /描述|提示词|场景/ })
            .or(page.getByPlaceholder(/描述|提示词|场景/)).or(page.locator('textarea'))).first();
          await prompt.fill(input.prompt, { timeout: uiTimeoutMs });
        } else if (referencePath) {
          const reference = await knownInput(page.locator(referenceInput));
          await upload(reference, referencePath, '参考场景图的上传区或上传参考图按钮');
        } else {
          const color = visible(page.locator('input[type="color"]')).first();
          if (await color.isVisible()) await color.fill('#add8e6', { timeout: uiTimeoutMs });
          else await click(controls(page, /浅蓝|淡蓝|#add8e6/i), '纯色背景色板中的浅蓝色（#ADD8E6）');
        }

        const quantity = visible(page.getByRole('combobox', { name: /数量|张数/ })).first();
        const single = visible(controls(page, /^1\s*张$/)).first();
        if (await quantity.isVisible() && await quantity.evaluate((node) => node.tagName === 'SELECT')) {
          const option = await quantity.locator('option').evaluateAll((options: HTMLOptionElement[]) => (
            options.find(({ value, label }) => value === '1' || /^1\s*张$/.test(label))?.value
          ));
          if (option !== undefined) await quantity.selectOption(option, { timeout: uiTimeoutMs });
        } else if (await single.isVisible()) {
          await single.click({ timeout: uiTimeoutMs });
        } else if (await quantity.isVisible()) {
          await quantity.click({ timeout: uiTimeoutMs });
          const option = visible(page.getByRole('option', { name: /^1(\s*张)?$/ })).first();
          if (await option.isVisible()) await option.click({ timeout: uiTimeoutMs });
          else await page.keyboard.press('Escape');
        }

        const blocked = await generationStop(page);
        if (blocked) return interrupted(blocked);
        stage = 'MEITU_GENERATE_BUTTON_UNAVAILABLE';
        return generateOnce(page, batchDir, caseId, this.options.generationTimeoutMs ?? config.meituGenerationTimeoutMs,
          this.options.pollIntervalMs ?? 1000);
      });
    } catch (error) {
      // 浏览器错误原文可能含带令牌的地址或本机用户名路径。
      result = error instanceof AuthenticationRequired ? failed(...stop.auth) : failed('FAILED', stage);
    }
    return {
      ...result,
      execution: {
        ...result.execution, locator: 'midscene', fallbackUsed,
      },
      ...(midsceneReportPath ? { midsceneReportPath } : {}),
      durationMs: Math.round(performance.now() - started),
    };
  }
}
