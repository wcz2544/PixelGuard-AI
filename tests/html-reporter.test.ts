import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RunBatchSchema, SCHEMA_VERSION } from '../src/contracts.js';
import type { RunBatch, RunRecord } from '../src/contracts.js';
import { HtmlReporter, summarizeBatch } from '../src/report/html-reporter.js';

const timestamp = '2026-12-14T00:00:00.000Z';
const empty: RunBatch = {
  schemaVersion: SCHEMA_VERSION,
  batchId: 'report-test',
  mode: 'demo',
  target: 'lab',
  createdAt: timestamp,
  records: [],
};

function record(executionStatus: RunRecord['execution']['status'], score?: 2 | 3 | 4): RunRecord {
  const judged = score !== undefined;
  return {
    schemaVersion: SCHEMA_VERSION,
    runId: executionStatus + '-' + score,
    caseId: 'LAB-01',
    mode: 'demo',
    target: 'lab',
    attempt: 1,
    input: { prompt: '浅蓝背景', imagePath: 'images/LAB-01-input.png' },
    startedAt: timestamp,
    durationMs: 1000,
    execution: { status: executionStatus },
    output: { image: executionStatus === 'SUCCESS' ? { path: 'images/LAB-01-output.png', captureMethod: 'lab_asset' } : null },
    judge: {
      source: 'replay', model: 'offline-replay-v1', rubricVersion: '1.0',
      status: judged ? 'SUCCESS' : executionStatus === 'SUCCESS' ? 'FAILED' : 'SKIPPED',
      verdict: score === 2 ? 'BAD' : score === 3 ? 'REVIEW' : score === 4 ? 'PASS' : 'UNJUDGED',
      scores: judged ? { adherence: score, fidelity: 4, structure: 4, visual: 4, coherence: 4 } : null,
      defects: [],
    },
  };
}

test('只按成功裁判统计坏例，执行异常和裁判失败不进入分母', () => {
  const batch = RunBatchSchema.parse({
    ...empty,
    records: [
      record('SUCCESS', 2), record('SUCCESS', 3), record('SUCCESS', 4), record('SUCCESS'),
      record('TIMEOUT'), record('BLOCKED'), record('FAILED'),
    ],
  });
  assert.deepEqual(summarizeBatch(batch), {
    totalCases: 7, executionSuccessCount: 4, executionSuccessRate: 4 / 7,
    judgedCount: 3, badCount: 1, reviewCount: 1, passCount: 1, badRate: 1 / 3,
    averageDurationMs: 1000,
  });
});

test('空批次与无裁判批次的坏例率为 0', () => {
  assert.deepEqual(Object.values(summarizeBatch(empty)), Array(9).fill(0));
  const metrics = summarizeBatch({ ...empty, records: [record('BLOCKED')] });
  assert.equal(metrics.judgedCount, 0);
  assert.equal(metrics.badRate, 0);
});

test('报告转义 HTML 与内嵌 JSON，并隐藏敏感文本及批次外文件路径', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'PixelGuard-report-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const attempt = record('SUCCESS', 4);
  const prompt = '</script><img src="https://example.invalid/pixel">';
  const fakeToken = 'sk-' + 'a'.repeat(20);
  attempt.input.prompt = prompt;
  attempt.input.referenceImagePath = 'C:\\private\\reference.png';
  attempt.midsceneReportPath = 'C:\\private\\midscene.html';
  attempt.judge.summary = fakeToken;
  const path = await new HtmlReporter(directory).render({ ...empty, records: [attempt] });
  const html = await readFile(path, 'utf8');
  const embedded = html.match(/<script id="pg-data" type="application\/json">(.*?)<\/script>/s)?.[1];
  assert.ok(embedded);
  const row = RunBatchSchema.parse(JSON.parse(embedded)).records[0];
  assert.equal(row?.input.prompt, prompt);
  assert.equal(row?.input.imagePath, './images/LAB-01-input.png');
  assert.equal(row?.judge.summary, '[REDACTED]');
  assert.ok(!html.includes(prompt));
  assert.ok(!html.includes(fakeToken));
  assert.ok(!html.includes('private'));
  assert.match(html, /&lt;\/script&gt;&lt;img/);
});
