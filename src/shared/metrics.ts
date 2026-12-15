import type { Overview, MetricTotals, WebRunDetail } from './web-contracts.js';

export const dimensions = {
  adherence: '提示遵循', fidelity: '主体保真', structure: '结构合理', visual: '视觉质量', coherence: '场景协调',
} as const;
export const dimensionKeys = Object.keys(dimensions) as (keyof typeof dimensions)[];
export const defectLabels = {
  PROMPT_MISMATCH: '提示偏差', SUBJECT_DRIFT: '主体偏移', STRUCTURE_ERROR: '结构异常',
  VISUAL_ARTIFACT: '视觉瑕疵', COHERENCE_ERROR: '场景失调', TEXT_ERROR: '文字错误', OTHER: '其他缺陷',
} as const;
export const reviewLabels = {
  CONFIRMED_BAD: '确认坏例', OVERRIDDEN_PASS: 'AI 误判，改为通过', PENDING: '待复核',
} as const;
export const isPending = (run: WebRunDetail) =>
  run.record.execution.status === 'SUCCESS' &&
  (run.reviewOutdated || (
    (!run.humanReview || run.humanReview.decision === 'PENDING') &&
    ['BAD', 'REVIEW'].includes(run.record.judge.verdict)
  ) || run.humanReview?.decision === 'PENDING');

export function summarizeRuns(runs: readonly WebRunDetail[]) {
  const successful = runs.filter(({ record }) => record.execution.status === 'SUCCESS');
  const judged = successful.filter(({ record }) => record.judge.status === 'SUCCESS');
  const badCount = judged.filter(({ record }) => record.judge.verdict === 'BAD').length;
  const metrics: MetricTotals = {
    totalCases: runs.length, executionSuccessCount: successful.length,
    executionSuccessRate: runs.length ? successful.length / runs.length : null,
    judgedCount: judged.length, badCount, badRate: judged.length ? badCount / judged.length : null,
    pendingCount: runs.filter(isPending).length,
  };
  const scores = { adherence: 0, fidelity: 0, structure: 0, visual: 0, coherence: 0 };
  const counts = new Map<keyof typeof defectLabels, number>();
  let scored = 0;
  for (const { record: { judge } } of judged) {
    if (judge.scores) {
      scored++;
      for (const key of dimensionKeys) scores[key] += judge.scores[key];
    }
    for (const { type } of judge.defects) counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const averages: Overview['averages'] = scored ? dimensionKeys.map((key) => ({ key, score: scores[key] / scored })) : null;
  const defects = [...counts].map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
  return { metrics, averages, defects };
}
