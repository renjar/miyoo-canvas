import React, { useMemo, useState } from 'react';
import { Glyph } from './icons';
import './data-charts.css';

const DEFAULT_TONE_ORDER = ['baseline', 'target', 'current', 'accent', 'muted'];

function resolveTone(tone, index) {
  if (typeof tone === 'string' && DEFAULT_TONE_ORDER.includes(tone)) return tone;
  return DEFAULT_TONE_ORDER[index % DEFAULT_TONE_ORDER.length];
}

function formatNum(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 1000) return value.toLocaleString('zh-CN', { maximumFractionDigits: 1 });
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function niceMax(values) {
  const positives = values.filter(v => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const raw = positives.length ? Math.max(...positives) : 1;
  const exp = Math.floor(Math.log10(raw));
  const base = 10 ** exp;
  const frac = raw / base;
  const ceil = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10;
  return ceil * base;
}

function deriveDetailRows(chart) {
  if (Array.isArray(chart?.detailRows) && chart.detailRows.length > 0) {
    return chart.detailRows;
  }
  if (Array.isArray(chart?.items) && chart.items.length > 0) {
    return chart.items.map(item => ({
      维度: item.label,
      数值: item.value,
      ...(item.share !== undefined ? { 占比: `${formatNum(item.share)}%` } : {}),
      ...(item.baselineValue !== undefined ? { 基线: item.baselineValue } : {}),
    }));
  }
  if (Array.isArray(chart?.categories) && Array.isArray(chart?.series) && chart.series.length > 0) {
    return chart.categories.map((cat, idx) => {
      const row = { 维度: cat };
      for (const s of chart.series) row[s.name] = s.values?.[idx] ?? '—';
      return row;
    });
  }
  return [];
}

function ChartLegend({ series }) {
  if (!Array.isArray(series) || series.length < 2) return null;
  return (
    <div className="ui-chart-legend" role="list" aria-label="图例">
      {series.map((s, idx) => {
        const tone = resolveTone(s.tone, idx);
        return (
          <span key={`${s.name}-${idx}`} className="ui-chart-legend-item" role="listitem">
            <span className={`ui-chart-legend-swatch ui-chart-tone-${tone}`} aria-hidden="true" />
            <span>{s.name}</span>
          </span>
        );
      })}
    </div>
  );
}

function ChartTooltip({ active }) {
  if (!active) return null;
  return (
    <div className="ui-chart-tooltip" role="status" data-testid="chart-tooltip">
      <span className="ui-chart-tooltip-title">{active.title}</span>
      <span className="ui-chart-tooltip-value">{active.value}</span>
      {active.detail && <span className="ui-chart-tooltip-detail">{active.detail}</span>}
    </div>
  );
}

function ChartDetailTable({ rows }) {
  const columns = useMemo(() => {
    const keys = [];
    for (const row of rows) {
      for (const key of Object.keys(row)) {
        if (!keys.includes(key)) keys.push(key);
      }
    }
    return keys;
  }, [rows]);
  if (!rows.length || !columns.length) return null;
  return (
    <div className="ui-chart-table-wrap" data-testid="chart-detail-table">
      <table className="ui-chart-table">
        <thead>
          <tr>
            {columns.map(col => <th key={col} scope="col">{col}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr key={idx}>
              {columns.map(col => (
                <td key={col}>{row[col] !== undefined ? String(row[col]) : '—'}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ComparisonBarSvg({ categories, series, title, onHover }) {
  const w = 560;
  const h = 216;
  const pad = { top: 18, right: 16, bottom: 34, left: 48 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const allValues = series.flatMap(s => (Array.isArray(s.values) ? s.values : []));
  const maxVal = niceMax(allValues);
  const groupCount = Math.max(categories.length, 1);
  const seriesCount = Math.max(series.length, 1);
  const groupW = plotW / groupCount;
  const barGap = 4;
  const innerW = Math.max(12, groupW * 0.68);
  const barW = Math.max(6, Math.min(28, (innerW - barGap * (seriesCount - 1)) / seriesCount));
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <svg className="ui-chart-svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={title} data-chart-kind="comparison-bar">
      {ticks.map(t => {
        const y = pad.top + plotH * (1 - t);
        return (
          <g key={t}>
            <line className={t === 0 ? 'ui-chart-axis-line' : 'ui-chart-grid-line'} x1={pad.left} y1={y} x2={w - pad.right} y2={y} />
            <text className="ui-chart-axis-label" x={pad.left - 8} y={y + 4} textAnchor="end">{formatNum(maxVal * t)}</text>
          </g>
        );
      })}
      {categories.map((cat, cIdx) => {
        const clusterW = seriesCount * barW + (seriesCount - 1) * barGap;
        const startX = pad.left + cIdx * groupW + (groupW - clusterW) / 2;
        return (
          <g key={`${cat}-${cIdx}`}>
            {series.map((s, sIdx) => {
              const rawVal = Number(s.values?.[cIdx] ?? 0);
              const val = Number.isFinite(rawVal) ? Math.max(0, rawVal) : 0;
              const barH = (val / maxVal) * plotH;
              const x = startX + sIdx * (barW + barGap);
              const y = pad.top + plotH - barH;
              const tone = resolveTone(s.tone, sIdx);
              const tip = { title: `${cat} · ${s.name}`, value: formatNum(rawVal) };
              return (
                <rect
                  key={`${s.name}-${sIdx}`}
                  className={`ui-chart-bar-mark ui-chart-tone-${tone}`}
                  x={x}
                  y={y}
                  width={barW}
                  height={Math.max(barH, 1)}
                  rx={3}
                  stroke="none"
                  tabIndex={0}
                  aria-label={`${cat} ${s.name}: ${formatNum(rawVal)}`}
                  onMouseEnter={() => onHover(tip)}
                  onMouseLeave={() => onHover(null)}
                  onFocus={() => onHover(tip)}
                  onBlur={() => onHover(null)}
                />
              );
            })}
            <text className="ui-chart-category-label" x={pad.left + cIdx * groupW + groupW / 2} y={h - 10} textAnchor="middle">
              {cat.length > 10 ? `${cat.slice(0, 9)}…` : cat}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function TrendLineSvg({ categories, series, launchMarker, title, onHover }) {
  const w = 560;
  const h = 216;
  const pad = { top: 24, right: 20, bottom: 34, left: 48 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const allValues = series.flatMap(s => (Array.isArray(s.values) ? s.values : []));
  const maxVal = niceMax(allValues);
  const count = Math.max(categories.length, 1);
  const xFor = idx => (count === 1 ? pad.left + plotW / 2 : pad.left + (idx / (count - 1)) * plotW);
  const yFor = val => pad.top + plotH - (Math.max(0, Number.isFinite(val) ? val : 0) / maxVal) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const markerIdx = launchMarker
    ? categories.findIndex(cat => cat === launchMarker || cat.includes(launchMarker))
    : -1;
  const markerX = launchMarker
    ? (markerIdx >= 0 ? xFor(markerIdx) : pad.left + plotW / 2)
    : null;

  return (
    <svg className="ui-chart-svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={title} data-chart-kind="trend-line">
      {ticks.map(t => {
        const y = pad.top + plotH * (1 - t);
        return (
          <g key={t}>
            <line className={t === 0 ? 'ui-chart-axis-line' : 'ui-chart-grid-line'} x1={pad.left} y1={y} x2={w - pad.right} y2={y} />
            <text className="ui-chart-axis-label" x={pad.left - 8} y={y + 4} textAnchor="end">{formatNum(maxVal * t)}</text>
          </g>
        );
      })}
      {markerX !== null && (
        <g data-testid="chart-launch-marker">
          <line className="ui-chart-launch-line" x1={markerX} y1={pad.top - 4} x2={markerX} y2={pad.top + plotH} />
          <text className="ui-chart-launch-label" x={markerX} y={pad.top - 8} textAnchor="middle">{launchMarker}</text>
        </g>
      )}
      {series.map((s, sIdx) => {
        const tone = resolveTone(s.tone, sIdx);
        const pts = categories.map((cat, idx) => {
          const val = Number(s.values?.[idx] ?? 0);
          return { x: xFor(idx), y: yFor(val), val, cat };
        });
        const d = pts.map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
        return (
          <g key={`${s.name}-${sIdx}`}>
            {pts.length > 0 && <path className={`ui-chart-line-path ui-chart-tone-${tone}`} d={d} fill="none" />}
            {pts.map((pt, idx) => {
              const tip = { title: `${pt.cat} · ${s.name}`, value: formatNum(pt.val) };
              return (
                <circle
                  key={`${s.name}-${idx}`}
                  className={`ui-chart-point ui-chart-tone-${tone}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={3.5}
                  stroke="none"
                  tabIndex={0}
                  aria-label={`${pt.cat} ${s.name}: ${formatNum(pt.val)}`}
                  onMouseEnter={() => onHover(tip)}
                  onMouseLeave={() => onHover(null)}
                  onFocus={() => onHover(tip)}
                  onBlur={() => onHover(null)}
                />
              );
            })}
          </g>
        );
      })}
      {categories.map((cat, idx) => {
        const step = count > 8 ? Math.ceil(count / 6) : 1;
        if (idx % step !== 0 && idx !== count - 1) return null;
        return (
          <text key={`${cat}-${idx}`} className="ui-chart-category-label" x={xFor(idx)} y={h - 10} textAnchor="middle">
            {cat.length > 8 ? `${cat.slice(0, 7)}…` : cat}
          </text>
        );
      })}
    </svg>
  );
}

function DistributionBarSvg({ items, title, onHover }) {
  const rowH = 30;
  const w = 560;
  const h = Math.max(48, items.length * rowH + 16);
  const labelW = 132;
  const rightW = 88;
  const barAreaW = w - labelW - rightW;
  const maxVal = niceMax(items.flatMap(item => [item.value, item.baselineValue].filter(v => Number.isFinite(v))));

  return (
    <svg className="ui-chart-svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={title} data-chart-kind="distribution-bar">
      {items.map((item, idx) => {
        const y = 8 + idx * rowH;
        const barH = 14;
        const barY = y + (rowH - barH) / 2;
        const width = Math.max(2, (Math.max(0, item.value) / maxVal) * barAreaW);
        const baselineX = Number.isFinite(item.baselineValue)
          ? labelW + (Math.max(0, item.baselineValue) / maxVal) * barAreaW
          : null;
        const shareText = Number.isFinite(item.share) ? ` (${formatNum(item.share)}%)` : '';
        const tip = {
          title: item.label,
          value: `${formatNum(item.value)}${shareText}`,
          detail: item.detail,
        };
        return (
          <g key={`${item.label}-${idx}`}>
            <text className="ui-chart-category-label" x={labelW - 10} y={barY + 11} textAnchor="end">
              {item.label.length > 10 ? `${item.label.slice(0, 9)}…` : item.label}
            </text>
            <rect className="ui-chart-bar-track" x={labelW} y={barY} width={barAreaW} height={barH} rx={4} />
            <rect
              className="ui-chart-bar-mark ui-chart-tone-current"
              x={labelW}
              y={barY}
              width={width}
              height={barH}
              rx={4}
              stroke="none"
              tabIndex={0}
              aria-label={`${item.label}: ${formatNum(item.value)}${shareText}`}
              onMouseEnter={() => onHover(tip)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(tip)}
              onBlur={() => onHover(null)}
            />
            {baselineX !== null && (
              <line className="ui-chart-launch-line" x1={baselineX} y1={barY - 2} x2={baselineX} y2={barY + barH + 2} />
            )}
            <text className="ui-chart-value-label" x={labelW + barAreaW + 10} y={barY + 11}>
              {`${formatNum(item.value)}${shareText}`}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function FunnelSvg({ items, title, onHover }) {
  const rowH = 38;
  const w = 560;
  const h = Math.max(60, items.length * rowH + 16);
  const labelW = 132;
  const rightW = 104;
  const stageMaxW = w - labelW - rightW;
  const centerX = labelW + stageMaxW / 2;
  const maxVal = Math.max(...items.map(item => Math.max(0, item.value)), 1);

  return (
    <svg className="ui-chart-svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={title} data-chart-kind="funnel">
      {items.map((item, idx) => {
        const y = 8 + idx * rowH;
        const barH = 26;
        const topRatio = Math.max(0.14, Math.max(0, item.value) / maxVal);
        const nextVal = items[idx + 1]?.value;
        const bottomRatio = nextVal !== undefined
          ? Math.max(0.14, Math.max(0, nextVal) / maxVal)
          : Math.max(0.12, topRatio * 0.9);
        const topHalf = (topRatio * stageMaxW) / 2;
        const bottomHalf = (bottomRatio * stageMaxW) / 2;
        const points = [
          `${(centerX - topHalf).toFixed(1)},${y}`,
          `${(centerX + topHalf).toFixed(1)},${y}`,
          `${(centerX + bottomHalf).toFixed(1)},${y + barH}`,
          `${(centerX - bottomHalf).toFixed(1)},${y + barH}`,
        ].join(' ');
        const shareText = Number.isFinite(item.share) ? `${formatNum(item.share)}%` : `${formatNum((item.value / maxVal) * 100)}%`;
        const tip = {
          title: item.label,
          value: `${formatNum(item.value)}（${shareText}）`,
          detail: item.detail,
        };
        return (
          <g key={`${item.label}-${idx}`}>
            <text className="ui-chart-category-label" x={labelW - 10} y={y + 17} textAnchor="end">
              {item.label.length > 10 ? `${item.label.slice(0, 9)}…` : item.label}
            </text>
            <polygon
              className={`ui-chart-funnel-stage ui-chart-tone-${idx === 0 ? 'accent' : 'current'}`}
              points={points}
              opacity={Math.max(0.42, 1 - idx * 0.14)}
              stroke="none"
              tabIndex={0}
              aria-label={`${item.label}: ${formatNum(item.value)} (${shareText})`}
              onMouseEnter={() => onHover(tip)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(tip)}
              onBlur={() => onHover(null)}
            />
            <text className="ui-chart-value-label" x={labelW + stageMaxW + 10} y={y + 17}>
              {`${formatNum(item.value)} · ${shareText}`}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/**
 * 受控通用原生 SVG 数据图表组件（唯一允许内联 SVG 图表图元的 UI 出口，不含任何手写图标）。
 */
export function DataChart({ chart }) {
  const [hoverInfo, setHoverInfo] = useState(null);
  const [showTable, setShowTable] = useState(false);
  const detailRows = useMemo(() => deriveDetailRows(chart), [chart]);

  if (!chart || typeof chart !== 'object') return null;

  const categories = Array.isArray(chart.categories) ? chart.categories : [];
  const series = Array.isArray(chart.series) ? chart.series : [];
  const items = Array.isArray(chart.items) ? chart.items : [];
  const hasSeriesData = categories.length > 0 && series.some(s => Array.isArray(s.values) && s.values.length > 0);
  const hasItemsData = items.length > 0;

  let body = null;
  if (chart.kind === 'comparison-bar' && hasSeriesData) {
    body = <ComparisonBarSvg categories={categories} series={series} title={chart.title} onHover={setHoverInfo} />;
  } else if (chart.kind === 'trend-line' && hasSeriesData) {
    body = <TrendLineSvg categories={categories} series={series} launchMarker={chart.launchMarker} title={chart.title} onHover={setHoverInfo} />;
  } else if (chart.kind === 'distribution-bar' && hasItemsData) {
    body = <DistributionBarSvg items={items} title={chart.title} onHover={setHoverInfo} />;
  } else if (chart.kind === 'funnel' && hasItemsData) {
    body = <FunnelSvg items={items} title={chart.title} onHover={setHoverInfo} />;
  } else {
    body = <div className="ui-chart-empty">暂无图表数据</div>;
  }

  return (
    <section className="ui-chart-card" data-testid={`data-chart-${chart.id}`} data-chart-kind={chart.kind}>
      <header className="ui-chart-header">
        <div className="ui-chart-title-group">
          <h4 className="ui-chart-title">{chart.title}</h4>
          {chart.subtitle && <p className="ui-chart-subtitle">{chart.subtitle}</p>}
        </div>
        {detailRows.length > 0 && (
          <button
            type="button"
            className="ui-chart-table-toggle"
            aria-expanded={showTable}
            data-testid={`chart-table-toggle-${chart.id}`}
            onClick={() => setShowTable(prev => !prev)}
          >
            <Glyph name={showTable ? 'ChevronDown' : 'ChevronRight'} size={12} />
            <span>{showTable ? '收起明细' : '查看明细'}</span>
          </button>
        )}
      </header>
      {(chart.kind === 'comparison-bar' || chart.kind === 'trend-line') && <ChartLegend series={series} />}
      <div className="ui-chart-canvas">
        <ChartTooltip active={hoverInfo} />
        {body}
      </div>
      {showTable && <ChartDetailTable rows={detailRows} />}
    </section>
  );
}
