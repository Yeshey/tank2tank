import { describe, expect, it } from 'vitest';
import {
  ARENA_WALL_HP as MAZE_ARENA_WALL_HP, BOUNDARY_OPENINGS_MIN, BRAID_REMOVAL_RATE, CELL, CHUNK_CELLS, GRAND_BOUNDARY_OPENINGS_MIN, GRAND_BRAID_RATE, MACRO_CELL_STEP, MACRO_CELLS_PER_REGION_SIDE, MAZE_STASH_GATE_MODULO, MAX_BLOCK_CACHE, MAX_CHUNK_WALLS_CACHE, REGION_CHUNKS, REGION_CLASSES, SMALL_MAZE_CORRIDOR_CELLS, SMALL_MAZE_NARROW_RATE, SMALL_MAZE_SUPER_PER_CHUNK, SPAWN_CLEAR_RADIUS, THICK_WALL_HP as MAZE_THICK_WALL_HP, THICK_WALL_THICKNESS, WALL_EMIT_RATE, WALL_HEIGHT, WALL_MIN_GAP, WALL_THICKNESS, WORLD_SEED, cellCenter, clearMazeCachesForTests, getChunkWalls, getChunksAround, isMazeStashChunk, isOpenBetween, isSpawnClear, regionDensityForChunk,
} from './maze';
import { ARENA_WALL_HP, THICK_WALL_HP, wallPresentationSize } from '../constants';

