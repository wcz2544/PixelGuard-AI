import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { allLabCases } from '../cases/lab-cases.js';
import { runMeituLogin } from './auth/meitu-login.js';
import { loadConfig } from './config.js';
import { summarizeBatch } from './report/html-reporter.js';
import { defaultRunsDir, rejudgeBatch, runLabDemo, runLabLive, runMeituReal } from './runner.js';

export function parseLabCaseIds(args: string[]): string[] | undefined {
  if (!args.length) return undefined;
  const [option, value] = args;
  const caseIds = value?.split(',').map((id) => id.trim());
  if (args.length !== 2 || option !== '--case' || !caseIds?.every((id) => allLabCases.some(({ caseId }) => caseId === id))) {
    throw new Error('用法为 npm.cmd run demo 或 npm.cmd run lab，可通过 -- --case 指定已注册用例，如 LAB-10,LAB-15。');
  }
  return caseIds;
}

export function parseMeituArgs(args: string[]): { caseIds?: string[]; all?: boolean } {
  if (!args.length) return {};
  const [option, value] = args;
  if (args.length === 1 && option === '--all') return { all: true };
  const caseIds = value?.split(',').map((id) => id.trim());
  if (args.length !== 2 || option !== '--case' || !caseIds?.every((id) => /^MT-0[1-3]$/.test(id))) {
    throw new Error('用法为 npm.cmd run real -- --case MT-01,MT-02,MT-03 或 npm.cmd run real -- --all。');
  }
  return { caseIds };
}

async function main([command, ...args]: string[]) {
  let result;
  if (command === 'demo') {
    result = await runLabDemo(defaultRunsDir, { caseIds: parseLabCaseIds(args) });
  } else if (command === 'lab') {
    result = await runLabLive({ caseIds: parseLabCaseIds(args) });
  } else if (command === 'real') {
    result = await runMeituReal(parseMeituArgs(args));
  } else if (command === 'rejudge') {
    const [batchDir, flag] = args;
    if (!batchDir || batchDir.startsWith('--') || args.length > 2 || (flag && flag !== '--force')) {
      throw new Error('用法为 npm.cmd run rejudge -- <batchDir> [--force]。');
    }
    result = await rejudgeBatch(batchDir, { force: flag === '--force' });
  } else if (command === 'login' && !args.length) {
    // 手动登录只需要浏览器配置。
    await runMeituLogin(loadConfig('demo'));
    return;
  } else {
    throw new Error('请使用 npm.cmd run demo、lab、login、real 或 rejudge。');
  }
  const { batch, reportPath } = result;
  const summary = summarizeBatch(batch);
  const title = command === 'rejudge' ? '本地成图重评' : batch.mode === 'demo'
    ? '模拟裁判 / OFFLINE REPLAY' : '实时多模态裁判 / LIVE VLM';
  console.log('PixelGuard AI · ' + title);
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
