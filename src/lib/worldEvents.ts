// World events (Lane 14 `world-events`, post-MVP queue): seeded,
// deterministic event placements shared by every peer with zero state.
// First slice (#29956563): the SEALED STASH ROOM — a prefab 18u x 18u
// chamber (3x3 maze cells) whose west wall is a blastable weak wall.
// Placement is a pure function of (WORLD_SEED, chunkX, chunkZ):
//
//  - Gate: only 'maze'-biome chunks (regionDensityForChunk) passing the
//    isMazeStashChunk hash (~1 in STASH_GATE_MODULO maze chunks) admit;
//    maze.ts carves a clean courtyard in exactly those chunks, so the
//    chamber never carries a stray maze wall.
//  - Spawn safety: the chamber AABB must clear the spawn disc
//    (SPAWN_CLEAR_RADIUS + margin) so the sandbox pen / spawn plaza
//    the other lanes own are never overlapped.
//  - Clearance: NO emitted maze wall of that chunk may intersect the
//    chamber AABB (expanded by 1u). The maze generator emits sparse
//    slabs (WALL_MIN_GAP 16u), so a qualifying chunk is found after
//    scanning a handful of chunks — and the guarantee matters: a maze
//    slab crossing the weak wall's footprint would stay standing
//    after the blast and seal the room forever. Rejecting the chunk
//    (instead of filtering maze walls, which other lanes own) keeps
//    every peer's colliders/radar/shells identical with no shared
//    state: both sides run getChunkWalls + this predicate and agree
//    bit-for-bit.
//
// The chamber ring reuses the sandbox pen's slab renderer/collider
// shape (SandboxWallDef in constants.ts: axis/len/hp + the sandbox
// thickness) so the room reads as part of the same toy world. The
// weak wall carries STASH_WEAK_WALL_HP — exactly 4 stock hits
// (SHELL_DAMAGE 34: 3x34=102 < 120 <= 4x34=136). Damage application
// mirrors sandboxDamageWall's sanitized semantics exactly.
//
// Deliberately NOT in this slice (later L14 slices, one at a time):
// multiplayer sync of weak-wall damage (the wire `wallHit`/`wallDown`
// protocol exists; consumers are a Lane-0/1 wiring slice), the
// rescue-able AI ally (rides the Lane-4 `entity` snapshots), fog
// zones, and any loot effect beyond the crate vanishing on entry.
import { ARENA_WALL_HP, CELL, CHUNK_CELLS, MAZE_STASH_GATE_MODULO, SPAWN_CLEAR_RADIUS, WALL_THICKNESS, WORLD_SEED, getChunkWalls, getChunksAround, isMazeStashChunk, regionDensityForChunk, type WallBox } from './maze';

/** Chamber footprint in maze cells (3x3 cells = 18u x 18u at CELL 6). */
export const STASH_CELLS = 3;
/** Local cell offset of the chamber inside its chunk (cells 2..4 of 8,
 *  centred; the 2-cell inset keeps neighbouring-chunk slabs — max
 *  ~3.7u half-length — from ever reaching the AABB). */
export const STASH_CELL_OFFSET = 2;
/** Wall thickness: IDENTICAL to normal arena walls (1.4u) — stash
 *  walls look, render, and collide exactly like the maze walls around
 *  them (human directive: "make the walls around stashes be normal
 *  walls"). */
export const STASH_WALL_THICKNESS = WALL_THICKNESS;
/** Entry (west) wall hit points: SAME energy as a normal arena wall
 *  (ARENA_WALL_HP = 2040 = 60 stock hits at 34 dmg). The name is kept
 *  for callers, but there is nothing weak about it any more. */
export const STASH_WEAK_WALL_HP = ARENA_WALL_HP;
/** Side-wall (N/S/E) hit points: also ARENA_WALL_HP — every chamber
 *  wall is a full-strength normal wall, breakable from any side. */
export const STASH_SIDE_WALL_HP = ARENA_WALL_HP;
/** Random stash reward bounds (piecewise-uniform distribution:
 *  150..1400, peak/typical value 650). */
