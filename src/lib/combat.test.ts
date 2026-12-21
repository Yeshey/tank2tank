import { describe, expect, it } from 'vitest';
import { SPAWN_PROTECTION_SECONDS, applyDamage, boxOf, isSpawnProtected, localSimShouldApplyShellHit, segmentBoxT, segmentPointT, spawnProtectionRemaining } from './combat';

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
describe('spawn protection (5s, cleared on first shot by GameScene)', () => {
  it('exports a 5 second window', () => {
    expect(SPAWN_PROTECTION_SECONDS).toBe(5);
  });
  it('is active inside the window and inactive before/after it', () => {
    const until = 100 + SPAWN_PROTECTION_SECONDS;
    expect(isSpawnProtected(until, 100)).toBe(true);
    expect(isSpawnProtected(until, 102.5)).toBe(true);
    expect(isSpawnProtected(until, 104.999)).toBe(true);
    expect(isSpawnProtected(until, 99)).toBe(true); // clock skew: still < until
    expect(isSpawnProtected(until, 105.001)).toBe(false);
    expect(isSpawnProtected(until, 200)).toBe(false);
  });
  it('exact expiry boundary is NOT protected (nowS === protectedUntilS -> false)', () => {
    expect(isSpawnProtected(105, 105)).toBe(false);
    expect(isSpawnProtected(0, 0)).toBe(false);
    expect(spawnProtectionRemaining(105, 105)).toBe(0);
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
    expect(isSpawnProtected(105, NaN)).toBe(false);
    expect(isSpawnProtected(105, Infinity)).toBe(false);
    expect(isSpawnProtected(105, -Infinity)).toBe(false);
    expect(spawnProtectionRemaining(NaN, 100)).toBe(0);
    expect(spawnProtectionRemaining(Infinity, 100)).toBe(0);
    expect(spawnProtectionRemaining(105, NaN)).toBe(0);
    expect(spawnProtectionRemaining(105, Infinity)).toBe(0);
  });
  it('remaining counts down linearly and clamps at 0 past expiry', () => {
    expect(spawnProtectionRemaining(105, 100)).toBe(5);
    expect(spawnProtectionRemaining(105, 102.5)).toBe(2.5);
    expect(spawnProtectionRemaining(105, 104.9)).toBeCloseTo(0.1);
    expect(spawnProtectionRemaining(105, 106)).toBe(0);
    expect(spawnProtectionRemaining(105, 1000)).toBe(0);
    expect(spawnProtectionRemaining(0, 100)).toBe(0); // cleared stamp (fire / inject hit)
  });
  it('remaining and isSpawnProtected agree at every sampled instant', () => {
    for (const now of [99.9, 100, 101, 104.999, 105, 105.001, 110]) {
      expect(spawnProtectionRemaining(105, now) > 0).toBe(isSpawnProtected(105, now));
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
