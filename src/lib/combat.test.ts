import { describe, expect, it } from 'vitest';
import { BULLET_JITTER_RAD, SPAWN_PROTECTION_SECONDS, applyBulletJitter, applyDamage, boxOf, isSpawnProtected, localSimShouldApplyShellHit, reflectDirXZ, segmentBoxHit, segmentBoxT, segmentPointT, shellClearsTargetVertically, spawnProtectionRemaining, targetVerticalBounds } from './combat';

const a = { x: 0, y: 1, z: 0 };
describe('shell collision', () => {
  it('hits a wall box head-on at the entry face', () => {
    const t = segmentBoxT(a, { x: 10, y: 1, z: 0 }, boxOf(6, 0, 2, 4));
    expect(t).toBeCloseTo(0.5);
  });
  it('misses a box beside the path', () => {
    expect(segmentBoxT(a, { x: 10, y: 1, z: 0 }, boxOf(6, 10, 2, 4))).toBeNull();
  });
  it('parallel ray outside slab misses', () => {
    expect(segmentBoxT({ x: 0, y: 1, z: 5 }, { x: 10, y: 1, z: 5 }, boxOf(6, 0, 2, 2))).toBeNull();
  });
  it('hits a tank-sized point target', () => {
    const t = segmentPointT(a, { x: 10, y: 1, z: 0 }, 8, 0.5, 1.4);
    expect(t).not.toBeNull();
  });
  it('misses a far point target', () => {
    expect(segmentPointT(a, { x: 10, y: 1, z: 0 }, 8, 5, 1.4)).toBeNull();
  });
  it('earliest hit wins: nearer wall beats farther tank', () => {
    const wallT = segmentBoxT(a, { x: 20, y: 1, z: 0 }, boxOf(5, 0, 2, 4))!;
    const tankT = segmentPointT(a, { x: 20, y: 1, z: 0 }, 12, 0, 1.4)!;
    expect(Math.min(wallT, tankT)).toBe(wallT);
  });
});
describe('BUG-32 local-sim single-damage guard', () => {
  const localKeys = new Set(['local', 'dummy-orange', 'dummy-green']);
  const localKey = 'local';
  it('remote-owned shell does NOT damage the local fighter in the local sim (claim is the single path)', () => {
    expect(localSimShouldApplyShellHit({ shooter: '12D3KooWRemotePeer', victimKey: localKey, localKey, localKeys })).toBe(false);
  });
  it('local-owned shell still damages local+dummies locally', () => {
    expect(localSimShouldApplyShellHit({ shooter: 'local', victimKey: 'dummy-orange', localKey, localKeys })).toBe(true);
    expect(localSimShouldApplyShellHit({ shooter: 'local', victimKey: localKey, localKey, localKeys })).toBe(true);
    expect(localSimShouldApplyShellHit({ shooter: 'dummy-orange', victimKey: localKey, localKey, localKeys })).toBe(true);
  });
  it('remote shooter vs remote/dummy victim is not blocked by this guard (their applyHit owns it)', () => {
    expect(localSimShouldApplyShellHit({ shooter: '12D3KooWRemotePeer', victimKey: 'dummy-green', localKey, localKeys })).toBe(true);
    expect(localSimShouldApplyShellHit({ shooter: '12D3KooWRemotePeer', victimKey: '12D3KooWOther', localKey, localKeys })).toBe(true);
  });
  it('empty/garbage shooter never applies', () => {
    expect(localSimShouldApplyShellHit({ shooter: '', victimKey: localKey, localKey, localKeys })).toBe(false);
  });
});
describe('spawn protection (15s, cleared on first shot by GameScene)', () => {
  it('exports a 15 second window', () => {
    expect(SPAWN_PROTECTION_SECONDS).toBe(15);
  });
  it('is active inside the window and inactive before/after it', () => {
    const until = 100 + SPAWN_PROTECTION_SECONDS;
    expect(isSpawnProtected(until, 100)).toBe(true);
    expect(isSpawnProtected(until, 102.5)).toBe(true);
    expect(isSpawnProtected(until, 114.999)).toBe(true);
    expect(isSpawnProtected(until, 99)).toBe(true); // clock skew: still < until
    expect(isSpawnProtected(until, 115.001)).toBe(false);
    expect(isSpawnProtected(until, 200)).toBe(false);
  });
  it('exact expiry boundary is NOT protected (nowS === protectedUntilS -> false)', () => {
    expect(isSpawnProtected(115, 115)).toBe(false);
    expect(isSpawnProtected(0, 0)).toBe(false);
    expect(spawnProtectionRemaining(115, 115)).toBe(0);
  });
  it('null/undefined deadlines fail closed (never protected, 0 remaining)', () => {
    expect(isSpawnProtected(null, 100)).toBe(false);
    expect(isSpawnProtected(undefined, 100)).toBe(false);
    expect(spawnProtectionRemaining(null, 100)).toBe(0);
    expect(spawnProtectionRemaining(undefined, 100)).toBe(0);
  });
  it('NaN/Infinity inputs fail closed on both arguments', () => {
    expect(isSpawnProtected(NaN, 100)).toBe(false);
    expect(isSpawnProtected(Infinity, 100)).toBe(false);
    expect(isSpawnProtected(-Infinity, 100)).toBe(false);
    expect(isSpawnProtected(115, NaN)).toBe(false);
    expect(isSpawnProtected(115, Infinity)).toBe(false);
    expect(isSpawnProtected(115, -Infinity)).toBe(false);
    expect(spawnProtectionRemaining(NaN, 100)).toBe(0);
    expect(spawnProtectionRemaining(Infinity, 100)).toBe(0);
    expect(spawnProtectionRemaining(115, NaN)).toBe(0);
    expect(spawnProtectionRemaining(115, Infinity)).toBe(0);
  });
  it('remaining counts down linearly and clamps at 0 past expiry', () => {
    expect(spawnProtectionRemaining(115, 100)).toBe(15);
    expect(spawnProtectionRemaining(115, 102.5)).toBe(12.5);
    expect(spawnProtectionRemaining(115, 114.9)).toBeCloseTo(0.1);
    expect(spawnProtectionRemaining(115, 116)).toBe(0);
    expect(spawnProtectionRemaining(115, 1000)).toBe(0);
    expect(spawnProtectionRemaining(0, 100)).toBe(0); // cleared stamp (fire / inject hit)
  });
  it('remaining and isSpawnProtected agree at every sampled instant', () => {
    for (const now of [99.9, 100, 101, 114.999, 115, 115.001, 120]) {
      expect(spawnProtectionRemaining(115, now) > 0).toBe(isSpawnProtected(115, now));
    }
  });
});
describe('damage', () => {
  it('reduces hp and reports death once', () => {
    expect(applyDamage(100, 100, 34)).toEqual({ hp: 66, died: false });
    expect(applyDamage(20, 100, 34)).toEqual({ hp: 0, died: true });
    expect(applyDamage(0, 100, 34)).toEqual({ hp: 0, died: false });
  });
});

