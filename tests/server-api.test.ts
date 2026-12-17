import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { extendedReplay } from '../cases/extended-replay.js';
import { extendedLabCases } from '../cases/lab-cases.js';
import { parseLabCaseIds } from '../src/cli.js';
import { ReplayJudge } from '../src/judges/replay-judge.js';
import { loadAssessments } from '../src/storage/assessment-store.js';
import { createApp } from '../src/server/app.js';
import { BatchDetailSchema, JobEventSchema, JobSnapshotSchema, OverviewSchema, ServerHealthSchema } from '../src/shared/web-contracts.js';
import type { JobEvent } from '../src/shared/web-contracts.js';
import { loadRunBatch, saveRunBatch } from '../src/storage/json-store.js';
import { goodScores, mockOpenAI, sendCompletion } from './mock-openai.js';
import { seedV1 } from './server-fixtures.js';

const api = '/api/v1';
const demo = { mode: 'demo', caseIds: ['LAB-02', 'LAB-03', 'LAB-04'], marketing: false };
const fixtureKey = ['fixture', 'model', 'opaque-value'].join('-');
const fixturePath = ['C:', 'Users', 'private', 'vision.png'].join('\\');

async function setup(t: TestContext, env: NodeJS.ProcessEnv = {}) {
  const root = await mkdtemp(join(tmpdir(), 'PixelGuard （服务测试）-'));
  const runsDir = join(root, 'runs'), lockDir = join(root, 'locks');
  const apps: Awaited<ReturnType<typeof createApp>>[] = [];
  t.after(async () => {
    await Promise.all(apps.map((app) => app.close()));
    await rm(root, { force: true, recursive: true });
  });
  async function start() {
    const app = await createApp({ runsDir, lockDir, env, heartbeatMs: 30 });
    apps.push(app);
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    const get = (path: string, init?: RequestInit) => fetch(origin + api + path, init);
    const health = async () => ServerHealthSchema.parse(await (await get('/health')).json());
    const { sessionToken } = await health();
    const write = (path: string, body: object | undefined, request: {
      method?: 'PUT'; origin?: string; token?: string; key?: string;
    } = {}) => get(path, {
      method: request.method ?? 'POST',
      headers: {
        Origin: request.origin ?? origin, 'X-PixelGuard-Token': request.token ?? sessionToken,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        'Idempotency-Key': request.key ?? randomUUID(),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { app, origin, get, health, write };
  }
  return { root, runsDir, lockDir, start };
}

async function readEvents(response: Response, stopAt?: number) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/);
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  const events: JobEvent[] = [];
  let heartbeats = 0;
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      let end: number;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (frame === ': heartbeat') heartbeats++;
        if (!frame.startsWith('id: ')) continue;
        const [id, data] = frame.split('\n');
        const event = JobEventSchema.parse(JSON.parse(data!.slice(6)));
        assert.equal(Number(id!.slice(4)), event.sequence);
        events.push(event);
        if (event.sequence === stopAt) return { events, heartbeats };
      }
    }
  } finally { await reader.cancel(); }
  return { events, heartbeats };
}

test('Fastify 兼容 V1、容错索引、加权指标、手动刷新和拒绝重复编号', { timeout: 30_000 }, async (t) => {
  const fixture = await setup(t);
  const v1 = await seedV1(fixture.runsDir);
  await seedV1(fixture.runsDir, 'v1-lab', 'lab');
  await seedV1(fixture.runsDir, 'v1-MT-01', 'real');
  await mkdir(join(fixture.runsDir, 'invalid'));
  await writeFile(join(fixture.runsDir, 'invalid', 'runs.json'), '{', 'utf8');
  const server = await fixture.start();
  assert.equal((await server.health()).historyIssues, 1);
  const before = OverviewSchema.parse(await (await server.get('/overview')).json());
  assert.equal(before.metrics.totalCases, 6);
  assert.equal(before.metrics.executionSuccessRate, 3 / 6);
  assert.equal(before.trend.length, 3);
  const real = OverviewSchema.parse(await (await server.get('/overview?mode=real&range=7d')).json());
  assert.deepEqual(real.trend.map(({ batchId }) => batchId), ['v1-MT-01']);
  const batch = BatchDetailSchema.parse(await (await server.get('/batches/v1-history')).json());
  assert.equal(batch.records[0]?.record.schemaVersion, '1.0.0');
  assert.equal(batch.records[0]?.record.judgeRevision, 1);
  assert.equal((await server.get('/batches/invalid')).status, 404);

  const another = await seedV1(fixture.runsDir, 'new-history');
  another.batch.records[0]!.runId = v1.first.runId;
  await saveRunBatch(another.directory, another.batch);
  assert.equal((await server.get('/batches/new-history')).status, 404);
  assert.equal((await server.get('/batches?refresh=1')).status, 200);
  const response = await server.write('/runs/' + v1.first.runId + '/retry', { runId: v1.first.runId, batchId: v1.batch.batchId });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'AMBIGUOUS_HISTORY');
});

