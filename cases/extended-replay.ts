import type { VlmJudgeResult, QualityScores } from '../src/contracts.js';
import { marketingRubricVersion } from '../src/shared/marketing.js';
import type { MarketingAssessment } from '../src/shared/marketing.js';

export const extendedReplay = {
  text_corruption: {
    file: 'skincare-bad-text.png',
    scores: { adherence: 2, fidelity: 1, structure: 4, visual: 2, coherence: 4 },
    defects: [
      { type: 'TEXT_ERROR', evidence: '瓶身品牌由「澄露」变为「橙霧」并有断笔，底部适用说明的笔画彼此粘连。' },
      { type: 'SUBJECT_DRIFT', evidence: '原图净含量是 30 mL，成图瓶身标为 80 mL。' },
    ],
    summary: '护肤品包装文字损坏，品牌与净含量发生变化。',
    marketing: { score: 1, rationale: '标签品牌和净含量有误，消费者无法核对商品规格。',
      suggestion: '保留原标签图层并重新合成梳妆台场景。', rubricVersion: marketingRubricVersion },
  },
  hand_deformation: {
    file: 'hand-bad-fingers.png',
    scores: { adherence: 2, fidelity: 3, structure: 1, visual: 2, coherence: 2 },
    defects: [
      { type: 'STRUCTURE_ERROR', evidence: '瓶右侧可数出五根手指，左侧另有一根拇指，共六根。' },
      { type: 'VISUAL_ARTIFACT', evidence: '右侧扭曲的指尖与瓶身连接在一起，局部遮挡线和瓶缘消失。' },
    ],
    summary: '握持手部多出一指，指尖与瓶缘粘连。',
    marketing: { score: 2, rationale: '饮品标签尚可识别，变形的手部会分散对商品的注意力。',
      suggestion: '修复握持姿势和遮挡边界后再用于投放。', rubricVersion: marketingRubricVersion },
  },
} satisfies Record<string, {
  file: string; scores: QualityScores; defects: VlmJudgeResult['defects']; summary: string; marketing: MarketingAssessment;
}>;