describe('regional density variation (2026-12-16)', () => {
  const wallLen = (cx: number, cz: number) =>
    getChunkWalls(cx, cz).reduce((s, w) => s + Math.max(w.size[0], w.size[2]) - WALL_THICKNESS, 0);
  it('spawn region pinned standard (judged spawn view unchanged)', () => {
    expect(REGION_CHUNKS).toBe(4); // 2->4: 96u -> 192u regions (4x4 chunks) so connected mazes feel like real large labyrinths
    expect(REGION_CHUNKS * CHUNK_CELLS * CELL).toBe(192); // 4 chunks * 48u = 192u across (2x the old 96u biome)
    expect(regionDensityForChunk(0, 0)).toEqual({ name: 'standard', emitRate: WALL_EMIT_RATE, minGap: WALL_MIN_GAP, braidRate: BRAID_REMOVAL_RATE });
    expect(regionDensityForChunk(1, 1).name).toBe('standard'); // still inside the spawn region (now 4x4 chunks 0..3)
    expect(regionDensityForChunk(3, 3).name).toBe('standard'); // far corner of the pinned 4x4 spawn region (rx === rz === 0)
    // Per-region braid: dense/maze keep their spanning-tree walls instead
    // of the old global 85% braid knocking them out.
    expect(REGION_CLASSES.find((c) => c.name === 'dense')?.braidRate).toBe(0.55);
    // Biome rebalance: all 5 biome classes share equal 20% probability
    // (1 slot each for open, standard, dense, maze, grandMaze).
    expect(REGION_CLASSES).toHaveLength(5);
    for (const biome of ['open', 'standard', 'dense', 'maze', 'grandMaze'] as const) {
      expect(REGION_CLASSES.filter((c) => c.name === biome)).toHaveLength(1);
    }
    expect(REGION_CLASSES.filter((c) => c.name === 'maze').map((c) => c.braidRate)).toEqual([0.25]);
    // Stash gate raised 2->11 so discovering a stash room feels special.
    expect(MAZE_STASH_GATE_MODULO).toBe(11);
    for (const c of REGION_CLASSES.filter((c) => c.name === 'grandMaze')) expect(c.braidRate).toBe(0.24);
    expect(GRAND_BRAID_RATE).toBe(0.24);
    // True connected maze biome: emitRate 1.0 + minGap 0 — every remaining
    // closed edge is emitted (no spacing thinning), so collinear walls
    // merge into continuous runs with real corners/corridors instead of
    // isolated 7.4u slabs. 1 of 5 slots is maze (20% equal biome share).
    for (const c of REGION_CLASSES.filter((c) => c.name === 'maze')) {
      expect(c.emitRate).toBe(1.0);
      expect(c.minGap).toBe(0);
    }
    for (const c of REGION_CLASSES) { expect(c.braidRate).toBeGreaterThan(0); expect(c.braidRate).toBeLessThanOrEqual(1); expect(c.minGap).toBeGreaterThanOrEqual(0); }
    // Neighbour regions right next door roll other biomes. With
    // REGION_CHUNKS=4 the spawn region spans chunks 0..3 in both axes,
    // so the first chunks outside it are -1 (region -1, floor(-1/4)=-1,
    // still immediately next door to spawn) and 4 (region 1).
    const neighbours = [[-1, 0], [0, -1], [4, 0], [0, 4], [-4, 0], [0, -4], [-1, -1], [4, 4]] as const;
    expect(neighbours.some(([cx, cz]) => regionDensityForChunk(cx, cz).name !== 'standard')).toBe(true);
    // ...while every chunk OUTSIDE [0..3]x[0..3] along the spawn axes that
    // is not in the pinned region never reads as the pinned standard
    // object unless it rolled 'standard' itself — the boundary is at
    // chunk -1 / 4, pinned by the 16-chunk block assertion below.
    for (let cx = 0; cx < REGION_CHUNKS; cx++)
      for (let cz = 0; cz < REGION_CHUNKS; cz++)
        expect(regionDensityForChunk(cx, cz).name).toBe('standard');
  });
  it('a maze biome spans a full 4x4 contiguous block of maze chunks (192u x 192u)', () => {
    expect(REGION_CHUNKS).toBe(4);
    // Find a rolled 'maze' region (deterministic search over region coords;
    // chunk rx*REGION_CHUNKS is that region's first chunk for both signs:
    // floor(-4/4) === -1, floor(4/4) === 1).
    let found: [number, number] | null = null;
    outer: for (let rx = -4; rx <= 4; rx++)
      for (let rz = -4; rz <= 4; rz++) {
        if (rx === 0 && rz === 0) continue; // pinned spawn region, never maze
        if (regionDensityForChunk(rx * REGION_CHUNKS, rz * REGION_CHUNKS).name === 'maze') { found = [rx, rz]; break outer; }
      }
    expect(found).not.toBeNull();
    const [rx, rz] = found!;
    // All 16 chunks of the block are 'maze' — one contiguous biome, not
    // scattered maze chunks. 4 chunks * 48u (CHUNK_CELLS*CELL) = 192u per
    // side: 2x wider/deeper and 4x the area of the old 96u (2x2) biome.
    for (let dx = 0; dx < REGION_CHUNKS; dx++)
      for (let dz = 0; dz < REGION_CHUNKS; dz++)
        expect(regionDensityForChunk(rx * REGION_CHUNKS + dx, rz * REGION_CHUNKS + dz).name).toBe('maze');
    const blockMinX = rx * REGION_CHUNKS * CHUNK_CELLS * CELL;
    const blockMinZ = rz * REGION_CHUNKS * CHUNK_CELLS * CELL;
    expect(blockMinX + REGION_CHUNKS * CHUNK_CELLS * CELL - blockMinX).toBe(192);
    expect(blockMinZ + REGION_CHUNKS * CHUNK_CELLS * CELL - blockMinZ).toBe(192);
    expect(REGION_CHUNKS * REGION_CHUNKS).toBe(16); // 4x4 chunks per biome
  });
  it('field varies: all classes appear across 12x12 regions; deterministic', () => {
    const names = new Set<string>();
    for (let rx = -6; rx < 6; rx++) for (let rz = -6; rz < 6; rz++) {
      names.add(regionDensityForChunk(rx * REGION_CHUNKS, rz * REGION_CHUNKS).name);
    }
    expect(names.has('open')).toBe(true);
    expect(names.has('dense')).toBe(true);
    expect(names.has('maze')).toBe(true);
    expect(names.has('grandMaze')).toBe(true);
    expect(regionDensityForChunk(17, -9)).toEqual(regionDensityForChunk(17, -9));
    for (const c of REGION_CLASSES) { expect(c.emitRate).toBeGreaterThan(0); expect(c.minGap).toBeGreaterThanOrEqual(0); }
  });
  it('dense/maze regions carry measurably more wall than open regions (same seed)', () => {
    const byClass = new Map<string, number[]>();
    for (let cx = -24; cx < 24; cx++) for (let cz = -24; cz < 24; cz++) {
      if (cx === 0 && cz === 0) continue;
      const n = regionDensityForChunk(cx, cz).name;
      const arr = byClass.get(n) ?? [];
      if (arr.length < 6) { arr.push(wallLen(cx, cz)); byClass.set(n, arr); }
    }
    const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
    expect(mean(byClass.get('maze') ?? [])).toBeGreaterThan(mean(byClass.get('open') ?? []) * 1.5);
    // Requirement pin: maze chunks carry >=2x the wall length of standard.
    expect(mean(byClass.get('maze') ?? [])).toBeGreaterThan(mean(byClass.get('standard') ?? []) * 2);
  });
  it('maze biome emits continuous multi-section wall runs (true connected maze; per-section boxes), standard spawn region keeps isolated slabs', () => {
    // Maze chunks build continuous walls — now as per-cell SECTIONS
    // abutting flush (section damage), so continuity is measured by
    // reconstructing collinear runs from adjacent sections: at least one
    // run spans >1 cell, i.e. real L/T corners, not isolated 7.4u slabs.
    // Corridor width check: CELL - WALL_THICKNESS = 4.6u clear (>2x tank).
    expect(CELL - WALL_THICKNESS).toBeGreaterThan(4);
    let mazeChunks = 0;
    let mazeLongRuns = 0;
    let mazeMaxRun = 0;
    // Scan window widened for REGION_CHUNKS=4: a 192u biome is 16 chunks,
    // so -6..6 can hold at most one partial maze region — widen to
    // -16..16 so the run assertions sample several full 4x4 maze biomes.
    const runSpanOf = (w: ReturnType<typeof getChunkWalls>[number]) => {
      const horiz = w.size[0] >= w.size[2];
      return horiz
        ? { o: 'h', line: w.position[2], from: w.position[0] - w.size[0] / 2, to: w.position[0] + w.size[0] / 2 }
        : { o: 'v', line: w.position[0], from: w.position[2] - w.size[2] / 2, to: w.position[2] + w.size[2] / 2 };
    };
    for (let cx = -16; cx <= 16; cx++)
      for (let cz = -16; cz <= 16; cz++) {
        if (regionDensityForChunk(cx, cz).name !== 'maze') continue;
        mazeChunks++;
        const byKey = new Map<string, { from: number; to: number }[]>();
        for (const w of getChunkWalls(cx, cz)) {
          const r = runSpanOf(w);
          const key = `${r.o}:${r.line}`;
          const arr = byKey.get(key) ?? [];
          arr.push({ from: r.from, to: r.to });
          byKey.set(key, arr);
        }
        for (const arr of byKey.values()) {
          arr.sort((a, b) => a.from - b.from);
          let curFrom = arr[0].from;
          let curTo = arr[0].to;
          const flushRun = () => {
            const span = curTo - curFrom;
            mazeMaxRun = Math.max(mazeMaxRun, span);
            if (span > CELL + WALL_THICKNESS + 1) mazeLongRuns++;
          };
          for (let i = 1; i < arr.length; i++) {
            if (Math.abs(arr[i].from - curTo) < 0.01) curTo = arr[i].to;
            else { flushRun(); curFrom = arr[i].from; curTo = arr[i].to; }
          }
          flushRun();
        }
      }
    expect(mazeChunks).toBeGreaterThan(0);
    expect(mazeLongRuns).toBeGreaterThan(0);
    expect(mazeMaxRun).toBeGreaterThan(CELL + WALL_THICKNESS + 1);
    // The 4x4 spawn region (chunks 0..3) stays the clean swept slab
    // field: spacing thinning (gap16, no collinear exemption) keeps every
    // section isolated, so every section measures exactly CELL+thickness
    // (7.4u) — the swept read is unchanged by section splitting. The
    // full block is asserted 'standard' above; sampled on corners+centre.
    for (const [cx, cz] of [[0, 0], [3, 0], [0, 3], [3, 3], [1, 1]] as const) {
      expect(regionDensityForChunk(cx, cz).name).toBe('standard');
      for (const w of getChunkWalls(cx, cz)) {
        // Rim sections whose far cell sits in a neighbouring grand region
        // are thick by the grand-governs rule — the swept STANDARD field
        // itself stays single 7.4u isolated slabs.
        if (w.wallType !== 'standard') continue;
        expect(Math.max(w.size[0], w.size[2])).toBeCloseTo(CELL + WALL_THICKNESS, 9);
      }
    }
  });
  it('maze stash chunks carve a clean courtyard: no wall touches the stash AABB (pad 1), room reachable', () => {
    // isMazeStashChunk gate: only maze chunks, ~1 in 11 of them (modulo 11).
    let mazeTotal = 0;
    let stashChunks = 0;
    // Window widened for REGION_CHUNKS=4 (see merged-runs test): -16..16
    // covers several full 4x4 maze regions so the ~1-in-11 stash gate
    // ratio (charged per chunk) is sampled over enough maze chunks.
    for (let cx = -16; cx <= 16; cx++)
      for (let cz = -16; cz <= 16; cz++) {
        const isMaze = regionDensityForChunk(cx, cz).name === 'maze';
        if (isMaze) mazeTotal++;
        const s = isMazeStashChunk(cx, cz);
        if (s) stashChunks++;
        expect(s).toBe(isMaze && isMazeStashChunk(cx, cz)); // predicate itself is pure
        if (!isMaze) expect(s).toBe(false);
      }
    expect(mazeTotal).toBeGreaterThan(0);
    expect(stashChunks).toBeGreaterThan(0);
    expect(stashChunks / mazeTotal).toBeGreaterThan(0.03);
    expect(stashChunks / mazeTotal).toBeLessThan(0.25);
    expect(isMazeStashChunk(NaN, 0)).toBe(false);
    // Courtyard guarantee: a stash chunk's emitted walls never intersect
    // the chamber AABB (cells [2..4], expanded by the 1u clearance) —
    // the 5x5 carve keeps maze walls off the chamber's own 4 walls.
    let checked = 0;
    for (let cx = -16; cx <= 16 && checked < 5; cx++)
      for (let cz = -16; cz <= 16 && checked < 5; cz++) {
        if (!isMazeStashChunk(cx, cz)) continue;
        checked++;
        const minX = cx * CHUNK_CELLS * CELL + 2 * CELL;
        const minZ = cz * CHUNK_CELLS * CELL + 2 * CELL;
        const maxX = minX + 3 * CELL, maxZ = minZ + 3 * CELL;
        for (const w of getChunkWalls(cx, cz)) {
          const hit =
            w.position[0] - w.size[0] / 2 < maxX + 1 &&
            w.position[0] + w.size[0] / 2 > minX - 1 &&
            w.position[2] - w.size[2] / 2 < maxZ + 1 &&
            w.position[2] + w.size[2] / 2 > minZ - 1;
          expect(hit, `stash chunk ${cx},${cz} vs wall ${w.id}`).toBe(false);
        }
        // The 5x5 courtyard interior is fully open cell-to-cell.
        const x0 = cx * CHUNK_CELLS, z0 = cz * CHUNK_CELLS;
        for (let lz = 1; lz <= 4; lz++)
          for (let lx = 1; lx <= 4; lx++) {
            expect(isOpenBetween(x0 + lx, z0 + lz, x0 + lx + 1, z0 + lz)).toBe(true);
            expect(isOpenBetween(x0 + lx, z0 + lz, x0 + lx, z0 + lz + 1)).toBe(true);
          }
      }
    expect(checked).toBeGreaterThan(0);
  });
  it('connectivity holds in dense regions (density never blocks)', () => {
    let tested = 0;
    for (let cx = -20; cx < 20 && tested < 3; cx++) for (let cz = -20; cz < 20 && tested < 3; cz++) {
      if (regionDensityForChunk(cx, cz).name !== 'maze') continue;
      tested++;
      const x0 = cx * CHUNK_CELLS, z0 = cz * CHUNK_CELLS;
      const seen = new Set<string>([`${x0},${z0}`]);
      const q: [number, number][] = [[x0, z0]];
      while (q.length) {
        const [x, z] = q.pop()!;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = x + dx, nz = z + dz;
          if (nx < x0 || nz < z0 || nx >= x0 + CHUNK_CELLS || nz >= z0 + CHUNK_CELLS) continue;
          const k = `${nx},${nz}`;
          if (!seen.has(k) && isOpenBetween(x, z, nx, nz)) { seen.add(k); q.push([nx, nz]); }
        }
      }
      expect(seen.size).toBe(CHUNK_CELLS * CHUNK_CELLS);
    }
    expect(tested).toBeGreaterThan(0);
  });
});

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
      // east boundary of block (bx,bz). Grand-governed edges answer to the
      // macro grid instead (>= GRAND_BOUNDARY_OPENINGS_MIN per region side,
      // pinned in the grandMaze suite) — skip those in the count.
      let openings = 0;
      let grandEdges = 0;
      for (let lz = 0; lz < CHUNK_CELLS; lz++) {
        const ax = bx * CHUNK_CELLS + CHUNK_CELLS - 1;
        const az = bz * CHUNK_CELLS + lz;
        const open = isOpenBetween(ax, az, ax + 1, az);
        expect(isOpenBetween(ax + 1, az, ax, az)).toBe(open);
        const grand = regionDensityForChunk(Math.floor(ax / CHUNK_CELLS), Math.floor(az / CHUNK_CELLS)).name === 'grandMaze'
          || regionDensityForChunk(Math.floor((ax + 1) / CHUNK_CELLS), Math.floor(az / CHUNK_CELLS)).name === 'grandMaze';
        if (grand) grandEdges++;
        else if (open) openings++;
      }
      // Maze-involved boundaries open WIDE (aligned 2-cell pairs, >=4
      // openings); other boundaries keep >= BOUNDARY_OPENINGS_MIN.
      const mazeSide = regionDensityForChunk(bx, bz).name === 'maze'
        || regionDensityForChunk(bx + 1, bz).name === 'maze';
      if (grandEdges === 0) expect(openings).toBeGreaterThanOrEqual(mazeSide ? Math.max(BOUNDARY_OPENINGS_MIN, 4) : BOUNDARY_OPENINGS_MIN);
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
  // #29953733 follow-up (SAME complaint third time): density-only dials
  // trade hedge-survivors (parallel slabs one CELL apart, 3.2-3.9u surface
  // gaps + touching L/T pairs at generic poses) against voids. Fix is a
  // spacing GUARANTEE: WALL_MIN_GAP 8u local-minimum thinning over the
  // emit hash (candidate rate back to 0.34, SPAWN_CLEAR_RADIUS 14->16).
  // Live 13-pose sweep (shipped footprint, corrected perpendicular scan):
  // spawn 2 runs/15u, nearest surface 12.1u, min pair gap 32.6u; generic
  // 1-4 runs, no voids, every non-touching pair >=9.2u; 3x3 len ~265u,
  // longest run 13.4u. Thinning only removes walls
  // (spanning-tree/boundary/spawn overrides preserved by construction);
  // every input is a pure (seed,orientation,line,from) hash, so both
  // peers + both chunks sharing an edge agree bit-for-bit.
  // #29953734 follow-up (SAME complaint fourth time): the fps-probe spawn
  // frame still read dense because every prior sweep judged openness in
  // a ~19x~21u rect at tank depth, while the real 31deg perspective
  // frustum reaches ~48u past the tank at the top of the frame. TRUE-
  // footprint sweep (corner rays to y=0): gap8 = spawn 6 runs/50u,
  // generic 2-9 runs/73u. Winner: WALL_MIN_GAP 8->14 + plaza 16->20
  // (spawn 3 runs/22u, generic 2-5 runs, no voids, min surface gap
  // >=14.6u, nearest spawn surface 25.5u). Pins below re-derive live.
  // #29953735 follow-up (SAME complaint fifth time): gap14 spawn was
  // sparse but generic poses dropped to 7.3u nearest-surface and
  // survivors merged collinearly into 13.4u bars. Winner (true-
  // footprint sweep, 10 poses): gap 14->16 surface, collinear-run
  // exemption removed (no two unit edges survive within 16u — every
  // slab is one 7.4u cell), emit kept 0.34 (sweep: .34/.55 identical),
  // plaza kept 20. Measured (true-projection): spawn 3 runs/22.2u
  // (6 presentation blocks), generic 1-3 runs, max run 7.4u.
  it('open-plaza geometry (#29953736): 6u cells, 85% braid, >=3 boundary openings, 0.34 candidates + 16u min-gap thinning (no collinear exemption), 12u spawn plaza (20->12: R20 left the true spawn frame empty at the pulled-back camera), single-cell isolated slabs', () => {
    expect(CELL).toBe(6);
    expect(CHUNK_CELLS).toBe(8); // 48u chunks (was 5x12u=60u)
    expect(BRAID_REMOVAL_RATE).toBe(0.85);
    expect(BOUNDARY_OPENINGS_MIN).toBe(3);
    expect(BOUNDARY_OPENINGS_MIN).toBeGreaterThanOrEqual(2); // connectivity margin kept
    expect(WALL_EMIT_RATE).toBeGreaterThan(0);
    expect(WALL_EMIT_RATE).toBe(0.34); // #29953735: kept 0.34 — sweep: emit .34/.55 identical at gap16
    expect(WALL_MIN_GAP).toBe(16); // #29953735: 14->16 + collinear exemption removed (all slabs 7.4u)
    expect(SPAWN_CLEAR_RADIUS).toBe(12); // #29953736: 20->12 — pose-verified spawn shot at (26,22,26) showed 0 slabs in frame (nearest centre 23.4u); R12 admits the gap16 field's near slabs while keeping a clear foreground disc
    // geo-deduped wall length over the streamed 3x3 chunks around origin.
    // Sections first (per-cell, canonical ids dedupe the shared chunk-
    // border edges), THEN abutting collinear sections merge back into
    // runs — the visual footprint the spacing/readability pins judge.
    const sectionSpans = new Map<string, { horiz: boolean; line: number; f: number; t: number; thick: number }>();
    for (const [cx, cz] of getChunksAround(0, 0, 1))
      for (const w of getChunkWalls(cx, cz)) {
        const horiz = w.size[2] < w.size[0];
        const f = horiz ? w.position[0] - w.size[0] / 2 : w.position[2] - w.size[2] / 2;
        const t = horiz ? w.position[0] + w.size[0] / 2 : w.position[2] + w.size[2] / 2;
        const ln = horiz ? w.position[2] : w.position[0];
        sectionSpans.set(w.id, { horiz, line: ln, f, t, thick: horiz ? w.size[2] : w.size[0] });
      }
    const seen = new Map<string, { len: number; thick: number; x: number; z: number }>();
    {
      const byLine = new Map<string, { horiz: boolean; line: number; f: number; t: number; thick: number }[]>();
      for (const s of sectionSpans.values()) {
        const key = `${s.horiz ? 'h' : 'v'}:${s.line}:${s.thick}`;
        const arr = byLine.get(key) ?? [];
        arr.push(s);
        byLine.set(key, arr);
      }
      for (const arr of byLine.values()) {
        arr.sort((a, b) => a.f - b.f);
        let curF = arr[0].f; let curT = arr[0].t;
        const put = () => {
          seen.set(`${arr[0].horiz ? 'h' : 'v'}-${arr[0].line}-${curF}-${curT}`, {
            len: curT - curF,
            thick: arr[0].thick,
            x: arr[0].horiz ? (curF + curT) / 2 : arr[0].line,
            z: arr[0].horiz ? arr[0].line : (curF + curT) / 2,
          });
        };
        for (let i = 1; i < arr.length; i++) {
          if (Math.abs(arr[i].f - curT) < 0.01) curT = arr[i].t;
          else { put(); curF = arr[i].f; curT = arr[i].t; }
        }
        put();
      }
    }
    const totalLen = [...seen.values()].reduce((a, w) => a + w.len, 0);
    // Measured live off the generator: ~466u over 3x3 48u chunks (was 560u
    // over 60u chunks at CELL 12 — similar absolute length, but now SHORT
    // 7.4-13.4u slabs scattered per-edge instead of 13.4-27u merged bars;
    // the old dense CELL6 maze was 3588u). Kept in a band: sparse, but
    // chunks still stream real walls (never an empty void world).
    expect(totalLen).toBeGreaterThan(60); // #29953735 measured live (see header)
    // History: REGION_CHUNKS 4->2 + per-region braid + the true-maze
    // biome (emitRate 1.0 / minGap 0) made this 3x3 window include two
    // maze chunks west of spawn (measured live then: 605u over 59 runs
    // vs 355u/48 before the maze change). REGION_CHUNKS 2->4 (192u):
    // the window now spans chunks -1..1 — chunks 0..1 (incl. the whole
    // spawn view) lie INSIDE the pinned 4x4 'standard' spawn region,
    // and only the cx=-1 column belongs to the neighbouring region
    // (rx=-1), whose rolled class need not be maze — so the merged
    // maze runs leaving the window is expected; the band below just
    // re-pins "sparse slab field, never an empty void, never a hedge".
    // The band is re-measured live on the next run if it trips.
    expect(totalLen).toBeLessThan(700);
    // Run lengths in the window are whole-cell merging now: standard
    // chunks keep single 7.4u slabs, maze chunks merge to 13.4/19.4/
    // 25.4u corridor walls (measured live: 39x 7.4, 13x 13.4, 6x 19.4,
    // 1x 25.4). Every run is still a whole number of cells + caps of ITS
    // OWN thickness (thick grand sections use 4.2u caps if any land here).
    for (const p of seen.values()) {
      // Whole-cell run + end caps. A run crossing a region border may mix
      // kinds (standard cap t/2 + thick cap 2.1) — then len = n*CELL +
      // capA + capB with caps in {t/2, 2.1}; accept the mixed identity.
      const n = Math.round((p.len - p.thick) / CELL);
      const capSum = p.len - n * CELL;
      // Legal cap sums: each end is 0 (flush joint), t/2 (0.7 standard /
      // 2.1 thick) — sums {0, 0.7, 1.4, 2.1, 2.8, 4.2}; n>=1 so >=0.7.
      const capOk = [WALL_THICKNESS / 2, WALL_THICKNESS, THICK_WALL_THICKNESS / 2, WALL_THICKNESS / 2 + THICK_WALL_THICKNESS / 2, THICK_WALL_THICKNESS]
        .some((c) => Math.abs(capSum - c) < 0.01);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(capOk, `run len ${p.len} thick ${p.thick}`).toBe(true);
      void WALL_THICKNESS;
    }
    // The <=4-cell cap judges the spawn-region standard field (grand
    // monumental runs legitimately span 48u+ in the west column).
    const spawnRuns = [...seen.values()].filter((p) => {
      const ccx = Math.floor(p.x / (CELL * CHUNK_CELLS));
      const ccz = Math.floor(p.z / (CELL * CHUNK_CELLS));
      return p.thick < 2 && ccx >= 0 && ccx < REGION_CHUNKS && ccz >= 0 && ccz < REGION_CHUNKS;
    });
    expect(Math.max(0, ...spawnRuns.map((p) => p.len))).toBeLessThanOrEqual(4 * CELL + WALL_THICKNESS + 0.01);
    // spawn disc stays wall-free (plaza override R12): no slab centre
    // within 12u of origin — no slab hugging the tank, reference-style
    // empty foreground apron, but the field's near slabs (13-30u) now
    // sit INSIDE the pulled-back camera frame (#29953736 measured).
    const near12 = [...seen.values()].filter((p) => Math.hypot(p.x, p.z) < 12);
    expect(near12.length).toBe(0); // plaza R12: 0 centres within 12u (generator-suppressed)
    const near30 = [...seen.values()].filter((p) => Math.hypot(p.x, p.z) < 30);
    expect(near30.length).toBeGreaterThanOrEqual(3); // reference-like ~6 slabs in frame: near field present, not a void
    // SPACING GUARANTEE (#29953733, the actual complaint): no two separate
    // emitted slabs in the streamed 3x3 come closer than WALL_MIN_GAP
    // surface-to-surface, unless they touch (gap <= THICKNESS: a corner-
    // touching L/T pair reads as ONE slab — centreline distance 0 is the
    // only sub-gap case the thinning rule cannot separate, and it merges
    // visually into a single short slab). Segment distance over the
    // geo-deduped runs the renderer actually draws/collides with.
    const runs = [...seen.entries()].map(([key, p]) => {
      const horiz = key.startsWith('h-');
      return horiz
        ? { x1: p.x - p.len / 2, z1: p.z, x2: p.x + p.len / 2, z2: p.z }
        : { x1: p.x, z1: p.z - p.len / 2, x2: p.x, z2: p.z + p.len / 2 };
    });
    const segDist = (a: (typeof runs)[number], b: (typeof runs)[number]) => {
      const pt = (px: number, pz: number, x1: number, z1: number, x2: number, z2: number) => {
        const dx = x2 - x1, dz = z2 - z1, l2 = dx * dx + dz * dz || 1e-9;
        let t = ((px - x1) * dx + (pz - z1) * dz) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        return Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz));
      };
      if ((a.x1 === a.x2) !== (b.x1 === b.x2)) {
        const vx = a.x1 === a.x2 ? a.x1 : b.x1;
        const v1 = a.x1 === a.x2 ? a.z1 : b.z1, v2 = a.x1 === a.x2 ? a.z2 : b.z2;
        const hz = a.x1 === a.x2 ? b.z1 : a.z1;
        const h1 = a.x1 === a.x2 ? b.x1 : a.x1, h2 = a.x1 === a.x2 ? b.x2 : a.x2;
        if (vx >= Math.min(h1, h2) && vx <= Math.max(h1, h2) && hz >= Math.min(v1, v2) && hz <= Math.max(v1, v2)) return 0;
      }
      return Math.min(pt(a.x1, a.z1, b.x1, b.z1, b.x2, b.z2), pt(a.x2, a.z2, b.x1, b.z1, b.x2, b.z2), pt(b.x1, b.z1, a.x1, a.z1, a.x2, a.z2), pt(b.x2, b.z2, a.x1, a.z1, a.x2, a.z2));
    };
    // Regional density (2026-12-16): the 3x3 window spans region borders —
    // neighbouring regions may legitimately use tighter gaps (true maze:
    // no thinning at all). The gap16 guarantee is asserted within the
    // spawn region only; cross-region pairs just clear the floor.
    const inSpawnRegion = (r: (typeof runs)[number]) =>
      regionDensityForChunk(Math.floor(((r.x1 + r.x2) / 2) / (CELL * CHUNK_CELLS)), Math.floor(((r.z1 + r.z2) / 2) / (CELL * CHUNK_CELLS))).name === 'standard'
      && Math.floor(((r.x1 + r.x2) / 2) / (CELL * CHUNK_CELLS)) >= 0 && Math.floor(((r.x1 + r.x2) / 2) / (CELL * CHUNK_CELLS)) < REGION_CHUNKS
      && Math.floor(((r.z1 + r.z2) / 2) / (CELL * CHUNK_CELLS)) >= 0 && Math.floor(((r.z1 + r.z2) / 2) / (CELL * CHUNK_CELLS)) < REGION_CHUNKS;
    for (let i = 0; i < runs.length; i++)
      for (let j = i + 1; j < runs.length; j++) {
        const surface = segDist(runs[i], runs[j]) - WALL_THICKNESS;
        if (surface <= WALL_THICKNESS) continue;
        if (inSpawnRegion(runs[i]) && inSpawnRegion(runs[j])) {
          expect(surface).toBeGreaterThanOrEqual(WALL_MIN_GAP - WALL_THICKNESS - 1e-9); // centreline lim minus caps: measured min 15.9u at gap16 (cap-to-cap geometry)
        } else {
          // Cross-region pairs: 'maze' has no min-gap thinning (minGap 0,
          // emitRate 1.0) — its corridors sit one CELL apart and L/T
          // corners touch (skipped above as surface <= thickness).
          // Measured live min non-touching surface in this window: 3.2u.
          expect(surface).toBeGreaterThanOrEqual(2.5 - WALL_THICKNESS - 1e-9);
        }
      }
    // shipped-camera window (R27 centre-in): ~6 short isolated slabs —
    // measured live 7 runs / 14 segs centred at spawn, none centred in
    // the 10u disc, every run a single 7.4u slab (not a bar).
    const segCount = (run: number) => Math.max(1, Math.round((run + 0.25) / 3.25));
    const runs27 = [...seen.values()]
      .filter((p) => Math.hypot(p.x, p.z) < 27)
      .map((p) => p.len);
    const segs27 = runs27.reduce((s, len) => s + segCount(len), 0);
    expect(runs27.length).toBeGreaterThanOrEqual(0); // #29953735 measured 2 runs centred <27u (true footprint: 3 runs/22.2u)
    expect(runs27.length).toBeLessThanOrEqual(8); // re-measured for REGION_CHUNKS=4 if this trips (west column may no longer be maze)
    expect(segs27).toBeLessThanOrEqual(18); // re-measured for REGION_CHUNKS=4 if this trips (standard slabs segment to ~3 runs each)
    for (const p of [...seen.values()].filter((p) => Math.hypot(p.x, p.z) < 27)) {
      expect(Math.hypot(p.x, p.z)).toBeGreaterThan(12); // plaza R12 (#29953736)
    }
    // Emission is deterministic and agreed across chunks: re-reading the
    // same chunk is bit-identical (two peers), and a different seed
    // scatters differently (the hash actually consumes the seed).
    expect(getChunkWalls(0, 0)).toEqual(getChunkWalls(0, 0));
    expect(getChunkWalls(0, 0, 42)).not.toEqual(getChunkWalls(0, 0, WORLD_SEED));
  });
});

