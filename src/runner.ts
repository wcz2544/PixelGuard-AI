import { mkdir, mkdtemp } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { labCases } from '../cases/lab-cases.js';
import { startLabServer } from '../lab/server.js';
import { RunBatchSchema, RunRecordSchema, SCHEMA_VERSION } from './contracts.js';
import type { RunRecord } from './contracts.js';
import { ReplayJudge } from './judges/replay-judge.js';
import { HtmlReporter } from './report/html-reporter.js';
import { JsonRunStore } from './storage/json-store.js';
import { LabAdapter } from './targets/lab-adapter.js';

export async function runLabDemo(runsDir: string, headed?: boolean) {
  const createdAt = new Date().toISOString();
  const date = createdAt.slice(0, 10).replaceAll('-', '');
  const root = resolve(runsDir);
  await mkdir(root, { recursive: true });
  const batchDir = await mkdtemp(join(root, date + '-demo-'));
  const batchId = basename(batchDir);
  const server = await startLabServer();
  try {
    const adapter = new LabAdapter(server.url, batchDir, headed);
    const judge = new ReplayJudge(batchDir);
    const records: RunRecord[] = [];

    for (const testCase of labCases) {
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
        mode: 'demo',
        target: adapter.target,
        startedAt,
        input: testCase.input,
        ...result,
        durationMs: Math.round(performance.now() - started),
        judge: judgment,
      }));
    }

    const batch = RunBatchSchema.parse({
      schemaVersion: SCHEMA_VERSION, batchId, mode: 'demo', target: adapter.target, createdAt, records,
    });
    await new JsonRunStore(root).save(batch);
    const reportPath = await new HtmlReporter(batchDir).render(batch);
    return { batch, reportPath, labUrl: server.url };
  } finally {
    await server.close();
  }
}
