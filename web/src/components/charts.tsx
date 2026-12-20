import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Overview, TrendPoint } from '../../../src/shared/web-contracts.js';
import { defectLabels, dimensions } from '../../../src/shared/metrics.js';
import { Empty, modeLabels, percent, shortDate } from './ui.js';

function useContainerWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => {
      const next = Math.floor(node.getBoundingClientRect().width);
      if (next > 0) setWidth(next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entryWidth = Math.floor(entries[0]?.contentRect.width ?? 0);
      if (entryWidth > 0) setWidth(entryWidth);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function TrendChart({ points }: { points: TrendPoint[] }) {
  const [ref, rawWidth] = useContainerWidth(640);
  const [hover, setHover] = useState<number | null>(null);
  const gradient = useId();
  if (!points.length) return <Empty>暂无巡检批次</Empty>;

  const width = Math.max(260, rawWidth);
  const isNarrow = width < 460;
  const height = isNarrow ? 200 : 232;
  const padLeft = 44;
  const padRight = isNarrow ? 14 : 18;
  const padTop = 16;
  const padBottom = 28;
  const plotWidth = Math.max(100, width - padLeft - padRight);
  const plotBottom = height - padBottom;
  const plotHeight = plotBottom - padTop;

  const x = (index: number) => points.length === 1
    ? padLeft + plotWidth / 2
    : padLeft + plotWidth * index / (points.length - 1);
  const y = (rate: number) => plotBottom - plotHeight * rate;
  const active = hover === null ? undefined : points[hover];

  const maxTicks = width < 360 ? 3 : width < 520 ? 4 : 6;
  const step = Math.max(1, Math.ceil(points.length / maxTicks));
  const series = [
    { key: 'executionSuccessRate', stroke: 'var(--accent)', strokeWidth: 1.75, dashed: false },
    { key: 'badRate', stroke: 'var(--muted)', strokeWidth: 1.5, dashed: true },
  ] as const;

  const areaPoints = points.length > 1 && points.every(({ metrics }) => metrics.executionSuccessRate !== null)
    ? [
      ...points.map(({ metrics }, index) => x(index) + ',' + y(metrics.executionSuccessRate!)),
      x(points.length - 1) + ',' + plotBottom,
      x(0) + ',' + plotBottom,
    ].join(' ')
    : null;

  const tooltipAlignStyle = hover !== null && !isNarrow
    ? (x(hover) / width > 0.55
      ? { right: Math.max(4, width - x(hover) + 12) + 'px' }
      : { left: Math.max(4, x(hover) + 12) + 'px' })
    : undefined;

  return <div className="trend-wrap chart-box" ref={ref}>
    <svg data-chart="trend" viewBox={'0 0 ' + width + ' ' + height} aria-label="质量趋势" onMouseLeave={() => setHover(null)}>
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.08" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 0.25, 0.5, 0.75, 1].map((level) => <g key={level}>
        <line className="chart-grid" x1={padLeft} x2={width - padRight} y1={y(level)} y2={y(level)}
          strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
        <text className="chart-axis-text" x={padLeft - 8} y={y(level) + 4} textAnchor="end">{percent(level)}</text>
      </g>)}
      {areaPoints && <polygon fill={'url(#' + gradient + ')'} points={areaPoints} />}
      {active && hover !== null && <line x1={x(hover)} x2={x(hover)} y1={padTop - 4} y2={plotBottom + 2}
        stroke="var(--line-strong)" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
      {series.map(({ key, stroke, strokeWidth, dashed }) => {
        let path = '';
        let hasPrevious = false;
        points.forEach(({ metrics }, index) => {
          const value = metrics[key];
          if (value !== null) path += (hasPrevious ? ' L' : ' M') + x(index) + ',' + y(value);
          hasPrevious = value !== null;
        });
        return <g key={key}>
          <path d={path} fill="none" stroke={stroke} strokeWidth={strokeWidth}
            strokeDasharray={dashed ? '5 4' : undefined} strokeLinejoin="round" strokeLinecap="round"
            vectorEffect="non-scaling-stroke" />
          {points.map(({ batchId, metrics }, index) => {
            const value = metrics[key];
            if (value === null) return null;
            const isHovered = hover === index;
            return <g key={batchId}>
              {isHovered && <circle cx={x(index)} cy={y(value)} r={7} fill={stroke} fillOpacity={0.18} />}
              <circle cx={x(index)} cy={y(value)} r={isHovered ? 4 : 2.5}
                fill={isHovered ? stroke : 'var(--surface)'} stroke={stroke} strokeWidth={1.5}
                vectorEffect="non-scaling-stroke" />
            </g>;
          })}
        </g>;
      })}
      {points.map(({ batchId, createdAt }, index) => {
        const isLast = index === points.length - 1;
        const showLabel = isLast || (index % step === 0 && x(points.length - 1) - x(index) >= 42);
        const anchor = points.length === 1 ? 'middle' : index === 0 ? 'start' : isLast ? 'end' : 'middle';
        const leftEdge = index === 0 ? Math.max(0, padLeft - 8) : (x(index - 1) + x(index)) / 2;
        const rightEdge = isLast ? width : (x(index) + x(index + 1)) / 2;
        const rectWidth = Math.max(1, rightEdge - leftEdge);
        return <g key={batchId}>
          {showLabel && <text className="chart-axis-text" x={x(index)} y={height - 8} textAnchor={anchor}>{shortDate(createdAt)}</text>}
          <rect x={leftEdge} y={padTop - 4} width={rectWidth} height={plotHeight + 8}
            fill="transparent" tabIndex={0} aria-label={batchId}
            onMouseEnter={() => setHover(index)} onFocus={() => setHover(index)} onBlur={() => setHover(null)} />
        </g>;
      })}
    </svg>
    {active && hover !== null && <div className={'chart-tooltip' + (isNarrow ? ' chart-tooltip-inline' : '')}
      role="status" style={tooltipAlignStyle}>
      <strong>{active.batchId} · {modeLabels[active.mode]}</strong>
      <span>生成成功率 {percent(active.metrics.executionSuccessRate)}（{active.metrics.executionSuccessCount}/{active.metrics.totalCases}）</span>
      <span>画质坏例率 {percent(active.metrics.badRate)}（{active.metrics.badCount}/{active.metrics.judgedCount}）</span>
    </div>}
  </div>;
}

function radarPoint(cx: number, cy: number, index: number, radius: number): [number, number] {
  const angle = index * Math.PI * 2 / 5 - Math.PI / 2;
  return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
}

export function RadarChart({ values }: { values: Overview['averages'] }) {
  const [ref, rawWidth] = useContainerWidth(340);
  const [active, setActive] = useState<number | null>(null);
  if (!values?.length) return <Empty>暂无有效数据</Empty>;

  const width = Math.max(240, rawWidth);
  const height = 232;
  const cx = width / 2;
  const cy = height / 2 + 8;
  const maxRadius = Math.min(76, Math.max(46, Math.floor((width - 138) / 2)), Math.floor((height - 80) / 2));
  const labelRadius = maxRadius + 24;

  return <div className="chart-box" ref={ref}>
    <svg data-chart="radar" viewBox={'0 0 ' + width + ' ' + height} aria-label="五维质量均分">
      {[1, 2, 3, 4, 5].map((level) =>
        <polygon key={level} className="chart-grid" fill="none" vectorEffect="non-scaling-stroke"
          points={values.map((_, i) => radarPoint(cx, cy, i, maxRadius * level / 5).join(',')).join(' ')} />)}
      {values.map(({ key }, i) => {
        const [x, y] = radarPoint(cx, cy, i, maxRadius);
        return <line key={key} className={active === i ? 'radar-axis radar-axis-active' : 'radar-axis'}
          x1={cx} y1={cy} x2={x} y2={y} vectorEffect="non-scaling-stroke" />;
      })}
      <polygon className="radar-area" vectorEffect="non-scaling-stroke"
        points={values.map(({ score }, index) => radarPoint(cx, cy, index, maxRadius * score / 5).join(',')).join(' ')} />
      {values.map(({ key, score }, i) => {
        const [x, y] = radarPoint(cx, cy, i, maxRadius * score / 5);
        const [labelX, labelY] = radarPoint(cx, cy, i, labelRadius);
        const isActive = active === i;
        return <g key={key} tabIndex={0} aria-label={dimensions[key] + ' ' + score.toFixed(2)}
          onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)}
          onFocus={() => setActive(i)} onBlur={() => setActive(null)}>
          <circle cx={x} cy={y} r={12} fill="transparent" />
          <circle className={isActive ? 'radar-dot radar-dot-active' : 'radar-dot'} cx={x} cy={y}
            r={isActive ? 4.5 : 2.5} vectorEffect="non-scaling-stroke" />
          <text x={labelX} y={labelY - 2} textAnchor="middle" fill={isActive ? 'var(--text)' : undefined}>{dimensions[key]}</text>
          <text x={labelX} y={labelY + 13} textAnchor="middle" className={isActive ? 'radar-active' : 'chart-value'}>{score.toFixed(2)}</text>
        </g>;
      })}
    </svg>
  </div>;
}