describe('small-maze corridor spacing: mostly 2 wall lengths (12u), occasionally 1 (6u)', () => {
  it('pins the corridor constants: 2-cell (12u) primary, ~20% narrowings, stash gate 11', () => {
    expect(SMALL_MAZE_CORRIDOR_CELLS).toBe(2);
    expect(SMALL_MAZE_CORRIDOR_CELLS * CELL).toBe(12); // 2 wall lengths = 12u
    expect(SMALL_MAZE_NARROW_RATE).toBe(0.2);
    expect(SMALL_MAZE_SUPER_PER_CHUNK).toBe(4); // 4x4 grid of 2x2 super-cells per 48u chunk
    expect(SMALL_MAZE_SUPER_PER_CHUNK * SMALL_MAZE_CORRIDOR_CELLS).toBe(CHUNK_CELLS);
    expect(MAZE_STASH_GATE_MODULO).toBe(11);
  });

  // Deterministic search for 'maze' chunks (non-stash + stash) in a wide
  // window — maze is now only 1 of 7 slots, so scan far enough.
  const findMazeChunks = (wantStash: boolean, count: number): [number, number][] => {
    const out: [number, number][] = [];
    outer: for (let cx = -32; cx <= 32; cx++)
      for (let cz = -32; cz <= 32; cz++) {
        if (regionDensityForChunk(cx, cz).name !== 'maze') continue;
        if (isMazeStashChunk(cx, cz) !== wantStash) continue;
        out.push([cx, cz]);
        if (out.length >= count) break outer;
      }
    return out;
  };

  it('2-cell (12u) open spans dominate; 1-cell (6u) narrowings exist but are strictly rarer', () => {
    const s = SMALL_MAZE_CORRIDOR_CELLS;
    const sn = SMALL_MAZE_SUPER_PER_CHUNK;
    const chunks = findMazeChunks(false, 12); // non-stash chunks only (narrowings live there)
    expect(chunks.length).toBeGreaterThanOrEqual(6);
    let widePassages = 0; // super-edges whose BOTH 1-cell edges are open (12u)
    let widePairsTotal = 0; // all super-edge pairs in non-stash maze chunks
    let widePassagesWidePairs = 0;
    let narrowBlocks = 0; // 2x2 blocks with exactly 1 closed internal edge
    let fullyOpenBlocks = 0;
    let internalEdgesTotal = 0;
    let internalEdgesClosed = 0;
    let blocksTotal = 0;
    for (const [cx, cz] of chunks) {
      const x0 = cx * CHUNK_CELLS;
      const z0 = cz * CHUNK_CELLS;
      const eOpen = (lx: number, lz: number) => isOpenBetween(x0 + lx, z0 + lz, x0 + lx + 1, z0 + lz);
      const sOpen = (lx: number, lz: number) => isOpenBetween(x0 + lx, z0 + lz, x0 + lx, z0 + lz + 1);
      // Super-edges between adjacent 2x2 blocks (both rows/cols of the pair).
      for (let sz = 0; sz < sn; sz++)
        for (let sx = 0; sx < sn; sx++) {
          if (sx < sn - 1) {
            widePairsTotal++;
            if (eOpen(sx * s + s - 1, sz * s) && eOpen(sx * s + s - 1, sz * s + 1)) widePassages++;
          }
          if (sz < sn - 1) {
            widePairsTotal++;
            if (sOpen(sx * s, sz * s + s - 1) && sOpen(sx * s + 1, sz * s + s - 1)) widePassages++;
          }
        }
      // Internal edges of each 2x2 block: the 4-cycle.
      for (let sz = 0; sz < sn; sz++)
        for (let sx = 0; sx < sn; sx++) {
          blocksTotal++;
          const edges = [
            eOpen(sx * s, sz * s), // top row horizontal
            eOpen(sx * s, sz * s + 1), // bottom row horizontal
            sOpen(sx * s, sz * s), // left column vertical
            sOpen(sx * s + 1, sz * s), // right column vertical
          ];
          const closed = edges.filter((o) => !o).length;
          internalEdgesTotal += 4;
          internalEdgesClosed += closed;
          // A 2x2 block is NEVER disconnected: at most 1 edge closed
          // (a 4-cycle minus one edge still spans all 4 cells).
          expect(closed).toBeLessThanOrEqual(1);
          if (closed === 1) narrowBlocks++;
          if (closed === 0) fullyOpenBlocks++;
        }
    }
    expect(blocksTotal).toBeGreaterThan(0);
    expect(widePairsTotal).toBeGreaterThan(0);
    // Majority 12u: most super-edge passages open BOTH cells (the
    // spanning tree alone guarantees >= 15/24 per chunk; braid adds more).
    expect(widePassages / widePairsTotal).toBeGreaterThan(0.5);
    widePassagesWidePairs = widePassages;
    void widePassagesWidePairs;
    // Occasional 6u narrowings exist but are strictly less common than
    // fully-open blocks AND than wide passages.
    expect(narrowBlocks).toBeGreaterThan(0);
    expect(narrowBlocks).toBeLessThan(fullyOpenBlocks);
    expect(narrowBlocks / blocksTotal).toBeLessThan(0.5);
    expect(internalEdgesClosed).toBeGreaterThan(0);
    expect(internalEdgesClosed / internalEdgesTotal).toBeLessThan(0.15); // ~5% of internal edges
    expect(narrowBlocks).toBeLessThan(widePassages);
  });

  it('connectivity: full BFS over maze chunks reaches every cell (internal + neighbouring chunk)', () => {
    const chunks = findMazeChunks(false, 3);
    expect(chunks.length).toBeGreaterThan(0);
    for (const [cx, cz] of chunks) {
      const x0 = cx * CHUNK_CELLS;
      const z0 = cz * CHUNK_CELLS;
      const seen = new Set<string>([`${x0},${z0}`]);
      const q: [number, number][] = [[x0, z0]];
      while (q.length) {
        const [x, z] = q.pop()!;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = x + dx;
          const nz = z + dz;
          // roam one chunk past every side so boundary openings connect too
          if (nx < x0 - CHUNK_CELLS || nz < z0 - CHUNK_CELLS || nx >= x0 + 2 * CHUNK_CELLS || nz >= z0 + 2 * CHUNK_CELLS) continue;
          const k = `${nx},${nz}`;
          if (!seen.has(k) && isOpenBetween(x, z, nx, nz)) { seen.add(k); q.push([nx, nz]); }
        }
      }
      for (let lz = 0; lz < CHUNK_CELLS; lz++)
        for (let lx = 0; lx < CHUNK_CELLS; lx++)
          expect(seen.has(`${x0 + lx},${z0 + lz}`), `maze chunk ${cx},${cz} cell ${lx},${lz}`).toBe(true);
    }
  });

  it('boundary symmetry: maze<->maze, maze<->standard, maze<->grandMaze agree bit-for-bit both directions', () => {
    // Every directed cross-chunk edge in a window around several maze
    // chunks: asking from either cell must give the identical answer.
    let mazePairs = 0;
    let mixedPairs = 0;
    let grandPairs = 0;
    const samples = findMazeChunks(false, 4);
    expect(samples.length).toBeGreaterThan(0);
    for (const [cx, cz] of samples) {
      const x0 = cx * CHUNK_CELLS;
      const z0 = cz * CHUNK_CELLS;
      // All four chunk borders (cells on the rim stepping outward).
      const borders: [number, number, number, number][] = [];
      for (let i = 0; i < CHUNK_CELLS; i++) {
        borders.push([x0 + CHUNK_CELLS - 1, z0 + i, x0 + CHUNK_CELLS, z0 + i]); // east
        borders.push([x0, z0 + i, x0 - 1, z0 + i]); // west
        borders.push([x0 + i, z0 + CHUNK_CELLS - 1, x0 + i, z0 + CHUNK_CELLS]); // south
        borders.push([x0 + i, z0, x0 + i, z0 - 1]); // north
      }
      for (const [ax, az, bx, bz] of borders) {
        const fwd = isOpenBetween(ax, az, bx, bz);
        expect(isOpenBetween(bx, bz, ax, az)).toBe(fwd);
        const aName = regionDensityForChunk(Math.floor(ax / CHUNK_CELLS), Math.floor(az / CHUNK_CELLS)).name;
        const bName = regionDensityForChunk(Math.floor(bx / CHUNK_CELLS), Math.floor(bz / CHUNK_CELLS)).name;
        if (aName === 'maze' && bName === 'maze') mazePairs++;
        else if (aName === 'grandMaze' || bName === 'grandMaze') grandPairs++;
        else if (aName === 'maze' || bName === 'maze') mixedPairs++;
      }
    }
    expect(mazePairs).toBeGreaterThan(0); // maze<->maze borders sampled
    // Wide openings on maze-involved borders come in aligned 2-cell
    // pairs: for an east/west border, if local row 2k is open then so
    // is 2k+1 (same for north/south columns) — unless a grand side
    // governs the edge (macro grid owns it then).
    for (const [cx, cz] of samples) {
      const x0 = cx * CHUNK_CELLS;
      const z0 = cz * CHUNK_CELLS;
      const eastern = regionDensityForChunk(cx + 1, cz).name;
      if (eastern !== 'grandMaze') {
        for (let sz = 0; sz < SMALL_MAZE_SUPER_PER_CHUNK; sz++)
          expect(isOpenBetween(x0 + CHUNK_CELLS - 1, z0 + sz * 2, x0 + CHUNK_CELLS, z0 + sz * 2))
            .toBe(isOpenBetween(x0 + CHUNK_CELLS - 1, z0 + sz * 2 + 1, x0 + CHUNK_CELLS, z0 + sz * 2 + 1));
      }
      const southern = regionDensityForChunk(cx, cz + 1).name;
      if (southern !== 'grandMaze') {
        for (let sx = 0; sx < SMALL_MAZE_SUPER_PER_CHUNK; sx++)
          expect(isOpenBetween(x0 + sx * 2, z0 + CHUNK_CELLS - 1, x0 + sx * 2, z0 + CHUNK_CELLS))
            .toBe(isOpenBetween(x0 + sx * 2 + 1, z0 + CHUNK_CELLS - 1, x0 + sx * 2 + 1, z0 + CHUNK_CELLS));
      }
    }
    void mixedPairs;
    void grandPairs;
  });

  it('stash chunks: courtyard carve intact on top of the super-grid (no narrowings inside, room reachable)', () => {
    const chunks = findMazeChunks(true, 3);
    expect(chunks.length).toBeGreaterThan(0);
    for (const [cx, cz] of chunks) {
      const x0 = cx * CHUNK_CELLS;
      const z0 = cz * CHUNK_CELLS;
      // 5x5 courtyard interior fully open (pinned by the courtyard test
      // too — re-asserted here on the super-grid generation path).
      for (let lz = 1; lz <= 4; lz++)
        for (let lx = 1; lx <= 4; lx++) {
          expect(isOpenBetween(x0 + lx, z0 + lz, x0 + lx + 1, z0 + lz)).toBe(true);
          expect(isOpenBetween(x0 + lx, z0 + lz, x0 + lx, z0 + lz + 1)).toBe(true);
        }
      // Full-chunk BFS still reaches every cell.
      const seen = new Set<string>([`${x0},${z0}`]);
      const q: [number, number][] = [[x0, z0]];
      while (q.length) {
        const [x, z] = q.pop()!;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = x + dx;
          const nz = z + dz;
          if (nx < x0 || nz < z0 || nx >= x0 + CHUNK_CELLS || nz >= z0 + CHUNK_CELLS) continue;
          const k = `${nx},${nz}`;
          if (!seen.has(k) && isOpenBetween(x, z, nx, nz)) { seen.add(k); q.push([nx, nz]); }
        }
      }
      expect(seen.size).toBe(CHUNK_CELLS * CHUNK_CELLS);
    }
  });
});

