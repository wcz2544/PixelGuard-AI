import { randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { writeAtomicText } from '../storage/sidecar.js';
import { extname, join } from 'node:path';
import { scanContentForSecrets } from '../../scripts/secrets-check.js';
import { assertMidsceneRunDir } from '../config.js';
import { RunBatchSchema } from '../contracts.js';
import type { QualityScores, Reporter, RunBatch, RunRecord } from '../contracts.js';
import { dashboardScript, dashboardStyles } from './dashboard-assets.js';

export function summarizeBatch(batch: RunBatch) {
  const totalCases = batch.records.length;
  const successful = batch.records.filter((record) => record.execution.status === 'SUCCESS');
  const judged = successful.filter((record) => record.judge.status === 'SUCCESS');
  const judgedCount = judged.length;
  const badCount = judged.filter((record) => record.judge.verdict === 'BAD').length;
  return {
    totalCases,
    executionSuccessCount: successful.length,
    executionSuccessRate: totalCases ? successful.length / totalCases : 0,
    judgedCount,
    badCount,
    reviewCount: judged.filter((record) => record.judge.verdict === 'REVIEW').length,
    passCount: judged.filter((record) => record.judge.verdict === 'PASS').length,
    badRate: judgedCount ? badCount / judgedCount : 0,
    averageDurationMs: totalCases ? batch.records.reduce((sum, record) => sum + record.durationMs, 0) / totalCases : 0,
  };
}

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => entities[character as keyof typeof entities]);
const percent = (rate: number) => new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 }).format(rate);

const dimensions = {
  adherence: '提示遵循', fidelity: '主体保真', structure: '结构合理', visual: '视觉质量', coherence: '场景协调',
} as const;

const dimensionKeys = Object.keys(dimensions) as (keyof QualityScores)[];
const defectLabels = {
  PROMPT_MISMATCH: '提示偏差',
  SUBJECT_DRIFT: '主体偏移',
  STRUCTURE_ERROR: '结构异常',
  VISUAL_ARTIFACT: '视觉瑕疵',
  COHERENCE_ERROR: '场景失调',
  TEXT_ERROR: '文字错误',
  OTHER: '其他缺陷',
} satisfies Record<RunRecord['judge']['defects'][number]['type'], string>;

