// Deterministic infinite procedural maze — pure, dependency-free, unit-tested.
// World = grid of cells (CELL units). World is partitioned into blocks of
// CHUNK_CELLS x CHUNK_CELLS cells; each block holds a perfect maze (recursive
// backtracker, seeded per block) with ~85% extra walls removed (braid), so
// the result reads as isolated short slabs scattered in a big open plaza
// (human directive 2026-12-15: walls too close together / dense hedge maze
// — open it up like docs/reference/arena-view.jpg), not a tight hedge maze.
// Geometry (#29953727): CELL 6->9 and CHUNK_CELLS 8->6 (chunk 48u->54u) with
// braid 0.22->0.60 and >=3 boundary openings (was >=2). The spanning-tree
// guarantee is untouched (every internal edge removal only ADDS openings):
// within a block every cell stays connected and every block connects to all
// 4 neighbours => the whole infinite world is connected. Walls are emitted
// as merged runs (one box per collinear run); presentation segments them
// into <=3u blocks in constants.ts. This changes the world layout for
// everyone identically (deterministic per shared seed) — intended.
// Block boundaries always have >=4 openings, computed from the shared
// boundary id so both neighbours agree.
// #29953729 (human directive 2026-12-15 ~14:3x CET, WALLS STILL TOO CLOSE
// after #29953727): spawn/generic views still read as a hedge ring — the
// 0.60 braid + >=3 boundary openings left most CELL edges walled, and at
// CELL=9 runs centre only ~9-18u apart (9-16 presentation segments crowd
// the R27 spawn frame). Offline geo-deduped sim (R27 ≈ shipped 45° camera
// window, runs intersecting): braid .60/bnd3 = 11 runs/45 segs/150u at
// spawn and 9-16 runs/36-66 segs generic — a maze. braid .85/bnd4 halves
// it (4 runs/15 segs spawn) but generic windows still reach 10 runs/39
// segs; braid .85/bnd5 lands in the reference band everywhere sampled:
// spawn R27 = 3 runs/12 segs/40u in 3 isolated slabs, generic R27 =
// 2-10 runs (12-113u, median ~60u), min distinct-slab surface gap
// >=7.6u (3.7 tank lengths) at every sampled pose. CELL stayed 9 then
// (12u cells overshoot: generic windows hit 0-1 runs — an empty void, not
// the reference ~6 slabs in frame); chunk stayed 54u. Presentation
// unchanged (0.9u segmented slabs; colliders keep full runs).
// #29953730 (human directive follow-up, same day: the shipped spawn view
// STILL read as slabs "too close together" — the 40u of wall centre-in
// ~9u of spawn, plus merged runs arriving at 9u centres, reads as a ring
// hugging the tank even at the geo-deduped counts above): the error in
// #29953727/#29953729 was measuring against generic poses only — the
// spawn frame is THE judged frame, and its nearest slabs sat one CELL
// edge away. Fix geometry, not presentation: CELL 9->12 + CHUNK_CELLS
// 6->5 (chunk 54u->60u) at braid 0.85 / boundary >=4. Authoritative JS
// variant sweep (live generator, geo-deduped, R27 intersecting-run counts
// at 8 poses incl. spawn): braid .85/bnd6 and .92/* at CELL 9 overshoot
// to 0-run voids at some poses (bnd6 at CC=6 opens every boundary edge
// in 1-of-6 cells, braid 1.0 deletes everything) — discarded. CELL 12
// tiles whole cells into single presentation runs; 3x3-chunk wall length
// is ~560u (was 517u) but spread over 60u chunks (3x3 area 32400u2 vs
// 26244u2 — wall density per u2 down ~25-45% and, crucially, every
// remaining run centres >=12u apart instead of 9u), spawn R27 = 2 runs /
// 8 segs / 27u (2 isolated slabs, none in the 10u disc), generic R27 =
// 1-6 runs / 4-24 segs / 13-80u — no void pose, no hedge pose, at every
// sampled pose. Spanning-tree connectivity, >=4 symmetric boundary
// openings and the spawn plaza/avenue overrides are preserved verbatim
// (braid/boundary only ADD openings; the avenue box below is CELL-scaled
// so the p2p/combat lanes stay clear). Floor grid follows CELL
// (constants.ts: GRID_MAJOR 12, GRID_MINOR 3 = CELL/4) so majors still
// sit on cell edges.
export const WORLD_SEED = 1337;
export const CELL = 12; // world units per maze cell (#29953727: 6->9; #29953730: 9->12 — slab centres a full tank-plaza apart, see header)
export const CHUNK_CELLS = 5; // cells per chunk/block (chunk = 60 units; was 6x9u=54u, #29953730)
export const WALL_HEIGHT = 2.2;
export const WALL_THICKNESS = 1.4;
export const SPAWN_CLEAR_RADIUS = 10;
/** Braid: fraction of remaining internal walls knocked out after the spanning
 *  tree (#29953727: 0.22->0.60; #29953729: 0.60->0.85; #29953730: stays 0.85 —
 *  the spacing now comes from CELL 12, see header). */
