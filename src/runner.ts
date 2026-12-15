import { mkdir, mkdtemp } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { labCases } from '../cases/lab-cases.js';
import { meituCases } from '../cases/meitu-cases.js';
import { startLabServer } from '../lab/server.js';
import { assertMidsceneRunDir, loadConfig } from './config.js';
import { RunBatchSchema, RunRecordSchema, SCHEMA_VERSION } from './contracts.js';
import type { Mode, RunRecord, TargetAdapter, TestCase } from './contracts.js';
import { QwenJudge } from './judges/qwen-judge.js';
import { ReplayJudge } from './judges/replay-judge.js';
import { HtmlReporter } from './report/html-reporter.js';
import { JsonRunStore, loadRunBatch, saveRunBatch } from './storage/json-store.js';
import { LabAdapter } from './targets/lab-adapter.js';
import { MeituAdapter } from './targets/meitu-adapter.js';
import type { VisualLocator } from './targets/midscene-locator.js';

export const defaultRunsDir = fileURLToPath(new URL('../runs/', import.meta.url));

interface BatchRunOptions {
  runsDir?: string;
  headed?: boolean;
  caseIds?: string[];
  env?: NodeJS.ProcessEnv;
  visualLocator?: VisualLocator;
}

interface MeituRealOptions extends BatchRunOptions {
  all?: boolean;
  entryUrl?: string;
  generationTimeoutMs?: number;
  pollIntervalMs?: number;
}

export async function runLabDemo(runsDir: string, headed?: boolean) {
  return runLabBatch('demo', runsDir, labCases, (url, batchDir) => ({
    adapter: new LabAdapter(url, batchDir, headed),
    judge: new ReplayJudge(batchDir),
  }));
}

export async function runLabLive(options: BatchRunOptions = {}) {
  const { runsDir = defaultRunsDir, headed, caseIds, env, visualLocator } = options;
  const selected = caseIds === undefined ? labCases : labCases.filter(({ caseId }) => caseIds.includes(caseId));
  if (selected.length === 0 || (caseIds && selected.length !== new Set(caseIds).size)) {
    throw new Error('请指定有效的靶场用例编号 LAB-01 至 LAB-05。');
  }
  const config = loadConfig('lab', env);
  assertMidsceneRunDir(config.midsceneRunDir);
  return runLabBatch('lab', runsDir, selected, (url, batchDir) => ({
    adapter: new LabAdapter(url, batchDir, headed, { useMidscene: true, config, visualLocator }),
    judge: new QwenJudge(config, batchDir),
  }));
}

export async function runMeituReal(options: MeituRealOptions = {}) {
  const { runsDir = defaultRunsDir, headed, all, caseIds, env, visualLocator, entryUrl,
    generationTimeoutMs, pollIntervalMs } = options;
  if (all && caseIds !== undefined) throw new Error('请单独使用 --all 或 --case。');
  const ids = new Set(caseIds ?? ['MT-01']);
  const selected = all ? meituCases : meituCases.filter(({ caseId }) => ids.has(caseId));
  if (!selected.length || (!all && selected.length !== ids.size)) {
    throw new Error('请指定有效的美图用例编号 MT-01 至 MT-03。');
  }
  const config = loadConfig('real', env);
  assertMidsceneRunDir(config.midsceneRunDir);
  const batch = await createBatchDirectory('real', runsDir);
  return runBatch('real', batch, selected, new MeituAdapter({
    config, batchDir: batch.batchDir, headed, entryUrl, locate: visualLocator, generationTimeoutMs, pollIntervalMs,
  }), new QwenJudge(config, batch.batchDir));
}

export async function rejudgeBatch(batchDir: string, options: { force?: boolean; env?: NodeJS.ProcessEnv } = {}) {
  const directory = resolve(batchDir);
  const batch = await loadRunBatch(directory);
  let judge: QwenJudge | undefined;
  for (const record of batch.records) {
    const { execution, input, output: { image } } = record;
    if (execution.status !== 'SUCCESS' || !image || (!options.force && record.judge.status === 'SUCCESS')) continue;
    judge ??= new QwenJudge(loadConfig(batch.mode === 'demo' ? 'lab' : batch.mode, options.env), directory);
    record.judge = await judge.judge({ input, image });
  }
  await saveRunBatch(directory, batch);
  const reportPath = await new HtmlReporter(directory).render(batch);
  return { batch, reportPath };
}

async function runLabBatch(
  mode: 'demo' | 'lab',
  runsDir: string,
  cases: typeof labCases,
  createPipeline: (url: string, batchDir: string) => { adapter: LabAdapter; judge: ReplayJudge | QwenJudge },
) {
  const batch = await createBatchDirectory(mode, runsDir);
  const server = await startLabServer();
  try {
    const { adapter, judge } = createPipeline(server.url, batch.batchDir);
    return { ...await runBatch(mode, batch, cases, adapter, judge), labUrl: server.url };
  } finally {
    await server.close();
  }
}

async function createBatchDirectory(mode: Mode, runsDir: string) {
  const createdAt = new Date().toISOString();
  const date = createdAt.slice(0, 10).replaceAll('-', '');
  const root = resolve(runsDir);
  await mkdir(root, { recursive: true });
  const batchDir = await mkdtemp(join(root, date + '-' + mode + '-'));
  return { root, batchDir, batchId: basename(batchDir), createdAt };
}

async function runBatch(
  mode: Mode, { root, batchDir, batchId, createdAt }: Awaited<ReturnType<typeof createBatchDirectory>>,
  cases: readonly TestCase[], adapter: TargetAdapter, judge: ReplayJudge | QwenJudge,
) {
  const records: RunRecord[] = [];
  for (const testCase of cases) {
    const startedAt = new Date().toISOString();
    const started = performance.now();
    const result = await adapter.execute(testCase);
    const { execution, output } = result;
    let judgment = judge.skipped();
    if (execution.status === 'SUCCESS') {
      if (!output.image) throw new Error(testCase.caseId + ' 执行成功但缺少成图。');
      judgment = await judge.judge({ input: testCase.input, image: output.image });
    }
    records.push(RunRecordSchema.parse({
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
    }));
  }

  const batch = RunBatchSchema.parse({
    schemaVersion: SCHEMA_VERSION, batchId, mode, target: adapter.target, createdAt, records,
  });
  await new JsonRunStore(root).save(batch);
  const reportPath = await new HtmlReporter(batchDir).render(batch);
  return { batch, reportPath };
}
