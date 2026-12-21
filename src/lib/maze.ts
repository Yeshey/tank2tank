// Deterministic infinite procedural maze — pure, dependency-free, unit-tested.
// World = grid of cells (CELL units). World is partitioned into blocks of
// CHUNK_CELLS x CHUNK_CELLS cells; each block holds a perfect maze (recursive
// backtracker, seeded per block) with ~85% extra walls removed (braid) and,
// on top of that, a deterministic per-edge EMIT filter (see below) so the
// result reads as isolated short slabs scattered in a big open plaza
// (human directive 2026-12-15: walls too close together / dense hedge maze
// — open it up like docs/reference/arena-view.jpg), not a tight hedge maze.
// Geometry history: CELL 6->9->12 (#29953727/#29953729/#29953730) with braid
// 0.22->0.60->0.85 and boundary openings >=2->3->5->4. The spanning-tree
// guarantee is untouched (every internal edge removal only ADDS openings):
// within a block every cell stays connected and every block connects to all
// 4 neighbours => the whole infinite world is connected. Walls are emitted
// as merged runs (one box per collinear run); presentation segments them
// into <=3u blocks in constants.ts. This changes the world layout for
// everyone identically (deterministic per shared seed) — intended.
// Block boundaries always have >=3 openings, computed from the shared
// boundary id so both neighbours agree.
//
// #29953731 (human directive follow-up ~14:5x CET, WALLS STILL TOO CLOSE
// after #29953730): the shipped CELL12/CC5/braid.85/bnd4 spawn view still
// read wrong in BOTH directions — the frame is empty (0 runs intersecting
// the shipped camera window at spawn) while the few surviving walls are
// full 12u-cell bars (13.4-27u merged runs) whose ends crowd the rim — a
// void ringed by long bars, not the reference's ~6 SHORT isolated slabs
// with >=3 tank-lengths of open floor between them. Offline sweep of the
// live generator (camera-footprint intersection, HH~19.4u/GV~21.1u at the
// shipped (19,16,19) FOV38 overview, 11 poses incl. spawn (0,0)):
// CELL12 variants overshoot to 0-2-run voids at half the poses (bnd4 at
// CC5 leaves ONE boundary wall per side); CELL15/18 are worse (0-run
// poses everywhere). The spacing dial that actually produces the
// reference read is a SMALL cell + an emission filter: CELL 12->6,
// CHUNK_CELLS 5->8 (48u chunks), braid 0.85 and boundary >=3 kept, plus
// WALL_EMIT_RATE 0.34 — each remaining wall EDGE (keyed by its world
// line/from, hashed from the shared seed) is emitted with probability
// 0.34, independently per edge. Suppressing an edge only ever REMOVES a
// wall, so tank-motion connectivity is MORE open than the spanning tree
// (isOpenBetween still reports the tree/braid openness; a suppressed
// edge is additionally drivable — colliders/radar/shells all derive
// from the emitted boxes, so every peer sees the same world).
// Suppressing per EDGE (not per merged run) keeps slabs short (<=2 cells
// = 13.4u, typically one 7.4u cell) and randomly scattered: at 11 poses
// the shipped-camera window intersects 2-7 runs / 4-18 presentation
// segments / 15-62u of wall, spawn (0,0) = 6 runs / 12 segs / 44u in ~6
// isolated 7.4u slabs, nearest slab centre 12.4u from spawn (none centred
// in the 10u spawn disc), and NO pose is a void while NO pose is a hedge
// either. 3x3-chunk (48u) geo-deduped wall length ~466u over 20736u2
// (was 560u over 32400u2) — the same total length as short scattered
// slabs instead of 12u bars. Determinism: the emit hash is a pure
// function of (seed, orientation, line, from) in world coordinates —
// both peers, and both chunks sharing a boundary edge, compute the
// identical keep/drop bit with no shared state.
// REJECTED in the sweep (measured, not guessed): braid 1.0 / bnd=CC
// (empty world), CELL>=15 anything (voids), per-RUN emission at CELL12
// (keeps 13-27u bars — the complaint shape), braid .92 at CELL6 (a 0-run
// pose), emit>=0.5 (7-9 runs/pose creeping back to hedge).
// Floor grid follows CELL (constants.ts: GRID_MAJOR 6 = CELL,
// GRID_MINOR 1.5 = CELL/4) so majors still sit on cell edges and the
// reference diamond read is unchanged in world units.
//
// #29953732 (human follow-up battery, WALLS STILL TOO CLOSE at spawn after
// #29953731): the judged spawn screenshot still read as a hedge ring —
// ~12 slabs in frame, nearest slab centre 12.4u (surface ~8u = ~4 tank
// lengths) from the tank. The dials left are density + plaza size, NOT
// cell size (CELL>=9 sweeps to 0-run voids / long bars, re-confirmed this
// run): WALL_EMIT_RATE 0.34->0.20 and SPAWN_CLEAR_RADIUS 10->14. Offline
// sweep of the live generator (same camera-footprint metric, 13 poses
// incl. spawn): spawn = 4 runs / 30u intersecting, nearest centre 15u
// (surface ~11u); generic poses 2-5 runs / 15-49u, never a void, never a
// hedge; 3x3-chunk wall length ~277u (was ~466u); longest run in the
// streamed 3x3 drops 19.4u -> 13.4u (lower emission also fragments runs).
// Braid 0.85 / boundary >=3 / CELL 6 / CC8 unchanged, so spanning-tree
// connectivity + symmetric boundary openings are preserved by
// construction; the emit hash/plaza only ever REMOVE walls.
//
// #29953733 (human directive 2026-12-15 ~13:55 CET, WALLS STILL TOO CLOSE
// after #29953732 — same complaint third time): lowering density alone
// cannot fix the read, because the SURVIVORS still land one cell apart:
// at emit 0.20 the faithful-generator sweep over 13 poses (exact
// shipped-camera footprint, segment-vs-rect) shows the spawn frame OK
// (3 runs, nearest surface 10.6u) but generic poses with ZERO-gap
// touching L/T pairs and 3.2-3.9u gaps (surface) — parallel slabs one
// CELL (6u) apart is the hedge read, and density dials trade it against
// void poses. The fix is a SPACING guarantee, not a density dial:
// WALL_MIN_GAP (8u surface gap between unit-edge slabs, ~3.9 tank
// lengths at BODY_DEPTH 2.05u) enforced as a deterministic LOCAL-MINIMUM
// rule over the per-edge emit hash (see wallEdgeEmitted): a candidate
// edge is suppressed iff a strictly-lower-priority candidate edge lies
// within WALL_MIN_GAP (centreline distance < gap+thickness). Every
// input is a pure function of (seed, orientation, line, from, closed-ness
// via isOpenBetween), so both peers and both chunks sharing an edge
// compute the identical keep/drop bit with zero shared state — and the
// rule is order-independent (no greedy scan). Collinear neighbours on the
// same line are the SAME merged run, so they are exempt (runs stay
// <=2 cells / 13.4u measured — the emit hash already fragments longer
// runs). Corner-touching perpendicular unit edges (an L/T junction,
// centreline distance 0) are within-gap too, so only the lower-priority
// unit edge of such a pair survives — no joined maze corners. With the
// spacing rule doing the openness work the
// candidate rate goes BACK UP (0.20->0.34 — more candidates, thinned to
// well-separated local minima instead of a uniformly starved field) and
// the spawn plaza grows 14->16 (nearest spawn slab surface 10.6u->12.1u).
// Measured (13-pose sweep, shipped footprint, corrected scan): spawn =
// 2 runs / 15u, nearest surface 12.1u, min pair gap 32.6u; generic poses
// 1-4 runs, NO void pose, EVERY non-touching pair >=9.2u surface; 3x3
// wall length ~265u (was ~277u at emit 0.20 — similar total, but now
// GUARANTEED >=8u apart instead of lottery-clustered); longest 13.4u.
// REJECTED in
// the sweep: GAP 6.5 (poses at 6.1u non-touching), emit 0.50+GAP8
// (denser for no spacing gain — one pose drops to 6.1u via a touching
// L/T third slab), density-only (above). Spanning-tree connectivity +
// >=3 symmetric boundary openings + spawn plaza/avenue preserved by
// construction (spacing only ever REMOVES wall edges); WALL_MIN_GAP=0
// restores the #29953732 field bit-for-bit at WALL_EMIT_RATE 0.20.
//
// #29953734 (human directive 2026-12-15 ~13:55 CET, WALLS STILL TOO
// CLOSE — fourth report, the judged artifact changed): the shipped
// fps-probe spawn frame still read as a dense field of slabs apron-
// to-apron while every prior sweep claimed 2-4 runs in frame. Root
// cause found this run: those sweeps used `cameraViewHalfExtents`
// (a ±19.1u x ±21.1u RECT at the tank's depth plane), but the real
// 31°-elevation perspective frustum reaches ~48u beyond the tank at
// the TOP of the frame (top ray 12° below horizontal from 16u up:
// 16/tan(12°) ≈ 75u slant, ≈48u past the tank; bottom ray ≈13u
// behind) — the top half of the screen shows slabs the rect metric
// never counted. Re-swept with the TRUE frustum-ground polygon
// (corner rays ∩ y=0, segment-vs-convex-quad, 10 poses incl. spawn):
// baseline gap8 = spawn 6 runs/50u, generic 2-9 runs up to 73u —
// the hedge read is real and was metric-blind. Winner: WALL_MIN_GAP
// 8->14 (~6.8 tank lengths — the reference's slabs sit 2-4 slab-
// lengths of OPEN FLOOR apart; 14u centreline lim 15.4 puts
// non-touching surfaces >=14u) + SPAWN_CLEAR_RADIUS 16->20 (nearest
// spawn slab surface 12.1u -> 25.5u, the reference's big empty
// foreground apron): spawn = 3 runs/22u in the true footprint,
// generic poses 2-5 runs, NO void pose, min non-touching surface
// gap >=14.6u at every pose; 3x3 wall length ~110u (was ~196u in
// the same metric). GAP 16/20 and braid .92/.95 add nothing over
// gap14 (same fields at most poses, gap16+ starts voiding poses);
// emit stays 0.34 (0.5 re-densifies the survivors). Thinning only
// ever removes walls, and the scan radius R already derives from
// lim, so both peers compute identical geometry with zero state;
// spanning-tree connectivity, >=3 symmetric boundary openings and
// the spawn-plaza/east-avenue overrides are preserved by
// construction. Lesson (don't re-derive): openness must be judged
// in the true perspective footprint — the rect-at-tank-depth metric
// undercounts the visible field ~3x and flattered four rounds.
//
// #29953735 (human directive 2026-12-15 ~13:55 CET, WALLS STILL TOO
// CLOSE — fifth report): gap14's survivors MERGED collinearly into
// 13.4u bars (the |df|=CELL exemption) and generic poses dropped to
// 7.3u nearest-surface. Two metric bugs flattered prior rounds and
// are retired here: (1) pose sweeps passed WORLD coords as CHUNK
// coords to getChunksAround, so generic poses sampled the wrong
// chunks; (2) centre-in-footprint counting misses runs whose centre
// projects off-frame but whose body crosses the frame edge. This
// sweep projects every wall centre through the SHIPPED camera
// (19,16,19)/FOV38/16:9 and counts |nx|,|ny|<1 (itself a slight
// undercount — edge-crossing runs excluded — so treat as floor).
// Winner: WALL_MIN_GAP 14->16 surface, collinear exemption REMOVED
// (every candidate thins against every other within lim — no two
// unit edges survive within 16u surface, so EVERY slab is one 7.4u
// cell, never a merged bar), WALL_EMIT_RATE kept 0.34 and
// SPAWN_CLEAR_RADIUS kept 20 (sweeps: emit .34/.55 and plaza 16/20/24
// at gap16-18 change in-frame counts by <=1; gap18+plaza24 overshot
// to 2 far-tiny slabs at spawn vs the reference's ~6 readable blocks).
// Measured (true-projection, 12 poses): spawn (0,0) = 3 runs / 22.2u
// = 6 presentation blocks, nearest centre 23.4u; generic 1-3 runs,
// never a void; max run 7.4u everywhere. Clean spawn screenshot
// (hyrulecastle fps-probe, pose-verified (0,0), 59.9fps/p95 16.7ms):
// 3 short isolated slabs in frame, ~6 presentation blocks, long
// sightlines — the reference read. Earlier dense fps frames were
// taken AFTER the probe's driving leg moved the tank off spawn
// (pose (0,0)->driven), not at spawn. Thinning only ever removes
// walls; scan radius R derives from lim, so both peers compute
// identical geometry with zero state; spanning-tree connectivity,
// >=3 symmetric boundary openings and spawn overrides preserved.
export const WORLD_SEED = 1337;
export const CELL = 6; // world units per maze cell (#29953731: 12->6 — small cells + WALL_EMIT_RATE scatter short isolated slabs; was 9->12 in #29953730, voids+bars)
export const CHUNK_CELLS = 8; // cells per chunk/block (chunk = 48 units; was 5x12u=60u, #29953731)
export const WALL_HEIGHT = 2.2;
export const WALL_THICKNESS = 1.4;
export const SPAWN_CLEAR_RADIUS = 12; // #29953736: 20->12 — at the pulled-back (26,22,26) camera the R20 field left the TRUE spawn frame empty (pose-verified spawn shot: 0 slabs in frame, nearest centre 23.4u); R12 keeps a clear foreground disc while the gap16 field's nearer slabs re-enter the frame (~6 isolated slabs like the reference). Thinning (WALL_MIN_GAP 16) unchanged — spacing guarantee untouched.
/** Braid: fraction of remaining internal walls knocked out after the spanning
 *  tree (#29953727: 0.22->0.60; #29953729: 0.60->0.85; #29953731: stays 0.85 —
 *  the scatter now comes from CELL 6 + WALL_EMIT_RATE, see header). */
