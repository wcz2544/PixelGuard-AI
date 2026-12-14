import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import type { Mode } from './contracts.js';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const defaultBaseUrl = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
const defaultModel = 'qwen3-vl-plus';

export interface Config {
  mode: Mode;
  dashscopeApiKey: string | undefined;
  dashscopeBaseUrl: string;
  midsceneModelApiKey: string | undefined;
  midsceneModelBaseUrl: string;
  midsceneModelName: string;
  midsceneModelFamily: string;
  vlmJudgeModel: string;
  authStatePath: string;
  midsceneRunDir: string;
}

function localEnv(): NodeJS.ProcessEnv {
  try {
    return { ...parse(readFileSync(join(repoRoot, '.env'), 'utf8')), ...process.env };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return process.env;
  }
}

function outsideRepo(directory: string): boolean {
  const fromRepo = relative(repoRoot, directory);
  return isAbsolute(fromRepo) || fromRepo === '..' || fromRepo.startsWith(`..${sep}`);
}

function defaultDataDir(env: NodeJS.ProcessEnv): string {
  const localAppData = env.LOCALAPPDATA?.trim();
  if (localAppData && isAbsolute(localAppData)) {
    const directory = resolve(localAppData, 'PixelGuardAI');
    if (outsideRepo(directory)) return directory;
  }

  const directory = resolve(homedir(), '.local', 'share', 'PixelGuardAI');
  if (outsideRepo(directory)) return directory;

  // 在工程目录恰好包含用户主目录的情况下，使用工程的父目录。
  const parent = resolve(repoRoot, '..');
  if (outsideRepo(parent)) {
    const sibling = resolve(parent, 'PixelGuardAI');
    if (outsideRepo(sibling)) return sibling;
    return resolve(parent, 'PixelGuardAI-local');
  }
  throw new Error('无法选择仓库外的数据目录，请设置 LOCALAPPDATA。');
}

function configuredKey(value: string | undefined): string | undefined {
  const key = value?.trim();
  return key && key !== 'replace_me' ? key : undefined;
}

export function loadConfig(mode: Mode, env: NodeJS.ProcessEnv = localEnv()): Config {
  const dashscopeKey = configuredKey(env.DASHSCOPE_API_KEY);
  const midsceneKey = configuredKey(env.MIDSCENE_MODEL_API_KEY);
  if (mode !== 'demo' && !dashscopeKey && !midsceneKey) {
    throw new Error(`${mode} 模式需要配置 MIDSCENE_MODEL_API_KEY 或 DASHSCOPE_API_KEY。`);
  }

  const authOverride = env.PIXELGUARD_AUTH_PATH?.trim();
  const runOverride = env.MIDSCENE_RUN_DIR?.trim();
  const dataDir = defaultDataDir(env);
  const dashscopeBaseUrl = env.DASHSCOPE_BASE_URL?.trim() || defaultBaseUrl;

  return {
    mode,
    dashscopeApiKey: dashscopeKey ?? midsceneKey,
    dashscopeBaseUrl,
    midsceneModelApiKey: midsceneKey ?? dashscopeKey,
    midsceneModelBaseUrl: env.MIDSCENE_MODEL_BASE_URL?.trim() || dashscopeBaseUrl,
    midsceneModelName: env.MIDSCENE_MODEL_NAME?.trim() || defaultModel,
    midsceneModelFamily: env.MIDSCENE_MODEL_FAMILY?.trim() || 'qwen3-vl',
    vlmJudgeModel: env.VLM_JUDGE_MODEL?.trim() || defaultModel,
    authStatePath: authOverride ? resolve(repoRoot, authOverride) : join(dataDir, 'auth', 'meitu.json'),
    midsceneRunDir: runOverride ? resolve(repoRoot, runOverride) : join(dataDir, 'midscene_run'),
  };
}

export function redactConfig(config: Config): Config {
  return {
    ...config,
    dashscopeApiKey: config.dashscopeApiKey ? '[REDACTED]' : undefined,
    midsceneModelApiKey: config.midsceneModelApiKey ? '[REDACTED]' : undefined,
  };
}
