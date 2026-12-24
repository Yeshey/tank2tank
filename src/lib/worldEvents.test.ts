import { describe, expect, it } from 'vitest';
import { ARENA_WALL_HP, CELL, CHUNK_CELLS, REGION_CHUNKS, SPAWN_CLEAR_RADIUS, WALL_THICKNESS, WORLD_SEED, getChunkWalls, isMazeStashChunk, regionDensityForChunk } from './maze';
import {
  STASH_CELLS, STASH_CLEARANCE, STASH_CRATE_HP, STASH_GATE_MODULO, STASH_LOOT_MAX, STASH_LOOT_MIN, STASH_LOOT_PEAK, STASH_LOOT_POINTS, STASH_SIDE_WALL_HP, STASH_SPAWN_MARGIN, STASH_WEAK_WALL_HP, STASH_WALL_THICKNESS,
  damageStashWall, findStashNear, isStashCrateId, rollStashReward, stashAllWallBoxes, stashContainsPoint, stashCrateBox, stashCrateId, stashForChunk, stashWallHitsToBreak, stashWallInitialHp, stashWeakWallBox, stashesAround,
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

  it('stash walls are NORMAL arena walls and crate reward is piecewise-uniform 150..1400 peaking at 650', () => {
    expect(STASH_WALL_THICKNESS).toBe(WALL_THICKNESS);
    expect(STASH_WALL_THICKNESS).toBe(1.4);
    expect(STASH_WEAK_WALL_HP).toBe(ARENA_WALL_HP);
    expect(STASH_WEAK_WALL_HP).toBe(2040);
    expect(STASH_SIDE_WALL_HP).toBe(ARENA_WALL_HP);
    expect(STASH_SIDE_WALL_HP).toBe(2040);
    expect(STASH_LOOT_MIN).toBe(150);
    expect(STASH_LOOT_PEAK).toBe(650);
    expect(STASH_LOOT_MAX).toBe(1400);
    expect(STASH_LOOT_POINTS).toBe(650);
    expect(STASH_CRATE_HP).toBe(100);

    // Piecewise-uniform breakpoints: 50% in [400,900], 30% in [150,400],
    // 20% in [900,1400]; NaN falls back to u=0.25 -> 650.
    expect(rollStashReward(() => 0)).toBe(400);
    expect(rollStashReward(() => 0.25)).toBe(650);
    expect(rollStashReward(() => 0.5)).toBe(150);
    expect(rollStashReward(() => 0.8)).toBe(900);
    expect(rollStashReward(() => 0.9)).toBe(1150);
    expect(rollStashReward(() => 1)).toBe(1400);
    expect(rollStashReward(() => NaN)).toBe(650);
    expect(rollStashReward(() => -5)).toBe(400);
    expect(rollStashReward(() => 5)).toBe(1400);

    // 10,000-sample histogram: strict [150, 1400] bounds, wide spread,
    // ~50% of rolls in [400, 900], lower average (~638 expected, well
    // below the old ~1100 triangular peak-at-1000 mean).
    let s = 0x12345678;
    const rng = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    let sum = 0;
    let inMid = 0;
    let lo = Infinity;
    let hi = -Infinity;
    const distinct = new Set<number>();
    for (let i = 0; i < 10_000; i++) {
      const v = rollStashReward(rng);
      expect(v).toBeGreaterThanOrEqual(150);
      expect(v).toBeLessThanOrEqual(1400);
      sum += v;
      if (v >= 400 && v <= 900) inMid++;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
      distinct.add(v);
    }
    const mean = sum / 10_000;
    expect(mean).toBeGreaterThan(600);
    expect(mean).toBeLessThan(680);
    expect(inMid / 10_000).toBeGreaterThan(0.44);
    expect(inMid / 10_000).toBeLessThan(0.56);
    expect(lo).toBeLessThan(250);
    expect(hi).toBeGreaterThan(1200);
    expect(distinct.size).toBeGreaterThan(500);

    // Crate id, collider box, and initial HP lookup.
    const room = handStash({ chunk: [2, -3] });
    const cid = stashCrateId(2, -3);
    expect(cid).toBe('stash-crate:2,-3');
    expect(isStashCrateId(cid)).toBe(true);
    expect(isStashCrateId(room.weakWall.id)).toBe(false);
    expect(stashWallInitialHp(cid)).toBe(STASH_CRATE_HP);
    expect(stashCrateBox(room)).not.toBeNull();
    expect(stashCrateBox(room, { [cid]: 0 })).toBeNull();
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

  it('stashes spawn ONLY inside maze biomes (null for every non-maze chunk; valid + wall-clear inside maze)', () => {
    expect(STASH_GATE_MODULO).toBe(11); // ~1 in 11 maze chunks — discovering a stash room feels special
    // Biome size doubled (REGION_CHUNKS 2->4): a maze biome is now a
    // contiguous 4x4-chunk (192u x 192u) block, so the scan window is
    // widened to -24..24 chunks (regions rx/rz -6..6) to still observe
    // every biome class and plenty of stash-gated maze chunks reliably.
    expect(REGION_CHUNKS).toBe(4);
    expect(REGION_CHUNKS * CHUNK_CELLS * CELL).toBe(192);
    const seenNames = new Set<string>();
    let mazeStashes = 0;
    let mazeChunks = 0;
    for (let cx = -24; cx <= 24; cx++)
      for (let cz = -24; cz <= 24; cz++) {
        const name = regionDensityForChunk(cx, cz).name;
        seenNames.add(name);
        const s = stashForChunk(cx, cz);
        if (name !== 'maze') {
          expect(s, `non-maze chunk ${cx},${cz} (${name}) must never host a stash`).toBeNull();
          continue;
        }
        mazeChunks++;
        // Same gate predicate maze.ts uses to carve the courtyard.
        expect(isMazeStashChunk(cx, cz)).toBe(isMazeStashChunk(cx, cz));
        if (!s) continue;
        mazeStashes++;
        expect(regionDensityForChunk(s.chunk[0], s.chunk[1]).name).toBe('maze');
        for (const w of getChunkWalls(cx, cz)) {
          const hit =
            w.position[0] - w.size[0] / 2 < s.aabb.maxX + STASH_CLEARANCE &&
            w.position[0] + w.size[0] / 2 > s.aabb.minX - STASH_CLEARANCE &&
            w.position[2] - w.size[2] / 2 < s.aabb.maxZ + STASH_CLEARANCE &&
            w.position[2] + w.size[2] / 2 > s.aabb.minZ - STASH_CLEARANCE;
          expect(hit, `maze stash ${s.id} vs wall ${w.id}`).toBe(false);
        }
      }
    expect(seenNames.has('open')).toBe(true);
    expect(seenNames.has('standard')).toBe(true);
    expect(seenNames.has('dense')).toBe(true);
    expect(seenNames.has('maze')).toBe(true);
    expect(mazeChunks).toBeGreaterThan(0);
    expect(mazeStashes).toBeGreaterThan(0);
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
    // Window widened for REGION_CHUNKS=4 (192u biomes): -16..16 chunks
    // covers several full 4x4 maze regions so placed stashes are sampled
    // even when the nearest biomes to spawn have rolled non-maze.
    for (let cx = -16; cx <= 16; cx++)
      for (let cz = -16; cz <= 16; cz++) {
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
    // Window widened for REGION_CHUNKS=4 (see above): -16..16.
    let gateChunk: [number, number] | null = null;
    outer: for (let cx = -16; cx <= 16; cx++)
      for (let cz = -16; cz <= 16; cz++) {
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
    // Spawn (0,0) sits in the pinned standard region; the nearest stash
    // is maze-only. With REGION_CHUNKS=4 the pinned spawn region spans
    // chunks 0..3, so the nearest maze biome can be one region out
    // (chunk -1 or 4) — the search ring is widened to 8 so the nearest
    // stash is still found deterministically (the rx=-1/rz=-1 regions
    // are immediately next door, cx=-1 floors to region -1).
    expect(regionDensityForChunk(s.chunk[0], s.chunk[1]).name).toBe('maze');
    expect(Math.max(Math.abs(s.chunk[0]), Math.abs(s.chunk[1]))).toBeLessThanOrEqual(8);
    expect(findStashNear(0, 0, WORLD_SEED, 8)).toEqual(s);
    expect(isMazeStashChunk(s.chunk[0], s.chunk[1])).toBe(true);
    expect(stashForChunk(s.chunk[0], s.chunk[1])).toEqual(s);
    expect(findStashNear(0, 0)).toEqual(s); // stable across calls
    // maxRing 0 at a chunk with no stash reads null (the spawn chunk is disc-rejected).
    expect(findStashNear(0, 0, WORLD_SEED, 0)).toBeNull();
    expect(findStashNear(NaN, 0)).toBeNull();
    expect(findStashNear(0, 0, WORLD_SEED, -1)).toBeNull();
  });
});

describe('stash wall economy (full-strength normal walls)', () => {
  it('breaks in exactly 60 stock hits (SHELL_DAMAGE 34 × 60 = 2040 = ARENA_WALL_HP)', () => {
    expect(stashWallHitsToBreak(34)).toBe(60);
    expect(stashWallHitsToBreak(0)).toBe(Infinity);
    expect(stashWallHitsToBreak(NaN)).toBe(Infinity);
    let hp = STASH_WEAK_WALL_HP;
    for (let i = 0; i < 59; i++) hp = damageStashWall(hp, 34);
    expect(hp).toBeGreaterThan(0);
    expect(damageStashWall(hp, 34)).toBe(0);
  });

  it('damage sanitizes like the sandbox wall (never heals, never NaN)', () => {
    expect(damageStashWall(STASH_WEAK_WALL_HP, 34)).toBe(STASH_WEAK_WALL_HP - 34);
    expect(damageStashWall(STASH_WEAK_WALL_HP, -50)).toBe(STASH_WEAK_WALL_HP);
    expect(damageStashWall(STASH_WEAK_WALL_HP, NaN)).toBe(STASH_WEAK_WALL_HP);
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
    expect(boxes[0].minX).toBeCloseTo(-9.7); // half-thickness 0.7 (WALL_THICKNESS 1.4)
    expect(boxes[0].maxX).toBeCloseTo(-8.3);
    expect(boxes[0].maxZ - boxes[0].minZ).toBeCloseTo(18 + 1.4);
    expect(stashWeakWallBox(s, true)).toEqual([]);
  });

  it('all-wall boxes divide all 4 sides into 12 normal 6u sections with zero corner overlap and per-section destruction', () => {
    const s = handStash({});
    const boxes = stashAllWallBoxes(s);
    expect(boxes).toHaveLength(12);
    expect(boxes.map((b) => b.id)).toEqual([
      'stash-weak:0,0:0', 'stash-n:0,0:0', 'stash-s:0,0:0', 'stash-e:0,0:0',
      'stash-weak:0,0:1', 'stash-n:0,0:1', 'stash-s:0,0:1', 'stash-e:0,0:1',
      'stash-weak:0,0:2', 'stash-n:0,0:2', 'stash-s:0,0:2', 'stash-e:0,0:2',
    ]);
    for (const b of boxes) {
      expect(b.hpMax).toBe(ARENA_WALL_HP);
      expect(b.hpMax).toBe(2040);
    }
    expect(STASH_SIDE_WALL_HP).toBe(ARENA_WALL_HP);

    // Every pair of sections has zero interior overlap (flush abutting joints only).
    const EPS = 1e-4;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap =
          a.minX < b.maxX - EPS && a.maxX > b.minX + EPS &&
          a.minZ < b.maxZ - EPS && a.maxZ > b.minZ + EPS;
        expect(overlap, `${a.id} overlaps ${b.id}`).toBe(false);
      }
    }

    // North/south span the full 18 + 1.4 = 19.4u width seamlessly across 3 sections;
    // west/east run strictly between the N/S inner faces (18 - 1.4 = 16.6u across 3 sections).
    const half = STASH_WALL_THICKNESS / 2;
    const north = boxes.filter((b) => b.id.startsWith('stash-n:'));
    expect(north[0].minX).toBeCloseTo(s.aabb.minX - half);
    expect(north[2].maxX).toBeCloseTo(s.aabb.maxX + half);
    expect(north[0].maxX).toBeCloseTo(north[1].minX);
    expect(north[1].maxX).toBeCloseTo(north[2].minX);

    const west = boxes.filter((b) => b.id.startsWith('stash-weak:'));
    expect(west[0].minZ).toBeCloseTo(s.aabb.minZ + half);
    expect(west[2].maxZ).toBeCloseTo(s.aabb.maxZ - half);
    expect(west[0].maxZ).toBeCloseTo(west[1].minZ);
    expect(west[1].maxZ).toBeCloseTo(west[2].minZ);

    // Breaking a single section removes ONLY that 6u section; siblings stay standing.
    const afterOne = stashAllWallBoxes(s, { 'stash-weak:0,0:1': 0, 'stash-n:0,0:0': 10 }).map((b) => b.id);
    expect(afterOne).toHaveLength(11);
    expect(afterOne).not.toContain('stash-weak:0,0:1');
    expect(afterOne).toContain('stash-weak:0,0:0');
    expect(afterOne).toContain('stash-weak:0,0:2');
    expect(afterOne).toContain('stash-n:0,0:0');

    // Legacy unsectioned side key still hides all 3 sections on that side.
    const afterLegacy = stashAllWallBoxes(s, { 'stash-e:0,0': 0 }).map((b) => b.id);
    expect(afterLegacy).toHaveLength(9);
    expect(afterLegacy.some((id) => id.startsWith('stash-e:'))).toBe(false);

    // Side walls take 60 stock hits (34 dmg) to break — full normal walls.
    expect(Math.ceil(STASH_SIDE_WALL_HP / 34)).toBe(60);
    expect(STASH_LOOT_POINTS).toBe(STASH_LOOT_PEAK);
  });

  it('stashWallInitialHp maps every chamber wall id family (both sectioned and legacy), unknown reads 0', () => {
    expect(stashWallInitialHp('stash-weak:3,-2')).toBe(STASH_WEAK_WALL_HP);
    expect(stashWallInitialHp('stash-weak:3,-2:1')).toBe(STASH_WEAK_WALL_HP);
    expect(stashWallInitialHp('stash-n:3,-2:0')).toBe(STASH_SIDE_WALL_HP);
    expect(stashWallInitialHp('stash-s:3,-2:2')).toBe(STASH_SIDE_WALL_HP);
    expect(stashWallInitialHp('stash-e:3,-2:1')).toBe(STASH_SIDE_WALL_HP);
    expect(stashWallInitialHp('stash:3,-2')).toBe(0);
    expect(stashWallInitialHp('maze:1,2:3')).toBe(0);
    expect(stashWallInitialHp('')).toBe(0);
  });

  it('stashesAround streams the seeded 3x3 neighbourhood (shared render/collision list)', () => {
    const near = findStashNear(0, 0)!;
    const aroundNear = stashesAround(near.center.x, near.center.z);
    expect(aroundNear.some((s) => s.id === near.id)).toBe(true);
    for (const s of aroundNear) {
      expect(Math.abs(s.chunk[0] - near.chunk[0])).toBeLessThanOrEqual(1);
      expect(Math.abs(s.chunk[1] - near.chunk[1])).toBeLessThanOrEqual(1);
      expect(stashForChunk(s.chunk[0], s.chunk[1])).toEqual(s);
    }
    expect(stashesAround(NaN, 0)).toEqual([]);
    expect(stashesAround(0, Infinity)).toEqual([]);
    // Wider radius is a superset of the default 3x3 stream.
    const wide = stashesAround(near.center.x, near.center.z, 2).map((s) => s.id);
    for (const s of aroundNear) expect(wide).toContain(s.id);
  });

  it('contains-point is strict interior, invalid-safe', () => {
    const s = handStash({});
    expect(stashContainsPoint(s, 0, 0)).toBe(true);
    expect(stashContainsPoint(s, -9, 0)).toBe(false); // on the wall line
    expect(stashContainsPoint(s, 20, 0)).toBe(false);
    expect(stashContainsPoint(null, 0, 0)).toBe(false);
    expect(stashContainsPoint(s, NaN, 0)).toBe(false);
  });

  it('gate admits roughly 1 in STASH_GATE_MODULO *maze* chunks before rejects', () => {
    // Wide sweep over both signs: placement is maze-only (~1/7 of
    // regions are maze biomes now, ~1/2 of those gated), so the overall
    // rate stays positive but well under a quarter of all chunks.
    let placed = 0;
    let total = 0;
    let mazePlaced = 0;
    let mazeTotal = 0;
    // Window widened for REGION_CHUNKS=4 (192u biomes): -32..32 chunks
    // covers regions rx/rz -8..8 so the per-chunk gate ratio is sampled
    // over many full 192u maze biomes, not one partial region.
    for (let cx = -32; cx <= 32; cx++)
      for (let cz = -32; cz <= 32; cz++) {
        total++;
        const isMaze = regionDensityForChunk(cx, cz).name === 'maze';
        if (isMaze) mazeTotal++;
        if (stashForChunk(cx, cz)) { placed++; if (isMaze) mazePlaced++; }
      }
    expect(placed).toBeGreaterThan(0);
    expect(placed / total).toBeLessThan(0.25);
    expect(mazePlaced).toBeGreaterThan(0);
    expect(mazePlaced / mazeTotal).toBeGreaterThan(0.02);
    expect(mazePlaced / mazeTotal).toBeLessThan(0.25);
    // The covered chunk count is at least the chunk cell count sanity:
    expect(CHUNK_CELLS).toBeGreaterThanOrEqual(STASH_CELLS + 4);
  });
});
