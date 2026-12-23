import { describe, expect, it } from 'vitest';
import {
  computeWallSlam, createShieldChargeState, entityMassFor, resolveDynamicRamImpulse, resolvePolygonPush,
  SHIELD_CHARGE_BUILD_S, SHIELD_CHARGE_SPEED_FRACTION, shieldShatterSpec, stepShieldCharge,
  tankMassFor, WALL_SLAM_MIN_SPEED, WALL_SLAM_MIN_FRACTION,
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

describe('dynamic ram impulse', () => {
  const hit = {
    attackerVx: 16, attackerVz: 0, victimVx: 0, victimVz: 0, normalX: 2, normalZ: 0,
    attackerMass: 1, victimMass: 0.32, victimKind: 'polygon' as const,
  };

  it('uses the tier mass for polygons and scales the different chassis', () => {
    expect([1, 2, 3, 4].map(l => entityMassFor('polygon', l, 2))).toEqual([0.32, 0.52, 0.82, 1.35]);
    expect(entityMassFor('ai', 3, 0.8)).toBeCloseTo(0.76);
    expect(entityMassFor('boss', 3, 2)).toBe(5.6);
    expect(tankMassFor(2)).toBe(4);
    expect(tankMassFor(1, 2)).toBe(1.55);
    expect(tankMassFor(NaN, -1)).toBe(1);
  });

  it('lifts a lighter polygon, spins it clear, and drives through', () => {
    const r = resolveDynamicRamImpulse(hit);
    expect(r.victimPushVx).toBeGreaterThan(16);
    expect(Math.abs(r.victimPushVz)).toBeGreaterThan(1);
    expect(Math.abs(r.victimSpin)).toBeGreaterThan(1);
    expect(r.wedgedAirVy).toBeGreaterThanOrEqual(5.5);
    expect(r.wedgedAirVy).toBeLessThanOrEqual(10.5);
    expect(r.wedgedTilt).not.toBe(0);
    expect(r.attackerNextVx).toBeGreaterThan(16 * 0.78);
    expect(r.attackerNextVx).toBeLessThan(16);
  });

  it('respects mass and speed thresholds and mirrors glancing deflections', () => {
    const edge = { ...hit, victimMass: 0.8, attackerVx: 10 };
    expect(resolveDynamicRamImpulse(edge).wedgedAirVy).toBeGreaterThan(0);
    expect(resolveDynamicRamImpulse({ ...edge, victimMass: 0.81 }).wedgedAirVy).toBe(0);
    expect(resolveDynamicRamImpulse({ ...edge, attackerVx: 9.99 }).wedgedAirVy).toBe(0);
    const glance = { ...edge, attackerVx: 4, attackerVz: 7 };
    const left = resolveDynamicRamImpulse(glance);
    const right = resolveDynamicRamImpulse({ ...glance, attackerVz: -7 });
    expect(left.wedgedAirVy).toBeGreaterThan(0);
    expect(left.victimPushVz).toBe(-right.victimPushVz);
    expect(left.victimSpin).toBe(-right.victimSpin);
    expect(resolveDynamicRamImpulse({ ...glance, attackerVz: 6 }).wedgedAirVy).toBe(0);
  });

  it('transfers equal and opposite momentum even on a moving, oblique tank target', () => {
    const p = { ...hit, victimKind: 'remote' as const, normalZ: 1, attackerVz: 3,
      attackerMass: 1.55, victimMass: 0.9, victimVx: -3, victimVz: 4, shieldCharge: 1 };
    const r = resolveDynamicRamImpulse(p);
    expect((p.attackerVx - r.attackerNextVx) * p.attackerMass).toBeCloseTo(r.victimPushVx * p.victimMass);
    expect((p.attackerVz - r.attackerNextVz) * p.attackerMass).toBeCloseTo(r.victimPushVz * p.victimMass);
    expect(r.wedgedAirVy).toBe(0);
    expect(r.victimSpin).toBe(0);
  });

  it('a heavier boss arrests the attacker, while a charged tank shoves harder', () => {
    const ai = { ...hit, victimKind: 'ai' as const, victimMass: 0.95 };
    const ordinary = resolveDynamicRamImpulse(ai);
    const boss = resolveDynamicRamImpulse({ ...ai, victimKind: 'boss', victimMass: 5.6 });
    const charged = resolveDynamicRamImpulse({ ...ai, attackerMass: tankMassFor(1, 1), shieldCharge: 1 });
    expect(boss.attackerNextVx).toBeLessThan(ordinary.attackerNextVx);
    expect(boss.victimPushVx).toBeLessThan(ordinary.victimPushVx);
    expect(charged.victimPushVx).toBeGreaterThan(ordinary.victimPushVx);
    expect(charged.attackerNextVx).toBeGreaterThan(ordinary.attackerNextVx);
  });

  it('ignores separating, parallel and degenerate contacts', () => {
    for (const normalX of [-1, 0, NaN]) {
      const r = resolveDynamicRamImpulse({ ...hit, normalX, normalZ: 1 });
      expect(r).toMatchObject({ attackerNextVx: 16, victimPushVx: 0, victimPushVz: 0, wedgedAirVy: 0 });
    }
    expect(resolveDynamicRamImpulse({ ...hit, normalX: 0 }).victimSpin).toBe(0);
  });
});

describe('wall slams and shield shatter', () => {
  it('requires both the speed floor and the relative threshold', () => {
    expect(WALL_SLAM_MIN_SPEED).toBe(13);
    expect(WALL_SLAM_MIN_FRACTION).toBe(0.72);
    for (const [speed, max] of [[12.99, 14], [17.99, 25], [NaN, 20]]) {
      expect(computeWallSlam(speed, max, 50, 1)).toEqual({
        triggered: false, hpDamage: 0, shieldAbsorbed: 0, shieldBroken: false,
        reboundSpeed: 0, airPopVy: 0, intensity: 0,
      });
    }
    const edge = computeWallSlam(18, 25, 0, 0);
    expect(edge).toMatchObject({ triggered: true, hpDamage: 14, shieldBroken: false, airPopVy: 3.5 });
    expect(edge.intensity).toBeGreaterThan(0);
    const full = computeWallSlam(25, 25, 0, 0);
    expect(full).toMatchObject({ hpDamage: 36, airPopVy: 8.5, intensity: 1 });
    expect(full.reboundSpeed).toBeGreaterThan(edge.reboundSpeed);
    expect(computeWallSlam(1000, 25, -1, 0)).toEqual(full);
  });

  it('even one point absorbs all HP damage and the whole remaining shield breaks', () => {
    for (const shield of [1, 120]) {
      expect(computeWallSlam(25, 25, shield, 4)).toMatchObject({
        triggered: true, hpDamage: 0, shieldAbsorbed: shield, shieldBroken: true,
      });
    }
  });

  it('clamps the four electric burst tiers and falls back safely', () => {
    expect([1, 2, 3, 4].map(shieldShatterSpec)).toEqual([
      { damage: 16, radius: 8.5, knockback: 10 }, { damage: 28, radius: 9.8, knockback: 13 },
      { damage: 40, radius: 11, knockback: 16 }, { damage: 54, radius: 12.2, knockback: 19 },
    ]);
    for (const level of [0, -1, NaN, Infinity]) expect(shieldShatterSpec(level)).toEqual(shieldShatterSpec(1));
    expect(shieldShatterSpec(5)).toEqual(shieldShatterSpec(4));
  });
});

describe('shield overdrive', () => {
  const cruise = { speed: 16, baseMaxSpeed: 20, turnCmd: 0, angVel: 0,
    shield: 10, shieldLevel: 3, alive: true, dt: 1 / 60 };

  it('fires once after sustained straight driving, ramps and holds while turning', () => {
    const s = createShieldChargeState();
    expect(SHIELD_CHARGE_BUILD_S).toBe(1.15);
    expect(SHIELD_CHARGE_SPEED_FRACTION).toBe(0.8);
    for (let i = 0; i < 68; i++) expect(stepShieldCharge(s, cruise).active).toBe(false);
    const edge = stepShieldCharge(s, cruise);
    expect(edge.justActivated).toBe(true);
    expect(edge.intensity).toBeGreaterThan(0);
    expect(edge.intensity).toBeLessThan(1);
    const held = stepShieldCharge(s, { ...cruise, speed: 11.6, turnCmd: 1, angVel: 3, dt: 0.5 });
    expect(held).toMatchObject({ active: true, justActivated: false, intensity: 1,
      turnBoost: 1.3, stopResistance: 1, cameraZoomOut: 0.22 });
    expect(held.ramMultiplier).toBeCloseTo(1.81);
  });

  it('interrupts a partial build on either steering limit or insufficient speed', () => {
    for (const change of [{ turnCmd: -0.35 }, { angVel: 0.65 }, { speed: 15.99 }]) {
      const s = createShieldChargeState();
      stepShieldCharge(s, { ...cruise, dt: 1 });
      stepShieldCharge(s, { ...cruise, ...change });
      expect(s).toEqual(createShieldChargeState());
    }
  });

  it('drops all bonuses on death, shield loss or speed below the hysteresis floor', () => {
    for (const change of [{ alive: false }, { shield: 0 }, { speed: 11.59 }]) {
      const s = createShieldChargeState();
      expect(stepShieldCharge(s, { ...cruise, dt: 1.2 }).active).toBe(true);
      expect(stepShieldCharge(s, { ...cruise, ...change })).toEqual({
        active: false, justActivated: false, intensity: 0, turnBoost: 1,
        stopResistance: 0, cameraZoomOut: 0, ramMultiplier: 1,
      });
      expect(s).toEqual(createShieldChargeState());
    }
  });
});

describe('resolvePolygonPush (sustained polygon bulldozing)', () => {
  it('pushes polygons smoothly ahead of a full-throttle tank, faster for lighter tiers than heavy hexagons', () => {
    const base = {
      tankX: 0, tankZ: 0, tankVx: 0, tankVz: 0,
      tankForwardX: 1, tankForwardZ: 0,
      driveDemand: 1, maxSpeed: 18, tankMass: 1.0,
      polyX: 2.0, polyZ: 0, contactDist: 2.1,
    };
    const light = resolvePolygonPush({ ...base, polyMass: entityMassFor('polygon', 1, 1) });
    const heavy = resolvePolygonPush({ ...base, polyMass: entityMassFor('polygon', 4, 1.35) });
    expect(light.active).toBe(true);
    expect(heavy.active).toBe(true);
    expect(light.polyVx).toBeGreaterThan(heavy.polyVx);
    expect(light.tankNextVx).toBeGreaterThan(heavy.tankNextVx);
    expect(heavy.tankNextVx).toBeGreaterThan(4); // still moves forward, never dragged backward!
  });

  it('stays inactive when stationary with zero throttle or out of contact range', () => {
    const idle = resolvePolygonPush({
      tankX: 0, tankZ: 0, tankVx: 0, tankVz: 0,
      tankForwardX: 1, tankForwardZ: 0,
      driveDemand: 0, maxSpeed: 18, tankMass: 1.0,
      polyX: 2.0, polyZ: 0, polyMass: 0.5, contactDist: 2.1,
    });
    expect(idle.active).toBe(false);
    const far = resolvePolygonPush({
      tankX: 0, tankZ: 0, tankVx: 10, tankVz: 0,
      tankForwardX: 1, tankForwardZ: 0,
      driveDemand: 1, maxSpeed: 18, tankMass: 1.0,
      polyX: 8.0, polyZ: 0, polyMass: 0.5, contactDist: 2.1,
    });
    expect(far.active).toBe(false);
  });
});
