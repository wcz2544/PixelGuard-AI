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
const fileChooserTimeoutMs = 45_000;
const entryRenderTimeoutMs = 10_000;
const uploadPreviewTimeoutMs = 10_000;
const uploadPreviewQuietMs = 2000;
const roboneoResultStableMs = 1500;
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
const roboneoForm = 'form.x-design-roboneo-chat-form';
const roboneoTextbox = '[role="textbox"][contenteditable="true"]';
const roboneoSend = 'button.x-design-roboneo-button-primary';
const roboneoCleanImage = 'img.roboneo-ui-BaseMediaRenderer-image';
const roboneoNonResults = 'form, header, nav, [role="navigation"], [role="banner"], '
  + '[class*="template-list" i], [class*="template-card" i], [class*="template-recommend" i], [data-testid*="template" i], '
  + '[class*="avatar" i], [data-testid*="avatar" i]';
const roboneoMedia = `:is(img, canvas):not(:is(${roboneoNonResults})):not(:is(${roboneoNonResults}) *)`;
const outsideEditor = ':not(:is([role="textbox"], [contenteditable="true"], [role="textbox"] *, [contenteditable="true"] *))';
const roboneoMessages = `${outsideEditor}:not(:is(form, header, nav, form *, header *, nav *))`;
const dialogs = '[role="dialog"], [aria-modal="true"], dialog[open]';

type Outcome = Pick<ExecutionResult, 'execution' | 'output'>;
const stop = {
  auth: ['BLOCKED', 'AUTH_REQUIRED'],
  quota: ['BLOCKED', 'QUOTA_EXHAUSTED'],
  content: ['BLOCKED', 'CONTENT_BLOCKED'],
  generation: ['FAILED', 'GENERATION_FAILED'],
} as const;
type Stop = (typeof stop)[keyof typeof stop];
type ResultCandidate = { index: number; type: 'clean_img' | 'img' | 'canvas'; signature: string };
type Capture = { bytes: Buffer; method: NonNullable<Outcome['output']['image']>['captureMethod'] };
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

class AuthenticationRequired extends Error {}

function controls(page: Page, names: RegExp): Locator {
  return page.getByRole('button', { name: names }).or(page.getByRole('tab', { name: names }))
    .or(page.getByRole('radio', { name: names })).or(page.getByRole('option', { name: names }));
}

function visible(locator: Locator): Locator {
  return locator.filter({ visible: true });
}

async function authRequired(page: Page, roboneo = false): Promise<boolean> {
  const url = new URL(page.url());
  if (/(?:^|\/)(?:login|sign[-_]?in|passport|oauth|sso)(?:[/.]|$)/i.test(url.pathname)
    || /^(?:passport|login|auth|sso)\./i.test(url.hostname)) return true;
  const dialog = page.locator(`${dialogs}, [data-testid="login-modal"]`);
  const loginFields = page.locator('input[type="password"], input[autocomplete="one-time-code"], '
    + 'img[alt*="登录"][alt*="二维码"], img[aria-label*="扫码登录"], [data-testid="login-qr"]');
  const message = page.getByText(
    /请先登录|请登录后|登录(?:已)?(?:过期|失效)|扫码登录|登录后继续|账号登录|手机号登录/,
  );
  const auth = dialog.filter({ hasText: /登录|扫码|验证码/ }).or(loginFields)
    .or(roboneo ? page.locator(roboneoMessages).and(message) : message);
  return visible(auth).first().isVisible();
}

