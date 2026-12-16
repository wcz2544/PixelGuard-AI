import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extendedReplay } from '../../cases/extended-replay.js';
import { marketingRubricVersion } from '../shared/marketing.js';
import { VlmJudgeResultSchema, computeVerdict } from '../contracts.js';
import type { ImageJudge, JudgeInput, JudgeResult, QualityScores, VlmJudgeResult } from '../contracts.js';

const replay = { source: 'replay', model: 'offline-replay-v1', rubricVersion: '1.0' } as const;
const goodScores: QualityScores = { adherence: 5, fidelity: 5, structure: 5, visual: 4, coherence: 5 };
const badScores: QualityScores = { adherence: 2, fidelity: 2, structure: 1, visual: 2, coherence: 2 };
const assetsDir = fileURLToPath(new URL('../../lab/assets/', import.meta.url));

export class ReplayJudge implements ImageJudge {
  constructor(private readonly batchDir: string) {}

  async judge({ image, includeMarketing = false }: JudgeInput): Promise<JudgeResult> {
    if (!/^images\/[A-Za-z0-9_-]+\.png$/.test(image.path)) {
      throw new Error('回放裁判只读取当前批次 images 目录内的 PNG。');
    }
    // 依据捕获文件的内容识别样本，回放结果不依赖用例编号或预期字段。
    const samples = Object.values(extendedReplay);
    const [captured, good, bad, ...extended] = await Promise.all([
      readFile(join(this.batchDir, image.path)),
      readFile(join(assetsDir, 'good.png')),
      readFile(join(assetsDir, 'bad-anatomy.png')),
      ...samples.map(({ file }) => readFile(join(assetsDir, file))),
    ]);
    const sample = samples[extended.findIndex((bytes) => captured.equals(bytes))];
    if (sample) {
      const { scores, defects, summary, marketing } = sample;
      return {
        ...VlmJudgeResultSchema.parse({ ...replay, status: 'SUCCESS', scores, verdict: computeVerdict(scores), defects, summary }),
        ...(includeMarketing && { marketing }),
      };
    }
    if (!captured.equals(good) && !captured.equals(bad)) {
      return VlmJudgeResultSchema.parse({
        ...replay, status: 'FAILED', scores: null, verdict: 'UNJUDGED', defects: [],
        errorCode: 'UNKNOWN_REPLAY_SAMPLE', summary: '成图未匹配到预置回放样本。',
      });
    }
    const defective = captured.equals(bad);
    const scores = defective ? badScores : goodScores;
    const judgment = VlmJudgeResultSchema.parse({
      ...replay, status: 'SUCCESS', scores, verdict: computeVerdict(scores),
      defects: defective ? [
        { type: 'STRUCTURE_ERROR', evidence: '杯身两侧各出现一只扭成波浪形的杯柄，原图只有右侧单柄。' },
        { type: 'SUBJECT_DRIFT', evidence: '杯身的矩形 CERAMIC / 250 ML 标贴歪斜，字样变成断笔和乱码。' },
        { type: 'VISUAL_ARTIFACT', evidence: '杯口和杯身边缘被不连续的浅粉及深红色块覆盖。' },
      ] : [],
      summary: defective ? '双侧杯柄变形，商品标贴和轮廓受损。' : '杯身、单侧手柄及标贴完整，桌面和背景符合提示词。',
    });
    return includeMarketing ? { ...judgment, marketing: {
      score: defective ? 2 : 4, rubricVersion: marketingRubricVersion,
      rationale: defective ? '多余杯柄和破损标贴影响购买判断。' : '杯身辨识度高，暖色桌面便于展示商品。',
      suggestion: defective ? '保留单侧杯柄和清晰标签。' : '为促销文案预留少量背景空间。',
    } } : judgment;
  }

  skipped(): VlmJudgeResult {
    return VlmJudgeResultSchema.parse({
      ...replay, status: 'SKIPPED', scores: null, verdict: 'UNJUDGED', defects: [],
    });
  }
}
