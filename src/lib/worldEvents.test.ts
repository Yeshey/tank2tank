import { describe, expect, it } from 'vitest';
import { CELL, CHUNK_CELLS, SPAWN_CLEAR_RADIUS, WORLD_SEED, getChunkWalls } from './maze';
import {
  STASH_CELLS, STASH_CLEARANCE, STASH_SPAWN_MARGIN, STASH_WEAK_WALL_HP,
  damageStashWall, findStashNear, stashContainsPoint, stashForChunk, stashWallHitsToBreak, stashWeakWallBox,
  type StashRoom,
} from './worldEvents';

const handStash = (over: Partial<StashRoom>): StashRoom => ({
  id: 'stash:0,0',
  chunk: [0, 0],
  center: { x: 0, z: 0 },
  aabb: { minX: -9, maxX: 9, minZ: -9, maxZ: 9 },
  weakWall: { id: 'stash-weak:0,0', x: -9, z: 0 },
  weakWallHp: STASH_WEAK_WALL_HP,
  ...over,
});

describe('stash placement (seeded, deterministic)', () => {
  it('is deterministic per chunk and seed-sensitive', () => {
    expect(stashForChunk(3, -2)).toEqual(stashForChunk(3, -2));
    expect(stashForChunk(3, -2, WORLD_SEED)).toEqual(stashForChunk(3, -2, WORLD_SEED));
    // A different seed re-roles the gate: over a wide sweep the fields differ.
    let diff = 0;
    for (let cx = -6; cx <= 6; cx++)
      for (let cz = -6; cz <= 6; cz++)
        if (!!stashForChunk(cx, cz, 42) !== !!stashForChunk(cx, cz, WORLD_SEED)) diff++;
    expect(diff).toBeGreaterThan(0);
  });

  it('finds stashes in a seeded sweep, all with sane geometry', () => {
    const found: StashRoom[] = [];
    for (let cx = -8; cx <= 8; cx++)
      for (let cz = -8; cz <= 8; cz++) {
        const s = stashForChunk(cx, cz);
        if (s) found.push(s);
      }
    expect(found.length).toBeGreaterThan(0);
    for (const s of found) {
      expect(s.id).toBe(`stash:${s.chunk[0]},${s.chunk[1]}`);
      expect(s.weakWall.id).toBe(`stash-weak:${s.chunk[0]},${s.chunk[1]}`);
      expect(s.weakWall.x).toBe(s.aabb.minX);
      expect(s.weakWall.z).toBeCloseTo((s.aabb.minZ + s.aabb.maxZ) / 2);
      expect(s.aabb.maxX - s.aabb.minX).toBe(STASH_CELLS * CELL);
      expect(s.aabb.maxZ - s.aabb.minZ).toBe(STASH_CELLS * CELL);
      expect(s.center.x).toBeCloseTo((s.aabb.minX + s.aabb.maxX) / 2);
      expect(s.weakWallHp).toBe(STASH_WEAK_WALL_HP);
    }
  });

  it('spawn-clear radius: no stash comes within the spawn disc + margin', () => {
    for (let cx = -8; cx <= 8; cx++)
      for (let cz = -8; cz <= 8; cz++) {
        const s = stashForChunk(cx, cz);
        if (!s) continue;
        const nearX = Math.max(s.aabb.minX, Math.min(0, s.aabb.maxX));
        const nearZ = Math.max(s.aabb.minZ, Math.min(0, s.aabb.maxZ));
        expect(Math.hypot(nearX, nearZ)).toBeGreaterThanOrEqual(SPAWN_CLEAR_RADIUS + STASH_SPAWN_MARGIN);
      }
  });

  it('no emitted maze wall intersects a placed chamber (expanded by the clearance)', () => {
    for (let cx = -8; cx <= 8; cx++)
      for (let cz = -8; cz <= 8; cz++) {
        const s = stashForChunk(cx, cz);
        if (!s) continue;
        for (const w of getChunkWalls(cx, cz)) {
          const hit =
            w.position[0] - w.size[0] / 2 < s.aabb.maxX + STASH_CLEARANCE &&
            w.position[0] + w.size[0] / 2 > s.aabb.minX - STASH_CLEARANCE &&
            w.position[2] - w.size[2] / 2 < s.aabb.maxZ + STASH_CLEARANCE &&
            w.position[2] + w.size[2] / 2 > s.aabb.minZ - STASH_CLEARANCE;
          expect(hit, `stash ${s.id} vs wall ${w.id}`).toBe(false);
        }
      }
  });

  it('gate rejects non-finite chunk coords; override walls are honoured', () => {
    expect(stashForChunk(NaN, 0)).toBeNull();
    expect(stashForChunk(0, Infinity)).toBeNull();
    // Find a gate-passing chunk, then prove an intersecting override wall rejects it.
    let gateChunk: [number, number] | null = null;
    outer: for (let cx = -8; cx <= 8; cx++)
      for (let cz = -8; cz <= 8; cz++) {
        if (stashForChunk(cx, cz)) { gateChunk = [cx, cz]; break outer; }
      }
    expect(gateChunk).not.toBeNull();
    const [cx, cz] = gateChunk!;
    const s = stashForChunk(cx, cz)!;
    const blocking = {
      id: 'test-block',
      position: [s.center.x, 1, s.center.z] as [number, number, number],
      size: [2, 2, 2] as [number, number, number],
    };
    expect(stashForChunk(cx, cz, WORLD_SEED, [blocking])).toBeNull();
    // ...while the same chunk with no walls places identically to the default.
    expect(stashForChunk(cx, cz, WORLD_SEED, [])).toEqual(s);
  });

  it('findStashNear returns the nearest placed stash within reach (deterministic)', () => {
    const near = findStashNear(0, 0);
    expect(near).not.toBeNull();
    const s = near!;
    expect(stashForChunk(s.chunk[0], s.chunk[1])).toEqual(s);
    expect(findStashNear(0, 0)).toEqual(s); // stable across calls
    // maxRing 0 at a chunk with no stash reads null (the spawn chunk is disc-rejected).
    expect(findStashNear(0, 0, WORLD_SEED, 0)).toBeNull();
    expect(findStashNear(NaN, 0)).toBeNull();
    expect(findStashNear(0, 0, WORLD_SEED, -1)).toBeNull();
  });
});

