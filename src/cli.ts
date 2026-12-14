import { fileURLToPath } from 'node:url';
import { summarizeBatch } from './report/html-reporter.js';
import { runLabDemo } from './runner.js';

if (process.argv[2] === 'demo' && process.argv.length === 3) {
  const { batch, reportPath } = await runLabDemo(fileURLToPath(new URL('../runs/', import.meta.url)));
  const summary = summarizeBatch(batch);
  console.log('PixelGuard AI · 模拟裁判 / OFFLINE REPLAY');
  for (const { caseId, execution, judge } of batch.records) {
    console.log(caseId + '  ' + execution.status + '  ' + judge.status + ' / ' + judge.verdict
      + (execution.fallbackUsed ? '  定位已恢复' : ''));
  }
  console.log('共 ' + summary.totalCases + ' 条用例，生成成功 ' + summary.executionSuccessCount
    + ' 条，已裁判 ' + summary.judgedCount + ' 条，画质坏例 ' + summary.badCount + ' 条。');
  console.log('静态报告 ' + reportPath);
} else {
  console.error('请通过 npm.cmd run demo 执行离线巡检。');
  process.exitCode = 1;
}
