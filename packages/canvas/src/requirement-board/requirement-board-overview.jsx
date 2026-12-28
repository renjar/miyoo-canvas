import React, { useState } from 'react';
import { IconButton, StatusDot, Tooltip } from '../ui/controls';
import { Glyph } from '../ui/icons';
import { AnimatePresence, MOTION_DURATION, MOTION_EASE, motion, useReducedMotion } from '../ui/motion';
import { SCOPE_STATUS_LABELS } from './requirement-board-model.mjs';

function toDotVariant(tone) {
  if (tone === 'info') return 'accent';
  if (tone === 'danger') return 'error';
  if (tone === 'success' || tone === 'warning') return tone;
  return 'neutral';
}

function CollapseReveal({ open, testId, children }) {
  const reduced = Boolean(useReducedMotion());
  const transition = reduced
    ? { duration: MOTION_DURATION.reduced }
    : { duration: open ? MOTION_DURATION.base : MOTION_DURATION.exit, ease: open ? MOTION_EASE.inOut : MOTION_EASE.in };

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          className="req-board-collapse"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={transition}
        >
          <div className="req-board-item-detail" data-testid={testId}>
            {children}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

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
            <span className="req-board-status-inline">
              <StatusDot variant={toDotVariant(statusInfo.tone)} label={statusInfo.label} />
              <span>{statusInfo.label}</span>
            </span>
          )}
        </div>
        {(canLocate || item.detail) && (
          <div className="req-board-item-actions">
            {canLocate && (
              <Tooltip content="定位画板" placement="above" alignment="end" hasHoverIndication={false}>
                <IconButton
                  size="sm"
                  variant="ghost"
                  className="req-board-locate-btn"
                  data-testid={`req-locate-board-${item.id}`}
                  label="定位画板"
                  icon={<Glyph name="Crosshair" size={14} />}
                  onClick={() => onLocateBoard(item.linkedSceneId ?? null, item.linkedBoardId ?? null)}
                />
              </Tooltip>
            )}
            {item.detail && (
              <button
                type="button"
                className="req-board-text-toggle"
                aria-expanded={expanded}
                data-testid={`req-scope-expand-${item.id}`}
                onClick={() => setExpanded(prev => !prev)}
              >
                {expanded ? '收起' : '明细'}
              </button>
            )}
          </div>
        )}
      </div>
      {item.summary && <p className="req-board-item-summary">{item.summary}</p>}
      {item.detail && (
        <CollapseReveal open={expanded} testId={`req-scope-detail-${item.id}`}>
          {item.detail}
        </CollapseReveal>
      )}
    </article>
  );
}

/**
 * 需求看板「概览」视图：先核心后明细，模块间留白克制，明细与备注按需平滑展开。
 */
export function RequirementBoardOverview({ board, onLocateBoard }) {
  const [notesExpanded, setNotesExpanded] = useState(false);
  const overview = board?.overview ?? {};
  const goals = Array.isArray(overview.goals) ? overview.goals : [];
  const scopeItems = Array.isArray(overview.scopeItems) ? overview.scopeItems : [];

  return (
    <div className="req-board-body" data-testid="req-board-overview">
      <div className="req-board-content-inner">
        {overview.summary && (
          <section className="req-board-summary-card" aria-label="核心摘要">
            <p className="req-board-summary-text">{overview.summary}</p>
          </section>
        )}

        {overview.background && (
          <section className="req-board-section">
            <h3 className="req-board-section-title">背景</h3>
            <p className="req-board-prose">{overview.background}</p>
          </section>
        )}

        {goals.length > 0 && (
          <section className="req-board-section">
            <h3 className="req-board-section-title">目标</h3>
            <ul className="req-board-goal-list">
              {goals.map((goal, idx) => (
                <li key={`${idx}-${goal.slice(0, 12)}`}>{goal}</li>
              ))}
            </ul>
          </section>
        )}

        {scopeItems.length > 0 && (
          <section className="req-board-section">
            <h3 className="req-board-section-title">范围</h3>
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
              <h3 className="req-board-section-title">备注</h3>
              <button
                type="button"
                className="req-board-text-toggle"
                aria-expanded={notesExpanded}
                data-testid="req-notes-expand-btn"
                onClick={() => setNotesExpanded(prev => !prev)}
              >
                {notesExpanded ? '收起' : '展开'}
              </button>
            </div>
            <CollapseReveal open={notesExpanded} testId="req-notes-detail">
              {overview.notes}
            </CollapseReveal>
          </section>
        )}
      </div>
    </div>
  );
}