export function DefectChart({ defects, search }: { defects: Overview['defects']; search: string }) {
  const [ref, rawWidth] = useContainerWidth(420);
  const max = defects[0]?.count;
  if (!max) return <Empty>当前筛选下暂无画质缺陷</Empty>;

  const width = Math.max(260, rawWidth);
  const rowHeight = 36;
  const barHeight = 6;
  const labelWidth = Math.min(108, Math.max(78, Math.floor(width * 0.28)));
  const countWidth = 34;
  const barX = labelWidth + 8;
  const barMaxWidth = Math.max(48, width - barX - countWidth - 8);
  const barY = (rowHeight - barHeight) / 2;

  return <div className="chart-box" ref={ref}>
    <svg data-chart="defects" viewBox={'0 0 ' + width + ' ' + (defects.length * rowHeight + 4)} aria-label="缺陷类型分布">
      {defects.map(({ type, count }, index) => <Link key={type} to={'/batches?' + search + 'status=bad&defect=' + type}
        aria-label={defectLabels[type] + ' ' + count + ' 次'}>
        <g className="defect-row" transform={'translate(0 ' + (index * rowHeight + 2) + ')'}>
          <rect className="defect-row-bg" width={width} height={rowHeight - 2} rx="4" />
          <text x="6" y={rowHeight / 2 + 4}>{defectLabels[type]}</text>
          <rect x={barX} y={barY} width={barMaxWidth} height={barHeight} rx="2" ry="2" fill="var(--surface-2)" />
          <rect className="defect-bar" x={barX} y={barY} width={Math.max(4, barMaxWidth * count / max)}
            height={barHeight} rx="2" ry="2" />
          <text x={width - 6} y={rowHeight / 2 + 4} textAnchor="end" className="chart-value">{count}</text>
        </g>
      </Link>)}
    </svg>
  </div>;
}