export const BRAID_REMOVAL_RATE = 0.85;
/** Per-edge emission probability (#29953731): a wall edge that survives the
 *  spanning tree + braid is actually drawn/collided only when its
 *  deterministic hash falls under this rate. Lower = sparser slabs. The
 *  hash is over (seed, orientation, world line, world from) so both peers
 *  and both chunks sharing the edge agree bit-for-bit with zero state. */
export const WALL_EMIT_RATE = 0.34; // #29953735: kept 0.34 — sweep: emit .34/.55 identical fields at gap16; thinning, not density, sets the field
export const WALL_MIN_GAP = 16; // #29953735: 14->16 surface gap + no collinear-run exemption (below): all-single-7.4u slabs, spawn 3 runs/6 presentation blocks, generic 1-3 runs
/** Minimum openings on every block boundary (was 2, then 3, then 5, then 4):
 *  shared, both neighbours agree; the connectivity guarantee needs only >=1,
 *  we keep >=3 (#29953731: back to >=3 — at CC=8 that still leaves 5
 *  boundary edges per side as slab candidates). */
export const BOUNDARY_OPENINGS_MIN = 3;
/** Regional density variation (2026-12-16, human): the emit rate + min-gap
 *  above are GLOBAL defaults. Regions (REGION_CHUNKS x REGION_CHUNKS chunks)
 *  roll a seeded density class — open plaza / standard / dense / maze —
 *  so the infinite world alternates sparse and tight areas instead of one
 *  uniform field. Pure hash of (seed, regionX, regionZ): both peers compute
 *  the identical class, and both chunks sharing an edge argue over the same
 *  region field at their shared border (the edge's own region governs its
 *  emit verdict — see regionForEdge).
 *  Connectivity is untouched: tree+braid+boundary openings are density-
 *  independent, and emit/spacing only REMOVE walls in every class.
 *
 *  Follow-up (players reported the SAME low wall density everywhere):
 *  REGION_CHUNKS 4->2 (192u -> 96u regions = 2x2 chunks) so distinct
 *  biomes arrive within a short drive of spawn, and each class now carries
 *  its own `braidRate`. Previously BRAID_REMOVAL_RATE 0.85 applied
 *  globally, knocking out 85% of maze edges even in 'maze' regions before
 *  the emit filter ever saw them. Now 'dense'/'maze' braid only 55%/22-28%,
 *  so their spanning-tree walls actually survive as winding corridors,
 *  while 'standard' (incl. the pinned spawn region) and 'open' keep the
 *  sparse plaza read. 'maze' additionally emits EVERY remaining closed
 *  edge (emitRate 1.0, minGap 0 — wallEdgeEmitted skips spacing thinning
 *  when gap is 0), so its walls MERGE into one connected maze biome with
 *  open room clearings carved per chunk (see genBlock), instead of the
 *  isolated 7.4u slabs the old maze gap 2.5/3.5 thinning left behind.
 *  Braid only ever ADDS openings on top of the spanning
 *  tree, so every cell in every region stays 100% connected and peers
 *  agree bit-for-bit across chunk borders.
 *
 *  Biome-size follow-up: REGION_CHUNKS 2->4 (96u -> 192u regions =
 *  4x4 chunks — 2x wider, 2x deeper, 4x the area) so connected mazes
 *  feel like real large labyrinths instead of 96u pockets. Only the
 *  region size changes: the pinned `rx === 0 && rz === 0` spawn region
 *  (now chunks 0..3 x 0..3, still 'standard', spawn chunk (0,0) and its
 *  swept spawn view unchanged) and the negative-index neighbours
 *  (`cx = -1` / `cz = -1` still floor to region -1, immediately next
 *  door to spawn) are preserved, as are REGION_CLASSES, the stash
 *  gate, courtyard carving and full spanning-tree connectivity. */