export const STASH_LOOT_MIN = 150;
export const STASH_LOOT_MAX = 1400;
export const STASH_LOOT_PEAK = 650;
/** Legacy alias matching the distribution peak (650). */
export const STASH_LOOT_POINTS = STASH_LOOT_PEAK;
/** Destructible stash crate hit points: low health (~3 stock 34-dmg hits
 *  or one solid ram) so breaching the chamber is the main barrier and
 *  breaking the crate awards whoever deals the killing blow. */
export const STASH_CRATE_HP = 100;
/** Half-extent (XZ) of the golden stash crate collider (1.7u x 1.7u). */
export const STASH_CRATE_HALF = 0.85;

/** Sample a random stash reward using a piecewise-uniform distribution
 *  on u in [0, 1] — wide spread, lower average (~665), peak at 650:
 *   - 50% of rolls (u < 0.50):     uniform across [400, 900]
 *   - 30% of rolls (0.50..0.80):   uniform across [150, 400]
 *   - 20% of rolls (u >= 0.80):    uniform across [900, 1400]
 *  Pure & NaN-safe (fallback u=0.25 -> 650) for unit testing. */
export function rollStashReward(rng: () => number = Math.random): number {
  let raw = NaN;
  try { raw = rng(); } catch { raw = NaN; }
  const u = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0.25;
  const value =
    u < 0.5 ? 400 + (u / 0.5) * 500
    : u < 0.8 ? 150 + ((u - 0.5) / 0.3) * 250
    : 900 + ((u - 0.8) / 0.2) * 500;
  return Math.max(STASH_LOOT_MIN, Math.min(STASH_LOOT_MAX, Math.round(value)));
}

/** Deterministic wire/collider id for a chunk's destructible stash crate. */
export function stashCrateId(chunkX: number, chunkZ: number): string {
  return `stash-crate:${chunkX},${chunkZ}`;
}

/** True when `wallId` identifies a destructible stash crate (not a chamber wall). */
export function isStashCrateId(wallId: string): boolean {
  return typeof wallId === 'string' && wallId.startsWith('stash-crate:');
}
/** Maze-chunk gate: hash % STASH_GATE_MODULO === 0 admits the chunk
 *  (~1/11 of 'maze' chunks, before the spawn-disc reject). Kept in
 *  lockstep with maze.ts MAZE_STASH_GATE_MODULO — the courtyard carve
 *  and this gate share the isMazeStashChunk predicate, so they can
 *  never drift apart. */
export const STASH_GATE_MODULO = MAZE_STASH_GATE_MODULO;
/** Extra clearance (world units) around the AABB for the maze-slab
 *  reject + spawn-disc margin. */
export const STASH_CLEARANCE = 1;
export const STASH_SPAWN_MARGIN = 2;

export interface StashRoom {
  /** stable wire/render id: `stash:<chunkX>,<chunkZ>` */
  id: string;
  chunk: [number, number];
  /** chamber centre (world x/z) */
  center: { x: number; z: number };
  aabb: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** west (entry) wall centre — the blastable one */
  weakWall: { id: string; x: number; z: number };
  weakWallHp: number;
}

const stashChunkWalls = (cx: number, cz: number, seed: number): WallBox[] => getChunkWalls(cx, cz, seed);

/** Does this maze wall box intersect the AABB expanded by `pad`? */
function wallIntersects(w: WallBox, a: StashRoom['aabb'], pad: number): boolean {
  return (
    w.position[0] - w.size[0] / 2 < a.maxX + pad &&
    w.position[0] + w.size[0] / 2 > a.minX - pad &&
    w.position[2] - w.size[2] / 2 < a.maxZ + pad &&
    w.position[2] + w.size[2] / 2 > a.minZ - pad
  );
}

/** The stash room for one chunk, or null when the chunk is not a
 *  stash chunk (gate miss / spawn-disc overlap / maze slab inside).
 *  `chunkWalls` lets the renderer pass MazeField's already-streamed
 *  walls instead of recomputing the chunk; the default computes the
 *  identical list via getChunkWalls. Pure in its inputs. */
