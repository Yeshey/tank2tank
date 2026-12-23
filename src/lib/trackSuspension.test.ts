import { describe, expect, it } from 'vitest';
import {
  WHEEL_COUNT, WHEELS_PER_SIDE, applyWheelImpact, createSuspensionState,
  resetSuspensionState, stepSuspension,
} from './trackSuspension';

const rest = { forwardAccel: 0, lateralAccel: 0, speed: 0, angVel: 0, shieldCharge: 0, scale: 1 };
const dt = 1 / 60;

describe('track suspension', () => {
  it('rests indefinitely and reuses both buffers across steps and resets', () => {
    const s = createSuspensionState();
    const { wheelOffsets, wheelVels } = s;
    expect(WHEELS_PER_SIDE).toBe(5);
    expect(wheelOffsets).toHaveLength(10);
    expect(wheelVels).toHaveLength(WHEEL_COUNT);
    for (let i = 0; i < 600; i++) stepSuspension(s, rest, dt);
    expect(s).toEqual(createSuspensionState());
    applyWheelImpact(s, -1, 1, 1);
    expect(stepSuspension(s, rest, dt)).toBe(s);
    resetSuspensionState(s);
    expect(s.wheelOffsets).toBe(wheelOffsets);
    expect(s.wheelVels).toBe(wheelVels);
    expect(s).toEqual(createSuspensionState());
  });

  it.each([[-1, 1, 0], [1, 1, 5], [-1, -1, 4], [1, -1, 9], [1, 0, 7]])(
    'loads the closest wheel for direction (%i, %i) and ripples to its neighbors', (x, z, wheel) => {
      const s = createSuspensionState();
      applyWheelImpact(s, x, z, 0.6);
      stepSuspension(s, rest, dt);
      const offsets = s.wheelOffsets;
      expect(offsets.indexOf(Math.max(...offsets))).toBe(wheel);
      const adjacent = offsets[wheel % 5 === 4 ? wheel - 1 : wheel + 1];
      expect(adjacent).toBeGreaterThan(0);
      expect(adjacent).toBeLessThan(offsets[wheel]);
      expect(s.airY).toBe(0);
    },
  );

  it('transfers load to the outer track, rear under throttle and front under braking', () => {
    const s = createSuspensionState();
    stepSuspension(s, { ...rest, speed: 18, angVel: 2, lateralAccel: 12 }, 0.1);
    expect(s.wheelOffsets[2]).toBeGreaterThan(s.wheelOffsets[7]);
    expect(Math.min(...s.wheelOffsets)).toBeGreaterThanOrEqual(0);
    expect(s.hullRoll).toBeGreaterThan(0);
    stepSuspension(s, { ...rest, forwardAccel: 25 }, 0.2);
    expect(s.wheelOffsets[4]).toBeGreaterThan(s.wheelOffsets[0]);
    stepSuspension(s, { ...rest, forwardAccel: -25 }, 0.2);
    expect(s.wheelOffsets[4]).toBeLessThan(s.wheelOffsets[0]);
  });

  it('launches, pitches, and compresses the springs once on landing', () => {
    const s = createSuspensionState();
    applyWheelImpact(s, 0, 1, 1);
    const launch = s.airVy;
    expect(launch).toBeGreaterThan(3);
    stepSuspension(s, rest, dt);
    expect(s.airVy).toBeCloseTo(launch - 26 * dt);
    expect(s.hullPitch).toBeGreaterThan(0);
    expect(s.airY).toBeGreaterThan(0);
    for (let i = 0; i < 90 && s.airY > 0; i++) {
      stepSuspension(s, rest, dt);
      expect(Math.min(...s.wheelOffsets)).toBeGreaterThanOrEqual(Math.max(-s.airY, -0.14));
      expect(Math.max(...s.wheelOffsets)).toBeLessThanOrEqual(0.18);
    }
    expect(s.airY).toBe(0);
    expect(s.airVy).toBe(0);
    expect(s.bobVel).toBeLessThan(0);
    expect(s.wheelVels[2]).toBeGreaterThan(0);
    for (let i = 0; i < 120; i++) stepSuspension(s, rest, dt);
    expect(s.bob).toBeCloseTo(0, 5);
    expect(s.hullPitch).toBeCloseTo(0, 5);
    expect(Math.max(...s.wheelOffsets)).toBeCloseTo(0, 5);
  });

  it('smoothly lowers and raises the hull without moving the grounded wheels', () => {
    const s = createSuspensionState();
    const charged = { ...rest, shieldCharge: 1 };
    stepSuspension(s, charged, dt);
    expect(s.squat).toBeLessThan(0);
    expect(s.squat).toBeGreaterThan(-0.075);
    for (let i = 0; i < 90; i++) stepSuspension(s, charged, dt);
    expect(s.squat).toBeCloseTo(-0.075, 5);
    expect(s.wheelOffsets).toEqual(Array(10).fill(0));
    for (let i = 0; i < 90; i++) stepSuspension(s, rest, dt);
    expect(s.squat).toBeCloseTo(0, 5);
  });

  it('ignores invalid impacts, bad time steps and non-finite loads', () => {
    const s = createSuspensionState();
    applyWheelImpact(s, NaN, 1, 1);
    applyWheelImpact(s, 0, 0, 1);
    applyWheelImpact(s, 0, 1, NaN);
    for (const t of [NaN, 0, -1, Infinity]) stepSuspension(s, { ...rest, shieldCharge: 1 }, t);
    stepSuspension(s, { forwardAccel: NaN, lateralAccel: NaN, speed: Infinity,
      angVel: NaN, shieldCharge: NaN, scale: NaN }, dt);
    expect(s).toEqual(createSuspensionState());
  });
});
