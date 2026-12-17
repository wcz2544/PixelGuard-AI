import { z } from 'zod';
import { computeVerdict } from '../../../src/contracts.js';
import {
  BatchDetailSchema, BatchQuerySchema, OverviewQuerySchema, RejudgeRequestSchema,
  RetryRequestSchema, ReviewRequestSchema, StartJobRequestSchema,
} from '../../../src/shared/web-contracts.js';
import type {
  ApiClient, BatchDetail, BatchQuery, BatchSummary, JobEvent, JobEventType, JobSnapshot, JobStage,
  OverviewQuery, RejudgeRequest, RetryRequest, ReviewRequest, StartJobRequest, WebRunDetail,
} from '../../../src/shared/web-contracts.js';
import { formatBugReport, publicText } from '../../../src/shared/bug-report.js';
import { isPending, summarizeRuns } from '../../../src/shared/metrics.js';
import { caseFixtures, fixedSample, makeHistory, makeRun, makeShowcaseRuns, showcaseBatchId } from '../fixtures/mock-data.js';

const storageKey = 'pixelguard.web.mock.v1';
const date = () => new Date().toISOString();
const endEvents = ['job.completed', 'job.failed', 'job.stopped'];
export const fallbackMessage = 'Playwright 常规定位未命中，已通过 Midscene 视觉定位恢复操作';
export const jobIsActive = (job: JobSnapshot | null) => !!job && ['STARTING', 'RUNNING', 'FINALIZING'].includes(job.status);

class MockError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(status + ' ' + code + ' · ' + message);
  }
}