describe('weak wall economy', () => {
  it('breaks in exactly 4 stock hits (SHELL_DAMAGE 34)', () => {
    expect(stashWallHitsToBreak(34)).toBe(4);
    expect(stashWallHitsToBreak(0)).toBe(Infinity);
    expect(stashWallHitsToBreak(NaN)).toBe(Infinity);
    let hp = STASH_WEAK_WALL_HP;
    for (let i = 0; i < 3; i++) hp = damageStashWall(hp, 34);
    expect(hp).toBeGreaterThan(0);
    expect(damageStashWall(hp, 34)).toBe(0);
  });

  it('damage sanitizes like the sandbox wall (never heals, never NaN)', () => {
    expect(damageStashWall(120, 34)).toBe(86);
    expect(damageStashWall(120, -50)).toBe(120);
    expect(damageStashWall(120, NaN)).toBe(120);
    expect(damageStashWall(NaN, 34)).toBe(0);
    expect(damageStashWall(10, 999)).toBe(0);
  });
});

describe('stash helpers', () => {
  it('weak-wall hit box spans the full west side and vanishes when opened', () => {
    const s = handStash({});
    const boxes = stashWeakWallBox(s, false);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].id).toBe('stash-weak:0,0');
    expect(boxes[0].minX).toBeCloseTo(-9.45);
    expect(boxes[0].maxX).toBeCloseTo(-8.55);
    expect(boxes[0].maxZ - boxes[0].minZ).toBeCloseTo(18 + 0.9);
    expect(stashWeakWallBox(s, true)).toEqual([]);
  });

  it('contains-point is strict interior, invalid-safe', () => {
    const s = handStash({});
    expect(stashContainsPoint(s, 0, 0)).toBe(true);
    expect(stashContainsPoint(s, -9, 0)).toBe(false); // on the wall line
    expect(stashContainsPoint(s, 20, 0)).toBe(false);
    expect(stashContainsPoint(null, 0, 0)).toBe(false);
    expect(stashContainsPoint(s, NaN, 0)).toBe(false);
  });

  it('gate admits roughly 1 in STASH_GATE_MODULO chunks before rejects', () => {
    // Wide sweep over both signs: placement rate must be positive but
    // well under a quarter of chunks (gate + clearance thinning).
    let placed = 0;
    let total = 0;
    for (let cx = -20; cx <= 20; cx++)
      for (let cz = -20; cz <= 20; cz++) {
        total++;
        if (stashForChunk(cx, cz)) placed++;
      }
    expect(placed).toBeGreaterThan(0);
    expect(placed / total).toBeLessThan(0.25);
    // The covered chunk count is at least the chunk cell count sanity:
    expect(CHUNK_CELLS).toBeGreaterThanOrEqual(STASH_CELLS + 4);
  });
});
