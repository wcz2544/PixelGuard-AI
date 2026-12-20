import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronRight, CirclePlay, ClipboardCopy, RefreshCw, RotateCcw } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  BatchQuerySchema, type BatchDetail, type HumanReview, type WebRunDetail,
} from '../../../src/shared/web-contracts.js';
import { defectLabels, isPending, reviewLabels } from '../../../src/shared/metrics.js';
import { jobIsActive } from '../../../src/shared/job-state.js';
import { useData, useWorkspace } from '../api/workspace.js';
import { Assessment } from '../components/Assessment.js';
import { copyMarkdown } from '../components/clipboard.js';
import { Comparison } from '../components/comparison/Comparison.js';
import { dateTime, Empty, executionLabels, Modal, ModeBadge, Notice, SelectField, Verdict } from '../components/ui.js';

const filters = [
  { key: 'all', label: '全部' }, { key: 'bad', label: '画质坏例' }, { key: 'pending', label: '待复核' },
  { key: 'execution', label: '执行异常' }, { key: 'pass', label: '通过' },
] as const;
type Filter = typeof filters[number]['key'];

function matches(run: WebRunDetail, filter: Filter) {
  if (filter === 'all') return true;
  if (filter === 'pending') return isPending(run);
  if (filter === 'execution') return run.record.execution.status !== 'SUCCESS';
  return run.effectiveVerdict === (filter === 'bad' ? 'BAD' : 'PASS');
}

function ReviewForm({ run, save, busy }: {
  run: WebRunDetail; busy: boolean; save: (decision: HumanReview['decision'], note: string) => void;
}) {
  const [decision, setDecision] = useState<HumanReview['decision']>(run.reviewOutdated ? 'PENDING' : run.humanReview?.decision ?? 'PENDING');
  const [note, setNote] = useState(run.humanReview?.note ?? '');
  const hasOutput = !!run.assets.outputUrl && run.record.execution.status === 'SUCCESS';
  return <section className="panel assessment-panel">
    <header className="section-head"><h2>人工复核</h2>{run.humanReview && <small className="muted">{dateTime(run.humanReview.reviewedAt)} 已保存</small>}</header>
    <form className="assessment-body" onSubmit={(event) => { event.preventDefault(); save(decision, note); }}>
      <dl className="review-dl"><div><dt>AI 原始判定</dt><dd><Verdict value={run.record.judge.verdict} /></dd></div>
        <div><dt>人工复核结论</dt><dd>{run.humanReview ? reviewLabels[run.humanReview.decision] : '未提交'}
          {run.reviewOutdated && <span className="badge badge-pending">需要重新确认</span>}</dd></div></dl>
      <div className="decision-buttons" role="group" aria-label="选择人工复核结论">
        <button type="button" className="decision-bad" aria-pressed={decision === 'CONFIRMED_BAD'} disabled={!hasOutput}
          onClick={() => setDecision('CONFIRMED_BAD')}>确认坏例</button>
        <button type="button" className="decision-pass" aria-pressed={decision === 'OVERRIDDEN_PASS'} disabled={!hasOutput}
          onClick={() => setDecision('OVERRIDDEN_PASS')}>AI 误判，改为通过</button>
        <button type="button" aria-pressed={decision === 'PENDING'} onClick={() => setDecision('PENDING')}>重置待复核</button>
      </div>
      {!hasOutput && <p className="muted">无生成图，可保存备注或单条重跑。</p>}
      <label className="note-field">复核备注<textarea maxLength={2000} rows={3} value={note} placeholder="填写问题描述或复核依据"
        onChange={(event) => setNote(event.target.value)} /></label>
      <button type="submit" className="primary" disabled={busy}><Check size={16} strokeWidth={1.5} aria-hidden="true" />保存复核</button>
    </form>
  </section>;
}

