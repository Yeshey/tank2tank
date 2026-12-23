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

/** Segment-vs-box hit: earliest entry t plus the outward unit normal
 *  of the face entered (or, when starting inside, of the nearest exit
 *  face so a ricochet reflection always pushes away from the wall). */
export interface BoxHit {
  t: number;
  nx: number;
  nz: number;
}

/**
 * Exact 2D slab intersection (same math as `segmentBoxT`, so `t`
 * parity is exact) returning the earliest `t` in `[0, 1]` AND the
 * outward unit normal `(nx, nz)` of the face entered: `(-1, 0)` on
 * `minX`, `(+1, 0)` on `maxX`, `(0, -1)` on `minZ`, `(0, +1)` on
 * `maxZ`. When `a` starts already inside the box (`tmin === 0`),
 * returns the normal of the nearest exit face (smallest distance to
 * `minX`/`maxX`/`minZ`/`maxZ`) pointing outward.
 */
export function segmentBoxHit(a: Vec3Like, b: Vec3Like, box: BoxXZ): BoxHit | null {
  let tmin = 0;
  let tmax = 1;
  let hitNx = 0;
  let hitNz = 0;
  let entryT = -Infinity;
  const axes: [number, number, number, number][] = [
    [a.x, b.x - a.x, box.minX, box.maxX],
    [a.z, b.z - a.z, box.minZ, box.maxZ],
  ];
  for (let axis = 0; axis < axes.length; axis++) {
    const [origin, dir, lo, hi] = axes[axis];
    if (Math.abs(dir) < 1e-9) {
      if (origin < lo || origin > hi) return null;
      continue;
    }
    const tLo = (lo - origin) / dir;
    const tHi = (hi - origin) / dir;
    const tEnter = dir > 0 ? tLo : tHi;
    const tExit = dir > 0 ? tHi : tLo;
    if (tEnter > entryT) {
      entryT = tEnter;
      // Entering through `lo` when moving +axis (or `hi` when moving
      // -axis): the outward face normal points back against travel.
      const sign = dir > 0 ? -1 : 1;
      hitNx = axis === 0 ? sign : 0;
      hitNz = axis === 1 ? sign : 0;
    }
    tmin = Math.max(tmin, tEnter);
    tmax = Math.min(tmax, tExit);
    if (tmin > tmax) return null;
  }
  if (tmin === 0) {
    // Started inside (or exactly on a face): reflect off the nearest
    // exit face so the bounce always exits cleanly, never re-enters.
    const candidates: [number, number, number][] = [
      [a.x - box.minX, -1, 0],
      [box.maxX - a.x, 1, 0],
      [a.z - box.minZ, 0, -1],
      [box.maxZ - a.z, 0, 1],
    ];
    let bestDist = Infinity;
    for (const [dist, nx, nz] of candidates) {
      if (dist < bestDist) {
        bestDist = dist;
        hitNx = nx;
        hitNz = nz;
      }
    }
  }
  return { t: tmin, nx: hitNx, nz: hitNz };
}

/** Normalize a horizontal (XZ) direction-like to unit length with
 *  `y = 0`; degenerate/non-finite input falls back to the unit
 *  normal `(nx, nz)` when usable, else `+Z`. */
const normalizeHorizontalOr = (
  x: number,
  z: number,
  fallbackNx: number,
  fallbackNz: number,
): { x: number; y: number; z: number } => {
  const len = Math.hypot(x, z);
  if (Number.isFinite(len) && len > 1e-12) {
    return { x: x / len, y: 0, z: z / len };
  }
  const flen = Math.hypot(fallbackNx, fallbackNz);
  if (Number.isFinite(flen) && flen > 1e-12) {
    return { x: fallbackNx / flen, y: 0, z: fallbackNz / flen };
  }
  return { x: 0, y: 0, z: 1 };
};

/**
 * Reflect a horizontal direction across the (unit) face normal
 * `(nx, nz)`: `r = d - 2*(d·n)*n` in XZ, `y` zeroed, result
 * normalized to unit length (safe unit fallback if degenerate).
 */
export function reflectDirXZ(dir: Vec3Like, nx: number, nz: number): { x: number; y: number; z: number } {
  const nlen = Math.hypot(nx, nz);
  const ux = Number.isFinite(nlen) && nlen > 1e-12 ? nx / nlen : 0;
  const uz = Number.isFinite(nlen) && nlen > 1e-12 ? nz / nlen : 0;
  const dot = dir.x * ux + dir.z * uz;
  const rx = dir.x - 2 * dot * ux;
  const rz = dir.z - 2 * dot * uz;
  return normalizeHorizontalOr(rx, rz, ux, uz);
}

/** Subtle natural bullet spread: ~±1.8° around the aim direction. */
export const BULLET_JITTER_RAD = 0.032;

/**
 * Rotate `(dir.x, dir.z)` around Y by
 * `offset = (rng() * 2 - 1) * jitterRad` (yaw convention matches
 * `atan2(x, z)` / three.js `rotationY`), zero `y`, normalize to unit
 * length. When `jitterRad <= 0` or non-finite, returns the
 * normalized horizontal `(dir.x, 0, dir.z)` unchanged.
 */
