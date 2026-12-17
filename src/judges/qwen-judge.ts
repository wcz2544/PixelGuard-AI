import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { Config } from '../config.js';
import type { ImageJudge, JudgeInput, JudgeResult, VlmJudgeResult } from '../contracts.js';
import { parseVisionCompletion, visionRequest, visionRubricVersion, type UserContent } from '../shared/vision-judge.js';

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
        body: JSON.stringify(visionRequest(vlmJudgeModel, content, includeMarketing)),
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
      return {
        ...this.skipped(), status: 'SUCCESS',
        ...parseVisionCompletion(responseText, includeMarketing, (text) => this.redact(text)),
      };
    } catch {
      return this.failed('JUDGE_INVALID_JSON');
    }
  }

  skipped(): VlmJudgeResult {
    return {
      source: 'live', model: this.redact(this.config.vlmJudgeModel), rubricVersion: visionRubricVersion,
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
