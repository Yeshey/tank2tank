import { describe, expect, it } from 'vitest';
import { AIM_ALIGN_THRESHOLD_RAD, AIM_SUSTAINED_SAMPLES, SustainedAligner, TurretStallDetector, isSustainedAligned } from './testAim';

describe('SustainedAligner (p2p remote-hit aim gate, QA BUG-QA243-2)', () => {
  it('defaults match the shipped constants', () => {
    const a = new SustainedAligner();
    expect(a.thresholdRad).toBe(0.06);
    expect(AIM_ALIGN_THRESHOLD_RAD).toBe(0.06);
    expect(a.needed).toBe(3);
    expect(AIM_SUSTAINED_SAMPLES).toBe(3);
  });

  it('needs N consecutive sub-threshold samples before reporting aligned', () => {
    const a = new SustainedAligner();
    expect(a.push(0.01)).toBe(false);
    expect(a.push(0.02)).toBe(false);
    expect(a.streak).toBe(2);
    expect(a.push(0.0)).toBe(true);
    expect(a.streak).toBe(3);
    // Still aligned on further good samples.
    expect(a.push(0.03)).toBe(true);
  });

  it('QA failure signature: 0.24/0.083/0.060/0.070 never gates a shot', () => {
    const a = new SustainedAligner();
    for (const err of [0.261, 0.083, 0.06, 0.07]) expect(a.push(err)).toBe(false);
    expect(a.streak).toBe(0);
    expect(a.lastErr).toBe(0.07);
  });

  it('threshold is strict: exactly 0.06 does not count', () => {
    const a = new SustainedAligner();
    expect(a.push(0.059)).toBe(false);
    expect(a.push(0.06)).toBe(false);
    expect(a.streak).toBe(0);
  });

  it('NaN / Infinity / null / undefined samples reset the streak', () => {
    for (const bad of [NaN, Infinity, -Infinity, null, undefined] as const) {
      const a = new SustainedAligner();
      a.push(0.01); a.push(0.01);
      expect(a.push(bad), `bad=${String(bad)}`).toBe(false);
      expect(a.streak).toBe(0);
    }
  });

  it('negative errors are invalid input here (callers pass |err|) but finite negatives stay sub-threshold by contract', () => {
    // Documented contract: push() receives an absolute error; a stray
    // negative finite value is < threshold and counts. No silent
    // abs() — callers own the wrap/abs (waitAligned in p2p.spec).
    const a = new SustainedAligner(0.06, 2);
    a.push(-0.01);
    expect(a.push(-0.01)).toBe(true);
  });

  it('reset() clears streak and last error', () => {
    const a = new SustainedAligner();
    a.push(0.01); a.push(0.01);
    a.reset();
    expect(a.streak).toBe(0);
    expect(Number.isNaN(a.lastErr)).toBe(true);
    expect(a.push(0.01)).toBe(false);
  });

  it('lastErr tracks the last finite sample and ignores bad samples', () => {
    const a = new SustainedAligner();
    expect(Number.isNaN(a.lastErr)).toBe(true);
    a.push(0.5);
    expect(a.lastErr).toBe(0.5);
    a.push(null);
    expect(a.lastErr).toBe(0.5);
    a.push(0.02);
    expect(a.lastErr).toBe(0.02);
  });

  it('custom threshold/needed are honoured', () => {
    const a = new SustainedAligner(0.1, 1);
    expect(a.push(0.09)).toBe(true);
    const b = new SustainedAligner(0.1, 5);
    for (let i = 0; i < 4; i++) expect(b.push(0.01)).toBe(false);
    expect(b.push(0.01)).toBe(true);
  });

  it('rejects invalid constructor args instead of silently never aligning', () => {
    expect(() => new SustainedAligner(0)).toThrow(RangeError);
    expect(() => new SustainedAligner(-1)).toThrow(RangeError);
    expect(() => new SustainedAligner(NaN)).toThrow(RangeError);
    expect(() => new SustainedAligner(Infinity)).toThrow(RangeError);
    expect(() => new SustainedAligner(0.06, 0)).toThrow(RangeError);
    expect(() => new SustainedAligner(0.06, 2.5)).toThrow(RangeError);
  });

  it('TurretStallDetector flags a bit-frozen misaligned turret (QA BUG-QA70-1 signature)', () => {
    // QA @70ff76c: turretYaw === -1.845631015725959 bit-frozen across
    // 10 attempts at alignErr 0.071 — converged on a stale aim pixel.
    const d = new TurretStallDetector();
    expect(d.push(-1.845631015725959, 0.071)).toBe(false);
    expect(d.count).toBe(1);
    expect(d.push(-1.845631015725959, 0.071)).toBe(false);
    expect(d.push(-1.845631015725959, 0.071)).toBe(true);
    expect(d.yaw).toBe(-1.845631015725959);
    // A moved sample restarts the run.
    expect(d.push(-1.8, 0.07)).toBe(false);
    expect(d.count).toBe(1);
  });

  it('TurretStallDetector never flags slewing, aligned, or missing samples', () => {
    const d = new TurretStallDetector();
    // Slewing: err above threshold but the yaw keeps moving.
    for (const yaw of [0, 0.05, 0.1, 0.15, 0.2]) expect(d.push(yaw, 0.2)).toBe(false);
    expect(d.count).toBe(1); // only the last yaw started a run
    // Aligned (err <= threshold): frozen is converged, not stalled.
    const e = new TurretStallDetector();
    for (let i = 0; i < 5; i++) expect(e.push(1.23, 0.01)).toBe(false);
    expect(e.count).toBe(0);
    expect(e.yaw).toBeNull();
    // Missing/non-finite evidence resets — never reads as a stall.
    const f = new TurretStallDetector();
    f.push(2.0, 0.5); f.push(2.0, 0.5);
    expect(f.push(null, 0.5)).toBe(false);
    expect(f.count).toBe(0);
    f.push(2.0, 0.5);
    expect(f.push(2.0, NaN)).toBe(false);
    expect(f.count).toBe(0);
    f.push(2.0, 0.5);
    expect(f.push(undefined, 0.5)).toBe(false);
    expect(f.count).toBe(0);
  });

  it('TurretStallDetector epsilon band and reset()', () => {
    const d = new TurretStallDetector(1e-3, 2);
    expect(d.push(1.0, 0.5)).toBe(false);
    expect(d.push(1.0005, 0.5)).toBe(true); // inside the band: still frozen
    d.reset();
    expect(d.count).toBe(0);
    expect(d.yaw).toBeNull();
    // Outside the band restarts instead of accruing.
    d.push(1.0, 0.5);
    expect(d.push(1.01, 0.5)).toBe(false);
    expect(d.yaw).toBe(1.01);
    expect(d.count).toBe(1);
  });

  it('TurretStallDetector rejects invalid constructor args', () => {
    expect(() => new TurretStallDetector(-1)).toThrow(RangeError);
    expect(() => new TurretStallDetector(NaN)).toThrow(RangeError);
    expect(() => new TurretStallDetector(1e-6, 0)).toThrow(RangeError);
    expect(() => new TurretStallDetector(1e-6, 1.5)).toThrow(RangeError);
    expect(() => new TurretStallDetector(1e-6, 3, 0)).toThrow(RangeError);
  });

  it('isSustainedAligned batch form agrees with the class', () => {
    expect(isSustainedAligned([])).toBe(false);
    expect(isSustainedAligned([0.01, 0.01])).toBe(false);
    expect(isSustainedAligned([0.01, 0.01, 0.01])).toBe(true);
    expect(isSustainedAligned([0.9, 0.01, 0.01, 0.01])).toBe(true);
    expect(isSustainedAligned([0.01, 0.01, 0.9, 0.01, 0.01])).toBe(false);
    expect(isSustainedAligned([0.01, null, 0.01, 0.01, 0.01])).toBe(true);
    expect(isSustainedAligned([0.05], 0.06, 1)).toBe(true);
    expect(isSustainedAligned([0.07], 0.06, 1)).toBe(false);
  });
});
