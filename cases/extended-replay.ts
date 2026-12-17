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
  thermos_color_drift: {
    file: 'thermos-bad-color.png',
    scores: { adherence: 3, fidelity: 1, structure: 2, visual: 3, coherence: 4 },
    defects: [
      { type: 'SUBJECT_DRIFT', evidence: '杯身从哑光墨绿色变成荧光浅青蓝。' },
      { type: 'STRUCTURE_ERROR', evidence: '黑色杯盖上方的提环消失。' },
      { type: 'TEXT_ERROR', evidence: '白色丝印的容量从 500ML 变成有断笔的 350ML。' },
    ],
    summary: '露营背景符合要求，杯身颜色、提环和容量丝印发生明显变化。',
    marketing: { score: 2, rationale: '错色和错误容量会影响消费者核对商品。',
      suggestion: '复用墨绿杯身和黑色提环盖，保留原版丝印。', rubricVersion: marketingRubricVersion },
  },
  glass_cup_artifact: {
    file: 'glass-cup-bad.png',
    scores: { adherence: 3, fidelity: 2, structure: 3, visual: 1, coherence: 1 },
    defects: [
      { type: 'VISUAL_ARTIFACT', evidence: '双层透明杯壁变为浑浊灰白，冰块和咖啡奶液分层糊成一团。' },
      { type: 'COHERENCE_ERROR', evidence: '杯底与木桌之间缺少接触阴影，主体看起来悬空。' },
    ],
    summary: '玻璃和冰拿铁的透光细节丢失，杯底与桌面缺少接触感。',
    marketing: { score: 1, rationale: '玻璃材质和冰拿铁卖点难以辨认。',
      suggestion: '恢复玻璃透光、冰块与奶液分层，补齐接触阴影。', rubricVersion: marketingRubricVersion },
  },
  cream_mug_good: {
    file: 'cream-mug-good.png',
    scores: { adherence: 5, fidelity: 5, structure: 5, visual: 5, coherence: 5 },
    defects: [],
    summary: '奶白杯身、金边、单侧杯耳和 NORDIC 320ML 标贴完整，杯底与木桌衔接自然。',
    marketing: { score: 5, rationale: '主体保真，暖阳氛围自然，背景留白可用于投放文案。',
      suggestion: '保留当前构图和接触投影。', rubricVersion: marketingRubricVersion },
  },
  teacup_warp: {
    file: 'teacup-bad-warp.png',
    scores: { adherence: 3, fidelity: 2, structure: 1, visual: 3, coherence: 2 },
    defects: [
      { type: 'STRUCTURE_ERROR', evidence: '原本圆润的杯腹明显压扁变宽，杯盖从单顶珠变成双顶珠。' },
      { type: 'COHERENCE_ERROR', evidence: '深色木茶托的上缘切入杯底并遮断圈足。' },
    ],
    summary: '青瓷杯比例和盖珠数量发生变化，茶托与杯底有穿模。',
    marketing: { score: 2, rationale: '杯身轮廓和圈足异常，难以准确展示器型。',
      suggestion: '恢复杯身比例和单顶珠，修正茶托遮挡关系。', rubricVersion: marketingRubricVersion },
  },
  headphone_broken: {
    file: 'headphone-bad.png',
    scores: { adherence: 4, fidelity: 2, structure: 1, visual: 2, coherence: 4 },
    defects: [
      { type: 'STRUCTURE_ERROR', evidence: '右耳罩明显肿大并向外歪斜，右侧银色伸缩转轴断开错位。' },
      { type: 'SUBJECT_DRIFT', evidence: '原图右侧耳罩底部的实体控制按键消失。' },
    ],
    summary: '浅灰工作台符合提示词，右侧耳罩、伸缩转轴和实体按键受损。',
    marketing: { score: 2, rationale: '耳罩失衡且按键缺失，影响商品结构和功能展示。',
      suggestion: '恢复对称耳罩、连续转轴和右侧按键。', rubricVersion: marketingRubricVersion },
  },
  perfume_good: {
    file: 'perfume-good.png',
    scores: { adherence: 5, fidelity: 5, structure: 5, visual: 5, coherence: 5 },
    defects: [],
    summary: '方形琥珀玻璃、黑色方盖、银色颈环和 LUMIERE 50 mL 标贴完整，折射投影自然。',
    marketing: { score: 5, rationale: '大理石与柔焦植物影衬托琥珀玻璃，标签清晰且构图有留白。',
      suggestion: '保留瓶底折射光和背景留白。', rubricVersion: marketingRubricVersion },
  },
  sneaker_prompt_mismatch: {
    file: 'sneaker-bad-prompt.png',
    scores: { adherence: 1, fidelity: 2, structure: 3, visual: 2, coherence: 2 },
    defects: [
      { type: 'PROMPT_MISMATCH', evidence: '成图是阴冷青灰室内瓷砖，没有阳光下的红色户外塑胶跑道。' },
      { type: 'SUBJECT_DRIFT', evidence: '鞋侧橙色拼片变成暗紫红。' },
      { type: 'VISUAL_ARTIFACT', evidence: '原图整齐穿过鞋带孔的白鞋带在成图上糊成涂抹线条。' },
    ],
    summary: '跑道场景偏离提示词，侧翼配色和鞋带细节受损。',
    marketing: { score: 1, rationale: '实际配色与使用场景均无法通过成图准确传达。',
      suggestion: '恢复橙色拼片和清晰鞋带，并换回红色户外跑道。', rubricVersion: marketingRubricVersion },
  },
  watch_glare_review: {
    file: 'watch-review-glare.png',
    scores: { adherence: 4, fidelity: 3, structure: 5, visual: 3, coherence: 4 },
    defects: [
      { type: 'VISUAL_ARTIFACT', evidence: '表镜右上斜向冷白高光形成雾斑，轻微遮糊 12 和 3 点刻度，建议人工确认是否可投放。' },
    ],
    summary: '腕表结构、皮带与岩板构图完整，表镜反光对部分刻度的影响待复核。',
    marketing: { score: 3, rationale: '材质和构图适合展示，部分刻度的可读性仍需确认。',
      suggestion: '核对实际投放尺寸下 12 和 3 点刻度的清晰度。', rubricVersion: marketingRubricVersion },
  },
} satisfies Record<string, {
  file: string; scores: QualityScores; defects: VlmJudgeResult['defects']; summary: string; marketing: MarketingAssessment;
}>;
