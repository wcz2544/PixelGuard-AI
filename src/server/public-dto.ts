import { scanContentForSecrets } from '../../scripts/secrets-check.js';
import { publicText } from '../shared/bug-report.js';
import { isPending, summarizeRuns } from '../shared/metrics.js';
import { BatchDetailSchema, BatchSummarySchema, OverviewSchema, WebRunDetailSchema } from '../shared/web-contracts.js';
import type { BatchDetail, BatchQuery, WebRunDetail } from '../shared/web-contracts.js';
import { assetKinds } from './asset-service.js';
import type { AssetService } from './asset-service.js';
import { safeId } from './history-index.js';
import type { IndexedBatch, IndexedRun } from './history-index.js';

const envFile = /(?:^|[^\w])\.env(?:\b|$)/i;
const localPath = /(?:\b[a-z]:[\\/]|(?:\\\\|%5c%5c)[\w.-]+(?:[\\/]|%5c)|file:(?:[\\/]|%2f)|\/(?:Users|home|tmp|var|private|etc)\/)/i;
const credentials = /\b(?:api[_-]?key|authorization|password|cookie|access[_-]?token)\s*["']?\s*[:=]/i;

export function createRedactor(secretValues: readonly string[]) {
  const sensitive = (text: string) => envFile.test(text) || localPath.test(text) ||
    secretValues.some((secret) => secret && text.includes(secret)) || scanContentForSecrets('public-payload', text).length > 0;
  return {
    text: (text: string) => sensitive(text) || credentials.test(text) ? '[REDACTED]' : publicText(text),
    unsafeReplay: sensitive,
  };
}

export class PublicDto {
  constructor(private readonly assets: AssetService, private readonly clean: (text: string) => string) {}

  run({ entry, record }: IndexedRun): WebRunDetail {
    const { schemaVersion, runId, caseId, attempt, mode, target, startedAt, durationMs, execution, output, judge } = record;
    const assessment = entry.assessments.get(runId);
    const judgeRevision = assessment?.judgeRevision ?? 1;
    const review = entry.reviews.get(runId);
    const reviewOutdated = !!review && judgeRevision > review.judgeRevision;
    const decision = reviewOutdated ? undefined : review?.decision;
    const base = '/api/v1/runs/' + runId;
    const assets = Object.fromEntries(assetKinds.flatMap((kind) =>
      this.assets.resolveRunAsset({ entry, record }, kind) ? [[kind + 'Url', base + '/assets/' + kind]] : []));
    const optional = (text: string | null | undefined) => typeof text === 'string' ? this.clean(text) : text;
    const marketing = assessment?.marketing;
    return WebRunDetailSchema.parse({
      record: {
        schemaVersion, runId, caseId, attempt, mode, target, startedAt, durationMs, judgeRevision,
        input: { prompt: this.clean(record.input.prompt) },
        execution: { ...execution, errorCode: optional(execution.errorCode), message: optional(execution.message) },
        output: { image: output.image && { captureMethod: output.image.captureMethod } },
        judge: {
          ...judge, model: this.clean(judge.model), rubricVersion: this.clean(judge.rubricVersion),
          summary: optional(judge.summary), errorCode: optional(judge.errorCode),
          defects: judge.defects.map(({ type, evidence }) => ({ type, evidence: this.clean(evidence) })),
        },
      },
      assets, replayUrl: this.assets.replayPath({ entry, record }) && base + '/replay',
      humanReview: review && { ...review, note: this.clean(review.note) },
      marketing: marketing && {
        ...marketing, rationale: this.clean(marketing.rationale), suggestion: optional(marketing.suggestion),
        rubricVersion: this.clean(marketing.rubricVersion),
      },
      reviewOutdated,
      effectiveVerdict: decision === 'CONFIRMED_BAD' ? 'BAD' : decision === 'OVERRIDDEN_PASS' ? 'PASS' : judge.verdict,
    });
  }

  batch(entry: IndexedBatch): BatchDetail {
    const { batch: { batchId, mode, target, createdAt }, job } = entry;
    const records = entry.batch.records.map((record) => this.run({ entry, record }));
    return BatchDetailSchema.parse({
      batchId, mode, target, createdAt, records, metrics: summarizeRuns(records).metrics,
      sourceBatchId: job?.parentBatchId && safeId(job.parentBatchId) && this.clean(job.parentBatchId) === job.parentBatchId ? job.parentBatchId : undefined,
      sourceRunId: job?.parentRunId && safeId(job.parentRunId) && this.clean(job.parentRunId) === job.parentRunId ? job.parentRunId : undefined,
    });
  }
}

export function summarizeBatch({ records: _records, ...summary }: BatchDetail) {
  return BatchSummarySchema.parse(summary);
}

export function matchesBatch(batch: BatchDetail, { mode, range, pending, defect }: BatchQuery) {
  const days = range === '7d' ? 7 : range === '30d' ? 30 : Infinity;
  return (!mode || batch.mode === mode) && Date.parse(batch.createdAt) >= Date.now() - days * 86400000 &&
    (!pending || batch.records.some(isPending)) &&
    (!defect || batch.records.some(({ record }) => record.judge.defects.some(({ type }) => type === defect)));
}

export function overview(batches: BatchDetail[]) {
  return OverviewSchema.parse({
    ...summarizeRuns(batches.flatMap(({ records }) => records)),
    trend: batches.map(({ batchId, mode, createdAt, metrics }) => ({ batchId, mode, createdAt, metrics })).reverse(),
    recentBatches: batches.slice(0, 10).map(summarizeBatch),
  });
}