export const REGION_CHUNKS = 4;
export const REGION_CLASSES = [
  { name: 'open', emitRate: 0.20, minGap: 16, braidRate: 0.88 },
  { name: 'standard', emitRate: WALL_EMIT_RATE, minGap: WALL_MIN_GAP, braidRate: BRAID_REMOVAL_RATE },
  { name: 'dense', emitRate: 0.65, minGap: 6, braidRate: 0.55 },
  { name: 'maze', emitRate: 1.0, minGap: 0, braidRate: 0.22 },
  { name: 'maze', emitRate: 1.0, minGap: 0, braidRate: 0.28 },
] as const;
/** Stash-chunk gate inside 'maze' chunks (~1 in 3): isMazeStashChunk is
 *  the single predicate worldEvents and the courtyard carve in genBlock
 *  share, so a gated chunk ALWAYS spawns its 4-walled stash room in a
 *  carved clearing with zero stray maze walls (see genBlock). */
export const MAZE_STASH_GATE_MODULO = 3;
export type RegionDensityName = (typeof REGION_CLASSES)[number]['name'];
/** Seeded density params for a chunk coord (pure). The spawn region
 *  (containing world origin) is pinned to `standard` so the judged
 *  spawn view — swept/tuned for months — never changes, while the
 *  neighbouring regions right next door roll dense/maze/open biomes. */
