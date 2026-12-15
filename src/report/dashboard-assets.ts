export const dashboardStyles = String.raw`
  :root {
    color-scheme: light;
    font-family: Inter, system-ui, "Microsoft YaHei", sans-serif;
    color: #152639;
    background: #f1f5f9;
    --line: #dbe4ed;
    --muted: #4e6377;
    --teal: #12685b;
  }
  * { box-sizing: border-box; }
  body { margin: 0; }
  .wrap { width: min(1184px, calc(100% - 48px)); margin-inline: auto; }
  .hero { padding: 24px 0 54px; color: #fff; background: radial-gradient(ellipse at top right, #244c59, transparent 65%), #132738; }
  .header-row, .case-heading, .toolbar, .dialog-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .brand { color: #c6f4e8; font-weight: 800; letter-spacing: .07em; }
  .mode { padding: 7px 12px; border-radius: 99px; font-size: 12px; font-weight: 750; overflow-wrap: anywhere; }
  .mode.replay { background: #ffe0a6; color: #593606; }
  .mode.live { background: #a6e5d4; color: #12533f; }
  h1 { margin: 27px 0 8px; font-size: clamp(28px, 4vw, 45px); letter-spacing: -.025em; }
  .hero p { margin: 4px 0; color: #d1e0eb; overflow-wrap: anywhere; }
  main { margin-top: -29px; padding-bottom: 48px; }
  .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(143px, 1fr)); gap: 12px; }
  .metric, .case, .chart { background: #fff; border: 1px solid var(--line); border-radius: 16px; box-shadow: 0 4px 16px #13273808; }
  .metric { padding: 15px 18px; display: grid; gap: 5px; font-size: 14px; }
  .metric strong { font-size: clamp(20px, 2.9vw, 30px); font-variant-numeric: tabular-nums; }
  small, dt, figcaption, #filter-count { color: var(--muted); }
  .charts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-top: 14px; }
  .chart { padding: 18px 22px; display: flex; flex-direction: column; min-height: 240px; }
  .chart-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 6px 14px; flex-wrap: wrap; }
  .chart h2 { margin: 0; font-size: 17px; }
  .chart svg { display: block; width: min(100%, 420px); height: auto; margin: auto; overflow: visible; }
  .chart svg[data-chart="defects"] { width: min(100%, 370px); margin-block: auto; }
  .radar-grid { fill: none; stroke: #d7e4ed; }
  .radar-value { fill: #10a88b32; stroke: #117968; stroke-width: 2; }
  .radar-dot { fill: #117968; stroke: #fff; stroke-width: 1.5; }
  .radar-caption, .defect-label { fill: #263b50; font-size: 13px; }
  .chart-value { fill: #12685b; font-size: 13px; font-weight: 750; }
  .defect-code { fill: #566b80; font-size: 9.5px; font-family: ui-monospace, monospace; }
  .bar-track { fill: #edf2f7; }
  .bar-value { fill: #c85067; }
  .chart-empty { margin: auto; padding: 14px 20px; border-radius: 10px; background: #f1f5f9; color: var(--muted); text-align: center; }
  .chart-empty.positive { background: #e8f5ef; color: #1e6251; }
  .toolbar { margin: 24px 0 14px; }
  nav, .badges, .actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  button, .action-link { font: inherit; cursor: pointer; border: 1px solid #c9d6e2; background: #fff; color: #223d53; border-radius: 9px; padding: 8px 12px; }
  button:hover, .action-link:hover { border-color: var(--teal); }
  button:focus-visible, a:focus-visible, textarea:focus-visible { outline: 2px solid #127c6a; outline-offset: 3px; }
  button[aria-pressed="true"] { background: var(--teal); border-color: var(--teal); color: white; }
  .count { margin-inline-start: 4px; font-size: .85em; font-variant-numeric: tabular-nums; }
  .case { padding: 20px; margin-bottom: 14px; }
  .case[data-kind="bad"] { border-inline-start: 4px solid #c85067; }
  .case h2, .dialog-heading h2 { margin: 0; font-size: 20px; overflow-wrap: anywhere; }
  .tag { font-size: 13px; font-weight: 650; border-radius: 7px; padding: 4px 9px; background: #e9eff4; }
  [data-kind="pass"] .verdict { color: #12533f; background: #def2e8; }
  [data-kind="bad"] .verdict { color: #8a1e37; background: #ffe8eb; }
  [data-kind="review"] .verdict, [data-kind="execution"] .tag:first-child { color: #68450f; background: #fff0d2; }
  .prompt { color: #3c536a; margin: 10px 0 16px; line-height: 1.6; overflow-wrap: anywhere; }
  .comparison { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; max-width: 744px; }
  .comparison.with-reference { grid-template-columns: repeat(3, minmax(0, 1fr)); max-width: 100%; }
  figure { margin: 0; }
  figure img, .image-empty { width: 100%; height: auto; aspect-ratio: 1; display: block; object-fit: contain; border: 1px solid var(--line); border-radius: 10px; background: #f3f6f9; }
  .image-trigger { display: block; width: 100%; padding: 0; border: 0; background: transparent; cursor: zoom-in; }
  .image-trigger:hover img { border-color: var(--teal); }
  .image-empty { display: grid; place-items: center; color: var(--muted); }
  figcaption { font-size: 13px; margin-top: 6px; }
  .facts, .scores { display: flex; flex-wrap: wrap; gap: 12px 24px; margin: 16px 0 0; }
  .facts { padding-top: 14px; border-top: 1px solid var(--line); }
  dl dt { font-size: 13px; }
  dl dd { margin: 3px 0 0; font-weight: 700; overflow-wrap: anywhere; }
  .scores { padding: 12px 15px; background: #edf6f5; border-radius: 10px; }
  .summary, .defects { line-height: 1.6; overflow-wrap: anywhere; }
  .defects { padding-left: 20px; }
  .defects strong { display: block; font-size: 12px; color: #8a1e37; }
  .defects li + li { margin-top: 6px; }
  .actions { margin-top: 16px; font-size: 14px; }
  .action-link { text-decoration: none; }
  .urgent { background: #fff1f2; border-color: #edc2cb; color: #82253b; font-weight: 700; }
  .bug-preview { margin-top: 12px; padding: 10px; width: 100%; min-height: 12em; border: 1px solid var(--line); border-radius: 8px; }
  .copy-buffer { position: fixed; top: 0; left: -10000px; }
  dialog { width: min(1160px, calc(100% - 32px)); max-height: calc(100% - 32px); padding: 0; color: inherit; border: 1px solid var(--line); border-radius: 18px; box-shadow: 0 20px 70px #10263855; }
  dialog::backdrop { background: #0d1c2bba; }
  .dialog-inner { padding: 20px; }
  .dialog-close { margin-inline-start: auto; }
  dialog .comparison { max-width: 100%; }
  dialog figure img, dialog .image-empty { max-height: 58vh; }
  [hidden] { display: none !important; }
  @media (max-width: 690px) {
    .wrap { width: calc(100% - 24px); }
    .charts { grid-template-columns: 1fr; }
    .mode { border-radius: 8px; }
  }
  @media (max-width: 520px) {
    .case, .dialog-inner { padding: 14px; }
    .comparison.with-reference { grid-template-columns: minmax(0, 1fr); }
  }
`;
export const dashboardScript = String.raw`
  const filters = document.querySelectorAll('[data-filter]');
  const records = document.querySelectorAll('article[data-kind]');
  const dialog = document.getElementById('comparison-dialog');
  const dialogBody = document.getElementById('comparison-body');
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

  function openComparison(record) {
    dialogBody.replaceChildren();
    document.getElementById('comparison-title').textContent = record.dataset.caseId + ' · 放大对比';
    for (const element of record.querySelectorAll('.prompt, .comparison, .scores, .summary, .defects, .judgment-empty')) {
      const clone = element.cloneNode(true);
      clone.removeAttribute('hidden');
      for (const trigger of clone.querySelectorAll('.image-trigger')) trigger.replaceWith(...trigger.childNodes);
      dialogBody.append(clone);
    }
    dialog.showModal();
    dialog.querySelector('.dialog-close').focus();
  }
  dialog.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => { if (!dialog.open) dialogBody.replaceChildren(); });

  async function copyMarkdown(markdown) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(markdown);
        return true;
      }
    } catch {
      // file:// 在部分浏览器没有 Clipboard API 权限。
    }
    const active = document.activeElement;
    const buffer = document.createElement('textarea');
    buffer.className = 'copy-buffer';
    buffer.value = markdown;
    buffer.readOnly = true;
    document.body.append(buffer);
    buffer.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      buffer.remove();
      active?.focus();
    }
  }

  for (const record of records) {
    for (const trigger of record.querySelectorAll('[data-compare]')) {
      trigger.addEventListener('click', () => openComparison(record));
    }
    const button = record.querySelector('[data-bug-markdown]');
    const preview = record.querySelector('.bug-preview');
    let reset;
    button.addEventListener('click', async () => {
      const markdown = button.dataset.bugMarkdown;
      if (await copyMarkdown(markdown)) {
        button.textContent = '已复制 ✓';
        clearTimeout(reset);
        reset = setTimeout(() => { button.textContent = '复制 Bug 单'; }, 2200);
      } else {
        preview.value = markdown;
        preview.hidden = false;
        preview.focus();
        preview.select();
      }
    });
  }
`;