test('离线 Demo SSE 补发、心跳、幂等、跨服务互斥和单条重跑安全停止', { timeout: 90_000 }, async (t) => {
  const fixture = await setup(t);
  await seedV1(fixture.runsDir);
  const server = await fixture.start();
  const second = await fixture.start();
  const key = randomUUID();
  const starts = await Promise.all([
    server.write('/jobs', demo, { key }), server.write('/jobs', demo, { key }),
  ]);
  const snapshots = await Promise.all(starts.map(async (response) => {
    assert.equal(response.status, 202);
    return JobSnapshotSchema.parse(await response.json());
  }));
  const [job] = snapshots;
  assert.equal(job!.jobId, snapshots[1]?.jobId);
  const jobId = job!.jobId;
  const busy = await second.write('/jobs', demo);
  assert.equal(busy.status, 409);
  assert.equal((await busy.json()).code, 'JOB_BUSY');
  const mismatch = await server.write('/jobs', { ...demo, caseIds: ['LAB-01'] }, { key });
  assert.equal(mismatch.status, 409);
  assert.equal((await mismatch.json()).code, 'IDEMPOTENCY_CONFLICT');
  const current = JobSnapshotSchema.parse(await (await server.get('/jobs/active')).json());
  assert.equal(current.jobId, jobId);

  const stream = '/jobs/' + jobId + '/events';
  const first = await readEvents(await server.get(stream), 3);
  const rest = await readEvents(await server.get(stream, { headers: { 'Last-Event-ID': '3' } }));
  const events = [...first.events, ...rest.events];
  assert.ok(rest.heartbeats > 0);
  events.forEach(({ sequence }, index) => assert.equal(sequence, index + 1));
  assert.deepEqual(events.map(({ type }) => type), [
    'job.started',
    'case.started', 'execution.started', 'execution.fallback', 'execution.completed', 'judge.started', 'judge.completed', 'case.completed',
    'case.started', 'execution.started', 'execution.completed', 'judge.started', 'judge.completed', 'case.completed',
    'case.started', 'execution.started', 'execution.completed', 'judge.started', 'judge.completed', 'case.completed',
    'job.completed',
  ]);
  const final = events.at(-1)!.snapshot;
  assert.equal(final.status, 'COMPLETED');
  assert.equal(final.completed, 3);
  const batchDir = join(fixture.runsDir, final.batchId!);
  const raw = await loadRunBatch(batchDir);
  assert.equal(raw.schemaVersion, '1.0.0');
  assert.deepEqual(raw.records.map(({ caseId }) => caseId), demo.caseIds);
  const overview = OverviewSchema.parse(await (await server.get('/overview')).json());
  assert.equal(overview.trend.length, 2);
  assert.equal(overview.metrics.executionSuccessRate, 3 / 5);
  assert.equal(overview.metrics.badRate, 1 / 3);
  assert.equal(await (await server.get('/jobs/active')).json(), null);

  const source = raw.records[1]!;
  const retryResponse = await server.write('/runs/' + source.runId + '/retry', { batchId: raw.batchId, runId: source.runId });
  assert.equal(retryResponse.status, 202);
  const retry = JobSnapshotSchema.parse(await retryResponse.json());
  const { events: retries } = await readEvents(await server.get('/jobs/' + retry.jobId + '/events'));
  assert.equal(retries.at(-1)?.type, 'job.completed');
  const batchId = retries.at(-1)?.snapshot.batchId;
  assert.ok(batchId && batchId !== raw.batchId);
  assert.deepEqual(JSON.parse(await readFile(join(fixture.runsDir, batchId, 'job.json'), 'utf8')), {
    schemaVersion: '1.0.0', jobId: retry.jobId, kind: 'retry', parentBatchId: raw.batchId, parentRunId: source.runId,
    caseIds: ['LAB-03'], status: 'COMPLETED',
  });

  const stopping = JobSnapshotSchema.parse(await (await server.write('/jobs', { ...demo, caseIds: ['LAB-01', 'LAB-02'] })).json());
  const stopped = await server.write('/jobs/' + stopping.jobId + '/stop', undefined);
  assert.equal(stopped.status, 200);
  assert.equal(JobSnapshotSchema.parse(await stopped.json()).stopRequested, true);
  const stoppedEvents = await readEvents(await server.get('/jobs/' + stopping.jobId + '/events'));
  const stopEvent = stoppedEvents.events.at(-1)!;
  assert.equal(stopEvent.type, 'job.stopped');
  assert.deepEqual(stopEvent.snapshot.cases.map(({ status }) => status), ['COMPLETED', 'SKIPPED']);
  assert.equal((await loadRunBatch(join(fixture.runsDir, stopEvent.snapshot.batchId!))).records.length, 1);
  const restarted = await fixture.start();
  const replayed = JobSnapshotSchema.parse(await (await restarted.write('/jobs', demo, { key })).json());
  assert.equal(replayed.jobId, jobId);
  assert.equal(replayed.status, 'COMPLETED');
});

