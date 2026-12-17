import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allLabCases, labCases } from '../cases/lab-cases.js';
import { meituCases } from '../cases/meitu-cases.js';
import { startLabServer } from '../lab/server.js';
import { assertMidsceneRunDir, loadConfig } from './config.js';
import { RunBatchSchema, RunRecordSchema, SCHEMA_VERSION, VlmJudgeResultSchema } from './contracts.js';
import type { ImageJudge, Mode, RunRecord, TargetAdapter, TestCase } from './contracts.js';
import { QwenJudge } from './judges/qwen-judge.js';
import { ReplayJudge } from './judges/replay-judge.js';
import { HtmlReporter } from './report/html-reporter.js';
import { advanceJob, initialJob } from './shared/job-state.js';
import type { JobEvent, JobEventType } from './shared/web-contracts.js';
import type { MarketingAssessment } from './shared/marketing.js';
import { loadAssessments, prepareAssessments } from './storage/assessment-store.js';
import { loadRunBatch, saveRunBatch } from './storage/json-store.js';
import { LabAdapter } from './targets/lab-adapter.js';
import { MeituAdapter } from './targets/meitu-adapter.js';
import type { VisualLocator } from './targets/midscene-locator.js';

export const defaultRunsDir = fileURLToPath(new URL('../runs/', import.meta.url));

export interface RunnerObserver {
  onEvent(event: JobEvent): void;
  shouldStopAfterCurrentCase?(): boolean;
  onBatchCreated?(batchDir: string): Promise<void>;
}

interface BatchRunOptions {
  runsDir?: string;
  headed?: boolean;
  caseIds?: string[];
  env?: NodeJS.ProcessEnv;
  visualLocator?: VisualLocator;
  observer?: RunnerObserver;
  includeMarketing?: boolean;
}

interface MeituRealOptions extends BatchRunOptions {
  all?: boolean;
  entryUrl?: string;
  generationTimeoutMs?: number;
  pollIntervalMs?: number;
}

function selectLabCases(caseIds?: string[]) {
  const selected = caseIds === undefined ? labCases : allLabCases.filter(({ caseId }) => caseIds.includes(caseId));
  if (!selected.length || (caseIds && selected.length !== new Set(caseIds).size)) {
    throw new Error('请指定有效的靶场用例编号：' + allLabCases.map(({ caseId }) => caseId).join('、') + '。');
  }
  return selected;
}

export async function runLabDemo(runsDir: string, options?: boolean | Pick<BatchRunOptions, 'headed' | 'caseIds' | 'observer' | 'includeMarketing'>) {
  const { headed, caseIds, observer, includeMarketing } = typeof options === 'boolean' ? { headed: options } : (options ?? {});
  return runLabBatch('demo', runsDir, selectLabCases(caseIds), (url, batchDir) => ({
    adapter: new LabAdapter(url, batchDir, headed),
    judge: new ReplayJudge(batchDir),
  }), observer, includeMarketing);
}

export async function runLabLive(options: BatchRunOptions = {}) {
  const { runsDir = defaultRunsDir, headed, caseIds, env, visualLocator, observer, includeMarketing } = options;
  const selected = selectLabCases(caseIds);
  const config = loadConfig('lab', env);
  assertMidsceneRunDir(config.midsceneRunDir);
  return runLabBatch('lab', runsDir, selected, (url, batchDir) => ({
    adapter: new LabAdapter(url, batchDir, headed, { useMidscene: true, config, visualLocator }),
    judge: new QwenJudge(config, batchDir),
  }), observer, includeMarketing);
}

