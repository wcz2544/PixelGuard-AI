import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig, redactConfig } from '../src/config.js';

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
    for (const path of [config.authStatePath, config.midsceneRunDir]) {
      const fromRoot = relative(root, path);
      assert.ok(isAbsolute(path));
      assert.ok(isAbsolute(fromRoot) || fromRoot.startsWith('..' + sep));
    }
  }
  const config = loadConfig('demo', { LOCALAPPDATA: tmpdir() });
  assert.equal(config.authStatePath, join(tmpdir(), 'PixelGuardAI', 'auth', 'meitu.json'));
  assert.equal(config.midsceneRunDir, join(tmpdir(), 'PixelGuardAI', 'midscene_run'));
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
