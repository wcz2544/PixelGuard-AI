import type { Mode, RunRecord } from '../contracts.js';
import type { JobEvent, JobEventType, JobSnapshot, JobStage } from './web-contracts.js';

const notices: Record<JobEventType, [JobStage, string]> = {
  'job.started': ['waiting', '巡检任务已启动'],
  'case.started': ['automation', '开始处理用例'],
  'execution.started': ['generation', '开始自动化执行并等待成图'],
  'execution.fallback': ['automation', '常规定位未命中，已触发定位回退'],
  'execution.completed': ['capture', '执行结束，已记录成图或失败状态'],
  'judge.started': ['judge', '开始五维画质评估'],
  'judge.completed': ['judge', '画质评估结束'],
  'case.completed': ['save', '用例记录已保存'],
  'job.completed': ['save', '巡检已完成，批次已归档'],
  'job.stopped': ['save', '当前用例已保存，巡检已停止'],
  'job.failed': ['save', '任务失败，请检查本机运行配置或历史批次'],
};

export const jobIsActive = (job: JobSnapshot | null | undefined) =>
  !!job && ['STARTING', 'RUNNING', 'FINALIZING'].includes(job.status);

export function initialJob(jobId: string, mode: Mode, caseIds: readonly string[]): JobSnapshot {
  return {
    jobId, mode, startedAt: new Date().toISOString(), status: 'STARTING', stopRequested: false,
    stage: 'waiting', completed: 0, cases: caseIds.map((caseId) => ({ caseId, status: 'QUEUED' })),
  };
}

export function advanceJob(snapshot: JobSnapshot, sequence: number, type: JobEventType,
  caseId?: string, result?: Partial<Pick<RunRecord, 'execution' | 'judge'>>): JobEvent {
  const [stage, notice] = notices[type];
  let message = notice;
  if (type === 'execution.fallback' && snapshot.mode === 'demo') {
    message = 'Playwright 常规定位未命中，已通过靶场离线定位恢复操作';
  } else if (type === 'execution.fallback' && result?.execution?.locator === 'midscene') {
    message = 'Playwright 常规定位未命中，已触发 Midscene 视觉定位';
  }
  snapshot.stage = stage;
  const item = snapshot.cases.find((entry) => entry.caseId === caseId);
  if (type === 'job.started') snapshot.status = 'RUNNING';
  if (type === 'case.started' && item) {
    snapshot.currentCaseId = item.caseId;
    item.status = 'RUNNING';
  }
  if (type === 'case.completed' && item) {
    item.status = 'COMPLETED';
    item.execution = result?.execution?.status;
    item.verdict = result?.judge?.verdict;
    snapshot.completed++;
  }
  if (type === 'job.completed' || type === 'job.stopped' || type === 'job.failed') {
    snapshot.status = type === 'job.completed' ? 'COMPLETED' : type === 'job.stopped' ? 'STOPPED' : 'FAILED';
    snapshot.currentCaseId = undefined;
    for (const entry of snapshot.cases) if (entry.status !== 'COMPLETED') entry.status = 'SKIPPED';
  }
  return { sequence, type, timestamp: new Date().toISOString(), caseId, message, snapshot: structuredClone(snapshot) };
}