describe('segmentBoxHit (ricochet faces + segmentBoxT parity)', () => {
  // boxOf(6, 0, 2, 4): x in [5, 7], z in [-2, 2].
  const box = boxOf(6, 0, 2, 4);
  it('hits the minX face entering from -X with outward normal (-1, 0)', () => {
    const hit = segmentBoxHit({ x: 0, y: 1, z: 0 }, { x: 10, y: 1, z: 0 }, box);
    expect(hit).not.toBeNull();
    expect(hit!.t).toBeCloseTo(0.5);
    expect(hit!.nx).toBe(-1);
    expect(hit!.nz).toBe(0);
  });
  it('hits the maxX face entering from +X with outward normal (+1, 0)', () => {
    const hit = segmentBoxHit({ x: 12, y: 1, z: 0 }, { x: 0, y: 1, z: 0 }, box);
    expect(hit!.t).toBeCloseTo(5 / 12);
    expect(hit!.nx).toBe(1);
    expect(hit!.nz).toBe(0);
  });
  it('hits the minZ face entering from -Z with outward normal (0, -1)', () => {
    const hit = segmentBoxHit({ x: 6, y: 1, z: -10 }, { x: 6, y: 1, z: 10 }, box);
    expect(hit!.t).toBeCloseTo(0.4);
    expect(hit!.nx).toBe(0);
    expect(hit!.nz).toBe(-1);
  });
  it('hits the maxZ face entering from +Z with outward normal (0, +1)', () => {
    const hit = segmentBoxHit({ x: 6, y: 1, z: 10 }, { x: 6, y: 1, z: -10 }, box);
    expect(hit!.t).toBeCloseTo(0.4);
    expect(hit!.nx).toBe(0);
    expect(hit!.nz).toBe(1);
  });
  it('misses return null (beside the path, past the box, parallel-outside)', () => {
    expect(segmentBoxHit({ x: 0, y: 1, z: 0 }, { x: 10, y: 1, z: 0 }, boxOf(6, 10, 2, 4))).toBeNull();
    expect(segmentBoxHit({ x: 0, y: 1, z: 0 }, { x: 2, y: 1, z: 0 }, box)).toBeNull();
    expect(segmentBoxHit({ x: 0, y: 1, z: 5 }, { x: 10, y: 1, z: 5 }, boxOf(6, 0, 2, 2))).toBeNull();
  });
  it('starting inside returns t=0 with the nearest exit-face normal (each face)', () => {
    // x=5.4 is 0.4 from minX=5 (nearest) -> (-1, 0)
    let hit = segmentBoxHit({ x: 5.4, y: 1, z: 0 }, { x: 20, y: 1, z: 0 }, box);
    expect(hit!.t).toBe(0);
    expect([hit!.nx, hit!.nz]).toEqual([-1, 0]);
    // x=6.8 is 0.2 from maxX=7 (nearest) -> (+1, 0)
    hit = segmentBoxHit({ x: 6.8, y: 1, z: 0 }, { x: 20, y: 1, z: 0 }, box);
    expect(hit!.t).toBe(0);
    expect([hit!.nx, hit!.nz]).toEqual([1, 0]);
    // z=-1.8 is 0.2 from minZ=-2 (nearest) -> (0, -1)
    hit = segmentBoxHit({ x: 6, y: 1, z: -1.8 }, { x: 6, y: 1, z: 20 }, box);
    expect(hit!.t).toBe(0);
    expect([hit!.nx, hit!.nz]).toEqual([0, -1]);
    // z=1.9 is 0.1 from maxZ=2 (nearest) -> (0, +1)
    hit = segmentBoxHit({ x: 6, y: 1, z: 1.9 }, { x: 6, y: 1, z: -20 }, box);
    expect(hit!.t).toBe(0);
    expect([hit!.nx, hit!.nz]).toEqual([0, 1]);
  });
  it('t parity with segmentBoxT across hits, misses, inside starts, and grazing paths', () => {
    const cases: [{ x: number; y: number; z: number }, { x: number; y: number; z: number }, typeof box][] = [
      [{ x: 0, y: 1, z: 0 }, { x: 10, y: 1, z: 0 }, box],
      [{ x: 12, y: 1, z: 1 }, { x: 0, y: 1, z: -1 }, box],
      [{ x: 6, y: 1, z: -10 }, { x: 6, y: 1, z: 10 }, box],
      [{ x: 6, y: 1, z: 10 }, { x: 4, y: 1, z: -6 }, box],
      [{ x: 0, y: 1, z: 0 }, { x: 10, y: 1, z: 0 }, boxOf(6, 10, 2, 4)],
      [{ x: 0, y: 1, z: 0 }, { x: 2, y: 1, z: 0 }, box],
      [{ x: 6, y: 1, z: 0 }, { x: 20, y: 1, z: 0 }, box], // inside start
      [{ x: 5, y: 1, z: 0 }, { x: 20, y: 1, z: 0 }, box], // on the minX face
      [{ x: 0, y: 1, z: 2 }, { x: 10, y: 1, z: 2 }, box], // grazes along maxZ plane
      [{ x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 10 }, box], // parallel, outside both slabs
      [{ x: 0, y: 5, z: 0 }, { x: 10, y: -3, z: 0 }, box], // y is ignored (2D sweep)
    ];
    for (const [p, q, b] of cases) {
      const t = segmentBoxT(p, q, b);
      const hit = segmentBoxHit(p, q, b);
      if (t === null) {
        expect(hit).toBeNull();
      } else {
        expect(hit).not.toBeNull();
        expect(hit!.t).toBe(t);
        expect(hit!.t).toBeGreaterThanOrEqual(0);
        expect(hit!.t).toBeLessThanOrEqual(1);
        // normal is always a unit axis vector
        expect(Math.abs(hit!.nx) + Math.abs(hit!.nz)).toBe(1);
      }
    }
  });
});