async function dismissAnnouncement(page: Page, canvasTimeout?: number): Promise<void> {
  const guide = page.locator(`${dialogs}, [role="tooltip"], [class*="popover" i], [class*="coachmark" i], [class*="tooltip" i]`)
    .filter({ hasText: /快捷生成|功能(?:已)?上线|(?:新手|操作|功能|使用)引导|功能更新公告/ });
  const notice = visible((canvasTimeout === undefined ? page.locator(dialogs) : guide)
    .filter({ hasNotText: /登录|扫码|验证码|充值|付费|支付|购买|开通会员|权益不足|积分不足/ })
    .filter({ hasNot: page.locator('input[type="password"], input[autocomplete="one-time-code"], '
      + 'a[href*="login" i], a[href*="recharge" i], [data-testid="login-qr"]') }));
  const dismiss = visible(notice.getByRole('button', { name: canvasTimeout === undefined ? /^我知道了$/ : /^(我知道了|好的)$/ }));
  if (await dismiss.count() === 1) {
    try {
      await dismiss.click({ timeout: canvasTimeout ?? uiTimeoutMs });
    } catch (error) {
      if (canvasTimeout === undefined || !(error instanceof errors.TimeoutError)) throw error;
    }
  }
}

async function generationStop(page: Page, roboneo = false): Promise<Stop | undefined> {
  if (await authRequired(page, roboneo)) return stop.auth;
  for (const [pattern, result] of [
    [/额度不足|权益不足|积分不足|次数不足|余额不足|次数(?:已)?用完|达到.{0,8}上限/, stop.quota],
    [/内容不合规|内容违规|合规拦截|审核不通过|不符合.{0,8}规范|敏感内容/, stop.content],
    [/生成失败|生成出错|创作失败|未能生成/, stop.generation],
  ] as const) {
    const message = page.getByText(pattern);
    if (!roboneo) {
      if (await visible(message).first().isVisible()) return result;
      continue;
    }
    // 欢迎文案也可能提及敏感内容。普通对话区域只匹配明确的失败语句。
    const scope = page.locator(roboneoMessages);
    const notice = page.locator(':is([role="alert"], [role="status"], [aria-live="assertive"], '
      + '[class*="toast" i], [class*="error-message" i], [role="dialog"], [aria-modal="true"])');
    const reported = page.locator(outsideEditor).and(message).and(notice.or(notice.locator('*')));
    const directPattern = pattern.source.replace('|敏感内容', '|(?:检测到|包含)敏感内容');
    const direct = scope.and(page.getByText(new RegExp(
      `^(?:(?:很)?抱歉[，,！!\\s]*)?(?:当前|本次|生成|您的(?:请求|提示词|图片))?(?:${directPattern})`
      + '(?:图片|商品图|结果)?(?:[，,：:\\s]+(?:请|无法|暂时|因此)[^。！？!?]*)?[。！？!?]?$',
    )));
    if (await visible(reported.or(direct)).first().isVisible()) return result;
  }
  return undefined;
}

async function knownInput(primary: Locator, fallback?: Locator): Promise<Locator | undefined> {
  if (await primary.count() === 1) return primary;
  if (fallback && await fallback.count() === 1) return fallback;
  return undefined;
}

async function snapshotSources(page: Page, roboneo = false): Promise<Set<string>> {
  return new Set(await page.locator(roboneo ? 'img, picture source, [style*="blob:"], [style*="data:image/"]' : 'img')
    .evaluateAll((elements: HTMLElement[]) => elements.flatMap((element) => {
      const sources = element instanceof HTMLImageElement ? [element.currentSrc, element.src] : [];
      for (const match of (element.getAttribute('srcset') ?? '').matchAll(/(?:blob:|data:image\/)[^\s]+/g)) {
        sources.push(match[0].replace(/,+$/, ''));
      }
      for (const match of element.style.backgroundImage.matchAll(/url\(["']?((?:blob:|data:image\/)[^"')]+)["']?\)/g)) {
        if (match[1]) sources.push(match[1]);
      }
      return sources.filter(Boolean);
    })));
}