export function Review() {
  const { batchId } = useParams();
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const { api, version, refresh, follow, job } = useWorkspace();
  const parsed = BatchQuerySchema.safeParse({
    mode: search.get('mode') ?? undefined, range: search.get('range') ?? undefined, defect: search.get('defect') ?? undefined,
  });
  const { mode, range, defect } = parsed.success ? parsed.data : {};
  const filter = filters.find(({ key }) => key === search.get('status'))?.key ?? 'all';
  const { data: batches, error: listError } = useData(() => api.listBatches({ mode, range }), [api, version, mode, range]);
  const { data: matching } = useData(() => api.listBatches({ mode, range, pending: filter === 'pending', defect }), [api, version, mode, range, filter, defect]);
  const chosenId = batchId ?? matching?.[0]?.batchId ?? batches?.[0]?.batchId;
  const { data: loadedBatch, error: batchError } = useData(
    () => chosenId ? api.getBatch(chosenId).then((detail) => ({ id: chosenId, detail })) : Promise.resolve(undefined),
    [api, version, chosenId],
  );
  const batch: BatchDetail | undefined = loadedBatch?.id === chosenId ? loadedBatch?.detail : undefined;
  const selectedRunId = search.get('run');
  const visible = (batch?.records ?? []).filter((run) => matches(run, filter) &&
    (!defect || run.record.judge.defects.some(({ type }) => type === defect)));
  const index = Math.max(0, visible.findIndex(({ record }) => record.runId === selectedRunId));
  const selected = visible[index];
  const activeRunId = selected?.record.runId;
  const pending = [...visible.slice(index + 1), ...visible.slice(0, index)].find(isPending) ??
    batch?.records.find((run) => run.record.runId !== activeRunId && isPending(run));
  const nextBatch = matching?.find((item) => item.batchId !== chosenId && item.metrics.pendingCount > 0);

  const [feedback, setFeedback] = useState<{ runId: string; message: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const operationInFlight = useRef(false);
  const [replay, setReplay] = useState<string>();
  const [bug, setBug] = useState<{ markdown: string; copied: boolean }>();

  function patchSearch(patch: Record<string, string | null>, targetBatchId?: string) {
    const next = new URLSearchParams(search);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (targetBatchId) navigate({ pathname: '/batches/' + targetBatchId, search: next.toString() });
    else setSearch(next);
  }
  function choose(run: WebRunDetail) {
    patchSearch({ run: run.record.runId }, batch?.batchId);
  }
  function goPending() {
    if (pending) {
      if (visible.includes(pending)) choose(pending);
      else patchSearch({ run: pending.record.runId, status: 'pending', defect: null }, batch?.batchId);
    } else if (nextBatch) patchSearch({ run: null, status: 'pending', defect: null }, nextBatch.batchId);
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
          target?.closest('input,textarea,select,[contenteditable],[role="slider"]') || document.querySelector('dialog[open]')) return;
      const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      const destination = direction && visible[index + direction];
      if (!destination) return;
      event.preventDefault();
      choose(destination);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  async function perform(operation: (run: WebRunDetail, currentBatch: BatchDetail) => Promise<string>) {
    if (!selected || !batch || operationInFlight.current) return;
    const runId = selected.record.runId;
    operationInFlight.current = true;
    setBusy(true);
    try {
      setFeedback({ runId, message: await operation(selected, batch) });
    } catch (error) {
      setFeedback({ runId, message: (error as Error).message, error: true });
    } finally {
      operationInFlight.current = false;
      setBusy(false);
    }
  }

  async function copyReport(markdown: string) {
    const copied = await copyMarkdown(markdown);
    setBug({ markdown, copied });
    return copied ? '已复制 ✓' : '可在预览中选中并复制 Markdown';
  }

  return <>
    <div className="page-heading">
      <h1>批次与复核</h1>
      <Link className="button" to="/console">前往巡检控制台 <ChevronRight size={14} strokeWidth={1.5} aria-hidden="true" /></Link>
    </div>
    <div className="filter-bar review-toolbar">
      <label><span className="filter-name">历史批次</span><SelectField value={chosenId ?? ''} onChange={(event) => patchSearch({ run: null }, event.target.value)}>
        {!batches?.some((item) => item.batchId === chosenId) && <option value={chosenId ?? ''}>{chosenId ?? '暂无批次'}</option>}
        {batches?.map((item) => <option value={item.batchId} key={item.batchId}>{item.batchId} · {item.mode.toUpperCase()} · {dateTime(item.createdAt)}</option>)}
      </SelectField></label>
      {batch && <ModeBadge mode={batch.mode} />}
      {batch?.sourceBatchId && <Link to={'/batches/' + batch.sourceBatchId} className="text-link mono">来源 {batch.sourceBatchId}</Link>}
      <div className="row review-shortcuts">
        <button type="button" disabled={index < 1} onClick={() => { const run = visible[index - 1]; if (run) choose(run); }}><ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" />上一条</button>
        <button type="button" disabled={index + 1 >= visible.length} onClick={() => { const run = visible[index + 1]; if (run) choose(run); }}>下一条<ArrowRight size={14} strokeWidth={1.5} aria-hidden="true" /></button>
        <button type="button" className="accent-button" disabled={!pending && !nextBatch} onClick={goPending}>下一条待复核 <ChevronRight size={14} strokeWidth={1.5} aria-hidden="true" /></button>
      </div>
    </div>
    {(listError || batchError) && <Notice error>{listError ?? batchError}</Notice>}
    <div className="review-grid">
      <aside className="panel review-list">
        <header className="section-head"><h2>用例记录</h2><span className="mono muted">{visible.length} / {batch?.records.length ?? 0}</span></header>
        <div className="review-filters">
          <div className="chips" aria-label="用例状态">{filters.map(({ key, label }) => <button type="button" key={key} aria-pressed={filter === key}
            onClick={() => patchSearch({ status: key === 'all' ? null : key, run: null }, batch?.batchId)}>{label}</button>)}</div>
          <label className="defect-filter"><span>缺陷类型</span><SelectField value={defect ?? ''} onChange={(event) => patchSearch({ defect: event.target.value || null, run: null }, batch?.batchId)}>
            <option value="">全部缺陷</option>{Object.entries(defectLabels).map(([code, label]) => <option value={code} key={code}>{label}</option>)}
          </SelectField></label>
          {(mode || range) && <button type="button" className="subtle" onClick={() => patchSearch({ mode: null, range: null })}>清除概览范围</button>}
        </div>
        <RunList visible={visible} activeRunId={activeRunId} choose={choose} />
      </aside>
      <div className="review-content">
        {selected ? <>
          {feedback && feedback.runId === activeRunId && <Notice error={feedback.error}>{feedback.message}</Notice>}
          {selected.reviewOutdated && (feedback?.runId !== selected.record.runId || feedback.message !== '裁判结果已更新，请重新确认') &&
            <Notice>裁判结果已更新，请重新确认</Notice>}
          <Comparison key={activeRunId} assets={selected.assets} execution={selected.record.execution}
            initialMode={selected.assets.inputUrl && selected.assets.outputUrl && !selected.assets.referenceUrl ? 'wipe' : 'side'} />
          <div className="assessment-grid">
            <Assessment judge={selected.record.judge} marketing={selected.marketing} />
            <ReviewForm run={selected} key={activeRunId + ':' + selected.record.judgeRevision + ':' + (selected.humanReview?.revision ?? 0)} busy={busy}
              save={(decision, note) => void perform(async (run) => {
                await api.saveReview({ runId: run.record.runId, decision, note, judgeRevision: run.record.judgeRevision, expectedRevision: run.humanReview?.revision ?? 0 });
                refresh();
                return '人工复核已保存';
              })} />
          </div>
          <div className="panel action-bar">
            <button type="button" disabled={busy} onClick={() => void perform(async (run) => copyReport(await api.getBugReport(run.record.runId)))}>
              <ClipboardCopy size={16} strokeWidth={1.5} aria-hidden="true" />复制标准 Bug 单</button>
            {!api.resetDemoData && selected.replayUrl ?
              <a className="button" href={selected.replayUrl} target="_blank" rel="noopener noreferrer"><CirclePlay size={16} strokeWidth={1.5} aria-hidden="true" />查看 Midscene 视觉回放</a> :
              <button type="button" disabled={!selected.replaySteps?.length && !selected.replayUrl} onClick={() => setReplay(activeRunId)}>
                <CirclePlay size={16} strokeWidth={1.5} aria-hidden="true" />查看 Midscene 视觉回放</button>}
            <button type="button" disabled={busy || !selected.assets.outputUrl}
              title={api.resetDemoData || selected.record.mode === 'demo' ? '复评现有成图' : '实时复评现有成图，消耗模型额度'}
              onClick={() => void perform(async (run) => {
                const updated = await api.rejudgeCase({
                  runId: run.record.runId, judgeRevision: run.record.judgeRevision,
                  judgeMode: run.record.mode === 'demo' ? 'replay' : 'live',
                });
                refresh();
                return updated.reviewOutdated ? '裁判结果已更新，请重新确认' : '已重新评估现有成图';
              })}><RefreshCw size={16} strokeWidth={1.5} aria-hidden="true" />单条重新评估</button>
            <button type="button" className="accent-button" disabled={busy || jobIsActive(job)} onClick={() => void perform(async (run, currentBatch) => {
              follow(await api.retryCase({ batchId: currentBatch.batchId, runId: run.record.runId }));
              navigate('/console?case=' + run.record.caseId + '&mode=' + run.record.mode);
              return '已发起单条重跑';
            })}><RotateCcw size={16} strokeWidth={1.5} aria-hidden="true" />单条重跑</button>
          </div>
        </> : <section className="panel"><Empty>{batch ? '当前批次无匹配记录。' : '请选择巡检批次。'}</Empty></section>}
      </div>
    </div>
    {bug && <Modal title="标准 Bug 单 Markdown" close={() => setBug(undefined)}>
      <p role="status">{bug.copied ? '已复制 ✓' : '无法写入剪贴板，请手动复制。'}</p>
      <textarea readOnly rows={16} className="bug-preview" aria-label="Bug 单 Markdown" value={bug.markdown} onFocus={(event) => event.currentTarget.select()} />
    </Modal>}
    {replay && replay === activeRunId && selected && <Modal title="Midscene 视觉回放" drawer close={() => setReplay(undefined)}>
      {selected.replaySteps?.length ? <>
        <p className="muted">{api.resetDemoData ? '示例回放' : '视觉定位轨迹'} · {selected.record.caseId}</p>
        <ol className="replay-steps">{selected.replaySteps.map(({ elapsedMs, action, detail, state }) =>
          <li key={elapsedMs}><time className="mono muted">+{elapsedMs} ms</time><strong>{action}</strong>
            <span className={'badge replay-' + state}>{state === 'miss' ? '未命中' : state === 'recover' ? '视觉恢复' : '完成'}</span>
            <p>{detail}</p></li>)}</ol>
      </> : selected.replayUrl && <a className="text-link" href={selected.replayUrl} target="_blank" rel="noreferrer">打开视觉回放</a>}
    </Modal>}
  </>;
}

function RunList({ visible, activeRunId, choose }: { visible: WebRunDetail[]; activeRunId?: string; choose: (run: WebRunDetail) => void }) {
  const { api } = useWorkspace();
  const { data: cases } = useData(() => api.listCases(), [api]);
  if (!visible.length) return <Empty>暂无匹配记录</Empty>;
  return <ul className="review-items">{visible.map((run) => {
    const { record, humanReview } = run;
    const name = cases?.find((item) => item.caseId === record.caseId)?.name;
    const pending = isPending(run);
    return <li key={record.runId}><button type="button" aria-current={activeRunId === record.runId ? 'true' : undefined} onClick={() => choose(run)}>
      <span className="review-item-title"><b className="mono">{record.caseId}</b><span>{name}</span></span>
      <span className="review-badges">
        <span className={'badge ' + (record.execution.status === 'SUCCESS' ? 'exec-normal' : 'exec-abnormal')}>{executionLabels[record.execution.status]}</span>
        <Verdict value={record.judge.verdict} />
        {pending
          ? (record.judge.verdict !== 'REVIEW' && <span className="badge badge-pending">待复核</span>)
          : humanReview && <span className="badge">{humanReview.decision === 'PENDING' ? '已备注' : '已复核'}</span>}
      </span>
    </button></li>;
  })}</ul>;
}
