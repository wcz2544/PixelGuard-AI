import type { TestCase } from '../src/contracts.js';

export type MeituSceneMode = 'solid_color' | 'text_scene' | 'reference_scene';

export interface MeituCase extends TestCase {
  target: 'meitu';
  sceneMode: MeituSceneMode;
}

export const meituCases: readonly MeituCase[] = ([
  {
    caseId: 'MT-01', sceneMode: 'solid_color',
    prompt: '使用均匀的浅蓝色背景（#ADD8E6），保留商品原有轮廓与细节，边缘干净且无原背景残留。',
  },
  {
    caseId: 'MT-02', sceneMode: 'text_scene',
    prompt: '将商品放在暖色木质桌面上，柔和晨光从窗边照入，背景带虚化绿植。保留商品原有造型、颜色和标贴，光影自然。',
  },
  {
    caseId: 'MT-03', sceneMode: 'reference_scene',
    prompt: '以参考场景图的暖色木桌、晨光窗影和虚化绿植为风格参考，保持商品原有造型、颜色和标贴。',
  },
] satisfies { caseId: string; sceneMode: MeituSceneMode; prompt: string }[]).map(({ caseId, sceneMode, prompt }) => ({
  caseId,
  target: 'meitu',
  sceneMode,
  input: {
    prompt,
    imagePath: `images/${caseId}-input.png`,
    ...(sceneMode === 'reference_scene' ? { referenceImagePath: `images/${caseId}-ref.png` } : {}),
  },
}));
