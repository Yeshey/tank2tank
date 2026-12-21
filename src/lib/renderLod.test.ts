import { describe, expect, it } from 'vitest';
import {
  REMOTE_COLLIDER_RANGE,
  REMOTE_COLLIDER_RANGE_SQ,
  REMOTE_DETAIL_RANGE,
  REMOTE_DETAIL_RANGE_SQ,
  REMOTE_VISIBLE_RANGE,
  REMOTE_VISIBLE_RANGE_SQ,
  cameraFocusXZ,
  classifyRenderLod,
  distSqToCameraFocus,
} from './renderLod';

describe('renderLod ranges', () => {
  it('publishes the Round-2 ranges and their squares', () => {
    expect(REMOTE_COLLIDER_RANGE).toBe(38);
    expect(REMOTE_COLLIDER_RANGE_SQ).toBe(38 * 38);
    expect(REMOTE_DETAIL_RANGE).toBe(68);
    expect(REMOTE_DETAIL_RANGE_SQ).toBe(68 * 68);
    expect(REMOTE_VISIBLE_RANGE).toBe(135);
    expect(REMOTE_VISIBLE_RANGE_SQ).toBe(135 * 135);
    // Ordering invariant the classifier relies on.
    expect(REMOTE_COLLIDER_RANGE_SQ).toBeLessThan(REMOTE_DETAIL_RANGE_SQ);
    expect(REMOTE_DETAIL_RANGE_SQ).toBeLessThan(REMOTE_VISIBLE_RANGE_SQ);
  });
});

describe('classifyRenderLod thresholds', () => {
  it('near at and inside the collider range (inclusive boundary)', () => {
    expect(classifyRenderLod(0, true)).toBe('near');
    expect(classifyRenderLod(1, true)).toBe('near');
    expect(classifyRenderLod(REMOTE_COLLIDER_RANGE_SQ - 1, true)).toBe('near');
    expect(classifyRenderLod(REMOTE_COLLIDER_RANGE_SQ, true)).toBe('near');
    expect(classifyRenderLod(REMOTE_COLLIDER_RANGE_SQ + 1, true)).toBe('detail');
  });

  it('detail at and inside the detail range (inclusive boundary)', () => {
    expect(classifyRenderLod(REMOTE_COLLIDER_RANGE_SQ + 0.5, true)).toBe('detail');
    expect(classifyRenderLod(REMOTE_DETAIL_RANGE_SQ - 1, true)).toBe('detail');
    expect(classifyRenderLod(REMOTE_DETAIL_RANGE_SQ, true)).toBe('detail');
    expect(classifyRenderLod(REMOTE_DETAIL_RANGE_SQ + 1, true)).toBe('coarse');
  });

  it('coarse at and inside the visible range (inclusive boundary)', () => {
    expect(classifyRenderLod(REMOTE_DETAIL_RANGE_SQ + 0.5, true)).toBe('coarse');
    expect(classifyRenderLod(REMOTE_VISIBLE_RANGE_SQ - 1, true)).toBe('coarse');
    expect(classifyRenderLod(REMOTE_VISIBLE_RANGE_SQ, true)).toBe('coarse');
    expect(classifyRenderLod(REMOTE_VISIBLE_RANGE_SQ + 1, true)).toBe('culled');
  });

  it('culled beyond the visible range', () => {
    expect(classifyRenderLod(REMOTE_VISIBLE_RANGE_SQ * 2, true)).toBe('culled');
    expect(classifyRenderLod(Number.MAX_SAFE_INTEGER, true)).toBe('culled');
  });

  it('dead overrides every distance, including poisoned ones', () => {
    expect(classifyRenderLod(0, false)).toBe('dead');
    expect(classifyRenderLod(REMOTE_COLLIDER_RANGE_SQ, false)).toBe('dead');
    expect(classifyRenderLod(REMOTE_VISIBLE_RANGE_SQ + 1, false)).toBe('dead');
    expect(classifyRenderLod(Number.NaN, false)).toBe('dead');
    expect(classifyRenderLod(-1, false)).toBe('dead');
    expect(classifyRenderLod(Infinity, false)).toBe('dead');
  });

  it('fails safe to near on non-finite / negative distSq when alive', () => {
    expect(classifyRenderLod(Number.NaN, true)).toBe('near');
    expect(classifyRenderLod(Infinity, true)).toBe('near');
    expect(classifyRenderLod(-Infinity, true)).toBe('near');
    expect(classifyRenderLod(-1, true)).toBe('near');
    expect(classifyRenderLod(-0.0001, true)).toBe('near');
  });

  it('classifies by actual distance along an axis', () => {
    // 30u east of focus: inside collider range.
    expect(classifyRenderLod(30 * 30, true)).toBe('near');
    // 50u: detail. 100u: coarse. 200u: culled.
    expect(classifyRenderLod(50 * 50, true)).toBe('detail');
    expect(classifyRenderLod(100 * 100, true)).toBe('coarse');
    expect(classifyRenderLod(200 * 200, true)).toBe('culled');
  });
});

