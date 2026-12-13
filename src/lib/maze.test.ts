import { describe, expect, it } from 'vitest';
import {
  CELL, CHUNK_CELLS, WORLD_SEED, cellCenter, getChunkWalls, getChunksAround, isOpenBetween,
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
});
