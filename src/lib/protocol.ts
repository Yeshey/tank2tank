// Pure P2P game protocol — message types, builders and the remote-tank
// snapshot interpolation buffer. No three.js / libp2p imports so this is
// fully unit-testable and shared by the net client and the renderer.

export interface Vec3Wire {
  x: number;
  y: number;
  z: number;
}

/** Periodic authoritative self-state published on the gossipsub topic. */
export interface StateMessage {
  kind: 'state';
  peerId: string;
  seq: number;
  /** sender clock, ms (performance.now based; only used for staleness) */
  t: number;
  name: string;
  color: string;
  x: number;
  z: number;
  hullYaw: number;
  turretYaw: number;
  /** horizontal speed, used for extrapolation between snapshots */
  speed: number;
  hp: number;
  alive: boolean;
}

/** A shot was fired; receivers simulate the shell from the muzzle. */
export interface FireMessage {
  kind: 'fire';
  peerId: string;
  name: string;
  seq: number;
  t: number;
  from: Vec3Wire;
  dir: Vec3Wire;
}

/** Victim-authoritative damage claim: the victim applies the damage. */
export interface HitMessage {
  kind: 'hit';
  victim: string;
  shooter: string;
  shooterName: string;
  damage: number;
}

export interface ByeMessage {
  kind: 'bye';
  peerId: string;
}

export type NetMessage = StateMessage | FireMessage | HitMessage | ByeMessage;

/** Wire-shape guards (#29953659 Lane 0): gossipsub is an untrusted
 *  boundary — any peer (or a future Kubo-forwarded sender) can publish
 *  to `tank2tank/v1`. A bare `kind` check used to admit payloads that
 *  poisoned consumers downstream: missing `damage` → `Math.max(0,
 *  hp - undefined)` = NaN hp forever; negative `damage` healed past
 *  MAX_HP; `1e309` parses to `Infinity` pose/speed (NaN extrapolation);
 *  missing `from` crashed the fire handler on `.x` reads. `isNetMessage`
 *  now validates every field the consumers actually read:
 *  - strings: name/color/peer ids/shooterName must be strings (peer-id
 *    fields additionally non-empty where they key rosters);
 *  - numerics (x/z/yaws/speed/hp/seq/t/from/dir): finite numbers only;
 *  - `alive`: boolean;
 *  - `hit.damage`: finite AND in (0, 1000] — our only publisher sends
 *    SHELL_DAMAGE (34); the generous cap rejects insta-kill/heal spoofs
 *    without pinning the exact tuning constant here;
 *  - `fire.dir`: finite and non-zero length (a zero dir is never a
 *    legitimate shot — the publisher sends a unit muzzle direction).
 *  Extra unknown fields are tolerated (forward-compatible). */
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNonEmptyStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isVec3Wire = (v: unknown): v is Vec3Wire => {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return isFiniteNum(o.x) && isFiniteNum(o.y) && isFiniteNum(o.z);
};

export const isNetMessage = (v: unknown): v is NetMessage => {
  if (typeof v !== 'object' || v === null) return false;
  const m = v as Record<string, unknown>;
  switch (m.kind) {
    case 'state':
      return (
        isNonEmptyStr(m.peerId) &&
        typeof m.name === 'string' && typeof m.color === 'string' &&
        isFiniteNum(m.seq) && isFiniteNum(m.t) &&
        isFiniteNum(m.x) && isFiniteNum(m.z) &&
        isFiniteNum(m.hullYaw) && isFiniteNum(m.turretYaw) &&
        isFiniteNum(m.speed) && isFiniteNum(m.hp) &&
        typeof m.alive === 'boolean'
      );
    case 'fire':
      return (
        isNonEmptyStr(m.peerId) && typeof m.name === 'string' &&
        isFiniteNum(m.seq) && isFiniteNum(m.t) &&
        isVec3Wire(m.from) && isVec3Wire(m.dir) &&
        (m.dir.x !== 0 || m.dir.y !== 0 || m.dir.z !== 0)
      );
    case 'hit':
      return (
        isNonEmptyStr(m.victim) && isNonEmptyStr(m.shooter) &&
        typeof m.shooterName === 'string' &&
        isFiniteNum(m.damage) && m.damage > 0 && m.damage <= 1000
      );
    case 'bye':
      return isNonEmptyStr(m.peerId);
    default:
      return false;
  }
};