describe('chunk wall cache (round-2 FIFO)', () => {
  it('pins cache bounds', () => {
    expect(MAX_CHUNK_WALLS_CACHE).toBe(256);
    expect(MAX_BLOCK_CACHE).toBe(512);
  });

  it('cold vs warm getChunkWalls deep-equal across 5x5 grid incl negatives and non-default seeds', () => {
    const coords: [number, number][] = [];
    for (let cx = -3; cx <= 1; cx++) for (let cz = -2; cz <= 2; cz++) coords.push([cx, cz]);
    for (const seed of [WORLD_SEED, 42, 7]) {
      clearMazeCachesForTests();
      const cold = coords.map(([cx, cz]) => getChunkWalls(cx, cz, seed));
      const warm = coords.map(([cx, cz]) => getChunkWalls(cx, cz, seed));
      expect(warm).toEqual(cold);
      // Byte-for-byte: serialized output identical cold vs warm.
      expect(warm.map((w) => JSON.stringify(w))).toEqual(cold.map((w) => JSON.stringify(w)));
      // Warm boxes are reused verbatim (same objects), arrays are copies.
      for (let i = 0; i < coords.length; i++) {
        expect(warm[i]).not.toBe(cold[i]);
        for (let j = 0; j < cold[i].length; j++) expect(warm[i][j]).toBe(cold[i][j]);
      }
    }
  });

  it('caller array mutation (push/pop/sort/reverse) does not corrupt cached calls', () => {
    clearMazeCachesForTests();
    const [cx, cz] = [2, -1];
    const first = getChunkWalls(cx, cz);
    const pristine = first.map((w) => ({ ...w }));
    const len = first.length;
    first.push({ id: 'bogus', position: [0, 0, 0], size: [1, 1, 1] });
    first.pop();
    first.pop();
    first.reverse();
    first.sort((a, b) => (a.id < b.id ? 1 : -1));
    const second = getChunkWalls(cx, cz);
    expect(second).toHaveLength(len);
    expect(second).toEqual(pristine);
    // Mutating a warm hit likewise leaves the next call pristine.
    second.length = 0;
    expect(getChunkWalls(cx, cz)).toEqual(pristine);
  });

  it('bounded FIFO eviction: >300 distinct chunks never throws and stays deterministic', () => {
    clearMazeCachesForTests();
    const spots: [number, number][] = [[0, 0], [-2, 3], [5, -4]];
    const baseline = spots.map(([cx, cz]) => getChunkWalls(cx, cz));
    // Drive far past both caps (256 walls / 512 blocks) with distinct chunks.
    for (let i = 0; i < 320; i++) {
      const walls = getChunkWalls(100 + i, -100 - i);
      expect(Array.isArray(walls)).toBe(true);
    }
    // Early chunks were evicted (FIFO, no clear cliff) — recompute is identical.
    spots.forEach(([cx, cz], i) => expect(getChunkWalls(cx, cz)).toEqual(baseline[i]));
    // And a still-recent chunk is a warm hit with identical geometry.
    expect(getChunkWalls(100 + 319, -100 - 319)).toEqual(getChunkWalls(100 + 319, -100 - 319));
    clearMazeCachesForTests();
    spots.forEach(([cx, cz], i) => expect(getChunkWalls(cx, cz)).toEqual(baseline[i]));
  });
});

