import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { labAssetFiles } from '../../cases/lab-cases.js';
import { assertMidsceneRunDir, loadConfig } from '../config.js';
import type { Config } from '../config.js';
import { QwenJudge } from '../judges/qwen-judge.js';
import { ReplayJudge } from '../judges/replay-judge.js';
import { defaultRunsDir, rejudgeBatch } from '../runner.js';
import { formatBugReport } from '../shared/bug-report.js';
import { caseCatalog } from '../shared/case-catalog.js';
import { jobIsActive } from '../shared/job-state.js';
import { summarizeRuns } from '../shared/metrics.js';
import {
  BatchQuerySchema, CaseSummarySchema, OverviewQuerySchema, RejudgeRequestSchema, RetryRequestSchema,
  ReviewRequestSchema, StartJobRequestSchema,
} from '../shared/web-contracts.js';
import type { JobEvent, StartJobRequest } from '../shared/web-contracts.js';
import { saveReview } from '../storage/review-store.js';
import { RevisionConflict } from '../storage/sidecar.js';
import { AssetService, assetKinds } from './asset-service.js';
import { ApiError } from './errors.js';
import { HistoryConflict, HistoryIndex, safeId } from './history-index.js';
import { JobLock } from './job-lock.js';
import { JobManager } from './job-manager.js';
import { createRedactor, matchesBatch, overview, PublicDto, summarizeBatch } from './public-dto.js';

export const defaultWebDir = fileURLToPath(new URL('../../dist/web/', import.meta.url));
const demoAssets = fileURLToPath(new URL('../../lab/assets/', import.meta.url));
const css = 'text/css; charset=utf-8';
const js = 'text/javascript; charset=utf-8';
const html = 'text/html; charset=utf-8';

const BatchesQuery = BatchQuerySchema.omit({ pending: true }).extend({
  pending: z.enum(['0', '1']).transform((value) => value === '1').optional(),
  refresh: z.literal('1').optional(),
});
const ConfirmRecovery = z.strictObject({ jobId: z.uuid(), confirmed: z.literal(true) });

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApiError(400, 'INVALID_REQUEST', '请求参数无效。');
  return result.data;
}

function required<T>(value: T | undefined, code = 'NOT_FOUND'): T {
  if (value === undefined) throw new ApiError(404, code, '未找到对应记录。');
  return value;
}

function idempotencyKey(request: FastifyRequest) {
  return parse(z.string().trim().min(1).max(256), request.headers['idempotency-key']);
}

function tokenMatches(received: unknown, expected: string) {
  return typeof received === 'string' && Buffer.byteLength(received) === expected.length &&
    timingSafeEqual(Buffer.from(received), Buffer.from(expected));
}