export function stashForChunk(
  chunkX: number,
  chunkZ: number,
  seed = WORLD_SEED,
  chunkWalls?: readonly WallBox[],
): StashRoom | null {
  if (!Number.isFinite(chunkX) || !Number.isFinite(chunkZ)) return null;
  // Stashes live ONLY inside the maze biome: the region gate plus the
  // shared hash gate (isMazeStashChunk — the same predicate maze.ts
  // uses to carve the stash courtyard, so stray maze walls never
  // overlap the chamber).
  if (regionDensityForChunk(chunkX, chunkZ, seed).name !== 'maze') return null;
  if (!isMazeStashChunk(chunkX, chunkZ, seed)) return null;
  const base = CELL * STASH_CELL_OFFSET;
  const span = CELL * STASH_CELLS;
  const aabb = {
    minX: chunkX * CHUNK_CELLS * CELL + base,
    minZ: chunkZ * CHUNK_CELLS * CELL + base,
    maxX: chunkX * CHUNK_CELLS * CELL + base + span,
    maxZ: chunkZ * CHUNK_CELLS * CELL + base + span,
  };
  // Spawn-disc safety: closest AABB point to origin must clear the disc.
  const nearX = Math.max(aabb.minX, Math.min(0, aabb.maxX));
  const nearZ = Math.max(aabb.minZ, Math.min(0, aabb.maxZ));
  const clearR = SPAWN_CLEAR_RADIUS + STASH_SPAWN_MARGIN;
  if (nearX * nearX + nearZ * nearZ < clearR * clearR) return null;
  const walls = chunkWalls ?? stashChunkWalls(chunkX, chunkZ, seed);
  for (const w of walls) {
    if (wallIntersects(w, aabb, STASH_CLEARANCE)) return null;
  }
  const center = { x: (aabb.minX + aabb.maxX) / 2, z: (aabb.minZ + aabb.maxZ) / 2 };
  return {
    id: `stash:${chunkX},${chunkZ}`,
    chunk: [chunkX, chunkZ],
    center,
    aabb,
    weakWall: { id: `stash-weak:${chunkX},${chunkZ}`, x: aabb.minX, z: center.z },
    weakWallHp: STASH_WEAK_WALL_HP,
  };
}

/** Scan caches: findStashNear is called from render/probe paths;
//  the underlying pure predicate never changes for a given seed. */
const stashCache = new Map<string, StashRoom | null>();
function cachedStash(cx: number, cz: number, seed: number): StashRoom | null {
  const key = `${seed}:${cx},${cz}`;
  if (!stashCache.has(key)) {
    if (stashCache.size > 512) stashCache.clear();
    stashCache.set(key, stashForChunk(cx, cz, seed));
  }
  return stashCache.get(key) ?? null;
}

/** Nearest stash chunk to a world position, scanning expanding
 *  Chebyshev rings of chunks around the position's chunk (within a
 *  ring: nearest centre first, then cx, then cz — a total order, so
 *  every peer scans identically). Returns null when no stash exists
 *  within `maxRing` chunks. Used for the diagnostic target probe;
 *  rendering itself only draws stashes in streamed chunks. */
export function findStashNear(x: number, z: number, seed = WORLD_SEED, maxRing = 8): StashRoom | null {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !(maxRing >= 0)) return null;
  const pcx = Math.floor(x / (CHUNK_CELLS * CELL));
  const pcz = Math.floor(z / (CHUNK_CELLS * CELL));
  for (let ring = 0; ring <= Math.floor(maxRing); ring++) {
    const hits: { stash: StashRoom; d2: number }[] = [];
    for (let dz = -ring; dz <= ring; dz++)
      for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        const s = cachedStash(pcx + dx, pcz + dz, seed);
        if (!s) continue;
        const ddx = s.center.x - x;
        const ddz = s.center.z - z;
        hits.push({ stash: s, d2: ddx * ddx + ddz * ddz });
      }
    if (hits.length) {
      hits.sort((a, b) =>
        a.d2 - b.d2 || a.stash.chunk[0] - b.stash.chunk[0] || a.stash.chunk[1] - b.stash.chunk[1],
      );
      return hits[0].stash;
    }
  }
  return null;
}

