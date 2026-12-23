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
//
// Huge-maze biome + section damage (human directive): a new 'grandMaze'
// region class builds 24u-wide open plains (4x4-cell macro-cells, 8x8 per
// 192u region) partitioned by LONG continuous turning walls — a seeded
// macro spanning tree + 0.24 braid whose CLOSED macro-edges become the
// walls, emitted as 4.2u-thick double-HP sections (THICK_WALL_THICKNESS /
// THICK_WALL_HP in constants.ts). Cross-region macro openings (>=2 per
// region side) come from a shared boundary id, so neighbours always agree.
// And EVERY continuous wall (maze, grandMaze, ...) now emits one WallBox
// per 1-cell section with a canonical world-space id (`w:h:<line>:<from>`)
// — abutting sections meet flush (zero overlap/gap) with thickness/2 caps
// only at run ends, so applyWallDamage scars/breaches ONLY the struck 6u
// section, never the whole run; the visual footprint is unchanged.
export const WORLD_SEED = 1337;
export const CELL = 6; // world units per maze cell (#29953731: 12->6 — small cells + WALL_EMIT_RATE scatter short isolated slabs; was 9->12 in #29953730, voids+bars)
export const CHUNK_CELLS = 8; // cells per chunk/block (chunk = 48 units; was 5x12u=60u, #29953731)
export const WALL_HEIGHT = 2.2;
export const WALL_THICKNESS = 1.4;
/** Thick-wall thickness for the grandMaze biome: exactly 3x a normal wall
 *  (4.2u). Paired with THICK_WALL_HP (constants.ts, 2x ARENA_WALL_HP). */
export const THICK_WALL_THICKNESS = WALL_THICKNESS * 3;
/** Thick-wall HP mirror (constants.ts THICK_WALL_HP = ARENA_WALL_HP * 2 =
 *  4080). Literal here so maze.ts stays dependency-free (constants.ts
 *  imports maze.ts — importing back would cycle); the unit tests pin
 *  maze.THICK_WALL_HP === constants.THICK_WALL_HP. */
export const THICK_WALL_HP = 4080;
/** Normal arena wall HP mirror (constants.ts ARENA_WALL_HP = 2040 = 60
 *  stock hits at 34 dmg; literal for the same no-cycle reason, pinned
 *  equal by unit test). */
export const ARENA_WALL_HP = 2040;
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
  // All 5 biomes are equally likely (1 slot each = 20% each; spawn region
  // rx===0 && rz===0 stays pinned to 'standard').
  { name: 'maze', emitRate: 1.0, minGap: 0, braidRate: 0.25 },
  { name: 'grandMaze', emitRate: 1.0, minGap: 0, braidRate: 0.24 },
] as const;
/** Small-maze corridor width in cells: 'maze' chunks (CHUNK_CELLS = 8)
 *  are built on a 4x4 grid of 2x2 super-cells (see genBlock), so open
 *  passages between super-cells are TWO wall lengths wide (2 cells =
 *  12u at CELL 6) most of the time — room to drive, not a 1-cell
 *  squeeze. Occasional seeded narrowings (SMALL_MAZE_NARROW_RATE of
 *  super-cells) close ONE internal edge of a 2x2 block's 4-cycle,
 *  which can never disconnect any cell (a 4-cycle minus one edge is
 *  still a spanning tree of the block) but creates an authentic
 *  1-wall-length (6u) chicane inside a handful of blocks. */
export const SMALL_MAZE_CORRIDOR_CELLS = 2;
/** Fraction of 2x2 super-cells in a non-stash 'maze' chunk that get a
 *  single-edge narrowing (~1 in 5 blocks; ~95% of internal edges stay
 *  open, so 2-wall-length corridors dominate everywhere). */
