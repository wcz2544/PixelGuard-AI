import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RunBatchSchema, SCHEMA_VERSION } from '../src/contracts.js';
import type { RunBatch, RunRecord } from '../src/contracts.js';
import { formatBugReportMarkdown, HtmlReporter, summarizeBatch, summarizeQuality } from '../src/report/html-reporter.js';
import { formatBugReport } from '../src/shared/bug-report.js';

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

test('五维平均分只统计成功裁判，缺陷按出现次数降序排列', () => {
  const bad = record('SUCCESS', 2);
  const review = record('SUCCESS', 3);
  const pass = record('SUCCESS', 4);
  const structure = { type: 'STRUCTURE_ERROR', evidence: '杯柄变形' } as const;
  const subject = { type: 'SUBJECT_DRIFT', evidence: '标贴偏移' } as const;
  bad.judge.defects = [structure, subject];
  review.judge.defects = [structure, { type: 'TEXT_ERROR', evidence: '文字错拼' }];
  const stats = summarizeQuality({ ...empty, records: [bad, review, pass, record('SUCCESS'), record('TIMEOUT')] });
  assert.equal(stats.judgedCount, 3);
  assert.deepEqual(stats.averages.map(({ key, score }) => [key, score]), [
    ['adherence', 3], ['fidelity', 4], ['structure', 4], ['visual', 4], ['coherence', 4],
  ]);
  assert.deepEqual(stats.defects, [
    { type: 'STRUCTURE_ERROR', label: '结构异常', count: 2 },
    { type: 'SUBJECT_DRIFT', label: '主体偏移', count: 1 },
    { type: 'TEXT_ERROR', label: '文字错误', count: 1 },
  ]);
  assert.deepEqual(summarizeQuality({ ...empty, records: [record('SUCCESS'), record('TIMEOUT')] }), {
    judgedCount: 0, averages: [], defects: [],
  });
});

test('报告渲染无裁判与无缺陷的空态', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'PixelGuard-report-empty-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const reporter = new HtmlReporter(directory);
  const emptyHtml = await readFile(await reporter.render(empty), 'utf8');
  assert.match(emptyHtml, /暂无已裁判数据/);
  assert.match(emptyHtml, /本批次未检出画质缺陷/);
  assert.doesNotMatch(emptyHtml, /<svg /);
  const passHtml = await readFile(await reporter.render({ ...empty, records: [record('SUCCESS', 4)] }), 'utf8');
  assert.match(passHtml, /<svg data-chart="radar"/);
  assert.match(passHtml, /本批次未检出画质缺陷/);
  assert.doesNotMatch(passHtml, /<svg data-chart="defects"/);
});

test('Bug 单覆盖 BAD、TIMEOUT、PASS，脱敏提示词、证据、模型和错误信息', () => {
  const bad = record('SUCCESS', 2);
  bad.caseId = 'LAB-03';
  bad.judge.defects = [
    { type: 'STRUCTURE_ERROR', evidence: '杯身出现多余的杯柄。' },
    { type: 'TEXT_ERROR', evidence: '见 C:\\Users\\FixturePerson\\notes.txt' },
  ];
  bad.execution = { status: 'SUCCESS', generationMs: 780, locator: 'midscene', fallbackUsed: true };
  bad.input.prompt = '浅蓝背景';
  const markdown = formatBugReportMarkdown(empty, bad);
  assert.match(markdown, /^# \[P1\] LAB-03 · 画质坏例/m);
  assert.match(markdown, /批次 report-test\n- 用例 LAB-03/);
  assert.match(markdown, /运行模式 demo \/ OFFLINE REPLAY · offline-replay-v1/);
  assert.match(markdown, /提示词 浅蓝背景/);
  assert.match(markdown, /执行状态 SUCCESS\n- 生成耗时 780 ms\n- 单次总耗时 1000 ms\n- 定位方式 midscene/);
  assert.match(markdown, /## 五维评分\n\n\|维度\|分数（满分 5）\|\n\|---\|---:\|\n\|提示遵循\|2\|\n\|主体保真\|4\|\n\|结构合理\|4\|\n\|视觉质量\|4\|\n\|场景协调\|4\|/);
  assert.match(markdown, /STRUCTURE_ERROR`（结构异常）杯身出现多余的杯柄。/);
  assert.match(markdown, /TEXT_ERROR`（文字错误）\[REDACTED\]/);
  assert.match(markdown, /npm\.cmd run demo/);
  assert.doesNotMatch(markdown, /C:\\|FixturePerson/);

  const timeout = record('TIMEOUT');
  timeout.caseId = 'MT-01';
  timeout.input.prompt = '检查 /home/fixture/private.png';
  timeout.execution.errorCode = '查看 D:\\tmp\\diagnostics.log';
  timeout.judge.source = 'live';
  timeout.judge.model = 'sk-' + 'x'.repeat(25);
  const timedOut = formatBugReportMarkdown({ ...empty, mode: 'real' }, timeout);
  assert.match(timedOut, /^# \[P2\] MT-01 · 生成超时/m);
  assert.match(timedOut, /运行模式 real \/ LIVE VLM · \[REDACTED\]/);
  assert.match(timedOut, /执行状态 TIMEOUT · \[REDACTED\]/);
  assert.match(timedOut, /提示词 \[REDACTED\]/);
  assert.match(timedOut, /\|场景协调\|—\|/);
  assert.match(timedOut, /npm\.cmd run real -- --case MT-01/);
  assert.doesNotMatch(timedOut, /\/home\/|D:\\|sk-/);

  const passed = formatBugReportMarkdown(empty, record('SUCCESS', 4));
  assert.match(passed, /^# \[Info\] LAB-01 · 通过/m);
  assert.match(passed, /画质结论 PASS/);
  assert.match(passed, /未检出缺陷/);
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
  attempt.execution.message = '调试输出 C:\\Users\\FixturePerson\\run.log';
  const path = await new HtmlReporter(directory).render({ ...empty, records: [attempt] });
  const html = await readFile(path, 'utf8');
  const embedded = html.match(/<script id="pg-data" type="application\/json">(.*?)<\/script>/s)?.[1];
  assert.ok(embedded);
  const row = RunBatchSchema.parse(JSON.parse(embedded)).records[0];
  assert.equal(row?.input.prompt, prompt);
  assert.equal(row?.input.imagePath, './images/LAB-01-input.png');
  assert.equal(row?.judge.summary, '[REDACTED]');
  assert.equal(row?.execution.message, '[REDACTED]');
  assert.ok(!html.includes(prompt));
  assert.ok(!html.includes(fakeToken));
  assert.ok(!html.includes('private'));
  assert.ok(!html.includes('FixturePerson'));
  assert.match(html, /&lt;\/script&gt;&lt;img/);
});

test('静态报告和 Web Bug 单按注册表生成扩展用例复现命令', () => {
  const verdict = record('SUCCESS', 3);
  for (const [caseId, command] of [
    ['LAB-01', /npm\.cmd run demo\n/],
    ['LAB-08', /npm\.cmd run demo -- --case LAB-08/],
    ['LAB-15', /npm\.cmd run demo -- --case LAB-15/],
    ['LAB-99', /npm\.cmd run demo -- --case <用例编号>/],
  ] as const) {
    verdict.caseId = caseId;
    assert.match(formatBugReportMarkdown(empty, verdict), command);
    assert.match(formatBugReport(empty.batchId, { record: verdict }), command);
  }
});
