import { defectLabels, dimensionKeys, dimensions, reviewLabels } from './metrics.js';
import type { PublicRunRecord, WebRunDetail } from './web-contracts.js';

export function publicText(value: string): string {
  const path = /\b[a-z]:[\\/]|\\\\[^\\\s]|file:\/|(?:^|[\s"'(=：])\/(?![\s/])(?:[^\s<>/]+\/|[^\s<>/]+\.[a-z0-9]+)/iu;
  const credential = /\bhttps?:\/\/(?:[^/\s]+:[^/\s]+@|[^\s]*[?&](?:token|api[_-]?key|access_token|signature)=)|\b(?:api[_-]?key|authorization|password|cookie|access[_-]?token)\s*[:=]|\bbearer\s+/i;
  const token = /\bsk-[A-Za-z0-9._-]{16,}|BEGIN [A-Z0-9 ]*PRIVATE KEY/;
  return path.test(value) || credential.test(value) || token.test(value) ? '[REDACTED]' : value;
}

type BugReportRun = Partial<Pick<WebRunDetail, 'humanReview' | 'reviewOutdated'>> & {
  record: Pick<PublicRunRecord, 'caseId' | 'input' | 'judge' | 'durationMs'> &
    Partial<Pick<PublicRunRecord, 'mode' | 'execution'>>;
};

export function reproductionCommand(mode: Mode, caseId: string): string {
  const command = 'npm.cmd run ' + mode;
  if (mode === 'demo' && labCases.some((item) => item.caseId === caseId)) return command;
  const known = (mode === 'real' ? meituCases : allLabCases).some((item) => item.caseId === caseId);
  return command + ' -- --case ' + (known ? caseId : '<用例编号>');
}

export function formatBugReport(batchId: string, run: BugReportRun): string {
  const { record: { caseId, mode, input, execution, judge, durationMs }, humanReview, reviewOutdated } = run;
  const field = (value: string) => publicText(value).replace(/[&<>]/g, (character) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[character] ?? character
  )).replace(/[!`*_[\]\\|]/g, '\\$&').replace(/[\r\n]+/g, ' ');
  const title = !execution || execution.status === 'SUCCESS' ? judge.verdict : execution.status;
  const severity = title === 'BAD' ? 'P1' : title === 'PASS' ? 'Info' : 'P2';
  return [
    '# [' + severity + '] ' + field(caseId) + ' · ' + title, '',
    '- 严重等级 ' + severity, '- 批次 ' + field(batchId), '- 用例 ' + field(caseId),
    '- 运行模式 ' + (mode ? mode + ' / ' + judge.source : '现场实测') + ' · ' + field(judge.model),
    '- 提示词 ' + field(input.prompt),
    ...(execution ? [
      '- 执行状态 ' + execution.status + (execution.errorCode ? ' · ' + field(execution.errorCode) : ''),
      '- 生成耗时 ' + (execution.generationMs === undefined ? '—' : execution.generationMs + ' ms'),
      '- 单次总耗时 ' + durationMs + ' ms',
      '- 定位方式 ' + (execution.locator ?? '—'),
      '- 定位回退 ' + (execution.fallbackUsed === undefined ? '—' : execution.fallbackUsed ? '已恢复' : '未使用'),
    ] : ['- 模型评测耗时 ' + durationMs + ' ms']),
    '- 裁判状态 ' + judge.status + (judge.errorCode ? ' · ' + field(judge.errorCode) : ''),
    '- 画质结论 ' + judge.verdict,
    '- 人工复核结论 ' + (humanReview ? reviewLabels[humanReview.decision] : '未提交') + (reviewOutdated ? '（裁判已更新）' : ''),
    '- 复核备注 ' + (humanReview?.note ? field(humanReview.note) : '—'), '',
    '## 五维评分', '', '|维度|分数（满分 5）|', '|---|---:|',
    ...dimensionKeys.map((key) => '|' + dimensions[key] + '|' + (judge.scores?.[key] ?? '—') + '|'),
    '', '## 缺陷证据', '',
    ...(judge.defects.length ? judge.defects.map(({ type, evidence }) => '- `' + type + '`（' + defectLabels[type] + '）' + field(evidence)) : ['暂无缺陷证据。']),
    '', mode ? '## 复现命令' : '## 复现步骤', '',
    ...(!mode ? ['在「现场实测」选择原图、生成图及本次使用的参考图，输入以上提示词并使用相同模型重新评测。'] :
      [...(judge.model === 'PixelGuard 示例裁判'
        ? ['在在线互动工作台选择对应模式及用例。', '', '本地启动命令', '', '```powershell', 'npm.cmd run web:mock']
        : [...(mode === 'real' ? ['确认美图权益、登录态和模型用量后再执行。', ''] : []),
          '```powershell', reproductionCommand(mode, caseId)]),
        '```']),
    '',
  ].join('\n');
}
import { allLabCases, labCases } from '../../cases/lab-cases.js';
import { meituCases } from '../../cases/meitu-cases.js';
import type { Mode } from '../contracts.js';
