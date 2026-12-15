import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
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
  meituEntryUrl: string;
  meituGenerationTimeoutMs: number;
  meituUsePersistentProfile: boolean;
  meituProfileDir: string;
  meituHeaded: boolean;
}

function localEnv(): NodeJS.ProcessEnv {
  try {
    const fileEnv = parse(readFileSync(join(repoRoot, '.env'), 'utf8'));
    const explicit = Object.entries(fileEnv).filter(([, value]) => value.trim() !== '');
    const entries = [...Object.entries(process.env), ...explicit];
    // Windows 的系统环境变量不区分键名大小写，展开成普通对象后需要保留这一语义。
    return Object.fromEntries(process.platform === 'win32'
      ? entries.map(([key, value]) => [key.toUpperCase(), value]) : entries);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return process.env;
  }
}

function outsideRepo(directory: string, root = repoRoot): boolean {
  const fromRepo = relative(root, directory);
  return isAbsolute(fromRepo) || fromRepo === '..' || fromRepo.startsWith(`..${sep}`);
}

function assertExternalPath(path: string, label: string): void {
  const invalid = () => new Error(`${label} 必须指向仓库外的绝对路径。`);
  if (!isAbsolute(path) || !outsideRepo(resolve(path))) throw invalid();
  const root = realpathSync(repoRoot);
  let ancestor = resolve(path);
  const missing: string[] = [];
  while (true) {
    let actual: string;
    try {
      actual = realpathSync(ancestor);
    } catch (error) {
      const parent = dirname(ancestor);
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === ancestor) throw invalid();
      // 悬空联接也可能指向仓库内尚未创建的文件，不能当作普通缺失路径。
      try {
        lstatSync(ancestor);
        throw invalid();
      } catch (statError) {
        if ((statError as NodeJS.ErrnoException).code !== 'ENOENT') throw invalid();
      }
      missing.unshift(relative(parent, ancestor));
      ancestor = parent;
      continue;
    }
    // 目录可能尚未创建。检查最近的现有祖先，以免目录联接将产物写回仓库。
    if (outsideRepo(resolve(actual, ...missing), root)) return;
    throw invalid();
  }
}

export function assertMidsceneRunDir(directory: string): void {
  assertExternalPath(directory, 'MIDSCENE_RUN_DIR');
}

export function assertAuthStatePath(filePath: string): void {
  assertExternalPath(filePath, '美图登录态文件或浏览器配置目录');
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
  const timeout = env.MEITU_GENERATION_TIMEOUT_MS?.trim();
  const meituGenerationTimeoutMs = timeout ? Number(timeout) : 180_000;
  if ((timeout && !/^\d+$/.test(timeout)) || !Number.isSafeInteger(meituGenerationTimeoutMs)
    || meituGenerationTimeoutMs <= 0) {
    throw new Error('MEITU_GENERATION_TIMEOUT_MS 必须是正整数。');
  }
  const authStatePath = authOverride || join(dataDir, 'auth', 'meitu.json');
  const meituProfileDir = join(dataDir, 'browser-profile', 'meitu');
  assertAuthStatePath(authStatePath);
  assertAuthStatePath(meituProfileDir);

  return {
    mode,
    dashscopeApiKey: dashscopeKey ?? midsceneKey,
    dashscopeBaseUrl,
    midsceneModelApiKey: midsceneKey ?? dashscopeKey,
    midsceneModelBaseUrl: env.MIDSCENE_MODEL_BASE_URL?.trim() || dashscopeBaseUrl,
    midsceneModelName: env.MIDSCENE_MODEL_NAME?.trim() || defaultModel,
    midsceneModelFamily: env.MIDSCENE_MODEL_FAMILY?.trim() || 'qwen3-vl',
    vlmJudgeModel: env.VLM_JUDGE_MODEL?.trim() || defaultModel,
    authStatePath: resolve(authStatePath),
    midsceneRunDir: runOverride ? resolve(repoRoot, runOverride) : join(dataDir, 'midscene_run'),
    meituEntryUrl: env.MEITU_ENTRY_URL?.trim() || 'https://www.designkit.cn',
    meituGenerationTimeoutMs,
    meituUsePersistentProfile: env.PIXELGUARD_MEITU_PERSISTENT === '1',
    meituProfileDir,
    meituHeaded: env.PIXELGUARD_HEADED !== '0',
  };
}

export function redactConfig(config: Config): Config {
  return {
    ...config,
    dashscopeApiKey: config.dashscopeApiKey ? '[REDACTED]' : undefined,
    midsceneModelApiKey: config.midsceneModelApiKey ? '[REDACTED]' : undefined,
  };
}
