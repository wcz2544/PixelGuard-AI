import { useState } from 'react';
import { ArrowRight, ArrowUpRight, Plus, ScanLine } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { OverviewQuery } from '../../../src/shared/web-contracts.js';
import { useData, useWorkspace } from '../api/workspace.js';
import { DefectChart, RadarChart, TrendChart } from '../components/charts.js';
import { dateTime, Empty, ModeBadge, Notice, percent, SelectField, shortDate } from '../components/ui.js';

export function Overview() {
  const { api, version } = useWorkspace();
  const [range, setRange] = useState<NonNullable<OverviewQuery['range']>>('30d');
  const [mode, setMode] = useState<OverviewQuery['mode']>();
  const { data, error } = useData(() => api.getOverview({ mode, range }), [api, version, mode, range]);
  const query = 'range=' + range + (mode ? '&mode=' + mode : '') + '&';
  const metrics = data?.metrics;
  const stats = metrics ? [
    { title: '巡检用例数', value: metrics.totalCases, detail: data.trend.length + ' 个批次 · 按执行次数计' },
    { title: '生成成功率', value: percent(metrics.executionSuccessRate), detail: metrics.executionSuccessCount + ' / ' + metrics.totalCases + ' 次执行' },
    { title: '画质坏例率', value: percent(metrics.badRate), detail: metrics.badCount + ' / ' + metrics.judgedCount + ' 次有效 AI 裁判', dangerDot: true },
    { title: '待人工复核', value: metrics.pendingCount, detail: '含坏例、疑点及待重新确认的记录', href: '/batches?' + query + 'status=pending' },
  ] : [];

  return <>
    <div className="page-heading">
      <h1>质量概览</h1>
      <div className="row">
        <Link className="button" to="/console"><Plus size={16} strokeWidth={1.5} aria-hidden="true" />新建巡检</Link>
        <Link className="button primary" to="/live-test"><ScanLine size={16} strokeWidth={1.5} aria-hidden="true" />现场实测</Link>
      </div>
    </div>
    <div className="filter-bar">
      <label><span className="filter-name">时间范围</span><SelectField value={range} onChange={(event) => setRange(event.target.value as typeof range)}>
        <option value="7d">最近 7 天</option><option value="30d">最近 30 天</option><option value="all">全部</option>
      </SelectField></label>
      <label><span className="filter-name">巡检模式</span><SelectField value={mode ?? ''} onChange={(event) => setMode((event.target.value || undefined) as typeof mode)}>
        <option value="">全部</option><option value="demo">Demo</option><option value="lab">Lab</option><option value="real">Real</option>
      </SelectField></label>
      {api.resetDemoData && <span className="muted">各模式均为样本回放</span>}
    </div>
    {error ? <Notice error>{error}</Notice> : !data ? <Empty>正在加载巡检指标</Empty> : <>
      <div className="kpi-grid">{stats.map(({ title, value, detail, dangerDot, href }) => {
        const content = <>
          <span className="kpi-label">
            {dangerDot && <span className="status-dot dot-danger" aria-hidden="true" />}
            <span>{title}</span>
            {href && <ArrowUpRight className="kpi-arrow" size={14} strokeWidth={1.5} aria-hidden="true" />}
          </span>
          <strong className="kpi-value">{value}</strong>
          <span className="muted kpi-detail">{detail}</span>
        </>;
        return href
          ? <Link key={title} className="panel kpi kpi-link" to={href}>{content}</Link>
          : <article className="panel kpi" key={title}>{content}</article>;
      })}</div>
      <div className="overview-grid">
        <section className="panel chart-panel span-8">
          <header className="section-head">
            <h2>质量趋势</h2>
            <div className="legend">
              <span className="legend-item"><span className="legend-line-solid" aria-hidden="true" />生成成功率</span>
              <span className="legend-item"><span className="legend-line-dashed" aria-hidden="true" />画质坏例率</span>
            </div>
          </header>
          <TrendChart points={data.trend} />
        </section>
        <section className="panel chart-panel span-4">
          <header className="section-head"><h2>五维质量均分</h2><span className="muted">满分 5</span></header>
          <RadarChart values={data.averages} />
        </section>
      </div>
      <div className="overview-grid bottom-grid">
        <section className="panel chart-panel span-5">
          <header className="section-head"><h2>缺陷类型分布</h2><span className="muted">出现次数</span></header>
          <DefectChart defects={data.defects} search={query} />
        </section>
        <section className="panel table-panel span-7">
          <header className="section-head"><h2>最近巡检批次</h2><Link className="text-link" to="/batches">全部批次 <ArrowRight size={14} strokeWidth={1.5} aria-hidden="true" /></Link></header>
          {data.recentBatches.length === 0 ? <Empty>当前筛选下暂无批次</Empty> : <div className="table-wrap">
            <table className="recent-table">
              <thead><tr>
                <th className="col-batch">批次号</th>
                <th className="col-hide-sm">模式</th>
                <th className="col-hide-sm">时间</th>
                <th className="num-col col-rate">生成成功率</th>
                <th className="num-col col-bad">坏例率</th>
                <th className="num-col col-pending">待复核</th>
                <th className="col-action">操作</th>
              </tr></thead>
              <tbody>{data.recentBatches.map(({ batchId, mode: rowMode, createdAt, metrics: rowMetrics }) => <tr key={batchId}>
                <td>
                  <span className="mono">{batchId}</span>
                  <span className="cell-mobile-meta"><ModeBadge mode={rowMode} /><span>{shortDate(createdAt)}</span></span>
                </td>
                <td className="col-hide-sm"><ModeBadge mode={rowMode} /></td>
                <td className="col-hide-sm muted mono">{dateTime(createdAt)}</td>
                <td className="num-col">{percent(rowMetrics.executionSuccessRate)}</td>
                <td className="num-col">{percent(rowMetrics.badRate)}</td>
                <td className="num-col">{rowMetrics.pendingCount}</td>
                <td className="col-action"><Link className="text-link" to={'/batches/' + batchId}>进入复核</Link></td>
              </tr>)}</tbody>
            </table>
          </div>}
        </section>
      </div>
    </>}
  </>;
}
