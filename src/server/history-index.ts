import { lstat, readdir, realpath } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { RunBatch, RunRecord } from '../contracts.js';
import { loadAssessments } from '../storage/assessment-store.js';
import type { Assessment } from '../storage/assessment-store.js';
import { loadBatchJob } from '../storage/job-store.js';
import type { BatchJob } from '../storage/job-store.js';
import { loadRunBatch } from '../storage/json-store.js';
import { loadReviews } from '../storage/review-store.js';
import type { HumanReview } from '../shared/web-contracts.js';

export const safeId = (value: string) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);

export interface IndexedBatch {
  directory: string;
  batch: RunBatch;
  reviews: Map<string, HumanReview>;
  assessments: Map<string, Assessment>;
  job?: BatchJob;
  sidecarErrors: boolean;
}
export interface IndexedRun { entry: IndexedBatch; record: RunRecord }

export class HistoryConflict extends Error {}

export class HistoryIndex {
  private entries = new Map<string, IndexedBatch>();
  private batches = new Map<string, IndexedBatch[]>();
  private runs = new Map<string, IndexedRun[]>();
  private errors = new Set<string>();
  private updating = Promise.resolve();

  constructor(private readonly runsDir: string, private readonly isPublicId = safeId) {}

  get issueCount() {
    return this.errors.size + [...this.entries.values()].filter((entry) => entry.sidecarErrors).length
      + [...this.batches.values(), ...this.runs.values()].filter((matches) => matches.length > 1).length;
  }

  list() {
    return [...this.batches.values()].filter((matches) => matches.length === 1).map(([batch]) => batch!)
      .sort((a, b) => Date.parse(b.batch.createdAt) - Date.parse(a.batch.createdAt) ||
        b.batch.batchId.localeCompare(a.batch.batchId));
  }

  findBatch(batchId: string) { return this.unique(this.batches.get(batchId)); }
  findRun(runId: string) { return this.unique(this.runs.get(runId)); }

  private unique<T>(matches?: T[]) {
    if (matches && matches.length > 1) throw new HistoryConflict('历史记录编号重复，请修复后再操作。');
    return matches?.[0];
  }

  refresh() {
    return this.enqueue(async () => {
      const root = await this.root();
      const entries = new Map<string, IndexedBatch>();
      const errors = new Set<string>();
      if (root) {
        for (const candidate of await readdir(root, { withFileTypes: true })) {
          if (!candidate.isDirectory()) continue;
          const entry = await this.read(join(root, candidate.name), errors);
          if (entry) entries.set(entry.directory, entry);
        }
      }
      this.entries = entries;
      this.errors = errors;
      this.reindex();
    });
  }

  update(batchDir: string) {
    return this.enqueue(async () => {
      const root = await this.root();
      if (!root) return;
      const directory = join(root, basename(batchDir));
      this.errors.delete(directory);
      const entry = await this.read(directory, this.errors);
      if (entry) this.entries.set(directory, entry);
      else this.entries.delete(directory);
      this.reindex();
    });
  }

  private enqueue(work: () => Promise<void>) {
    const next = this.updating.then(work);
    this.updating = next.catch(() => {});
    return next;
  }

  private async root() {
    try { return await realpath(this.runsDir); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  private async read(directory: string, errors: Set<string>): Promise<IndexedBatch | undefined> {
    try {
      if (!(await lstat(directory)).isDirectory() || (await realpath(directory)) !== directory) throw new Error();
      if (!(await lstat(join(directory, 'runs.json'))).isFile()) throw new Error();
      const batch = await loadRunBatch(directory);
      if (!this.isPublicId(batch.batchId) || batch.records.some((record) =>
        !this.isPublicId(record.runId) || !this.isPublicId(record.caseId) ||
          record.mode !== batch.mode || record.target !== batch.target)) throw new Error();
      const [reviews, assessments, job] = await Promise.allSettled([
        loadReviews(directory), loadAssessments(directory, batch), loadBatchJob(directory),
      ]);
      return {
        directory, batch,
        reviews: new Map(reviews.status === 'fulfilled' ? reviews.value.map((review) => [review.runId, review]) : []),
        assessments: assessments.status === 'fulfilled' ? assessments.value : new Map(),
        job: job.status === 'fulfilled' ? job.value : undefined,
        sidecarErrors: [reviews, assessments, job].some(({ status }) => status === 'rejected'),
      };
    } catch {
      errors.add(directory);
      return undefined;
    }
  }

  private reindex() {
    const add = <T>(index: Map<string, T[]>, id: string, item: T) => {
      const entries = index.get(id);
      if (entries) entries.push(item);
      else index.set(id, [item]);
    };
    this.batches.clear();
    this.runs.clear();
    for (const entry of this.entries.values()) {
      add(this.batches, entry.batch.batchId, entry);
      for (const record of entry.batch.records) add(this.runs, record.runId, { entry, record });
    }
  }
}
