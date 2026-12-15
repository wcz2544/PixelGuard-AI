import { labCases } from '../../cases/lab-cases.js';
import { meituCases } from '../../cases/meitu-cases.js';
import type { CaseSummary } from './web-contracts.js';

export const caseImage = (name: string) => '/demo-assets/' + name + '.png';
const labNames = ['商品图基准生成', '布局漂移与视觉恢复', '杯体结构异常', '生成等待超时', '内容风控拦截'];
const meituNames = ['纯色背景替换', '文字描述场景', '参考图场景迁移'];
const labFaults = {
  layout_shift: '移动主按钮并变更 DOM 标识，验证视觉定位回退。',
  bad_anatomy: '替换为含多余杯柄、轮廓异常和文字瑕疵的固定成图。',
  timeout: '模拟等待生成超时，跳过成图和画质裁判。',
  prompt_block: '模拟内容风控拦截，跳过成图和画质裁判。',
};

export const caseCatalog: Omit<CaseSummary, 'metrics' | 'recentRuns'>[] = [
  ...labCases.map((item, index) => ({
    caseId: item.caseId, name: labNames[index]!, target: item.target, inputUrl: caseImage('input'),
    prompt: item.input.prompt, reserved: false,
    tags: ['本地靶场', ['基准', '视觉自愈', '画质坏例', '超时', '内容风控'][index]!],
    checkpoints: ['保持单侧杯柄与清晰标贴', '核对' + labNames[index]],
    fault: item.fault ? labFaults[item.fault] : undefined,
  })),
  ...[
    { caseId: 'LAB-06', name: '护肤品中文乱码', prompt: '保留护肤品包装上的中文品牌名及净含量，文字清晰可辨。', tag: '文字保真' },
    { caseId: 'LAB-07', name: '手持六指畸形', prompt: '生成单手自然握持商品的场景，手指数量和关节结构正确。', tag: '人体结构' },
  ].map(({ tag, ...item }) => ({
    ...item, target: 'lab' as const, inputUrl: caseImage('input'), reserved: true,
    tags: ['预留', tag], checkpoints: [tag], fault: '预留故障注入场景，原图使用现有商品素材占位。',
  })),
  ...meituCases.map((item, index) => ({
    caseId: item.caseId, name: meituNames[index]!, target: item.target, inputUrl: caseImage('input'),
    referenceUrl: item.sceneMode === 'reference_scene' ? caseImage('ref-scene') : undefined,
    prompt: item.input.prompt, reserved: false, tags: ['美图设计室', meituNames[index]!],
    checkpoints: ['商品造型、颜色和标贴保真', index === 0 ? '背景均匀、边缘无残留' : '背景光影与商品协调'],
  })),
];
