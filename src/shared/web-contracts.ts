import { z } from 'zod';
import {
  CaptureMethodSchema, DefectTypeSchema, ExecutionStatusSchema, ModeSchema,
  QualityVerdictSchema, RunRecordSchema, ScoresSchema, TargetSchema, VlmJudgeResultSchema,
} from '../contracts.js';
import { MarketingAssessmentSchema } from './marketing.js';

export { MarketingAssessmentSchema } from './marketing.js';

const id = z.string().min(1);
const timestamp = z.iso.datetime({ offset: true });
const count = z.int().nonnegative();
const revision = z.int().positive();
const rate = z.number().min(0).max(1).nullable();
const url = z.string().refine((value) => /^\/(?![\/\\])[^\\\s]*$/.test(value) || /^https?:\/\/[^\s]+$/i.test(value), '需要浏览器资源 URL');

export const ReviewDecisionSchema = z.enum(['CONFIRMED_BAD', 'OVERRIDDEN_PASS', 'PENDING']);
export const HumanReviewSchema = z.strictObject({
  runId: id, decision: ReviewDecisionSchema, note: z.string().max(2000),
  reviewedAt: timestamp, revision, judgeRevision: revision,
});
export const PublicRunRecordSchema = z.strictObject({
  schemaVersion: RunRecordSchema.shape.schemaVersion,
  runId: id, caseId: id, attempt: revision, mode: ModeSchema, target: TargetSchema,
  startedAt: timestamp, durationMs: count, judgeRevision: revision,
  input: z.strictObject({ prompt: z.string() }),
  execution: RunRecordSchema.shape.execution,
  output: z.strictObject({ image: z.strictObject({ captureMethod: CaptureMethodSchema }).nullable() }),
  judge: VlmJudgeResultSchema,
});
export const ReplayStepSchema = z.strictObject({
  elapsedMs: count, action: z.string(), detail: z.string(),
  state: z.enum(['miss', 'recover', 'complete']),
});
export const WebRunDetailSchema = z.strictObject({
  record: PublicRunRecordSchema,
  assets: z.strictObject({ inputUrl: url.optional(), referenceUrl: url.optional(), outputUrl: url.optional() }),
  replayUrl: url.optional(), replaySteps: z.array(ReplayStepSchema).optional(),
  humanReview: HumanReviewSchema.optional(), marketing: MarketingAssessmentSchema.optional(),
  effectiveVerdict: QualityVerdictSchema, reviewOutdated: z.boolean(),
});
export const MetricTotalsSchema = z.strictObject({
  totalCases: count, executionSuccessCount: count, executionSuccessRate: rate,
  judgedCount: count, badCount: count, badRate: rate, pendingCount: count,
});
export const BatchSummarySchema = z.strictObject({
  batchId: id, mode: ModeSchema, target: TargetSchema, createdAt: timestamp,
  metrics: MetricTotalsSchema, sourceBatchId: id.optional(), sourceRunId: id.optional(),
});
export const BatchDetailSchema = BatchSummarySchema.extend({ records: z.array(WebRunDetailSchema) });
export const TrendPointSchema = BatchSummarySchema.pick({ batchId: true, mode: true, createdAt: true, metrics: true });
export const OverviewSchema = z.strictObject({
  metrics: MetricTotalsSchema, trend: z.array(TrendPointSchema),
  averages: z.array(z.strictObject({ key: z.enum(ScoresSchema.keyof().options), score: z.number().min(1).max(5) })).nullable(),
  defects: z.array(z.strictObject({ type: DefectTypeSchema, count })),
  recentBatches: z.array(BatchSummarySchema),
});
export const CaseSummarySchema = z.strictObject({
  caseId: id, target: TargetSchema, name: z.string(), tags: z.array(z.string()), checkpoints: z.array(z.string()),
  prompt: z.string(), fault: z.string().optional(), reserved: z.boolean(),
  inputUrl: url, referenceUrl: url.optional(), outputUrl: url.optional(), metrics: MetricTotalsSchema,
  recentRuns: z.array(z.strictObject({
    batchId: id, runId: id, startedAt: timestamp, execution: ExecutionStatusSchema, verdict: QualityVerdictSchema,
  })),
});

export const JobStatusSchema = z.enum([
  'IDLE', 'STARTING', 'RUNNING', 'FINALIZING', 'COMPLETED', 'FAILED', 'STOPPED', 'RECOVERY_REQUIRED',
]);
export const JobEventTypeSchema = z.enum([
  'job.started', 'case.started', 'execution.started', 'execution.fallback', 'execution.completed',
  'judge.started', 'judge.completed', 'case.completed', 'job.completed', 'job.failed', 'job.stopped',
]);
export const JobStageSchema = z.enum(['waiting', 'automation', 'generation', 'capture', 'judge', 'save']);
export const JobSnapshotSchema = z.strictObject({
  jobId: id, mode: ModeSchema, status: JobStatusSchema, startedAt: timestamp,
  batchId: id.optional(), sourceBatchId: id.optional(), sourceRunId: id.optional(),
  stopRequested: z.boolean(), stage: JobStageSchema, currentCaseId: id.optional(),
  completed: count, cases: z.array(z.strictObject({
    caseId: id, status: z.enum(['QUEUED', 'RUNNING', 'COMPLETED', 'SKIPPED']),
    execution: ExecutionStatusSchema.optional(), verdict: QualityVerdictSchema.optional(),
  })),
});
export const JobEventSchema = z.strictObject({
  sequence: revision, type: JobEventTypeSchema, timestamp, caseId: id.optional(),
  message: z.string(), snapshot: JobSnapshotSchema,
});

