import { useState } from 'react';
import { Activity, ArrowRight, CircleAlert, ClipboardList, Plus, ScanLine, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { OverviewQuery } from '../../../src/shared/web-contracts.js';
import { useData, useWorkspace } from '../api/workspace.js';
import { DefectChart, RadarChart, TrendChart } from '../components/charts.js';
import { dateTime, Empty, ModeBadge, Notice, percent } from '../components/ui.js';

export function Overview() {
  const { api, version } = useWorkspace();
  const [range, setRange] = useState<NonNullable<OverviewQuery['range']>>('30d');
  const [mode, setMode] = useState<OverviewQuery['mode']>();
  const { data, error } = useData(() => api.getOverview({ mode, range }), [api, version, mode, range]);
  const query = 'range=' + range + (mode ? '&mode=' + mode : '') + '&';
  const metrics = data?.metrics;
  const stats = metrics ? [
    { title: '巡检用例数', value: metrics.totalCases, detail: data.trend.length + ' 个批次 · 按执行次数计', icon: ScanLine, tone: 'blue' },
    { title: '生成成功率', value: percent(metrics.executionSuccessRate), detail: metrics.executionSuccessCount + ' / ' + metrics.totalCases + ' 次执行', icon: Activity, tone: 'green' },
    { title: '画质坏例率', value: percent(metrics.badRate), detail: metrics.badCount + ' / ' + metrics.judgedCount + ' 次有效 AI 裁判', icon: CircleAlert, tone: 'red' },
    { title: '待人工复核', value: metrics.pendingCount, detail: '待确认坏例、疑点及过期复核', icon: ClipboardList, tone: 'amber' },
  ] : [];
  return <>
    <div className="page-heading">
      <div><h1>质量概览</h1><p>查看商品图的生成表现、五维评分和待处理复核。</p></div>
      <div className="row">
        <Link className="button" to="/console"><Plus size={17} />新建巡检</Link>
        <Link className="button primary" to="/live-test"><Sparkles size={17} />现场实测</Link>
      </div>
    </div>
    <div className="filter-bar">
      <label>时间范围 <select value={range} onChange={(event) => setRange(event.target.value as typeof range)}>
        <option value="7d">最近 7 天</option><option value="30d">最近 30 天</option><option value="all">全部</option>
      </select></label>
      <label>巡检模式 <select value={mode ?? ''} onChange={(event) => setMode((event.target.value || undefined) as typeof mode)}>
        <option value="">全部</option><option value="demo">Demo</option><option value="lab">Lab</option><option value="real">Real</option>
      </select></label>
      <span className="muted">{api.resetDemoData ? '内置样本回放 · 试用巡检与复核流程' : '标准靶场回放 · 靶场实时评测 · 美图实机巡检'}</span>
    </div>
    {error ? <Notice error>{error}</Notice> : !data ? <Empty>正在加载巡检指标</Empty> : <>
      <div className="kpi-grid">{stats.map(({ title, value, detail, icon: Icon, tone }) => {
        const content = <><span className="kpi-label">{title}<span className={'stat-icon ' + tone}><Icon size={17} /></span></span>
          <strong className="kpi-value">{value}</strong><span className="muted kpi-detail">{detail}</span></>;
        return tone === 'amber' ? <Link key={title} className="panel kpi kpi-link" to={'/batches?' + query + 'status=pending'}>{content}</Link> :
          <article className="panel kpi" key={title}>{content}</article>;
      })}</div>
      <div className="overview-grid">
        <section className="panel chart-panel">
          <header className="section-head"><h2>质量趋势</h2><div className="legend"><span className="blue">生成成功率</span><span className="red">画质坏例率</span></div></header>
          <TrendChart points={data.trend} />
        </section>
        <section className="panel chart-panel">
          <header className="section-head"><h2>五维质量均分</h2><span className="muted">满分 5</span></header>
          <RadarChart values={data.averages} />
        </section>
      </div>
      <div className="overview-grid bottom-grid">
        <section className="panel chart-panel"><header className="section-head"><h2>缺陷类型分布</h2><span className="muted">出现次数</span></header>
          <DefectChart defects={data.defects} search={query} />
        </section>
        <section className="panel table-panel">
          <header className="section-head"><h2>最近巡检批次</h2><Link className="text-link" to="/batches">全部批次 <ArrowRight size={14} /></Link></header>
          {data.recentBatches.length === 0 ? <Empty>当前筛选下暂无批次</Empty> : <div className="table-scroll">
            <table><thead><tr><th>批次号</th><th>模式</th><th>时间</th><th>生成成功率</th><th>坏例率</th><th>待复核</th><th>操作</th></tr></thead>
              <tbody>{data.recentBatches.map(({ batchId, mode, createdAt, metrics }) => <tr key={batchId}>
                <td className="mono">{batchId}</td><td><ModeBadge mode={mode} /></td><td>{dateTime(createdAt)}</td>
                <td>{percent(metrics.executionSuccessRate)}</td><td>{percent(metrics.badRate)}</td><td>{metrics.pendingCount}</td>
                <td><Link className="text-link" to={'/batches/' + batchId}>进入复核</Link></td>
              </tr>)}</tbody></table>
          </div>}
        </section>
      </div>
    </>}
  </>;
}
