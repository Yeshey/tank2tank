// Pure combat geometry/damage helpers — no three.js, unit-tested with node.
export interface BoxXZ {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}
export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export const boxOf = (cx: number, cz: number, sx: number, sz: number): BoxXZ => ({
  minX: cx - sx / 2,
  maxX: cx + sx / 2,
  minZ: cz - sz / 2,
  maxZ: cz + sz / 2,
});

/** Earliest t in [0,1] where segment a->b enters the box (2D slab test), or null. */
export function segmentBoxT(a: Vec3Like, b: Vec3Like, box: BoxXZ): number | null {
  let tmin = 0;
  let tmax = 1;
  const axes: [number, number, number, number][] = [
    [a.x, b.x - a.x, box.minX, box.maxX],
    [a.z, b.z - a.z, box.minZ, box.maxZ],
  ];
  for (const [origin, dir, lo, hi] of axes) {
    if (Math.abs(dir) < 1e-9) {
      if (origin < lo || origin > hi) return null;
      continue;
    }
    let t1 = (lo - origin) / dir;
    let t2 = (hi - origin) / dir;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmin;
}

/** Earliest t where segment passes within `radius` (XZ) of point p, or null. */
export function segmentPointT(a: Vec3Like, b: Vec3Like, px: number, pz: number, radius: number): number | null {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  let t = len2 < 1e-12 ? 0 : ((px - a.x) * dx + (pz - a.z) * dz) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = a.x + dx * t;
  const cz = a.z + dz * t;
  const d2 = (px - cx) ** 2 + (pz - cz) ** 2;
  return d2 <= radius * radius ? t : null;
}

export interface DamageResult {
  hp: number;
  died: boolean;
}
export function applyDamage(hp: number, _maxHp: number, damage: number): DamageResult {
  const next = Math.max(0, hp - damage);
  return { hp: next, died: next <= 0 && hp > 0 };
}

export interface FighterState {
  key: string;
  name: string;
  color: string;
  hp: number;
  alive: boolean;
  respawnAt: number | null;
}

/** Pure hp/respawn transition for local + dummy tanks. */
export function damageFighter(
  state: FighterState, damage: number, now: number, respawnDelay: number,
): { state: FighterState; died: boolean } {
  if (!state.alive) return { state, died: false };
  const r = applyDamage(state.hp, state.hp, damage);
  if (r.died) return { state: { ...state, hp: 0, alive: false, respawnAt: now + respawnDelay }, died: true };
  return { state: { ...state, hp: r.hp }, died: false };
}
