import { describe, expect, it } from 'vitest';
import {
  RAM_MAX_CLOSING_SPEED,
  RAM_MAX_DAMAGE,
  RAM_MIN_CLOSING_SPEED,
  closingSpeed,
  ramClaimForContact,
  ramDamageForClosingSpeed,
} from './ramCollision';

describe('ramDamageForClosingSpeed', () => {
  it('soft taps are free, head-ons saturate at RAM_MAX_DAMAGE', () => {
    expect(ramDamageForClosingSpeed(0)).toBe(0);
    expect(ramDamageForClosingSpeed(RAM_MIN_CLOSING_SPEED)).toBe(0);
    expect(ramDamageForClosingSpeed(RAM_MAX_CLOSING_SPEED)).toBe(RAM_MAX_DAMAGE);
    expect(ramDamageForClosingSpeed(99)).toBe(RAM_MAX_DAMAGE);
    const mid = ramDamageForClosingSpeed((RAM_MIN_CLOSING_SPEED + RAM_MAX_CLOSING_SPEED) / 2);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(RAM_MAX_DAMAGE);
  });

  it('monotonic non-decreasing; junk input reads as a tap', () => {
    let prev = 0;
    for (let v = 0; v <= 20; v += 0.5) {
      const d = ramDamageForClosingSpeed(v);
      expect(d).toBeGreaterThanOrEqual(prev);
      prev = d;
    }
    expect(ramDamageForClosingSpeed(Number.NaN)).toBe(0);
    expect(ramDamageForClosingSpeed(Infinity)).toBe(0); // non-finite reads as tap (junk guard)
    expect(ramDamageForClosingSpeed(-5)).toBe(0);
  });
});

describe('closingSpeed', () => {
  it('head-on approach closes; separating contact reads ≤0', () => {
    // A at origin moving +x toward B; B moving −x toward A. n = A→B = +x.
    expect(closingSpeed({ x: 6, z: 0 }, { x: -6, z: 0 }, { x: 1, z: 0 })).toBeCloseTo(12);
    // B fleeing faster than A chases → separating.
    expect(closingSpeed({ x: 2, z: 0 }, { x: 9, z: 0 }, { x: 1, z: 0 })).toBeLessThan(0);
    // perpendicular motion does not close along the normal.
    expect(closingSpeed({ x: 0, z: 8 }, { x: 0, z: 0 }, { x: 1, z: 0 })).toBeCloseTo(0);
    // unnormalized normal works; zero normal reads 0.
    expect(closingSpeed({ x: 3, z: 4 }, { x: 0, z: 0 }, { x: 10, z: 0 })).toBeCloseTo(3);
    expect(closingSpeed({ x: 3, z: 4 }, { x: 0, z: 0 }, { x: 0, z: 0 })).toBe(0);
  });
});

describe('ramClaimForContact', () => {
  const contact = { victimPeerId: 'peer-b', closingSpeed: 12 };
  it('claims on a hard contact, respects the pair cooldown', () => {
    expect(ramClaimForContact(contact, 10, undefined)).toEqual({ damage: ramDamageForClosingSpeed(12), relativeSpeed: 12 });
    expect(ramClaimForContact(contact, 10.5, 10)).toBeNull(); // inside cooldown
    expect(ramClaimForContact(contact, 11.1, 10)).not.toBeNull(); // cooldown elapsed
    expect(ramClaimForContact({ victimPeerId: 'peer-b', closingSpeed: 1 }, 10, undefined)).toBeNull(); // tap
  });
});
