import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const npmCli = process.env.npm_execpath;
const steps = process.argv.includes('--v2')
  ? ['gate', 'web:typecheck', 'web:build', 'web:build:pages', 'web:test', 'test:server', 'web:test:e2e']
  : ['typecheck', 'schema:check', 'test', 'test:smoke', 'test:report', 'test:portable', 'secrets:check'];
const summary: string[] = [];
let failed = false;

if (!npmCli) {
  console.error('请通过 npm.cmd run gate 启动工程门禁。');
  process.exitCode = 1;
} else {
  for (const step of steps) {
    if (failed) {
      summary.push(`${step} SKIPPED`);
      continue;
    }
    // 通过当前 Node 和 npm CLI 启动子脚本，避免 .cmd 包装器的路径转义。
    const result = spawnSync(process.execPath, [npmCli, 'run', step], {
      cwd: repoRoot,
      stdio: 'inherit',
    });
    failed = result.status !== 0 || result.error !== undefined;
    if (result.error) {
      console.error(`${step} 启动失败（${(result.error as NodeJS.ErrnoException).code ?? 'UNKNOWN'}）。`);
    }
    summary.push(`${step} ${failed ? 'FAIL' : 'PASS'}`);
  }
  console.log(`门禁汇总\n${summary.join('\n')}`);
  if (failed) process.exitCode = 1;
}
