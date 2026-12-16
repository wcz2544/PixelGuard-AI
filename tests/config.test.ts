import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertAuthStatePath, loadConfig, redactConfig } from '../src/config.js';

const root = fileURLToPath(new URL('../', import.meta.url));

test('demo 无需 API Key', () => {
  const config = loadConfig('demo', {});
  assert.equal(config.mode, 'demo');
  assert.equal(config.dashscopeApiKey, undefined);
  assert.equal(config.midsceneModelApiKey, undefined);
});

test('lab 和 real 缺少有效 API Key 时给出中文错误', () => {
  for (const mode of ['lab', 'real'] as const) {
    assert.throws(() => loadConfig(mode, {}), /模式需要配置.*MIDSCENE_MODEL_API_KEY.*DASHSCOPE_API_KEY/);
    assert.throws(() => loadConfig(mode, {
      MIDSCENE_MODEL_API_KEY: 'replace_me', DASHSCOPE_API_KEY: ' ',
    }), /模式需要配置/);
  }
});

test('默认认证和 Midscene 输出路径位于仓库外', () => {
  for (const LOCALAPPDATA of [undefined, root, tmpdir()]) {
    const config = loadConfig('demo', { LOCALAPPDATA });
    for (const path of [config.authStatePath, config.meituProfileDir, config.midsceneRunDir]) {
      const fromRoot = relative(root, path);
      assert.ok(isAbsolute(path));
      assert.ok(isAbsolute(fromRoot) || fromRoot.startsWith('..' + sep));
    }
  }
  const config = loadConfig('demo', { LOCALAPPDATA: tmpdir() });
  assert.equal(config.authStatePath, join(tmpdir(), 'PixelGuardAI', 'auth', 'meitu.json'));
  assert.equal(config.midsceneRunDir, join(tmpdir(), 'PixelGuardAI', 'midscene_run'));
  assert.equal(config.meituProfileDir, join(tmpdir(), 'PixelGuardAI', 'browser-profile', 'meitu'));
});

test('美图配置默认值和显式覆盖，超时必须为正整数', () => {
  const defaults = loadConfig('demo', {});
  assert.equal(defaults.meituEntryUrl, 'https://www.designkit.cn');
  assert.equal(defaults.meituGenerationTimeoutMs, 180_000);
  assert.equal(defaults.meituUsePersistentProfile, false);
  assert.equal(defaults.meituHeaded, true);
  const config = loadConfig('demo', {
    MEITU_ENTRY_URL: ' http://127.0.0.1:12345/ ', MEITU_GENERATION_TIMEOUT_MS: ' 500 ',
    PIXELGUARD_MEITU_PERSISTENT: '1', PIXELGUARD_HEADED: '0',
  });
  assert.equal(config.meituEntryUrl, 'http://127.0.0.1:12345/');
  assert.equal(config.meituGenerationTimeoutMs, 500);
  assert.equal(config.meituUsePersistentProfile, true);
  assert.equal(config.meituHeaded, false);
  for (const value of ['-1', '2.5', '1e3', '0', '9007199254740992']) {
    assert.throws(() => loadConfig('demo', { MEITU_GENERATION_TIMEOUT_MS: value }), /必须是正整数/);
  }
});

test('认证文件和持久化目录拦截仓库内路径、相对路径和仓库外联接', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'PixelGuard paths（本地验证） '));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const link = join(directory, 'joined-repo');
  await symlink(root, link, process.platform === 'win32' ? 'junction' : 'dir');
  for (const path of [join(root, 'auth', 'future.json'), 'auth/future.json', join(link, 'missing', 'future.json')]) {
    assert.throws(() => assertAuthStatePath(path), /仓库外的绝对路径/);
    assert.throws(() => loadConfig('demo', { PIXELGUARD_AUTH_PATH: path }), /仓库外的绝对路径/);
  }
  assert.throws(() => loadConfig('demo', { LOCALAPPDATA: link }), /仓库外的绝对路径/);
  assert.doesNotThrow(() => assertAuthStatePath(join(directory, 'auth', 'future.json')));
});

test('默认读取仅以临时项目的非空 .env 项覆盖系统环境，显式 env 保持隔离', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'PixelGuard env（本地验证） '));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'src'));
  await copyFile(join(root, 'src', 'config.ts'), join(directory, 'src', 'config.ts'));
  await symlink(join(root, 'node_modules'), join(directory, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  await writeFile(join(directory, 'package.json'), '{"type":"module"}', 'utf8');
  await writeFile(join(directory, '.env'), 'DASHSCOPE_API_KEY=fixture-project-key\nMEITU_ENTRY_URL=" "\n', 'utf8');
  const environment = {
    DASHSCOPE_API_KEY: 'fixture-old-key', MEITU_ENTRY_URL: 'http://127.0.0.1:12345/',
    MEITU_GENERATION_TIMEOUT_MS: '180000', PIXELGUARD_AUTH_PATH: join(directory, '..', 'fixture-auth.json'),
    LOCALAPPDATA: tmpdir(),
  };
  for (const [key, value] of Object.entries(environment)) {
    const saved = process.env[key];
    t.after(() => {
      if (saved === undefined) delete process.env[key];
      else process.env[key] = saved;
    });
    process.env[key] = value;
  }
  const fixture = await import(pathToFileURL(join(directory, 'src', 'config.ts')).href) as typeof import('../src/config.js');
  const defaultEnv = fixture.loadConfig('demo');
  assert.equal(defaultEnv.dashscopeApiKey, 'fixture-project-key');
  assert.equal(defaultEnv.meituEntryUrl, environment.MEITU_ENTRY_URL);
  const explicit = fixture.loadConfig('demo', { DASHSCOPE_API_KEY: 'fixture-explicit-key' });
  assert.equal(explicit.dashscopeApiKey, 'fixture-explicit-key');
  assert.equal(explicit.meituEntryUrl, 'https://www.designkit.cn');
});

test('两种密钥可独立配置，脱敏副本隐藏两处值', () => {
  const dashscopeKey = 'fixture-dashscope-key';
  const midsceneKey = 'fixture-midscene-key';
  const lab = loadConfig('lab', { DASHSCOPE_API_KEY: dashscopeKey });
  const real = loadConfig('real', { MIDSCENE_MODEL_API_KEY: midsceneKey });
  const both = loadConfig('real', {
    DASHSCOPE_API_KEY: dashscopeKey, MIDSCENE_MODEL_API_KEY: midsceneKey,
  });
  assert.equal(lab.midsceneModelApiKey, dashscopeKey);
  assert.equal(real.dashscopeApiKey, midsceneKey);
  assert.equal(both.midsceneModelApiKey, midsceneKey);
  assert.equal(both.dashscopeApiKey, dashscopeKey);
  const redacted = redactConfig(both);
  assert.equal(redacted.dashscopeApiKey, '[REDACTED]');
  assert.equal(redacted.midsceneModelApiKey, '[REDACTED]');
  assert.equal(redacted.midsceneModelName, 'qwen3-vl-plus');
  assert.equal(JSON.stringify(redacted).includes(dashscopeKey), false);
  assert.equal(JSON.stringify(redacted).includes(midsceneKey), false);
  assert.equal(both.midsceneModelApiKey, midsceneKey);
});
