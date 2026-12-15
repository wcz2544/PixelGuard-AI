import { mkdir, mkdtemp } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { labCases } from '../cases/lab-cases.js';
import { startLabServer } from '../lab/server.js';
import { assertMidsceneRunDir, loadConfig } from './config.js';
import { RunBatchSchema, RunRecordSchema, SCHEMA_VERSION } from './contracts.js';
import type { RunRecord } from './contracts.js';
import { QwenJudge } from './judges/qwen-judge.js';
import { ReplayJudge } from './judges/replay-judge.js';
import { HtmlReporter } from './report/html-reporter.js';
import { JsonRunStore } from './storage/json-store.js';
import { LabAdapter } from './targets/lab-adapter.js';
import type { VisualLocator } from './targets/midscene-locator.js';

export const defaultRunsDir = fileURLToPath(new URL('../runs/', import.meta.url));

interface LabLiveOptions {
  runsDir?: string;
  headed?: boolean;
  caseIds?: string[];
  env?: NodeJS.ProcessEnv;
  visualLocator?: VisualLocator;
}

export async function runLabDemo(runsDir: string, headed?: boolean) {
  return runLabBatch('demo', runsDir, labCases, (url, batchDir) => ({
    adapter: new LabAdapter(url, batchDir, headed),
    judge: new ReplayJudge(batchDir),
  }));
}

export async function runLabLive(options: LabLiveOptions = {}) {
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

async function runLabBatch(
  mode: 'demo' | 'lab',
  runsDir: string,
  cases: typeof labCases,
  createPipeline: (url: string, batchDir: string) => { adapter: LabAdapter; judge: ReplayJudge | QwenJudge },
) {
  const createdAt = new Date().toISOString();
  const date = createdAt.slice(0, 10).replaceAll('-', '');
  const root = resolve(runsDir);
  await mkdir(root, { recursive: true });
  const batchDir = await mkdtemp(join(root, date + '-' + mode + '-'));
  const batchId = basename(batchDir);
  const server = await startLabServer();
  try {
    const { adapter, judge } = createPipeline(server.url, batchDir);
    const records: RunRecord[] = [];

    for (const testCase of cases) {
      const startedAt = new Date().toISOString();
      const started = performance.now();
      const result = await adapter.execute(testCase);
      const { execution, output } = result;
      let judgment;
      if (execution.status === 'SUCCESS') {
        if (!output.image) throw new Error(testCase.caseId + ' 执行成功但缺少成图。');
        judgment = await judge.judge({ input: testCase.input, image: output.image });
      } else {
        judgment = judge.skipped();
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
    return { batch, reportPath, labUrl: server.url };
  } finally {
    await server.close();
  }
}