test('人工复核、离线与显式实时重评、原判定保留和 API 安全边界', { timeout: 45_000 }, async (t) => {
  let fail = false;
  const mock = await mockOpenAI((_request, response) => {
    if (fail) response.writeHead(503).end();
    else sendCompletion(response, JSON.stringify({ scores: goodScores, defects: [], summary: '本地模型已核查。' }));
  });
  t.after(() => mock.close());
  const env: NodeJS.ProcessEnv = { DASHSCOPE_API_KEY: fixtureKey, DASHSCOPE_BASE_URL: mock.baseUrl, VLM_JUDGE_MODEL: 'local-vision' };
  const fixture = await setup(t, env);
  env.MIDSCENE_RUN_DIR = join(fixture.root, 'midscene');
  await mkdir(env.MIDSCENE_RUN_DIR);
  const { batch, first, timeout, directory } = await seedV1(fixture.runsDir);
  first.input.prompt = '本机路径 ' + fixturePath + ' 与凭据 ' + fixtureKey;
  first.judge.summary = '本机配置 ' + '.' + 'env';
  timeout.input.imagePath = 'images/../outside.png';
  await writeFile(join(directory, 'outside.png'), 'private', 'utf8');
  await mkdir(join(directory, 'replays'));
  first.midsceneReportPath = join(env.MIDSCENE_RUN_DIR, 'report.html');
  timeout.midsceneReportPath = join(fixture.root, 'unrelated.html');
  await writeFile(first.midsceneReportPath, '<!doctype html><html><title>离线回放</title></html>', 'utf8');
  await writeFile(timeout.midsceneReportPath, '<!doctype html><html>批次外无关 HTML</html>', 'utf8');
  await writeFile(join(directory, 'replays', 'LAB-04-midscene.html'), '<!doctype html><html>' + fixtureKey + '</html>', 'utf8');
  await saveRunBatch(directory, batch);
  const server = await fixture.start();
  const run = '/runs/' + first.runId;
  const timed = '/runs/' + timeout.runId;
  const review = { runId: first.runId, decision: 'CONFIRMED_BAD', note: '核对杯柄异常', expectedRevision: 0, judgeRevision: 1 };
  assert.equal((await server.write(run + '/review', review, { method: 'PUT', origin: 'http://localhost:6666' })).status, 403);
  assert.equal((await server.get(run + '/review', {
    method: 'PUT', headers: { Origin: server.origin, 'Content-Type': 'application/json' }, body: JSON.stringify(review),
  })).status, 403);
  const wrongHost = await server.app.inject({ method: 'GET', url: api + '/health', headers: { host: 'wrong.test' } });
  assert.equal(wrongHost.statusCode, 403);
  assert.equal((await server.write('/jobs', { ...demo, url: 'http://invalid.test' })).status, 400);
  assert.equal((await server.write(timed + '/review', { ...review, runId: timeout.runId, decision: 'OVERRIDDEN_PASS' }, { method: 'PUT' })).status, 400);
  const saved = await server.write(run + '/review', review, { method: 'PUT' });
  assert.equal(saved.status, 200);
  const record = (await saved.json()).record;
  assert.equal(record.judge.verdict, 'PASS');
  assert.equal((await server.write(run + '/review', review, { method: 'PUT' })).status, 409);
  const reviews = JSON.parse(await readFile(join(directory, 'reviews.json'), 'utf8'));
  assert.equal(reviews.schemaVersion, '1.0.0');
  assert.equal(reviews.reviews[0].note, review.note);
  assert.deepEqual(await loadRunBatch(directory), batch);

  assert.equal((await server.get(run + '/assets/output')).headers.get('content-type'), 'image/png');
  assert.equal((await server.get(timed + '/assets/input')).status, 404);
  assert.equal((await server.get(run + '/assets/config')).status, 400);
  assert.ok((await server.get(run + '/assets/%2e%2e%2foutside.png')).status >= 400);
  assert.equal((await server.get('/../runs/' + batch.batchId + '/runs.json')).status, 404);
  const replay = await server.get(run + '/replay');
  assert.equal(replay.status, 200);
  assert.match(replay.headers.get('content-security-policy') ?? '', /sandbox allow-scripts.*default-src 'none'/);
  assert.match(await replay.text(), /离线回放/);
  assert.match(await readFile(join(directory, 'replays', 'LAB-01-midscene.html'), 'utf8'), /离线回放/);
  assert.equal((await server.get(timed + '/replay')).status, 404);
  await rm(join(directory, 'replays', 'LAB-04-midscene.html'));
  assert.equal((await server.get(timed + '/replay')).status, 404);

  const offline = await server.write(run + '/rejudge', { runId: first.runId, judgeRevision: 1 });
  assert.equal(offline.status, 200, await offline.clone().text());
  assert.equal(mock.requests.length, 0);
  assert.equal((await offline.json()).record.judgeRevision, 2);
  const live = { runId: first.runId, judgeRevision: 2, judgeMode: 'live' };
  const response = await server.write(run + '/rejudge', live);
  assert.equal(response.status, 200, await response.clone().text());
  const updated = await response.json();
  assert.equal(updated.reviewOutdated, true);
  assert.equal(updated.humanReview.judgeRevision, 1);
  assert.equal(updated.record.judgeRevision, 3);
  assert.equal(updated.record.judge.source, 'live');
  assert.equal(mock.requests.length, 1);
  assert.deepEqual((await loadRunBatch(directory)).records[1], timeout);
  assert.match(await readFile(join(directory, 'index.html'), 'utf8'), /本地模型已核查/);
  const sidecar = JSON.parse(await readFile(join(directory, 'assessments.json'), 'utf8'));
  assert.deepEqual(sidecar, {
    schemaVersion: '1.0.0', assessments: [2, 3].map((judgeRevision) => ({ runId: first.runId, judgeRevision })),
  });
  fail = true;
  const failure = await server.write(run + '/rejudge', { ...live, judgeRevision: 3 });
  assert.equal(failure.status, 422);
  assert.equal(mock.requests.length, 2);
  assert.equal((await loadRunBatch(directory)).records[0]?.judge.summary, '本地模型已核查。');

  const detail = await (await server.get('/batches/' + batch.batchId)).text();
  const bug = await (await server.get(run + '/bug-report')).text();
  for (const content of [detail, bug]) {
    for (const secret of [fixtureKey, fixturePath, 'Users', '.' + 'env']) assert.ok(!content.includes(secret));
  }
  assert.match(detail, /REDACTED/);
  assert.match(bug, /REDACTED/);

  // A directory junction works without elevated symlink privileges on Windows.
  const outside = join(fixture.root, 'outside');
  await mkdir(outside);
  await copyFile(join(directory, 'images', 'good.png'), join(outside, 'good.png'));
  await rm(join(directory, 'images'), { recursive: true });
  await symlink(outside, join(directory, 'images'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await server.get(run + '/assets/output')).status, 404);
});

