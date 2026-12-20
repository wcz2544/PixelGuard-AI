import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Play, ScanLine, Square, Terminal } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import type { Mode } from '../../../src/contracts.js';
import type { JobStage } from '../../../src/shared/web-contracts.js';
import { jobIsActive } from '../../../src/shared/job-state.js';
import { useData, useWorkspace } from '../api/workspace.js';
import { Empty, executionLabels, Modal, ModeBadge, Notice, Verdict } from '../components/ui.js';

const stages: { key: JobStage; label: string }[] = [
  { key: 'waiting', label: '等待执行' }, { key: 'automation', label: '自动化操作' },
  { key: 'generation', label: '等待生成' }, { key: 'capture', label: '捕获成图' },
  { key: 'judge', label: '五维裁判' }, { key: 'save', label: '保存结果' },
];
const statusLabels = {
  IDLE: '待启动', STARTING: '正在启动', RUNNING: '运行中', FINALIZING: '归档中',
  COMPLETED: '已完成', FAILED: '失败', STOPPED: '已停止', RECOVERY_REQUIRED: '待恢复',
};
const caseStates = { QUEUED: '等待执行', RUNNING: '处理中', COMPLETED: '已完成', SKIPPED: '未执行' };
const defaults = (mode: Mode) => mode === 'real' ? ['MT-01'] : ['LAB-01', 'LAB-02', 'LAB-03', 'LAB-04', 'LAB-05'];

