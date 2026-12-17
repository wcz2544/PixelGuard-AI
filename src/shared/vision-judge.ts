import { z } from 'zod';
import { DefectSchema, ScoresSchema, computeVerdict } from '../contracts.js';
import { marketingRubricVersion, MarketingAssessmentSchema } from './marketing.js';

const ModelMarketingSchema = MarketingAssessmentSchema.omit({ rubricVersion: true }).extend({
  rationale: z.string().trim().min(1), suggestion: z.string().trim().min(1).optional(),
});
const marketingRubric = '另在同一个 JSON 对象中给出 marketing 字段，包含 score（1 至 5 的整数）、rationale（中文理由）及可选 suggestion（中文建议）。独立评估商品辨识、卖点表达和投放适用性，营销分不得影响上述五维评分。';

const ModelJudgmentSchema = z.object({
  scores: ScoresSchema,
  defects: z.array(DefectSchema),
  summary: z.string().trim().min(1),
  marketing: z.unknown().optional(),
});
const CompletionSchema = z.object({
  choices: z.tuple([z.object({ message: z.object({ content: z.string() }) })], z.unknown()),
});

const rubric = `你是商品图质量裁判。对照提示词、商品原图（如提供）、参考场景图（如提供）和生成图进行检查。
分别给五个维度打 1 至 5 的整数分。1 表示严重错误，2 表示明显缺陷，3 表示需要人工复核，4 表示基本符合，5 表示完全符合。
- adherence（提示遵循）：提示词要求及必要元素是否满足。
- fidelity（主体保真）：商品身份、外观和关键细节是否保留。
- structure（结构合理）：商品形态、比例及布局是否合理，有无多余或变形部件。
- visual（视觉质量）：画面是否清晰，有无伪影、破损边缘或文字乱码。
- coherence（场景协调）：场景、光照和各元素是否协调，有参考图时检查场景风格。
只输出 JSON 对象，包含 scores（上述五个字段）、defects（无缺陷时为空数组）和 summary（简短中文总结）。
每条缺陷包含 type 和中文 evidence，证据应描述可在图中核查的现象。
type 仅可取 ${DefectSchema.shape.type.options.join('、')}。`;

export type UserContent = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export const visionRubricVersion = '1.0';

export function visionRequest(model: string, content: UserContent[], includeMarketing: boolean) {
  return {
    model, temperature: 0, enable_thinking: false, response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: includeMarketing ? rubric + '\n' + marketingRubric : rubric },
      { role: 'user', content },
    ],
  };
}

export function parseVisionCompletion(responseText: string, includeMarketing: boolean, redact: (text: string) => string) {
  const completion = CompletionSchema.parse(JSON.parse(responseText));
  const raw = completion.choices[0].message.content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw);
  const { scores, defects, summary, marketing } = ModelJudgmentSchema.parse(JSON.parse(fenced?.[1] ?? raw));
  const auxiliary = includeMarketing ? ModelMarketingSchema.safeParse(marketing) : undefined;
  return {
    scores, verdict: computeVerdict(scores),
    defects: defects.map(({ type, evidence }) => ({ type, evidence: redact(evidence) })),
    summary: redact(summary),
    ...(auxiliary?.success && { marketing: {
      score: auxiliary.data.score, rationale: redact(auxiliary.data.rationale),
      suggestion: auxiliary.data.suggestion && redact(auxiliary.data.suggestion),
      rubricVersion: marketingRubricVersion,
    } }),
  };
}
