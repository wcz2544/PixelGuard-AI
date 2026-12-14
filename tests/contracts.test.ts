import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeVerdict, RunBatchSchema, RunRecordSchema, SCHEMA_VERSION, ScoresSchema,
} from '../src/contracts.js';
import type { QualityScores, RunRecord } from '../src/contracts.js';

const scores: QualityScores = {
  adherence: 4, fidelity: 5, structure: 4, visual: 4, coherence: 5,
};

const record: RunRecord = {
  schemaVersion: SCHEMA_VERSION,
  runId: 'run-01',
  caseId: 'MT-03',
  attempt: 1,
  mode: 'demo',
  target: 'meitu',
  startedAt: '2026-12-14T09:30:00+08:00',
  durationMs: 204,
  input: {
    prompt: '依据参考图生成商品主图。',
    imagePath: 'fixtures/item.png',
    referenceImagePath: 'fixtures/scene.png',
  },
  execution: { status: 'SUCCESS', generationMs: 180, locator: 'midscene', fallbackUsed: true },
  output: { image: { path: 'images/item.png', captureMethod: 'download' } },
  judge: {
    source: 'replay',
    model: 'qwen3-vl-plus',
    rubricVersion: '1.0.0',
    status: 'SUCCESS',
    scores,
    verdict: 'PASS',
    defects: [],
  },
};

test('合法 RunRecord 和 RunBatch 可通过契约校验', () => {
  assert.deepEqual(RunRecordSchema.parse(record), record);
  const batch = {
    schemaVersion: SCHEMA_VERSION,
    batchId: 'batch-01',
    mode: 'demo',
    target: 'meitu',
    createdAt: '2026-12-14T01:30:00Z',
    records: [record],
  };
  assert.deepEqual(RunBatchSchema.parse(batch), batch);
  assert.equal(RunBatchSchema.safeParse({ ...batch, schemaVersion: '0.9.0' }).success, false);
});

test('商品原图路径和执行诊断字段保持可选，并校验字段约束', () => {
  const { prompt, referenceImagePath } = record.input;
  const { status } = record.execution;
  const legacyRecord = { ...record, input: { prompt, referenceImagePath }, execution: { status } };
  assert.deepEqual(RunRecordSchema.parse(legacyRecord), legacyRecord);

  const playwrightRecord = {
    ...record, execution: { status, generationMs: 0, locator: 'playwright', fallbackUsed: false },
  };
  assert.deepEqual(RunRecordSchema.parse(playwrightRecord), playwrightRecord);

  assert.equal(RunRecordSchema.safeParse({ ...record, input: { ...record.input, imagePath: '' } }).success, false);
  for (const invalid of [
    { generationMs: -1 }, { generationMs: 0.5 }, { locator: 'css' }, { fallbackUsed: 'false' },
  ]) {
    assert.equal(RunRecordSchema.safeParse({ ...record, execution: { ...record.execution, ...invalid } }).success, false);
  }
});

test('拒绝 0、6 及小数分数', () => {
  for (const visual of [0, 6, 3.5]) {
    assert.equal(ScoresSchema.safeParse({ ...scores, visual }).success, false);
  }
});

test('按每个维度的边界分数计算结论', () => {
  assert.equal(computeVerdict(scores), 'PASS');
  assert.equal(computeVerdict({ ...scores, visual: 1 }), 'BAD');
  for (const dimension of ['adherence', 'fidelity', 'structure', 'visual', 'coherence']) {
    assert.equal(computeVerdict({ ...scores, [dimension]: 2 }), 'BAD');
    assert.equal(computeVerdict({ ...scores, [dimension]: 3 }), 'REVIEW');
    assert.equal(computeVerdict({ ...scores, [dimension]: 4 }), 'PASS');
    assert.equal(computeVerdict({ ...scores, [dimension]: 5 }), 'PASS');
  }
  assert.equal(computeVerdict({ ...scores, adherence: 3, visual: 2 }), 'BAD');
});

test('执行未成功时必须跳过裁判且没有成图或质量结论', () => {
  const skipped: RunRecord['judge'] = {
    ...record.judge, status: 'SKIPPED', scores: null, verdict: 'UNJUDGED',
  };
  for (const status of ['FAILED', 'TIMEOUT', 'BLOCKED', 'SKIPPED'] as const) {
    const unsuccessful: RunRecord = {
      ...record, execution: { status }, output: { image: null }, judge: skipped,
    };
    assert.equal(RunRecordSchema.safeParse(unsuccessful).success, true);
    for (const invalid of [
      { ...unsuccessful, judge: { ...skipped, status: 'FAILED' } },
      { ...unsuccessful, judge: { ...skipped, scores } },
      { ...unsuccessful, judge: { ...skipped, verdict: 'BAD' } },
      { ...unsuccessful, output: record.output },
    ]) {
      assert.equal(RunRecordSchema.safeParse(invalid).success, false);
    }
  }
});

test('裁判成功要求分数和一致的结论，失败或跳过时允许保留成图', () => {
  for (const judge of [
    { ...record.judge, scores: null },
    { ...record.judge, scores: { ...scores, structure: 2 }, verdict: 'PASS' },
  ]) {
    assert.equal(RunRecordSchema.safeParse({ ...record, judge }).success, false);
  }
  assert.equal(RunRecordSchema.safeParse({
    ...record, judge: { ...record.judge, scores: { ...scores, structure: 2 }, verdict: 'BAD' },
  }).success, true);

  for (const status of ['FAILED', 'SKIPPED'] as const) {
    const judge = { ...record.judge, status, scores: null, verdict: 'UNJUDGED' };
    assert.equal(RunRecordSchema.safeParse({ ...record, judge }).success, true);
    assert.equal(RunRecordSchema.safeParse({ ...record, judge: { ...judge, scores } }).success, false);
    assert.equal(RunRecordSchema.safeParse({
      ...record, judge: { ...judge, verdict: 'BAD' },
    }).success, false);
  }
});
