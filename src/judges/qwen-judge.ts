import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { Config } from '../config.js';
import { DefectSchema, ScoresSchema, computeVerdict } from '../contracts.js';
import type { ImageJudge, JudgeInput, JudgeResult, VlmJudgeResult } from '../contracts.js';

import { marketingRubricVersion, MarketingAssessmentSchema } from '../shared/marketing.js';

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

type UserContent = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export class QwenJudge implements ImageJudge {
  constructor(
    private readonly config: Config,
    private readonly batchDir: string,
    private readonly timeoutMs = 90_000,
  ) {}

  async judge({ input, image, includeMarketing = false }: JudgeInput): Promise<JudgeResult> {
    const { dashscopeApiKey, dashscopeBaseUrl, vlmJudgeModel } = this.config;
    if (!dashscopeApiKey) return this.failed('JUDGE_MISSING_API_KEY');

    const content: UserContent[] = [{ type: 'text', text: '生成提示词：' + input.prompt }];
    try {
      const batchDir = await realpath(this.batchDir);
      for (const [label, path] of [
        ['商品原图', input.imagePath], ['参考场景图', input.referenceImagePath], ['生成图', image.path],
      ] as const) {
        if (path === undefined) continue;
        const file = await realpath(resolve(batchDir, path));
        const fromBatch = relative(batchDir, file);
        // 重评使用已有批次内的素材，拒绝通过相对路径或链接读取批次外文件。
        if (!fromBatch || fromBatch === '..' || fromBatch.startsWith(`..${sep}`) || isAbsolute(fromBatch)) {
          return this.failed('JUDGE_IMAGE_READ_ERROR');
        }
        const data = await readFile(file);
        content.push({ type: 'text', text: label }, {
          type: 'image_url', image_url: { url: 'data:image/png;base64,' + data.toString('base64') },
        });
      }
    } catch {
      return this.failed('JUDGE_IMAGE_READ_ERROR');
    }

    const signal = AbortSignal.timeout(this.timeoutMs);
    let responseText: string;
    try {
      const endpoint = new URL(dashscopeBaseUrl);
      endpoint.pathname = endpoint.pathname.replace(/\/+$/, '') + '/chat/completions';
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + dashscopeApiKey, 'Content-Type': 'application/json' },
        redirect: 'manual',
        signal,
        body: JSON.stringify({
          model: vlmJudgeModel,
          temperature: 0,
          enable_thinking: false,
          response_format: { type: 'json_object' },
          messages: [{ role: 'system', content: includeMarketing ? rubric + '\n' + marketingRubric : rubric }, { role: 'user', content }],
        }),
      });
      if (!response.ok) {
        // HTTP 错误体可能包含请求头或内部诊断，只保留状态码。
        void response.body?.cancel().catch(() => {});
        return this.failed('JUDGE_HTTP_' + response.status);
      }
      responseText = await response.text();
    } catch {
      return this.failed(signal.aborted ? 'JUDGE_TIMEOUT' : 'JUDGE_NETWORK_ERROR');
    }

    try {
      const completion = CompletionSchema.parse(JSON.parse(responseText));
      const raw = completion.choices[0].message.content.trim();
      const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw);
      const { scores, defects, summary, marketing } = ModelJudgmentSchema.parse(JSON.parse(fenced?.[1] ?? raw));
      const auxiliary = includeMarketing ? ModelMarketingSchema.safeParse(marketing) : undefined;
      return {
        ...(auxiliary?.success && { marketing: {
          score: auxiliary.data.score, rationale: this.redact(auxiliary.data.rationale),
          suggestion: auxiliary.data.suggestion && this.redact(auxiliary.data.suggestion),
          rubricVersion: marketingRubricVersion,
        } }),
        ...this.skipped(), status: 'SUCCESS', scores, verdict: computeVerdict(scores),
        defects: defects.map(({ type, evidence }) => ({ type, evidence: this.redact(evidence) })),
        summary: this.redact(summary),
      };
    } catch {
      return this.failed('JUDGE_INVALID_JSON');
    }
  }

  skipped(): VlmJudgeResult {
    return {
      source: 'live', model: this.redact(this.config.vlmJudgeModel), rubricVersion: '1.0',
      status: 'SKIPPED', scores: null, verdict: 'UNJUDGED', defects: [],
    };
  }

  private failed(errorCode: string): VlmJudgeResult {
    return { ...this.skipped(), status: 'FAILED', errorCode };
  }

  private redact(text: string): string {
    for (const key of [this.config.dashscopeApiKey, this.config.midsceneModelApiKey]) {
      if (key && text.includes(key)) return '[REDACTED]';
    }
    return text;
  }
}
