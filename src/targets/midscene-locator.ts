import type { Page } from 'playwright';
import { assertMidsceneRunDir } from '../config.js';
import type { Config } from '../config.js';

export type VisualLocator = (page: Page, description: string, config: Config) => Promise<void | { reportPath?: string }>;

let previousAction = Promise.resolve();

export const locateWithMidscene: VisualLocator = (page, description, config) => {
  // MIDSCENE_RUN_DIR 由 SDK 在运行期间读取。串行设置和恢复环境，避免批次间串用目录或密钥。
  const action = previousAction.then(async () => {
    assertMidsceneRunDir(config.midsceneRunDir);
    if (!config.midsceneModelApiKey) throw new Error('Midscene 缺少模型密钥。');
    const modelConfig = {
      MIDSCENE_MODEL_API_KEY: config.midsceneModelApiKey,
      MIDSCENE_MODEL_BASE_URL: config.midsceneModelBaseUrl,
      MIDSCENE_MODEL_NAME: config.midsceneModelName,
      MIDSCENE_MODEL_FAMILY: config.midsceneModelFamily,
    };
    const env = { ...modelConfig, MIDSCENE_RUN_DIR: config.midsceneRunDir };
    const saved = Object.keys(env).map((key) => [key, process.env[key]] as const);
    Object.assign(process.env, env);
    try {
      // Agent 子入口使用同一个 PlaywrightAgent，且无需加载 Playwright Test fixture。
      const { PlaywrightAgent } = await import('@midscene/web/playwright/agent');
      const agent = new PlaywrightAgent(page, { modelConfig, autoPrintReportMsg: false });
      try {
        await agent.aiTap(description);
      } finally {
        await agent.destroy();
      }
      const reportPath = agent.reportFile;
      if (reportPath) {
        try {
          assertMidsceneRunDir(reportPath);
          return { reportPath };
        } catch {
          // 视觉动作已完成。只有仓库外的绝对报告路径可以进入批次记录。
        }
      }
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
  // 下一次操作在本次结束后继续，本次失败仍交给调用方记录。
  previousAction = action.then(() => {}, () => {});
  return action;
};
