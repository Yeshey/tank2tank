import { describe, expect, it } from 'vitest';
import {
  RAM_KNOCKBACK_IMPULSE_SCALE,
  RAM_KNOCKBACK_MAX_IMPULSE,
  RAM_KNOCKBACK_MIN_SPEED,
  RAM_MAX_CLOSING_SPEED,
  RAM_MAX_DAMAGE,
  shieldRamDamage,
  RAM_MIN_CLOSING_SPEED,
  closingSpeed,
  computeRamKnockback,
  ramClaimForContact,
  ramDamageForClosingSpeed,
  remoteVelocityFromPose,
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

describe('computeRamKnockback', () => {
  it('soft taps below the minimum speed deliver no impulse', () => {
    expect(computeRamKnockback({ x: 1, z: 0 }, 0)).toEqual({ x: 0, z: 0 });
    expect(computeRamKnockback({ x: 1, z: 0 }, RAM_KNOCKBACK_MIN_SPEED - 0.01)).toEqual({ x: 0, z: 0 });
    expect(computeRamKnockback({ x: 1, z: 0 }, RAM_KNOCKBACK_MIN_SPEED).x).toBeCloseTo(RAM_KNOCKBACK_MIN_SPEED * RAM_KNOCKBACK_IMPULSE_SCALE);
  });

  it('impulse scales with closing speed along the normalized normal, capped', () => {
    const straight = computeRamKnockback({ x: 1, z: 0 }, 5);
    expect(straight.x).toBeCloseTo(5 * RAM_KNOCKBACK_IMPULSE_SCALE);
    expect(straight.z).toBeCloseTo(0);
    const diagonal = computeRamKnockback({ x: 3, z: 4 }, 5);
    expect(Math.hypot(diagonal.x, diagonal.z)).toBeCloseTo(5 * RAM_KNOCKBACK_IMPULSE_SCALE);
    expect(diagonal.x).toBeCloseTo(3 * RAM_KNOCKBACK_IMPULSE_SCALE);
    expect(diagonal.z).toBeCloseTo(4 * RAM_KNOCKBACK_IMPULSE_SCALE);
    const capped = computeRamKnockback({ x: 0, z: -2 }, 999);
    expect(Math.hypot(capped.x, capped.z)).toBeCloseTo(RAM_KNOCKBACK_MAX_IMPULSE);
    expect(capped.z).toBeCloseTo(-RAM_KNOCKBACK_MAX_IMPULSE);
  });

  it('invalid normal or non-finite speed reads as no impulse', () => {
    expect(computeRamKnockback({ x: 0, z: 0 }, 10)).toEqual({ x: 0, z: 0 });
    expect(computeRamKnockback({ x: Number.NaN, z: 1 }, 10)).toEqual({ x: 0, z: 0 });
    expect(computeRamKnockback({ x: 1, z: 0 }, Number.NaN)).toEqual({ x: 0, z: 0 });
    expect(computeRamKnockback({ x: 1, z: 0 }, Infinity)).toEqual({ x: 0, z: 0 });
    expect(computeRamKnockback({ x: 1, z: 0 }, -5)).toEqual({ x: 0, z: 0 });
  });
});

describe('remoteVelocityFromPose', () => {
  it('heading 0 drives +z, heading π/2 drives +x (wire yaw convention)', () => {
    expect(remoteVelocityFromPose(0, 4)).toEqual({ x: 0, z: 4 });
    const east = remoteVelocityFromPose(Math.PI / 2, 4);
    expect(east.x).toBeCloseTo(4);
    expect(east.z).toBeCloseTo(0);
    const diag = remoteVelocityFromPose(Math.PI / 4, 2);
    expect(Math.hypot(diag.x, diag.z)).toBeCloseTo(2);
  });

  it('zero speed and non-finite inputs read as no velocity', () => {
    expect(remoteVelocityFromPose(1.2, 0)).toEqual({ x: 0, z: 0 });
    expect(remoteVelocityFromPose(Number.NaN, 5)).toEqual({ x: 0, z: 0 });
    expect(remoteVelocityFromPose(0.5, Number.NaN)).toEqual({ x: 0, z: 0 });
    expect(remoteVelocityFromPose(Infinity, 5)).toEqual({ x: 0, z: 0 });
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

describe('shield charge', () => {
  it('requires momentum from the attacker, real closing speed and enough shield', () => {
    expect(shieldRamDamage(0, 19, 100)).toBe(0);
    expect(shieldRamDamage(12, 24, 100)).toBe(0);
    expect(shieldRamDamage(16, 3, 80)).toBe(0);
    expect(shieldRamDamage(16, 16, 11)).toBe(0);
    expect(shieldRamDamage(13, 13, 12)).toBeGreaterThanOrEqual(100);
    expect(shieldRamDamage(50, 50, 100)).toBe(180);
  });
});