describe('reflectDirXZ (wall ricochet reflection)', () => {
  const len = (v: { x: number; z: number }) => Math.hypot(v.x, v.z);
  it('bounces head-on off a vertical face (minX normal)', () => {
    const r = reflectDirXZ({ x: 1, y: 0, z: 0 }, -1, 0);
    expect(r.x).toBeCloseTo(-1);
    expect(r.z).toBeCloseTo(0);
    expect(r.y).toBe(0);
    expect(len(r)).toBeCloseTo(1);
  });
  it('bounces off horizontal faces (minZ / +Z travel)', () => {
    const r1 = reflectDirXZ({ x: 0, y: 0, z: 1 }, 0, -1);
    expect(r1.x).toBeCloseTo(0);
    expect(r1.z).toBeCloseTo(-1);
    expect(r1.y).toBe(0);
    expect(len(r1)).toBeCloseTo(1);
    const r2 = reflectDirXZ({ x: 0, y: 0, z: -1 }, 0, 1);
    expect(r2.z).toBeCloseTo(1);
    expect(len(r2)).toBeCloseTo(1);
  });
  it('vertical component is dropped and unit length preserved', () => {
    const r = reflectDirXZ({ x: 1, y: 9, z: 0 }, -1, 0);
    expect(r.y).toBe(0);
    expect(len(r)).toBeCloseTo(1);
    const r2 = reflectDirXZ({ x: 0, y: -4, z: 1 }, 0, -1);
    expect(r2.y).toBe(0);
    expect(r2.z).toBeCloseTo(-1);
    expect(len(r2)).toBeCloseTo(1);
  });
  it('45° diagonal flips only the normal component, preserving unit length', () => {
    const s = Math.SQRT1_2;
    // travelling (+x, +z) into a minX wall -> (-x, +z)
    const r = reflectDirXZ({ x: s, y: 0, z: s }, -1, 0);
    expect(r.x).toBeCloseTo(-s);
    expect(r.z).toBeCloseTo(s);
    expect(len(r)).toBeCloseTo(1);
    // travelling (+x, +z) into a minZ wall -> (+x, -z)
    const r2 = reflectDirXZ({ x: s, y: 0, z: s }, 0, -1);
    expect(r2.x).toBeCloseTo(s);
    expect(r2.z).toBeCloseTo(-s);
    expect(len(r2)).toBeCloseTo(1);
    // non-unit diagonal input normalizes on the way out
    const r3 = reflectDirXZ({ x: 2, y: 0, z: 2 }, -1, 0);
    expect(r3.x).toBeCloseTo(-s);
    expect(r3.z).toBeCloseTo(s);
    expect(len(r3)).toBeCloseTo(1);
  });
  it('grazing and degenerate inputs stay safe (unit or unit-normal fallback)', () => {
    const graze = reflectDirXZ({ x: 0, y: 0, z: 1 }, -1, 0); // parallel to face: unchanged
    expect(graze.x).toBeCloseTo(0);
    expect(graze.z).toBeCloseTo(1);
    const zero = reflectDirXZ({ x: 0, y: 0, z: 0 }, -1, 0);
    expect(len(zero)).toBeCloseTo(1);
    const badNormal = reflectDirXZ({ x: 1, y: 0, z: 0 }, 0, 0);
    expect(len(badNormal)).toBeCloseTo(1);
  });
});