export function summarizeQuality(batch: RunBatch) {
  const totals: QualityScores = { adherence: 0, fidelity: 0, structure: 0, visual: 0, coherence: 0 };
  const counts = new Map<keyof typeof defectLabels, number>();
  let judgedCount = 0;
  for (const { judge } of batch.records) {
    if (judge.status !== 'SUCCESS' || !judge.scores) continue;
    judgedCount++;
    for (const key of dimensionKeys) totals[key] += judge.scores[key];
    for (const { type } of judge.defects) counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return {
    judgedCount,
    averages: judgedCount ? dimensionKeys.map((key) => ({
      key, label: dimensions[key], score: totals[key] / judgedCount,
    })) : [],
    defects: [...counts].map(([type, count]) => ({ type, label: defectLabels[type], count }))
      .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
  };
}

function radarPoint(index: number, radius: number) {
  const angle = (index * 2 / dimensionKeys.length - 0.5) * Math.PI;
  return { x: 210 + radius * Math.cos(angle), y: 124 + radius * Math.sin(angle) };
}

function renderRadar(averages: ReturnType<typeof summarizeQuality>['averages']): string {
  if (!averages.length) return '<p class="chart-empty">暂无已裁判数据</p>';
  const points = (radii: number[]) => radii.map((radius, index) => {
    const { x, y } = radarPoint(index, radius);
    return x.toFixed(2) + ',' + y.toFixed(2);
  }).join(' ');
  const grid = [1, 2, 3, 4, 5].map((level) => {
    const radius = level * 15;
    return '<polygon class="radar-grid" points="' + points(Array(5).fill(radius)) + '"/>';
  }).join('');
  const values = averages.map(({ score }) => score * 15);
  const axes = averages.map(({ label, score }, index) => {
    const axis = radarPoint(index, 75);
    const dot = radarPoint(index, score * 15);
    const caption = radarPoint(index, 99);
    const anchor = index === 0 ? 'middle' : index < 3 ? 'start' : 'end';
    return {
      axis: '<line class="radar-grid" x1="210" y1="124" x2="' + axis.x + '" y2="' + axis.y + '"/>',
      label: '<text x="' + caption.x + '" y="' + caption.y + '" text-anchor="' + anchor
        + '" class="radar-caption">' + label + '<tspan x="' + caption.x + '" dy="17" class="chart-value">'
        + score.toFixed(2) + '</tspan></text>',
      dot: '<circle cx="' + dot.x + '" cy="' + dot.y + '" r="4" class="radar-dot"/>',
    };
  });
  return '<svg data-chart="radar" viewBox="0 0 420 240" role="img" aria-label="五维质量平均分，满分 5">'
    + grid + axes.map(({ axis }) => axis).join('')
    + '<polygon class="radar-value" points="' + points(values) + '"/>'
    + axes.map(({ label, dot }) => label + dot).join('') + '</svg>';
}

function renderDefects(defects: ReturnType<typeof summarizeQuality>['defects']): string {
  const first = defects[0];
  if (!first) return '<p class="chart-empty positive">本批次未检出画质缺陷</p>';
  const rows = defects.map(({ type, label, count }, index) => {
    const y = index * 38 + 4;
    const length = count / first.count * 192;
    return '<g transform="translate(0 ' + y + ')"><text x="0" y="12" class="defect-label">' + label
      + '</text><text x="0" y="26" class="defect-code">' + type + '</text>'
      + '<rect x="148" y="8" width="192" height="12" rx="6" class="bar-track"/>'
      + '<rect x="148" y="8" width="' + length + '" height="12" rx="6" class="bar-value"/>'
      + '<text x="365" y="18" text-anchor="end" class="chart-value">' + count + '</text></g>';
  });
  return '<svg data-chart="defects" viewBox="0 0 370 ' + (defects.length * 38 + 4)
    + '" role="img" aria-label="缺陷类型分布，按出现次数排序">' + rows.join('') + '</svg>';
}
const executionLabels = {
  SUCCESS: '生成成功', FAILED: '执行失败', TIMEOUT: '生成超时', BLOCKED: '执行受阻', SKIPPED: '执行跳过',
} as const;
const verdictLabels = { PASS: '通过', BAD: '画质坏例', REVIEW: '待人工复核', UNJUDGED: '未评分' } as const;

function publicText(value: string): string {
  // 绝对路径也可能出现在提示词、错误消息或裁判证据里。
  const localPath = /\b[a-z]:[\\/]|\\\\[^\\\s]|file:\/|(?:^|[\s"'(=：])\/(?![\/\s])(?:[^\s<>/]+\/|[^\s<>/]+\.[a-z0-9]+)/iu;
  const credentialInUrl = /\bhttps?:\/\/(?:[^/\s]+:[^/\s]+@|[^\s]*[?&](?:token|api[_-]?key|access_token|signature)=)/i;
  return localPath.test(value) || credentialInUrl.test(value) || scanContentForSecrets('report', value).length
    ? '[REDACTED]' : value;
}

function caseKind(record: RunRecord): 'execution' | 'bad' | 'review' | 'pass' {
  if (record.execution.status !== 'SUCCESS') return 'execution';
  if (record.judge.verdict === 'BAD') return 'bad';
  return record.judge.verdict === 'PASS' ? 'pass' : 'review';
}

export function formatBugReportMarkdown(batch: RunBatch, record: RunRecord): string {
  const { input, execution, judge, durationMs, caseId } = record;
  const field = (value: string) => {
    const clean = publicText(value);
    if (clean === '[REDACTED]') return clean;
    return clean.replace(/[&<>]/g, (character) => entities[character as keyof typeof entities])
      .replace(/[!`*_[\]\\|]/g, '\\$&')
      .replace(/\r\n|\r|\n/g, ' ');
  };
  const kind = caseKind(record);
  const severity = kind === 'bad' ? 'P1' : kind === 'pass' ? 'Info' : 'P2';
  const title = kind === 'execution' ? executionLabels[execution.status] : verdictLabels[judge.verdict];
  const mode = judge.source === 'live' ? 'LIVE VLM' : 'OFFLINE REPLAY';
  const availableCase = batch.mode === 'real' ? /^MT-0[1-3]$/ : /^LAB-0[1-7]$/;
  const command = batch.mode === 'demo' && !/^LAB-0[67]$/.test(caseId) ? 'npm.cmd run demo' : 'npm.cmd run ' + batch.mode
    + ' -- --case ' + (availableCase.test(caseId) ? caseId : '<用例编号>');
  const scores = dimensionKeys.map((key) => '|' + dimensions[key] + '|' + (judge.scores?.[key] ?? '—') + '|');
  const evidence = judge.defects.map(({ type, evidence }) => '- `' + type + '`（' + defectLabels[type] + '）' + field(evidence));
  return [
    '# [' + severity + '] ' + field(caseId) + ' · ' + title,
    '',
    '- 严重等级 ' + severity,
    '- 批次 ' + field(batch.batchId),
    '- 用例 ' + field(caseId),
    '- 运行模式 ' + batch.mode + ' / ' + mode + ' · ' + field(judge.model),
    '- 提示词 ' + field(input.prompt),
    '- 执行状态 ' + execution.status + (execution.errorCode ? ' · ' + field(execution.errorCode) : ''),
    '- 生成耗时 ' + (execution.generationMs === undefined ? '—' : execution.generationMs + ' ms'),
    '- 单次总耗时 ' + durationMs + ' ms',
    '- 定位方式 ' + (execution.locator ?? '—'),
    '- 定位回退 ' + (execution.fallbackUsed === undefined ? '—' : execution.fallbackUsed ? '已恢复' : '未使用'),
    '- 裁判状态 ' + judge.status + (judge.errorCode ? ' · ' + field(judge.errorCode) : ''),
    '- 画质结论 ' + judge.verdict,
    '',
    '## 五维评分',
    '',
    '|维度|分数（满分 5）|',
    '|---|---:|',
    ...scores,
    '',
    '## 缺陷证据',
    '',
    ...(evidence.length ? evidence : [judge.status === 'SUCCESS' ? '未检出缺陷。' : '未获得画质证据。']),
    '',
    '## 复现命令',
    '',
    ...(batch.mode === 'real' ? ['确认美图权益、登录态和模型用量后再执行。', ''] : []),
    '```powershell',
    command,
    '```',
    '',
  ].join('\n');
}

function reportImagePath(path?: string): string | undefined {
  const relativePath = path?.replace(/^\.\//, '');
  return relativePath && /^images\/[A-Za-z0-9_-]+\.png$/.test(relativePath) ? './' + relativePath : undefined;
}

function publicBatch(batch: RunBatch): RunBatch {
  const clean = RunBatchSchema.parse(batch);
  for (const record of clean.records) {
    delete record.midsceneReportPath;
    record.input.imagePath = reportImagePath(record.input.imagePath);
    record.input.referenceImagePath = reportImagePath(record.input.referenceImagePath);
    const outputPath = reportImagePath(record.output.image?.path);
    record.output.image = record.output.image && outputPath ? { ...record.output.image, path: outputPath } : null;
  }
  // 批次结构不含配置或认证对象。自由文本也经过现有敏感信息规则检查。
  return RunBatchSchema.parse(JSON.parse(JSON.stringify(clean, (_key, value: unknown) => (
    typeof value === 'string' ? publicText(value) : value
  ))));
}

async function copyReplay(batchDir: string, record: RunRecord): Promise<string | undefined> {
  const { midsceneReportPath, caseId } = record;
  if (!midsceneReportPath || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(caseId) || caseId !== publicText(caseId)
    || /^[\\/]{2}/.test(midsceneReportPath) || extname(midsceneReportPath).toLowerCase() !== '.html') return;
  let source: string;
  try {
    assertMidsceneRunDir(midsceneReportPath);
    source = await realpath(midsceneReportPath);
    if (/^[\\/]{2}/.test(source) || extname(source).toLowerCase() !== '.html' || !(await stat(source)).isFile()) return;
  } catch {
    // 回放可选，源文件可能已从本机清理或不可读。
    return;
  }
  const directory = join(await realpath(batchDir), 'replays');
  await mkdir(directory, { recursive: true });
  if (await realpath(directory) !== directory) return;
  const fileName = caseId + '-midscene.html';
  const temporary = join(directory, randomUUID() + '.tmp');
  try {
    await copyFile(source, temporary);
    // 替换批次内的回放时，不沿已有同名文件的符号链接写入。
    await rename(temporary, join(directory, fileName));
  } finally {
    await rm(temporary, { force: true });
  }
  return './replays/' + fileName;
}

function imagePanel(label: string, path?: string): string {
  return `<figure>
    ${path ? `<button class="image-trigger" type="button" data-compare aria-label="放大${label}"><img src="${escapeHtml(path)}" alt="${label}" width="512" height="512"></button>` : '<div class="image-empty">暂无图像</div>'}
    <figcaption>${label}</figcaption>
  </figure>`;
}

function renderRecord(batch: RunBatch, record: RunRecord, replayPath?: string): string {
  const { caseId, input, execution, output, judge, durationMs } = record;
  const kind = caseKind(record);
  const scores = judge.scores;
  const scoreMarkup = scores ? `<dl class="scores">${Object.entries(dimensions).map(([key, label]) => {
    const score = scores[key as keyof typeof dimensions];
    return `<div><dt>${label}</dt><dd>${score}<small> / 5</small></dd></div>`;
  }).join('')}</dl>` : '';
  const defects = judge.defects.map(({ type, evidence }) => (
    `<li><strong>${defectLabels[type]} · ${type}</strong><span>${escapeHtml(evidence)}</span></li>`
  )).join('');
  const generation = execution.generationMs === undefined ? '—' : execution.generationMs + ' ms';
  const fallback = execution.fallbackUsed === undefined ? '—' : execution.fallbackUsed ? '已恢复' : '未使用';
  const locator = execution.locator ?? '—';
  const reference = input.referenceImagePath ? imagePanel('参考场景图', input.referenceImagePath) : '';
  return `<article class="case" data-case-id="${escapeHtml(caseId)}" data-kind="${kind}">
    <div class="case-heading">
      <h2>${escapeHtml(caseId)}</h2>
      <div class="badges">
        <span class="tag">${executionLabels[execution.status]} · ${execution.status}</span>
        <span class="tag verdict">${verdictLabels[judge.verdict]}</span>
      </div>
    </div>
    <p class="prompt">${escapeHtml(input.prompt)}</p>
    <div class="comparison${reference ? ' with-reference' : ''}">${imagePanel('商品原图', input.imagePath)}${reference}${imagePanel('生成图', output.image?.path)}</div>
    <dl class="facts">
      <div><dt>生成耗时</dt><dd>${generation}</dd></div>
      <div><dt>单次总耗时</dt><dd>${durationMs} ms</dd></div>
      <div><dt>定位方式</dt><dd>${locator}</dd></div>
      <div><dt>定位回退</dt><dd>${fallback}</dd></div>
      <div><dt>裁判状态</dt><dd>${judge.status}</dd></div>
      ${execution.errorCode ? `<div><dt>执行错误</dt><dd>${escapeHtml(execution.errorCode)}</dd></div>` : ''}
      ${judge.errorCode ? `<div><dt>裁判错误</dt><dd>${escapeHtml(judge.errorCode)}</dd></div>` : ''}
    </dl>
    ${scoreMarkup}
    ${judge.summary ? `<p class="summary">${escapeHtml(judge.summary)}</p>` : ''}
    ${defects ? `<ul class="defects">${defects}</ul>` : ''}
    ${!scoreMarkup ? '<p class="judgment-empty" hidden>暂无五维评分和画质证据。</p>' : ''}
    <div class="actions">
      <button type="button" data-compare>放大对比</button>
      <button type="button" class="${kind === 'bad' || kind === 'execution' ? 'urgent' : 'copy'}" data-bug-markdown="${escapeHtml(formatBugReportMarkdown(batch, record))}">复制 Bug 单</button>
      ${replayPath ? `<a class="action-link" href="${replayPath}" target="_blank" rel="noopener noreferrer">查看 Midscene 视觉回放</a>` : ''}
    </div>
    <textarea class="bug-preview" aria-label="Bug 单 Markdown，按 Ctrl+C 复制" readonly hidden></textarea>
  </article>`;
}

export class HtmlReporter implements Reporter {
  constructor(private readonly batchDir: string, private readonly copyExternalReplays = true) {}

  async render(batch: RunBatch): Promise<string> {
    const clean = publicBatch(batch);
    const summary = summarizeBatch(clean);
    const quality = summarizeQuality(clean);
    // HTML 解析时，转义左尖括号以防 JSON 提前结束 script 元素。
    const json = JSON.stringify(clean).replaceAll('<', '\\u003c');
    const reportPath = join(this.batchDir, 'index.html');
    const sources = new Set(clean.records.map(({ judge }) => judge.source));
    if (!sources.size) sources.add(clean.mode === 'demo' ? 'replay' : 'live');
    const liveModels = [...new Set(clean.records.filter(({ judge }) => judge.source === 'live')
      .map(({ judge }) => judge.model))];
    const judgeBadges = [
      sources.has('replay') ? '<span class="mode replay">模拟裁判 / OFFLINE REPLAY</span>' : '',
      sources.has('live') ? '<span class="mode live">实时多模态裁判 / LIVE VLM · '
        + escapeHtml(liveModels.join('、') || '模型待记录') + '</span>' : '',
    ].join('');
    const metrics = [
      ['总用例', summary.totalCases, '本批次执行次数'],
      ['生成成功率', percent(summary.executionSuccessRate), summary.executionSuccessCount + ' / ' + summary.totalCases + ' 次执行'],
      ['画质坏例率', percent(summary.badRate), summary.badCount + ' / ' + summary.judgedCount + ' 次裁判'],
      ['待人工复核', summary.reviewCount, '条已评分用例'],
      ['平均耗时', Math.round(summary.averageDurationMs) + ' ms', '全部用例的单次总耗时'],
    ];
    const kinds = clean.records.map(caseKind);
    const filters = [
      ['all', '全部', summary.totalCases],
      ['bad', '画质坏例', summary.badCount],
      ['review', '待复核', kinds.filter((kind) => kind === 'review').length],
      ['execution', '执行异常', kinds.filter((kind) => kind === 'execution').length],
      ['pass', '通过', summary.passCount],
    ];
    const cards: string[] = [];
    for (const [index, record] of clean.records.entries()) {
      const original = batch.records[index];
      const name = record.caseId + '-midscene.html';
      const replay = this.copyExternalReplays && original ? await copyReplay(this.batchDir, original) :
        /^[A-Za-z0-9_-]+$/.test(record.caseId) &&
          (await lstat(join(this.batchDir, 'replays', name)).catch(() => undefined))?.isFile() ? './replays/' + name : undefined;
      cards.push(renderRecord(clean, record, replay));
    }
    await writeAtomicText(reportPath, `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src file: 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
  <title>PixelGuard AI 商品图巡检 · ${escapeHtml(clean.batchId)}</title>
  <style>${dashboardStyles}</style>
</head>
<body>
  <header class="hero"><div class="wrap">
    <div class="header-row"><span class="brand">PixelGuard AI</span><div class="badges">${judgeBadges}</div></div>
    <h1>商品图质检看板</h1>
    <p>批次 ${escapeHtml(clean.batchId)}</p>
    ${liveModels.length ? `<p>模式 ${clean.mode} · 裁判模型 ${escapeHtml(liveModels.join('、'))}</p>` : ''}
  </div></header>
  <main class="wrap">
    <section class="metrics" aria-label="批次指标">
      ${metrics.map(([label, value, note]) => `<div class="metric"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`).join('')}
    </section>
    <section class="charts" aria-label="质量分析">
      <div class="chart">
        <div class="chart-heading"><h2>五维质量平均分</h2><small>${quality.judgedCount} 条已裁判 · 满分 5</small></div>
        ${renderRadar(quality.averages)}
      </div>
      <div class="chart">
        <div class="chart-heading"><h2>缺陷类型分布</h2><small>按出现次数统计</small></div>
        ${renderDefects(quality.defects)}
      </div>
    </section>
    <div class="toolbar">
      <nav aria-label="用例筛选">
        ${filters.map(([kind, label, count]) => `<button type="button" data-filter="${kind}" aria-pressed="${kind === 'all'}">${label} <span class="count">${count}</span></button>`).join('')}
      </nav>
      <span id="filter-count" role="status">${summary.totalCases} 条用例</span>
    </div>
    <section aria-label="用例结果">${cards.join('')}</section>
  </main>
  <dialog id="comparison-dialog" aria-labelledby="comparison-title">
    <div class="dialog-inner">
      <div class="dialog-heading"><h2 id="comparison-title"></h2><button type="button" class="dialog-close">关闭</button></div>
      <div id="comparison-body"></div>
    </div>
  </dialog>
  <script id="pg-data" type="application/json">${json}</script>
  <script>${dashboardScript}</script>
</body>
</html>
`);
    return reportPath;
  }
}
