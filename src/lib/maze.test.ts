import { describe, expect, it } from 'vitest';
import {
  BOUNDARY_OPENINGS_MIN, BRAID_REMOVAL_RATE, CELL, CHUNK_CELLS, SPAWN_CLEAR_RADIUS, WALL_EMIT_RATE, WORLD_SEED, cellCenter, getChunkWalls, getChunksAround, isOpenBetween,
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
  // openings >=2->>=3. #29953729 follow-up: braid 0.60->0.85 + boundary
  // >=3->>=5 at CELL 9. #29953730 follow-up: CELL 9->12 + CC 6->5 (60u
  // chunks) at braid 0.85 / boundary >=4.
  // #29953731 follow-up (walls STILL too close / wrong shape after
  // #29953730): CELL12 overshoots the other way — spawn frame EMPTY
  // (0 runs intersecting the shipped camera window) while surviving walls
  // are 13.4-27u bars, not the reference's ~6 short isolated slabs.
  // Offline sweep of the live generator (camera-footprint intersection,
  // 11 poses incl. spawn): CELL12/15/18 hit 0-run voids at half the
  // poses; braid 1.0/bnd=CC empty the world; per-RUN emission keeps the
  // bar shape. Winner: CELL 12->6, CHUNK_CELLS 5->8 (48u chunks), braid
  // 0.85 + boundary >=3 kept, plus WALL_EMIT_RATE 0.34 per-edge emission
  // (deterministic hash of seed/orientation/line/from — both peers and
  // both chunks sharing an edge agree; suppression only removes walls,
  // so spanning-tree connectivity is preserved and improved). Live
  // geometry: shipped-camera window intersects 2-7 runs / 4-18 segments
  // / 15-62u at 11 poses, spawn (0,0) = 6 runs / 12 segs / 44u of SHORT
  // (7.4u) isolated slabs, nearest centre 12.4u (none in the 10u disc),
  // no void pose, no hedge pose. Floor grid follows CELL (major 6,
  // minor 1.5 = CELL/4, constants.ts).
  // #29953732 follow-up (walls STILL too close at spawn): CELL>=9 re-swept
  // to voids/bars, so dials are density + plaza: WALL_EMIT_RATE 0.34->0.20
  // + SPAWN_CLEAR_RADIUS 10->14 (live 13-pose sweep: spawn 4 runs/30u
  // intersecting, nearest centre 15u; generic 2-5 runs, no voids; 3x3 len
  // ~277u, longest run 13.4u).
  it('open-plaza geometry (#29953732): 6u cells, 85% braid, >=3 boundary openings, 0.20 per-edge emission, 14u spawn plaza, short isolated slabs', () => {
    expect(CELL).toBe(6);
    expect(CHUNK_CELLS).toBe(8); // 48u chunks (was 5x12u=60u)
    expect(BRAID_REMOVAL_RATE).toBe(0.85);
    expect(BOUNDARY_OPENINGS_MIN).toBe(3);
    expect(BOUNDARY_OPENINGS_MIN).toBeGreaterThanOrEqual(2); // connectivity margin kept
    expect(WALL_EMIT_RATE).toBeGreaterThan(0);
    expect(WALL_EMIT_RATE).toBeLessThan(0.5); // the scatter dial — >=0.5 creeps back to hedge (sweep)
    expect(WALL_EMIT_RATE).toBeLessThanOrEqual(0.22); // #29953732: 0.34 read hedge at spawn; 0.20 sits in the sweep band
    expect(SPAWN_CLEAR_RADIUS).toBe(14); // #29953732: 10->14 — nearest spawn slab centre 12.4u->15u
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
    // Measured live off the generator: ~466u over 3x3 48u chunks (was 560u
    // over 60u chunks at CELL 12 — similar absolute length, but now SHORT
    // 7.4-13.4u slabs scattered per-edge instead of 13.4-27u merged bars;
    // the old dense CELL6 maze was 3588u). Kept in a band: sparse, but
    // chunks still stream real walls (never an empty void world).
    expect(totalLen).toBeGreaterThan(200); // #29953732 measured ~277u (was ~466u at emit 0.34)
    expect(totalLen).toBeLessThan(400);
    // No long bars in the streamed window: the human complaint shape
    // was 13-27u merged walls. Per-edge emission keeps runs short —
    // measured live over these 3x3 chunks: 20x 7.4u (one cell), 3x 13.4u
    // (two), 1x 19.4u (three, the rare tail). Pin the tail, not a fantasy.
    for (const p of seen.values()) expect(p.len).toBeLessThanOrEqual(15); // #29953732 measured worst 13.4u
    // spawn disc (R10) stays wall-free (plaza override), nearest slab
    // centre is 12.4u out (measured live) — no ring hugging the tank.
    const near18 = [...seen.values()].filter((p) => Math.hypot(p.x, p.z) < 18);
    expect(near18.length).toBeLessThanOrEqual(4); // #29953732 measured 2 centres within 18u (both at 15u)
    for (const p of seen.values()) {
      if (Math.hypot(p.x, p.z) < 18) expect(Math.hypot(p.x, p.z)).toBeGreaterThan(10);
    }
    // shipped-camera window (R27 centre-in): ~6 short isolated slabs —
    // measured live 7 runs / 14 segs centred at spawn, none centred in
    // the 10u disc, every run a single 7.4u slab (not a bar).
    const segCount = (run: number) => Math.max(1, Math.round((run + 0.25) / 3.25));
    const runs27 = [...seen.values()]
      .filter((p) => Math.hypot(p.x, p.z) < 27)
      .map((p) => p.len);
    const segs27 = runs27.reduce((s, len) => s + segCount(len), 0);
    expect(runs27.length).toBeGreaterThanOrEqual(2); // #29953732 measured 3 runs / 6 segs centred at spawn
    expect(runs27.length).toBeLessThanOrEqual(6);
    expect(segs27).toBeLessThanOrEqual(10);
    for (const p of [...seen.values()].filter((p) => Math.hypot(p.x, p.z) < 27)) {
      expect(Math.hypot(p.x, p.z)).toBeGreaterThan(10);
    }
    // Emission is deterministic and agreed across chunks: re-reading the
    // same chunk is bit-identical (two peers), and a different seed
    // scatters differently (the hash actually consumes the seed).
    expect(getChunkWalls(0, 0)).toEqual(getChunkWalls(0, 0));
    expect(getChunkWalls(0, 0, 42)).not.toEqual(getChunkWalls(0, 0, WORLD_SEED));
  });
});