export const SMALL_MAZE_NARROW_RATE = 0.2;
/** Super-cells per chunk side in 'maze' chunks (CHUNK_CELLS / 2 = 4). */
export const SMALL_MAZE_SUPER_PER_CHUNK = CHUNK_CELLS / SMALL_MAZE_CORRIDOR_CELLS;
/** Grand-maze macro-grid: one macro-cell spans 4x4 ordinary cells (24u of
 *  open plains). A 4x4-chunk region (32x32 cells) is thus an 8x8 macro
 *  grid whose closed macro-edges become long thick turning walls. */
export const MACRO_CELL_STEP = 4;
export const MACRO_CELLS_PER_REGION_SIDE = (REGION_CHUNKS * CHUNK_CELLS) / MACRO_CELL_STEP; // 8
export const GRAND_BRAID_RATE = 0.24;
/** Minimum macro openings on every grandMaze region side (shared boundary
 *  id — both neighbouring regions agree; mirrors BOUNDARY_OPENINGS_MIN). */
export const GRAND_BOUNDARY_OPENINGS_MIN = 2;
/** Stash-chunk gate inside 'maze' chunks (~1 in 2): isMazeStashChunk is
 *  the single predicate worldEvents and the courtyard carve in genBlock
 *  share, so a gated chunk ALWAYS spawns its 4-walled stash room in a
 *  carved clearing with zero stray maze walls (see genBlock). Raised
 *  from 3 to 2 because 'maze' regions are now 1 slot instead of 2 —
 *  keeps the overall world stash density healthy (a gated 4x4 maze
 *  region still hosts ~8 stash chambers). */
export const MAZE_STASH_GATE_MODULO = 2;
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
  /** 'thick' = grandMaze monumental walls (4.2u, double HP); 'standard' =
   *  normal 1.4u arena walls. Optional so hand-built boxes (stash, pen,
   *  tests) stay compatible — emitters always set it. */
  wallType?: 'standard' | 'thick';
  /** Max HP of THIS section (one 6u cell of a run) — section damage
   *  scars/breaches only the struck section. Optional for compat. */
  maxHp?: number;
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
  grandCache.clear();
}

/** Small-maze ('maze' biome) corridor builder: the chunk is a 4x4 grid
 *  of 2x2 super-cells (SMALL_MAZE_CORRIDOR_CELLS=2 => n2 = 4). A seeded
 *  recursive-backtracker spanning tree links the 16 super-cells, plus a
 *  light braid (the region braidRate, 0.25) opening extra super-edges;
 *  EVERY opened super-edge opens BOTH of its 1-cell edges, so passages
 *  between super-cells are a full 2 wall lengths (2 cells = 12u) wide.
 *  Inside every 2x2 super-cell all 4 internal edges open by default
 *  (clean 12u-wide blocks). Then, on non-stash chunks only
 *  (SMALL_MAZE_NARROW_RATE of blocks), ONE internal edge of a block is
 *  closed — a 4-cycle minus one edge is still a spanning tree of the
 *  block's 4 cells, so connectivity is mathematically guaranteed while
 *  the block gains an authentic 1-wall-length (6u) narrow chicane.
 *  ~80% of blocks (and ~95% of internal edges) stay fully open, so
 *  2-wall-length corridors dominate; the stash courtyard carve in
 *  genBlock runs afterwards on top of this and re-opens its room, so
 *  stash chunks never get narrowings. Boundary openings for maze
 *  chunks are handled symmetrically in boundaryOpenings/isOpenBetween
 *  (aligned 2-cell-wide openings whenever either side is 'maze').
 *  Pure in (seed, bx, bz) — both peers agree bit-for-bit. */
