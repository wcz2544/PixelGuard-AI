import { join } from 'node:path';
import { z } from 'zod';
import { JobStatusSchema } from '../shared/web-contracts.js';
import { readSidecar, writeSidecar } from './sidecar.js';

const JobSchema = z.strictObject({
  schemaVersion: z.literal('1.0.0'), jobId: z.uuid(), kind: z.enum(['run', 'retry']),
  parentBatchId: z.string().optional(), parentRunId: z.string().optional(),
  caseIds: z.array(z.string()), status: JobStatusSchema,
});
export type BatchJob = z.infer<typeof JobSchema>;

export function loadBatchJob(batchDir: string) {
  return readSidecar(join(batchDir, 'job.json'), JobSchema);
}

export function saveBatchJob(batchDir: string, job: BatchJob) {
  return writeSidecar(join(batchDir, 'job.json'), JobSchema.parse(job));
}