test('崩溃后保留美图提交意图，显式核对前阻断新 Real', { timeout: 30_000 }, async (t) => {
  const fixture = await setup(t);
  await mkdir(fixture.lockDir, { recursive: true });
  const child = spawn(process.execPath, ['-e', ''], { windowsHide: true });
  await once(child, 'exit');
  const jobId = randomUUID();
  await writeFile(join(fixture.lockDir, 'active-job.lock'), JSON.stringify({ pid: child.pid, jobId }), 'utf8');
  await writeFile(join(fixture.lockDir, 'real-intent.json'), JSON.stringify({ jobId, startedAt: new Date().toISOString() }), 'utf8');
  const server = await fixture.start();
  assert.equal((await server.health()).recovery?.jobId, jobId);
  const blocked = await server.write('/jobs', { mode: 'real', caseIds: ['MT-01'], marketing: false });
  assert.equal(blocked.status, 409);
  assert.equal((await blocked.json()).code, 'RECOVERY_REQUIRED');
  assert.equal((await server.write('/jobs/recovery/confirm', { jobId, confirmed: false })).status, 400);
  assert.equal((await server.write('/jobs/recovery/confirm', { jobId, confirmed: true })).status, 200);
  assert.equal((await server.health()).recoveryRequired, false);
  const unavailable = await server.write('/jobs', { mode: 'real', caseIds: ['MT-01'], marketing: false });
  assert.equal(unavailable.status, 503);
});

