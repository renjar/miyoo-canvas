import React, { useEffect, useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '../ui/controls';
import { DataChart } from '../ui/data-charts';
import { Glyph } from '../ui/icons';
import { KPI_STATUS_LABELS, formatKpiValue, formatShortTime } from './requirement-board-model.mjs';

function KpiCard({ kpi }) {
  const [expanded, setExpanded] = useState(false);
  const statusInfo = kpi.status ? KPI_STATUS_LABELS[kpi.status] : null;
  const currentText = formatKpiValue(kpi.currentValue, kpi.unit);
  const baselineText = formatKpiValue(kpi.baselineValue, kpi.unit);
  const targetText = formatKpiValue(kpi.targetValue, kpi.unit);

  return (
    <article className="req-board-kpi-card" data-testid={`req-kpi-${kpi.id}`}>
      <div className="req-board-item-head">
        <span className="req-board-item-title">{kpi.label}</span>
        {statusInfo && (
          <span className="req-board-tone-chip" data-tone={statusInfo.tone}>
            {statusInfo.label}
          </span>
        )}
      </div>
      <div className="req-board-kpi-values">
        <span className="req-board-kpi-current">{currentText}</span>
        {kpi.deltaLabel && (
          <span className="req-board-tone-chip" data-tone={statusInfo?.tone ?? 'neutral'}>
            {kpi.deltaLabel}
          </span>
        )}
      </div>
      <div className="req-board-kpi-triplet">
        <span>{`基线 ${baselineText}`}</span>
        <span>{`目标 ${targetText}`}</span>
        {kpi.detail && (
          <button
            type="button"
            className="req-board-expand-btn"
            aria-expanded={expanded}
            data-testid={`req-kpi-expand-${kpi.id}`}
            onClick={() => setExpanded(prev => !prev)}
          >
            <Glyph name={expanded ? 'ChevronDown' : 'ChevronRight'} size={12} />
            <span>口径</span>
          </button>
        )}
      </div>
      {expanded && kpi.detail && (
        <div className="req-board-item-detail" data-testid={`req-kpi-detail-${kpi.id}`}>
          {kpi.detail}
        </div>
      )}
    </article>
  );
}

/**
 * 需求看板「数据看板」视图：支持多期快照切换、三段式 KPI 对比卡与 4 类通用原生 SVG 图表。
 */
export function RequirementBoardMetrics({ metrics }) {
  const snapshots = Array.isArray(metrics?.snapshots) ? metrics.snapshots : [];
  const [selectedId, setSelectedId] = useState(() => snapshots[snapshots.length - 1]?.id ?? null);

  useEffect(() => {
    if (!snapshots.length) {
      setSelectedId(null);
      return;
    }
    if (!snapshots.some(item => item.id === selectedId)) {
      setSelectedId(snapshots[snapshots.length - 1].id);
    }
  }, [snapshots, selectedId]);

  if (!snapshots.length) {
    return (
      <div className="req-board-body" data-testid="req-board-metrics-empty">
        <p className="req-board-prose">暂无数据快照。</p>
      </div>
    );
  }

  const active = snapshots.find(item => item.id === selectedId) ?? snapshots[snapshots.length - 1];
  const kpis = Array.isArray(active?.kpis) ? active.kpis : [];
  const charts = Array.isArray(active?.charts) ? active.charts : [];

  return (
    <div className="req-board-body" data-testid="req-board-metrics">
      <div className="req-board-snapshot-bar">
        {snapshots.length > 1 ? (
          <SegmentedControl
            size="sm"
            value={active.id}
            onChange={setSelectedId}
            aria-label="选择数据快照期次"
            data-testid="req-snapshot-switcher"
          >
            {snapshots.map(snap => (
              <SegmentedControlItem key={snap.id} value={snap.id} label={snap.label} />
            ))}
          </SegmentedControl>
        ) : (
          <span className="req-board-item-title">{active.label}</span>
        )}
        <div className="req-board-snapshot-meta">
          {active.windowLabel && <span>{active.windowLabel}</span>}
          {active.capturedAt && <span>{`更新于 ${formatShortTime(active.capturedAt)}`}</span>}
          {active.sourceSummary && <span>{active.sourceSummary}</span>}
        </div>
      </div>

      {active.summaryNote && (
        <section className="req-board-summary-card">
          <p className="req-board-summary-text">{active.summaryNote}</p>
        </section>
      )}

      {kpis.length > 0 && (
        <section className="req-board-section">
          <h3 className="req-board-section-title">核心指标对比</h3>
          <div className="req-board-kpi-grid">
            {kpis.map(kpi => <KpiCard key={kpi.id} kpi={kpi} />)}
          </div>
        </section>
      )}

      {charts.length > 0 && (
        <section className="req-board-section">
          <h3 className="req-board-section-title">趋势与分布图表</h3>
          <div className="req-board-charts-list">
            {charts.map(chart => <DataChart key={chart.id} chart={chart} />)}
          </div>
        </section>
      )}
    </div>
  );
}
