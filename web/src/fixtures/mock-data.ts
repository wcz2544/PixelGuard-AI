/// <reference types="vite/client" />
import { extendedReplay } from '../../../cases/extended-replay.js';
import { allLabCases } from '../../../cases/lab-cases.js';
import { SCHEMA_VERSION, computeVerdict } from '../../../src/contracts.js';
import type { Mode, QualityScores } from '../../../src/contracts.js';
import type { BatchDetail, PublicRunRecord, WebRunDetail } from '../../../src/shared/web-contracts.js';
import { caseCatalog, caseImage as image } from '../../../src/shared/case-catalog.js';
import { summarizeRuns } from '../../../src/shared/metrics.js';

type CaseFixture = (typeof caseCatalog)[number];
const assetPrefix = (import.meta.env?.BASE_URL ?? '/') + (import.meta.env?.VITE_ROUTER_MODE === 'hash' ? 'lab-assets/' : 'demo-assets/');
const assetUrl = (url: string) => assetPrefix + url.slice('/demo-assets/'.length);
export const caseFixtures = caseCatalog.map(({ inputUrl, referenceUrl, outputUrl, ...item }) => ({
  ...item, inputUrl: assetUrl(inputUrl), referenceUrl: referenceUrl && assetUrl(referenceUrl),
  outputUrl: outputUrl && assetUrl(outputUrl),
}));

export function fixedSample(caseId: string) {
  const scenario = allLabCases.find((entry) => entry.caseId === caseId)?.scenario;
  return scenario === undefined ? undefined : extendedReplay[scenario];
}

export const showcaseBatchId = 'PG-DEMO-142';
const showcaseCaseIds = ['LAB-10', 'LAB-08', 'LAB-12', 'LAB-13', 'LAB-09', 'LAB-14', 'LAB-15', 'LAB-11', 'LAB-06', 'LAB-07', 'LAB-03'] as const;

const perfect: QualityScores = { adherence: 5, fidelity: 5, structure: 5, visual: 5, coherence: 5 };
export const marketingExample = {
  score: 3, rationale: '主体辨识度较高，桌面场景具备基础商品展示价值。',
  suggestion: '保留商品边缘细节，并为促销文案预留更多留白。', rubricVersion: 'marketing-1.0',
};

