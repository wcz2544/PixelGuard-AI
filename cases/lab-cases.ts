import type { QualityVerdict, RunRecord, TestCase } from '../src/contracts.js';

export type LabFault = 'layout_shift' | 'bad_anatomy' | 'timeout' | 'prompt_block';

interface LabCase extends TestCase {
  target: 'lab';
  fault?: LabFault;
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
] satisfies Omit<LabCase, 'target' | 'input'>[]).map((testCase) => ({
  ...testCase,
  target: 'lab',
  input: { prompt: productPrompt, imagePath: 'images/' + testCase.caseId + '-input.png' },
}));
