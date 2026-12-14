import { describe, expect, it } from 'vitest';
import {
  CAMERA_Y_OFFSET,
  CAMERA_Z_OFFSET,
  SUN_OFFSET,
  SUN_SHADOW_HALF_EXTENT,
  SUN_SHADOW_FAR,
  SUN_SNAP,
  sunRigForTarget,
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