async function settledUploadSources(page: Page): Promise<Set<string>> {
  const deadline = performance.now() + uploadPreviewTimeoutMs;
  const oldSources = new Set<string>();
  let previous = new Set<string>();
  let quietSince = performance.now();
  while (performance.now() < deadline) {
    const current = await snapshotSources(page, true);
    for (const src of current) oldSources.add(src);
    const now = performance.now();
    if (current.size !== previous.size || [...current].some((src) => !previous.has(src))) quietSince = now;
    if (now - quietSince >= uploadPreviewQuietMs || now >= deadline) break;
    previous = current;
    await delay(Math.min(200, deadline - now));
  }
  return oldSources;
}

async function resultCandidates(media: Locator, roboneo: boolean): Promise<ResultCandidate[]> {
  return media.evaluateAll((elements: (HTMLImageElement | HTMLCanvasElement)[], { roboneo, cleanImage }) => elements.flatMap<ResultCandidate>((element, index) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    if (!box.width || !box.height || style.visibility !== 'visible' || style.opacity === '0') return [];
    if (roboneo && !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return [];
    if (element instanceof HTMLImageElement) {
      if (!element.complete || !element.currentSrc || (roboneo && /^MT-0[1-3]-(input|ref)\b/i.test(element.alt))) return [];
      if (roboneo && element.matches(cleanImage)) {
        return box.width >= 80 && element.naturalWidth >= 256 && element.naturalHeight >= 256
          ? [{ index, type: 'clean_img', signature: element.currentSrc }] : [];
      }
      const largeEnough = roboneo
        ? element.naturalWidth >= 400 && element.naturalHeight >= 400 && box.width >= 180 && box.height >= 180
        : element.naturalWidth >= 256;
      return largeEnough ? [{ index, type: 'img', signature: element.currentSrc }] : [];
    }
    const minSize = roboneo ? 300 : 256;
    if (element.width < minSize || element.height < minSize || (roboneo && (box.width < minSize || box.height < minSize))) return [];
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
  }), { roboneo, cleanImage: roboneoCleanImage });
}

