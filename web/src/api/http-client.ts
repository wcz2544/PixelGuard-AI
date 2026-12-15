import { z } from 'zod';
import {
  BatchDetailSchema, BatchSummarySchema, CaseSummarySchema, JobEventSchema, JobSnapshotSchema,
  OverviewSchema, ServerHealthSchema, WebRunDetailSchema,
} from '../../../src/shared/web-contracts.js';
import type {
  ApiClient, BatchQuery, JobEvent, JobSnapshot, OverviewQuery, RejudgeRequest, RetryRequest, ReviewRequest, StartJobRequest,
} from '../../../src/shared/web-contracts.js';
import { jobIsActive } from '../../../src/shared/job-state.js';

const id = encodeURIComponent;
const FailureSchema = z.object({ code: z.string(), message: z.string() });
const pendingKeyPrefix = 'pixelguard.pending-job.';

class HttpFailure extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(status + ' ' + code + ' · ' + message);
  }
}

function queryString(query: object) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, typeof value === 'boolean' ? (value ? '1' : '0') : String(value));
  }
  return params.size ? '?' + params : '';
}

export class HttpApiClient implements ApiClient {
  private session?: Promise<string>;
  private readonly pendingKeys = new Map<string, string>();

  private pendingKey(intent: string) {
    return this.pendingKeys.get(intent) ?? sessionStorage.getItem(pendingKeyPrefix + intent) ?? crypto.randomUUID();
  }

  private rememberKey(intent: string, key?: string) {
    if (key) {
      this.pendingKeys.set(intent, key);
      sessionStorage.setItem(pendingKeyPrefix + intent, key);
    } else {
      this.pendingKeys.delete(intent);
      sessionStorage.removeItem(pendingKeyPrefix + intent);
    }
  }

  async getHealth() {
    const health = await this.json('/health', ServerHealthSchema);
    this.session ??= Promise.resolve(health.sessionToken);
    return health;
  }

  private token() {
    this.session ??= this.json('/health', ServerHealthSchema).then(({ sessionToken }) => sessionToken).catch((error) => {
      this.session = undefined;
      throw error;
    });
    return this.session;
  }

  private async send(path: string, options?: RequestInit) {
    const response = await fetch('/api/v1' + path, { ...options, credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) {
      const parsed = FailureSchema.safeParse(await response.json().catch(() => undefined));
      if (parsed.success) throw new HttpFailure(response.status, parsed.data.code, parsed.data.message);
      throw new HttpFailure(response.status, 'REQUEST_FAILED', '本机服务请求失败。');
    }
    return response;
  }

  private async json<T>(path: string, schema: z.ZodType<T>, options?: RequestInit) {
    return schema.parse(await (await this.send(path, options)).json());
  }

  private async write<T>(method: 'POST' | 'PUT', path: string, schema: z.ZodType<T>, body?: object, idempotent = false) {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const intent = path + '\n' + (payload ?? '');
    const key = idempotent ? this.pendingKey(intent) : crypto.randomUUID();
    if (idempotent) this.rememberKey(intent, key);
    const execute = async () => this.json(path, schema, {
      method, body: payload,
      headers: {
        'X-PixelGuard-Token': await this.token(), 'Idempotency-Key': key,
        ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
    });
    try {
      const result = await execute().catch((error) => {
        if (!(error instanceof HttpFailure) || error.code !== 'INVALID_SESSION') throw error;
        this.session = undefined;
        return execute();
      });
      if (idempotent) this.rememberKey(intent);
      return result;
    } catch (error) {
      // A dropped response can follow acceptance. Retain that key for the next click with the same request.
      if (idempotent && error instanceof HttpFailure && error.status < 500) this.rememberKey(intent);
      throw error;
    }
  }

  getOverview(query: OverviewQuery = {}) { return this.json('/overview' + queryString(query), OverviewSchema); }
  listBatches(query: BatchQuery = {}) { return this.json('/batches' + queryString(query), z.array(BatchSummarySchema)); }
  async refreshHistory() { await this.json('/batches?refresh=1', z.array(BatchSummarySchema)); }
  getBatch(batchId: string) { return this.json('/batches/' + id(batchId), BatchDetailSchema); }
  listCases() { return this.json('/cases', z.array(CaseSummarySchema)); }
  startJob(request: StartJobRequest) { return this.write('POST', '/jobs', JobSnapshotSchema, request, true); }
  getActiveJob() { return this.json('/jobs/active', JobSnapshotSchema.nullable()); }
  getJob(jobId: string) { return this.json('/jobs/' + id(jobId), JobSnapshotSchema); }
  stopAfterCurrentCase(jobId: string) { return this.write('POST', '/jobs/' + id(jobId) + '/stop', JobSnapshotSchema); }
  async confirmRecovery(jobId: string) {
    await this.write('POST', '/jobs/recovery/confirm', z.object({ confirmed: z.literal(true) }), { jobId, confirmed: true });
  }
  saveReview(request: ReviewRequest) { return this.write('PUT', '/runs/' + id(request.runId) + '/review', WebRunDetailSchema, request); }
  retryCase(request: RetryRequest) { return this.write('POST', '/runs/' + id(request.runId) + '/retry', JobSnapshotSchema, request, true); }
  rejudgeCase(request: RejudgeRequest) { return this.write('POST', '/runs/' + id(request.runId) + '/rejudge', WebRunDetailSchema, request); }
  async getBugReport(runId: string) { return (await this.send('/runs/' + id(runId) + '/bug-report')).text(); }

  subscribeJob(jobId: string, onEvent: (event: JobEvent) => void, afterSequence = 0, onSnapshot?: (snapshot: JobSnapshot) => void) {
    const source = new EventSource('/api/v1/jobs/' + id(jobId) + '/events?after=' + afterSequence);
    let sequence = afterSequence;
    let live = true;
    let polling = false;
    let connected = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const close = () => {
      live = false;
      clearTimeout(timer);
      source.close();
    };
    const update = (snapshot: JobSnapshot) => {
      if (!live) return;
      onSnapshot?.(snapshot);
      if (!jobIsActive(snapshot)) close();
    };
    const poll = async () => {
      if (!live || polling) return;
      polling = true;
      try {
        const snapshot = await this.getJob(jobId);
        if (!connected) update(snapshot);
      } catch { /* EventSource reconnect remains active. */ }
      finally {
        polling = false;
        if (live && !connected) timer = setTimeout(() => void poll(), 2_000);
      }
    };
    source.onopen = () => { connected = true; clearTimeout(timer); };
    source.onmessage = (message) => {
      try {
        const event = JobEventSchema.parse(JSON.parse(message.data));
        if (event.snapshot.jobId !== jobId || event.sequence <= sequence) return;
        sequence = event.sequence;
        onEvent(event);
        if (!jobIsActive(event.snapshot)) close();
      } catch {
        connected = false;
        clearTimeout(timer);
        void poll();
      }
    };
    source.addEventListener('snapshot', (message: MessageEvent<string>) => {
      try { update(JobSnapshotSchema.parse(JSON.parse(message.data))); }
      catch { connected = false; void poll(); }
    });
    source.onerror = () => { connected = false; clearTimeout(timer); void poll(); };
    return close;
  }
}