export function Console() {
  const [search] = useSearchParams();
  const preselected = search.get('case');
  const modeParam = search.get('mode');
  const initialMode: Mode = modeParam === 'lab' || modeParam === 'real' ? modeParam : 'demo';
  const [mode, setMode] = useState<Mode>(initialMode);
  const [selected, setSelected] = useState(() => preselected ? [preselected] : defaults(initialMode));
  const [marketing, setMarketing] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [confirmRecovery, setConfirmRecovery] = useState(false);
  const { api, job, events, follow, version, refresh } = useWorkspace();
  const { data: cases, error: casesError } = useData(() => api.listCases(), [api]);
  const { data: health } = useData(() => api.getHealth?.() ?? Promise.resolve(undefined), [api, version]);
  const log = useRef<HTMLDivElement>(null);
  const actionInFlight = useRef(false);
  const isMock = !!api.resetDemoData;
  const active = jobIsActive(job);
  const unavailable = !isMock && mode !== 'demo' && !health?.modes[mode];
  const target = mode === 'real' ? 'meitu' : 'lab';
  const available = cases?.filter((item) => item.target === target) ?? [];
  const enabled = available.filter((item) => !item.reserved).map((item) => item.caseId);
  const caseIds = selected.filter((item) => enabled.includes(item));
  const progress = job?.completed ?? 0;
  const total = job?.cases.length ?? 0;
  const phase = stages.findIndex(({ key }) => key === job?.stage);
  const fallback = events.findLast(({ type }) => type === 'execution.fallback');

  const modes: { id: Mode; label: string; cost: string }[] = [
    { id: 'demo', label: '标准靶场回放', cost: '内置样本回放，不消耗模型额度' },
    { id: 'lab', label: '靶场实时评测', cost: isMock ? '回放靶场评测流程' : '自动操作靶场，调用视觉模型评分' },
    { id: 'real', label: '美图实机巡检', cost: isMock ? '回放美图巡检流程' : '自动操作美图设计室并评分' },
  ];

  useEffect(() => {
    if (autoScroll && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [autoScroll, events]);

  async function action() {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setError('');
    setSending(true);
    try {
      if (active && job) follow(await api.stopAfterCurrentCase(job.jobId));
      else follow(await api.startJob({ mode, caseIds, includeMarketing: marketing }));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      actionInFlight.current = false;
      setSending(false);
    }
  }

  async function recover(jobId: string) {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setSending(true);
    setError('');
    try {
      await api.confirmRecovery?.(jobId);
      setConfirmRecovery(false);
      refresh();
    } catch (failure) {
      setError((failure as Error).message);
      setConfirmRecovery(false);
    } finally {
      actionInFlight.current = false;
      setSending(false);
    }
  }

  return <>
    <div className="page-heading">
      <h1>巡检控制台</h1>
      <Link className="button" to="/live-test"><ScanLine size={16} strokeWidth={1.5} aria-hidden="true" />现场实测</Link>
    </div>
    <div className="console-grid">
      <section className="panel config-panel span-4">
        <header className="section-head"><h2>巡检配置</h2></header>
        <fieldset className="config-content" disabled={active || sending}>
          <legend className="sr-only">巡检配置</legend>
          <div className="field-title">巡检模式</div>
          <div className="mode-choices">{modes.map(({ id, label, cost }) =>
            <label className={'mode-choice' + (mode === id ? ' selected' : '')} key={id}>
              <input type="radio" name="mode" checked={mode === id} onChange={() => { setMode(id); setSelected(defaults(id)); }} />
              <span><strong>{label}</strong><small>{cost}</small></span>
            </label>)}</div>
          <div className="section-head case-choice-head">
            <span className="field-title">用例清单</span>
            <div className="row">
              <button type="button" className="subtle" onClick={() => setSelected(enabled)}>全选</button>
              <button type="button" className="subtle" onClick={() => setSelected(defaults(mode))}>恢复默认</button>
            </div>
          </div>
          {casesError && <Notice error>{casesError}</Notice>}
          <div className="case-choices">{available.map((item) =>
            <label key={item.caseId} className={item.reserved ? 'reserved' : undefined}>
              <input type="checkbox" checked={selected.includes(item.caseId)} disabled={item.reserved}
                onChange={() => setSelected((current) => current.includes(item.caseId) ? current.filter((id) => id !== item.caseId) : [...current, item.caseId])} />
              <span className="mono">{item.caseId}</span><span>{item.name}</span>{item.reserved && <span className="badge">预留</span>}
            </label>)}</div>
          <label className="switch-row"><input type="checkbox" role="switch" checked={marketing}
            onChange={(event) => setMarketing(event.target.checked)} /><span>开启营销表现辅助评分<small>不改变五维客观判定</small></span></label>
        </fieldset>
        <div className="config-footer">
          <p>已选 <strong className="mono">{caseIds.length}</strong> 条 · {target === 'lab' ? '本地靶场 LAB' : '美图设计室 MT'}</p>
          <p className="muted">{isMock ? <>本页仅回放样本，不消耗额度。自定义图片请到<Link className="text-link" to="/live-test">「现场实测」</Link>。</> :
            mode === 'lab' ? '实时评测会消耗模型额度。' : mode === 'real' ? '可能消耗美图权益及模型额度。' : '使用内置样本，不消耗额度。'}</p>
          {unavailable && !health?.recoveryRequired && <Notice>{mode === 'real' ?
            '美图巡检需要本机模型配置和登录态。' : '该模式需要本机模型配置。'}</Notice>}
          {health?.recoveryRequired && <Notice error>上一次美图任务需要核对。{health.recovery && <button type="button" disabled={sending || active}
            onClick={() => setConfirmRecovery(true)}>核对并确认恢复</button>}</Notice>}
          {error && <Notice error>{error}</Notice>}
          <button type="button" className={active ? 'warning-button' : 'primary'} disabled={sending || (active ? job?.stopRequested : unavailable || !caseIds.length)}
            onClick={() => void action()}>{active ? <Square size={15} strokeWidth={1.5} aria-hidden="true" /> : <Play size={16} strokeWidth={1.5} aria-hidden="true" />}
            {active ? (job?.stopRequested ? '正在等待当前用例结束' : '完成当前用例后停止') : '开始巡检'}</button>
        </div>
      </section>

      <section className="panel live-panel span-8">
        <header className="section-head"><h2>实时监看</h2><div className="row">{job && <ModeBadge mode={job.mode} />}
          <span className={'badge' + (active ? ' badge-live' : '')}>{statusLabels[job?.status ?? 'IDLE']}</span></div></header>
        <div className="live-content">
          {job?.sourceBatchId && <p className="muted">来源批次 <Link className="text-link mono" to={'/batches/' + job.sourceBatchId}>{job.sourceBatchId}</Link></p>}
          <div className="section-head"><strong>总进度</strong><span className="mono muted" aria-live="polite">{progress} / {total} 条用例</span></div>
          <progress value={progress} max={total || 1} aria-label="巡检总进度" />
          <ol className="pipeline" aria-label="当前阶段">{stages.map(({ label, key }, index) =>
            <li key={key} className={index === phase && job ? 'current' : index < phase ? 'done' : ''} aria-current={active && index === phase ? 'step' : undefined}>
              <span />{label}
            </li>)}</ol>
          {fallback && <Notice><Check size={15} strokeWidth={1.5} aria-hidden="true" />{fallback.message}</Notice>}
          {job ? <ul className="run-list">{job.cases.map((item) => <li key={item.caseId}>
            <span className="mono muted">{item.caseId}</span><span>{cases?.find(({ caseId }) => caseId === item.caseId)?.name}</span>
            <span className={'badge ' + (item.status === 'RUNNING' ? 'badge-live' : item.execution && item.execution !== 'SUCCESS' ? 'exec-abnormal' : 'exec-normal')}>
              {item.execution ? executionLabels[item.execution] : caseStates[item.status]}</span>
            {item.verdict && item.verdict !== 'UNJUDGED' && <Verdict value={item.verdict} />}
          </li>)}</ul> : <Empty>选择用例后开始巡检。</Empty>}
          {job?.batchId && <Link to={'/batches/' + job.batchId} className="button primary result-link">前往复核工作台查看结果 <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" /></Link>}
          <section className="terminal">
            <header><span><Terminal size={14} strokeWidth={1.5} aria-hidden="true" />实时运行日志</span>
              <label><input type="checkbox" checked={autoScroll} onChange={(event) => setAutoScroll(event.target.checked)} /> 自动滚动</label>
            </header>
            <div className="terminal-log" ref={log} role="log" aria-label="实时运行日志">
              {events.length ? events.map(({ sequence, caseId, message, timestamp, type }) => <div key={sequence} className={type === 'execution.fallback' ? 'terminal-fallback' : undefined}>
                <time>{new Date(timestamp).toLocaleTimeString('zh-CN', { hour12: false })}</time> <b>{caseId ?? 'JOB'}</b> {message}
              </div>) : <div className="muted">等待巡检开始…</div>}
            </div>
          </section>
        </div>
      </section>
    </div>
    {confirmRecovery && health?.recovery && <Modal title="确认恢复美图巡检" close={() => setConfirmRecovery(false)}>
      <p>请先在美图核对上一次任务及权益记录。确认恢复后，可以手动发起新任务。</p>
      <div className="row end"><button type="button" onClick={() => setConfirmRecovery(false)}>取消</button>
        <button type="button" className="primary" disabled={sending} onClick={() => void recover(health.recovery!.jobId)}>确认已核对</button></div>
    </Modal>}
  </>;
}
