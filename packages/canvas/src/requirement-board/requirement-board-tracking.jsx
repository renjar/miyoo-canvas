import React, { useState } from 'react';
import { Glyph } from '../ui/icons';
import {
  REFERENCE_KIND_LABELS,
  groupTrackingByStatus,
  safeReferenceUrl,
} from './requirement-board-model.mjs';

function TrackingItemRow({ item }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <article className="req-board-item-card" data-testid={`req-tracking-${item.id}`}>
      <div className="req-board-item-head">
        <span className="req-board-item-title">{item.event}</span>
        {item.detail && (
          <button
            type="button"
            className="req-board-expand-btn"
            aria-expanded={expanded}
            data-testid={`req-tracking-expand-${item.id}`}
            onClick={() => setExpanded(prev => !prev)}
          >
            <Glyph name={expanded ? 'ChevronDown' : 'ChevronRight'} size={12} />
            <span>{expanded ? '收起' : '口径'}</span>
          </button>
        )}
      </div>
      {item.description && <p className="req-board-item-summary">{item.description}</p>}
      {expanded && item.detail && (
        <div className="req-board-item-detail" data-testid={`req-tracking-detail-${item.id}`}>
          {item.detail}
        </div>
      )}
    </article>
  );
}

/**
 * 需求看板「埋点与资料」视图：埋点按状态分组可展开口径明细，资料链接优先内置网页文档打开。
 */
export function RequirementBoardTracking({ board, canUseDocsBrowser = false, onOpenReference }) {
  const groups = groupTrackingByStatus(board?.tracking ?? []);
  const references = (Array.isArray(board?.references) ? board.references : [])
    .map(ref => ({ ...ref, safeUrl: safeReferenceUrl(ref.url) }))
    .filter(ref => Boolean(ref.safeUrl));

  return (
    <div className="req-board-body" data-testid="req-board-tracking">
      {groups.map(group => (
        <section key={group.status} className="req-board-section">
          <div className="req-board-item-title-wrap">
            <h3 className="req-board-section-title">{group.label}</h3>
            <span className="req-board-tone-chip" data-tone={group.tone}>{group.items.length}</span>
          </div>
          <div className="req-board-tracking-list">
            {group.items.map(item => <TrackingItemRow key={item.id} item={item} />)}
          </div>
        </section>
      ))}

      {references.length > 0 && (
        <section className="req-board-section">
          <h3 className="req-board-section-title">关联资料</h3>
          <div className="req-board-ref-list">
            {references.map(ref => (
              <button
                key={ref.id}
                type="button"
                className="req-board-ref-row"
                data-testid={`req-ref-${ref.id}`}
                onClick={() => onOpenReference?.(ref.safeUrl, ref.title)}
              >
                <div className="req-board-item-title-wrap">
                  <Glyph name={canUseDocsBrowser ? 'Globe' : 'ExternalLink'} size={14} />
                  <span className="req-board-item-title">{ref.title}</span>
                  {ref.kind && (
                    <span className="req-board-tone-chip" data-tone="neutral">
                      {REFERENCE_KIND_LABELS[ref.kind] ?? ref.kind}
                    </span>
                  )}
                </div>
                <span className="req-board-ref-url">{ref.safeUrl}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
