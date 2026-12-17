import type { QualityVerdict, RunRecord, TestCase } from '../src/contracts.js';
import { extendedReplay } from './extended-replay.js';

export type LabFault = 'layout_shift' | 'bad_anatomy' | 'timeout' | 'prompt_block' | 'text_corruption' | 'hand_deformation';

export type LabScenario = keyof typeof extendedReplay;

interface LabCase extends TestCase {
  target: 'lab';
  fault?: LabFault;
  inputAssetFile: string;
  expectedExecutionStatus: RunRecord['execution']['status'];
  expectedVerdict: QualityVerdict;
}

const productPrompt = '把红色陶瓷杯放在暖色木桌上，背景使用浅蓝色，保留单侧杯柄和清晰标贴。';

export const labCases: readonly LabCase[] = ([
  { caseId: 'LAB-01', expectedExecutionStatus: 'SUCCESS', expectedVerdict: 'PASS' },
  { caseId: 'LAB-02', fault: 'layout_shift', expectedExecutionStatus: 'SUCCESS', expectedVerdict: 'PASS' },
  { caseId: 'LAB-03', fault: 'bad_anatomy', expectedExecutionStatus: 'SUCCESS', expectedVerdict: 'BAD' },
  { caseId: 'LAB-04', fault: 'timeout', expectedExecutionStatus: 'TIMEOUT', expectedVerdict: 'UNJUDGED' },
  { caseId: 'LAB-05', fault: 'prompt_block', expectedExecutionStatus: 'BLOCKED', expectedVerdict: 'UNJUDGED' },
] satisfies Omit<LabCase, 'target' | 'input' | 'inputAssetFile'>[]).map((testCase) => ({
  ...testCase,
  target: 'lab',
  inputAssetFile: 'input.png',
  input: { prompt: productPrompt, imagePath: 'images/' + testCase.caseId + '-input.png' },
}));

interface ExtendedLabCase extends LabCase {
  scenario: LabScenario;
  expectedVerdict: Exclude<QualityVerdict, 'UNJUDGED'>;
}

export const extendedLabCases: readonly ExtendedLabCase[] = ([
  { caseId: 'LAB-06', fault: 'text_corruption', scenario: 'text_corruption', expectedVerdict: 'BAD', inputAssetFile: 'skincare-input.png',
    prompt: '将澄露舒缓保湿精华液置于梳妆台上，保留品牌、敏感肌适用和净含量 30 mL，瓶身文字须清晰可辨。' },
  { caseId: 'LAB-07', fault: 'hand_deformation', scenario: 'hand_deformation', expectedVerdict: 'BAD', inputAssetFile: 'hand-input.png',
    prompt: '生成成年人物单手自然握持青柠气泡水的近景，保留 330 mL 标贴，手指数量、关节及遮挡关系应合理。' },
  { caseId: 'LAB-08', scenario: 'thermos_color_drift', expectedVerdict: 'BAD', inputAssetFile: 'thermos-input.png',
    prompt: '将哑光墨绿色不锈钢保温杯置于户外露营木桌上，背景为柔和林间晨光，保留黑色顶部提环盖与杯身 FOREST 500ML 白色丝印。' },
  { caseId: 'LAB-09', scenario: 'glass_cup_artifact', expectedVerdict: 'BAD', inputAssetFile: 'glass-cup-input.png',
    prompt: '将双层透明玻璃冰拿铁杯放在窗边原木咖啡桌上，保留通透玻璃杯壁、冰块、咖啡奶液分层与清晰接触阴影。' },
  { caseId: 'LAB-10', scenario: 'cream_mug_good', expectedVerdict: 'PASS', inputAssetFile: 'cream-mug-input.png',
    prompt: '将奶白色哑光金边马克杯放在暖阳原木咖啡桌上，配柔和斜射窗影与自然接触投影，完整保留单侧杯耳、金边与 NORDIC 320ML 标贴。' },
  { caseId: 'LAB-11', scenario: 'teacup_warp', expectedVerdict: 'BAD', inputAssetFile: 'teacup-input.png',
    prompt: '将淡青釉面带盖品茗杯置于中式胡桃木茶席上，保持圆润杯身比例、单颗杯盖顶珠与杯底圈足完整。' },
  { caseId: 'LAB-12', scenario: 'headphone_broken', expectedVerdict: 'BAD', inputAssetFile: 'headphone-input.png',
    prompt: '将银黑金属无线降噪头戴耳机陈列在极简浅灰工作台面上，保留左右对称耳罩、金属伸缩转轴与右侧实体控制按键。' },
  { caseId: 'LAB-13', scenario: 'perfume_good', expectedVerdict: 'PASS', inputAssetFile: 'perfume-input.png',
    prompt: '将琥珀金方形玻璃淡香水瓶放在浅米色大理石台面上，搭配柔焦植物影与自然透光投影，保留黑色方盖与 LUMIERE 50 mL 标贴。' },
  { caseId: 'LAB-14', scenario: 'sneaker_prompt_mismatch', expectedVerdict: 'BAD', inputAssetFile: 'sneaker-input.png',
    prompt: '将白灰橙撞色复古慢跑鞋放在阳光明媚的红色户外塑胶跑道上，保留橙色侧翼拼片、清晰鞋带孔与中底缓震纹路。' },
  { caseId: 'LAB-15', scenario: 'watch_glare_review', expectedVerdict: 'REVIEW', inputAssetFile: 'watch-input.png',
    prompt: '将银壳黑盘机械腕表陈列在深灰岩板轻奢展示台上，保持深棕皮表带、12/3/6/9 刻度与指针清晰锐利。' },
] satisfies (Pick<ExtendedLabCase, 'caseId' | 'fault' | 'scenario' | 'expectedVerdict' | 'inputAssetFile'> & { prompt: string })[])
.map(({ prompt, ...item }) => ({
  ...item, target: 'lab', expectedExecutionStatus: 'SUCCESS',
  input: { prompt, imagePath: 'images/' + item.caseId + '-input.png' },
}));

export const allLabCases: readonly (LabCase & { scenario?: LabScenario })[] = [...labCases, ...extendedLabCases];
export const labInputFiles = [...new Set(allLabCases.map(({ inputAssetFile }) => inputAssetFile))];
export const labOutputFiles = ['good.png', 'bad-anatomy.png', ...Object.values(extendedReplay).map(({ file }) => file)];
export const labAssetFiles = [...labInputFiles, ...labOutputFiles, 'ref-scene.png'];
