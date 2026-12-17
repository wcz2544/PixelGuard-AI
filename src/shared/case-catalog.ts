import { extendedReplay } from '../../cases/extended-replay.js';
import { allLabCases } from '../../cases/lab-cases.js';
import { meituCases } from '../../cases/meitu-cases.js';
import type { CaseSummary } from './web-contracts.js';

export const caseImage = (name: string) => '/demo-assets/' + name + '.png';

const metadata = {
  'LAB-10': { name: '奶白金边马克杯高保真换景', tags: ['杯具', '高分通过'], checkpoints: ['核对金边、单侧杯耳和 NORDIC 320ML 标贴', '检查暖阳和杯底接触投影'] },
  'LAB-08': { name: '保温杯色彩与配件漂移', tags: ['杯具', '色彩漂移'], checkpoints: ['核对墨绿杯身和黑色提环', '校对 FOREST 500ML 丝印'] },
  'LAB-12': { name: '无线头戴耳机对称损坏', tags: ['3C数码', '结构损坏'], checkpoints: ['核对耳罩对称性与金属转轴', '检查右侧实体按键和指示灯'] },
  'LAB-13': { name: '琥珀玻璃香水瓶商业大片', tags: ['美妆香氛', '高分通过'], checkpoints: ['核对方盖、银色颈环和 LUMIERE 50 mL 标贴', '检查琥珀玻璃和台面折射投影'] },
  'LAB-09': { name: '冰拿铁玻璃杯材质失真', tags: ['杯具', '材质穿帮'], checkpoints: ['辨认双层玻璃、冰块与咖啡奶液分层', '检查桌面接触阴影'] },
  'LAB-14': { name: '复古运动鞋场景跑偏串色', tags: ['鞋服配饰', '提示违背'], checkpoints: ['核对红色户外跑道与橙色拼片', '检查鞋带、鞋带孔和中底纹路'] },
  'LAB-15': { name: '机械腕表表镜反光疑点', tags: ['腕表轻奢', '待人工复核'], checkpoints: ['核对皮带、表冠与指针', '检查表镜反光是否影响 12/3 点刻度'] },
  'LAB-11': { name: '青瓷带盖茶杯压扁穿模', tags: ['杯具', '结构穿模'], checkpoints: ['核对杯腹比例和单颗顶珠', '检查圈足与茶托遮挡关系'] },
  'LAB-06': { name: '护肤品中文乱码', tags: ['文字保真'], checkpoints: ['校对品牌、中文标签和 30 mL 净含量'], fault: '注入品牌错字、笔画粘连和净含量篡改。' },
  'LAB-07': { name: '手持六指畸形', tags: ['人体结构'], checkpoints: ['核对手指数、关节和握持遮挡'], fault: '注入六指、手指扭曲和瓶缘粘连。' },
  'LAB-01': { name: '商品图基准生成', tags: ['基准'], checkpoints: ['保持单侧杯柄与清晰标贴'] },
  'LAB-02': { name: '布局漂移与视觉恢复', tags: ['视觉自愈'], checkpoints: ['保持单侧杯柄与清晰标贴'], fault: '移动主按钮并变更 DOM 标识，验证视觉定位回退。' },
  'LAB-03': { name: '杯体结构异常', tags: ['画质坏例'], checkpoints: ['保持单侧杯柄与清晰标贴'], fault: '替换为含多余杯柄、轮廓异常和文字瑕疵的固定成图。' },
  'LAB-04': { name: '生成等待超时', tags: ['超时'], checkpoints: ['核对生成等待超时'], fault: '触发生成等待超时，跳过成图和画质裁判。' },
  'LAB-05': { name: '内容风控拦截', tags: ['内容风控'], checkpoints: ['核对内容风控拦截'], fault: '触发内容风控拦截，跳过成图和画质裁判。' },
  'MT-01': { name: '纯色背景替换', tags: ['纯色背景替换'], checkpoints: ['商品造型、颜色和标贴保真', '背景均匀、边缘无残留'] },
  'MT-02': { name: '文字描述场景', tags: ['文字描述场景'], checkpoints: ['商品造型、颜色和标贴保真', '背景光影与商品协调'] },
  'MT-03': { name: '参考图场景迁移', tags: ['参考图场景迁移'], checkpoints: ['商品造型、颜色和标贴保真', '背景光影与商品协调'] },
} satisfies Record<string, Pick<CaseSummary, 'name' | 'tags' | 'checkpoints' | 'fault'>>;

export const caseCatalog = Object.entries(metadata).map<Omit<CaseSummary, 'metrics' | 'recentRuns'>>(([caseId, display]) => {
  const lab = allLabCases.find((item) => item.caseId === caseId);
  if (lab) {
    const sample = lab.scenario && extendedReplay[lab.scenario];
    return {
      ...display, caseId, target: lab.target, prompt: lab.input.prompt, reserved: false,
      inputUrl: '/demo-assets/' + lab.inputAssetFile, outputUrl: sample ? '/demo-assets/' + sample.file : undefined,
      tags: ['本地靶场', ...display.tags],
    };
  }
  const meitu = meituCases.find((item) => item.caseId === caseId);
  if (!meitu) throw new Error('未注册的展示用例 ' + caseId);
  return {
    ...display, caseId, target: meitu.target, prompt: meitu.input.prompt, reserved: false,
    inputUrl: caseImage('input'), referenceUrl: meitu.sceneMode === 'reference_scene' ? caseImage('ref-scene') : undefined,
    tags: ['美图设计室', ...display.tags],
  };
});