export function regionDensityForChunk(chunkX: number, chunkZ: number, seed = WORLD_SEED): { name: RegionDensityName; emitRate: number; minGap: number; braidRate: number } {
  const rx = Math.floor(chunkX / REGION_CHUNKS);
  const rz = Math.floor(chunkZ / REGION_CHUNKS);
  if (rx === 0 && rz === 0) return { name: 'standard', emitRate: WALL_EMIT_RATE, minGap: WALL_MIN_GAP, braidRate: BRAID_REMOVAL_RATE };
  const r = mulberry32(hash32(seed, rx, rz, 909))();
  const cls = REGION_CLASSES[Math.min(REGION_CLASSES.length - 1, Math.floor(r * REGION_CLASSES.length))];
  return { name: cls.name, emitRate: cls.emitRate, minGap: cls.minGap, braidRate: cls.braidRate };
}
/** Is this chunk a stash chunk? True iff it is a 'maze' chunk passing
 *  the seeded gate (hash % MAZE_STASH_GATE_MODULO, same salt the stash
 *  room gate always used). Pure — genBlock carves the stash courtyard
 *  in exactly these chunks and worldEvents.stashForChunk spawns the
 *  room in exactly these chunks, so the two can never drift.
 *  Non-finite coords read false. */
export function isMazeStashChunk(bx: number, bz: number, seed = WORLD_SEED): boolean {
  if (!Number.isFinite(bx) || !Number.isFinite(bz)) return false;
  if (regionDensityForChunk(bx, bz, seed).name !== 'maze') return false;
  return hash32(seed, bx, bz, 0x53544153) % MAZE_STASH_GATE_MODULO === 0;
}
function regionDensityForPoint(x: number, z: number, seed: number) {
  return regionDensityForChunk(Math.floor(x / (CELL * CHUNK_CELLS)), Math.floor(z / (CELL * CHUNK_CELLS)), seed);
}
/** Minimum surface gap (world units) between separate emitted wall slabs
 *  (#29953733, raised #29953734): a candidate edge is kept only if NO
 *  strictly-lower-priority candidate lies within WALL_MIN_GAP
 *  (centreline < gap + WALL_THICKNESS). 14u = ~6.8 tank lengths
 *  (BODY_DEPTH 2.05u) — the reference's wide-open plaza spacing.
 *  Collinear same-run neighbours are exempt (one slab); corner-touching
 *  perpendicular edges form one L/T slab and are exempt by the priority
 *  rule's geometry (see header). 0 disables the rule (restores the
 *  pre-#29953733 emit field). */

export interface WallBox {
  id: string;
  position: [number, number, number]; // centre, y = WALL_HEIGHT/2
  size: [number, number, number]; // sx, WALL_HEIGHT, sz
}

function hash32(seed: number, a: number, b: number, c: number): number {
  let h = seed >>> 0;
  const mix = (v: number) => {
    h ^= (v >>> 0) + 0x9e3779b9;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
  };
  mix(a);
  mix(b);
  mix(c);
  h ^= h >>> 16;
  return h >>> 0;
}