test('项目配置默认优先、显式环境隔离，扩展 Lab 巡检走本地 HTTP 裁判', { timeout: 60_000 }, async (t) => {
  const fixture = await setup(t);
  const source = fileURLToPath(new URL('../', import.meta.url));
  const project = join(fixture.root, '临时项目（配置测试）');
  await mkdir(project);
  for (const name of ['src', 'cases', 'lab', 'scripts', 'package.json']) {
    await cp(join(source, name), join(project, name), { recursive: true });
  }
  await symlink(join(source, 'node_modules'), join(project, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const model = await mockOpenAI(({ body }, response) => {
    sendCompletion(response, JSON.stringify({
      scores: goodScores, defects: [], summary: '测试五维结果。',
      marketing: { score: 1, rationale: '测试营销建议。' },
    }));
  });
  t.after(model.close);
  // Synthetic configuration belongs to the copied project only.
  await writeFile(join(project, '.env'), [
    'DASHSCOPE_API_KEY=' + fixtureKey, 'MIDSCENE_MODEL_API_KEY=' + fixtureKey,
    'DASHSCOPE_BASE_URL=' + model.baseUrl, 'MIDSCENE_MODEL_BASE_URL=' + model.baseUrl,
    'VLM_JUDGE_MODEL=qwen3.8-max', 'MIDSCENE_MODEL_NAME=vision-' + fixtureKey,
    'MIDSCENE_RUN_DIR=' + join(fixture.root, 'midscene'),
    'PIXELGUARD_AUTH_PATH=' + join(fixture.root, 'fixture-auth.json'),
    'LOCALAPPDATA=' + fixture.root,
  ].join('\n'), 'utf8');
  const oldModel = process.env.VLM_JUDGE_MODEL;
  process.env.VLM_JUDGE_MODEL = 'fixture-process-model';
  t.after(() => {
    if (oldModel === undefined) delete process.env.VLM_JUDGE_MODEL;
    else process.env.VLM_JUDGE_MODEL = oldModel;
  });
  const isolated = await import(pathToFileURL(join(project, 'src/server/app.ts')).href) as typeof import('../src/server/app.js');
  const options = { runsDir: fixture.runsDir, lockDir: fixture.lockDir };
  const app = await isolated.createApp(options);
  const explicit = await isolated.createApp({ ...options, env: {} });
  try {
    const getHealth = async (server: typeof app) => ServerHealthSchema.parse(
      (await server.inject({ url: api + '/health', headers: { host: 'localhost' } })).json(),
    );
    const health = await getHealth(app);
    assert.deepEqual(health.models, { judge: 'qwen3.8-max', vision: '[REDACTED]' });
    assert.equal(health.modes.lab, true);
    const offline = await getHealth(explicit);
    assert.equal(offline.modes.lab, false);
    assert.deepEqual(offline.models, {});

    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    for (const mode of ['lab', 'demo'] as const) {
      const selected = mode === 'lab' ? extendedLabCases.slice(0, 2) : extendedLabCases;
      const caseIds = parseLabCaseIds(['--case', selected.map(({ caseId }) => caseId).join(',')])!;
      const response = await fetch(origin + api + '/jobs', {
        method: 'POST',
        headers: { Origin: origin, 'X-PixelGuard-Token': health.sessionToken, 'Content-Type': 'application/json',
          'Idempotency-Key': randomUUID() },
        body: JSON.stringify({ mode, caseIds, includeMarketing: true }),
      });
      assert.equal(response.status, 202);
      const { jobId } = JobSnapshotSchema.parse(await response.json());
      const { events } = await readEvents(await fetch(origin + api + '/jobs/' + jobId + '/events'));
      assert.equal(events.at(-1)?.type, 'job.completed');
      const batchId = events.at(-1)?.snapshot.batchId;
      assert.ok(batchId);
      const directory = join(fixture.runsDir, batchId);
      const batch = await loadRunBatch(directory);
      const detail = BatchDetailSchema.parse(await (await fetch(origin + api + '/batches/' + batchId)).json());
      assert.equal(batch.schemaVersion, '1.0.0');
      assert.deepEqual(batch.records.map(({ caseId }) => caseId), caseIds);
      const assessments = await loadAssessments(directory, batch);
      for (const [i, record] of batch.records.entries()) {
        const { scenario, inputAssetFile: input, expectedVerdict } = selected[i]!;
        const expected = extendedReplay[scenario];
        const sample = async (file: string) => readFile(join(source, 'lab', 'assets', file));
        const captured = await readFile(join(directory, record.output.image!.path));
        assert.deepEqual(await readFile(join(directory, record.input.imagePath!)), await sample(input));
        assert.deepEqual(captured, await sample(expected.file));
        for (const png of [captured, await sample(input)]) {
          assert.ok(png.length < 100_000);
          assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [512, 512]);
        }
        assert.equal(record.judge.verdict, mode === 'lab' ? 'PASS' : expectedVerdict);
        assert.equal(detail.records[i]?.marketing?.score, mode === 'lab' ? 1 : expected.marketing.score);
        assert.deepEqual(detail.records[i]?.marketing, assessments.get(record.runId)?.marketing);
        assert.equal(assessments.get(record.runId)?.judgeRevision, 1);
        assert.equal('marketing' in record.judge, false);

        // Swap the bytes under the same filename. The judge must follow the content.
        if (mode === 'demo') {
          assert.deepEqual(record.judge.defects, expected.defects);
          assert.deepEqual(record.judge.scores, expected.scores);
          assert.equal(record.judge.summary, expected.summary);
          assert.deepEqual(detail.records[i]?.marketing, expected.marketing);
          const other = selected[(i + 1) % selected.length]!;
          const path = join(directory, 'images', record.caseId + '-probe.png');
          await writeFile(path, await sample(extendedReplay[other.scenario].file));
          const replay = new ReplayJudge(directory);
          const probe = { input: record.input, image: { ...record.output.image!, path: 'images/' + record.caseId + '-probe.png' } };
          const swapped = await replay.judge(probe);
          assert.equal(swapped.verdict, other.expectedVerdict);
          assert.deepEqual(swapped.defects, extendedReplay[other.scenario].defects);
          assert.equal(swapped.marketing, undefined);
          await writeFile(path, await sample(input));
          assert.equal((await replay.judge(probe)).errorCode, 'UNKNOWN_REPLAY_SAMPLE');
        }
      }
    }
    assert.equal(model.requests.length, 2);
    for (const request of model.requests) {
      assert.equal(request.body.model, 'qwen3.8-max');
      assert.equal(request.authorization, 'Bearer ' + fixtureKey);
      assert.match(JSON.stringify(request.body.messages[0]), /marketing/);
    }
  } finally {
    await app.close();
    await explicit.close();
  }
});
