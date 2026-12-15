import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { summarizeBatch } from './report/html-reporter.js';
import { defaultRunsDir, runLabDemo, runLabLive } from './runner.js';

export function parseLabCaseIds(args: string[]): string[] | undefined {
  if (!args.length) return undefined;
  const [option, value] = args;
  const caseIds = value?.split(',').map((id) => id.trim());
  if (args.length !== 2 || option !== '--case' || !caseIds?.every((id) => /^LAB-0[1-5]$/.test(id))) {
    throw new Error('用法为 npm.cmd run lab -- --case LAB-01,LAB-03，可选编号为 LAB-01 至 LAB-05。');
  }
  return caseIds;
}

async function main([command, ...args]: string[]) {
  let result;
  if (command === 'demo' && !args.length) {
    result = await runLabDemo(defaultRunsDir);
  } else if (command === 'lab') {
    result = await runLabLive({ caseIds: parseLabCaseIds(args) });
  } else {
    throw new Error('请使用 npm.cmd run demo 或 npm.cmd run lab。');
  }
  const { batch, reportPath } = result;
  const summary = summarizeBatch(batch);
  console.log('PixelGuard AI · ' + (batch.mode === 'demo'
    ? '模拟裁判 / OFFLINE REPLAY' : '实时多模态裁判 / LIVE VLM'));
  for (const { caseId, execution, judge } of batch.records) {
    console.log(caseId + '  ' + execution.status + '  ' + judge.status + ' / ' + judge.verdict
      + (execution.fallbackUsed ? '  定位已恢复' : ''));
  }
  console.log('共 ' + summary.totalCases + ' 条用例，生成成功 ' + summary.executionSuccessCount
    + ' 条，已裁判 ' + summary.judgedCount + ' 条，画质坏例 ' + summary.badCount + ' 条。');
  console.log('静态报告 ' + reportPath);
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : '巡检运行失败。');
    process.exitCode = 1;
  }
}