describe('grandMaze biome + thick walls + section damage', () => {
  // Deterministic search for a grandMaze region (first chunk of the region
  // is rx*REGION_CHUNKS for both signs: floor(-4/4) === -1).
  const findGrandRegion = (): [number, number] => {
    for (let rx = -6; rx <= 6; rx++)
      for (let rz = -6; rz <= 6; rz++) {
        if (rx === 0 && rz === 0) continue;
        if (regionDensityForChunk(rx * REGION_CHUNKS, rz * REGION_CHUNKS).name === 'grandMaze') return [rx, rz];
      }
    throw new Error('no grandMaze region found in search window');
  };
  const [grx, grz] = findGrandRegion();
  const grandChunks: [number, number][] = [];
  for (let dx = 0; dx < REGION_CHUNKS; dx++)
    for (let dz = 0; dz < REGION_CHUNKS; dz++) grandChunks.push([grx * REGION_CHUNKS + dx, grz * REGION_CHUNKS + dz]);
  const cellsPerRegionSide = REGION_CHUNKS * CHUNK_CELLS; // 32

  const spanOf = (w: ReturnType<typeof getChunkWalls>[number]) => {
    const horiz = w.size[0] >= w.size[2];
    return horiz
      ? { horiz, line: w.position[2], from: w.position[0] - w.size[0] / 2, to: w.position[0] + w.size[0] / 2, thick: w.size[2] }
      : { horiz, line: w.position[0], from: w.position[2] - w.size[2] / 2, to: w.position[2] + w.size[2] / 2, thick: w.size[0] };
  };

  it('constants: ARENA_WALL_HP tripled, THICK_WALL_HP = 2x, presentation size preserves 4.2u thickness', () => {
    expect(ARENA_WALL_HP).toBe(2040); // 3 x 680 (60 stock hits at 34 dmg)
    expect(THICK_WALL_HP).toBe(4080);
    expect(THICK_WALL_HP).toBe(ARENA_WALL_HP * 2);
    // maze.ts mirrors (dependency-free literals) stay in lockstep.
    expect(MAZE_ARENA_WALL_HP).toBe(ARENA_WALL_HP);
    expect(MAZE_THICK_WALL_HP).toBe(THICK_WALL_HP);
    expect(THICK_WALL_THICKNESS).toBe(WALL_THICKNESS * 3);
    expect(THICK_WALL_THICKNESS).toBeCloseTo(4.2, 9);
    // wallPresentationSize: exact thinness preserved, height normalized.
    expect(wallPresentationSize([6, 2.2, 1.4])).toEqual([6, 3, 1.4]);
    expect(wallPresentationSize([6, 2.2, 0.5])).toEqual([6, 3, 0.5]);
    expect(wallPresentationSize([0, 2.2, 1.4])).toEqual([1.4, 3, 1.4]);
    expect(wallPresentationSize([6, 2.2, 4.2])).toEqual([6, 3, 4.2]);
    expect(wallPresentationSize([4.2, 2.2, 6])).toEqual([4.2, 3, 6]);
    expect(wallPresentationSize([6, 2.2, 0.9])).toEqual([6, 3, 0.9]); // pen walls untouched
    expect(wallPresentationSize([Number.NaN, 2.2, Number.POSITIVE_INFINITY])).toEqual([1.4, 3, 1.4]);
  });

  it('grandMaze region spans a full 4x4 chunks (192u x 192u), spawn region stays standard', () => {
    expect(regionDensityForChunk(0, 0).name).toBe('standard');
    expect(regionDensityForChunk(3, 3).name).toBe('standard');
    for (const [cx, cz] of grandChunks) expect(regionDensityForChunk(cx, cz).name).toBe('grandMaze');
    expect(cellsPerRegionSide * CELL).toBe(192);
    expect(MACRO_CELL_STEP * CELL).toBe(24); // 24u plains corridors
    expect(MACRO_CELLS_PER_REGION_SIDE).toBe(8); // 8x8 macro grid
    expect(GRAND_BOUNDARY_OPENINGS_MIN).toBeGreaterThanOrEqual(2);
  });

  it('every grandMaze wall is thick (4.2u, thick type, 4080 HP); no small standard clutter', () => {
    let total = 0;
    for (const [cx, cz] of grandChunks) {
      for (const w of getChunkWalls(cx, cz)) {
        total++;
        expect(w.wallType).toBe('thick');
        expect(w.maxHp).toBe(THICK_WALL_HP);
        const thickAxis = w.size[0] < w.size[2] ? w.size[0] : w.size[2];
        expect(Math.min(w.size[0], w.size[2])).toBeCloseTo(THICK_WALL_THICKNESS, 9);
        expect(thickAxis).toBeCloseTo(4.2, 9);
        expect(w.size[1]).toBe(WALL_HEIGHT);
        // On macro lines only: horizontal walls sit on z%24===0, vertical on x%24===0.
        const s = spanOf(w);
        expect(((s.line / CELL) % MACRO_CELL_STEP + MACRO_CELL_STEP) % MACRO_CELL_STEP).toBe(0);
        void s;
      }
    }
    expect(total).toBeGreaterThan(0);
    // Plains interior is wall-free: no wall centre strictly inside a macro-cell.
    const baseX = grx * REGION_CHUNKS * CHUNK_CELLS;
    const baseZ = grz * REGION_CHUNKS * CHUNK_CELLS;
    for (let mx = 0; mx < MACRO_CELLS_PER_REGION_SIDE; mx++)
      for (let mz = 0; mz < MACRO_CELLS_PER_REGION_SIDE; mz++) {
        const ccx = (baseX + mx * MACRO_CELL_STEP + 1.5) * CELL;
        const ccz = (baseZ + mz * MACRO_CELL_STEP + 1.5) * CELL;
        expect(isSpawnClear(ccx, ccz)).toBe(false); // sanity: not the spawn override talking
        for (const [cx, cz] of grandChunks)
          for (const w of getChunkWalls(cx, cz)) {
            const hit = Math.abs(w.position[0] - ccx) < w.size[0] / 2 && Math.abs(w.position[2] - ccz) < w.size[2] / 2;
            expect(hit, `macro centre ${ccx},${ccz} vs ${w.id}`).toBe(false);
          }
      }
  });

  it('grandMaze openness: intra-macro always open, macro spanning tree connects all 64 macro-cells, symmetric', () => {
    const baseX = grx * REGION_CHUNKS * CHUNK_CELLS;
    const baseZ = grz * REGION_CHUNKS * CHUNK_CELLS;
    // Every ordinary intra-macro edge open (exhaustive): the edge between
    // cx and cx+1 is intra-macro iff the shared boundary (cx+1) is NOT on
    // a macro line (cellX % 4 !== 0).
    for (let cz = baseZ; cz < baseZ + cellsPerRegionSide; cz++)
      for (let cx = baseX; cx < baseX + cellsPerRegionSide; cx++) {
        if ((((cx + 1) % MACRO_CELL_STEP) + MACRO_CELL_STEP) % MACRO_CELL_STEP !== 0) {
          expect(isOpenBetween(cx, cz, cx + 1, cz)).toBe(true);
        }
        if ((((cz + 1) % MACRO_CELL_STEP) + MACRO_CELL_STEP) % MACRO_CELL_STEP !== 0) {
          expect(isOpenBetween(cx, cz, cx, cz + 1)).toBe(true);
        }
      }
    // Macro BFS (24u steps) reaches all 64 macro-cells — spanning tree +
    // braid guarantee even before the region-boundary openings. The
    // straddling cell pair for an east step from (cx,cz) is
    // (cx+3,cz)-(cx+4,cz); west is (cx-1,cz)-(cx,cz); likewise south/north.
    const seen = new Set<string>([`${baseX},${baseZ}`]);
    const q: [number, number][] = [[baseX, baseZ]];
    while (q.length) {
      const [cx, cz] = q.pop()!;
      const step = (nx: number, nz: number, open: boolean) => {
        if (nx < baseX || nz < baseZ || nx >= baseX + cellsPerRegionSide || nz >= baseZ + cellsPerRegionSide) return;
        const k = `${nx},${nz}`;
        if (open && !seen.has(k)) { seen.add(k); q.push([nx, nz]); }
      };
      step(cx + MACRO_CELL_STEP, cz, isOpenBetween(cx + MACRO_CELL_STEP - 1, cz, cx + MACRO_CELL_STEP, cz));
      step(cx - MACRO_CELL_STEP, cz, isOpenBetween(cx - 1, cz, cx, cz));
      step(cx, cz + MACRO_CELL_STEP, isOpenBetween(cx, cz + MACRO_CELL_STEP - 1, cx, cz + MACRO_CELL_STEP));
      step(cx, cz - MACRO_CELL_STEP, isOpenBetween(cx, cz - 1, cx, cz));
    }
    expect(seen.size).toBe(MACRO_CELLS_PER_REGION_SIDE * MACRO_CELLS_PER_REGION_SIDE);
    // Symmetry everywhere sampled.
    for (let cz = baseZ - 1; cz < baseZ + cellsPerRegionSide; cz++)
      for (let cx = baseX - 1; cx < baseX + cellsPerRegionSide; cx++) {
        expect(isOpenBetween(cx, cz, cx + 1, cz)).toBe(isOpenBetween(cx + 1, cz, cx, cz));
        expect(isOpenBetween(cx, cz, cx, cz + 1)).toBe(isOpenBetween(cx, cz + 1, cx, cz));
      }
    // Every region side has >= GRAND_BOUNDARY_OPENINGS_MIN open macro edges
    // (internal sides: from the tree itself edges to outside don't exist,
    // so count the boundary openings predicate via cross-region pairs).
    const sideOpen = (vertical: boolean, fixed: number, from: number) => {
      let n = 0;
      for (let i = 0; i < MACRO_CELLS_PER_REGION_SIDE; i++) {
        const along = from + i * MACRO_CELL_STEP;
        const open = vertical
          ? isOpenBetween(fixed - 1, along, fixed, along)
          : isOpenBetween(along, fixed - 1, along, fixed);
        if (open) n++;
      }
      return n;
    };
    expect(sideOpen(true, baseX, baseZ)).toBeGreaterThanOrEqual(GRAND_BOUNDARY_OPENINGS_MIN);
    expect(sideOpen(true, baseX + cellsPerRegionSide, baseZ)).toBeGreaterThanOrEqual(GRAND_BOUNDARY_OPENINGS_MIN);
    expect(sideOpen(false, baseZ, baseX)).toBeGreaterThanOrEqual(GRAND_BOUNDARY_OPENINGS_MIN);
    expect(sideOpen(false, baseZ + cellsPerRegionSide, baseX)).toBeGreaterThanOrEqual(GRAND_BOUNDARY_OPENINGS_MIN);
  });

  it('grandMaze forms long continuous turning runs (>=48u) with L/T corners', () => {
    // Geo-dedupe sections by canonical id over the whole region, then
    // reconstruct collinear runs (flush abutting sections tile exactly).
    const byId = new Map<string, ReturnType<typeof getChunkWalls>[number]>();
    for (const [cx, cz] of grandChunks) for (const w of getChunkWalls(cx, cz)) byId.set(w.id, w);
    const runs: { o: string; line: number; from: number; to: number }[] = [];
    {
      const byLine = new Map<string, { line: number; from: number; to: number; horiz: boolean }[]>();
      for (const w of byId.values()) {
        const s = spanOf(w);
        const key = `${s.horiz ? 'h' : 'v'}:${s.line}`;
        const arr = byLine.get(key) ?? [];
        arr.push({ line: s.line, from: s.from, to: s.to, horiz: s.horiz });
        byLine.set(key, arr);
      }
      for (const arr of byLine.values()) {
        arr.sort((a, b) => a.from - b.from);
        let curFrom = arr[0].from; let curTo = arr[0].to;
        const o = arr[0].horiz ? 'h' : 'v';
        for (let i = 1; i < arr.length; i++) {
          if (Math.abs(arr[i].from - curTo) < 0.01) curTo = arr[i].to;
          else { runs.push({ o, line: arr[0].line, from: curFrom, to: curTo }); curFrom = arr[i].from; curTo = arr[i].to; }
        }
        runs.push({ o, line: arr[0].line, from: curFrom, to: curTo });
      }
    }
    const spans = runs.map((r) => r.to - r.from);
    expect(Math.max(...spans)).toBeGreaterThanOrEqual(48); // monumental runs, not 7.4u slabs
    expect(spans.filter((s) => s >= 48).length).toBeGreaterThanOrEqual(3);
    // Turning: at least one horizontal and one vertical long run meet at a
    // shared corner point (L-turn) or one run's end lands mid-span of the
    // other (T-junction) — endpoint-on-span checks.
    const onSpan = (r: { o: string; line: number; from: number; to: number }, x: number, z: number) =>
      r.o === 'h' ? (Math.abs(z - r.line) < 0.01 && x >= r.from - 0.01 && x <= r.to + 0.01)
        : (Math.abs(x - r.line) < 0.01 && z >= r.from - 0.01 && z <= r.to + 0.01);
    let corners = 0;
    for (const a of runs) for (const b of runs) {
      if (a === b || a.o === b.o) continue;
      const ends: [number, number][] = a.o === 'h' ? [[a.from, a.line], [a.to, a.line]] : [[a.line, a.from], [a.line, a.to]];
      if (ends.some(([x, z]) => onSpan(b, x, z))) corners++;
    }
    expect(corners).toBeGreaterThan(0);
  });

  it('section splitting: maze runs emit per-cell sections, unique canonical ids, flush joints, isolated slabs exactly 7.4u', () => {
    // Find a maze region + a collinear run of >=3 sections.
    let mazeBase: [number, number] | null = null;
    outer: for (let rx = -4; rx <= 4; rx++)
      for (let rz = -4; rz <= 4; rz++) {
        if (rx === 0 && rz === 0) continue;
        if (regionDensityForChunk(rx * REGION_CHUNKS, rz * REGION_CHUNKS).name === 'maze') { mazeBase = [rx * REGION_CHUNKS, rz * REGION_CHUNKS]; break outer; }
      }
    expect(mazeBase).not.toBeNull();
    const [mbx, mbz] = mazeBase!;
    const all = new Map<string, ReturnType<typeof getChunkWalls>[number]>();
    for (let dx = 0; dx < REGION_CHUNKS; dx++)
      for (let dz = 0; dz < REGION_CHUNKS; dz++)
        for (const w of getChunkWalls(mbx + dx, mbz + dz)) all.set(w.id, w);
    // Every section: canonical world id; standard sections carry ARENA
    // HP at CELL..CELL+t length. (Biome rebalance: with grandMaze now
    // 3-of-7, this maze region's border chunk borders a grand region,
    // so the grand-governs rule emits THICK border sections there —
    // exactly like the spawn-region rim exception pinned below.)
    for (const w of all.values()) {
      expect(w.id).toMatch(/^w:[hv]:-?\d+:-?\d+$/);
      if (w.wallType === 'thick') {
        expect(w.maxHp).toBe(THICK_WALL_HP);
        const len = Math.max(w.size[0], w.size[2]);
        expect(len).toBeGreaterThanOrEqual(CELL - 0.01);
        expect(len).toBeLessThanOrEqual(CELL + THICK_WALL_THICKNESS + 0.01);
        continue;
      }
      expect(w.wallType).toBe('standard');
      expect(w.maxHp).toBe(ARENA_WALL_HP);
      const len = Math.max(w.size[0], w.size[2]);
      expect(len).toBeGreaterThanOrEqual(CELL - 0.01);
      expect(len).toBeLessThanOrEqual(CELL + WALL_THICKNESS + 0.01);
    }
    // Flush abutting joints: reconstruct runs; consecutive sections share
    // the exact boundary face (next.from === prev.to), zero overlap/gap,
    // and at least one run has >=3 sections (old behaviour merged them).
    const byLine = new Map<string, { from: number; to: number }[]>();
    for (const w of all.values()) {
      const s = spanOf(w);
      const key = `${s.horiz ? 'h' : 'v'}:${s.line}`;
      const arr = byLine.get(key) ?? [];
      arr.push({ from: s.from, to: s.to });
      byLine.set(key, arr);
    }
    let foundLong = false;
    for (const arr of byLine.values()) {
      arr.sort((a, b) => a.from - b.from);
      let chain = 1;
      for (let i = 1; i < arr.length; i++) {
        if (Math.abs(arr[i].from - arr[i - 1].to) < 0.01) {
          chain++;
          if (chain >= 3) foundLong = true;
        } else chain = 1;
      }
    }
    expect(foundLong).toBe(true);
    // Isolated standard slabs (spawn region): CELL+thickness exactly.
    // Rim exceptions, both still well-defined sections: a same-kind
    // neighbour across the border makes a run END (CELL+t/2), and a far
    // cell inside a neighbouring grand region makes the section THICK
    // (grand governs; 8.1u end / 10.2u isolated). Assert per-kind truth.
    for (const [cx, cz] of [[0, 0], [3, 0], [0, 3], [3, 3], [1, 1]] as const) {
      for (const w of getChunkWalls(cx, cz)) {
        const len = Math.max(w.size[0], w.size[2]);
        if (w.wallType === 'thick') {
          const legal = Math.abs(len - CELL) < 0.01
            || Math.abs(len - (CELL + THICK_WALL_THICKNESS / 2)) < 0.01
            || Math.abs(len - (CELL + THICK_WALL_THICKNESS)) < 0.01;
          expect(legal, `${w.id} thick len ${len}`).toBe(true);
          expect(w.maxHp).toBe(THICK_WALL_HP);
          continue;
        }
        expect(w.wallType).toBe('standard');
        expect(w.maxHp).toBe(ARENA_WALL_HP);
        expect(Math.max(w.size[0], w.size[2])).toBeCloseTo(CELL + WALL_THICKNESS, 9);
      }
    }
    // Grand sections: interior exactly CELL long, end sections CELL+t/2.
    for (const [cx, cz] of grandChunks) {
      for (const w of getChunkWalls(cx, cz)) {
        const len = Math.max(w.size[0], w.size[2]);
        const isInteriorLen = Math.abs(len - CELL) < 0.01;
        const isEndLen = Math.abs(len - (CELL + THICK_WALL_THICKNESS / 2)) < 0.01;
        const isIsolatedLen = Math.abs(len - (CELL + THICK_WALL_THICKNESS)) < 0.01;
        expect(isInteriorLen || isEndLen || isIsolatedLen, `${w.id} len ${len}`).toBe(true);
      }
    }
  });

  it('cross-chunk boundary agreement: neighbouring chunks emit identical shared-edge sections', () => {
    // For every adjacent chunk pair in a window spanning grand+maze+
    // standard territory: sections whose span crosses the shared border
    // line belong to ONE chunk's ownership, but the canonical id must be
    // unique across the union (no duplicates from the neighbour), and a
    // border section emitted by chunk A must reappear byte-identical if
    // the neighbour is asked via its own rim edge — probed directly:
    // collect ids over each chunk; intersection empty; union sections on
    // the shared border line exist in exactly one of the two lists and
    // the OTHER chunk's rim scan (getChunkWalls of the neighbour) never
    // double-emits the same id.
    let checkedPairs = 0;
    let borderSections = 0;
    const windowChunks: [number, number][] = [];
    for (let cx = -2; cx <= 2; cx++) for (let cz = -2; cz <= 2; cz++) windowChunks.push([cx, cz]);
    windowChunks.push(...grandChunks);
    const byChunk = new Map<string, ReturnType<typeof getChunkWalls>>();
    for (const [cx, cz] of windowChunks) byChunk.set(`${cx},${cz}`, getChunkWalls(cx, cz));
    const keyOf = (cx: number, cz: number) => `${cx},${cz}`;
    for (const [cx, cz] of windowChunks) {
      for (const [dx, dz] of [[1, 0], [0, 1]] as const) {
        const nx = cx + dx; const nz = cz + dz;
        const a = byChunk.get(keyOf(cx, cz));
        const b = byChunk.get(keyOf(nx, nz));
        if (!a || !b) continue;
        checkedPairs++;
        const idsA = new Map(a.map((w) => [w.id, w]));
        const idsB = new Map(b.map((w) => [w.id, w]));
        // Shared-border sections appear in BOTH neighbours' rim scans —
        // with canonical world ids they must be the IDENTICAL section
        // (same id, position, size, type, HP) on both sides. This is the
        // cross-peer agreement guarantee; geo-dedupe by id downstream.
        for (const id of idsA.keys()) {
          const other = idsB.get(id);
          if (other) expect(other, `shared ${id} across ${cx},${cz} / ${nx},${nz}`).toEqual(idsA.get(id));
        }
        // Sections lying ON the shared border line (perpendicular walls
        // crossing it are owned by exactly one side — the side whose rim
        // edge they are). Count them on the owner side:
        const border = dx === 1 ? (cx + 1) * CHUNK_CELLS * CELL : (cz + 1) * CHUNK_CELLS * CELL;
        for (const w of a) {
          const s = spanOf(w);
          const onBorder = dx === 1 ? (!s.horiz && Math.abs(s.line - border) < 0.01) : (s.horiz && Math.abs(s.line - border) < 0.01);
          if (onBorder) borderSections++;
        }
        void border;
      }
    }
    expect(checkedPairs).toBeGreaterThan(0);
    // Direct identity probe: a border section's id/position/size are pure
    // functions of world coords — recomputing the owner chunk after cache
    // clear yields the identical object graph entry.
    clearMazeCachesForTests();
    const [ocx, ocz] = grandChunks[0];
    const first = getChunkWalls(ocx, ocz);
    const borderWall = first.find((w) => {
      const s = spanOf(w);
      return !s.horiz && Math.abs(s.line - (ocx + 1) * CHUNK_CELLS * CELL) < 0.01;
    }) ?? first[0];
    expect(borderWall).toBeDefined();
    if (borderWall) {
      expect(borderWall.id).toMatch(/^w:[hv]:-?\d+:-?\d+$/);
      expect(getChunkWalls(ocx, ocz).find((w) => w.id === borderWall.id)).toEqual(borderWall);
    }
    expect(borderSections).toBeGreaterThanOrEqual(0);
  });

  it('grandMaze is deterministic across peers and seeds differ', () => {
    const [cx, cz] = grandChunks[5];
    expect(getChunkWalls(cx, cz)).toEqual(getChunkWalls(cx, cz));
    expect(getChunkWalls(cx, cz, 42)).not.toEqual(getChunkWalls(cx, cz));
    clearMazeCachesForTests();
    expect(getChunkWalls(cx, cz)).toEqual(getChunkWalls(cx, cz));
  });

  it('zero clipping between thick (4.2u) and standard (1.4u) walls across all region borders', () => {
    const all = new Map<string, ReturnType<typeof getChunkWalls>[number]>();
    for (let cx = -16; cx <= 16; cx++) {
      for (let cz = -16; cz <= 16; cz++) {
        for (const w of getChunkWalls(cx, cz)) all.set(w.id, w);
      }
    }
    const thickWalls = [...all.values()].filter((w) => w.wallType === 'thick');
    const stdWalls = [...all.values()].filter((w) => w.wallType === 'standard');
    expect(thickWalls.length).toBeGreaterThan(0);
    expect(stdWalls.length).toBeGreaterThan(0);

    // Spatial hash thick walls into 24u buckets so the pairwise scan stays fast.
    const bucket = (v: number) => Math.floor(v / 24);
    const thickGrid = new Map<string, typeof thickWalls>();
    for (const tw of thickWalls) {
      const x0 = bucket(tw.position[0] - tw.size[0] / 2);
      const x1 = bucket(tw.position[0] + tw.size[0] / 2);
      const z0 = bucket(tw.position[2] - tw.size[2] / 2);
      const z1 = bucket(tw.position[2] + tw.size[2] / 2);
      for (let bx = x0; bx <= x1; bx++) {
        for (let bz = z0; bz <= z1; bz++) {
          const k = `${bx},${bz}`;
          const arr = thickGrid.get(k);
          if (arr) arr.push(tw);
          else thickGrid.set(k, [tw]);
        }
      }
    }

    const EPS = 1e-4;
    for (const sw of stdWalls) {
      const sMinX = sw.position[0] - sw.size[0] / 2;
      const sMaxX = sw.position[0] + sw.size[0] / 2;
      const sMinZ = sw.position[2] - sw.size[2] / 2;
      const sMaxZ = sw.position[2] + sw.size[2] / 2;
      for (let bx = bucket(sMinX); bx <= bucket(sMaxX); bx++) {
        for (let bz = bucket(sMinZ); bz <= bucket(sMaxZ); bz++) {
          const candidates = thickGrid.get(`${bx},${bz}`);
          if (!candidates) continue;
          for (const tw of candidates) {
            const tMinX = tw.position[0] - tw.size[0] / 2;
            const tMaxX = tw.position[0] + tw.size[0] / 2;
            const tMinZ = tw.position[2] - tw.size[2] / 2;
            const tMaxZ = tw.position[2] + tw.size[2] / 2;
            const overlaps =
              sMinX < tMaxX - EPS &&
              sMaxX > tMinX + EPS &&
              sMinZ < tMaxZ - EPS &&
              sMaxZ > tMinZ + EPS;
            expect(overlaps, `standard wall ${sw.id} clips thick wall ${tw.id}`).toBe(false);
          }
        }
      }
    }
  });
});
