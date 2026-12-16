import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import type { RunBatch, RunRecord } from '../contracts.js';
import { MarketingAssessmentSchema } from '../shared/marketing.js';
import type { MarketingAssessment } from '../shared/marketing.js';
import { readSidecar, writeSidecar } from './sidecar.js';

const AssessmentSchema = z.strictObject({
  runId: z.string().min(1), judgeRevision: z.int().positive(), marketing: MarketingAssessmentSchema.optional(),
});
const AssessmentsSchema = z.strictObject({
  schemaVersion: z.literal('1.0.0'),
  assessments: z.array(AssessmentSchema),
  pending: z.array(z.strictObject({ assessment: AssessmentSchema, judgeDigest: z.string() })).optional(),
});
export type Assessment = z.infer<typeof AssessmentSchema>;
const digest = ({ judge }: RunRecord) => createHash('sha256').update(JSON.stringify(judge)).digest('hex');

async function assessmentHistory(batchDir: string, batch: RunBatch) {
  const sidecar = await readSidecar(join(batchDir, 'assessments.json'), AssessmentsSchema);
  const history = [...(sidecar?.assessments ?? [])];
  // A restart between the two renames can recover the revision from the judgment actually on disk.
  for (const { assessment, judgeDigest } of sidecar?.pending ?? []) {
    const record = batch.records.find(({ runId }) => runId === assessment.runId);
    if (record && digest(record) === judgeDigest) history.push(assessment);
  }
  return history;
}

function latestAssessments(history: Assessment[]) {
  const assessments = new Map<string, Assessment>();
  for (const assessment of history) {
    if (assessment.judgeRevision > (assessments.get(assessment.runId)?.judgeRevision ?? 0)) {
      assessments.set(assessment.runId, assessment);
    }
  }
  return assessments;
}

export async function loadAssessments(batchDir: string, batch: RunBatch) {
  return latestAssessments(await assessmentHistory(batchDir, batch));
}

export async function prepareAssessments(batchDir: string, before: RunBatch, changed: RunRecord[],
  marketing: ReadonlyMap<string, MarketingAssessment> = new Map()) {
  const path = join(batchDir, 'assessments.json');
  const history = await assessmentHistory(batchDir, before);
  const assessments = latestAssessments(history);
  const pending = changed.map((record) => ({
    judgeDigest: digest(record),
    assessment: {
      runId: record.runId,
      judgeRevision: before.records.some(({ runId }) => runId === record.runId)
        ? (assessments.get(record.runId)?.judgeRevision ?? 1) + 1 : 1,
      marketing: marketing.get(record.runId) ?? assessments.get(record.runId)?.marketing,
    },
  }));
  await writeSidecar(path, AssessmentsSchema.parse({ schemaVersion: '1.0.0', assessments: history, pending }));
  return async () => {
    const records = [...history, ...pending.map(({ assessment }) => assessment)];
    await writeSidecar(path, AssessmentsSchema.parse({ schemaVersion: '1.0.0', assessments: records }));
  };
}