export const encodeMessage = (m: NetMessage): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(m));

export const decodeMessage = (data: Uint8Array): NetMessage | null => {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(data));
    return isNetMessage(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

/** One rendered pose of a remote tank, sampled from its snapshot buffer. */
export interface PoseSnapshot {
  x: number;
  z: number;
  hullYaw: number;
  turretYaw: number;
  hp: number;
  alive: boolean;
  /** true when extrapolating past the newest snapshot */
  extrapolating: boolean;
}

const MAX_SNAPSHOTS = 24;
const DEFAULT_DELAY_MS = 120;

/** Shortest-arc angle lerp. */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/**
 * Ring buffer of `state` snapshots for one remote peer. `sample(now)` renders
 * ~120ms in the past (standard snapshot interpolation), linearly blending the
 * surrounding snapshots; past the newest snapshot it extrapolates briefly
 * along the last velocity before freezing. Pure and clock-injectable so it
 * can be unit-tested deterministically.
 */
export class SnapshotBuffer {
  private snaps: StateMessage[] = [];

  constructor(private readonly delayMs = DEFAULT_DELAY_MS) {}

  push(m: StateMessage): void {
    const last = this.snaps[this.snaps.length - 1];
    if (last && m.seq <= last.seq) return; // out-of-order / duplicate
    this.snaps.push(m);
    if (this.snaps.length > MAX_SNAPSHOTS) this.snaps.shift();
  }

  get size(): number {
    return this.snaps.length;
  }

  get latest(): StateMessage | null {
    return this.snaps[this.snaps.length - 1] ?? null;
  }

  clear(): void {
    this.snaps = [];
  }

  sample(nowMs: number): PoseSnapshot | null {
    const n = this.snaps.length;
    if (n === 0) return null;
    const newest = this.snaps[n - 1];
    const target = nowMs - this.delayMs;

    if (n === 1 || target >= newest.t) {
      // At/past the newest snapshot: extrapolate along heading by speed,
      // capped so a vanished peer freezes instead of driving forever.
      const ageMs = Math.max(0, target - newest.t);
      const capped = Math.min(ageMs, 1000) / 1000;
      const vx = Math.sin(newest.hullYaw) * newest.speed;
      const vz = Math.cos(newest.hullYaw) * newest.speed;
      return {
        x: newest.x + vx * capped,
        z: newest.z + vz * capped,
        hullYaw: newest.hullYaw,
        turretYaw: newest.turretYaw,
        hp: newest.hp,
        alive: newest.alive,
        extrapolating: ageMs > 0,
      };
    }

    // Find surrounding pair (binary search on t).
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.snaps[mid].t <= target) lo = mid + 1;
      else hi = mid;
    }
    const b = this.snaps[lo];
    const a = this.snaps[Math.max(0, lo - 1)];
    const span = b.t - a.t;
    const f = span > 0 ? Math.max(0, Math.min(1, (target - a.t) / span)) : 0;
    return {
      x: a.x + (b.x - a.x) * f,
      z: a.z + (b.z - a.z) * f,
      hullYaw: lerpAngle(a.hullYaw, b.hullYaw, f),
      turretYaw: lerpAngle(a.turretYaw, b.turretYaw, f),
      hp: b.hp,
      alive: b.alive,
      extrapolating: false,
    };
  }
}

/** Wrap-aware yaw difference in [-PI, PI]. */
export const angleDelta = (a: number, b: number): number => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