describe('applyBulletJitter (subtle ±spread helper)', () => {
  const base = { x: 1, y: 0, z: 0 };
  const yawOf = (v: { x: number; z: number }) => Math.atan2(v.x, v.z);
  const len = (v: { x: number; z: number }) => Math.hypot(v.x, v.z);
  // Shortest signed arc between two yaws, in (-PI, PI].
  const arc = (from: number, to: number) => {
    let d = (to - from) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  };
  it('exports the ~±1.8° spread constant', () => {
    expect(BULLET_JITTER_RAD).toBe(0.032);
    expect(BULLET_JITTER_RAD * (180 / Math.PI)).toBeCloseTo(1.83, 1);
  });
  it('jitterRad = 0 is the identity (normalized horizontal, y zeroed)', () => {
    expect(applyBulletJitter(base, 0)).toEqual({ x: 1, y: 0, z: 0 });
    expect(applyBulletJitter({ x: 0, y: 5, z: -1 }, 0)).toEqual({ x: 0, y: 0, z: -1 });
    expect(applyBulletJitter({ x: 3, y: 0, z: 4 }, 0)).toEqual({ x: 0.6, y: 0, z: 0.8 });
  });
  it('non-positive / non-finite jitterRad returns normalized horizontal input', () => {
    for (const j of [-0.1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(applyBulletJitter({ x: 0, y: 2, z: -2 }, j)).toEqual({ x: 0, y: 0, z: -1 });
    }
  });
  it('deterministic with a fixed rng: endpoints, midpoint, and exact rotation', () => {
    // rng()=0.5 -> offset 0 (identity)
    expect(applyBulletJitter(base, 0.2, () => 0.5)).toEqual({ x: 1, y: 0, z: 0 });
    // rng()=1 -> offset +jitterRad; rng()=0 -> offset -jitterRad
    const plus = applyBulletJitter(base, 0.2, () => 1);
    const minus = applyBulletJitter(base, 0.2, () => 0);
    expect(arc(yawOf(base), yawOf(plus))).toBeCloseTo(0.2);
    expect(arc(yawOf(base), yawOf(minus))).toBeCloseTo(-0.2);
    expect(plus.x).toBeCloseTo(Math.cos(0.2));
    expect(plus.z).toBeCloseTo(-Math.sin(0.2));
    expect(plus.y).toBe(0);
    expect(minus.x).toBeCloseTo(Math.cos(0.2));
    expect(minus.z).toBeCloseTo(Math.sin(0.2));
    expect(minus.y).toBe(0);
    // same fixed rng -> identical output (no hidden Math.random)
    expect(applyBulletJitter({ x: 0.3, y: 1, z: -0.7 }, 0.032, () => 0.42))
      .toEqual(applyBulletJitter({ x: 0.3, y: 1, z: -0.7 }, 0.032, () => 0.42));
  });
  it('stays within ±jitterRad and returns a unit vector (sampled rng sweep)', () => {
    for (let i = 0; i <= 20; i++) {
      const r = i / 20;
      const out = applyBulletJitter({ x: 0.6, y: 3, z: -0.8 }, 0.1, () => r);
      expect(len(out)).toBeCloseTo(1);
      expect(out.y).toBe(0);
      expect(Math.abs(arc(yawOf({ x: 0.6, z: -0.8 }), yawOf(out)))).toBeLessThanOrEqual(0.1 + 1e-12);
    }
    // default jitter magnitude bound with Math.random
    for (let i = 0; i < 200; i++) {
      const out = applyBulletJitter(base);
      expect(Math.abs(arc(yawOf(base), yawOf(out)))).toBeLessThanOrEqual(BULLET_JITTER_RAD + 1e-12);
      expect(len(out)).toBeCloseTo(1);
    }
  });
});

describe('vertical shell clearance (shots passing under airborne polygons & tanks)', () => {
  it('grounded polygon and grounded tank intersect a barrel-height shell', () => {
    const poly = targetVerticalBounds('polygon', 1, 0, 2);
    expect(shellClearsTargetVertically(1.05, 0.16, poly.bottomY, poly.topY)).toBe(false);
    const tank = targetVerticalBounds('remote', 1, 0);
    expect(shellClearsTargetVertically(1.05, 0.16, tank.bottomY, tank.topY)).toBe(false);
  });

  it('shell passes cleanly underneath an airborne polygon or airborne tank', () => {
    const flyingPoly = targetVerticalBounds('polygon', 1, 1.5, 2);
    expect(flyingPoly.bottomY).toBeGreaterThan(1.05 + 0.16);
    expect(shellClearsTargetVertically(1.05, 0.16, flyingPoly.bottomY, flyingPoly.topY)).toBe(true);
    const flyingTank = targetVerticalBounds('remote', 1, 1.6);
    expect(shellClearsTargetVertically(1.05, 0.16, flyingTank.bottomY, flyingTank.topY)).toBe(true);
  });

  it('fails safe to false (no false miss) on non-finite inputs', () => {
    expect(shellClearsTargetVertically(NaN, 0.16, 2, 3)).toBe(false);
    expect(shellClearsTargetVertically(1.05, 0.16, NaN, 3)).toBe(false);
  });
});
