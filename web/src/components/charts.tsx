import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Overview, TrendPoint } from '../../../src/shared/web-contracts.js';
import { defectLabels, dimensions } from '../../../src/shared/metrics.js';
import { Empty, modeLabels, percent, shortDate } from './ui.js';

export function TrendChart({ points }: { points: TrendPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const gradient = useId();
  if (!points.length) return <Empty>暂无巡检批次</Empty>;
  const x = (index: number) => points.length === 1 ? 293 : 48 + 490 * index / (points.length - 1);
  const y = (rate: number) => 169 - 146 * rate;
  const active = hover === null ? undefined : points[hover];
  const series = [
    { key: 'executionSuccessRate', color: 'var(--blue)' },
    { key: 'badRate', color: 'var(--red)' },
  ] as const;
  return <div className="trend-wrap">
    <svg data-chart="trend" viewBox="0 0 570 208" aria-label="质量趋势" onMouseLeave={() => setHover(null)}>
      <defs><linearGradient id={gradient} x2="0" y2="1"><stop stopColor="var(--blue)" stopOpacity=".23" />
        <stop offset="1" stopColor="var(--blue)" stopOpacity="0" /></linearGradient></defs>
      {[0, .25, .5, .75, 1].map((level) => <g key={level}>
        <line className="chart-grid" x1="48" x2="538" y1={y(level)} y2={y(level)} />
        <text x="41" y={y(level) + 4} textAnchor="end">{percent(level)}</text>
      </g>)}
      {points.length > 1 && points.every(({ metrics }) => metrics.executionSuccessRate !== null) &&
        <polygon fill={'url(#' + gradient + ')'} points={points.map(({ metrics }, index) =>
          x(index) + ',' + y(metrics.executionSuccessRate!)).concat('538,169', '48,169').join(' ')} />}
      {series.map(({ key, color }) => {
        let path = '';
        let hasPrevious = false;
        points.forEach(({ metrics }, index) => {
          const value = metrics[key];
          if (value !== null) path += (hasPrevious ? ' L' : ' M') + x(index) + ',' + y(value);
          hasPrevious = value !== null;
        });
        return <g key={key} stroke={color} fill={color}>
          <path d={path} fill="none" strokeWidth="2.4" strokeLinejoin="round" />
          {points.map(({ batchId, metrics }, index) => metrics[key] === null ? null :
            <circle key={batchId} cx={x(index)} cy={y(metrics[key])} r={hover === index ? 5 : 3.3} />)}
        </g>;
      })}
      {active && hover !== null && <line x1={x(hover)} x2={x(hover)} y1="17" y2="172" stroke="var(--muted)" strokeDasharray="4 4" />}
      {points.map(({ batchId, createdAt }, index) => {
        const hitWidth = points.length === 1 ? 490 : 490 / (points.length - 1);
        return <g key={batchId}>
          {(index === points.length - 1 || index % Math.ceil(points.length / 6) === 0) &&
            <text x={x(index)} y="192" textAnchor="middle">{shortDate(createdAt)}</text>}
          <rect x={Math.max(20, x(index) - hitWidth / 2)} y="12" width={Math.min(hitWidth, 558 - Math.max(20, x(index) - hitWidth / 2))}
            height="164" fill="transparent" tabIndex={0} aria-label={batchId}
            onMouseEnter={() => setHover(index)} onFocus={() => setHover(index)} onBlur={() => setHover(null)} />
        </g>;
      })}
    </svg>
    {active && hover !== null && <div className="chart-tooltip" role="status"
      style={{ left: Math.min(97, x(hover) / 570 * 100) + '%', transform: hover >= points.length / 2 ? 'translateX(-105%)' : 'translateX(8px)' }}>
      <strong>{active.batchId} · {modeLabels[active.mode]}</strong>
      <span>生成成功率 {percent(active.metrics.executionSuccessRate)}（{active.metrics.executionSuccessCount}/{active.metrics.totalCases}）</span>
      <span>画质坏例率 {percent(active.metrics.badRate)}（{active.metrics.badCount}/{active.metrics.judgedCount}）</span>
    </div>}
  </div>;
}

function radarPoint(index: number, radius: number): [number, number] {
  const angle = index * Math.PI * 2 / 5 - Math.PI / 2;
  return [190 + Math.cos(angle) * radius, 124 + Math.sin(angle) * radius];
}

export function RadarChart({ values }: { values: Overview['averages'] }) {
  const [active, setActive] = useState<number | null>(null);
  if (!values?.length) return <Empty>暂无有效数据</Empty>;
  return <svg data-chart="radar" viewBox="0 0 380 230" aria-label="五维质量均分">
    {[1, 2, 3, 4, 5].map((level) =>
      <polygon key={level} className="chart-grid" fill="none" points={values.map((_, i) => radarPoint(i, 16 * level).join(',')).join(' ')} />)}
    {values.map(({ key }, i) => {
      const [x, y] = radarPoint(i, 80);
      return <line className="chart-grid" key={key} x1="190" y1="124" x2={x} y2={y} />;
    })}
    <polygon className="radar-area" points={values.map(({ score }, index) => radarPoint(index, score * 16).join(',')).join(' ')} />
    {values.map(({ key, score }, i) => {
      const [x, y] = radarPoint(i, score * 16);
      const [labelX, labelY] = radarPoint(i, 105);
      return <g key={key} tabIndex={0} aria-label={dimensions[key] + ' ' + score.toFixed(2)}
        onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}>
        <circle cx={x} cy={y} r={12} fill="transparent" />
        <circle className="radar-dot" cx={x} cy={y} r={active === i ? 6.5 : 3.5} />
        <text x={labelX} y={labelY} textAnchor="middle">{dimensions[key]}</text>
        <text x={labelX} y={labelY + 15} textAnchor="middle" className={active === i ? 'radar-active' : 'chart-value'}>{score.toFixed(2)}</text>
      </g>;
    })}
  </svg>;
}

export function DefectChart({ defects, search }: { defects: Overview['defects']; search: string }) {
  const max = defects[0]?.count;
  if (!max) return <Empty>当前筛选下暂无画质缺陷</Empty>;
  return <svg data-chart="defects" viewBox={'0 0 460 ' + (defects.length * 38 + 4)} aria-label="缺陷类型分布">
    {defects.map(({ type, count }, index) => <Link key={type} to={'/batches?' + search + 'status=bad&defect=' + type}
      aria-label={defectLabels[type] + ' ' + count + ' 次'}>
      <g className="defect-row" transform={'translate(0 ' + (index * 38 + 2) + ')'}>
        <rect width="460" height="36" fill="transparent" />
        <text x="5" y="22">{defectLabels[type]}</text>
        <rect x="107" y="12" width="310" height="11" rx="5.5" fill="var(--surface-2)" />
        <rect x="107" y="12" width={310 * count / max} height="11" rx="5.5" fill="var(--bar)" />
        <text x="445" y="22" textAnchor="end" className="chart-value">{count}</text>
      </g>
    </Link>)}
  </svg>;
}
