import { join } from 'node:path';
import { z } from 'zod';
import { HumanReviewSchema } from '../shared/web-contracts.js';
import type { ReviewRequest } from '../shared/web-contracts.js';
import { readSidecar, RevisionConflict, writeSidecar } from './sidecar.js';

const ReviewsSchema = z.strictObject({ schemaVersion: z.literal('1.0.0'), reviews: z.array(HumanReviewSchema) });

export async function loadReviews(batchDir: string) {
  return (await readSidecar(join(batchDir, 'reviews.json'), ReviewsSchema))?.reviews ?? [];
}

/** The caller holds the write lock through both the revision check and the rename. */
export async function saveReview(batchDir: string, request: ReviewRequest, judgeRevision: number) {
  const reviews = await loadReviews(batchDir);
  const previous = reviews.findLast(({ runId }) => runId === request.runId);
  if (request.expectedRevision !== (previous?.revision ?? 0) || request.judgeRevision !== judgeRevision) {
    throw new RevisionConflict('复核或裁判版本已更新，请刷新后重试。');
  }
  const review = HumanReviewSchema.parse({
    runId: request.runId, decision: request.decision, note: request.note, judgeRevision,
    reviewedAt: new Date().toISOString(), revision: request.expectedRevision + 1,
  });
  await writeSidecar(join(batchDir, 'reviews.json'), ReviewsSchema.parse({
    schemaVersion: '1.0.0', reviews: [...reviews, review],
  }));
  return review;
}