export async function createApp(options: {
  runsDir?: string; lockDir?: string; webDir?: string; env?: NodeJS.ProcessEnv; heartbeatMs?: number;
} = {}) {
  const runsDir = resolve(options.runsDir ?? defaultRunsDir);
  const webDir = resolve(options.webDir ?? defaultWebDir);
  const env = options.env ?? process.env;
  const token = randomBytes(32).toString('hex');
  const configs = {} as Partial<Record<'lab' | 'real', Config>>;
  for (const mode of ['lab', 'real'] as const) {
    try {
      const config = loadConfig(mode, options.env);
      assertMidsceneRunDir(config.midsceneRunDir);
      configs[mode] = config;
    } catch { /* The history workbench starts even without live model configuration. */ }
  }
  const offlineConfig = loadConfig('demo', {});
  const { text: clean, unsafeReplay } = createRedactor([
    token, ...Object.values(configs).flatMap((config) => [config.dashscopeApiKey ?? '', config.midsceneModelApiKey ?? '']),
    env.DASHSCOPE_API_KEY?.trim() ?? '', env.MIDSCENE_MODEL_API_KEY?.trim() ?? '',
  ]);
  const assets = new AssetService(configs.real?.midsceneRunDir ?? configs.lab?.midsceneRunDir ??
    (env.MIDSCENE_RUN_DIR ? resolve(env.MIDSCENE_RUN_DIR) : offlineConfig.midsceneRunDir), unsafeReplay);
  const history = new HistoryIndex(runsDir, (id) => safeId(id) && clean(id) === id);
  await history.refresh();
  function realReady() {
    if (!configs.real) return false;
    if (configs.real.meituUsePersistentProfile) return true;
    try {
      const auth = statSync(configs.real.authStatePath, { throwIfNoEntry: false });
      return !!auth?.isFile() && auth.size > 0;
    } catch { return false; }
  }
  const jobs = new JobManager(history, runsDir, options.env, options.lockDir, (mode) => {
    if (mode === 'real' && configs.real && !realReady()) {
      throw new ApiError(409, 'AUTH_REQUIRED', '请先完成本机美图扫码登录。');
    }
    return mode === 'demo' || !!configs[mode];
  });
  const dto = new PublicDto(assets, clean);
  const app = Fastify({ logger: false, bodyLimit: 24 * 1024, trustProxy: false });
  const streams = new Set<ServerResponse>();

  app.addHook('onRequest', async (request, reply) => {
    reply.headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin', 'X-Frame-Options': 'DENY' });
    const host = request.headers.host ?? '';
    const address = app.server.address();
    const port = address && typeof address !== 'string' ? address.port : undefined;
    const loopback = /^(?:127\.0\.0\.1|localhost)(?::([1-9]\d{0,4}))?$/.exec(host);
    const actualPort = loopback?.[1] ? Number(loopback[1]) : 80;
    if (!loopback || actualPort > 65535 || (port !== undefined && actualPort !== port)) {
      throw new ApiError(403, 'INVALID_HOST', '请从服务监听的本机地址访问。');
    }
    if (request.method === 'POST' || request.method === 'PUT') {
      if (request.headers.origin !== 'http://' + host || !tokenMatches(request.headers['x-pixelguard-token'], token)) {
        throw new ApiError(403, 'INVALID_SESSION', '本机会话校验失败，请从同源页面刷新后重试。');
      }
    }
  });

  app.setErrorHandler((failure, _request, reply) => {
    const error = failure instanceof HistoryConflict ? new ApiError(409, 'AMBIGUOUS_HISTORY', failure.message) :
      failure instanceof RevisionConflict ? new ApiError(409, 'STALE_REVIEW', failure.message) : failure;
    if (error instanceof ApiError) return reply.code(error.statusCode).send({ code: error.code, message: error.message });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) return reply.code(status).send({ code: 'INVALID_REQUEST', message: '请求无效。' });
    return reply.code(500).send({ code: 'INTERNAL_ERROR', message: '本机操作失败，请检查运行目录或配置。' });
  });
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ code: 'NOT_FOUND', message: '未找到对应资源。' }));

  const batchList = () => history.list().map((entry) => dto.batch(entry));
  const lookupRun = (runId: string) => {
    const run = required(safeId(runId) ? history.findRun(runId) : undefined);
    history.findBatch(run.entry.batch.batchId);
    return run;
  };
  async function currentRun(runId: string) {
    const { entry } = lookupRun(runId);
    await history.update(entry.directory);
    const run = lookupRun(runId);
    if (run.entry.sidecarErrors) throw new ApiError(409, 'DAMAGED_SIDECAR', '批次侧车记录异常，请修复后再操作。');
    return run;
  }
  function validateJob(request: StartJobRequest) {
    const target = request.mode === 'real' ? 'meitu' : 'lab';
    if (request.caseIds.some((id) => !caseCatalog.some((item) => item.caseId === id && item.target === target && !item.reserved))) {
      throw new ApiError(400, 'INVALID_CASE', '请选择该模式支持的用例。');
    }
  }
  async function locked<T>(operation: () => Promise<T>, lock = jobs.lock) {
    const release = lock.acquire();
    try { return await operation(); }
    finally { release(); }
  }
  function batchLock(runId: string) {
    const directory = lookupRun(runId).entry.directory;
    const key = createHash('sha256').update(directory).digest('hex');
    return new JobLock(join(jobs.lock.directory, 'mutations', key));
  }

  app.get('/api/v1/health', async () => {
    const active = jobs.lock.status().busy;
    let recovery: ReturnType<typeof jobs.lock.recovery>;
    let recoveryRequired = false;
    if (!active) {
      try {
        recovery = jobs.lock.recovery();
        recoveryRequired = !!recovery;
      } catch { recoveryRequired = true; }
    }
    return {
      status: 'ok', modes: { demo: true, lab: !!configs.lab, real: realReady() && !recoveryRequired },
      models: { judge: configs.lab && clean(configs.lab.vlmJudgeModel), vision: configs.lab && clean(configs.lab.midsceneModelName) },
      sessionToken: token, activeJob: active, historyIssues: history.issueCount, recoveryRequired, recovery,
    };
  });
  app.get('/api/v1/overview', async (request) => {
    const query = parse(OverviewQuerySchema, request.query);
    return overview(batchList().filter((batch) => matchesBatch(batch, query)));
  });
  app.get('/api/v1/batches', async (request) => {
    const query = parse(BatchesQuery, request.query);
    if (query.refresh) await history.refresh();
    return batchList().filter((batch) => matchesBatch(batch, query)).map(summarizeBatch);
  });
  app.get<{ Params: { batchId: string } }>('/api/v1/batches/:batchId', async ({ params }) =>
    dto.batch(required(history.findBatch(params.batchId))));
  app.get('/api/v1/cases', async () => {
    const batches = batchList();
    return caseCatalog.map((item) => {
      const runs = batches.flatMap(({ batchId, records }) => records.filter(({ record }) => record.caseId === item.caseId)
        .map((run) => ({ batchId, run })));
      return CaseSummarySchema.parse({
        ...item, metrics: summarizeRuns(runs.map(({ run }) => run)).metrics,
        recentRuns: runs.slice(0, 5).map(({ batchId, run: { record, effectiveVerdict } }) =>
          ({ batchId, runId: record.runId, startedAt: record.startedAt, execution: record.execution.status, verdict: effectiveVerdict })),
      });
    });
  });
  app.post('/api/v1/jobs', async (request, reply) => {
    const body = parse(StartJobRequestSchema, request.body);
    validateJob(body);
    return reply.code(202).send(await jobs.start(body, idempotencyKey(request)));
  });
  app.get('/api/v1/jobs/active', async () => jobs.active() ?? null);
  app.post('/api/v1/jobs/recovery/confirm', async (request) => {
    const { jobId } = parse(ConfirmRecovery, request.body);
    return locked(async () => { jobs.lock.confirmReal(jobId); return { confirmed: true }; });
  });
  app.get<{ Params: { jobId: string } }>('/api/v1/jobs/:jobId', async ({ params }) => required(await jobs.get(params.jobId)));
  app.post<{ Params: { jobId: string } }>('/api/v1/jobs/:jobId/stop', async ({ params }) => required(await jobs.stop(params.jobId)));
  app.get<{ Params: { jobId: string }; Querystring: { after?: string } }>('/api/v1/jobs/:jobId/events', async (request, reply) => {
    const { jobId } = request.params;
    const snapshot = required(await jobs.get(jobId));
    const after = request.headers['last-event-id'] ?? request.query.after ?? '0';
    const sequence = Number(parse(z.string().regex(/^\d{1,12}$/), after));
    reply.hijack();
    const response = reply.raw;
    streams.add(response);
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-store, no-transform',
      'Connection': 'keep-alive', 'X-Accel-Buffering': 'no', 'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    });
    response.write('retry: 1000\n\n');
    let terminal = false;
    const send = (event: JobEvent) => {
      if (response.destroyed) return;
      if (!response.write('id: ' + event.sequence + '\ndata: ' + JSON.stringify(event) + '\n\n') &&
          response.writableLength > 256 * 1024) response.destroy();
      terminal = !jobIsActive(event.snapshot);
      if (terminal) response.end();
    };
    const unsubscribe = jobs.subscribe(jobId, sequence, send);
    if (!terminal && !jobIsActive(snapshot)) response.end('event: snapshot\ndata: ' + JSON.stringify(snapshot) + '\n\n');
    const heartbeat = setInterval(() => {
      if (!response.write(': heartbeat\n\n') && response.writableLength > 256 * 1024) response.destroy();
    }, options.heartbeatMs ?? 15_000);
    heartbeat.unref();
    response.once('close', () => { clearInterval(heartbeat); unsubscribe(); streams.delete(response); });
  });

  app.put<{ Params: { runId: string } }>('/api/v1/runs/:runId/review', async (request) => {
    const body = parse(ReviewRequestSchema, request.body);
    if (body.runId !== request.params.runId) throw new ApiError(400, 'INVALID_REQUEST', '复核记录编号不匹配。');
    return locked(async () => {
      const run = await currentRun(body.runId);
      if (body.decision === 'OVERRIDDEN_PASS' && !assets.resolveRunAsset(run, 'output')) {
        throw new ApiError(400, 'NO_OUTPUT', '没有有效成图的记录不能改为通过。');
      }
      await saveReview(run.entry.directory, { ...body, note: clean(body.note.trim()) },
        run.entry.assessments.get(body.runId)?.judgeRevision ?? 1);
      await history.update(run.entry.directory);
      return dto.run(lookupRun(body.runId));
    }, batchLock(body.runId));
  });
  app.post<{ Params: { runId: string } }>('/api/v1/runs/:runId/retry', async (request, reply) => {
    const body = parse(RetryRequestSchema, request.body);
    const { entry, record } = lookupRun(request.params.runId);
    if (body.runId !== record.runId || body.batchId !== entry.batch.batchId) {
      throw new ApiError(400, 'INVALID_REQUEST', '重跑记录与来源批次不匹配。');
    }
    const job = {
      mode: record.mode, caseIds: [record.caseId],
      includeMarketing: body.includeMarketing ?? body.marketing ?? !!entry.assessments.get(record.runId)?.marketing,
    };
    validateJob(job);
    return reply.code(202).send(await jobs.start(job, idempotencyKey(request), { runId: body.runId, batchId: body.batchId }));
  });
  app.post<{ Params: { runId: string } }>('/api/v1/runs/:runId/rejudge', async (request) => {
    const body = parse(RejudgeRequestSchema, request.body);
    if (body.runId !== request.params.runId) throw new ApiError(400, 'INVALID_REQUEST', '重评记录编号不匹配。');
    return locked(() => locked(async () => {
      const run = await currentRun(body.runId);
      const { directory, assessments } = run.entry;
      const revision = assessments.get(body.runId)?.judgeRevision ?? 1;
      if (body.judgeRevision !== revision) throw new RevisionConflict('裁判版本已更新，请刷新后重试。');
      if (!assets.resolveRunAsset(run, 'output') ||
          (run.record.input.imagePath && !assets.resolveRunAsset(run, 'input')) ||
          (run.record.input.referenceImagePath && !assets.resolveRunAsset(run, 'reference'))) {
        throw new ApiError(400, 'NO_OUTPUT', '重评需要批次内有效的图像素材。');
      }
      const live = (body.judgeMode ?? (run.record.mode === 'demo' ? 'replay' : 'live')) === 'live';
      const config = configs[run.record.mode === 'real' ? 'real' : 'lab'];
      if (live && !config) throw new ApiError(503, 'MODE_UNAVAILABLE', '请先配置本机实时模型。');
      await rejudgeBatch(directory, {
        force: true, runIds: [body.runId], env: options.env, copyExternalReplays: false,
        judgeFactory: (batchDir) => live ? new QwenJudge(config!, batchDir) : new ReplayJudge(batchDir),
      });
      await history.update(directory);
      const updated = dto.run(lookupRun(body.runId));
      if (updated.record.judgeRevision === revision) {
        throw new ApiError(422, 'JUDGE_FAILED', '重评未获得有效裁判结果，原判定已保留。');
      }
      return updated;
    }, batchLock(body.runId)));
  });
  app.get<{ Params: { runId: string } }>('/api/v1/runs/:runId/bug-report', async (request, reply) => {
    const run = lookupRun(request.params.runId);
    return reply.type('text/markdown; charset=utf-8').send(formatBugReport(run.entry.batch.batchId, dto.run(run)));
  });
  app.get<{ Params: { runId: string; kind: string } }>('/api/v1/runs/:runId/assets/:kind', async (request, reply) => {
    const kind = parse(z.enum(assetKinds), request.params.kind);
    const { file, contentType } = required(assets.resolveRunAsset(lookupRun(request.params.runId), kind));
    return reply.type(contentType).send(createReadStream(file));
  });
  app.get<{ Params: { runId: string } }>('/api/v1/runs/:runId/replay', async (request, reply) => {
    const content = required(await assets.resolveRunReplay(lookupRun(request.params.runId)));
    return reply.type(html).header('Content-Security-Policy', [
      "sandbox allow-scripts", "default-src 'none'", "script-src 'unsafe-inline' blob:",
      "style-src 'unsafe-inline'", "img-src data: blob:", "font-src data:", "worker-src blob:",
      "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'",
    ].join('; ')).send(content);
  });

  app.get<{ Params: { name: string } }>('/assets/:name', async ({ params }, reply) => {
    if (!/^[A-Za-z0-9_-]+\.(?:js|css)$/.test(params.name)) return reply.callNotFound();
    return reply.type(params.name.endsWith('.js') ? js : css).send(await staticFile(join(webDir, 'assets', params.name)));
  });
  app.get<{ Params: { name: string } }>('/demo-assets/:name', async ({ params }, reply) => {
    if (!labAssetFiles.some((file) => file === params.name)) return reply.callNotFound();
    return reply.type('image/png').send(await staticFile(join(demoAssets, params.name)));
  });
  for (const route of ['/', '/console', '/live-test', '/cases', '/batches', '/batches/*']) {
    app.get(route, async (_request, reply) => reply.type(html).send(await staticFile(join(webDir, 'index.html'))));
  }

  app.addHook('preClose', async () => { for (const stream of streams) stream.destroy(); });
  app.addHook('onClose', async () => { await jobs.close(); });
  return app;
}

async function staticFile(file: string) {
  try { return await readFile(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ApiError(404, 'NOT_FOUND', '未找到对应资源。');
    throw error;
  }
}