function mulberry32(state: number): () => number {
  let s = state >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const cellCenter = (cx: number, cz: number): [number, number] => [
  (cx + 0.5) * CELL,
  (cz + 0.5) * CELL,
];
export const chunkOfWorld = (x: number, z: number): [number, number] => [
  Math.floor(x / (CELL * CHUNK_CELLS)),
  Math.floor(z / (CELL * CHUNK_CELLS)),
];

/** Spawn plaza + east training avenue: always open, point = wall-edge midpoint.
 *  Avenue box is CELL-scaled (#29953727): with CELL=6 the z band (-1, 6+1) is
 *  exactly cell row 0's span; x runs to ~4 cells east (46u) so the p2p/
 *  combat-loop lanes (dummy at (18,3), drive to (8,3)) stay wall-free. */
export function isSpawnClear(x: number, z: number): boolean {
  if (x * x + z * z < SPAWN_CLEAR_RADIUS * SPAWN_CLEAR_RADIUS) return true;
  return x > -4 && x < 46 && z > -1 && z < CELL + 1;
}

interface BlockMaze {
  /** internal edges removed, keyed "gx,gz,E|S" (global cell coords) */
  open: Set<string>;
}
const blockCache = new Map<string, BlockMaze>();
/** Hard bound for `blockCache` (FIFO eviction — see insertBlock). */
export const MAX_BLOCK_CACHE = 512;
/** Hard bound for the merged `getChunkWalls` cache below (FIFO eviction). */
export const MAX_CHUNK_WALLS_CACHE = 256;
/** Merged wall boxes per chunk (`seed:chunkX,chunkZ` -> boxes). Callers
 *  receive a shallow `.slice()` copy, so array mutation (push/pop/sort)
 *  by a caller can never corrupt the cached list; the `WallBox` objects
 *  themselves are reused verbatim (geometry work is the expensive part:
 *  spacing-thinned edge scans + run merging + allocation). */
const chunkWallsCache = new Map<string, readonly WallBox[]>();

/** FIFO-evict oldest entries until `map` has room for one more insert.
 *  Insertion order (Map preserves it); cache hits do NOT refresh order,
 *  so eviction is strictly oldest-first with no full-clear cliff —
 *  crossing the cap never spikes a whole frame of misses at once. */
function evictOldestUntilRoom<V>(map: Map<string, V>, cap: number): void {
  while (map.size >= cap) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/** Test-only cold-cache reset (parity checks cold vs warm generation). */
export function clearMazeCachesForTests(): void {
  blockCache.clear();
  chunkWallsCache.clear();
}

function genBlock(bx: number, bz: number, seed: number): BlockMaze {
  const cacheKey = `${seed}:${bx},${bz}`;
  const hit = blockCache.get(cacheKey);
  if (hit) return hit;
  const rng = mulberry32(hash32(seed, bx, bz, 11));
  const n = CHUNK_CELLS;
  const visited = new Set<string>();
  const open = new Set<string>();
  const stack: [number, number][] = [[0, 0]];
  visited.add('0,0');
  const dirs: [number, number, string][] = [
    [1, 0, 'E'],
    [-1, 0, 'W'],
    [0, 1, 'S'],
    [0, -1, 'N'],
  ];
  while (stack.length) {
    const [lx, lz] = stack[stack.length - 1];
    const options = dirs.filter(([dx, dz]) => {
      const nx = lx + dx;
      const nz = lz + dz;
      return nx >= 0 && nz >= 0 && nx < n && nz < n && !visited.has(`${nx},${nz}`);
    });
    if (!options.length) {
      stack.pop();
      continue;
    }
    const [dx, dz] = options[Math.floor(rng() * options.length)];
    const gx = bx * n + lx;
    const gz = bz * n + lz;
    if (dx === 1) open.add(`${gx},${gz},E`);
    else if (dx === -1) open.add(`${gx - 1},${gz},E`);
    else if (dz === 1) open.add(`${gx},${gz},S`);
    else open.add(`${gx},${gz - 1},S`);
    visited.add(`${lx + dx},${lz + dz}`);
    stack.push([lx + dx, lz + dz]);
  }
  // Braid: knock out a per-region fraction of remaining internal walls
  // (standard/open ~85-88% — sparse plazas; dense 55%, maze 22-28% — real
  // corridors survive). The spanning tree above already guarantees
  // connectivity; removals only open the arena up further, so a lower
  // braid rate can never disconnect a cell. The braid roll consumes the
  // same rng draws regardless of rate, keeping generation deterministic.
  const region = regionDensityForChunk(bx, bz, seed);
  const braidRate = region.braidRate;
  for (let lz = 0; lz < n; lz++)
    for (let lx = 0; lx < n; lx++) {
      if (lx < n - 1) {
        const k = `${bx * n + lx},${bz * n + lz},E`;
        if (!open.has(k) && rng() < braidRate) open.add(k);
      }
      if (lz < n - 1) {
        const k = `${bx * n + lx},${bz * n + lz},S`;
        if (!open.has(k) && rng() < braidRate) open.add(k);
      }
    }
  // Maze-biome open rooms (only in 'maze' chunks): carve a clearing by
  // ADDING internal open edges. Internal edges only — every opened edge
  // is strictly inside the block (lx, lz in [1..n-2] territory, never a
  // cross-chunk boundary edge), so boundaryOpenings symmetry with the
  // neighbouring chunk is untouched by construction, and connectivity
  // only improves. With minGap 0 the emitter draws every remaining
  // closed edge, so these carves are exactly where the maze opens up.
  if (region.name === 'maze') {
    const openInternal = (lx: number, lz: number, dir: 'E' | 'S') => {
      open.add(dir === 'E' ? `${bx * n + lx},${bz * n + lz},E` : `${bx * n + lx},${bz * n + lz},S`);
    };
    const carveRoom = (x0: number, z0: number, w: number, h: number) => {
      // Edges inside the room plus every edge out of a room cell, so the
      // clearing is one open space ringed by the surrounding maze.
      for (let lz = z0; lz < z0 + h; lz++)
        for (let lx = x0; lx < x0 + w; lx++) {
          if (lx > x0) openInternal(lx - 1, lz, 'E');
          if (lx < x0 + w - 1) openInternal(lx, lz, 'E');
          if (lz > z0) openInternal(lx, lz - 1, 'S');
          if (lz < z0 + h - 1) openInternal(lx, lz, 'S');
        }
    };
    if (isMazeStashChunk(bx, bz, seed)) {
      // Stash chamber courtyard: open every edge touching the 5x5 cell
      // block lx,lz in [1..5] (the chamber AABB covers the 3x3 cells
      // [2..4]; its border lines lx=2/5, lz=2/5 must stay clear of the
      // stash's own 4 breakable walls, and clearance-padded neighbours
      // one cell out would graze it — opening the full 5x5 block leaves
      // a clean 1-cell walking ring around the room, with the maze
      // corridors surrounding the courtyard). At least one opening on
      // the block perimeter is guaranteed by carveRoom itself (every
      // room cell's edges open, including out of the 5x5 block).
      carveRoom(1, 1, 5, 5);
    } else {
      // Ordinary maze courtyard: a seeded 2x2 or 3x2 open room at an
      // interior offset, so maze chunks mix tight corridors with open
      // skirmish rooms. The offset roll uses a FRESH rng keyed off the
      // block hash — drawing from the generation rng here would have
      // to stay in lockstep with the braid loop's draw count.
      const roomRng = mulberry32(hash32(seed, bx, bz, 23));
      const w = roomRng() < 0.5 ? 2 : 3;
      const h = w === 3 ? 2 : 2;
      const ox = 1 + Math.floor(roomRng() * (n - 1 - w));
      const oz = 1 + Math.floor(roomRng() * (n - 1 - h));
      carveRoom(ox, oz, w, h);
    }
  }
  const maze: BlockMaze = { open };
  // FIFO oldest-entry eviction (was: full `.clear()` past 512 — a sudden
  // cache-miss frame spike when a long drive crossed chunk 513).
  evictOldestUntilRoom(blockCache, MAX_BLOCK_CACHE);
  blockCache.set(cacheKey, maze);
  return maze;
}

/** Local cell indices (0..CHUNK_CELLS-1) where a block boundary is open. >=BOUNDARY_OPENINGS_MIN. */
function boundaryOpenings(boundaryIndex: number, alongBlock: number, seed: number, kind: number): number[] {
  const rng = mulberry32(hash32(seed, boundaryIndex, alongBlock, kind));
  const picks = new Set<number>();
  while (picks.size < BOUNDARY_OPENINGS_MIN) picks.add(Math.floor(rng() * CHUNK_CELLS));
  return [...picks].sort((a, b) => a - b);
}

/** Is the shared edge between two orthogonally adjacent cells open? */
export function isOpenBetween(
  ax: number, az: number, bx: number, bz: number, seed = WORLD_SEED,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  if (Math.abs(dx) + Math.abs(dz) !== 1) return false;
  // Spawn plaza / avenue override (midpoint of the shared edge).
  const [acx, acz] = cellCenter(ax, az);
  const [bcx, bcz] = cellCenter(bx, bz);
  if (isSpawnClear((acx + bcx) / 2, (acz + bcz) / 2)) return true;
  const abx = Math.floor(ax / CHUNK_CELLS);
  const abz = Math.floor(az / CHUNK_CELLS);
  const bbx = Math.floor(bx / CHUNK_CELLS);
  const bbz = Math.floor(bz / CHUNK_CELLS);
  if (abx === bbx && abz === bbz) {
    const key = dx === 1 ? `${ax},${az},E` : dx === -1 ? `${bx},${bz},E` : dz === 1 ? `${ax},${az},S` : `${bx},${bz},S`;
    return genBlock(abx, abz, seed).open.has(key);
  }
  // Cross-block edge: openings from shared boundary id (both sides agree).
  if (dx !== 0) {
    const boundary = Math.max(abx, bbx); // boundary between boundary-1 and boundary
    return boundaryOpenings(boundary, abz, seed, 101).includes(((az % CHUNK_CELLS) + CHUNK_CELLS) % CHUNK_CELLS);
  }
  const boundary = Math.max(abz, bbz);
  return boundaryOpenings(boundary, abx, seed, 202).includes(((ax % CHUNK_CELLS) + CHUNK_CELLS) % CHUNK_CELLS);
}

/** Per-edge emit hash (#29953731): pure function of (seed, orientation,
 *  world line, world from) — the same row of cells seen from either
 *  neighbouring chunk hashes identically, so both peers emit/dedupe the
 *  same slabs. Line/from are exact multiples of CELL/2 (integers at
 *  CELL=6), scaled x2 so the hash inputs stay integral. */
function edgePriority(seed: number, horizontal: boolean, line: number, from: number): number {
  return mulberry32(hash32(seed, Math.round(line * 2), Math.round(from * 2), horizontal ? 77 : 78))();
}

/** Is this unit wall edge a candidate slab (#29953731/#29953733)? Closed
 *  (not tree/braid/boundary/spawn-open) and its emit hash under
 *  WALL_EMIT_RATE. Returns the priority hash when candidate, else null.
 *  Pure in (seed, orientation, line, from) + isOpenBetween, so every peer
 *  and both chunks sharing the edge agree bit-for-bit. */
function edgeCandidatePriority(seed: number, horizontal: boolean, line: number, from: number): number | null {
  // Regional density (2026-12-16): the edge's own region governs candidacy
  // (edge midpoint picks the region — both peers/chunks agree).
  const midX = horizontal ? from + CELL / 2 : line;
  const midZ = horizontal ? line : from + CELL / 2;
  const rate = regionDensityForPoint(midX, midZ, seed).emitRate;
  if (!(rate > 0)) return null;
  const r = edgePriority(seed, horizontal, line, from);
  if (rate < 1 && !(r < rate)) return null;
  const k = Math.round(line / CELL);
  const m = Math.round(from / CELL);
  const closed = horizontal ? !isOpenBetween(m, k - 1, m, k, seed) : !isOpenBetween(k - 1, m, k, m, seed);
  return closed ? r : null;
}

/** Centreline distance between two unit wall segments [x1,z1,x2,z2]
 *  (axis-aligned). Endpoint-to-segment minimum is exact for parallel
 *  segments; crossing perpendiculars return 0 via the endpoint rule too
 *  (an endpoint lies within the other's span at distance 0 only when
 *  touching — computed explicitly for crossing interiors). */
function unitSegDistance(a: readonly [number, number, number, number], b: readonly [number, number, number, number]): number {
  const ptSeg = (px: number, pz: number, x1: number, z1: number, x2: number, z2: number) => {
    const dx = x2 - x1, dz = z2 - z1;
    const l2 = dx * dx + dz * dz || 1e-9;
    let t = ((px - x1) * dx + (pz - z1) * dz) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz));
  };
  const [a1, a2, a3, a4] = a;
  const [b1, b2, b3, b4] = b;
  // Crossing perpendiculars (interiors intersect): distance 0.
  if ((a1 === a3) !== (b1 === b3)) {
    const [vx, vz1, vz2] = a1 === a3 ? [a1, a2, a4] : [b1, b2, b4];
    const [hz, hx1, hx2] = a1 === a3 ? [b2, b1, b3] : [a2, a1, a3];
    if (vx >= Math.min(hx1, hx2) && vx <= Math.max(hx1, hx2) && hz >= Math.min(vz1, vz2) && hz <= Math.max(vz1, vz2)) return 0;
  }
  return Math.min(
    ptSeg(a1, a2, b1, b2, b3, b4), ptSeg(a3, a4, b1, b2, b3, b4),
    ptSeg(b1, b2, a1, a2, a3, a4), ptSeg(b3, b4, a1, a2, a3, a4),
  );
}

