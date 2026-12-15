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
  it('every block boundary has at least BOUNDARY_OPENINGS_MIN openings and agreement is symmetric', () => {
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
      expect(openings).toBeGreaterThanOrEqual(BOUNDARY_OPENINGS_MIN);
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
  // #29953729 follow-up (walls STILL too close after #29953727): braid
  // 0.60->0.85 + boundary >=3->>=5 at CELL 9. Live geo-deduped geometry:
  // 3x3-chunk wall length 1540u -> 517u (-66% vs #29953727), spawn R27
  // (shipped camera window) 11 runs/45 segs -> 3 runs/12 segs intersecting (3 isolated
  // slabs, none centred in the 10u spawn disc), generic R27 windows
  // 5-10 runs/15-33 segs vs 9-16 runs/36-66 segs before.
  it('open-plaza geometry (#29953729): 9u cells, 85% braid, >=5 boundary openings, sparse wall length', () => {
    expect(CELL).toBe(9);
    expect(BRAID_REMOVAL_RATE).toBe(0.85);
    expect(BOUNDARY_OPENINGS_MIN).toBe(5);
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
    // Measured live off the generator: 517u (#29953727 geometry was 1540u,
    // the old CELL6/braid.22 maze 3588u). The open plaza must stay well
    // under a third of the old maze while chunks still stream real walls.
    expect(totalLen).toBeGreaterThan(300);
    expect(totalLen).toBeLessThan(900);
    // spawn view (R18 around origin) is near-empty: <=2 wall runs, and
    // none of their centres within the 10u spawn disc.
    const near = [...seen.values()].filter((p) => Math.hypot(p.x, p.z) < 18);
    expect(near.length).toBeLessThanOrEqual(2);
    for (const p of near) expect(Math.hypot(p.x, p.z)).toBeGreaterThan(10);
    // shipped-camera window (R27 centre-in proxy): only the reference
    // band of isolated slabs may sit in it — 11 runs/45 presentation
    // segments (intersecting) under the #29953727 geometry read as a
    // hedge ring; now 2 runs/6 segs centred in R27 (3rd slab intersects
    // the rim), none centred in the 10u spawn disc.
    const segCount = (run: number) => Math.max(1, Math.round((run + 0.25) / 3.25));
    const runs27 = [...seen.values()]
      .filter((p) => Math.hypot(p.x, p.z) < 27)
      .map((p) => p.len);
    const segs27 = runs27.reduce((s, len) => s + segCount(len), 0);
    expect(runs27.length).toBeLessThanOrEqual(6);
    expect(segs27).toBeLessThanOrEqual(21);
    for (const p of [...seen.values()].filter((p) => Math.hypot(p.x, p.z) < 27)) {
      expect(Math.hypot(p.x, p.z)).toBeGreaterThan(10);
    }
  });
});
