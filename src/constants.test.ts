import { describe, expect, it } from 'vitest';
import {
  CAMERA_Y_OFFSET,
  CAMERA_Z_OFFSET,
  SUN_OFFSET,
  SUN_SHADOW_HALF_EXTENT,
  SUN_SHADOW_FAR,
  SUN_SNAP,
  sunRigForTarget,
  dampingFactor,
  POSITION_SMOOTH_RATE,
  LOOK_AT_SMOOTH_RATE,
  POSITION_LERP_FACTOR_AT_60FPS,
  LOOK_AT_LERP_FACTOR_AT_60FPS,
} from './constants';

describe('sunRigForTarget (infinite-world studio shadows)', () => {
  it('keeps the reference sun direction and snaps the rig to the snap grid', () => {
    const rig = sunRigForTarget(3.4, -7.6);
    expect(rig.targetPosition).toEqual([3, 0, -8]);
    expect(rig.lightPosition).toEqual([3 + SUN_OFFSET[0], SUN_OFFSET[1], -8 + SUN_OFFSET[2]]);
  });

  it('moves with the tank instead of staying pinned to the origin', () => {
    const near = sunRigForTarget(0, 0);
    const far = sunRigForTarget(500, -300);
    expect(near.targetPosition).toEqual([0, 0, 0]);
    expect(far.targetPosition).toEqual([500, 0, -300]);
    expect(far.lightPosition[0] - far.targetPosition[0]).toBe(SUN_OFFSET[0]);
    expect(far.lightPosition[2] - far.targetPosition[2]).toBe(SUN_OFFSET[2]);
    // light stays well above the arena so the shadow camera looks down at it
    expect(far.lightPosition[1]).toBeGreaterThan(0);
  });

  it('does not move between frames until the tank crosses a snap cell', () => {
    expect(sunRigForTarget(10.2, 10.2)).toEqual(sunRigForTarget(10.49, 10.49));
    expect(sunRigForTarget(10.2, 10.2)).not.toEqual(sunRigForTarget(10.6, 10.2));
  });

  it('shadow box covers the tightened play view with room for mouse pan', () => {
    // CAMERA 10/8 @ FOV 42 => ~9-10u vertical span at the tank; the ±extent
    // box must comfortably exceed that (and the old fixed ±15u origin box).
    expect(SUN_SHADOW_HALF_EXTENT).toBeGreaterThan(15);
    expect(SUN_SHADOW_FAR).toBeGreaterThan(
      Math.hypot(SUN_OFFSET[0], SUN_OFFSET[1], SUN_OFFSET[2]) + SUN_SHADOW_HALF_EXTENT,
    );
    expect(SUN_SNAP).toBeGreaterThan(0);
    expect(CAMERA_Y_OFFSET).toBe(10);
    expect(CAMERA_Z_OFFSET).toBe(8);
  });
});

describe('dampingFactor (frame-rate-independent camera smoothing)', () => {
  it('reproduces the legacy per-frame factors exactly at 60fps', () => {
    // The old rig closed 5% / 7% of the remaining distance every frame;
    // the converted rates must close exactly that much in one 1/60s frame
    // so the tuned 60fps feel is unchanged.
    expect(dampingFactor(POSITION_SMOOTH_RATE, 1 / 60)).toBeCloseTo(POSITION_LERP_FACTOR_AT_60FPS, 12);
    expect(dampingFactor(LOOK_AT_SMOOTH_RATE, 1 / 60)).toBeCloseTo(LOOK_AT_LERP_FACTOR_AT_60FPS, 12);
  });

  it('composes identically over any frame partitioning (rate, not per-frame)', () => {
    // Closing toward a fixed target for 1s total: 20fps, 60fps and 144fps
    // must all end at the same remaining fraction. The old fixed-factor
    // lerp failed this badly (0.95^20=0.36 left at 20fps vs 0.95^144≈0.0006).
    const remaining = (fps: number) => {
      let r = 1;
      for (let i = 0; i < fps; i++) r *= 1 - dampingFactor(POSITION_SMOOTH_RATE, 1 / fps);
      return r;
    };
    expect(remaining(20)).toBeCloseTo(remaining(60), 12);
    expect(remaining(144)).toBeCloseTo(remaining(60), 12);
    expect(remaining(60)).toBeCloseTo(Math.exp(-POSITION_SMOOTH_RATE), 12);
  });

  it('closes slower per frame at high fps but never overshoots in one frame', () => {
    expect(dampingFactor(POSITION_SMOOTH_RATE, 1 / 144)).toBeLessThan(POSITION_LERP_FACTOR_AT_60FPS);
    expect(dampingFactor(POSITION_SMOOTH_RATE, 1)).toBeLessThan(1);
    expect(dampingFactor(POSITION_SMOOTH_RATE, 5)).toBeLessThan(1);
  });

  it('returns 0 for zero/negative/invalid delta or rate (no jump on first frame)', () => {
    expect(dampingFactor(POSITION_SMOOTH_RATE, 0)).toBe(0);
    expect(dampingFactor(POSITION_SMOOTH_RATE, -1 / 60)).toBe(0);
    expect(dampingFactor(POSITION_SMOOTH_RATE, Number.NaN)).toBe(0);
    expect(dampingFactor(0, 1 / 60)).toBe(0);
    expect(dampingFactor(-3, 1 / 60)).toBe(0);
  });

  it('look-at still settles faster than camera position (legacy 0.07 > 0.05)', () => {
    expect(LOOK_AT_SMOOTH_RATE).toBeGreaterThan(POSITION_SMOOTH_RATE);
  });
});