export function makeRun(
  batchId: string, item: CaseFixture, mode: Mode, startedAt: string, options: {
    attempt?: number; marketing?: boolean; variant?: 'pass' | 'review' | 'timeout' | 'bad';
  } = {},
): WebRunDetail {
  const { caseId, target, prompt, inputUrl, referenceUrl } = item;
  const lab = allLabCases.find((entry) => entry.caseId === caseId);
  const sample = fixedSample(caseId);
  const status = options.variant === 'timeout' ? 'TIMEOUT' :
    options.variant ? 'SUCCESS' : lab?.expectedExecutionStatus ?? 'SUCCESS';
  const successful = status === 'SUCCESS';
  const bad = successful && (options.variant === 'bad' || (!options.variant && lab?.expectedVerdict === 'BAD'));
  const fallback = successful && caseId === 'LAB-02';
  const scores = successful ? (sample?.scores ?? (bad ? { adherence: 4, fidelity: 2, structure: 1, visual: 2, coherence: 3 } :
    options.variant === 'review' ? { ...perfect, visual: 3, coherence: 4 } : perfect)) : null;
  const defects: PublicRunRecord['judge']['defects'] = !successful ? [] : sample?.defects ?? (bad ? [
    { type: 'STRUCTURE_ERROR', evidence: '杯体右侧和左后方同时长出杯柄，形态与原图的单侧杯柄不符。' },
    { type: 'SUBJECT_DRIFT', evidence: '杯口与底部轮廓发生变形，商品比例偏离原图。' },
    { type: 'TEXT_ERROR', evidence: '杯身白色标贴文字出现破碎笔画，无法辨认。' },
    { type: 'VISUAL_ARTIFACT', evidence: '杯柄连接处出现锯齿和重影，杯缘有局部过渡断裂。' },
  ] : options.variant === 'review' ? [{ type: 'VISUAL_ARTIFACT', evidence: '主体右缘存在轻微软边，需要人工确认。' }] : []);
  const verdict = scores ? computeVerdict(scores) : 'UNJUDGED';
  const durationMs = mode === 'real' && caseId === 'MT-01' ? 69600 : status === 'TIMEOUT' ? 30000 : 2340;
  return {
    record: {
      schemaVersion: SCHEMA_VERSION, runId: batchId + '-' + caseId, caseId,
      attempt: options.attempt ?? 1, mode, target, startedAt, durationMs, input: { prompt }, judgeRevision: 1,
      execution: {
        status, generationMs: successful ? Math.max(0, durationMs - 320) : undefined,
        locator: fallback ? 'midscene' : 'playwright', fallbackUsed: fallback,
        errorCode: status === 'TIMEOUT' ? 'GENERATION_TIMEOUT' : status === 'BLOCKED' ? 'CONTENT_BLOCKED' : undefined,
        message: status === 'TIMEOUT' ? '超时示例：未在限定时间内收到生成图。' : status === 'BLOCKED' ? '内容风控示例：生成请求被拦截。' : undefined,
      },
      output: { image: successful ? { captureMethod: mode === 'real' ? 'element_screenshot' : 'lab_asset' } : null },
      judge: {
        source: 'replay', model: 'PixelGuard 示例裁判', rubricVersion: '1.0.0',
        status: successful ? 'SUCCESS' : 'SKIPPED', scores, verdict, defects,
        summary: successful ? sample?.summary ?? (bad ? '主要问题集中在商品结构与标贴保真，建议进入人工复核。' :
          verdict === 'REVIEW' ? '边缘清晰度存在疑点，建议核对原图。' : '主体细节、结构和场景符合当前样例要求。') : undefined,
      },
    },
    assets: { inputUrl, referenceUrl, outputUrl: successful ? (sample ? assetPrefix + sample.file : assetUrl(image(bad ? 'bad-anatomy' : 'good'))) : undefined },
    replaySteps: fallback ? [
      { elapsedMs: 140, action: 'Playwright 常规定位', detail: '主按钮的 DOM 标识已变化，原选择器未命中。', state: 'miss' },
      { elapsedMs: 320, action: 'Midscene 视觉定位', detail: '从当前页面截图识别「生成」按钮和可点击区域。', state: 'recover' },
      { elapsedMs: 450, action: '恢复生成流程', detail: '触发按钮后检测到状态变化，继续捕获成图。', state: 'complete' },
    ] : undefined,
    marketing: options.marketing && successful ? { ...(sample?.marketing ?? marketingExample) } : undefined,
    effectiveVerdict: verdict,
    reviewOutdated: false,
  };
}

export function makeShowcaseRuns(createdAt: string) {
  return showcaseCaseIds.map((id) => makeRun(
    showcaseBatchId, caseFixtures.find((item) => item.caseId === id)!, 'demo', createdAt, { marketing: true },
  ));
}

export function makeHistory(now = Date.now()): BatchDetail[] {
  const seeds = [
    { batchId: 'PG-DEMO-104', days: 12, mode: 'demo', ids: ['LAB-01', 'LAB-02', 'LAB-03'], variants: ['pass', 'pass', 'pass'] },
    { batchId: 'PG-DEMO-117', days: 6, mode: 'demo', ids: ['LAB-01', 'LAB-02', 'LAB-03', 'LAB-04', 'LAB-05'], variants: [] },
    { batchId: 'PG-LAB-126', days: 3, mode: 'lab', ids: ['LAB-01', 'LAB-02', 'LAB-03', 'LAB-04'], variants: [] },
    { batchId: 'PG-REAL-131', days: 1, mode: 'real', ids: ['MT-01', 'MT-02', 'MT-03'], variants: ['pass', 'timeout', 'review'] },
    { batchId: showcaseBatchId, days: 0, mode: 'demo', ids: showcaseCaseIds, variants: [] },
  ] as const;
  return seeds.map<BatchDetail>(({ batchId, days, mode, ids, variants }) => {
    const createdAt = new Date(now - days * 86400000).toISOString();
    const records = batchId === showcaseBatchId ? makeShowcaseRuns(createdAt) : ids.map((id, index) => makeRun(batchId, caseFixtures.find((item) => item.caseId === id)!, mode, createdAt, {
      variant: variants[index], marketing: mode === 'lab' && id === 'LAB-03',
    }));
    return { batchId, mode, target: mode === 'real' ? 'meitu' : 'lab', createdAt, records, metrics: summarizeRuns(records).metrics };
  }).reverse();
}
