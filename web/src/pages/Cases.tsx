import { useState } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Target } from '../../../src/contracts.js';
import { useData, useWorkspace } from '../api/workspace.js';
import { Comparison } from '../components/comparison/Comparison.js';
import { dateTime, Empty, executionLabels, Modal, Notice, Verdict } from '../components/ui.js';

const targets = [
  { id: 'all', label: '全部' }, { id: 'lab', label: '本地靶场 LAB' }, { id: 'meitu', label: '美图设计室 MT' },
] as const;

export function Cases() {
  const { api, version } = useWorkspace();
  const { data, error } = useData(() => api.listCases(), [api, version]);
  const [target, setTarget] = useState<Target | 'all'>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string>();
  const query = search.trim().toLowerCase();
  const show = data?.filter((item) => (target === 'all' || item.target === target) &&
    [item.caseId, item.name, item.prompt, ...item.tags, ...item.checkpoints].some((value) => value.toLowerCase().includes(query))) ?? [];
  const detail = data?.find(({ caseId }) => caseId === selected);

  return <>
    <div className="page-heading"><h1>用例与素材</h1></div>
    <div className="filter-bar">
      <div className="segmented" aria-label="筛选用例目标">{targets.map(({ id, label }) => <button type="button" aria-pressed={target === id}
        key={id} onClick={() => setTarget(id)}>{label}</button>)}</div>
      <label className="search-field"><Search size={14} strokeWidth={1.5} aria-hidden="true" /><input type="search" aria-label="搜索用例" placeholder="搜索用例、标签或提示词"
        value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <span className="muted mono">{show.length} 条用例</span>
    </div>
    {error ? <Notice error>{error}</Notice> : !show.length ? <Empty>{data ? '没有匹配的用例。' : '正在加载用例'}</Empty> : <div className="case-grid">
      {show.map((item) => <button type="button" className="panel case-card" key={item.caseId} onClick={() => setSelected(item.caseId)}>
        <span className="case-card-top"><img src={item.inputUrl} alt="商品原图缩略图" />
          <span><small className="mono muted">{item.caseId}</small><strong>{item.name}</strong>
            <span className="row">{item.tags.map((tag) => <span className="badge" key={tag}>{tag}</span>)}</span></span>
        </span>
        <span className="case-card-checks">{item.checkpoints.join(' · ')}</span>
        <span className="case-card-foot"><span>历史执行 <b>{item.metrics.totalCases}</b></span><span>画质坏例 <b>{item.metrics.badCount}</b></span><ArrowRight className="case-arrow" size={14} strokeWidth={1.5} aria-hidden="true" /></span>
      </button>)}
    </div>}
    {detail && <Modal title={detail.caseId + ' · ' + detail.name} drawer close={() => setSelected(undefined)}>
      <div className="row">{detail.tags.map((tag) => <span className="badge" key={tag}>{tag}</span>)}</div>
      {detail.outputUrl && !detail.referenceUrl ? <Comparison key={detail.caseId} assets={detail} initialMode="wipe" /> : <div className="drawer-assets">
        <figure><img src={detail.inputUrl} alt="商品原图" /><figcaption>商品原图{detail.reserved ? '（占位）' : ''}</figcaption></figure>
        {detail.referenceUrl && <figure><img src={detail.referenceUrl} alt="参考场景图" /><figcaption>参考场景图</figcaption></figure>}
      </div>}
      <h3>完整提示词</h3><p className="drawer-prompt">{detail.prompt}</p>
      <h3>核心检查点</h3><ul>{detail.checkpoints.map((point) => <li key={point}>{point}</li>)}</ul>
      {detail.fault && <><h3>故障注入</h3><p>{detail.fault}</p></>}
      <h3>最近执行记录</h3>
      {detail.recentRuns.length ? <ul className="drawer-runs">{detail.recentRuns.map((run) => <li key={run.runId}>
        <Link className="text-link mono" to={'/batches/' + run.batchId + '?run=' + encodeURIComponent(run.runId)}>{run.batchId}</Link>
        <span className="muted mono">{dateTime(run.startedAt)}</span>
        <span className={'badge ' + (run.execution === 'SUCCESS' ? 'exec-normal' : 'exec-abnormal')}>{executionLabels[run.execution]}</span>
        <Verdict value={run.verdict} />
      </li>)}</ul> : <Empty>暂无执行记录</Empty>}
      {detail.reserved ? <p className="muted">预留用例，暂不可运行。</p> :
        <Link className="button primary" to={'/console?case=' + detail.caseId + '&mode=' + (detail.target === 'meitu' ? 'real' : 'demo')}>
          去控制台运行此用例 <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" /></Link>}
    </Modal>}
  </>;
}