export async function runMeituReal(options: MeituRealOptions = {}) {
  const { runsDir = defaultRunsDir, headed, all, caseIds, env, visualLocator, entryUrl,
    generationTimeoutMs, pollIntervalMs, observer, includeMarketing } = options;
  if (all && caseIds !== undefined) throw new Error('请单独使用 --all 或 --case。');
  const ids = new Set(caseIds ?? ['MT-01']);
  const selected = all ? meituCases : meituCases.filter(({ caseId }) => ids.has(caseId));
  if (!selected.length || (!all && selected.length !== ids.size)) {
    throw new Error('请指定有效的美图用例编号 MT-01 至 MT-03。');
  }
  const config = loadConfig('real', env);
  assertMidsceneRunDir(config.midsceneRunDir);
  return observe('real', selected.map(({ caseId }) => caseId), observer, async (emit) => {
    const batch = await createBatchDirectory('real', runsDir);
    return runBatch('real', batch, selected, new MeituAdapter({
      config, batchDir: batch.batchDir, headed, entryUrl, locate: visualLocator, generationTimeoutMs, pollIntervalMs,
    }), new QwenJudge(config, batch.batchDir), emit, observer, includeMarketing);
  });
}

export async function rejudgeBatch(batchDir: string, options: {
  force?: boolean; env?: NodeJS.ProcessEnv; runIds?: string[]; observer?: RunnerObserver;
  judgeFactory?: (directory: string) => ImageJudge;
  copyExternalReplays?: boolean;
} = {}) {
  const directory = resolve(batchDir);
  const before = await loadRunBatch(directory);
  const batch = structuredClone(before);
  const ids = options.runIds && new Set(options.runIds);
  if (ids && [...ids].some((id) => batch.records.filter(({ runId }) => runId === id).length !== 1)) {
    throw new Error('指定的重评记录不存在或存在重复编号。');
  }
  const selected = batch.records.filter(({ runId, execution, output, judge }) =>
    (!ids || ids.has(runId)) && execution.status === 'SUCCESS' && output.image && (options.force || judge.status !== 'SUCCESS'));
  const assessments = await loadAssessments(directory, before);
  return observe(batch.mode, selected.map(({ caseId }) => caseId), options.observer, async (emit) => {
    let judge: ImageJudge | undefined;
    for (const record of selected) {
      const { caseId, execution, input, output: { image } } = record;
      emit('case.started', caseId);
      emit('execution.started', caseId);
      if (execution.fallbackUsed) emit('execution.fallback', caseId, { execution });
      emit('execution.completed', caseId);
      emit('judge.started', caseId);
      judge ??= options.judgeFactory?.(directory) ??
        new QwenJudge(loadConfig(batch.mode === 'demo' ? 'lab' : batch.mode, options.env), directory);
      const { marketing, ...judgment } = await judge.judge({
        input, image: image!, includeMarketing: !!assessments.get(record.runId)?.marketing,
      });
      const result = VlmJudgeResultSchema.parse(judgment);
      emit('judge.completed', caseId);
      if (result.status === 'SUCCESS' || record.judge.status !== 'SUCCESS') {
        const prior = structuredClone(batch);
        record.judge = result;
        const finalize = result.status === 'SUCCESS' ? await prepareAssessments(directory, prior, [record],
          marketing ? new Map([[record.runId, marketing]]) : undefined) : undefined;
        await saveRunBatch(directory, batch);
        await finalize?.();
      }
      emit('case.completed', caseId, record);
      if (options.observer?.shouldStopAfterCurrentCase?.()) break;
    }
    await saveRunBatch(directory, batch);
    const reportPath = await new HtmlReporter(directory, options.copyExternalReplays).render(batch);
    return { batch, reportPath };
  });
}

async function runLabBatch(
  mode: 'demo' | 'lab',
  runsDir: string,
  cases: typeof labCases,
  createPipeline: (url: string, batchDir: string) => { adapter: LabAdapter; judge: ReplayJudge | QwenJudge },
  observer?: RunnerObserver, includeMarketing?: boolean,
) {
  return observe(mode, cases.map(({ caseId }) => caseId), observer, async (emit) => {
    const batch = await createBatchDirectory(mode, runsDir);
    const server = await startLabServer();
    try {
      const { adapter, judge } = createPipeline(server.url, batch.batchDir);
      return { ...await runBatch(mode, batch, cases, adapter, judge, emit, observer, includeMarketing), labUrl: server.url };
    } finally {
      await server.close();
    }
  });
}