export const StartJobRequestSchema = z.strictObject({
  mode: ModeSchema, caseIds: z.array(id).min(1).refine((ids) => new Set(ids).size === ids.length),
  includeMarketing: z.boolean().optional(),
  marketing: z.boolean().optional(),
});
export const ReviewRequestSchema = HumanReviewSchema.pick({ runId: true, decision: true, note: true, judgeRevision: true })
  .extend({ expectedRevision: count });
export const RetryRequestSchema = z.strictObject({ batchId: id, runId: id, includeMarketing: z.boolean().optional(), marketing: z.boolean().optional() });
export const RejudgeRequestSchema = z.strictObject({
  runId: id, judgeRevision: revision, judgeMode: z.enum(['replay', 'live']).optional(),
});
export const OverviewQuerySchema = z.strictObject({
  range: z.enum(['7d', '30d', 'all']).optional(), mode: ModeSchema.optional(),
});
export const BatchQuerySchema = OverviewQuerySchema.extend({
  pending: z.boolean().optional(), defect: DefectTypeSchema.optional(),
});

export type HumanReview = z.infer<typeof HumanReviewSchema>;
export type MarketingAssessment = z.infer<typeof MarketingAssessmentSchema>;
export type PublicRunRecord = z.infer<typeof PublicRunRecordSchema>;
export type WebRunDetail = z.infer<typeof WebRunDetailSchema>;
export type BatchSummary = z.infer<typeof BatchSummarySchema>;
export type BatchDetail = z.infer<typeof BatchDetailSchema>;
export type TrendPoint = z.infer<typeof TrendPointSchema>;
export type Overview = z.infer<typeof OverviewSchema>;
export type CaseSummary = z.infer<typeof CaseSummarySchema>;
export type JobStatus = z.infer<typeof JobStatusSchema>;
export type JobEventType = z.infer<typeof JobEventTypeSchema>;
export type JobStage = z.infer<typeof JobStageSchema>;
export type JobSnapshot = z.infer<typeof JobSnapshotSchema>;
export type JobEvent = z.infer<typeof JobEventSchema>;
export type StartJobRequest = z.infer<typeof StartJobRequestSchema>;
export type ReviewRequest = z.infer<typeof ReviewRequestSchema>;
export type RetryRequest = z.infer<typeof RetryRequestSchema>;
export type RejudgeRequest = z.infer<typeof RejudgeRequestSchema>;
export type OverviewQuery = z.infer<typeof OverviewQuerySchema>;
export type BatchQuery = z.infer<typeof BatchQuerySchema>;
export type MetricTotals = z.infer<typeof MetricTotalsSchema>;

export interface ApiClient {
  getOverview(query?: OverviewQuery): Promise<Overview>;
  listBatches(query?: BatchQuery): Promise<BatchSummary[]>;
  getBatch(batchId: string): Promise<BatchDetail>;
  listCases(): Promise<CaseSummary[]>;
  startJob(request: StartJobRequest): Promise<JobSnapshot>;
  stopAfterCurrentCase(jobId: string): Promise<JobSnapshot>;
  getActiveJob(): Promise<JobSnapshot | null>;
  getJob(jobId: string): Promise<JobSnapshot>;
  /** Replay events after the supplied sequence, then deliver live events. Returns an unsubscribe function. */
  subscribeJob(jobId: string, onEvent: (event: JobEvent) => void, afterSequence?: number,
    onSnapshot?: (snapshot: JobSnapshot) => void): () => void;
  saveReview(request: ReviewRequest): Promise<WebRunDetail>;
  retryCase(request: RetryRequest): Promise<JobSnapshot>;
  rejudgeCase(request: RejudgeRequest): Promise<WebRunDetail>;
  getBugReport(runId: string): Promise<string>;
  refreshHistory?(): Promise<void>;
  getHealth?(): Promise<ServerHealth>;
  confirmRecovery?(jobId: string): Promise<void>;
  resetDemoData?(): Promise<void>;
}

export const ServerHealthSchema = z.strictObject({
  status: z.literal('ok'), modes: z.strictObject({ demo: z.boolean(), lab: z.boolean(), real: z.boolean() }),
  models: z.strictObject({ judge: z.string().optional(), vision: z.string().optional() }),
  sessionToken: z.string().min(1), activeJob: z.boolean(), historyIssues: count, recoveryRequired: z.boolean(),
  recovery: z.strictObject({ jobId: z.uuid(), startedAt: timestamp }).optional(),
});
export type ServerHealth = z.infer<typeof ServerHealthSchema>;