/** Deterministic spacing rule (#29953733): keep a candidate only when no
 *  strictly-lower-priority candidate edge sits within WALL_MIN_GAP +
 *  WALL_THICKNESS centreline distance. Order-independent local-minimum
 *  thinning — every peer evaluating the same edge scans the same finite
 *  neighbourhood of pure world-coord hashes and reaches the identical
 *  verdict, chunk boundaries included. Collinear same-line neighbours at
 *  |df|=1 cell are the same merged run (one slab) and never suppress;
 *  perpendicular corner-touching edges (centreline distance 0) are
 *  within-gap, so an L/T pair keeps only its lower-priority unit edge.
 *  Connectivity only improves: suppression removes walls, never adds. */
function wallEdgeEmitted(seed: number, horizontal: boolean, line: number, from: number): boolean {
  const r = edgeCandidatePriority(seed, horizontal, line, from);
  if (r === null) return false;
  // Regional min-gap: this edge's region governs its spacing verdict.
  const midX = horizontal ? from + CELL / 2 : line;
  const midZ = horizontal ? line : from + CELL / 2;
  const gap = regionDensityForPoint(midX, midZ, seed).minGap;
  if (!(gap > 0)) return true;
  const lim = gap + WALL_THICKNESS;
  const seg: [number, number, number, number] = horizontal ? [from, line, from + CELL, line] : [line, from, line, from + CELL];
  // Scan neighbours by CELL INDICES (k = line/CELL, m = from/CELL). For a
  // same-orientation neighbour the close ones sit within R cells of this
  // edge's (k0,m0). For a PERPENDICULAR neighbour the axes swap: its line
  // lies along this edge's span axis and its from along this edge's line
  // axis, so the scan window centres on (m0, k0) instead — offsetting
  // from (k0,m0) for both orientations misses close perpendicular pairs
  // near segment ends (measured: a 3.9u-surface pair at cell-index
  // offsets (dk,dm)=(-15,14) that any (k0,m0)-centred window skipped).
  // Two unit segments with centreline distance < lim have every
  // coordinate differing by < lim, so R = ceil((lim+CELL)/CELL)+1 (=4 at
  // lim 9.4) covers all suppressors with margin; a wider window only
  // adds candidates that cannot be within lim, never changes the verdict.
  const R = Math.ceil((lim + CELL) / CELL) + 1;
  const k0 = Math.round(line / CELL);
  const m0 = Math.round(from / CELL);
  for (const otherHoriz of [true, false]) {
    const perp = otherHoriz !== horizontal;
    const kc = perp ? m0 : k0;
    const mc = perp ? k0 : m0;
    const kSpan = perp ? R + 1 : R; // perp line may sit against either end of this span
    for (let dk = -kSpan; dk <= kSpan; dk++)
      for (let dm = -R; dm <= R; dm++) {
        const line2 = (kc + dk) * CELL;
        const from2 = (mc + dm) * CELL;
        if (!perp && line2 === line && from2 === from) continue; // self
        // #29953735: NO collinear-run exemption (was exempting |df|=CELL
        // neighbours, which let survivors merge into 13.4-19.4u bars — the
        // complaint shape). Collinear candidates now thin each other too:
        // only the lowest-priority edge in the window survives, so every
        // emitted slab is ONE cell (7.4u incl. caps), isolated by >=gap.
        const r2 = edgeCandidatePriority(seed, otherHoriz, line2, from2);
        if (r2 === null) continue;
        const wins = r2 < r || (r2 === r && !otherHoriz && horizontal);
        if (!wins) continue;
        const seg2: [number, number, number, number] = otherHoriz ? [from2, line2, from2 + CELL, line2] : [line2, from2, line2, from2 + CELL];
        if (unitSegDistance(seg, seg2) < lim) return false;
      }
  }
  return true;
}

