import type { QualityVerdict, RunRecord, TestCase } from '../src/contracts.js';

export type LabFault = 'layout_shift' | 'bad_anatomy' | 'timeout' | 'prompt_block' | 'text_corruption' | 'hand_deformation';

export const labInputFiles = ['input.png', 'skincare-input.png', 'hand-input.png'] as const;
export const labOutputFiles = ['good.png', 'bad-anatomy.png', 'skincare-bad-text.png', 'hand-bad-fingers.png'] as const;
export const labAssetFiles = [...labInputFiles, ...labOutputFiles, 'ref-scene.png'] as const;

interface LabCase extends TestCase {
  target: 'lab';
  fault?: LabFault;
  inputAssetFile: typeof labInputFiles[number];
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

export const extendedLabCases: readonly LabCase[] = ([
  { caseId: 'LAB-06', fault: 'text_corruption', inputAssetFile: 'skincare-input.png',
    prompt: '将澄露舒缓保湿精华液置于梳妆台上，保留品牌、敏感肌适用和净含量 30 mL，瓶身文字须清晰可辨。' },
  { caseId: 'LAB-07', fault: 'hand_deformation', inputAssetFile: 'hand-input.png',
    prompt: '生成成年人物单手自然握持青柠气泡水的近景，保留 330 mL 标贴，手指数量、关节及遮挡关系应合理。' },
] as const).map(({ prompt, ...item }) => ({
  ...item, target: 'lab', expectedExecutionStatus: 'SUCCESS', expectedVerdict: 'BAD',
  input: { prompt, imagePath: 'images/' + item.caseId + '-input.png' },
}));

export const allLabCases = [...labCases, ...extendedLabCases];