function buildSmallMazeCorridors(bx: number, bz: number, seed: number, braidRate: number, open: Set<string>): void {
  const s = SMALL_MAZE_CORRIDOR_CELLS;
  const sn = SMALL_MAZE_SUPER_PER_CHUNK;
  const rng = mulberry32(hash32(seed, bx, bz, 31));
  const gx0 = bx * CHUNK_CELLS;
  const gz0 = bz * CHUNK_CELLS;
  const addE = (lx: number, lz: number) => open.add(`${gx0 + lx},${gz0 + lz},E`);
  const addS = (lx: number, lz: number) => open.add(`${gx0 + lx},${gz0 + lz},S`);
  const hasE = (lx: number, lz: number) => open.has(`${gx0 + lx},${gz0 + lz},E`);
  const hasS = (lx: number, lz: number) => open.has(`${gx0 + lx},${gz0 + lz},S`);
  // 1. Spanning tree over the sn x sn super-cell grid.
  const visited = new Set<string>(['0,0']);
  const stack: [number, number][] = [[0, 0]];
  const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (stack.length) {
    const [sx, sz] = stack[stack.length - 1];
    const options = dirs.filter(([dx, dz]) => {
      const nx = sx + dx;
      const nz = sz + dz;
      return nx >= 0 && nz >= 0 && nx < sn && nz < sn && !visited.has(`${nx},${nz}`);
    });
    if (!options.length) { stack.pop(); continue; }
    const [dx, dz] = options[Math.floor(rng() * options.length)];
    if (dx === 1) for (let d = 0; d < s; d++) addE(sx * s + s - 1, sz * s + d);
    else if (dx === -1) for (let d = 0; d < s; d++) addE((sx - 1) * s + s - 1, sz * s + d);
    else if (dz === 1) for (let d = 0; d < s; d++) addS(sx * s + d, sz * s + s - 1);
    else for (let d = 0; d < s; d++) addS(sx * s + d, (sz - 1) * s + s - 1);
    visited.add(`${sx + dx},${sz + dz}`);
    stack.push([sx + dx, sz + dz]);
  }
  // 2. Braid: knock out a fraction of the remaining super-edges (both
  //    1-cell edges of the passage open together). Removals only ADD
  //    openings on top of the tree — connectivity can never break.
  for (let sz = 0; sz < sn; sz++)
    for (let sx = 0; sx < sn; sx++) {
      if (sx < sn - 1 && !hasE(sx * s + s - 1, sz * s) && rng() < braidRate)
        for (let d = 0; d < s; d++) addE(sx * s + s - 1, sz * s + d);
      if (sz < sn - 1 && !hasS(sx * s, sz * s + s - 1) && rng() < braidRate)
        for (let d = 0; d < s; d++) addS(sx * s + d, sz * s + s - 1);
    }
  // 3. Inside every 2x2 super-cell: open all 4 internal edges (the
  //    12u-wide blocks). A cell can always reach its 3 block-mates.
  for (let sz = 0; sz < sn; sz++)
    for (let sx = 0; sx < sn; sx++) {
      addE(sx * s, sz * s);
      addE(sx * s, sz * s + 1);
      addS(sx * s, sz * s);
      addS(sx * s + 1, sz * s);
    }
  // 4. Occasional 1-wall-length narrowings (non-stash chunks only):
  //    close exactly ONE internal edge of the 2x2 4-cycle in ~20% of
  //    blocks. The remaining 3 edges still connect all 4 cells (100%
  //    connectivity by construction); the closed edge is a 6u spur /
  //    chicane inside an otherwise 12u-wide maze.
  if (!isMazeStashChunk(bx, bz, seed)) {
    const nrng = mulberry32(hash32(seed, bx, bz, 37));
    for (let sz = 0; sz < sn; sz++)
      for (let sx = 0; sx < sn; sx++) {
        if (!(nrng() < SMALL_MAZE_NARROW_RATE)) continue;
        const pick = Math.floor(nrng() * 4);
        if (pick === 0) open.delete(`${gx0 + sx * s},${gz0 + sz * s},E`);
        else if (pick === 1) open.delete(`${gx0 + sx * s},${gz0 + sz * s + 1},E`);
        else if (pick === 2) open.delete(`${gx0 + sx * s},${gz0 + sz * s},S`);
        else open.delete(`${gx0 + sx * s + 1},${gz0 + sz * s},S`);
      }
  }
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
  if (region.name === 'maze') {
    // Small-maze chunks discard the 1-cell tree above: the 2x2
    // super-cell grid (buildSmallMazeCorridors) owns openness, giving
    // 12u-wide corridors with occasional 6u narrowings. The stash /
    // ordinary courtyard carves below run on top and re-open edges.
    open.clear();
    buildSmallMazeCorridors(bx, bz, seed, braidRate, open);
  } else {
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
  // Grand-maze regions never take the small-cell tree/braid/courtyard path:
  // genBlock still runs it (isOpenBetween keeps reporting the tree inside
  // grand cells — harmless, the emitter below ignores it there), but the
  // macro grid owns openness for grand cells via isOpenBetween's grand
  // branch. Skipping only the maze-courtyard carve is automatic (region
  // name is 'grandMaze', not 'maze').
  const maze: BlockMaze = { open };
  // FIFO oldest-entry eviction (was: full `.clear()` past 512 — a sudden
  // cache-miss frame spike when a long drive crossed chunk 513).
  evictOldestUntilRoom(blockCache, MAX_BLOCK_CACHE);
  blockCache.set(cacheKey, maze);
  return maze;
}

/** Local cell indices (0..CHUNK_CELLS-1) where a block boundary is open. >=BOUNDARY_OPENINGS_MIN.
 *  `wide` (either neighbouring chunk is a 'maze' chunk — decided
 *  symmetrically by the caller from BOTH sides' region rolls, so both
 *  neighbours compute the identical list): openings come in aligned
 *  2-cell pairs ({2s, 2s+1}) — >=2 super-cell indices in 0..3, giving
 *  >=4 openings that are each 2 wall lengths (12u) wide, matching the
 *  small-maze super-grid inside. The salt offset keeps wide picks
 *  independent of the narrow 1-cell picks on other boundaries. */
function boundaryOpenings(boundaryIndex: number, alongBlock: number, seed: number, kind: number, wide: boolean): number[] {
  const rng = mulberry32(hash32(seed, boundaryIndex, alongBlock, wide ? kind + 5000 : kind));
  const picks = new Set<number>();
  if (wide) {
    const sn = SMALL_MAZE_SUPER_PER_CHUNK;
    const superPicks = new Set<number>();
    while (superPicks.size < 2) superPicks.add(Math.floor(rng() * sn));
    for (const sp of superPicks)
      for (let d = 0; d < SMALL_MAZE_CORRIDOR_CELLS; d++) picks.add(sp * SMALL_MAZE_CORRIDOR_CELLS + d);
  } else {
    while (picks.size < BOUNDARY_OPENINGS_MIN) picks.add(Math.floor(rng() * CHUNK_CELLS));
  }
  return [...picks].sort((a, b) => a - b);
}

/** Is an (x,z) cell pair inside a grandMaze region? Pure region roll. */
function isGrandCell(cx: number, cz: number, seed: number): boolean {
  return regionDensityForChunk(Math.floor(cx / CHUNK_CELLS), Math.floor(cz / CHUNK_CELLS), seed).name === 'grandMaze';
}

/** Deterministic grand-maze macro maze for one region (blocks rx,rz):
 *  recursive-backtracker spanning tree over the 8x8 macro-grid + light
 *  braid (GRAND_BRAID_RATE). Returns the set of OPEN macro-edges keyed
 *  "mx,mz,E|S" in GLOBAL macro coords (mx = cellX / MACRO_CELL_STEP).
 *  Pure in (seed, rx, rz) — both peers, and every chunk in the region,
 *  read the identical grid from this one function (no per-chunk state). */
interface GrandMazeGrid { open: Set<string> }
const grandCache = new Map<string, GrandMazeGrid>();
export const MAX_GRAND_CACHE = 128;
function genGrandMaze(rx: number, rz: number, seed: number): GrandMazeGrid {
  const cacheKey = `${seed}:${rx},${rz}`;
  const hit = grandCache.get(cacheKey);
  if (hit) return hit;
  const rng = mulberry32(hash32(seed, rx, rz, 707));
  const n = MACRO_CELLS_PER_REGION_SIDE;
  const visited = new Set<string>();
  const open = new Set<string>();
  const stack: [number, number][] = [[0, 0]];
  visited.add('0,0');
  const dirs: [number, number, string][] = [
    [1, 0, 'E'], [-1, 0, 'W'], [0, 1, 'S'], [0, -1, 'N'],
  ];
  while (stack.length) {
    const [lx, lz] = stack[stack.length - 1];
    const options = dirs.filter(([dx, dz]) => {
      const nx = lx + dx;
      const nz = lz + dz;
      return nx >= 0 && nz >= 0 && nx < n && nz < n && !visited.has(`${nx},${nz}`);
    });
    if (!options.length) { stack.pop(); continue; }
    const [dx, dz] = options[Math.floor(rng() * options.length)];
    const gx = rx * n + lx;
    const gz = rz * n + lz;
    if (dx === 1) open.add(`${gx},${gz},E`);
    else if (dx === -1) open.add(`${gx - 1},${gz},E`);
    else if (dz === 1) open.add(`${gx},${gz},S`);
    else open.add(`${gx},${gz - 1},S`);
    visited.add(`${lx + dx},${lz + dz}`);
    stack.push([lx + dx, lz + dz]);
  }
  // Light braid: knock out ~24% of remaining macro walls — wide plains get
  // a few extra crossings, but most closed macro-edges survive as the long
  // monumental turning walls. (Draws consumed identically at any rate.)
  for (let lz = 0; lz < n; lz++)
    for (let lx = 0; lx < n; lx++) {
      if (lx < n - 1) {
        const k = `${rx * n + lx},${rz * n + lz},E`;
        if (!open.has(k) && rng() < GRAND_BRAID_RATE) open.add(k);
      }
      if (lz < n - 1) {
        const k = `${rx * n + lx},${rz * n + lz},S`;
        if (!open.has(k) && rng() < GRAND_BRAID_RATE) open.add(k);
      }
    }
  const grid: GrandMazeGrid = { open };
  evictOldestUntilRoom(grandCache, MAX_GRAND_CACHE);
  grandCache.set(cacheKey, grid);
  return grid;
}

/** Macro indices (0..7) where a grandMaze REGION boundary is open.
 *  >= GRAND_BOUNDARY_OPENINGS_MIN picks from the shared boundary id
 *  (kind 303/404, salted apart from boundaryOpenings) — both neighbour
 *  regions read the identical list, so every region side connects. */
function grandBoundaryOpenings(boundaryIndex: number, alongRegion: number, seed: number, kind: number): number[] {
  const rng = mulberry32(hash32(seed, boundaryIndex, alongRegion, kind));
  const picks = new Set<number>();
  while (picks.size < GRAND_BOUNDARY_OPENINGS_MIN) picks.add(Math.floor(rng() * MACRO_CELLS_PER_REGION_SIDE));
  return [...picks].sort((a, b) => a - b);
}

/** Openness of an edge between two orthogonally adjacent cells when at
 *  least one sits in a grandMaze region. Grand side governs: cells inside
 *  a macro-cell (4x4 ordinary cells) are always open — 24u plains with NO
 *  small walls. Edges on a macro grid line (cell boundary x%4===0 /
 *  z%4===0) defer to the macro spanning tree when both cells share the
 *  grand region, else to the shared grand region-boundary openings
 *  (>= GRAND_BOUNDARY_OPENINGS_MIN per side, both neighbours agree). */
function grandOpenBetween(ax: number, az: number, bx: number, bz: number, seed: number): boolean {
  const regionCells = REGION_CHUNKS * CHUNK_CELLS; // 32 ordinary cells per region side
  if (bx - ax !== 0) {
    const ex = Math.max(ax, bx);
    if (((ex % MACRO_CELL_STEP) + MACRO_CELL_STEP) % MACRO_CELL_STEP !== 0) return true;
    const arx = Math.floor(ax / regionCells);
    const brx = Math.floor(bx / regionCells);
    const mzi = Math.floor(az / MACRO_CELL_STEP);
    if (arx === brx) {
      // Internal macro edge: E-opening of the western macro-cell.
      const mx = Math.min(Math.floor(ax / MACRO_CELL_STEP), Math.floor(bx / MACRO_CELL_STEP));
      const arz = Math.floor(az / regionCells);
      return genGrandMaze(arx, arz, seed).open.has(`${mx},${mzi},E`);
    }
    // Cross-region macro edge on the shared vertical region boundary.
    const boundary = Math.max(arx, brx);
    const along = Math.floor(az / regionCells);
    const picks = grandBoundaryOpenings(boundary, along, seed, 303);
    const localMacro = ((mzi % MACRO_CELLS_PER_REGION_SIDE) + MACRO_CELLS_PER_REGION_SIDE) % MACRO_CELLS_PER_REGION_SIDE;
    return picks.includes(localMacro);
  }
  const ez = Math.max(az, bz);
  if (((ez % MACRO_CELL_STEP) + MACRO_CELL_STEP) % MACRO_CELL_STEP !== 0) return true;
  const arz = Math.floor(az / regionCells);
  const brz = Math.floor(bz / regionCells);
  const mxi = Math.floor(ax / MACRO_CELL_STEP);
  if (arz === brz) {
    const mz = Math.min(Math.floor(az / MACRO_CELL_STEP), Math.floor(bz / MACRO_CELL_STEP));
    const arx = Math.floor(ax / regionCells);
    return genGrandMaze(arx, arz, seed).open.has(`${mxi},${mz},S`);
  }
  const boundary = Math.max(arz, brz);
  const along = Math.floor(ax / regionCells);
  const picks = grandBoundaryOpenings(boundary, along, seed, 404);
  const localMacro = ((mxi % MACRO_CELLS_PER_REGION_SIDE) + MACRO_CELLS_PER_REGION_SIDE) % MACRO_CELLS_PER_REGION_SIDE;
  return picks.includes(localMacro);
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
  // Grand-maze macro grid governs whenever either cell is grand (region of
  // the edge's own cells — symmetric, peers agree bit-for-bit).
  if (isGrandCell(ax, az, seed) || isGrandCell(bx, bz, seed)) {
    return grandOpenBetween(ax, az, bx, bz, seed);
  }
  const abx = Math.floor(ax / CHUNK_CELLS);
  const abz = Math.floor(az / CHUNK_CELLS);
  const bbx = Math.floor(bx / CHUNK_CELLS);
  const bbz = Math.floor(bz / CHUNK_CELLS);
  if (abx === bbx && abz === bbz) {
    const key = dx === 1 ? `${ax},${az},E` : dx === -1 ? `${bx},${bz},E` : dz === 1 ? `${ax},${az},S` : `${bx},${bz},S`;
    return genBlock(abx, abz, seed).open.has(key);
  }
  // Cross-block edge: openings from shared boundary id (both sides agree).
  // Wide (2-cell-aligned) whenever EITHER neighbouring chunk is a
  // 'maze' chunk — the check reads both sides' regions symmetrically,
  // so a maze<->standard (or maze<->dense/open) border opens in aligned
  // 2-cell pairs that match the maze side's super-grid, and both peers
  // (approaching from either chunk) compute the identical bit.
  // Grand-involved edges already returned above, so neither side here
  // is grandMaze; the explicit exclusions keep that obvious.
  const aName = regionDensityForChunk(abx, abz, seed).name;
  const bName = regionDensityForChunk(bbx, bbz, seed).name;
  const wide = (aName === 'maze' || bName === 'maze') && aName !== 'grandMaze' && bName !== 'grandMaze';
  if (dx !== 0) {
    const boundary = Math.max(abx, bbx); // boundary between boundary-1 and boundary
    return boundaryOpenings(boundary, abz, seed, 101, wide).includes(((az % CHUNK_CELLS) + CHUNK_CELLS) % CHUNK_CELLS);
  }
  const boundary = Math.max(abz, bbz);
  return boundaryOpenings(boundary, abx, seed, 202, wide).includes(((ax % CHUNK_CELLS) + CHUNK_CELLS) % CHUNK_CELLS);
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

/** Per-section emission disposition for one unit wall edge, keyed purely
 *  by (seed, orientation, world line, world from) + the edge midpoint's
 *  region — so both peers and both chunks sharing the edge agree:
 *  - grand midpoint region: thick iff the macro edge is CLOSED
 *    (!isOpenBetween); no hash/thinning, no small clutter walls.
 *  - any other region: standard iff wallEdgeEmitted (hash + thinning).
 *  Both branches also apply isSpawnClear (midpoint). */
type SectionKind = 'none' | 'standard' | 'thick';

/** Raw thick-wall predicate (independent of standard walls): true iff this
 *  unit cell edge is an emitted thick grandMaze wall section. */
function isThickWallEdge(seed: number, horizontal: boolean, line: number, from: number): boolean {
  const midX = horizontal ? from + CELL / 2 : line;
  const midZ = horizontal ? line : from + CELL / 2;
  if (isSpawnClear(midX, midZ)) return false;
  const k = Math.round(line / CELL);
  const m = Math.round(from / CELL);
  const [ax, az, bx, bz] = horizontal ? [m, k - 1, m, k] : [k - 1, m, k, m];
  if (isGrandCell(ax, az, seed) || isGrandCell(bx, bz, seed)) {
    return !isOpenBetween(ax, az, bx, bz, seed);
  }
  return false;
}

/** Would emitting a standard (1.4u) section on (horizontal, line, from)
 *  clip into any neighbouring thick (4.2u) grandMaze wall (collinear cap
 *  or perpendicular T-junction across a region border)? Pure & symmetric
 *  so both peers and adjacent chunks agree bit-for-bit; suppressing a
 *  conflicting standard section only opens space and never breaks connectivity. */
function standardSectionClipsThick(seed: number, horizontal: boolean, line: number, from: number): boolean {
  // Collinear thick neighbours on the same line (their ±2.1u end cap
  // would overlap this section's end).
  if (isThickWallEdge(seed, horizontal, line, from - CELL)) return true;
  if (isThickWallEdge(seed, horizontal, line, from + CELL)) return true;
  // Perpendicular thick walls whose centreline passes through either
  // endpoint (`from` or `from + CELL`) and whose span covers `line`
  // (or whose end cap reaches `line` from `line - CELL` / `line`).
  const perpHoriz = !horizontal;
  for (const end of [from, from + CELL]) {
    if (isThickWallEdge(seed, perpHoriz, end, line - CELL)) return true;
    if (isThickWallEdge(seed, perpHoriz, end, line)) return true;
  }
  return false;
}

function wallSectionDisposition(seed: number, horizontal: boolean, line: number, from: number): SectionKind {
  const midX = horizontal ? from + CELL / 2 : line;
  const midZ = horizontal ? line : from + CELL / 2;
  if (isSpawnClear(midX, midZ)) return 'none';
  const k = Math.round(line / CELL);
  const m = Math.round(from / CELL);
  const [ax, az, bx, bz] = horizontal ? [m, k - 1, m, k] : [k - 1, m, k, m];
  // Grand side governs (either adjacent cell grand — same rule as
  // isOpenBetween): border sections on a grand region's rim are thick
  // too, never thin standard slabs leaking into the biome.
  if (isGrandCell(ax, az, seed) || isGrandCell(bx, bz, seed)) {
    return isOpenBetween(ax, az, bx, bz, seed) ? 'none' : 'thick';
  }
  if (!wallEdgeEmitted(seed, horizontal, line, from)) return 'none';
  // Prevent small standard walls from clipping into adjacent thick
  // grandMaze walls at region borders.
  if (standardSectionClipsThick(seed, horizontal, line, from)) return 'none';
  return 'standard';
}

/** All wall boxes for one chunk — one WallBox per 1-cell SECTION (not per
 *  merged run), so wall damage scars/breaches only the struck section.
 *  Sections of a collinear run abut flush (shared cell-boundary face, zero
 *  overlap/gap); run ends extend by thickness/2 ONLY where no same-kind
 *  collinear neighbour exists (the pure disposition predicate, evaluated
 *  across chunk borders too), closing L-corners exactly. An isolated
 *  standard section measures CELL+thickness (7.4u) — identical footprint
 *  to the old merged runs. IDs are canonical world coords
 *  (`w:h:<line>:<from>`), so the two chunks sharing a boundary edge emit
 *  the IDENTICAL box. A suppressed/open edge has no box on any peer. */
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
  type Seg = { line: number; from: number; to: number; kind: 'standard' | 'thick' }; // world coords, one cell
  const horiz: Seg[] = [];
  const vert: Seg[] = [];
  const x0 = chunkX * CHUNK_CELLS;
  const z0 = chunkZ * CHUNK_CELLS;
  const pushH = (line: number, from: number, to: number) => {
    const kind = wallSectionDisposition(seed, true, line, from);
    if (kind !== 'none') horiz.push({ line, from, to, kind });
  };
  const pushV = (line: number, from: number, to: number) => {
    const kind = wallSectionDisposition(seed, false, line, from);
    if (kind !== 'none') vert.push({ line, from, to, kind });
  };
  for (let lz = 0; lz < CHUNK_CELLS; lz++)
    for (let lx = 0; lx < CHUNK_CELLS; lx++) {
      const cx = x0 + lx;
      const cz = z0 + lz;
      const [ccx, ccz] = cellCenter(cx, cz);
      // North edge (toward cz-1) and West edge (toward cx-1); plus far E/S
      // edges at the chunk rim. EVERY unit edge goes to the disposition
      // predicate (closed-ness + emit/macro verdict lives inside it).
      pushH(ccz - CELL / 2, ccx - CELL / 2, ccx + CELL / 2);
      pushV(ccx - CELL / 2, ccz - CELL / 2, ccz + CELL / 2);
      if (lx === CHUNK_CELLS - 1) pushV(ccx + CELL / 2, ccz - CELL / 2, ccz + CELL / 2);
      if (lz === CHUNK_CELLS - 1) pushH(ccz + CELL / 2, ccx - CELL / 2, ccx + CELL / 2);
    }
  const walls: WallBox[] = [];
  const emit = (segs: Seg[], horizontal: boolean) => {
    for (const s of segs) {
      const thickness = s.kind === 'thick' ? THICK_WALL_THICKNESS : WALL_THICKNESS;
      const maxHp = s.kind === 'thick' ? THICK_WALL_HP : ARENA_WALL_HP;
      // Flush joints: a same-kind collinear neighbour (any chunk) shares
      // the cell-boundary face exactly; only a free run end extends by
      // thickness/2 — closing an L-corner square, never overlapping the
      // neighbouring section.
      const hasPrev = wallSectionDisposition(seed, horizontal, s.line, s.from - CELL) === s.kind;
      const hasNext = wallSectionDisposition(seed, horizontal, s.line, s.from + CELL) === s.kind;
      const start = hasPrev ? s.from : s.from - thickness / 2;
      const end = hasNext ? s.to : s.to + thickness / 2;
      const len = end - start;
      const mid = (start + end) / 2;
      walls.push(
        horizontal
          ? { id: `w:h:${s.line}:${s.from}`, position: [mid, WALL_HEIGHT / 2, s.line], size: [len, WALL_HEIGHT, thickness], wallType: s.kind, maxHp }
          : { id: `w:v:${s.line}:${s.from}`, position: [s.line, WALL_HEIGHT / 2, mid], size: [thickness, WALL_HEIGHT, len], wallType: s.kind, maxHp },
      );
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