export const BRAID_REMOVAL_RATE = 0.85;
/** Minimum openings on every block boundary (was 2, then 3, then 5): shared, both
 *  neighbours agree; the connectivity guarantee needs only >=1, we keep >=4
 *  (#29953730: >=5 at CC=5 empties whole boundaries — the reference band is >=4). */
export const BOUNDARY_OPENINGS_MIN = 4;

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
 *  Avenue box is CELL-scaled (#29953727): with CELL=12 the z band (-1, 12+1) is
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
  // Braid: knock out ~85% of remaining internal walls (#29953729 — was 60%;
  // the spanning tree above already guarantees connectivity, removals only
  // open the arena up further).
  for (let lz = 0; lz < n; lz++)
    for (let lx = 0; lx < n; lx++) {
      if (lx < n - 1) {
        const k = `${bx * n + lx},${bz * n + lz},E`;
        if (!open.has(k) && rng() < BRAID_REMOVAL_RATE) open.add(k);
      }
      if (lz < n - 1) {
        const k = `${bx * n + lx},${bz * n + lz},S`;
        if (!open.has(k) && rng() < BRAID_REMOVAL_RATE) open.add(k);
      }
    }
  const maze: BlockMaze = { open };
  if (blockCache.size > 512) blockCache.clear();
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

/** All wall boxes (merged collinear runs) for one chunk. Deterministic. */
export function getChunkWalls(chunkX: number, chunkZ: number, seed = WORLD_SEED): WallBox[] {
  type Seg = { line: number; from: number; to: number }; // world coords along the run
  const horiz: Seg[] = [];
  const vert: Seg[] = [];
  const x0 = chunkX * CHUNK_CELLS;
  const z0 = chunkZ * CHUNK_CELLS;
  for (let lz = 0; lz < CHUNK_CELLS; lz++)
    for (let lx = 0; lx < CHUNK_CELLS; lx++) {
      const cx = x0 + lx;
      const cz = z0 + lz;
      const [ccx, ccz] = cellCenter(cx, cz);
      // North edge (toward cz-1) and West edge (toward cx-1); plus far E/S edges.
      if (!isOpenBetween(cx, cz, cx, cz - 1, seed))
        horiz.push({ line: ccz - CELL / 2, from: ccx - CELL / 2, to: ccx + CELL / 2 });
      if (!isOpenBetween(cx, cz, cx - 1, cz, seed))
        vert.push({ line: ccx - CELL / 2, from: ccz - CELL / 2, to: ccz + CELL / 2 });
      if (lx === CHUNK_CELLS - 1 && !isOpenBetween(cx, cz, cx + 1, cz, seed))
        vert.push({ line: ccx + CELL / 2, from: ccz - CELL / 2, to: ccz + CELL / 2 });
      if (lz === CHUNK_CELLS - 1 && !isOpenBetween(cx, cz, cx, cz + 1, seed))
        horiz.push({ line: ccz + CELL / 2, from: ccx - CELL / 2, to: ccx + CELL / 2 });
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
  return walls;
}

/** Chunk coords in a (2r+1)x(2r+1) block around a world position, centre first. */
export function getChunksAround(x: number, z: number, radius = 1): [number, number][] {
  const [cx, cz] = chunkOfWorld(x, z);
  const out: [number, number][] = [];
  for (let dz = -radius; dz <= radius; dz++)
    for (let dx = -radius; dx <= radius; dx++) out.push([cx + dx, cz + dz]);
  return out;
}
