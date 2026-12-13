// Deterministic infinite procedural maze — pure, dependency-free, unit-tested.
// World = grid of cells (CELL units). World is partitioned into blocks of
// CHUNK_CELLS x CHUNK_CELLS cells; each block holds a perfect maze (recursive
// backtracker, seeded per block) with ~22% extra walls removed (braid, so the
// result feels like an open arena with wall avenues, not a tight hedge maze).
// Block boundaries always have >=2 openings, computed from the shared boundary
// id so both neighbours agree. Within a block every cell is connected, and
// every block connects to all 4 neighbours => the whole infinite world is
// connected. Walls are emitted as merged runs (one box per collinear run).
export const WORLD_SEED = 1337;
export const CELL = 6; // world units per maze cell
export const CHUNK_CELLS = 8; // cells per chunk/block (chunk = 48 units)
export const WALL_HEIGHT = 2.2;
export const WALL_THICKNESS = 1.4;
export const SPAWN_CLEAR_RADIUS = 10;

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

/** Spawn plaza + east training avenue: always open, point = wall-edge midpoint. */
export function isSpawnClear(x: number, z: number): boolean {
  if (x * x + z * z < SPAWN_CLEAR_RADIUS * SPAWN_CLEAR_RADIUS) return true;
  return x > -4 && x < 26 && z > -1 && z < 7;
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
  // Braid: knock out ~22% of remaining internal walls.
  for (let lz = 0; lz < n; lz++)
    for (let lx = 0; lx < n; lx++) {
      if (lx < n - 1) {
        const k = `${bx * n + lx},${bz * n + lz},E`;
        if (!open.has(k) && rng() < 0.22) open.add(k);
      }
      if (lz < n - 1) {
        const k = `${bx * n + lx},${bz * n + lz},S`;
        if (!open.has(k) && rng() < 0.22) open.add(k);
      }
    }
  const maze: BlockMaze = { open };
  if (blockCache.size > 512) blockCache.clear();
  blockCache.set(cacheKey, maze);
  return maze;
}

/** Local cell indices (0..CHUNK_CELLS-1) where a block boundary is open. >=2. */
function boundaryOpenings(boundaryIndex: number, alongBlock: number, seed: number, kind: number): number[] {
  const rng = mulberry32(hash32(seed, boundaryIndex, alongBlock, kind));
  const picks = new Set<number>();
  while (picks.size < 2) picks.add(Math.floor(rng() * CHUNK_CELLS));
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