interface Job {
  snapshot: JobSnapshot;
  events: JobEvent[];
  listeners: Set<(event: JobEvent) => void>;
  records: WebRunDetail[];
}
const summary = ({ records, ...batch }: BatchDetail): BatchSummary => ({ ...batch, metrics: summarizeRuns(records).metrics });
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class MockApiClient implements ApiClient {
  private jobs = new Map<string, Job>();
  private activeId: string | null = null;
  private baseline = makeHistory();

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'>) {}

  private read(): BatchDetail[] {
    const stored = this.storage.getItem(storageKey);
    if (stored) {
      try {
        const parsed = z.array(BatchDetailSchema).safeParse(JSON.parse(stored));
        if (parsed.success) {
          const showcase = parsed.data.find(({ batchId }) => batchId === showcaseBatchId);
          let migrated = false;
          if (showcase) {
            const saved = new Map(showcase.records.map((run) => [run.record.runId, run]));
            const ordered = makeShowcaseRuns(showcase.createdAt).map((run) => {
              const previous = saved.get(run.record.runId);
              saved.delete(run.record.runId);
              return previous ?? run;
            });
            ordered.push(...saved.values());
            migrated = ordered.some((run, index) => run !== showcase.records[index]);
            if (migrated) {
              showcase.records = ordered;
              showcase.metrics = summarizeRuns(ordered).metrics;
            }
          }
          // 兼容浏览器里已保存的体验批次的旧版展示文案。
          for (const { records } of parsed.data) {
            for (const { record: { judge, execution } } of records) {
              if (judge.model === 'PixelGuard Mock') judge.model = 'PixelGuard 示例裁判';
              if (judge.summary?.startsWith('模拟重新评估已完成')) judge.summary = judge.summary.slice(2);
              if (execution.message === '等待成图超过模拟时限。') execution.message = '超时示例：未在限定时间内收到生成图。';
              if (execution.message === '生成请求触发模拟内容风控。') execution.message = '内容风控示例：生成请求被拦截。';
            }
          }
          const savedIds = new Set(parsed.data.map(({ batchId }) => batchId));
          if (migrated) this.write(parsed.data);
          return [...this.baseline.filter(({ batchId }) => !savedIds.has(batchId)), ...parsed.data]
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        }
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    return structuredClone(this.baseline);
  }

  private write(batches: BatchDetail[]) {
    this.storage.setItem(storageKey, JSON.stringify(batches));
  }

  private findRun(runId: string, batches = this.read()) {
    for (const batch of batches) {
      const run = batch.records.find((item) => item.record.runId === runId);
      if (run) return { batch, run };
    }
    throw new MockError(404, 'RUN_NOT_FOUND', '找不到该运行记录');
  }

  private filter(query: BatchQuery) {
    const days = query.range === '7d' ? 7 : query.range === '30d' ? 30 : Infinity;
    return this.read().filter((batch) =>
      (!query.mode || batch.mode === query.mode) &&
      Date.parse(batch.createdAt) >= Date.now() - days * 86400000 &&
      (!query.pending || batch.records.some(isPending)) &&
      (!query.defect || batch.records.some(({ record }) => record.judge.defects.some(({ type }) => type === query.defect))),
    );
  }

  async getOverview(query: OverviewQuery = {}) {
    const batches = this.filter(OverviewQuerySchema.parse(query));
    const summaries = batches.map(summary);
    return {
      ...summarizeRuns(batches.flatMap((batch) => batch.records)),
      recentBatches: summaries.slice(0, 6),
      trend: summaries.map(({ batchId, mode, createdAt, metrics }) => ({ batchId, mode, createdAt, metrics })).reverse(),
    };
  }

  async listBatches(query: BatchQuery = {}) {
    return this.filter(BatchQuerySchema.parse(query)).map(summary);
  }

  async getBatch(batchId: string) {
    const batch = this.read().find((item) => item.batchId === batchId);
    if (!batch) throw new MockError(404, 'BATCH_NOT_FOUND', '找不到该巡检批次');
    return { ...batch, ...summary(batch) };
  }

  async listCases() {
    const batches = this.read();
    return caseFixtures.map((item) => {
      const matching = batches.flatMap((batch) => batch.records
        .filter(({ record }) => record.caseId === item.caseId)
        .map((run) => ({ batchId: batch.batchId, run })));
      return {
        ...item, metrics: summarizeRuns(matching.map(({ run }) => run)).metrics,
        recentRuns: matching.slice(0, 5).map(({ batchId, run: { record } }) => ({
          batchId, runId: record.runId, startedAt: record.startedAt, execution: record.execution.status, verdict: record.judge.verdict,
        })),
      };
    });
  }

  async startJob(request: StartJobRequest) {
    return this.launch(StartJobRequestSchema.parse(request));
  }

  private launch(request: StartJobRequest, source?: { batchId: string; runId: string; attempt: number }) {
    if (this.activeId) throw new MockError(409, 'JOB_BUSY', '已有巡检任务正在运行');
    const items = request.caseIds.map((id) => caseFixtures.find((item) =>
      item.caseId === id && !item.reserved && item.target === (request.mode === 'real' ? 'meitu' : 'lab'),
    ));
    if (items.some((item) => !item)) throw new MockError(400, 'INVALID_CASE', '所选用例无法在当前模式运行');
    const jobId = crypto.randomUUID();
    const job: Job = {
      snapshot: {
        jobId, mode: request.mode, status: 'STARTING', startedAt: date(),
        sourceBatchId: source?.batchId, sourceRunId: source?.runId,
        stopRequested: false, stage: 'waiting', completed: 0,
        cases: request.caseIds.map((caseId) => ({ caseId, status: 'QUEUED' })),
      },
      events: [], records: [], listeners: new Set(),
    };
    this.jobs.set(jobId, job);
    this.activeId = jobId;
    void this.run(job, request, items as (typeof caseFixtures)[number][], source?.attempt).catch(() => {
      this.finish(job, 'FAILED', 'job.failed', '任务失败，无法保存体验记录。');
    });
    return structuredClone(job.snapshot);
  }

  private emit(job: Job, type: JobEventType, message: string, stage?: JobStage) {
    if (stage) job.snapshot.stage = stage;
    const event: JobEvent = {
      sequence: job.events.length + 1, type, message, timestamp: date(),
      caseId: job.snapshot.currentCaseId, snapshot: structuredClone(job.snapshot),
    };
    job.events.push(event);
    for (const listener of job.listeners) listener(structuredClone(event));
    if (endEvents.includes(type)) job.listeners.clear();
  }

  private finish(job: Job, status: 'COMPLETED' | 'STOPPED' | 'FAILED', type: JobEventType, message: string) {
    job.snapshot.status = status;
    delete job.snapshot.currentCaseId;
    this.activeId = null;
    this.emit(job, type, message);
  }

  private async run(job: Job, request: StartJobRequest, items: (typeof caseFixtures)[number][], attempt?: number) {
    await delay(180);
    job.snapshot.status = 'RUNNING';
    this.emit(job, 'job.started', '巡检已启动 · ' + request.mode.toUpperCase() + ' · 演示模式');
    const batchId = 'PG-' + request.mode.toUpperCase() + '-' + job.snapshot.jobId.slice(0, 8).toUpperCase();
    const step = Math.max(120, Math.round(750 / Math.sqrt(items.length)));
    for (const [index, item] of items.entries()) {
      const state = job.snapshot.cases[index]!;
      job.snapshot.currentCaseId = item.caseId;
      state.status = 'RUNNING';
      this.emit(job, 'case.started', '排队就绪 · ' + item.name, 'waiting');
      const run = makeRun(batchId, item, request.mode, date(), { marketing: request.includeMarketing ?? request.marketing, attempt });
      await delay(step / 2);
      this.emit(job, 'execution.started', '执行页面操作，提交生成请求', 'automation');
      if (run.replaySteps) {
        await delay(step / 2);
        this.emit(job, 'execution.fallback', fallbackMessage, 'automation');
      }
      await delay(step / 2);
      this.emit(job, 'execution.started', '等待生成状态更新', 'generation');
      await delay(step);
      this.emit(job, 'execution.completed', run.record.execution.status === 'SUCCESS' ?
        '生成成功 · 已捕获 PNG 素材' : '执行结束 · ' + run.record.execution.errorCode, 'capture');
      await delay(step / 2);
      if (run.record.judge.status === 'SUCCESS') {
        this.emit(job, 'judge.started', '开始五维裁判', 'judge');
        await delay(step / 2);
        this.emit(job, 'judge.completed', '五维裁判完成 · ' + run.record.judge.verdict);
      }
      job.records.push(run);
      Object.assign(state, { status: 'COMPLETED', execution: run.record.execution.status, verdict: run.record.judge.verdict });
      job.snapshot.completed++;
      this.emit(job, 'case.completed', '用例结果已保存', 'save');
      if (job.snapshot.stopRequested) break;
      await delay(step / 3);
      if (job.snapshot.stopRequested) break;
    }
    job.snapshot.status = 'FINALIZING';
    await delay(100);
    this.write([{
      batchId, mode: request.mode, target: request.mode === 'real' ? 'meitu' : 'lab', createdAt: date(),
      records: job.records, metrics: summarizeRuns(job.records).metrics,
      sourceBatchId: job.snapshot.sourceBatchId, sourceRunId: job.snapshot.sourceRunId,
    }, ...this.read()]);
    job.snapshot.batchId = batchId;
    for (const state of job.snapshot.cases) if (state.status === 'QUEUED') state.status = 'SKIPPED';
    const stopped = job.snapshot.stopRequested && job.records.length < items.length;
    this.finish(job, stopped ? 'STOPPED' : 'COMPLETED', stopped ? 'job.stopped' : 'job.completed',
      stopped ? '已在用例边界停止，完成的结果已归档' : '巡检完成，结果已归档');
  }

  private getJobState(jobId: string) {
    const job = this.jobs.get(jobId);
    if (!job) throw new MockError(404, 'JOB_NOT_FOUND', '找不到该任务');
    return job;
  }

  async stopAfterCurrentCase(jobId: string) {
    const { snapshot } = this.getJobState(jobId);
    if (jobIsActive(snapshot)) snapshot.stopRequested = true;
    return structuredClone(snapshot);
  }

  async getActiveJob() {
    return this.activeId ? this.getJob(this.activeId) : null;
  }

  async getJob(jobId: string) {
    return structuredClone(this.getJobState(jobId).snapshot);
  }

  subscribeJob(jobId: string, onEvent: (event: JobEvent) => void, afterSequence = 0) {
    const job = this.getJobState(jobId);
    for (const event of job.events) if (event.sequence > afterSequence) onEvent(structuredClone(event));
    if (jobIsActive(job.snapshot)) job.listeners.add(onEvent);
    return () => { job.listeners.delete(onEvent); };
  }

  async saveReview(request: ReviewRequest) {
    const { runId, decision, note, judgeRevision, expectedRevision } = ReviewRequestSchema.parse(request);
    const batches = this.read();
    const { run } = this.findRun(runId, batches);
    if (run.record.judgeRevision !== judgeRevision || (run.humanReview?.revision ?? 0) !== expectedRevision) {
      throw new MockError(409, 'STALE_REVIEW', '记录已更新，请刷新后重新确认');
    }
    if (decision !== 'PENDING' && (!run.assets.outputUrl || run.record.execution.status !== 'SUCCESS')) {
      throw new MockError(422, 'NO_OUTPUT', '无成图记录仅支持执行备注');
    }
    run.humanReview = { runId, decision, note: publicText(note.trim()), reviewedAt: date(), revision: expectedRevision + 1, judgeRevision };
    run.effectiveVerdict = decision === 'CONFIRMED_BAD' ? 'BAD' : decision === 'OVERRIDDEN_PASS' ? 'PASS' : run.record.judge.verdict;
    run.reviewOutdated = false;
    this.write(batches);
    return run;
  }

  async retryCase(request: RetryRequest) {
    const { batchId, runId, includeMarketing, marketing } = RetryRequestSchema.parse(request);
    const { batch, run } = this.findRun(runId);
    if (batch.batchId !== batchId) throw new MockError(404, 'RUN_NOT_FOUND', '来源批次与运行记录不匹配');
    return this.launch({ mode: batch.mode, caseIds: [run.record.caseId], includeMarketing: includeMarketing ?? marketing ?? !!run.marketing },
      { batchId, runId, attempt: run.record.attempt + 1 });
  }

  async rejudgeCase(request: RejudgeRequest) {
    const { runId, judgeRevision } = RejudgeRequestSchema.parse(request);
    const batches = this.read();
    const { run } = this.findRun(runId, batches);
    if (run.record.judgeRevision !== judgeRevision) throw new MockError(409, 'STALE_JUDGE', '裁判已更新，请刷新后重试');
    if (!run.assets.outputUrl || run.record.execution.status !== 'SUCCESS') {
      throw new MockError(422, 'NO_OUTPUT', '无成图记录无法重新评估');
    }
    const previous = run.record.judge.scores;
    const sample = fixedSample(run.record.caseId);
    const scores = sample?.scores ?? (previous ? { ...previous, visual: previous.visual === 5 ? 4 : previous.visual + 1 } :
      { adherence: 5, fidelity: 5, structure: 5, visual: 4, coherence: 5 });
    const verdict = computeVerdict(scores);
    run.record.judgeRevision++;
    run.record.judge = {
      ...run.record.judge, status: 'SUCCESS', scores, verdict,
      defects: sample?.defects ?? run.record.judge.defects,
      summary: sample?.summary ?? '重新评估已完成，已复核成图清晰度及现有缺陷证据。',
    };
    run.effectiveVerdict = verdict;
    run.reviewOutdated = !!run.humanReview;
    this.write(batches);
    return run;
  }

  async getBugReport(runId: string) {
    const { batch, run } = this.findRun(runId);
    return formatBugReport(batch.batchId, run);
  }

  async resetDemoData() {
    if (this.activeId) throw new MockError(409, 'JOB_BUSY', '巡检结束后可重置体验数据');
    const baseline = makeHistory();
    this.write(baseline);
    this.baseline = baseline;
    this.jobs.clear();
  }
}
