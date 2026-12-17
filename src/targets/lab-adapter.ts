import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, errors } from 'playwright';
import type { Page } from 'playwright';
import { labInputFiles, labOutputFiles } from '../../cases/lab-cases.js';
import type { LabFault, LabScenario } from '../../cases/lab-cases.js';
import type { Config } from '../config.js';
import type { ExecutionResult, TargetAdapter, TestCase } from '../contracts.js';
import { locateWithMidscene } from './midscene-locator.js';
import type { VisualLocator } from './midscene-locator.js';

const assetsDir = fileURLToPath(new URL('../../lab/assets/', import.meta.url));
const resultAssets = new Set(labOutputFiles.map((file) => '/assets/' + file));
const generationTimeoutMs = 3000;
const generateDescription = '用于提交商品图任务的主按钮，文案为“开始生成”或“立即创作”';

type LabAdapterOptions = { useMidscene: false } | {
  useMidscene: true;
  config: Config;
  visualLocator?: VisualLocator;
};

export class LabAdapter implements TargetAdapter {
  readonly target = 'lab';

  constructor(
    private readonly url: string,
    private readonly batchDir: string,
    private readonly headed = process.env.PIXELGUARD_HEADED === '1',
    private readonly options: LabAdapterOptions = { useMidscene: false },
  ) {}

  async execute(testCase: TestCase & { fault?: LabFault; scenario?: LabScenario; inputAssetFile?: string; visualGenerate?: boolean }): Promise<ExecutionResult> {
    const started = performance.now();
    const { caseId, input, fault, scenario, inputAssetFile = 'input.png' } = testCase;
    if (testCase.target !== this.target || !/^[A-Za-z0-9_-]+$/.test(caseId)) {
      throw new Error('靶场用例的目标或用例编号无效。');
    }
    const inputName = caseId + '-input.png';
    if (input.imagePath !== 'images/' + inputName) {
      throw new Error('靶场原图路径必须位于批次的 images 目录。');
    }
    if (!labInputFiles.includes(inputAssetFile)) throw new Error('靶场原图不在素材白名单中。');
    const inputAsset = join(assetsDir, inputAssetFile);
    const imagesDir = join(this.batchDir, 'images');
    await mkdir(imagesDir, { recursive: true });
    await copyFile(inputAsset, join(imagesDir, inputName));

    const labUrl = new URL(this.url);
    if (scenario !== undefined) labUrl.searchParams.set('scenario', scenario);
    if (fault) labUrl.searchParams.set('fault', fault);
    const browser = await chromium.launch({ headless: !this.headed });
    let result: Omit<ExecutionResult, 'durationMs'>;
    try {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      try {
        await context.route(/^https?:\/\//, (route) => (
          new URL(route.request().url()).origin === labUrl.origin ? route.continue() : route.abort()
        ));
        const page = await context.newPage();
        try {
          await page.goto(labUrl.href);
          if (await page.locator('#status-banner[data-status="error"]').isVisible()) {
            return {
              execution: { status: 'FAILED', locator: 'playwright', fallbackUsed: false, errorCode: 'UNKNOWN_LAB_SCENARIO' },
              output: { image: null },
              durationMs: Math.round(performance.now() - started),
            };
          }
          await page.locator('#product-upload').setInputFiles(inputAsset);
          await page.locator('#prompt-input').fill(input.prompt);
          result = await this.generate(page, labUrl, caseId, imagesDir, testCase.visualGenerate);
        } finally {
          await page.close();
        }
      } finally {
        await context.close();
      }
    } finally {
      await browser.close();
    }
    return { ...result, durationMs: Math.round(performance.now() - started) };
  }

  private async generate(
    page: Page, labUrl: URL, caseId: string, imagesDir: string, visualGenerate = false,
  ): Promise<Omit<ExecutionResult, 'durationMs'>> {
    const execution: { locator: 'playwright' | 'midscene'; fallbackUsed: boolean } = {
      locator: 'playwright', fallbackUsed: this.options.useMidscene && visualGenerate,
    };
    let started = performance.now();
    if (!execution.fallbackUsed) {
      try {
        await page.locator('#generate-btn').click({ timeout: 500 });
      } catch (error) {
        if (!(error instanceof errors.TimeoutError)) throw error;
        execution.fallbackUsed = true;
      }
    }
    if (execution.fallbackUsed) {
      started = performance.now();
      if (this.options.useMidscene) {
        execution.locator = 'midscene';
        try {
          const locate = this.options.visualLocator ?? locateWithMidscene;
          await locate(page, generateDescription, this.options.config);
        } catch {
          return {
            execution: { ...execution, status: 'FAILED', errorCode: 'MIDSCENE_LOCATE_FAILED' },
            output: { image: null },
          };
        }
      } else {
        await page.getByRole('button', { name: '立即创作', exact: true }).click({ timeout: 1000 });
      }
    }

    const elapsed = () => Math.round(performance.now() - started);
    const banner = page.locator('#status-banner');
    try {
      await page.locator('#status-banner:is([data-status="success"], [data-status="blocked"])')
        .waitFor({ state: 'visible', timeout: generationTimeoutMs });
    } catch (error) {
      if (!(error instanceof errors.TimeoutError)) throw error;
      return {
        execution: { ...execution, status: 'TIMEOUT', generationMs: elapsed(), errorCode: 'GENERATION_TIMEOUT' },
        output: { image: null },
      };
    }

    const generationMs = elapsed();
    if (await banner.getAttribute('data-status') === 'blocked') {
      return {
        execution: { ...execution, status: 'BLOCKED', generationMs, errorCode: 'PROMPT_BLOCKED' },
        output: { image: null },
      };
    }

    // 确认页面已解码结果图，只从同源固定路由保存原始 PNG。
    const image = page.locator('#result-image');
    await page.waitForFunction(() => {
      const result = document.querySelector<HTMLImageElement>('#result-image');
      return result?.complete && result.naturalWidth > 0;
    }, undefined, { timeout: 1000 });
    const imageUrl = new URL(await image.evaluate((element: HTMLImageElement) => element.currentSrc));
    if (imageUrl.origin !== labUrl.origin || !resultAssets.has(imageUrl.pathname)) {
      throw new Error('靶场结果图地址不在允许的本地路由中。');
    }
    const response = await page.request.get(new URL(imageUrl.pathname, labUrl).href, {
      maxRedirects: 0,
      timeout: 1000,
    });
    try {
      if (!response.ok() || response.headers()['content-type'] !== 'image/png') {
        throw new Error('无法从靶场读取结果 PNG。');
      }
      const fileName = caseId + '-output.png';
      await writeFile(join(imagesDir, fileName), await response.body());
      return {
        execution: { ...execution, status: 'SUCCESS', generationMs },
        output: { image: { path: 'images/' + fileName, captureMethod: 'lab_asset' } },
      };
    } finally {
      await response.dispose();
    }
  }
}
