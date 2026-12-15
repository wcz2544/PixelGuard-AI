import { labCases } from '../../../cases/lab-cases.js';
import { meituCases } from '../../../cases/meitu-cases.js';
import { SCHEMA_VERSION, computeVerdict } from '../../../src/contracts.js';
import type { Mode, QualityScores } from '../../../src/contracts.js';
import type { BatchDetail, CaseSummary, PublicRunRecord, WebRunDetail } from '../../../src/shared/web-contracts.js';
import { summarizeRuns } from '../../../src/shared/metrics.js';

const image = (name: string) => '/demo-assets/' + name + '.png';
type CaseFixture = Omit<CaseSummary, 'metrics' | 'recentRuns'>;
const labNames = ['商品图基准生成', '布局漂移与视觉恢复', '杯体结构异常', '生成等待超时', '内容风控拦截'];
const meituNames = ['纯色背景替换', '文字描述场景', '参考图场景迁移'];
const labFaults = {
  layout_shift: '移动主按钮并变更 DOM 标识，验证 Midscene 视觉定位回退。',
  bad_anatomy: '替换为含多余杯柄、轮廓异常和文字瑕疵的固定成图。',
  timeout: '模拟等待生成超时，跳过成图和画质裁判。',
  prompt_block: '模拟内容风控拦截，跳过成图和画质裁判。',
};

export const caseFixtures: CaseFixture[] = [
  ...labCases.map((item, index) => ({
    caseId: item.caseId, name: labNames[index]!, target: item.target, inputUrl: image('input'),
    prompt: item.input.prompt, reserved: false,
    tags: ['本地靶场', ['基准', '视觉自愈', '画质坏例', '超时', '内容风控'][index]!],
    checkpoints: ['保持单侧杯柄与清晰标贴', '核对' + labNames[index]],
    fault: item.fault ? labFaults[item.fault] : undefined,
  })),
  ...[
    { caseId: 'LAB-06', name: '护肤品中文乱码', prompt: '保留护肤品包装上的中文品牌名及净含量，文字清晰可辨。', tag: '文字保真' },
    { caseId: 'LAB-07', name: '手持六指畸形', prompt: '生成单手自然握持商品的场景，手指数量和关节结构正确。', tag: '人体结构' },
  ].map(({ tag, ...item }) => ({
    ...item, target: 'lab' as const, inputUrl: image('input'), reserved: true,
    tags: ['预留', tag], checkpoints: [tag], fault: '预留故障注入场景，原图使用现有商品素材占位。',
  })),
  ...meituCases.map((item, index) => ({
    caseId: item.caseId, name: meituNames[index]!, target: item.target, inputUrl: image('input'),
    referenceUrl: item.sceneMode === 'reference_scene' ? image('ref-scene') : undefined,
    prompt: item.input.prompt, reserved: false, tags: ['美图设计室', meituNames[index]!],
    checkpoints: ['商品造型、颜色和标贴保真', index === 0 ? '背景均匀、边缘无残留' : '背景光影与商品协调'],
  })),
];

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
  const lab = labCases.find((entry) => entry.caseId === caseId);
  const status = options.variant === 'timeout' ? 'TIMEOUT' :
    options.variant ? 'SUCCESS' : lab?.expectedExecutionStatus ?? 'SUCCESS';
  const successful = status === 'SUCCESS';
  const bad = successful && (options.variant === 'bad' || (!options.variant && caseId === 'LAB-03'));
  const fallback = successful && caseId === 'LAB-02';
  const scores = successful ? (bad ? { adherence: 4, fidelity: 2, structure: 1, visual: 2, coherence: 3 } :
    options.variant === 'review' ? { ...perfect, visual: 3, coherence: 4 } : perfect) : null;
  const defects: PublicRunRecord['judge']['defects'] = bad ? [
    { type: 'STRUCTURE_ERROR', evidence: '杯体右侧和左后方同时长出杯柄，形态与原图的单侧杯柄不符。' },
    { type: 'SUBJECT_DRIFT', evidence: '杯口与底部轮廓发生变形，商品比例偏离原图。' },
    { type: 'TEXT_ERROR', evidence: '杯身白色标贴文字出现破碎笔画，无法辨认。' },
    { type: 'VISUAL_ARTIFACT', evidence: '杯柄连接处出现锯齿和重影，杯缘有局部过渡断裂。' },
  ] : options.variant === 'review' ? [{ type: 'VISUAL_ARTIFACT', evidence: '主体右缘存在轻微软边，需要人工确认。' }] : [];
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
        message: status === 'TIMEOUT' ? '等待成图超过模拟时限。' : status === 'BLOCKED' ? '生成请求触发模拟内容风控。' : undefined,
      },
      output: { image: successful ? { captureMethod: mode === 'real' ? 'element_screenshot' : 'lab_asset' } : null },
      judge: {
        source: 'replay', model: 'PixelGuard Mock', rubricVersion: '1.0.0',
        status: successful ? 'SUCCESS' : 'SKIPPED', scores, verdict, defects,
        summary: bad ? '主要问题集中在商品结构与标贴保真，建议进入人工复核。' :
          successful ? (verdict === 'REVIEW' ? '边缘清晰度存在疑点，建议核对原图。' : '主体细节、结构和场景符合当前样例要求。') : undefined,
      },
    },
    assets: { inputUrl, referenceUrl, outputUrl: successful ? image(bad ? 'bad-anatomy' : 'good') : undefined },
    replaySteps: fallback ? [
      { elapsedMs: 140, action: 'Playwright 常规定位', detail: '主按钮的 DOM 标识已变化，原选择器未命中。', state: 'miss' },
      { elapsedMs: 320, action: 'Midscene 视觉定位', detail: '从当前页面截图识别「生成」按钮和可点击区域。', state: 'recover' },
      { elapsedMs: 450, action: '恢复生成流程', detail: '触发按钮后检测到状态变化，继续捕获成图。', state: 'complete' },
    ] : undefined,
    marketing: options.marketing && successful ? { ...marketingExample } : undefined,
    effectiveVerdict: verdict,
    reviewOutdated: false,
  };
}

export function makeHistory(now = Date.now()): BatchDetail[] {
  const seeds = [
    { batchId: 'PG-DEMO-104', days: 12, mode: 'demo', ids: ['LAB-01', 'LAB-02', 'LAB-03'], variants: ['pass', 'pass', 'pass'] },
    { batchId: 'PG-DEMO-117', days: 6, mode: 'demo', ids: ['LAB-01', 'LAB-02', 'LAB-03', 'LAB-04', 'LAB-05'], variants: [] },
    { batchId: 'PG-LAB-126', days: 3, mode: 'lab', ids: ['LAB-01', 'LAB-02', 'LAB-03', 'LAB-04'], variants: [] },
    { batchId: 'PG-REAL-131', days: 1, mode: 'real', ids: ['MT-01', 'MT-02', 'MT-03'], variants: ['pass', 'timeout', 'review'] },
  ] as const;
  return seeds.map<BatchDetail>(({ batchId, days, mode, ids, variants }) => {
    const createdAt = new Date(now - days * 86400000).toISOString();
    const records = ids.map((id, index) => makeRun(batchId, caseFixtures.find((item) => item.caseId === id)!, mode, createdAt, {
      variant: variants[index], marketing: mode === 'lab' && id === 'LAB-03',
    }));
    return { batchId, mode, target: mode === 'real' ? 'meitu' : 'lab', createdAt, records, metrics: summarizeRuns(records).metrics };
  }).reverse();
}
