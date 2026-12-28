export const DOM_GEOMETRY_TOLERANCE = 1;

export const NARROW_VIEWPORTS = [
  [390, 844],
  [420, 844],
];

export const DOM_GEOMETRY_SELECTORS = {
  selectedContainers: [
    '[data-selected="true"]',
    '[aria-selected="true"]',
    '[aria-pressed="true"]',
    '.ui-choice-card[aria-checked="true"]',
    '.ui-selectable-row[data-selected="true"]',
  ],
  selectedSkipAncestors: [
    '.react-flow__node',
    '[data-board-surface]',
    '[data-board]',
    '.canvas-board',
  ],
  avatarContainers: [
    '.agent-avatar-button',
    '.review-avatar',
    '.unified-avatar-pin:not([data-pin-expanded="true"])',
    'button:has(> [data-miyoo-avatar])',
  ],
  excludedChildren: [
    '[data-miyoo-avatar-glow]',
    '.review-avatar-status',
    '.unified-avatar-pin-badge',
    '.sr-only',
    '.astryx-screen-reader-only',
    '[aria-hidden="true"][data-decorative]',
  ],
};

export function checkContainerChildBounds(parentRect, childRect, tolerance = DOM_GEOMETRY_TOLERANCE) {
  const overflow = {
    left: Number((parentRect.left - childRect.left).toFixed(3)),
    top: Number((parentRect.top - childRect.top).toFixed(3)),
    right: Number((childRect.right - parentRect.right).toFixed(3)),
    bottom: Number((childRect.bottom - parentRect.bottom).toFixed(3)),
  };
  const ok = overflow.left <= tolerance
    && overflow.top <= tolerance
    && overflow.right <= tolerance
    && overflow.bottom <= tolerance;
  return { ok, tolerance, overflow };
}

export function checkCenterAlignment(parentRect, childRect, tolerance = DOM_GEOMETRY_TOLERANCE) {
  const parentCenterX = parentRect.left + parentRect.width / 2;
  const parentCenterY = parentRect.top + parentRect.height / 2;
  const childCenterX = childRect.left + childRect.width / 2;
  const childCenterY = childRect.top + childRect.height / 2;
  const centerDx = Number((childCenterX - parentCenterX).toFixed(3));
  const centerDy = Number((childCenterY - parentCenterY).toFixed(3));
  const ok = Math.abs(centerDx) <= tolerance && Math.abs(centerDy) <= tolerance;
  return { ok, tolerance, centerDx, centerDy };
}

export function checkHorizontalOverflow(scrollWidth, innerWidth, tolerance = DOM_GEOMETRY_TOLERANCE) {
  const overflow = Number((scrollWidth - innerWidth).toFixed(3));
  const ok = overflow <= tolerance;
  return { ok, tolerance, scrollWidth, innerWidth, overflow };
}

/**
 * 浏览器端自包含 DOM 几何检查函数，可直接传给 browser.evaluate 执行。
 * 保持内部判定逻辑与本模块导出的 3 个纯函数完全一致。
 */