async function resolveCanvasSignatures(media: Locator, candidates: ResultCandidate[], timeout: number): Promise<ResultCandidate[]> {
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

async function captureCleanImage(page: Page, element: Locator, source: string, deadline: number): Promise<Capture> {
  const timeout = () => {
    const remaining = Math.ceil(deadline - performance.now());
    if (remaining <= 0) throw new errors.TimeoutError('成图捕获超时。');
    return Math.min(uiTimeoutMs, remaining);
  };
  const url = new URL(source);
  const currentPage = new URL(page.url());
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(currentPage.hostname);
  const remoteImage = ['http:', 'https:'].includes(url.protocol) && (!local || url.origin === currentPage.origin);
  if (remoteImage) {
    try {
      const response = await page.request.get(source, { timeout: timeout(), maxRedirects: 0 });
      try {
        if (response.ok()) {
          const bytes = await response.body();
          const png = bytes.subarray(0, pngSignature.length).equals(pngSignature);
          // 先用 Chromium 解码校验。PNG 保留原始字节，其他格式按原始尺寸转为 PNG。
          const converted = await element.evaluate(async (_node, { encoded, png }) => {
            const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
            const bitmap = await createImageBitmap(new Blob([bytes]));
            try {
              if (bitmap.width < 256 || bitmap.height < 256) throw new Error('下载图片尺寸不足。');
              if (png) return null;
              const canvas = document.createElement('canvas');
              canvas.width = bitmap.width;
              canvas.height = bitmap.height;
              canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
              const data = canvas.toDataURL('image/png').split(',')[1];
              if (!data) throw new Error('无法将下载图片编码为 PNG。');
              return data;
            } finally {
              bitmap.close();
            }
          }, { encoded: bytes.toString('base64'), png }, { timeout: timeout() });
          return { bytes: converted === null ? bytes : Buffer.from(converted, 'base64'), method: 'download' };
        }
      } finally {
        await response.dispose();
      }
    } catch {
      // CDN 鉴权或响应解码可能失败，继续从浏览器已显示的图像捕获。
    }
  }
  try {
    const data = await element.evaluate((image: HTMLImageElement, expected) => {
      if (image.currentSrc !== expected) throw new Error('生成图来源已变更。');
      // 只绘制原始图像像素，页面浮层不会进入成图。
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext('2d')!.drawImage(image, 0, 0);
      return canvas.toDataURL('image/png').split(',')[1];
    }, source, { timeout: timeout() });
    if (!data) throw new Error('无法将生成图编码为 PNG。');
    return { bytes: Buffer.from(data, 'base64'), method: 'element_screenshot' };
  } catch (error) {
    if (!remoteImage || !(error instanceof Error) || !/Tainted canvases|SecurityError/i.test(error.message)) throw error;
  }
  // 跨源图片可能无法读取 Canvas 像素。独立页只渲染原图，截取时没有工作台浮层。
  const isolated = await page.context().newPage();
  try {
    await isolated.evaluate((src) => {
      document.body.style.margin = '0';
      const image = new Image();
      image.src = src;
      document.body.append(image);
    }, source);
    await isolated.waitForFunction(() => {
      const image = document.images[0];
      return image?.complete && image.naturalWidth >= 256 && image.naturalHeight >= 256;
    }, undefined, { timeout: timeout() });
    return { bytes: await isolated.locator('img').screenshot({ type: 'png', timeout: timeout() }), method: 'element_screenshot' };
  } finally {
    await isolated.close();
  }
}

function failed(status: 'BLOCKED' | 'FAILED' | 'TIMEOUT', errorCode: string): Outcome {
  return { execution: { status, errorCode }, output: { image: null } };
}

const interrupted = ([status, code]: Stop) => failed(status, code);

async function generateOnce(
  page: Page, batchDir: string, caseId: string, generationTimeoutMs: number, pollIntervalMs: number,
  uploadSources?: Set<string>,
): Promise<Outcome> {
  const roboneo = uploadSources !== undefined;
  const generate = visible(roboneo ? page.locator(`${roboneoForm} ${roboneoSend}`)
    : page.getByRole('button', { name: /^(开始生成|立即生成|生成商品图|生成)$/ }));
  const checkStop = () => generationStop(page, roboneo);
  try {
    await generate.click({ trial: true, timeout: uiTimeoutMs });
  } catch (error) {
    const status = await checkStop();
    if (status) return interrupted(status);
    throw error;
  }
  const media = page.locator(roboneo ? roboneoMedia : resultMedia);
  const baselineCanvases = roboneo ? page.locator('canvas') : media;
  const baseline = (await resultCandidates(baselineCanvases, roboneo)).filter(({ type }) => type === 'canvas');
  const oldCanvases = new Set((await resolveCanvasSignatures(baselineCanvases, baseline, uiTimeoutMs))
    .map(({ signature }) => signature));
  const preSubmitStop = await checkStop();
  if (preSubmitStop) return interrupted(preSubmitStop);
  // 聚焦和输入期间可能又渲染了预览，提交前补录最新地址。
  const oldSources = await snapshotSources(page, roboneo);
  if (uploadSources) for (const src of uploadSources) oldSources.add(src);

  const origin = new URL(page.url()).origin;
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

  const key = ({ type, signature }: ResultCandidate) => `${type}:${signature}`;
  let previous = new Map<string, number>();
  const failedSources = new Set<string>();
  let previousUrl = page.url();
  while (performance.now() < deadline) {
    try {
      const status = await checkStop();
      if (status) return finish(interrupted(status));
      const url = page.url();
      if (roboneo && new URL(url).origin !== origin) {
        return finish(failed('FAILED', 'MEITU_RESULT_CAPTURE_FAILED'));
      }
      if (roboneo && url !== previousUrl) {
        previous.clear();
        failedSources.clear();
      }
      previousUrl = url;
      const remaining = deadline - performance.now();
      if (remaining <= 0) break;
      const observed = await resultCandidates(media, roboneo);
      const newImages = observed.filter(({ type, signature }) => type !== 'canvas'
        && !oldSources.has(signature) && !failedSources.has(signature));
      const cleanImages = newImages.filter(({ type }) => type === 'clean_img');
      const canvases = observed.filter(({ type, signature }) => type === 'canvas' && !oldCanvases.has(signature));
      let candidates = newImages;
      if (!roboneo || newImages.length === 0) {
        if (roboneo && canvases.length) {
          // 在画布取样前处理引导层，跨源画布的签名来自截图。
          await dismissAnnouncement(page, Math.max(1, Math.min(1000, Math.ceil(deadline - performance.now()))));
        }
        const resolved = await resolveCanvasSignatures(media, canvases, deadline - performance.now());
        candidates = [...newImages, ...resolved.filter(({ signature }) => !oldCanvases.has(signature))];
        if (!roboneo) candidates.sort((a, b) => a.index - b.index);
      }
      const observedAt = performance.now();
      const candidate = (cleanImages.length ? cleanImages : candidates).find((item) => {
        const firstSeen = previous.get(key(item));
        return roboneo ? firstSeen !== undefined && observedAt - firstSeen >= roboneoResultStableMs
          : item.type === 'img' || firstSeen !== undefined;
      });
      const captureBudget = deadline - performance.now();
      if (candidate && captureBudget > 0) {
        const element = media.nth(candidate.index);
        let capture: Capture;
        if (candidate.type === 'clean_img') {
          try {
            capture = await captureCleanImage(page, element, candidate.signature, deadline);
          } catch (error) {
            if (page.isClosed()) throw error;
            // 保持同一次提交，下一轮仍可选其他生成图或画布。
            failedSources.add(candidate.signature);
            continue;
          }
        } else {
          capture = { bytes: await element.screenshot({ type: 'png', timeout: Math.ceil(captureBudget) }),
            method: candidate.type === 'canvas' ? 'canvas_screenshot' : 'element_screenshot' };
        }
        const checkBudget = deadline - performance.now();
        if (checkBudget <= 0) break;
        const matching = (await resultCandidates(media, roboneo)).filter(({ index }) => index === candidate.index);
        const [afterward] = await resolveCanvasSignatures(media, matching, checkBudget);
        if (afterward?.signature === candidate.signature && afterward.type === candidate.type && (!roboneo || page.url() === url)) {
          const stop = await checkStop();
          if (stop) return finish(interrupted(stop));
          const path = `images/${caseId}-output.png`;
          await writeFile(join(batchDir, path), capture.bytes);
          return finish({ execution: { status: 'SUCCESS' }, output: { image: {
            path, captureMethod: capture.method,
          } } });
        }
      }
      previous = new Map(candidates.map((item) => [key(item), previous.get(key(item)) ?? observedAt]));
    } catch (error) {
      if (error instanceof errors.TimeoutError && !roboneo) break;
      // 同域跳转可能销毁本轮读 DOM 的执行上下文，下一轮重新取样。
      const navigating = error instanceof Error
        && /Execution context was destroyed|Cannot find context with specified id/i.test(error.message);
      if (!roboneo || (!navigating && !(error instanceof errors.TimeoutError))) {
        return finish(failed('FAILED', clickUnconfirmed ? 'MEITU_SUBMIT_UNCONFIRMED' : 'MEITU_RESULT_CAPTURE_FAILED'));
      }
      previous.clear();
    }
    const wait = deadline - performance.now();
    if (wait > 0) await delay(Math.min(pollIntervalMs, wait));
  }
  return finish(failedSources.size ? failed('FAILED', 'MEITU_RESULT_CAPTURE_FAILED') : failed('TIMEOUT', 'GENERATION_TIMEOUT'));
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
        let roboneo = false;
        const requireAuth = async () => {
          if (await authRequired(page, roboneo)) throw new AuthenticationRequired();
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
            const listener = new AbortController();
            try {
              const [chooser] = await Promise.all([
                page.waitForEvent('filechooser', { timeout: fileChooserTimeoutMs, signal: listener.signal }),
                tap(description),
              ]);
              await chooser.setFiles(path, { timeout: uiTimeoutMs });
            } finally {
              // Promise.all 处理两侧拒绝。视觉定位失败时立即撤销事件监听。
              listener.abort();
            }
          }
          await requireAuth();
        };

        stage = 'MEITU_NAVIGATION_FAILED';
        await page.goto(entry.href, { waitUntil: 'domcontentloaded', timeout: navigationTimeoutMs });
        if (await authRequired(page, true)) throw new AuthenticationRequired();
        stage = 'MEITU_WORKBENCH_UNAVAILABLE';
        const form = visible(page.locator(roboneoForm)).first();
        const workbench = page.locator('[data-testid="product-workbench"]').or(controls(page, modeLabels.solid_color[1]))
          .or(page.locator(productInput));
        try {
          await form.or(visible(workbench)).first().waitFor({ state: 'visible', timeout: entryRenderTimeoutMs });
        } catch (error) {
          if (!(error instanceof errors.TimeoutError)) throw error;
        }
        roboneo = await form.isVisible();
        await requireAuth();
        await dismissAnnouncement(page);
        await requireAuth();
        const generationTimeoutMs = this.options.generationTimeoutMs ?? config.meituGenerationTimeoutMs;
        if (roboneo) {
          const blocked = await generationStop(page, true);
          if (blocked) return interrupted(blocked);
          stage = 'MEITU_PRODUCT_UPLOAD_FAILED';
          const file = form.locator('input.x-design-roboneo-file-input[type="file"]').last();
          const uploadInput = await file.count() ? file : form.locator('input[type="file"]').last();
          await uploadInput.setInputFiles(referencePath ? [inputPath, referencePath] : [inputPath], { timeout: uiTimeoutMs });
          const oldSources = await settledUploadSources(page);

          stage = 'MEITU_SCENE_SETUP_FAILED';
          const textbox = visible(form.locator(roboneoTextbox)).first();
          await textbox.waitFor({ state: 'visible', timeout: uiTimeoutMs });
          await tap('点击页面中央的「请输入你的设计需求」输入框区域');
          stage = 'MEITU_SCENE_SETUP_FAILED';
          if (!await textbox.evaluate((node) => node.contains(document.activeElement), undefined, { timeout: uiTimeoutMs })) {
            await textbox.click({ timeout: uiTimeoutMs });
          }
          const prompt = [
            input.prompt,
            ...(referencePath ? ['第一张上传图是商品原图，第二张是参考场景图。'] : []),
            '请直接生成 1 张高清商品图，不要生成多张套图。',
          ].join(' ');
          // Playwright 的 fill 对 contenteditable 通过浏览器输入文字，会触发编辑器的 input 事件。
          await textbox.fill(prompt, { timeout: uiTimeoutMs });
          stage = 'MEITU_GENERATE_BUTTON_UNAVAILABLE';
          return generateOnce(page, batchDir, caseId, generationTimeoutMs, this.options.pollIntervalMs ?? 1500, oldSources);
        }

        if (!await visible(workbench).first().isVisible()) {
          const name = /^AI\s*商品图$/i;
          await click(page.getByRole('link', { name }).or(controls(page, name)), '进入「AI 商品图」工作台的入口卡片');
          const active = context.pages().at(-1);
          if (active && active !== page) {
            await active.waitForLoadState('domcontentloaded', { timeout: navigationTimeoutMs });
            page = active;
          }
          await requireAuth();
          await dismissAnnouncement(page);
          await requireAuth();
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
        return generateOnce(page, batchDir, caseId, generationTimeoutMs, this.options.pollIntervalMs ?? 1000);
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
