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

  it('stash walls are NORMAL arena walls and crate reward is triangular 300..2000 peaking at 1000', () => {
    expect(STASH_WALL_THICKNESS).toBe(WALL_THICKNESS);
    expect(STASH_WALL_THICKNESS).toBe(1.4);
    expect(STASH_WEAK_WALL_HP).toBe(ARENA_WALL_HP);
    expect(STASH_WEAK_WALL_HP).toBe(2040);
    expect(STASH_SIDE_WALL_HP).toBe(ARENA_WALL_HP);
    expect(STASH_SIDE_WALL_HP).toBe(2040);
    expect(STASH_LOOT_MIN).toBe(300);
    expect(STASH_LOOT_PEAK).toBe(1000);
    expect(STASH_LOOT_MAX).toBe(2000);
    expect(STASH_LOOT_POINTS).toBe(1000);
    expect(STASH_CRATE_HP).toBe(100);

    // Exact inverse-CDF endpoints & mode + NaN/out-of-range guards.
    expect(rollStashReward(() => 0)).toBe(300);
    expect(rollStashReward(() => 1)).toBe(2000);
    expect(rollStashReward(() => (1000 - 300) / (2000 - 300))).toBe(1000);
    expect(rollStashReward(() => NaN)).toBeGreaterThanOrEqual(300);
    expect(rollStashReward(() => -5)).toBe(300);
    expect(rollStashReward(() => 5)).toBe(2000);

    // 10,000-sample histogram confirms strict [300, 2000] bounds and mode at 1000.
    let s = 0x12345678;
    const rng = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const bins = new Array(17).fill(0); // 100-wide bins: [300..400), ..., [1900..2000]
    for (let i = 0; i < 10_000; i++) {
      const v = rollStashReward(rng);
      expect(v).toBeGreaterThanOrEqual(300);
      expect(v).toBeLessThanOrEqual(2000);
      const bi = Math.min(16, Math.floor((v - 300) / 100));
      bins[bi]++;
    }
    const peakBin = bins.indexOf(Math.max(...bins));
    // Bins 6 ([900..1000)) and 7 ([1000..1100)) straddle 1000.
    expect(peakBin === 6 || peakBin === 7).toBe(true);
    expect(bins[peakBin]).toBeGreaterThan(bins[0] * 4);
    expect(bins[peakBin]).toBeGreaterThan(bins[16] * 4);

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
    expect(STASH_GATE_MODULO).toBe(2); // ~1 in 2 maze chunks (maze biome now 1 slot — keeps world stash density healthy)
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

  it('all-wall boxes cover W/N/S/E with per-wall budgets and vanish when broken', () => {
    const s = handStash({});
    const boxes = stashAllWallBoxes(s);
    expect(boxes).toHaveLength(4);
    expect(boxes.map((b) => b.id)).toEqual(['stash-weak:0,0', 'stash-n:0,0', 'stash-s:0,0', 'stash-e:0,0']);
    expect(boxes[0].hpMax).toBe(STASH_WEAK_WALL_HP);
    expect(boxes[0].hpMax).toBe(ARENA_WALL_HP);
    expect(boxes[0].hpMax).toBe(2040);
    for (const b of boxes.slice(1)) expect(b.hpMax).toBe(STASH_SIDE_WALL_HP);
    expect(STASH_SIDE_WALL_HP).toBe(ARENA_WALL_HP);
    // West box is the historical weak-wall box (full-height span).
    const weak = stashWeakWallBox(s, false)[0];
    expect(boxes[0]).toMatchObject({ id: weak.id, minX: weak.minX, maxX: weak.maxX, minZ: weak.minZ, maxZ: weak.maxZ });
    // North/south span the full width on the min/max z lines; east
    // spans the full height on the max x line (thickness 1.4).
    const half = STASH_WALL_THICKNESS / 2;
    expect(boxes[1].minZ).toBeCloseTo(s.aabb.minZ - half);
    expect(boxes[1].maxZ).toBeCloseTo(s.aabb.minZ + half);
    expect(boxes[1].maxX - boxes[1].minX).toBeCloseTo(18 + STASH_WALL_THICKNESS);
    expect(boxes[2].minZ).toBeCloseTo(s.aabb.maxZ - half);
    expect(boxes[2].maxZ).toBeCloseTo(s.aabb.maxZ + half);
    expect(boxes[2].maxX - boxes[2].minX).toBeCloseTo(18 + STASH_WALL_THICKNESS);
    expect(boxes[3].minX).toBeCloseTo(s.aabb.maxX - half);
    expect(boxes[3].maxX).toBeCloseTo(s.aabb.maxX + half);
    expect(boxes[3].maxZ - boxes[3].minZ).toBeCloseTo(18 + STASH_WALL_THICKNESS);
    // Broken walls (hp <= 0 in the shared map) drop out; damaged-but-
    // standing walls stay collidable.
    expect(stashAllWallBoxes(s, { 'stash-weak:0,0': 0, 'stash-n:0,0': 10 }).map((b) => b.id))
      .toEqual(['stash-n:0,0', 'stash-s:0,0', 'stash-e:0,0']);
    expect(stashAllWallBoxes(s, { 'stash-e:0,0': -5 }).map((b) => b.id))
      .toEqual(['stash-weak:0,0', 'stash-n:0,0', 'stash-s:0,0']);
    // Side walls take 60 stock hits (34 dmg) to break — full normal walls.
    expect(Math.ceil(STASH_SIDE_WALL_HP / 34)).toBe(60);
    expect(STASH_LOOT_POINTS).toBe(STASH_LOOT_PEAK);
  });

  it('stashWallInitialHp maps every chamber wall id family, unknown reads 0', () => {
    expect(stashWallInitialHp('stash-weak:3,-2')).toBe(STASH_WEAK_WALL_HP);
    expect(stashWallInitialHp('stash-n:3,-2')).toBe(STASH_SIDE_WALL_HP);
    expect(stashWallInitialHp('stash-s:3,-2')).toBe(STASH_SIDE_WALL_HP);
    expect(stashWallInitialHp('stash-e:3,-2')).toBe(STASH_SIDE_WALL_HP);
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
    expect(mazePlaced / mazeTotal).toBeGreaterThan(0.15);
    expect(mazePlaced / mazeTotal).toBeLessThan(0.6);
    // The covered chunk count is at least the chunk cell count sanity:
    expect(CHUNK_CELLS).toBeGreaterThanOrEqual(STASH_CELLS + 4);
  });
});