export function evaluateDomGeometry(options = {}) {
  const tolerance = options.tolerance ?? 1;
  const checkOverflow = options.checkOverflow ?? true;
  const selectors = options.selectors;
  const selectedSelector = selectors.selectedContainers.join(', ');
  const selectedSkipSelector = selectors.selectedSkipAncestors.join(', ');
  const avatarSelector = selectors.avatarContainers.join(', ');
  const excludedChildSelector = selectors.excludedChildren.join(', ');

  const isVisible = node => {
    if (!node || !(node instanceof Element)) return false;
    if (node.closest('[hidden], [inert], iframe, .astryx-screen-reader-only')) return false;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility !== 'visible') return false;
    if (Number(style.opacity) === 0 || style.clipPath === 'inset(50%)' || style.clip === 'rect(0px, 0px, 0px, 0px)') return false;
    if (!node.getClientRects().length) return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const labelOf = node => {
    if (!node) return '';
    const classes = [...node.classList].slice(0, 3).join('.');
    return node.localName + (node.id ? '#' + node.id : '') + (classes ? '.' + classes : '');
  };

  const toRect = rect => ({
    left: Number(rect.left.toFixed(2)),
    top: Number(rect.top.toFixed(2)),
    right: Number(rect.right.toFixed(2)),
    bottom: Number(rect.bottom.toFixed(2)),
    width: Number(rect.width.toFixed(2)),
    height: Number(rect.height.toFixed(2)),
  });

  const checkBounds = (parentRect, childRect) => {
    const overflow = {
      left: Number((parentRect.left - childRect.left).toFixed(3)),
      top: Number((parentRect.top - childRect.top).toFixed(3)),
      right: Number((childRect.right - parentRect.right).toFixed(3)),
      bottom: Number((childRect.bottom - parentRect.bottom).toFixed(3)),
    };
    const ok = overflow.left <= tolerance
      && overflow.top <= tolerance
      && overflow.right <= tolerance
      && overflow.bottom <= tolerance;
    return { ok, tolerance, overflow };
  };

  const checkCenter = (parentRect, childRect) => {
    const parentCenterX = parentRect.left + parentRect.width / 2;
    const parentCenterY = parentRect.top + parentRect.height / 2;
    const childCenterX = childRect.left + childRect.width / 2;
    const childCenterY = childRect.top + childRect.height / 2;
    const centerDx = Number((childCenterX - parentCenterX).toFixed(3));
    const centerDy = Number((childCenterY - parentCenterY).toFixed(3));
    const ok = Math.abs(centerDx) <= tolerance && Math.abs(centerDy) <= tolerance;
    return { ok, tolerance, centerDx, centerDy };
  };

  const violations = [];
  let checkedSelected = 0;
  let checkedAvatars = 0;

  for (const container of document.querySelectorAll(selectedSelector)) {
    if (container.closest(selectedSkipSelector)) continue;
    if (!isVisible(container)) continue;
    checkedSelected++;
    const parentRect = container.getBoundingClientRect();
    for (const child of container.children) {
      if (child.matches(excludedChildSelector) || !isVisible(child)) continue;
      const childRect = child.getBoundingClientRect();
      const boundsResult = checkBounds(parentRect, childRect);
      if (!boundsResult.ok) {
        violations.push({
          kind: 'selectedChildOverflow',
          container: labelOf(container),
          child: labelOf(child),
          parentRect: toRect(parentRect),
          childRect: toRect(childRect),
          overflow: boundsResult.overflow,
          tolerance,
        });
      }
    }
  }

  for (const container of document.querySelectorAll(avatarSelector)) {
    if (!isVisible(container)) continue;
    checkedAvatars++;
    const parentRect = container.getBoundingClientRect();
    for (const child of container.children) {
      if (child.matches(excludedChildSelector) || !isVisible(child)) continue;
      const childRect = child.getBoundingClientRect();
      const boundsResult = checkBounds(parentRect, childRect);
      if (!boundsResult.ok) {
        violations.push({
          kind: 'avatarChildOverflow',
          container: labelOf(container),
          child: labelOf(child),
          parentRect: toRect(parentRect),
          childRect: toRect(childRect),
          overflow: boundsResult.overflow,
          tolerance,
        });
      }
      const centerResult = checkCenter(parentRect, childRect);
      if (!centerResult.ok) {
        violations.push({
          kind: 'avatarCenterOffset',
          container: labelOf(container),
          child: labelOf(child),
          parentRect: toRect(parentRect),
          childRect: toRect(childRect),
          centerDx: centerResult.centerDx,
          centerDy: centerResult.centerDy,
          tolerance,
        });
      }
    }
  }

  let viewport = null;
  if (checkOverflow) {
    const scrollWidth = document.documentElement.scrollWidth;
    const innerWidth = window.innerWidth;
    const overflow = Number((scrollWidth - innerWidth).toFixed(3));
    viewport = { width: innerWidth, height: window.innerHeight, scrollWidth, overflow };
    if (overflow > tolerance) {
      violations.push({
        kind: 'horizontalOverflow',
        scrollWidth,
        innerWidth,
        overflow,
        tolerance,
      });
    }
  }

  return {
    checked: { selected: checkedSelected, avatars: checkedAvatars },
    viewport,
    violations,
  };
}
