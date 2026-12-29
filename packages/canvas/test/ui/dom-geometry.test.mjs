import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DOM_GEOMETRY_SELECTORS,
  DOM_GEOMETRY_TOLERANCE,
  NARROW_VIEWPORTS,
  checkCenterAlignment,
  checkContainerChildBounds,
  checkHorizontalOverflow,
} from '../../audit/dom-geometry.mjs';

const makeRect = (left, top, width, height) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  width,
  height,
});

test('默认容差与窄屏视口规格符合约定', () => {
  assert.equal(DOM_GEOMETRY_TOLERANCE, 1);
  assert.deepEqual(NARROW_VIEWPORTS, [[390, 844], [420, 844]]);
  assert.ok(DOM_GEOMETRY_SELECTORS.avatarContainers.includes('.agent-avatar-button'));
  assert.ok(DOM_GEOMETRY_SELECTORS.selectedContainers.includes('[data-selected="true"]'));
  assert.ok(DOM_GEOMETRY_SELECTORS.excludedChildren.includes('[data-miyoo-avatar-glow]'));
  assert.ok(DOM_GEOMETRY_SELECTORS.excludedChildren.includes('.review-avatar-status'));
  assert.ok(DOM_GEOMETRY_SELECTORS.excludedChildren.includes('.sr-only'));
});

test('checkContainerChildBounds 在 0px / 1px 容差内通过，超过 1px 报错', () => {
  const parent = makeRect(10, 20, 40, 40);

  const exact = checkContainerChildBounds(parent, makeRect(10, 20, 40, 40));
  assert.equal(exact.ok, true);
  assert.deepEqual(exact.overflow, { left: 0, top: 0, right: 0, bottom: 0 });

  const withinOnePx = checkContainerChildBounds(parent, makeRect(9, 19, 42, 42));
  assert.equal(withinOnePx.ok, true);
  assert.deepEqual(withinOnePx.overflow, { left: 1, top: 1, right: 1, bottom: 1 });

  const overflowRight = checkContainerChildBounds(parent, makeRect(14, 20, 38, 40));
  assert.equal(overflowRight.ok, false);
  assert.equal(overflowRight.overflow.right, 2);

  const overflowLeft = checkContainerChildBounds(parent, makeRect(8.5, 20, 40, 40));
  assert.equal(overflowLeft.ok, false);
  assert.equal(overflowLeft.overflow.left, 1.5);

  const overflowTop = checkContainerChildBounds(parent, makeRect(10, 18.5, 40, 40));
  assert.equal(overflowTop.ok, false);
  assert.equal(overflowTop.overflow.top, 1.5);

  const overflowBottom = checkContainerChildBounds(parent, makeRect(10, 20, 40, 41.5));
  assert.equal(overflowBottom.ok, false);
  assert.equal(overflowBottom.overflow.bottom, 1.5);
});

test('checkCenterAlignment 在 0px / 1px 偏移内通过，超过 1px 报错', () => {
  const parent = makeRect(100, 200, 32, 32);

  const exact = checkCenterAlignment(parent, makeRect(104, 204, 24, 24));
  assert.equal(exact.ok, true);
  assert.equal(exact.centerDx, 0);
  assert.equal(exact.centerDy, 0);

  const withinOnePx = checkCenterAlignment(parent, makeRect(105, 203, 24, 24));
  assert.equal(withinOnePx.ok, true);
  assert.equal(withinOnePx.centerDx, 1);
  assert.equal(withinOnePx.centerDy, -1);

  const shiftedX = checkCenterAlignment(parent, makeRect(105.5, 204, 24, 24));
  assert.equal(shiftedX.ok, false);
  assert.equal(shiftedX.centerDx, 1.5);
  assert.equal(shiftedX.centerDy, 0);

  const shiftedY = checkCenterAlignment(parent, makeRect(104, 206, 24, 24));
  assert.equal(shiftedY.ok, false);
  assert.equal(shiftedY.centerDx, 0);
  assert.equal(shiftedY.centerDy, 2);
});

test('checkHorizontalOverflow 在 0px / 1px 容差内通过，超过 1px 报错', () => {
  assert.equal(checkHorizontalOverflow(390, 390).ok, true);
  assert.equal(checkHorizontalOverflow(391, 390).ok, true);
  assert.equal(checkHorizontalOverflow(388, 390).ok, true);

  const overflow = checkHorizontalOverflow(391.5, 390);
  assert.equal(overflow.ok, false);
  assert.equal(overflow.overflow, 1.5);

  const severe = checkHorizontalOverflow(480, 390);
  assert.equal(severe.ok, false);
  assert.equal(severe.overflow, 90);
});
