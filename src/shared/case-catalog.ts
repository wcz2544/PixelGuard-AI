import { allLabCases } from '../../cases/lab-cases.js';
import { meituCases } from '../../cases/meitu-cases.js';
import type { CaseSummary } from './web-contracts.js';

export const caseImage = (name: string) => '/demo-assets/' + name + '.png';
const labNames = ['商品图基准生成', '布局漂移与视觉恢复', '杯体结构异常', '生成等待超时', '内容风控拦截', '护肤品中文乱码', '手持六指畸形'];
const meituNames = ['纯色背景替换', '文字描述场景', '参考图场景迁移'];
const labFaults = {
  layout_shift: '移动主按钮并变更 DOM 标识，验证视觉定位回退。',
  bad_anatomy: '替换为含多余杯柄、轮廓异常和文字瑕疵的固定成图。',
  timeout: '触发生成等待超时，跳过成图和画质裁判。',
  prompt_block: '触发内容风控拦截，跳过成图和画质裁判。',
  text_corruption: '注入品牌错字、笔画粘连和净含量篡改。',
  hand_deformation: '注入六指、手指扭曲和瓶缘粘连。',
};

export const caseCatalog: Omit<CaseSummary, 'metrics' | 'recentRuns'>[] = [
  ...allLabCases.map((item, index) => ({
    caseId: item.caseId, name: labNames[index]!, target: item.target, inputUrl: '/demo-assets/' + item.inputAssetFile,
    prompt: item.input.prompt, reserved: false,
    tags: ['本地靶场', ['基准', '视觉自愈', '画质坏例', '超时', '内容风控', '文字保真', '人体结构'][index]!],
    checkpoints: [
      item.fault === 'text_corruption' ? '校对品牌、中文标签和 30 mL 净含量' :
        item.fault === 'hand_deformation' ? '核对手指数、关节和握持遮挡' : '保持单侧杯柄与清晰标贴',
      '核对' + labNames[index],
    ],
    fault: item.fault ? labFaults[item.fault] : undefined,
  })),
  ...meituCases.map((item, index) => ({
    caseId: item.caseId, name: meituNames[index]!, target: item.target, inputUrl: caseImage('input'),
    referenceUrl: item.sceneMode === 'reference_scene' ? caseImage('ref-scene') : undefined,
    prompt: item.input.prompt, reserved: false, tags: ['美图设计室', meituNames[index]!],
    checkpoints: ['商品造型、颜色和标贴保真', index === 0 ? '背景均匀、边缘无残留' : '背景光影与商品协调'],
  })),
];
