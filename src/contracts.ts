import { z } from 'zod';
import type { MarketingAssessment } from './shared/marketing.js';

export const SCHEMA_VERSION = '1.0.0';

export const ModeSchema = z.enum(['demo', 'lab', 'real']);
export const TargetSchema = z.enum(['meitu', 'lab']);
export const ExecutionStatusSchema = z.enum(['SUCCESS', 'FAILED', 'TIMEOUT', 'BLOCKED', 'SKIPPED']);
export const JudgeStatusSchema = z.enum(['SUCCESS', 'FAILED', 'SKIPPED']);
export const QualityVerdictSchema = z.enum(['PASS', 'BAD', 'REVIEW', 'UNJUDGED']);
export const JudgeSourceSchema = z.enum(['live', 'replay']);
export const CaptureMethodSchema = z.enum([
  'download', 'element_screenshot', 'canvas_screenshot', 'lab_asset',
]);
export const DefectTypeSchema = z.enum([
  'PROMPT_MISMATCH', 'SUBJECT_DRIFT', 'STRUCTURE_ERROR', 'VISUAL_ARTIFACT',
  'COHERENCE_ERROR', 'TEXT_ERROR', 'OTHER',
]);

const ScoreSchema = z.int().min(1).max(5);

export const ScoresSchema = z.strictObject({
  adherence: ScoreSchema,
  fidelity: ScoreSchema,
  structure: ScoreSchema,
  visual: ScoreSchema,
  coherence: ScoreSchema,
});

export const DefectSchema = z.strictObject({
  type: DefectTypeSchema,
  evidence: z.string().min(1),
});

export type Mode = z.infer<typeof ModeSchema>;
export type Target = z.infer<typeof TargetSchema>;
export type QualityScores = z.infer<typeof ScoresSchema>;
export type QualityVerdict = z.infer<typeof QualityVerdictSchema>;

export function computeVerdict(scores: QualityScores): 'PASS' | 'BAD' | 'REVIEW' {
  const minimum = Math.min(
    scores.adherence, scores.fidelity, scores.structure, scores.visual, scores.coherence,
  );
  if (minimum <= 2) return 'BAD';
  if (minimum === 3) return 'REVIEW';
  return 'PASS';
}

export const VlmJudgeResultSchema = z.strictObject({
  source: JudgeSourceSchema,
  model: z.string().min(1),
  rubricVersion: z.string().min(1),
  status: JudgeStatusSchema,
  scores: ScoresSchema.nullable(),
  verdict: QualityVerdictSchema,
  defects: z.array(DefectSchema),
  summary: z.string().optional(),
  errorCode: z.string().min(1).nullable().optional(),
});

const RunInputSchema = z.strictObject({
  prompt: z.string().min(1),
  imagePath: z.string().min(1).optional(),
  referenceImagePath: z.string().min(1).optional(),
});

const ExecutionSchema = z.strictObject({
  status: ExecutionStatusSchema,
  generationMs: z.int().nonnegative().optional(),
  locator: z.enum(['playwright', 'midscene']).optional(),
  fallbackUsed: z.boolean().optional(),
  errorCode: z.string().min(1).nullable().optional(),
  message: z.string().optional(),
});

const OutputImageSchema = z.strictObject({
  path: z.string().min(1),
  captureMethod: CaptureMethodSchema,
});

const RunOutputSchema = z.strictObject({
  image: OutputImageSchema.nullable(),
});

export const RunRecordSchema = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  runId: z.string().min(1),
  caseId: z.string().min(1),
  attempt: z.int().positive(),
  mode: ModeSchema,
  target: TargetSchema,
  startedAt: z.iso.datetime({ offset: true }),
  durationMs: z.int().nonnegative(),
  input: RunInputSchema,
  execution: ExecutionSchema,
  output: RunOutputSchema,
  judge: VlmJudgeResultSchema,
  midsceneReportPath: z.string().min(1).optional(),
}).superRefine(({ execution, output, judge }, context) => {
  const addIssue = (path: string[], message: string) => {
    context.addIssue({ code: 'custom', path, message });
  };

  // 执行未成功时，结果图和质量判定都不存在。
  if (execution.status !== 'SUCCESS') {
    if (judge.status !== 'SKIPPED') {
      addIssue(['judge', 'status'], '执行未成功时，裁判必须跳过。');
    }
    if (output.image !== null) {
      addIssue(['output', 'image'], '执行未成功时，输出图像必须为 null。');
    }
  }

  if (judge.status === 'SUCCESS') {
    if (judge.scores === null) {
      addIssue(['judge', 'scores'], '裁判成功时必须提供五维分数。');
    } else if (judge.verdict !== computeVerdict(judge.scores)) {
      addIssue(['judge', 'verdict'], '质量结论必须符合最低维度分数。');
    }
  } else {
    if (judge.scores !== null) {
      addIssue(['judge', 'scores'], '裁判未成功时，分数必须为 null。');
    }
    if (judge.verdict !== 'UNJUDGED') {
      addIssue(['judge', 'verdict'], '裁判未成功时，质量结论必须为 UNJUDGED。');
    }
  }
});

export const RunBatchSchema = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  batchId: z.string().min(1),
  mode: ModeSchema,
  target: TargetSchema,
  createdAt: z.iso.datetime({ offset: true }),
  records: z.array(RunRecordSchema),
});

export type VlmJudgeResult = z.infer<typeof VlmJudgeResultSchema>;
export type RunRecord = z.infer<typeof RunRecordSchema>;
export type RunBatch = z.infer<typeof RunBatchSchema>;

export interface TestCase {
  caseId: RunRecord['caseId'];
  target: Target;
  input: RunRecord['input'];
}

export type ExecutionResult = Pick<RunRecord, 'durationMs' | 'execution' | 'output' | 'midsceneReportPath'>;

export interface JudgeInput {
  input: RunRecord['input'];
  image: NonNullable<RunRecord['output']['image']>;
  includeMarketing?: boolean;
}

export interface TargetAdapter {
  readonly target: Target;
  execute(testCase: TestCase): Promise<ExecutionResult>;
}

export type JudgeResult = VlmJudgeResult & { marketing?: MarketingAssessment };

export interface ImageJudge {
  judge(input: JudgeInput): Promise<JudgeResult>;
}

export interface RunStore {
  save(batch: RunBatch): Promise<void>;
  load(batchId: RunBatch['batchId']): Promise<RunBatch>;
}

export interface Reporter {
  render(batch: RunBatch): Promise<string>;
}
