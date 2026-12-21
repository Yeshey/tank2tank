import { describe, expect, it } from 'vitest';
import { boxOf, segmentBoxT, type BoxXZ } from './combat';
import { SpatialBoxGrid } from './spatialGrid';

/** Deterministic PRNG (mulberry32) so the parity test is reproducible. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('SpatialBoxGrid', () => {
  it('empty grid visits nothing', () => {
    const grid = new SpatialBoxGrid([] as BoxXZ[]);
    let visits = 0;
    const n = grid.querySegment(-10, -10, 10, 10, () => { visits++; });
    expect(n).toBe(0);
    expect(visits).toBe(0);
    expect(grid.queryCount(0, 0, 1, 1)).toBe(0);
  });

  it('single box is found only when the segment touches its cell', () => {
    const box = boxOf(0, 0, 4, 4);
    const grid = new SpatialBoxGrid([box]);
    const seen: BoxXZ[] = [];
    expect(grid.querySegment(-10, 0, 10, 0, (b) => seen.push(b))).toBe(1);
    expect(seen).toEqual([box]);
    expect(grid.queryCount(100, 100, 110, 110)).toBe(0);
  });

  it('multi-cell spanning box is visited strictly once per query', () => {
    // 40x40 box at the origin spans 3x3+ cells at cellSize 12.
    const big = boxOf(0, 0, 40, 40);
    const grid = new SpatialBoxGrid([big]);
    const seen: BoxXZ[] = [];
    const n = grid.querySegment(-30, -30, 30, 30, (b) => seen.push(b));
    expect(n).toBe(1);
    expect(seen).toEqual([big]);
    // and again on a fresh query (stamp advanced, not stuck)
    expect(grid.queryCount(-30, -30, 30, 30)).toBe(1);
  });

  it('negative coordinates hash and query correctly', () => {
    const a = boxOf(-50, -50, 6, 6);
    const b = boxOf(50, -50, 6, 6);
    const c = boxOf(-50, 50, 6, 6);
    const grid = new SpatialBoxGrid([a, b, c]);
    const seen: BoxXZ[] = [];
    grid.querySegment(-60, -50, -40, -50, (x) => seen.push(x));
    expect(seen).toEqual([a]);
    expect(grid.queryCount(40, -60, 60, -40)).toBe(1);
    expect(grid.queryCount(-60, 40, -40, 60)).toBe(1);
    // cells on the negative side of zero are distinct from positive ones
    expect(grid.queryCount(-6, -6, 6, 6)).toBe(0);
  });

  it('zero-length segment visits boxes in its one cell, once', () => {
    const a = boxOf(1, 1, 4, 4);
    const b = boxOf(3, 3, 30, 30); // also spans that cell
    const grid = new SpatialBoxGrid([a, b], 12);
    const seen: BoxXZ[] = [];
    const n = grid.querySegment(2, 2, 2, 2, (x) => seen.push(x));
    expect(n).toBe(2);
    expect(new Set(seen).size).toBe(2);
    expect(grid.queryCount(500, 500, 500, 500)).toBe(0);
  });

  it('stamp wraps back to 1 with a clean visited buffer (no stale dedupe)', () => {
    const a = boxOf(0, 0, 4, 4);
    const grid = new SpatialBoxGrid([a]);
    // Park the stamp at the overflow edge — the next query must wrap to 1
    // and clear stale marks instead of skipping every box forever.
    grid.stamp = 0xffffffff;
    grid.visited[0] = 0xffffffff;
    expect(grid.querySegment(-5, 0, 5, 0, () => {})).toBe(1);
    expect(grid.stamp).toBe(1);
    // parity still holds after the wrap
    expect(grid.querySegment(-5, 0, 5, 0, () => {})).toBe(1);
    expect(grid.querySegment(100, 100, 110, 110, () => {})).toBe(0);
  });

  it('custom cellSize is honoured', () => {
    const a = boxOf(0, 0, 2, 2);
    const coarse = new SpatialBoxGrid([a], 100);
    const fine = new SpatialBoxGrid([a], 4);
    expect(coarse.cellSize).toBe(100);
    expect(fine.cellSize).toBe(4);
    expect(coarse.queryCount(-40, -40, 40, 40)).toBe(1);
    expect(fine.queryCount(-40, -40, 40, 40)).toBe(1);
  });
});

describe('SpatialBoxGrid parity vs brute force (200 walls, 1000 segments)', () => {
  it('exact same earliest hit as brute-force segmentBoxT, ≥5× fewer candidates', () => {
    const rand = mulberry32(0x5eed);
    // 200 realistic maze-like wall boxes spread over [-72, 72]: axis-aligned
    // slabs (long in one axis, thin in the other), like maze segments.
    interface Wall extends BoxXZ { id: number }
    const walls: Wall[] = [];
    for (let i = 0; i < 200; i++) {
      const horizontal = rand() < 0.5;
      const len = 4 + rand() * 14; // 4..18
      const thick = 1.2 + rand() * 1.4; // ~1.2..2.6
      const cx = -72 + rand() * 144;
      const cz = -72 + rand() * 144;
      walls.push({ id: i, ...boxOf(cx, cz, horizontal ? len : thick, horizontal ? thick : len) });
    }
    const grid = new SpatialBoxGrid<Wall>(walls); // default cellSize 12

    let bruteChecks = 0;
    let gridChecks = 0;
    let hits = 0;
    for (let s = 0; s < 1000; s++) {
      const x0 = -72 + rand() * 144;
      const z0 = -72 + rand() * 144;
      const angle = rand() * Math.PI * 2;
      const len = 2 + rand() * 18; // typical one-frame shell sweep
      const x1 = x0 + Math.cos(angle) * len;
      const z1 = z0 + Math.sin(angle) * len;
      const a = { x: x0, y: 0, z: z0 };
      const b = { x: x1, y: 0, z: z1 };

      // Brute force: earliest t over ALL boxes. Ties (a segment starting
      // inside two overlapping boxes both read t=0) break by smallest id
      // in BOTH paths so the winning box is deterministic regardless of
      // the grid's cell iteration order.
      let bestTBrute: number | null = null;
      let bestIdBrute: number | null = null;
      for (const w of walls) {
        bruteChecks++;
        const t = segmentBoxT(a, b, w);
        if (t !== null && (bestTBrute === null || t < bestTBrute || (t === bestTBrute && (bestIdBrute === null || w.id < bestIdBrute)))) {
          bestTBrute = t;
          bestIdBrute = w.id;
        }
      }

      // Grid: earliest t over visited candidates only.
      let bestTGrid: number | null = null;
      let bestIdGrid: number | null = null;
      gridChecks += grid.querySegment(x0, z0, x1, z1, (w) => {
        const t = segmentBoxT(a, b, w);
        if (t !== null && (bestTGrid === null || t < bestTGrid || (t === bestTGrid && (bestIdGrid === null || w.id < bestIdGrid)))) {
          bestTGrid = t;
          bestIdGrid = w.id;
        }
      });

      expect(bestTGrid).toBe(bestTBrute);
      expect(bestIdGrid).toBe(bestIdBrute);
      if (bestTBrute !== null) hits++;
    }
    expect(hits).toBeGreaterThan(0); // the sweep actually exercised hits
    expect(bruteChecks).toBe(200 * 1000);
    // Candidate reduction must be at least 5×.
    expect(gridChecks * 5).toBeLessThanOrEqual(bruteChecks);
  });
});
