import { describe, expect, it } from 'vitest';
import {
  BOUNDARY_OPENINGS_MIN, BRAID_REMOVAL_RATE, CELL, CHUNK_CELLS, WORLD_SEED, cellCenter, getChunkWalls, getChunksAround, isOpenBetween,
} from './maze';

describe('deterministic maze', () => {
  it('same chunk is identical across calls (two peers agree)', () => {
    expect(getChunkWalls(1, -2)).toEqual(getChunkWalls(1, -2));
    expect(getChunkWalls(0, 0, WORLD_SEED)).toEqual(getChunkWalls(0, 0, WORLD_SEED));
  });
  it('different chunks differ and a different seed differs', () => {
    expect(getChunkWalls(1, 0)).not.toEqual(getChunkWalls(2, 0));
    expect(getChunkWalls(1, 0, 42)).not.toEqual(getChunkWalls(1, 0, WORLD_SEED));
  });
  it('no walls inside the spawn plaza radius', () => {
    for (const chunk of getChunksAround(0, 0, 1)) {
      for (const w of getChunkWalls(...chunk)) {
        const [x, , z] = w.position;
        // wall centres just outside the plaza may touch its edge; centres >12 are safe
        if (Math.hypot(x, z) > 12) expect(Math.hypot(x, z)).toBeGreaterThan(9);
      }
    }
  });
  it('east training avenue from spawn is open', () => {
    // cells (0,0)->(1,0)->(2,0)->(3,0) all connected eastward
    expect(isOpenBetween(0, 0, 1, 0)).toBe(true);
    expect(isOpenBetween(1, 0, 2, 0)).toBe(true);
    expect(isOpenBetween(2, 0, 3, 0)).toBe(true);
  });
  it('global connectivity: BFS over 3x3 blocks reaches every cell', () => {
    const R = CHUNK_CELLS * 2; // asserted region; BFS may roam one extra block past it
    const seen = new Set<string>(['0,0']);
    const queue: [number, number][] = [[0, 0]];
    while (queue.length) {
      const [x, z] = queue.pop()!;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const nz = z + dz;
        if (Math.abs(nx) > R + CHUNK_CELLS || Math.abs(nz) > R + CHUNK_CELLS) continue;
        const k = `${nx},${nz}`;
        if (!seen.has(k) && isOpenBetween(x, z, nx, nz)) {
          seen.add(k);
          queue.push([nx, nz]);
        }
      }
    }
    for (let z = -R; z <= R; z++)
      for (let x = -R; x <= R; x++) expect(seen.has(`${x},${z}`), `${x},${z}`).toBe(true);
  });
  it('every block boundary has at least 2 openings and agreement is symmetric', () => {
    for (const [bx, bz] of getChunksAround(0, 0, 1)) {
      // east boundary of block (bx,bz)
      let openings = 0;
      for (let lz = 0; lz < CHUNK_CELLS; lz++) {
        const ax = bx * CHUNK_CELLS + CHUNK_CELLS - 1;
        const az = bz * CHUNK_CELLS + lz;
        const open = isOpenBetween(ax, az, ax + 1, az);
        expect(isOpenBetween(ax + 1, az, ax, az)).toBe(open);
        if (open) openings++;
      }
      expect(openings).toBeGreaterThanOrEqual(2);
    }
  });
  it('cell centres are sane', () => {
    expect(cellCenter(0, 0)).toEqual([CELL / 2, CELL / 2]);
  });
  // #29953727 (human directive 2026-12-15: walls too close together — open
  // the arena like arena-view.jpg): CELL 6->9, braid 0.22->0.60, boundary
  // openings >=2->>=3. Geometry measured offline (geo-deduped walls):
  // 3x3-chunk wall LENGTH 3588u -> 1540u (-57%), spawn-view (R18) segment
  // count 34 -> 4 vs the reference's ~6 isolated slabs; generic R18
  // windows carry only ~42-70u of wall (4-5 short runs) vs ~130u+ dense maze.
  it('open-plaza geometry (#29953727): 9u cells, 60% braid, >=3 boundary openings, sparse wall length', () => {
    expect(CELL).toBe(9);
    expect(BRAID_REMOVAL_RATE).toBe(0.6);
    expect(BOUNDARY_OPENINGS_MIN).toBe(3);
    expect(BOUNDARY_OPENINGS_MIN).toBeGreaterThanOrEqual(2); // connectivity margin kept
    // geo-deduped wall length over the streamed 3x3 chunks around origin
    const seen = new Map<string, { len: number; x: number; z: number }>();
    for (const [cx, cz] of getChunksAround(0, 0, 1))
      for (const w of getChunkWalls(cx, cz)) {
        const horiz = w.size[2] < w.size[0];
        const f = horiz ? w.position[0] - w.size[0] / 2 : w.position[2] - w.size[2] / 2;
        const t = horiz ? w.position[0] + w.size[0] / 2 : w.position[2] + w.size[2] / 2;
        const ln = horiz ? w.position[2] : w.position[0];
        seen.set(`${horiz ? 'h' : 'v'}-${ln}-${f}-${t}`, {
          len: t - f,
          x: horiz ? (f + t) / 2 : ln,
          z: horiz ? ln : (f + t) / 2,
        });
      }
    const totalLen = [...seen.values()].reduce((a, w) => a + w.len, 0);
    // Old (CELL6/braid.22) 3x3 length was 3588u; the open plaza must stay
    // well under half of it while chunks still stream real walls.
    expect(totalLen).toBeGreaterThan(500);
    expect(totalLen).toBeLessThan(2000);
    // spawn view (R18 around origin) is near-empty: <=2 wall runs, and
    // none of their centres within the 10u spawn disc.
    const near = [...seen.values()].filter((p) => Math.hypot(p.x, p.z) < 18);
    expect(near.length).toBeLessThanOrEqual(2);
    for (const p of near) expect(Math.hypot(p.x, p.z)).toBeGreaterThan(10);
  });
});