describe('cameraFocusXZ', () => {
  it('subtracts the offset from the camera position', () => {
    expect(cameraFocusXZ(23, 23, 23, 23)).toEqual({ x: 0, z: 0 });
    expect(cameraFocusXZ(100, -40, 23, 23)).toEqual({ x: 77, z: -63 });
    expect(cameraFocusXZ(10, 20, 0, 0)).toEqual({ x: 10, z: 20 });
    expect(cameraFocusXZ(0, 0, -5, 7)).toEqual({ x: 5, z: -7 });
  });
});

describe('distSqToCameraFocus', () => {
  it('is zero at the focus point', () => {
    expect(distSqToCameraFocus(77, -63, 100, -40, 23, 23)).toBe(0);
  });

  it('measures squared distance from focus, not raw camera XZ', () => {
    // Tank at origin, camera at (23,23) with (23,23) offset: focus is
    // the origin, so distSq is 0 — the offset-corrected read.
    expect(distSqToCameraFocus(0, 0, 23, 23, 23, 23)).toBe(0);
    // 3-4-5 triangle around the focus.
    expect(distSqToCameraFocus(3, 4, 0, 0, 0, 0)).toBe(25);
    expect(distSqToCameraFocus(80, -63, 100, -40, 23, 23)).toBe(9);
  });

  it('agrees with cameraFocusXZ + a manual squared distance', () => {
    const f = cameraFocusXZ(150, 80, 23, 23);
    const dx = 200 - f.x;
    const dz = -10 - f.z;
    expect(distSqToCameraFocus(200, -10, 150, 80, 23, 23)).toBe(dx * dx + dz * dz);
  });

  it('propagates non-finite inputs so classifyRenderLod fails safe', () => {
    expect(Number.isFinite(distSqToCameraFocus(Number.NaN, 0, 0, 0, 23, 23))).toBe(false);
    expect(classifyRenderLod(distSqToCameraFocus(Number.NaN, 0, 0, 0, 23, 23), true)).toBe('near');
    expect(classifyRenderLod(distSqToCameraFocus(0, 0, Infinity, 0, 23, 23), true)).toBe('near');
  });

  it('feeds the classifier end-to-end (focus-centred tank is near)', () => {
    // Camera following a tank at (500, -300) with the shipped offset.
    const d2 = distSqToCameraFocus(500, -300, 523, -277, 23, 23);
    expect(classifyRenderLod(d2, true)).toBe('near');
    expect(classifyRenderLod(d2, false)).toBe('dead');
    // 100u away from that focus is coarse.
    const far = distSqToCameraFocus(600, -300, 523, -277, 23, 23);
    expect(classifyRenderLod(far, true)).toBe('coarse');
  });
});
