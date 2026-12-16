import { defectLabels, dimensionKeys, dimensions, reviewLabels } from './metrics.js';
import type { WebRunDetail } from './web-contracts.js';

export function publicText(value: string): string {
  const path = /\b[a-z]:[\\/]|\\\\[^\\\s]|file:\/|(?:^|[\s"'(=：])\/(?![\s/])(?:[^\s<>/]+\/|[^\s<>/]+\.[a-z0-9]+)/iu;
  const credential = /\bhttps?:\/\/(?:[^/\s]+:[^/\s]+@|[^\s]*[?&](?:token|api[_-]?key|access_token|signature)=)|\b(?:api[_-]?key|authorization|password|cookie|access[_-]?token)\s*[:=]|\bbearer\s+/i;
  const token = /\bsk-[A-Za-z0-9._-]{16,}|BEGIN [A-Z0-9 ]*PRIVATE KEY/;
  return path.test(value) || credential.test(value) || token.test(value) ? '[REDACTED]' : value;
}

export function formatBugReport(batchId: string, run: WebRunDetail): string {
  const { record: { caseId, mode, input, execution, judge, durationMs }, humanReview, reviewOutdated } = run;
  const field = (value: string) => publicText(value).replace(/[&<>]/g, (character) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[character] ?? character
  )).replace(/[!`*_[\]\\|]/g, '\\$&').replace(/[\r\n]+/g, ' ');
  const title = execution.status === 'SUCCESS' ? judge.verdict : execution.status;
  const severity = title === 'BAD' ? 'P1' : title === 'PASS' ? 'Info' : 'P2';
  const caseArgument = /^(LAB-0[1-7]|MT-0[1-3])$/.test(caseId) ? caseId : '<用例编号>';
  return [
    '# [' + severity + '] ' + field(caseId) + ' · ' + title, '',
    '- 严重等级 ' + severity, '- 批次 ' + field(batchId), '- 用例 ' + field(caseId),
    '- 运行模式 ' + mode + ' / ' + judge.source + ' · ' + field(judge.model),
    '- 提示词 ' + field(input.prompt),
    '- 执行状态 ' + execution.status + (execution.errorCode ? ' · ' + field(execution.errorCode) : ''),
    '- 生成耗时 ' + (execution.generationMs === undefined ? '—' : execution.generationMs + ' ms'),
    '- 单次总耗时 ' + durationMs + ' ms',
    '- 定位方式 ' + (execution.locator ?? '—'),
    '- 定位回退 ' + (execution.fallbackUsed === undefined ? '—' : execution.fallbackUsed ? '已恢复' : '未使用'),
    '- 裁判状态 ' + judge.status + (judge.errorCode ? ' · ' + field(judge.errorCode) : ''),
    '- 画质结论 ' + judge.verdict,
    '- 人工复核结论 ' + (humanReview ? reviewLabels[humanReview.decision] : '未提交') + (reviewOutdated ? '（裁判已更新）' : ''),
    '- 复核备注 ' + (humanReview?.note ? field(humanReview.note) : '—'), '',
    '## 五维评分', '', '|维度|分数（满分 5）|', '|---|---:|',
    ...dimensionKeys.map((key) => '|' + dimensions[key] + '|' + (judge.scores?.[key] ?? '—') + '|'),
    '', '## 缺陷证据', '',
    ...(judge.defects.length ? judge.defects.map(({ type, evidence }) => '- `' + type + '`（' + defectLabels[type] + '）' + field(evidence)) : ['暂无缺陷证据。']),
    '', '## 复现命令', '',
    ...(judge.model === 'PixelGuard Mock' ? ['模拟数据。在 Web 工作台选择对应模式及用例。', '', '```powershell', 'npm.cmd run web:mock'] :
      [...(mode === 'real' ? ['确认美图权益、登录态和模型用量后再执行。', ''] : []),
        '```powershell', 'npm.cmd run ' + mode + (mode === 'demo' && !/^LAB-0[67]$/.test(caseId) ? '' : ' -- --case ' + caseArgument)]),
    '```', '',
  ].join('\n');
}