type Emit = (type: JobEventType, caseId?: string, result?: Partial<Pick<RunRecord, 'execution' | 'judge'>>) => void;

async function observe<T>(mode: Mode, caseIds: string[], observer: RunnerObserver | undefined,
  execute: (emit: Emit) => Promise<T>): Promise<T> {
  if (!observer) return execute(() => {});
  const snapshot = initialJob(randomUUID(), mode, caseIds);
  let sequence = 0;
  const emit: Emit = (type, caseId, result) => {
    snapshot.stopRequested = observer.shouldStopAfterCurrentCase?.() ?? false;
    observer.onEvent(advanceJob(snapshot, ++sequence, type, caseId, result));
  };
  emit('job.started');
  try {
    const result = await execute(emit);
    emit(snapshot.stopRequested ? 'job.stopped' : 'job.completed');
    return result;
  } catch (error) {
    emit('job.failed');
    throw error;
  }
}

async function createBatchDirectory(mode: Mode, runsDir: string) {
  const createdAt = new Date().toISOString();
  const date = createdAt.slice(0, 10).replaceAll('-', '');
  const root = resolve(runsDir);
  await mkdir(root, { recursive: true });
  const batchDir = await mkdtemp(join(root, date + '-' + mode + '-'));
  return { batchDir, batchId: basename(batchDir), createdAt };
}

async function runBatch(
  mode: Mode, { batchDir, batchId, createdAt }: Awaited<ReturnType<typeof createBatchDirectory>>,
  cases: readonly TestCase[], adapter: TargetAdapter, judge: ReplayJudge | QwenJudge,
  emit: Emit, observer?: RunnerObserver, includeMarketing?: boolean,
) {
  const records: RunRecord[] = [];
  const makeBatch = () => RunBatchSchema.parse({
    schemaVersion: SCHEMA_VERSION, batchId, mode, target: adapter.target, createdAt, records,
  });
  await observer?.onBatchCreated?.(batchDir);
  for (const testCase of cases) {
    emit('case.started', testCase.caseId);
    emit('execution.started', testCase.caseId);
    const startedAt = new Date().toISOString();
    const started = performance.now();
    const result = await adapter.execute(testCase);
    const { execution, output } = result;
    if (execution.fallbackUsed) emit('execution.fallback', testCase.caseId, { execution });
    emit('execution.completed', testCase.caseId);
    let judgment = judge.skipped();
    let marketing: MarketingAssessment | undefined;
    emit('judge.started', testCase.caseId);
    if (execution.status === 'SUCCESS') {
      if (!output.image) throw new Error(testCase.caseId + ' 执行成功但缺少成图。');
      ({ marketing, ...judgment } = await judge.judge({ input: testCase.input, image: output.image, includeMarketing }));
    }
    emit('judge.completed', testCase.caseId);
    const record = RunRecordSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      runId: batchId + '-' + testCase.caseId + '-1',
      caseId: testCase.caseId,
      attempt: 1,
      mode,
      target: adapter.target,
      startedAt,
      input: testCase.input,
      ...result,
      durationMs: Math.round(performance.now() - started),
      judge: judgment,
    });
    const finalize = marketing ? await prepareAssessments(batchDir, makeBatch(), [record],
      new Map([[record.runId, marketing]])) : undefined;
    records.push(record);
    if (observer || finalize) await saveRunBatch(batchDir, makeBatch());
    await finalize?.();
    emit('case.completed', testCase.caseId, record);
    if (observer?.shouldStopAfterCurrentCase?.()) break;
  }

  const batch = makeBatch();
  await saveRunBatch(batchDir, batch);
  const reportPath = await new HtmlReporter(batchDir).render(batch);
  return { batch, reportPath };
}