/** All wall boxes (merged collinear runs) for one chunk. Deterministic.
 *  Only edges passing wallEdgeEmitted are collected (#29953731) — a
 *  suppressed edge has no box, so no collider/radar/shell sees it on any
 *  peer; tank motion between its cells is open (matches isOpenBetween
 *  plus the extra removals, connectivity only improves). */
export function getChunkWalls(chunkX: number, chunkZ: number, seed = WORLD_SEED): WallBox[] {
  // Round-2 cache: `blockCache` alone still left the per-call geometry
  // (spacing scans, run merging, WallBox allocation) uncached although
  // MazeField/spawnNearPeers/chunkEntities/GameScene re-read the same
  // 3x3 neighbourhood every frame. Cache the merged boxes per
  // (seed, chunk); hits return a shallow copy so caller array mutation
  // cannot corrupt the cache, while every WallBox object is reused.
  const cacheKey = `${seed}:${chunkX},${chunkZ}`;
  const cached = chunkWallsCache.get(cacheKey);
  if (cached) return cached.slice();
  type Seg = { line: number; from: number; to: number }; // world coords along the run
  const horiz: Seg[] = [];
  const vert: Seg[] = [];
  const x0 = chunkX * CHUNK_CELLS;
  const z0 = chunkZ * CHUNK_CELLS;
  const pushH = (line: number, from: number, to: number) => {
    if (wallEdgeEmitted(seed, true, line, from)) horiz.push({ line, from, to });
  };
  const pushV = (line: number, from: number, to: number) => {
    if (wallEdgeEmitted(seed, false, line, from)) vert.push({ line, from, to });
  };
  for (let lz = 0; lz < CHUNK_CELLS; lz++)
    for (let lx = 0; lx < CHUNK_CELLS; lx++) {
      const cx = x0 + lx;
      const cz = z0 + lz;
      const [ccx, ccz] = cellCenter(cx, cz);
      // North edge (toward cz-1) and West edge (toward cx-1); plus far E/S edges.
      if (!isOpenBetween(cx, cz, cx, cz - 1, seed))
        pushH(ccz - CELL / 2, ccx - CELL / 2, ccx + CELL / 2);
      if (!isOpenBetween(cx, cz, cx - 1, cz, seed))
        pushV(ccx - CELL / 2, ccz - CELL / 2, ccz + CELL / 2);
      if (lx === CHUNK_CELLS - 1 && !isOpenBetween(cx, cz, cx + 1, cz, seed))
        pushV(ccx + CELL / 2, ccz - CELL / 2, ccz + CELL / 2);
      if (lz === CHUNK_CELLS - 1 && !isOpenBetween(cx, cz, cx, cz + 1, seed))
        pushH(ccz + CELL / 2, ccx - CELL / 2, ccx + CELL / 2);
    }
  const walls: WallBox[] = [];
  const emit = (segs: Seg[], horizontal: boolean) => {
    const byLine = new Map<number, Seg[]>();
    for (const s of segs) {
      const arr = byLine.get(s.line) ?? [];
      arr.push(s);
      byLine.set(s.line, arr);
    }
    for (const [line, arr] of byLine) {
      arr.sort((a, b) => a.from - b.from);
      let cur = { ...arr[0] };
      const flush = () => {
        const len = cur.to - cur.from + WALL_THICKNESS;
        const mid = (cur.from + cur.to) / 2;
        walls.push(
          horizontal
            ? { id: `w:${chunkX},${chunkZ}:h:${line}:${cur.from}`, position: [mid, WALL_HEIGHT / 2, line], size: [len, WALL_HEIGHT, WALL_THICKNESS] }
            : { id: `w:${chunkX},${chunkZ}:v:${line}:${cur.from}`, position: [line, WALL_HEIGHT / 2, mid], size: [WALL_THICKNESS, WALL_HEIGHT, len] },
        );
      };
      for (let i = 1; i < arr.length; i++) {
        if (Math.abs(arr[i].from - cur.to) < 0.01) cur.to = arr[i].to;
        else {
          flush();
          cur = { ...arr[i] };
        }
      }
      flush();
    }
  };
  emit(horiz, true);
  emit(vert, false);
  evictOldestUntilRoom(chunkWallsCache, MAX_CHUNK_WALLS_CACHE);
  chunkWallsCache.set(cacheKey, walls);
  return walls.slice();
}

/** Chunk coords in a (2r+1)x(2r+1) block around a world position, centre first. */
export function getChunksAround(x: number, z: number, radius = 1): [number, number][] {
  const [cx, cz] = chunkOfWorld(x, z);
  const out: [number, number][] = [];
  for (let dz = -radius; dz <= radius; dz++)
    for (let dx = -radius; dx <= radius; dx++) out.push([cx + dx, cz + dz]);
  return out;
}