/** Shell-hit box (XZ + stable id) for the weak wall — the same shape
 *  Shells competes sandbox pen walls with. Empty when `opened`. */
export function stashWeakWallBox(stash: StashRoom, opened: boolean): { id: string; minX: number; maxX: number; minZ: number; maxZ: number }[] {
  if (opened) return [];
  const half = STASH_WALL_THICKNESS / 2;
  const len = stash.aabb.maxZ - stash.aabb.minZ + STASH_WALL_THICKNESS;
  return [{
    id: stash.weakWall.id,
    minX: stash.weakWall.x - half,
    maxX: stash.weakWall.x + half,
    minZ: stash.weakWall.z - len / 2,
    maxZ: stash.weakWall.z + len / 2,
  }];
}

/** Shell-hit & render boxes for ALL intact 1-cell (6u) sections around a
 *  stash chamber (STASH_CELLS=3 sections per side = 12 sections total).
 *  Each section matches normal arena maze walls in thickness (1.4u),
 *  energy (ARENA_WALL_HP = 2040), and per-section damage so shooting one
 *  spot scars and breaches ONLY that 6u section — never the entire 18u
 *  side. N/S outer corners extend by half-thickness to seal corners; E/W
 *  end sections stop flush at minZ+half / maxZ-half so zero boxes overlap.
 *  A section is skipped once its hp in `wallHp` is <= 0 (or if the legacy
 *  whole-side id without `:i` is <= 0). */
export function stashAllWallBoxes(
  stash: StashRoom,
  wallHp?: Readonly<Record<string, number>>,
): { id: string; minX: number; maxX: number; minZ: number; maxZ: number; hpMax: number }[] {
  const half = STASH_WALL_THICKNESS / 2;
  const [chunkX, chunkZ] = stash.chunk;
  const all: { id: string; sideId: string; minX: number; maxX: number; minZ: number; maxZ: number; hpMax: number }[] = [];

  for (let i = 0; i < STASH_CELLS; i++) {
    const xFrom = stash.aabb.minX + i * CELL;
    const xTo = xFrom + CELL;
    const xStart = i === 0 ? xFrom - half : xFrom;
    const xEnd = i === STASH_CELLS - 1 ? xTo + half : xTo;

    const zFrom = stash.aabb.minZ + i * CELL;
    const zTo = zFrom + CELL;
    const zStart = i === 0 ? zFrom + half : zFrom;
    const zEnd = i === STASH_CELLS - 1 ? zTo - half : zTo;

    // West side (3 sections, keeping `stash-weak:` prefix for compat)
    all.push({
      id: `${stash.weakWall.id}:${i}`,
      sideId: stash.weakWall.id,
      minX: stash.weakWall.x - half,
      maxX: stash.weakWall.x + half,
      minZ: zStart,
      maxZ: zEnd,
      hpMax: stash.weakWallHp,
    });
    // North side (3 sections)
    all.push({
      id: `stash-n:${chunkX},${chunkZ}:${i}`,
      sideId: `stash-n:${chunkX},${chunkZ}`,
      minX: xStart,
      maxX: xEnd,
      minZ: stash.aabb.minZ - half,
      maxZ: stash.aabb.minZ + half,
      hpMax: STASH_SIDE_WALL_HP,
    });
    // South side (3 sections)
    all.push({
      id: `stash-s:${chunkX},${chunkZ}:${i}`,
      sideId: `stash-s:${chunkX},${chunkZ}`,
      minX: xStart,
      maxX: xEnd,
      minZ: stash.aabb.maxZ - half,
      maxZ: stash.aabb.maxZ + half,
      hpMax: STASH_SIDE_WALL_HP,
    });
    // East side (3 sections)
    all.push({
      id: `stash-e:${chunkX},${chunkZ}:${i}`,
      sideId: `stash-e:${chunkX},${chunkZ}`,
      minX: stash.aabb.maxX - half,
      maxX: stash.aabb.maxX + half,
      minZ: zStart,
      maxZ: zEnd,
      hpMax: STASH_SIDE_WALL_HP,
    });
  }

  return all
    .filter((b) => {
      const hp = wallHp?.[b.id];
      const legacySideHp = wallHp?.[b.sideId];
      if (legacySideHp !== undefined && legacySideHp <= 0) return false;
      return hp === undefined || hp > 0;
    })
    .map(({ id, minX, maxX, minZ, maxZ, hpMax }) => ({ id, minX, maxX, minZ, maxZ, hpMax }));
}

