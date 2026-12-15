import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { scanContentForSecrets } from '../../scripts/secrets-check.js';
import { RunBatchSchema } from '../contracts.js';
import type { Reporter, RunBatch, RunRecord } from '../contracts.js';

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
const executionLabels = {
  SUCCESS: '生成成功', FAILED: '执行失败', TIMEOUT: '生成超时', BLOCKED: '执行受阻', SKIPPED: '执行跳过',
} as const;
const verdictLabels = { PASS: '通过', BAD: '画质坏例', REVIEW: '待人工复核', UNJUDGED: '未评分' } as const;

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
    typeof value === 'string' && scanContentForSecrets('report', value).length ? '[REDACTED]' : value
  ))));
}

function imagePanel(label: string, path?: string): string {
  return `<figure>
    ${path ? `<img src="${escapeHtml(path)}" alt="${label}" width="512" height="512">` : '<div class="image-empty">暂无图像</div>'}
    <figcaption>${label}</figcaption>
  </figure>`;
}

function renderRecord(record: RunRecord): string {
  const { caseId, input, execution, output, judge, durationMs } = record;
  const kind = execution.status === 'SUCCESS' ? judge.verdict.toLowerCase() : 'execution';
  const scores = judge.scores;
  const scoreMarkup = scores ? `<dl class="scores">${Object.entries(dimensions).map(([key, label]) => {
    const score = scores[key as keyof typeof dimensions];
    return `<div><dt>${label}</dt><dd>${score}<small> / 5</small></dd></div>`;
  }).join('')}</dl>` : '';
  const defects = judge.defects.map(({ type, evidence }) => (
    `<li><strong>${type}</strong><span>${escapeHtml(evidence)}</span></li>`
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
  </article>`;
}

export class HtmlReporter implements Reporter {
  constructor(private readonly batchDir: string) {}

  async render(batch: RunBatch): Promise<string> {
    const clean = publicBatch(batch);
    const summary = summarizeBatch(clean);
    // 在 HTML 解析阶段，转义左尖括号以防内嵌 JSON 提前结束 script 元素。
    const json = JSON.stringify(clean).replaceAll('<', '\\u003c');
    const reportPath = join(this.batchDir, 'index.html');
    const sources = new Set(clean.records.map(({ judge }) => judge.source));
    if (!sources.size) sources.add(clean.mode === 'demo' ? 'replay' : 'live');
    const liveModels = [...new Set(clean.records.filter(({ judge }) => judge.source === 'live')
      .map(({ judge }) => judge.model))];
    const judgeBadges = [
      sources.has('replay') ? '<span class="mode replay">模拟裁判 / OFFLINE REPLAY</span>' : '',
      sources.has('live') ? '<span class="mode live">实时多模态裁判 / LIVE VLM</span>' : '',
    ].join('');
    const metrics = [
      ['总用例', summary.totalCases, '本批次执行次数'],
      ['生成成功率', percent(summary.executionSuccessRate), summary.executionSuccessCount + ' / ' + summary.totalCases + ' 次执行'],
      ['画质坏例率', percent(summary.badRate), summary.badCount + ' / ' + summary.judgedCount + ' 次裁判'],
      ['待人工复核', summary.reviewCount, '条已评分用例'],
      ['平均耗时', Math.round(summary.averageDurationMs) + ' ms', '全部用例的单次总耗时'],
    ];
    await writeFile(reportPath, `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src file: 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
  <title>PixelGuard AI 商品图巡检 · ${escapeHtml(clean.batchId)}</title>
  <style>
    :root { color-scheme: light; font-family: system-ui, "Microsoft YaHei", sans-serif; color: #162638; background: #edf2f6; }
    * { box-sizing: border-box; }
    body { margin: 0; }
    .wrap { width: min(1120px, calc(100% - 40px)); margin-inline: auto; }
    header { padding: 24px 0 36px; background: #142b40; color: #f7fafc; }
    .header-row, .case-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .brand { color: #a6e5d4; font-weight: 700; }
    .mode { padding: 8px 12px; border-radius: 7px; font-size: 13px; font-weight: 800; }
    .mode.replay { background: #ffe0a6; color: #593606; }
    .mode.live { background: #a6e5d4; color: #12533f; }
    h1 { margin: 16px 0 6px; font-size: clamp(26px, 4vw, 42px); }
    header p { margin: 0; color: #d1e0eb; }
    main { padding: 24px 0 48px; }
    .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
    .metric, .case { background: #fff; border: 1px solid #d5dfe7; border-radius: 14px; }
    .metric { padding: 16px; display: grid; gap: 5px; }
    .metric strong { font-size: 26px; font-variant-numeric: tabular-nums; }
    small, dt, figcaption, #filter-count { color: #4d6274; }
    .toolbar { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin: 24px 0 14px; }
    nav, .badges { display: flex; gap: 8px; flex-wrap: wrap; }
    button { font: inherit; cursor: pointer; border: 1px solid #b9cbd8; background: #fff; color: #264154; border-radius: 8px; padding: 7px 13px; }
    button[aria-pressed="true"] { background: #135d52; border-color: #135d52; color: white; }
    .case { padding: 20px; margin-bottom: 14px; }
    .case h2 { margin: 0; font-size: 20px; }
    .tag { font-size: 13px; font-weight: 650; border-radius: 8px; padding: 4px 9px; background: #e9eff4; }
    [data-kind="pass"] .verdict { color: #12533f; background: #def2e8; }
    [data-kind="bad"] .verdict { color: #8a1e37; background: #ffe8eb; }
    [data-kind="review"] .verdict, [data-kind="execution"] .tag:first-child { color: #68450f; background: #fff0d2; }
    .prompt { color: #41576c; margin: 10px 0 14px; overflow-wrap: anywhere; }
    .comparison { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; max-width: 700px; }
    .comparison.with-reference { grid-template-columns: repeat(3, minmax(0, 1fr)); max-width: 1056px; }
    @media (max-width: 520px) { .comparison.with-reference { grid-template-columns: minmax(0, 1fr); } }
    figure { margin: 0; }
    figure img, .image-empty { width: 100%; height: auto; aspect-ratio: 1; display: block; object-fit: contain; border: 1px solid #d9e3eb; border-radius: 9px; }
    .image-empty { display: grid; place-items: center; background: #f1f5f8; color: #4d6274; }
    figcaption { font-size: 13px; margin-top: 6px; }
    .facts, .scores { display: flex; flex-wrap: wrap; gap: 12px 24px; margin: 16px 0 0; }
    dl dt { font-size: 13px; }
    dl dd { margin: 3px 0 0; font-weight: 700; }
    .scores { padding: 12px; background: #eef5f8; border-radius: 8px; }
    .summary { margin-bottom: 0; }
    .defects { padding-left: 22px; margin-bottom: 0; }
    .defects strong { display: block; font-size: 12px; color: #8a1e37; }
    .defects li + li { margin-top: 8px; }
    [hidden] { display: none !important; }
  </style>
</head>
<body>
  <header><div class="wrap">
    <div class="header-row"><span class="brand">PixelGuard AI</span><div class="badges">${judgeBadges}</div></div>
    <h1>商品图巡检报告</h1>
    <p>批次 ${escapeHtml(clean.batchId)}</p>
    ${liveModels.length ? `<p>模式 ${clean.mode} · 裁判模型 ${escapeHtml(liveModels.join('、'))}</p>` : ''}
  </div></header>
  <main class="wrap">
    <section class="metrics" aria-label="批次指标">
      ${metrics.map(([label, value, note]) => `<div class="metric"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`).join('')}
    </section>
    <div class="toolbar">
      <nav aria-label="用例筛选">
        <button type="button" data-filter="all" aria-pressed="true">全部</button>
        <button type="button" data-filter="bad" aria-pressed="false">画质坏例</button>
        <button type="button" data-filter="execution" aria-pressed="false">执行异常</button>
        <button type="button" data-filter="pass" aria-pressed="false">通过</button>
      </nav>
      <span id="filter-count" role="status">${summary.totalCases} 条用例</span>
    </div>
    <section aria-label="用例结果">${clean.records.map(renderRecord).join('')}</section>
  </main>
  <script id="pg-data" type="application/json">${json}</script>
  <script>
    const filters = document.querySelectorAll('[data-filter]');
    const records = document.querySelectorAll('article[data-kind]');
    for (const filter of filters) {
      filter.addEventListener('click', () => {
        for (const button of filters) button.setAttribute('aria-pressed', String(filter === button));
        let visible = 0;
        for (const record of records) {
          record.hidden = filter.dataset.filter !== 'all' && record.dataset.kind !== filter.dataset.filter;
          if (!record.hidden) visible++;
        }
        document.getElementById('filter-count').textContent = visible + ' 条用例';
      });
    }
  </script>
</body>
</html>
`, 'utf8');
    return reportPath;
  }
}
