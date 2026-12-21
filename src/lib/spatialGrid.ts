import type { BoxXZ } from './combat';

/**
 * Pure 2D spatial hash grid over axis-aligned XZ boxes — no React/Three.
 *
 * Each box is hashed into every cell its `[minX,maxX] x [minZ,maxZ]` footprint
 * overlaps, so a swept-segment query only visits boxes in the cells the
 * segment's AABB touches (typically a handful) instead of every wall.
 *
 * Zero-allocation queries: cells are keyed by a single collision-free number
 * (no string keys), and de-duplication of boxes spanning several cells uses
 * one reusable `Uint32Array` stamp buffer — `querySegment` allocates no
 * Set/Array per call and visits each candidate at most once.
 */

// Bias/stride for the numeric cell key: supports cell coords in
// [-2^20, 2^20) per axis (≈ ±12.5M world units at the default cell size),
// keys stay well inside Number.MAX_SAFE_INTEGER (max key ≈ 2^42).
const CELL_BIAS = 1 << 20;
const CELL_STRIDE = 1 << 21;
const DEFAULT_CELL_SIZE = 12;

export class SpatialBoxGrid<T extends BoxXZ> {
  readonly boxes: readonly T[];
  readonly cellSize: number;
  /** box-index -> cell-index lists (numeric keys, zero string allocations). */
  readonly cells = new Map<number, number[]>();
  /** Reusable dedupe stamps, one per box (exposed for wrap-around tests). */
  readonly visited: Uint32Array;
  /** Current query stamp; wraps back to 1 (after a fill(0)) on overflow. */
  stamp = 0;

  constructor(boxes: readonly T[], cellSize: number = DEFAULT_CELL_SIZE) {
    this.boxes = boxes;
    this.cellSize = cellSize > 0 && Number.isFinite(cellSize) ? cellSize : DEFAULT_CELL_SIZE;
    this.visited = new Uint32Array(boxes.length);
    const cs = this.cellSize;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const cx0 = Math.floor(b.minX / cs);
      const cx1 = Math.floor(b.maxX / cs);
      const cz0 = Math.floor(b.minZ / cs);
      const cz1 = Math.floor(b.maxZ / cs);
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cz = cz0; cz <= cz1; cz++) {
          const key = (cx + CELL_BIAS) * CELL_STRIDE + (cz + CELL_BIAS);
          let list = this.cells.get(key);
          if (!list) {
            list = [];
            this.cells.set(key, list);
          }
          list.push(i);
        }
      }
    }
  }

  /**
   * Visit every unique box overlapping the cells touched by the swept
   * segment AABB `(x0,z0)->(x1,z1)`. Each candidate is visited at most once
   * per query. Returns the number of boxes visited.
   */
  querySegment(x0: number, z0: number, x1: number, z1: number, visit: (box: T) => void): number {
    // Advance the stamp, wrapping cleanly: stamp 0 is reserved as "unvisited".
    if (this.stamp >= 0xffffffff) {
      this.visited.fill(0);
      this.stamp = 1;
    } else {
      this.stamp += 1;
    }
    const stamp = this.stamp;
    const cs = this.cellSize;
    const cx0 = Math.floor(Math.min(x0, x1) / cs);
    const cx1 = Math.floor(Math.max(x0, x1) / cs);
    const cz0 = Math.floor(Math.min(z0, z1) / cs);
    const cz1 = Math.floor(Math.max(z0, z1) / cs);
    let count = 0;
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const list = this.cells.get((cx + CELL_BIAS) * CELL_STRIDE + (cz + CELL_BIAS));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const idx = list[i];
          if (this.visited[idx] === stamp) continue;
          this.visited[idx] = stamp;
          count++;
          visit(this.boxes[idx]);
        }
      }
    }
    return count;
  }

  /** Number of unique candidate boxes a segment would visit (test helper). */
  queryCount(x0: number, z0: number, x1: number, z1: number): number {
    return this.querySegment(x0, z0, x1, z1, () => {});
  }
}