export function applyBulletJitter(
  dir: Vec3Like,
  jitterRad: number = BULLET_JITTER_RAD,
  rng: () => number = Math.random,
): { x: number; y: number; z: number } {
  if (!Number.isFinite(jitterRad) || jitterRad <= 0) {
    return normalizeHorizontalOr(dir.x, dir.z, 0, 1);
  }
  const offset = (rng() * 2 - 1) * jitterRad;
  const cos = Math.cos(offset);
  const sin = Math.sin(offset);
  // Rotation about +Y: x' = x*cos + z*sin, z' = -x*sin + z*cos
  // (yaw `atan2(x, z)` increases by exactly `offset`).
  const rx = dir.x * cos + dir.z * sin;
  const rz = -dir.x * sin + dir.z * cos;
  return normalizeHorizontalOr(rx, rz, dir.x, dir.z);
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

/** Visual prism heights per polygon tier (mirrors entityMeshes.ts 1:1). */
export const POLYGON_TIER_HEIGHTS = [0.85, 0.95, 1.0, 1.25] as const;
/** Polygon resting centre Y per unit scale (mirrors entityMeshes.ts polygonTierY). */
export const POLYGON_CENTER_Y_BASE = 0.6;
/** Grounded tank top Y per unit scale (hull + turret + cupola). */
export const TANK_BODY_TOP_Y = 1.45;

/** Compute the world-space vertical [bottomY, topY] span of a polygon or tank
 *  at its current airborne lift `airY`, matching rendered geometry 1:1 so
 *  shells visibly flying underneath an airborne target pass cleanly below it. */
export function targetVerticalBounds(
  kind: 'polygon' | 'ai' | 'boss' | 'remote' | 'local' | 'dummy' | 'tank',
  scale = 1,
  airY = 0,
  polygonLevel = 1,
): { bottomY: number; topY: number } {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const lift = Number.isFinite(airY) && airY > 0 ? airY : 0;
  if (kind === 'polygon') {
    const idx = Math.max(0, Math.min(3, Math.floor(Number.isFinite(polygonLevel) ? polygonLevel : 1) - 1));
    const halfH = (POLYGON_TIER_HEIGHTS[idx] * s) / 2;
    const centerY = lift + POLYGON_CENTER_Y_BASE * s;
    return { bottomY: Math.max(0, centerY - halfH), topY: centerY + halfH };
  }
  return { bottomY: lift, topY: lift + TANK_BODY_TOP_Y * s };
}

/** True iff a horizontal shell at height `shellY` with vertical radius
 *  `shellRadius` passes cleanly BELOW an airborne target (`shellY + r < bottomY`).
 *  Grounded targets (including low Lv 1 polygons) always have `bottomY < shellY + r`
 *  so horizontal arena shots reliably hit grounded targets while passing
 *  underneath airborne polygons and tanks. Non-finite inputs fail safe to `false`. */
export function shellClearsTargetVertically(
  shellY: number,
  shellRadius: number,
  bottomY: number,
  topY: number,
): boolean {
  if (!Number.isFinite(shellY) || !Number.isFinite(shellRadius) || !Number.isFinite(bottomY) || !Number.isFinite(topY)) {
    return false;
  }
  const r = Math.max(0, shellRadius);
  return shellY + r < bottomY;
}

export interface DamageResult {
  hp: number;
  died: boolean;
}
export function applyDamage(hp: number, _maxHp: number, damage: number): DamageResult {
  const next = Math.max(0, hp - damage);
  return { hp: next, died: next <= 0 && hp > 0 };
}

/** Seconds of invincibility for a freshly spawned / respawned local
 *  tank. Protection ends early the moment the local player fires
 *  their first shot (see GameScene fire()). */
export const SPAWN_PROTECTION_SECONDS = 15;

/** True iff spawn protection is active at `nowS`. Fail-closed: a
 *  null/undefined/non-finite deadline or clock reading is never
 *  protected, and the exact expiry instant (`nowS === protectedUntilS`)
 *  is already unprotected. Pure so the window is unit-tested. */
export function isSpawnProtected(protectedUntilS: number | null | undefined, nowS: number): boolean {
  if (typeof protectedUntilS !== 'number' || !Number.isFinite(protectedUntilS)) return false;
  if (!Number.isFinite(nowS)) return false;
  return nowS < protectedUntilS;
}

/** Seconds of spawn protection left at `nowS` (0 when invalid or
 *  expired). Pure counterpart of isSpawnProtected. */
export function spawnProtectionRemaining(protectedUntilS: number | null | undefined, nowS: number): number {
  if (typeof protectedUntilS !== 'number' || !Number.isFinite(protectedUntilS)) return 0;
  if (!Number.isFinite(nowS)) return 0;
  return Math.max(0, protectedUntilS - nowS);
}

export interface FighterState {
  key: string;
  name: string;
  color: string;
  hp: number;
  alive: boolean;
  respawnAt: number | null;
}

/** QA BUG-32 single-damage-path guard: a shell owned by a REMOTE peer
 *  must never damage the local fighter in the local sim. The victim-
 *  authoritative 'hit' claim (published by the shooter's peer on its
 *  impact) is the ONE damage path for remote hits; applying the same
 *  impact locally as well dealt 2xSHELL_DAMAGE per remote shot
 *  (hp 100 -> 32). Local shells (owner === localKey) and dummy shells
 *  (owner is a local dummy key) still apply normally.
 *  `localKey` is the local fighter key ('local'); a remote owner is
 *  any other peer id that is not a local/dummy key. Pure so the
 *  membership is unit-tested (the wiring is in GameScene targets). */
export function localSimShouldApplyShellHit(args: {
  shooter: string;
  victimKey: string;
  localKey: string;
  localKeys: ReadonlySet<string>;
}): boolean {
  const shooter = args?.shooter;
  if (typeof shooter !== 'string' || shooter.length === 0) return false;
  if (args.victimKey !== args.localKey) return true;
  // Victim is the local fighter: only a local-owned shell (the local
  // player or a local dummy) may damage it in the local sim. Remote
  // peer ids are neither in localKeys nor equal to localKey.
  return args.localKeys.has(shooter) || shooter === args.localKey;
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
