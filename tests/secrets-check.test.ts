import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isForbiddenPath, scanContentForSecrets } from '../scripts/secrets-check.js';

const mockPlainKey = 'sk-' + 'x'.repeat(24);
const mockWorkspaceKey = 'sk-ws-' + 'y'.repeat(24);

test('定位模拟密钥、Bearer token、私钥标记与配置赋值', () => {
  const bearer = 'b'.repeat(24);
  const apiKey = 'fixture' + '-assignment';
  const content = [
    'safe = true',
    mockPlainKey,
    mockWorkspaceKey,
    'Bearer ' + bearer,
    'export DASH' + 'SCOPE_API_KEY="' + apiKey + '" # fixture',
    ['-----', 'BEGIN EC ', 'PRIVATE ', 'KEY-----'].join(''),
  ].join('\r\n');
  const findings = scanContentForSecrets('fixture.txt', content);

  for (const [line, rule] of [
    [2, 'SK_TOKEN'], [3, 'SK_TOKEN'], [4, 'BEARER_TOKEN'],
    [5, 'API_KEY_ASSIGNMENT'], [6, 'PRIVATE_KEY'],
  ]) {
    assert.ok(findings.some((finding) => finding.line === line && finding.rule === rule));
  }
  assert.equal(findings.length, 5);
  for (const secret of [mockPlainKey, mockWorkspaceKey, bearer, apiKey]) {
    assert.equal(JSON.stringify(findings).includes(secret), false);
  }
});

test('拦截 Playwright storageState JSON 特征', () => {
  const state = JSON.stringify({
    cookies: [{ name: 'fixture', value: 'test-cookie-only' }],
    origins: [],
  }, null, 2);
  assert.deepEqual(scanContentForSecrets('snapshot.json', state), [
    { filePath: 'snapshot.json', line: 2, rule: 'PLAYWRIGHT_STORAGE_STATE' },
  ]);
  assert.deepEqual(scanContentForSecrets('fixture.json', JSON.stringify({ cookies: [] })), []);
  assert.deepEqual(scanContentForSecrets('fixture.json', JSON.stringify({ cookies: true, origins: [] })), []);
  assert.deepEqual(scanContentForSecrets('fixture.json', JSON.stringify({ cookies: [], origins: {} })), []);
});

test('拦截禁止路径并允许普通代码与环境变量模板', () => {
  for (const path of [
    '.env', 'configs/.env.local', 'playwright\\.auth\\meitu.json', '.auth-state/profile.json',
    'tmp/myStorageState.json', 'tmp/browser-cookies.json', 'runs/runs.json',
    'midscene_run/detail.html', 'trace.har', 'certificate.pem', 'private.key',
  ]) {
    assert.equal(isForbiddenPath(path), true, path);
  }
  for (const path of ['.env.example', 'src/contracts.ts', 'schemas/runs.schema.json']) {
    assert.equal(isForbiddenPath(path), false, path);
  }
  const envExample = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  assert.deepEqual(scanContentForSecrets('.env.example', envExample), []);
  assert.deepEqual(scanContentForSecrets('src/example.ts', 'const key = process.env.DASHSCOPE_API_KEY;'), []);
});

test('CLI 分别检查 Git 暂存快照和已跟踪的工作树内容', (context) => {
  const tempRoot = realpathSync(tmpdir());
  const root = mkdtempSync(join(tempRoot, 'PixelGuard 测试（M1）-'));
  context.after(() => {
    const fromTemp = relative(tempRoot, realpathSync(root));
    assert.ok(fromTemp.startsWith('PixelGuard 测试（M1）-') && !isAbsolute(fromTemp) && !fromTemp.includes(sep));
    rmSync(root, { recursive: true });
  });

  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git('init', '--quiet', '--template=');
  const scripts = join(root, 'scripts');
  const cli = join(scripts, 'secrets-check.ts');
  mkdirSync(scripts);
  copyFileSync(fileURLToPath(new URL('../scripts/secrets-check.ts', import.meta.url)), cli);
  mkdirSync(join(root, 'tests'));
  copyFileSync(fileURLToPath(import.meta.url), join(root, 'tests', 'secrets-check.test.ts'));
  // 将门禁和模拟密钥测试一起入索引，覆盖首次提交时的自检场景。
  git('add', '--', 'scripts', 'tests');

  const stagedPath = '已暂存.txt';
  const workingPath = '工作树.txt';
  writeFileSync(join(root, stagedPath), mockPlainKey, 'utf8');
  writeFileSync(join(root, workingPath), 'safe', 'utf8');
  writeFileSync(join(root, '.env'), '# fixture', 'utf8');
  git('add', '--', stagedPath, workingPath, '.env');
  writeFileSync(join(root, stagedPath), 'safe', 'utf8');
  writeFileSync(join(root, workingPath), mockWorkspaceKey, 'utf8');

  const run = () => spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), cli], {
    cwd: root,
    encoding: 'utf8',
  });
  const failed = run();
  assert.equal(failed.error, undefined);
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout, '');
  assert.deepEqual(new Set(failed.stderr.trim().split(/\r?\n/)), new Set([
    '.env:1 [FORBIDDEN_PATH]', stagedPath + ':1 [SK_TOKEN]', workingPath + ':1 [SK_TOKEN]',
  ]));
  assert.equal(failed.stderr.includes(mockPlainKey), false);
  assert.equal(failed.stderr.includes(mockWorkspaceKey), false);

  git('rm', '--cached', '--', '.env');
  git('add', '--', stagedPath);
  writeFileSync(join(root, workingPath), 'safe', 'utf8');
  const clean = run();
  assert.equal(clean.status, 0);
  assert.equal(clean.stderr, '');
});