/** Collider / shell-hit box for a stash's destructible loot crate.
 *  Returns null once the crate's HP in `wallHp` has reached <= 0. */
export function stashCrateBox(
  stash: StashRoom,
  wallHp?: Readonly<Record<string, number>>,
): { id: string; minX: number; maxX: number; minZ: number; maxZ: number; hpMax: number } | null {
  const id = stashCrateId(stash.chunk[0], stash.chunk[1]);
  const hp = wallHp?.[id];
  if (hp !== undefined && hp <= 0) return null;
  return {
    id,
    minX: stash.center.x - STASH_CRATE_HALF,
    maxX: stash.center.x + STASH_CRATE_HALF,
    minZ: stash.center.z - STASH_CRATE_HALF,
    maxZ: stash.center.z + STASH_CRATE_HALF,
    hpMax: STASH_CRATE_HP,
  };
}

/** Pristine hp for any stash wall or crate id (`stash-crate:` ->
 *  STASH_CRATE_HP, `stash-weak:` / `stash-n:/stash-s:/stash-e:` ->
 *  normal ARENA_WALL_HP). Unknown ids read 0 (never damageable). */
export function stashWallInitialHp(wallId: string): number {
  if (isStashCrateId(wallId)) return STASH_CRATE_HP;
  if (wallId.startsWith('stash-weak:')) return STASH_WEAK_WALL_HP;
  if (wallId.startsWith('stash-n:') || wallId.startsWith('stash-s:') || wallId.startsWith('stash-e:')) {
    return STASH_SIDE_WALL_HP;
  }
  return 0;
}

/** Every stash room in the chunks streamed around a world position
 *  (the same 3x3 block MazeField/WorldEvents draw by default).
 *  WorldEvents and GameScene share this exact list so the rendered
 *  chamber walls and the shell-collision boxes can never drift. */
export function stashesAround(x: number, z: number, radius = 1): StashRoom[] {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return [];
  const out: StashRoom[] = [];
  for (const [cx, cz] of getChunksAround(x, z, radius)) {
    const s = stashForChunk(cx, cz, undefined, getChunkWalls(cx, cz));
    if (s) out.push(s);
  }
  return out;
}

/** Apply one wall hit to weak-wall hp (floored at 0). Sanitized
 *  exactly like sandboxDamageWall: non-finite hp reads as 0,
 *  non-positive/non-finite damage deals nothing. */
export function damageStashWall(hpLeft: number, damage: number): number {
  const hp = Number.isFinite(hpLeft) ? hpLeft : 0;
  const dmg = Number.isFinite(damage) && damage > 0 ? damage : 0;
  return Math.max(0, hp - dmg);
}

/** Hits to break the weak wall with the given per-hit damage. */
export function stashWallHitsToBreak(damage: number): number {
  return Number.isFinite(damage) && damage > 0 ? Math.ceil(STASH_WEAK_WALL_HP / damage) : Infinity;
}

/** Is a world point inside the chamber AABB (walls are ON the bounds,
 *  so the interior is strict)? Invalid stash/point reads false. */
export function stashContainsPoint(stash: StashRoom | null, x: number, z: number): boolean {
  if (!stash || !Number.isFinite(x) || !Number.isFinite(z)) return false;
  return x > stash.aabb.minX && x < stash.aabb.maxX && z > stash.aabb.minZ && z < stash.aabb.maxZ;
}
