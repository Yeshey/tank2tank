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
