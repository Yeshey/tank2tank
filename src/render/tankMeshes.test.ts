import { describe, expect, it } from 'vitest';
import { WHEEL_ZS } from '../constants';
import { computeTrackBeltYAtZ } from './tankMeshes';

describe('computeTrackBeltYAtZ', () => {
  const bottom = 0.005;
  const top = 0.85;
  const travel = [-0.06, 0.08, 0.16, -0.035, 0.06];
  const sample = (z: number, upper: boolean) =>
    computeTrackBeltYAtZ(z, travel, upper, WHEEL_ZS, bottom, top);

  it('passes through all five axles and keeps the lower run above its rest plane', () => {
    for (let i = 0; i < WHEEL_ZS.length; i++) {
      expect(sample(WHEEL_ZS[i], true)).toBeCloseTo(top + travel[i], 10);
      expect(sample(WHEEL_ZS[i], false)).toBeCloseTo(bottom + Math.max(0, travel[i]), 10);
    }
    for (let i = -210; i <= 210; i++) {
      expect(sample(i / 100, false)).toBeGreaterThanOrEqual(bottom);
    }
  });

  it('holds end axle travel through each rounded return', () => {
    expect(sample(-3, true)).toBeCloseTo(top - 0.06);
    expect(sample(-3, false)).toBe(bottom);
    expect(sample(3, true)).toBeCloseTo(top + 0.06);
    expect(sample(3, false)).toBeCloseTo(bottom + 0.06);
  });

  it('interpolates on uneven spacing without a kink at a wheel', () => {
    const zs = [-2, -1.5, 0, 0.5, 2];
    const y = (z: number) => computeTrackBeltYAtZ(z, travel, true, zs, bottom, top);
    expect(y(-0.75)).toBeCloseTo(top + 0.12, 10);
    expect(Math.abs(y(-0.001) - y(0))).toBeLessThan(0.00001);
    expect(Math.abs(y(0.001) - y(0))).toBeLessThan(0.00001);
  });

  it('limits excessive travel and treats absent or invalid samples as rest', () => {
    const offsets = new Float32Array([-1, 1, NaN]);
    const y = (i: number) => computeTrackBeltYAtZ(WHEEL_ZS[i], offsets, true, WHEEL_ZS, bottom, top);
    expect(y(0)).toBeCloseTo(top - 0.06);
    expect(y(1)).toBeCloseTo(top + 0.16);
    expect(y(2)).toBe(top);
    expect(y(4)).toBe(top);
  });
});
