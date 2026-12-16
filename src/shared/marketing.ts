import { z } from 'zod';

export const marketingRubricVersion = 'marketing-1.0';
export const MarketingAssessmentSchema = z.strictObject({
  score: z.int().min(1).max(5), rationale: z.string(),
  suggestion: z.string().optional(), rubricVersion: z.string().min(1),
});
export type MarketingAssessment = z.infer<typeof MarketingAssessmentSchema>;
