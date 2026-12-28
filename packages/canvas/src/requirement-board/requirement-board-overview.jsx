import React, { useState } from 'react';
import { Glyph } from '../ui/icons';
import { SCOPE_STATUS_LABELS } from './requirement-board-model.mjs';

function ScopeItemCard({ item, onLocateBoard }) {
  const [expanded, setExpanded] = useState(false);
  const statusInfo = item.status ? SCOPE_STATUS_LABELS[item.status] : null;
  const canLocate = Boolean(item.linkedSceneId || item.linkedBoardId) && typeof onLocateBoard === 'function';

  return (
    <article className="req-board-item-card" data-testid={`req-scope-item-${item.id}`}>
      <div className="req-board-item-head">
        <div className="req-board-item-title-wrap">
          <span className="req-board-item-title">{item.title}</span>
          {statusInfo && (
            <span className="req-board-tone-chip" data-tone={statusInfo.tone}>
              {statusInfo.label}
            </span>
          )}
        </div>
        <div className="req-board-item-actions">
          {canLocate && (
            <button
              type="button"
              className="req-board-link-btn"
              data-testid={`req-locate-board-${item.id}`}
              onClick={() => onLocateBoard(item.linkedSceneId ?? null, item.linkedBoardId ?? null)}
            >
              <Glyph name="Crosshair" size={12} />
              <span>定位画板</span>
            </button>
          )}
          {item.detail && (
            <button
              type="button"
              className="req-board-expand-btn"
              aria-expanded={expanded}
              data-testid={`req-scope-expand-${item.id}`}
              onClick={() => setExpanded(prev => !prev)}
            >
              <Glyph name={expanded ? 'ChevronDown' : 'ChevronRight'} size={12} />
              <span>{expanded ? '收起' : '明细'}</span>
            </button>
          )}
        </div>
      </div>
      {item.summary && <p className="req-board-item-summary">{item.summary}</p>}
      {expanded && item.detail && (
        <div className="req-board-item-detail" data-testid={`req-scope-detail-${item.id}`}>
          {item.detail}
        </div>
      )}
    </article>
  );
}

/**
 * 需求看板「概览」视图：先呈一句话核心摘要、背景要点、核心目标、范围卡列表，明细与边界备注按需展开。
 */
export function RequirementBoardOverview({ board, onLocateBoard }) {
  const [notesExpanded, setNotesExpanded] = useState(false);
  const overview = board?.overview ?? {};
  const goals = Array.isArray(overview.goals) ? overview.goals : [];
  const scopeItems = Array.isArray(overview.scopeItems) ? overview.scopeItems : [];

  return (
    <div className="req-board-body" data-testid="req-board-overview">
      {overview.summary && (
        <section className="req-board-summary-card" aria-label="核心摘要">
          <p className="req-board-summary-text">{overview.summary}</p>
        </section>
      )}

      {overview.background && (
        <section className="req-board-section">
          <h3 className="req-board-section-title">背景与问题</h3>
          <p className="req-board-prose">{overview.background}</p>
        </section>
      )}

      {goals.length > 0 && (
        <section className="req-board-section">
          <h3 className="req-board-section-title">核心目标</h3>
          <ul className="req-board-goal-list">
            {goals.map((goal, idx) => (
              <li key={`${idx}-${goal.slice(0, 12)}`}>{goal}</li>
            ))}
          </ul>
        </section>
      )}

      {scopeItems.length > 0 && (
        <section className="req-board-section">
          <h3 className="req-board-section-title">核心范围</h3>
          <div className="req-board-scope-list">
            {scopeItems.map(item => (
              <ScopeItemCard key={item.id} item={item} onLocateBoard={onLocateBoard} />
            ))}
          </div>
        </section>
      )}

      {overview.notes && (
        <section className="req-board-section">
          <div className="req-board-item-head">
            <h3 className="req-board-section-title">边界与决策备注</h3>
            <button
              type="button"
              className="req-board-expand-btn"
              aria-expanded={notesExpanded}
              data-testid="req-notes-expand-btn"
              onClick={() => setNotesExpanded(prev => !prev)}
            >
              <Glyph name={notesExpanded ? 'ChevronDown' : 'ChevronRight'} size={12} />
              <span>{notesExpanded ? '收起' : '展开'}</span>
            </button>
          </div>
          {notesExpanded && (
            <div className="req-board-item-detail" data-testid="req-notes-detail">
              {overview.notes}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
