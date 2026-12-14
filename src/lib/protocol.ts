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

/** Victim-authoritative damage claim: the victim applies the damage.
 *  `seq` (#29953665) is the shooter's shell seq for the shot that
 *  connected (same counter as `fire.seq` — the publisher's shellId).
 *  It lets receivers dedup a claim delivered twice (direct WebRTC
 *  leg + relay-leg re-delivery) — a claim has no other identity:
 *  duplicate damage (100 -> 32 from ONE shot) was live-proven in
 *  tests/p2p.spec.ts after the `fire`-leg dedup (#29953663) landed.
 *  Optional for wire back-compat: a claim without a finite seq is
 *  admitted exactly as before (legacy publishers), only a claim
 *  WITH a seq participates in dedup. */
export interface HitMessage {
  kind: 'hit';
  victim: string;
  shooter: string;
  shooterName: string;
  damage: number;
  seq?: number;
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
 *  Extra unknown fields are tolerated (forward-compatible).
 *
 *  Semantic ranges (#29953660 Lane 0): finiteness alone still admitted
 *  values every consumer renders/scores with — `hp` -5 or 1e6 (HUD pill
 *  width `(hp/MAX_HP)*100%`, scoreboard), `speed` 1e6 (1s extrapolation
 *  teleports the remote tank ~1e6u, float32-rendering garbage), poses at
 *  1e300, megabyte `name`/`color` strings baked into roster keys, and a
 *  `fire.dir` of magnitude 1e6 (Shells steps `dir * speed * delta`, so
 *  dir magnitude IS shell speed — a spoofed magnitude tunnels a shell
 *  across the arena in one frame). Bounds are generous multiples of
 *  what the only legitimate publisher (GameScene) can emit — hp via
 *  damageFighter ∈ [0, MAX_HP=100] capped at 1000 (10x headroom so a
 *  MAX_HP retune never silently drops a peer's state), speed =
 *  hypot(linvel) clamped to MAX_LINEAR_VELOCITY=12 capped at 50, yaws
 *  from atan2 ∈ [-π, π] capped at ±100, pose/fire-origin |coord| ≤ 1e6
 *  (≈23h of straight-line driving at max speed), names ≤64 (entry input
 *  maxLength=20), ids ≤256 (real peer ids ≈52), fire dir |dir| ∈
 *  [0.5, 2] around the publisher's normalized muzzle direction. */
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNonEmptyStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const MAX_WIRE_ID_LEN = 256;
const MAX_WIRE_TEXT_LEN = 64;
const MAX_WIRE_COORD = 1e6;
const MAX_WIRE_HP = 1000;
const MAX_WIRE_SPEED = 50;
const MAX_WIRE_YAW = 100;
const isWireId = (v: unknown): v is string => isNonEmptyStr(v) && v.length <= MAX_WIRE_ID_LEN;
const isWireText = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_WIRE_TEXT_LEN;
const inRange = (v: unknown, lo: number, hi: number): v is number =>
  isFiniteNum(v) && v >= lo && v <= hi;
const isVec3Wire = (v: unknown, maxAbs = Number.POSITIVE_INFINITY): v is Vec3Wire => {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    inRange(o.x, -maxAbs, maxAbs) && inRange(o.y, -maxAbs, maxAbs) && inRange(o.z, -maxAbs, maxAbs)
  );
};
/** Fire-direction magnitude band: |dir|² ∈ [0.25, 4] (the publisher
 *  normalizes the muzzle direction; Shells steps dir×speed so the
 *  magnitude is load-bearing, not cosmetic). */
const isUnitDir = (d: Vec3Wire): boolean => {
  const len2 = d.x * d.x + d.y * d.y + d.z * d.z;
  return len2 >= 0.25 && len2 <= 4;
};

export const isNetMessage = (v: unknown): v is NetMessage => {
  if (typeof v !== 'object' || v === null) return false;
  const m = v as Record<string, unknown>;
  switch (m.kind) {
    case 'state':
      return (
        isWireId(m.peerId) &&
        isWireText(m.name) && isWireText(m.color) &&
        inRange(m.seq, 0, Number.MAX_SAFE_INTEGER) && inRange(m.t, 0, Number.MAX_SAFE_INTEGER) &&
        inRange(m.x, -MAX_WIRE_COORD, MAX_WIRE_COORD) && inRange(m.z, -MAX_WIRE_COORD, MAX_WIRE_COORD) &&
        inRange(m.hullYaw, -MAX_WIRE_YAW, MAX_WIRE_YAW) && inRange(m.turretYaw, -MAX_WIRE_YAW, MAX_WIRE_YAW) &&
        inRange(m.speed, 0, MAX_WIRE_SPEED) && inRange(m.hp, 0, MAX_WIRE_HP) &&
        typeof m.alive === 'boolean'
      );
    case 'fire':
      return (
        isWireId(m.peerId) && isWireText(m.name) &&
        inRange(m.seq, 0, Number.MAX_SAFE_INTEGER) && inRange(m.t, 0, Number.MAX_SAFE_INTEGER) &&
        isVec3Wire(m.from, MAX_WIRE_COORD) && isVec3Wire(m.dir) &&
        isUnitDir(m.dir)
      );
    case 'hit':
      return (
        isWireId(m.victim) && isWireId(m.shooter) &&
        isWireText(m.shooterName) &&
        isFiniteNum(m.damage) && m.damage > 0 && m.damage <= 1000 &&
        // `seq` is optional (legacy publishers omit it); when present
        // it must be a finite shot counter — a garbage seq would
        // poison the dedup keyspace (NaN keys never collide, ∞ keys
        // collide across unrelated shots).
        (m.seq === undefined || (isFiniteNum(m.seq) && m.seq >= 0))
      );
    case 'bye':
      return isWireId(m.peerId);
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
