import { createHash, randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { runLabDemo, runLabLive, runMeituReal } from '../runner.js';
import type { RunnerObserver } from '../runner.js';
import { advanceJob, initialJob, jobIsActive } from '../shared/job-state.js';
import { JobSnapshotSchema } from '../shared/web-contracts.js';
import type { JobEvent, JobSnapshot, StartJobRequest } from '../shared/web-contracts.js';
import { saveBatchJob } from '../storage/job-store.js';
import type { BatchJob } from '../storage/job-store.js';
import { readSidecar, writeSidecar } from '../storage/sidecar.js';
import { ApiError } from './errors.js';
import type { HistoryIndex } from './history-index.js';
import { JobLock } from './job-lock.js';

const Receipt = z.strictObject({ fingerprint: z.string(), jobId: z.uuid() });
const completed = (event: JobEvent) => !jobIsActive(event.snapshot);
type Source = { batchId: string; runId: string };
type Job = {
  snapshot: JobSnapshot;
  sequence: number;
  events: JobEvent[];
  listeners: Set<(event: JobEvent) => void>;
};
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export class JobManager {
  private readonly jobs = new Map<string, Job>();
  private admitting = Promise.resolve();
  private running?: Promise<void>;
  private activeJob?: Job;
  readonly lock: JobLock;

  constructor(private readonly history: HistoryIndex, private readonly runsDir: string,
    private readonly env: NodeJS.ProcessEnv | undefined, lockDir?: string, private readonly available = (_mode: StartJobRequest['mode']) => true) {
    this.lock = new JobLock(lockDir);
  }

  active() { return this.activeJob && structuredClone(this.activeJob.snapshot); }

  private snapshotPath(jobId: string) { return join(this.lock.directory, 'jobs', jobId + '.json'); }

  async get(jobId: string) {
    const job = this.jobs.get(jobId);
    if (job) return structuredClone(job.snapshot);
    if (!z.uuid().safeParse(jobId).success) return undefined;
    const snapshot = await readSidecar(this.snapshotPath(jobId), JobSnapshotSchema);
    const owner = this.lock.status();
    if (snapshot && jobIsActive(snapshot) && (!owner.busy || owner.owner !== jobId)) {
      const recovery = this.lock.recovery()?.jobId === jobId;
      return { ...snapshot, status: recovery ? 'RECOVERY_REQUIRED' as const : 'FAILED' as const };
    }
    return snapshot;
  }

  start(request: StartJobRequest, key: string, source?: Source) {
    const admitted = this.admitting.then(() => this.admit(request, key, source));
    this.admitting = admitted.then(() => {}, () => {});
    return admitted;
  }

  private async admit(request: StartJobRequest, key: string, source?: Source) {
    const receiptPath = join(this.lock.directory, 'idempotency', hash(key) + '.json');
    // Keep the V2-M2 receipt format so previously persisted keys remain replayable.
    const marketing = request.includeMarketing ?? request.marketing ?? false;
    const fingerprint = hash(JSON.stringify({ mode: request.mode, caseIds: [...request.caseIds].sort(), marketing, source }));
    const existing = async () => {
      const receipt = await readSidecar(receiptPath, Receipt);
      if (!receipt) return undefined;
      if (receipt.fingerprint !== fingerprint) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', '同一幂等键对应不同的巡检配置。');
      return this.get(receipt.jobId);
    };
    const previous = await existing();
    if (previous) return previous;
    const jobId = randomUUID();
    const release = this.lock.acquire(jobId);
    try {
      const prior = await existing();
      if (prior) { release(); return prior; }
      if (request.mode === 'real' && this.lock.recovery()) {
        throw new ApiError(409, 'RECOVERY_REQUIRED', '请先核对上一次美图任务并确认恢复。');
      }
      if (!this.available(request.mode)) throw new ApiError(503, 'MODE_UNAVAILABLE', '该模式需要先配置本机模型。');
      const snapshot = initialJob(jobId, request.mode, request.caseIds);
      snapshot.sourceBatchId = source?.batchId;
      snapshot.sourceRunId = source?.runId;
      const job: Job = { snapshot, sequence: 0, events: [], listeners: new Set() };
      await writeSidecar(this.snapshotPath(jobId), snapshot);
      await writeSidecar(receiptPath, { fingerprint, jobId });
      this.jobs.set(jobId, job);
      this.activeJob = job;
      this.running = this.execute(job, request, release);
      return structuredClone(snapshot);
    } catch (error) {
      release();
      throw error;
    }
  }

  private async execute(job: Job, request: StartJobRequest, release: () => void) {
    const { snapshot } = job;
    let directory: string | undefined;
    let terminal: JobEvent | undefined;
    const metadata: BatchJob = {
      schemaVersion: '1.0.0', jobId: snapshot.jobId, kind: snapshot.sourceRunId ? 'retry' : 'run',
      parentBatchId: snapshot.sourceBatchId, parentRunId: snapshot.sourceRunId, caseIds: request.caseIds, status: 'RUNNING',
    };
    const observer: RunnerObserver = {
      shouldStopAfterCurrentCase: () => snapshot.stopRequested,
      onBatchCreated: async (batchDir) => {
        directory = batchDir;
        await saveBatchJob(batchDir, metadata);
      },
      onEvent: (event) => {
        if (completed(event)) { terminal = event; return; }
        const stopRequested = snapshot.stopRequested;
        Object.assign(snapshot, event.snapshot, {
          jobId: metadata.jobId, sourceBatchId: metadata.parentBatchId, sourceRunId: metadata.parentRunId, stopRequested,
        });
        this.publish(job, event);
      },
    };

    let outcome: JobEvent['type'] = 'job.failed';
    let needsRecovery = false;
    try {
      if (request.mode === 'real') {
        this.lock.beginReal(snapshot.jobId);
        needsRecovery = true;
      }
      const options = { runsDir: this.runsDir, caseIds: request.caseIds, observer, env: this.env,
        includeMarketing: request.includeMarketing ?? request.marketing };
      const result = request.mode === 'demo' ? await runLabDemo(this.runsDir, { ...options, headed: false }) :
        request.mode === 'lab' ? await runLabLive(options) : await runMeituReal(options);
      outcome = terminal?.type === 'job.stopped' ? 'job.stopped' : 'job.completed';
      snapshot.batchId = result.batch.batchId;
      if (needsRecovery) {
        this.lock.confirmReal(snapshot.jobId);
        needsRecovery = false;
      }
    } catch {
      if (directory && snapshot.completed) snapshot.batchId = basename(directory);
    }

    try {
      if (directory) {
        const status = needsRecovery ? 'RECOVERY_REQUIRED' :
          outcome === 'job.completed' ? 'COMPLETED' : outcome === 'job.stopped' ? 'STOPPED' : 'FAILED';
        await saveBatchJob(directory, { ...metadata, status });
        await this.history.update(directory);
      }
    } catch { outcome = 'job.failed'; }

    const finalEvent = advanceJob(snapshot, 1, outcome);
    if (needsRecovery) snapshot.status = 'RECOVERY_REQUIRED';
    try { await writeSidecar(this.snapshotPath(snapshot.jobId), snapshot); }
    catch { /* The running process still retains the final state and receipt. */ }
    finally {
      try { release(); } catch { /* An unavailable lock remains fail-closed. */ } finally {
        this.activeJob = undefined;
        this.publish(job, finalEvent);
        if (this.jobs.size > 64) this.jobs.delete(this.jobs.keys().next().value!);
      }
    }
  }

  stop(jobId: string) {
    const job = this.activeJob;
    if (!job || job.snapshot.jobId !== jobId) return this.get(jobId);
    job.snapshot.stopRequested = true;
    return structuredClone(job.snapshot);
  }

  subscribe(jobId: string, after: number, listener: (event: JobEvent) => void) {
    const job = this.jobs.get(jobId);
    if (!job) return () => {};
    for (const event of job.events) if (event.sequence > after) listener(event);
    if (jobIsActive(job.snapshot)) job.listeners.add(listener);
    return () => { job.listeners.delete(listener); };
  }

  private publish(job: Job, event: JobEvent) {
    const publicEvent = { ...event, sequence: ++job.sequence, snapshot: structuredClone(job.snapshot) };
    job.events.push(publicEvent);
    if (job.events.length > 128) job.events.shift();
    for (const listener of job.listeners) listener(publicEvent);
    if (completed(publicEvent)) job.listeners.clear();
  }

  async close() {
    await this.admitting;
    if (this.activeJob) this.activeJob.snapshot.stopRequested = true;
    await this.running;
  }
}
