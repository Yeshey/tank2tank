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
  /** Optional tank visual/physics scale (1.0..MAX_TANK_SCALE) synced across peers. */
  scale?: number;
  /** Optional player lifetime XP (points + spentPoints) synced for the live XP scoreboard. */
  xp?: number;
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
  /** Wall-bounce ricochets still available to this shell (0..8);
   *  absent = no bounces (legacy publishers). */
  bounces?: number;
  /** Diep.io-style bullet penetration rank (0..10); absent = stock. */
  penetration?: number;
  /** Bullet knockback multiplier (0..20); absent = 1. */
  knockback?: number;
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
  /** Optional world-XZ bullet knockback impulse applied by victim physics. */
  kbX?: number;
  kbZ?: number;
}

export interface ByeMessage {
  kind: 'bye';
  peerId: string;
}

// --- Game-expansion support (#29953764 Lane 0, human 2026-12-15 ~14:35 CET;
// Lane 1 leads gameplay, Lane 0 owns the wire). Every kind below goes
// through the same gauntlet as state/fire/hit: `isNetMessage` shape +
// semantic-range validation, sender binding in netClient
// (`bindMessageToSender`: the claiming peer must be the signed
// gossipsub sender, relay exemption aside), and claim-at-boundary
// dedup (netClient trackers) BEFORE the app handler sees it.
// Placement of walls/entities stays deterministic-seeded (maze.ts /
// Lane-1 spawn director); these messages carry only session STATE
// (damage ledgers, authority snapshots), never placement.

/** Shell-impact damage against a destructible wall segment.
 *  `peerId` = the shooter (sender-bound); `wallId` = the maze
 *  `WallBox.id` (`w:<chunkX>,<chunkZ>:h|v:<line>:<from>`) — the
 *  consumer matches it against its local streamed walls and ignores
 *  unknown ids (a wall in a chunk the consumer has not streamed is a
 *  no-op, damage resets on unload per the Lane-1 ADR). `seq` = the
 *  shooter's shell seq (same counter as `fire.seq`/`hit.seq`);
 *  `at` = impact point (crack/spark cosmetic anchor). Damage is
 *  session state summed by consumers against their hidden wall-HP
 *  pool — it is NOT victim-authoritative (no single victim exists);
 *  sender-binding + dedup are the spoof guards at this layer. */
export interface WallHitMessage {
  kind: 'wallHit';
  peerId: string;
  wallId: string;
  seq: number;
  t: number;
  damage: number;
  at: Vec3Wire;
}

/** A wall segment was destroyed (its summed `wallHit` damage crossed
 *  the pool). `peerId` = the peer whose local sim observed the
 *  destruction (sender-bound). Advisory at the boundary: the first
 *  admitted `wallDown` per `wallId` wins (netClient dedup); Lane-1
 *  consumers should corroborate against their own damage ledger
 *  before dropping a collider. */
export interface WallDownMessage {
  kind: 'wallDown';
  peerId: string;
  wallId: string;
  seq: number;
  t: number;
}

/** Tank-vs-tank ram damage claim: victim-authoritative application
 *  exactly like `hit` (only the victim's app applies it), published
 *  by the ATTACKER's sim when its local physics registers contact —
 *  `attacker` is the sender-bound claim identity (mirrors
 *  `hit.shooter`). `damage` ∝ `relativeSpeed` at contact is the
 *  publisher's computation; the wire only bounds both fields.
 *  `seq` optional for symmetry with `hit` (absent ⇒ the boundary's
 *  legacy time-window dedup applies, see claimLegacyHitSeq). */
export interface RamMessage {
  kind: 'ram';
  victim: string;
  attacker: string;
  attackerName: string;
  damage: number;
  relativeSpeed: number;
  seq?: number;
  t: number;
}

/** Simulated-entity kinds carried by `entity` snapshots. */
export type EntityKind = 'ai' | 'boss' | 'polygon';

/** Single-authority entity snapshot (AI mini-tank / boss / polygon):
 *  ONE authority peer simulates the entity and publishes snapshots;
 *  every other peer renders interpolated poses from the same
 *  SnapshotBuffer discipline as player `state`. `peerId` = the
 *  authority (sender-bound — a non-authority peer cannot inject
 *  snapshots for an entity it claims to own; authority TRANSFER is
 *  a Lane-1 consumer concern: bind entityId→authority on first
 *  admitted snapshot, ignore later publishers). `seq` is the
 *  authority's monotonic per-entity counter (stale/out-of-order
 *  snapshots drop at the boundary, latest-wins). `hp <= maxHp` is
 *  a wire invariant (boss-bar fraction). Placement (which polygon
 *  sits where, AI spawn spots) stays seeded/deterministic — only
 *  this live state rides the wire. */
export interface EntityMessage {
  kind: 'entity';
  peerId: string;
  entityId: string;
  entityKind: EntityKind;
  name: string;
  seq: number;
  t: number;
  x: number;
  z: number;
  hullYaw: number;
  turretYaw: number;
  speed: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  level: number;
  scale: number;
  value: number;
  /** Optional 3D kinematics (Rapier3D dynamic bodies: altitude + linear velocity). */
  y?: number;
  vx?: number;
  vy?: number;
  vz?: number;
}

/** Non-authority physical impulse claim against a dynamic entity (e.g. a
 *  player ramming or pushing a polygon owned by another peer's committee
 *  primary). Sender-bound (`peerId`) and bounded on the wire so a malicious
 *  peer cannot launch entities to infinity. */
export interface EntityImpulseMessage {
  kind: 'entityImpulse';
  peerId: string;
  entityId: string;
  seq: number;
  t: number;
  ix: number;
  iy: number;
  iz: number;
  tx?: number;
  ty?: number;
  tz?: number;
}

/** Cosmetic event kinds: pure presentation triggers (an impact
 *  spark, a crack appearing, a death burst, a spawn flash). No
 *  damage/state authority rides here — consumers that need damage
 *  use `wallHit`/`hit`/`ram`/`entity`. `targetId` names what the
 *  effect plays on (wall id, entity id, peer id, …). */
export type FxKind = 'impact' | 'crack' | 'death' | 'spawn' | 'spark';

export interface FxMessage {
  kind: 'fx';
  peerId: string;
  fx: FxKind;
  targetId: string;
  seq: number;
  t: number;
  at: Vec3Wire;
}

// --- Scaling / verifiable-AI / upgrade wire types (Lane 0 owns the wire).
// Same gauntlet as every kind above: `isNetMessage` shape + semantic
// range validation before any consumer sees the payload. These are
// typed and validated here; sender-binding/dedup at the netClient
// boundary is the consuming lane's follow-up (the messages are
// inert until a consumer subscribes — admitting them at the codec
// layer only means `decodeMessage` no longer drops them).

/** A greeter/bootstrap relay's self-advertisement: region, how many
 *  peers it can reach directly, its fan-in cap, whether it is
 *  draining, and the multiaddrs a client should dial to reach it. */
export interface GreeterMessage {
  kind: 'greeter';
  peerId: string;
  region: string;
  seq: number;
  t: number;
  directPeers: number;
  maxFanIn: number;
  draining: boolean;
  multiaddrs: string[];
}

/** A peer introduction: the introducer (`peerId`, sender-bound)
 *  vouches that `introducedPeerId` is reachable at `multiaddrs`,
 *  optionally with its last known position (`x`/`z`) so the target
 *  can pick a sensible approach. `targetPeerId` is the intended
 *  recipient (informational at the codec layer). */
export interface PeerIntroMessage {
  kind: 'peerIntro';
  peerId: string;
  targetPeerId: string;
  introducedPeerId: string;
  seq: number;
  t: number;
  multiaddrs: string[];
  x?: number;
  z?: number;
}

/** A signed attestation by an authority that an entity event
 *  (`kill` of / `checkpoint` by) happened at (`epoch`, `tick`),
 *  binding the outcome to `stateHash` so verifiers can replay.
 *  `winnerPeerId` is present on kill attestations. */
export interface EntityAttestMessage {
  kind: 'entityAttest';
  peerId: string;
  entityId: string;
  epoch: number;
  tick: number;
  event: 'kill' | 'checkpoint';
  winnerPeerId?: string;
  stateHash: string;
  seq: number;
  t: number;
}

/** A challenge to someone's attestation: the challenger claims the
 *  hash at (`epoch`, `tick`) should have been `expectedHash`, not
 *  the `observedHash` in the attested state. */
export interface EntityChallengeMessage {
  kind: 'entityChallenge';
  peerId: string;
  accusedPeerId: string;
  entityId: string;
  epoch: number;
  tick: number;
  reason: string;
  expectedHash: string;
  observedHash: string;
  seq: number;
  t: number;
}

/** An incremental-upgrade manifest: which build (`version` /
 *  `rootCid`, optional `configCid`) peers should roll to, the
 *  minimum protocol they must speak, over what rollout window,
 *  issued at `issuedAt`, authenticated by `sig`. */
export interface UpgradeManifestMessage {
  kind: 'upgradeManifest';
  peerId: string;
  version: string;
  rootCid: string;
  configCid?: string;
  minProtocol: number;
  rolloutWindowS: number;
  issuedAt: number;
  sig: string;
  seq: number;
  t: number;
}

export type NetMessage =
  | StateMessage
  | FireMessage
  | HitMessage
  | ByeMessage
  | WallHitMessage
  | WallDownMessage
  | RamMessage
  | EntityMessage
  | EntityImpulseMessage
  | FxMessage
  | GreeterMessage
  | PeerIntroMessage
  | EntityAttestMessage
  | EntityChallengeMessage
  | UpgradeManifestMessage;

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
// Expansion kinds (#29953764): boss/AI hp pools dwarf the 1000 player
// cap (a boss is jackpot-scale by design); damage claims (wall/ram)
// keep the hit cap; entity `value` is a points bounty.
const MAX_WIRE_ENTITY_HP = 1_000_000;
const MAX_WIRE_ENTITY_VALUE = 1_000_000;
const MAX_WIRE_LEVEL = 1000;
const ENTITY_KINDS: readonly string[] = ['ai', 'boss', 'polygon'];
const FX_KINDS: readonly string[] = ['impact', 'crack', 'death', 'spawn', 'spark'];
const isSeqField = (v: unknown): boolean => inRange(v, 0, Number.MAX_SAFE_INTEGER);
const isMultiaddrList = (v: unknown, min: number, max: number): v is string[] =>
  Array.isArray(v) &&
  v.length >= min &&
  v.length <= max &&
  v.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 512);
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
        typeof m.alive === 'boolean' &&
        (m.scale === undefined || inRange(m.scale, 0.2, 5)) &&
        (m.xp === undefined || inRange(m.xp, 0, 1e9))
      );
    case 'fire':
      return (
        isWireId(m.peerId) && isWireText(m.name) &&
        inRange(m.seq, 0, Number.MAX_SAFE_INTEGER) && inRange(m.t, 0, Number.MAX_SAFE_INTEGER) &&
        isVec3Wire(m.from, MAX_WIRE_COORD) && isVec3Wire(m.dir) &&
        isUnitDir(m.dir) &&
        (m.bounces === undefined || (typeof m.bounces === 'number' && Number.isInteger(m.bounces) && inRange(m.bounces, 0, 8))) &&
        (m.penetration === undefined || (typeof m.penetration === 'number' && Number.isInteger(m.penetration) && inRange(m.penetration, 0, 10))) &&
        (m.knockback === undefined || inRange(m.knockback, 0, 20))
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
        (m.seq === undefined || (isFiniteNum(m.seq) && m.seq >= 0)) &&
        (m.kbX === undefined || inRange(m.kbX, -2500, 2500)) &&
        (m.kbZ === undefined || inRange(m.kbZ, -2500, 2500))
      );
    case 'bye':
      return isWireId(m.peerId);
    case 'wallHit':
      return (
        isWireId(m.peerId) && isWireId(m.wallId) &&
        isSeqField(m.seq) && isSeqField(m.t) &&
        isFiniteNum(m.damage) && m.damage > 0 && m.damage <= 1000 &&
        isVec3Wire(m.at, MAX_WIRE_COORD)
      );
    case 'wallDown':
      return isWireId(m.peerId) && isWireId(m.wallId) && isSeqField(m.seq) && isSeqField(m.t);
    case 'ram':
      return (
        isWireId(m.victim) && isWireId(m.attacker) &&
        isWireText(m.attackerName) &&
        isFiniteNum(m.damage) && m.damage > 0 && m.damage <= 1000 &&
        inRange(m.relativeSpeed, 0, MAX_WIRE_SPEED) &&
        isSeqField(m.t) &&
        (m.seq === undefined || (isFiniteNum(m.seq) && m.seq >= 0))
      );
    case 'entity':
      return (
        isWireId(m.peerId) && isWireId(m.entityId) &&
        typeof m.entityKind === 'string' && ENTITY_KINDS.includes(m.entityKind) &&
        isWireText(m.name) &&
        isSeqField(m.seq) && isSeqField(m.t) &&
        inRange(m.x, -MAX_WIRE_COORD, MAX_WIRE_COORD) && inRange(m.z, -MAX_WIRE_COORD, MAX_WIRE_COORD) &&
        inRange(m.hullYaw, -MAX_WIRE_YAW, MAX_WIRE_YAW) && inRange(m.turretYaw, -MAX_WIRE_YAW, MAX_WIRE_YAW) &&
        inRange(m.speed, 0, MAX_WIRE_SPEED) &&
        inRange(m.hp, 0, MAX_WIRE_ENTITY_HP) && inRange(m.maxHp, 0, MAX_WIRE_ENTITY_HP) && m.hp <= m.maxHp &&
        typeof m.alive === 'boolean' &&
        Number.isInteger(m.level) && inRange(m.level, 0, MAX_WIRE_LEVEL) &&
        inRange(m.scale, 0.1, 20) &&
        inRange(m.value, 0, MAX_WIRE_ENTITY_VALUE) &&
        (m.y === undefined || inRange(m.y, -10, 200)) &&
        (m.vx === undefined || inRange(m.vx, -MAX_WIRE_SPEED, MAX_WIRE_SPEED)) &&
        (m.vy === undefined || inRange(m.vy, -MAX_WIRE_SPEED, MAX_WIRE_SPEED)) &&
        (m.vz === undefined || inRange(m.vz, -MAX_WIRE_SPEED, MAX_WIRE_SPEED))
      );
    case 'entityImpulse':
      return (
        isWireId(m.peerId) && isWireId(m.entityId) &&
        isSeqField(m.seq) && isSeqField(m.t) &&
        inRange(m.ix, -2500, 2500) && inRange(m.iy, -2500, 2500) && inRange(m.iz, -2500, 2500) &&
        (m.tx === undefined || inRange(m.tx, -1500, 1500)) &&
        (m.ty === undefined || inRange(m.ty, -1500, 1500)) &&
        (m.tz === undefined || inRange(m.tz, -1500, 1500))
      );
    case 'fx':
      return (
        isWireId(m.peerId) &&
        typeof m.fx === 'string' && FX_KINDS.includes(m.fx) &&
        isWireId(m.targetId) &&
        isSeqField(m.seq) && isSeqField(m.t) &&
        isVec3Wire(m.at, MAX_WIRE_COORD)
      );
    // Scaling / verifiable-AI / upgrade kinds: same spoof posture —
    // every id length-capped, every count/coord bounded, optionals
    // validated when present (an absent optional is fine; a present
    // garbage optional is not).
    case 'greeter':
      return (
        isWireId(m.peerId) &&
        isWireId(m.region) && m.region.length <= 64 &&
        isSeqField(m.seq) && isSeqField(m.t) &&
        inRange(m.directPeers, 0, 1000) &&
        inRange(m.maxFanIn, 1, 200) &&
        typeof m.draining === 'boolean' &&
        isMultiaddrList(m.multiaddrs, 0, 8)
      );
    case 'peerIntro':
      return (
        isWireId(m.peerId) &&
        isWireId(m.targetPeerId) &&
        isWireId(m.introducedPeerId) &&
        isSeqField(m.seq) && isSeqField(m.t) &&
        isMultiaddrList(m.multiaddrs, 1, 8) &&
        (m.x === undefined || inRange(m.x, -MAX_WIRE_COORD, MAX_WIRE_COORD)) &&
        (m.z === undefined || inRange(m.z, -MAX_WIRE_COORD, MAX_WIRE_COORD))
      );
    case 'entityAttest':
      return (
        isWireId(m.peerId) &&
        isWireId(m.entityId) &&
        inRange(m.epoch, 0, Number.MAX_SAFE_INTEGER) &&
        inRange(m.tick, 0, Number.MAX_SAFE_INTEGER) &&
        (m.event === 'kill' || m.event === 'checkpoint') &&
        (m.winnerPeerId === undefined || isWireId(m.winnerPeerId)) &&
        isWireId(m.stateHash) &&
        isSeqField(m.seq) && isSeqField(m.t)
      );
    case 'entityChallenge':
      return (
        isWireId(m.peerId) &&
        isWireId(m.accusedPeerId) &&
        isWireId(m.entityId) &&
        inRange(m.epoch, 0, Number.MAX_SAFE_INTEGER) &&
        inRange(m.tick, 0, Number.MAX_SAFE_INTEGER) &&
        isWireText(m.reason) &&
        isWireId(m.expectedHash) &&
        isWireId(m.observedHash) &&
        isSeqField(m.seq) && isSeqField(m.t)
      );
    case 'upgradeManifest':
      return (
        isWireId(m.peerId) &&
        isWireId(m.version) &&
        isWireId(m.rootCid) &&
        (m.configCid === undefined || isWireId(m.configCid)) &&
        inRange(m.minProtocol, 0, 10000) &&
        inRange(m.rolloutWindowS, 0, 86400) &&
        isSeqField(m.issuedAt) &&
        isWireId(m.sig) &&
        isSeqField(m.seq) && isSeqField(m.t)
      );
    default:
      return false;
  }
};

export const encodeMessage = (m: NetMessage): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(m));

// --- Compact binary codec for hot-path messages -----------------------
// `state` is published at ~20 Hz per peer and carried everything-hot:
// JSON costs ~230 B + stringify/parse GC per peer per tick on every
// receiver. All layouts little-endian throughout, sharing the
// 0x54,0x32 ('T2') magic; the third byte is the frame tag:
//
//   0x01 `state` (v1, byte-compatible with the original encoder):
//     flags 1 B  bit0 = alive (other bits must be 0 when decoding)
//     seq u32 (wraps at 2^32 — ordering/dedup key within a session)
//     t f64, x/z/hullYaw/turretYaw/speed/hp 6 x f32
//     peerId, name, color u8-length-prefixed UTF-8
//     Fixed part: 3+1+4+8+24 = 40 B + strings.
//
//   0x02 `entity`: flags (bit0 alive, bit1 hasHp always 1,
//     bits2-3 entityKind 0=ai/1=boss/2=polygon, bits4-7 must be 0),
//     seq u32, t f64, x/z/hullYaw/turretYaw/hp/maxHp/scale 7 x f32,
//     level u16, peerId/entityId/name u8-strings, then trailer
//     speed f32 + value f32 (required by isNetMessage + the entity
//     extrapolation/bounty consumers; appended AFTER the strings so
//     every spec'd offset above is honoured verbatim).
//   0x03 `fire`: seq u32, t f64, from.xyz + dir.xyz 6 x f32,
//     peerId u8-string, then trailer `name` u8-string (fire.name is
//     required by isNetMessage; same trailer rationale as entity).
//   0x04 `hit`: flags (bit0 hasSeq, bits1-7 must be 0), damage f32,
//     optional seq u32, shooter/shooterName/victim u8-strings.
//   0x05 `ram`: flags (bit0 hasSeq, bits1-7 must be 0), damage f32,
//     relativeSpeed f32, optional seq u32, attacker/attackerName/
//     victim u8-strings, then trailer t f64 (required by
//     isNetMessage; same trailer rationale).
//
// Any string >255 UTF-8 bytes, or a field the binary frame cannot
// represent validly, falls back to JSON; every other kind keeps the
// JSON fallback (leading 0x7b '{'), so the wire stays 100%
// JSON-interoperable for everything except the binary kinds above,
// and `decodeMessage` auto-detects. `encodeMessage` above stays JSON
// for back-compat (existing tests and any external JSON consumers
// keep working byte-for-byte).
const STATE_MAGIC = [0x54, 0x32, 0x01] as const;
const STATE_FIXED_LEN = 3 + 1 + 4 + 8 + 6 * 4; // magic+flags+seq+t+6xf32
const STATE_FLAG_ALIVE = 0x01;

const BIN_TAG_ENTITY = 0x02;
const BIN_TAG_FIRE = 0x03;
const BIN_TAG_HIT = 0x04;
const BIN_TAG_RAM = 0x05;
const BIN_TAG_ENTITY_3D = 0x06;
const BIN_TAG_STATE_V2 = 0x07; // v2 state: identical to 0x01 + trailing scale f32
const BIN_TAG_STATE_V3 = 0x08; // v3 state: identical to 0x07 + trailing xp u32
const ENTITY_FIXED_LEN = 3 + 1 + 4 + 8 + 7 * 4 + 2; // magic+flags+seq+t+7xf32+level u16 = 46
const ENTITY_TRAILER_LEN = 4 + 4; // speed f32 + value f32, after the strings
const ENTITY_3D_TRAILER_LEN = ENTITY_TRAILER_LEN + 16; // + y/vx/vy/vz 4 x f32
const ENTITY_FLAG_ALIVE = 0x01;
const ENTITY_FLAG_HAS_HP = 0x02; // always set by this encoder (hp/maxHp always ride)
const ENTITY_KIND_CODE: Record<EntityKind, number> = { ai: 0, boss: 1, polygon: 2 };
const ENTITY_KIND_DECODE: readonly EntityKind[] = ['ai', 'boss', 'polygon'];
const FIRE_FIXED_LEN = 3 + 4 + 8 + 6 * 4; // magic+seq+t+6xf32 = 39 (name trailer string follows peerId)
const HIT_FIXED_LEN = 3 + 1 + 4; // magic+flags+damage = 8 (+4 when seq present)
const RAM_FIXED_LEN = 3 + 1 + 4 + 4; // magic+flags+damage+relativeSpeed = 12 (+4 when seq present)
const RAM_TRAILER_LEN = 8; // t f64, after the strings
const BIN_FLAG_HAS_SEQ = 0x01;

/** Encode strings for a binary frame; null when any exceeds the u8 prefix. */
const encodeU8Strings = (values: string[]): Uint8Array[] | null => {
  const enc = new TextEncoder();
  const parts = values.map((v) => enc.encode(v));
  return parts.some((p) => p.length > 255) ? null : parts;
};

const writeU8Strings = (out: Uint8Array, parts: Uint8Array[], off: number): number => {
  for (const p of parts) {
    out[off] = p.length;
    out.set(p, off + 1);
    off += 1 + p.length;
  }
  return off;
};

/** Binary-encode a message: compact frames for state/entity/fire/hit/ram, JSON otherwise. */
export const encodeMessageBinary = (m: NetMessage): Uint8Array => {
  if (m.kind === 'entity') {
    const kindCode = ENTITY_KIND_CODE[m.entityKind];
    const parts = encodeU8Strings([m.peerId, m.entityId, m.name]);
    if (parts === null || kindCode === undefined) return encodeMessage(m);
    const has3d = m.y !== undefined || m.vx !== undefined || m.vy !== undefined || m.vz !== undefined;
    const trailerLen = has3d ? ENTITY_3D_TRAILER_LEN : ENTITY_TRAILER_LEN;
    const total = ENTITY_FIXED_LEN + parts.reduce((n, p) => n + 1 + p.length, 0) + trailerLen;
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    out[0] = 0x54; out[1] = 0x32; out[2] = has3d ? BIN_TAG_ENTITY_3D : BIN_TAG_ENTITY;
    out[3] = (m.alive ? ENTITY_FLAG_ALIVE : 0) | ENTITY_FLAG_HAS_HP | (kindCode << 2);
    view.setUint32(4, m.seq >>> 0, true);
    view.setFloat64(8, m.t, true);
    view.setFloat32(16, m.x, true);
    view.setFloat32(20, m.z, true);
    view.setFloat32(24, m.hullYaw, true);
    view.setFloat32(28, m.turretYaw, true);
    view.setFloat32(32, m.hp, true);
    view.setFloat32(36, m.maxHp, true);
    view.setFloat32(40, m.scale, true);
    view.setUint16(44, m.level, true);
    const off = writeU8Strings(out, parts, ENTITY_FIXED_LEN);
    view.setFloat32(off, m.speed, true);
    view.setFloat32(off + 4, m.value, true);
    if (has3d) {
      view.setFloat32(off + 8, m.y ?? 0, true);
      view.setFloat32(off + 12, m.vx ?? 0, true);
      view.setFloat32(off + 16, m.vy ?? 0, true);
      view.setFloat32(off + 20, m.vz ?? 0, true);
    }
    return out;
  }
  if (m.kind === 'fire') {
    // The 0x03 frame has no bounces/penetration/knockback bytes; ride JSON
    // when any optional upgrade metadata is present so nothing is dropped.
    if (m.bounces !== undefined || m.penetration !== undefined || m.knockback !== undefined) return encodeMessage(m);
    const parts = encodeU8Strings([m.peerId, m.name]);
    if (parts === null) return encodeMessage(m);
    const total = FIRE_FIXED_LEN + parts.reduce((n, p) => n + 1 + p.length, 0);
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    out[0] = 0x54; out[1] = 0x32; out[2] = BIN_TAG_FIRE;
    view.setUint32(3, m.seq >>> 0, true);
    view.setFloat64(7, m.t, true);
    view.setFloat32(15, m.from.x, true);
    view.setFloat32(19, m.from.y, true);
    view.setFloat32(23, m.from.z, true);
    view.setFloat32(27, m.dir.x, true);
    view.setFloat32(31, m.dir.y, true);
    view.setFloat32(35, m.dir.z, true);
    writeU8Strings(out, parts, FIRE_FIXED_LEN);
    return out;
  }
  if (m.kind === 'hit') {
    if (m.kbX !== undefined || m.kbZ !== undefined) return encodeMessage(m);
    const parts = encodeU8Strings([m.shooter, m.shooterName, m.victim]);
    if (parts === null) return encodeMessage(m);
    const hasSeq = m.seq !== undefined;
    const total = HIT_FIXED_LEN + (hasSeq ? 4 : 0) + parts.reduce((n, p) => n + 1 + p.length, 0);
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    out[0] = 0x54; out[1] = 0x32; out[2] = BIN_TAG_HIT;
    out[3] = hasSeq ? BIN_FLAG_HAS_SEQ : 0;
    view.setFloat32(4, m.damage, true);
    if (hasSeq) view.setUint32(8, (m.seq as number) >>> 0, true);
    writeU8Strings(out, parts, HIT_FIXED_LEN + (hasSeq ? 4 : 0));
    return out;
  }
  if (m.kind === 'ram') {
    const parts = encodeU8Strings([m.attacker, m.attackerName, m.victim]);
    if (parts === null) return encodeMessage(m);
    const hasSeq = m.seq !== undefined;
    const total = RAM_FIXED_LEN + (hasSeq ? 4 : 0) + parts.reduce((n, p) => n + 1 + p.length, 0) + RAM_TRAILER_LEN;
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    out[0] = 0x54; out[1] = 0x32; out[2] = BIN_TAG_RAM;
    out[3] = hasSeq ? BIN_FLAG_HAS_SEQ : 0;
    view.setFloat32(4, m.damage, true);
    view.setFloat32(8, m.relativeSpeed, true);
    if (hasSeq) view.setUint32(12, (m.seq as number) >>> 0, true);
    const off = writeU8Strings(out, parts, RAM_FIXED_LEN + (hasSeq ? 4 : 0));
    view.setFloat64(off, m.t, true);
    return out;
  }
  if (m.kind !== 'state') return encodeMessage(m);
  // Keep binary `state` on v1 (0x01) / v2 (0x07, +scale) for universal wire
  // compatibility across rolling deploys: already-open older tabs drop unknown
  // binary tags (0x08), causing one-way invisibility, whereas JSON `StateMessage`
  // with extra optional properties (`xp`) is accepted cleanly by every version!
  // (`decodeMessage` still decodes incoming 0x08 frames from existing tabs.)
  if (m.xp !== undefined) return encodeMessage(m);
  const enc = new TextEncoder();
  const parts = [enc.encode(m.peerId), enc.encode(m.name), enc.encode(m.color)];
  // A string whose UTF-8 length exceeds the u8 prefix cannot be
  // represented; `isNetMessage` caps peerId at 256 chars / name+color
  // at 64 chars, and multi-byte chars expand <=4x, so 256-char ids of
  // 4-byte runes could overflow — fall back to JSON rather than
  // truncate (the decoder would reject the result anyway).
  if (parts.some((p) => p.length > 255)) return encodeMessage(m);
  const hasScale = m.scale !== undefined;
  const trailerLen = hasScale ? 4 : 0;
  const total = STATE_FIXED_LEN + parts.reduce((n, p) => n + 1 + p.length, 0) + trailerLen;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out[0] = STATE_MAGIC[0]; out[1] = STATE_MAGIC[1]; out[2] = hasScale ? BIN_TAG_STATE_V2 : STATE_MAGIC[2];
  out[3] = m.alive ? STATE_FLAG_ALIVE : 0;
  view.setUint32(4, m.seq >>> 0, true);
  view.setFloat64(8, m.t, true);
  view.setFloat32(16, m.x, true);
  view.setFloat32(20, m.z, true);
  view.setFloat32(24, m.hullYaw, true);
  view.setFloat32(28, m.turretYaw, true);
  view.setFloat32(32, m.speed, true);
  view.setFloat32(36, m.hp, true);
  let off = STATE_FIXED_LEN;
  for (const p of parts) {
    out[off] = p.length;
    out.set(p, off + 1);
    off += 1 + p.length;
  }
  if (hasScale) {
    view.setFloat32(off, m.scale ?? 1, true);
  }
  return out;
};

/** Decode a v1 (0x01), v2 (0x07, +scale), or v3 (0x08, +scale +xp) binary `state`; null on any truncation/corruption. */
const decodeStateBinary = (data: Uint8Array, hasScale = false, hasXp = false): StateMessage | null => {
  const trailerLen = (hasScale ? 4 : 0) + (hasXp ? 4 : 0);
  if (data.length < STATE_FIXED_LEN + 3 + trailerLen) return null; // fixed + 3 length bytes minimum
  const flags = data[3];
  if (flags & ~STATE_FLAG_ALIVE) return null; // unknown flag bits: not v1
  // DataView over the caller's buffer honours byteOffset (pooled slabs).
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const seq = view.getUint32(4, true);
  const t = view.getFloat64(8, true);
  const x = view.getFloat32(16, true);
  const z = view.getFloat32(20, true);
  const hullYaw = view.getFloat32(24, true);
  const turretYaw = view.getFloat32(28, true);
  const speed = view.getFloat32(32, true);
  const hp = view.getFloat32(36, true);
  const dec = new TextDecoder('utf-8', { fatal: true });
  const strings: string[] = [];
  let off = STATE_FIXED_LEN;
  try {
    for (let i = 0; i < 3; i++) {
      if (off >= data.length) return null;
      const len = data[off];
      off += 1;
      if (off + len > data.length) return null;
      strings.push(dec.decode(data.subarray(off, off + len)));
      off += len;
    }
  } catch {
    return null; // invalid UTF-8
  }
  if (off + trailerLen !== data.length) return null; // trailing bytes: not a valid frame
  const m: StateMessage = {
    kind: 'state',
    peerId: strings[0],
    seq,
    t,
    name: strings[1],
    color: strings[2],
    x, z, hullYaw, turretYaw, speed, hp,
    alive: (flags & STATE_FLAG_ALIVE) !== 0,
    ...(hasScale ? { scale: view.getFloat32(off, true) } : {}),
    ...(hasXp ? { xp: view.getUint32(off + (hasScale ? 4 : 0), true) } : {}),
  };
  // Same gauntlet as JSON: f32 rounding can push a borderline value
  // out of range (and NaN payloads decode to NaN) — validate before
  // returning so a hostile/corrupt frame never reaches consumers.
  return isNetMessage(m) ? m : null;
};

/** Read `count` u8-length-prefixed UTF-8 strings from `off`; null on
 *  truncation or invalid UTF-8. Returns strings + the offset past them
 *  (trailer/verifier reads what follows). */
const readU8Strings = (data: Uint8Array, off: number, count: number): { strings: string[]; off: number } | null => {
  const dec = new TextDecoder('utf-8', { fatal: true });
  const strings: string[] = [];
  try {
    for (let i = 0; i < count; i++) {
      if (off >= data.length) return null;
      const len = data[off];
      off += 1;
      if (off + len > data.length) return null;
      strings.push(dec.decode(data.subarray(off, off + len)));
      off += len;
    }
  } catch {
    return null; // invalid UTF-8
  }
  return { strings, off };
};

/** Decode a 0x02 or 0x06 `entity` frame; null on any truncation/corruption. */
const decodeEntityBinary = (data: Uint8Array, has3d = false): EntityMessage | null => {
  const trailerLen = has3d ? ENTITY_3D_TRAILER_LEN : ENTITY_TRAILER_LEN;
  if (data.length < ENTITY_FIXED_LEN + 3 + trailerLen) return null;
  const flags = data[3];
  if (flags & 0xf0) return null; // bits 4..7 must be 0
  if (!(flags & ENTITY_FLAG_HAS_HP)) return null; // this codec always carries hp
  const kindCode = (flags >> 2) & 0x03;
  if (kindCode > 2) return null; // 3 is not an EntityKind
  const entityKind = ENTITY_KIND_DECODE[kindCode];
  // DataView over the caller's buffer honours byteOffset (pooled slabs).
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const seq = view.getUint32(4, true);
  const t = view.getFloat64(8, true);
  const x = view.getFloat32(16, true);
  const z = view.getFloat32(20, true);
  const hullYaw = view.getFloat32(24, true);
  const turretYaw = view.getFloat32(28, true);
  const hp = view.getFloat32(32, true);
  const maxHp = view.getFloat32(36, true);
  const scale = view.getFloat32(40, true);
  const level = view.getUint16(44, true);
  const read = readU8Strings(data, ENTITY_FIXED_LEN, 3);
  if (read === null) return null;
  if (read.off + trailerLen > data.length) return null;
  const speed = view.getFloat32(read.off, true);
  const value = view.getFloat32(read.off + 4, true);
  if (read.off + trailerLen !== data.length) return null; // trailing bytes
  const m: EntityMessage = {
    kind: 'entity', peerId: read.strings[0], entityId: read.strings[1], entityKind,
    name: read.strings[2], seq, t, x, z, hullYaw, turretYaw, speed, hp, maxHp,
    alive: (flags & ENTITY_FLAG_ALIVE) !== 0, level, scale, value,
    ...(has3d
      ? {
          y: view.getFloat32(read.off + 8, true),
          vx: view.getFloat32(read.off + 12, true),
          vy: view.getFloat32(read.off + 16, true),
          vz: view.getFloat32(read.off + 20, true),
        }
      : {}),
  };
  return isNetMessage(m) ? m : null;
};

/** Decode a 0x03 `fire` frame; null on any truncation/corruption. */
const decodeFireBinary = (data: Uint8Array): FireMessage | null => {
  if (data.length < FIRE_FIXED_LEN + 2) return null; // fixed + 2 length bytes minimum
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const seq = view.getUint32(3, true);
  const t = view.getFloat64(7, true);
  const from = { x: view.getFloat32(15, true), y: view.getFloat32(19, true), z: view.getFloat32(23, true) };
  const dir = { x: view.getFloat32(27, true), y: view.getFloat32(31, true), z: view.getFloat32(35, true) };
  const read = readU8Strings(data, FIRE_FIXED_LEN, 2);
  if (read === null || read.off !== data.length) return null;
  const m: FireMessage = { kind: 'fire', peerId: read.strings[0], name: read.strings[1], seq, t, from, dir };
  return isNetMessage(m) ? m : null;
};

/** Decode a 0x04 `hit` frame; null on any truncation/corruption. */
const decodeHitBinary = (data: Uint8Array): HitMessage | null => {
  if (data.length < HIT_FIXED_LEN + 3) return null; // fixed + 3 length bytes minimum
  const flags = data[3];
  if (flags & ~BIN_FLAG_HAS_SEQ) return null; // bits 1..7 must be 0
  const hasSeq = (flags & BIN_FLAG_HAS_SEQ) !== 0;
  const fixedLen = HIT_FIXED_LEN + (hasSeq ? 4 : 0);
  if (data.length < fixedLen + 3) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const damage = view.getFloat32(4, true);
  const seq = hasSeq ? view.getUint32(8, true) : undefined;
  const read = readU8Strings(data, fixedLen, 3);
  if (read === null || read.off !== data.length) return null;
  const m: HitMessage = { kind: 'hit', victim: read.strings[2], shooter: read.strings[0], shooterName: read.strings[1], damage };
  if (seq !== undefined) m.seq = seq;
  return isNetMessage(m) ? m : null;
};

/** Decode a 0x05 `ram` frame; null on any truncation/corruption. */
const decodeRamBinary = (data: Uint8Array): RamMessage | null => {
  if (data.length < RAM_FIXED_LEN + 3 + RAM_TRAILER_LEN) return null;
  const flags = data[3];
  if (flags & ~BIN_FLAG_HAS_SEQ) return null; // bits 1..7 must be 0
  const hasSeq = (flags & BIN_FLAG_HAS_SEQ) !== 0;
  const fixedLen = RAM_FIXED_LEN + (hasSeq ? 4 : 0);
  if (data.length < fixedLen + 3 + RAM_TRAILER_LEN) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const damage = view.getFloat32(4, true);
  const relativeSpeed = view.getFloat32(8, true);
  const seq = hasSeq ? view.getUint32(12, true) : undefined;
  const read = readU8Strings(data, RAM_FIXED_LEN + (hasSeq ? 4 : 0), 3);
  if (read === null) return null;
  if (read.off + RAM_TRAILER_LEN > data.length) return null;
  const t = view.getFloat64(read.off, true);
  if (read.off + RAM_TRAILER_LEN !== data.length) return null; // trailing bytes
  const m: RamMessage = {
    kind: 'ram', victim: read.strings[2], attacker: read.strings[0],
    attackerName: read.strings[1], damage, relativeSpeed, t,
  };
  if (seq !== undefined) m.seq = seq;
  return isNetMessage(m) ? m : null;
};

/** True if `data` carries the v1, v2, or v3 binary-state magic. */
export const isBinaryStateFrame = (data: Uint8Array): boolean =>
  data.length >= 3 && data[0] === STATE_MAGIC[0] && data[1] === STATE_MAGIC[1] && (data[2] === STATE_MAGIC[2] || data[2] === BIN_TAG_STATE_V2 || data[2] === BIN_TAG_STATE_V3);

/** True if `data` carries any compact binary frame magic (0x01..0x08). */
export const isBinaryFrame = (data: Uint8Array): boolean =>
  data.length >= 3 && data[0] === 0x54 && data[1] === 0x32 && data[2] >= 0x01 && data[2] <= BIN_TAG_STATE_V3;

export const decodeMessage = (data: Uint8Array): NetMessage | null => {
  try {
    if (data.length >= 3 && data[0] === 0x54 && data[1] === 0x32) {
      switch (data[2]) {
        case 0x01: return decodeStateBinary(data, false, false);
        case BIN_TAG_ENTITY: return decodeEntityBinary(data, false);
        case BIN_TAG_FIRE: return decodeFireBinary(data);
        case BIN_TAG_HIT: return decodeHitBinary(data);
        case BIN_TAG_RAM: return decodeRamBinary(data);
        case BIN_TAG_ENTITY_3D: return decodeEntityBinary(data, true);
        case BIN_TAG_STATE_V2: return decodeStateBinary(data, true, false);
        case BIN_TAG_STATE_V3: return decodeStateBinary(data, true, true);
        default: return null; // unknown version tag: not a frame we speak
      }
    }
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
  /** interpolated speed (extrapolation: the newest snapshot's) —
   *  ram-collision velocity math reads the remote tank's speed from
   *  the sampled pose instead of re-deriving it from pose deltas. */
  speed: number;
  hp: number;
  alive: boolean;
  /** Synced remote tank scale (defaults to 1 when omitted by legacy peers). */
  scale?: number;
  /** true when extrapolating past the newest snapshot */
  extrapolating: boolean;
}

const MAX_SNAPSHOTS = 24;
/** Render delay: sample this far behind the newest snapshot. 60ms
 *  (was 120ms): at the 20 Hz publish cadence two snapshots span the
 *  window with margin, and the tank you see lags ~1 tick, not ~2. */
const DEFAULT_DELAY_MS = 60;
/** Max adaptive jitter-buffer delay (ms) on shaky/high-jitter links (mobile/Tor). */
const MAX_ADAPTIVE_DELAY_MS = 220;
/** Extrapolation cap past the newest snapshot (was 1000ms): a peer
 *  that just went silent freezes after 250ms of ghost-driving
 *  instead of sailing through walls for a full second. */
const MAX_EXTRAPOLATION_MS = 250;
/** Clock-offset resync threshold: if a fresh (receivedAt - t) sample
 *  disagrees with the smoothed offset by more than this (tab
 *  sleep/resume, clock-domain jump), snap to the new sample instead
 *  of EMA-ing across a multi-second lie. */
const CLOCK_RESYNC_MS = 2000;
/** Teleport/respawn snap threshold (world units): avoid lerping across the arena. */
const SNAP_TELEPORT_DIST = 25;

interface SnapshotEntry {
  msg: StateMessage;
  /** Sender timestamp translated into THIS peer's performance.now()
   *  domain (when the receiver supplied a receive time); equals
   *  `msg.t` verbatim on the legacy no-receive-time path. */
  localT: number;
}

/** Shortest-arc angle lerp. */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/**
 * Ring buffer of `state` snapshots for one remote peer. `sample(now)` renders
 * ~60ms in the past (standard snapshot interpolation), linearly blending the
 * surrounding snapshots; past the newest snapshot it extrapolates briefly
 * along the last velocity before freezing. Pure and clock-injectable so it
 * can be unit-tested deterministically.
 *
 * Clock skew (the cross-browser bug this fixes): senders stamp `t` with
 * THEIR OWN `performance.now()` — monotonic since that tab's navigation,
 * totally unrelated to the receiver's clock. Comparing `m.t` against the
 * receiver's `nowMs` made a tab opened 30s earlier render its peer ~2s in
 * the past, and the younger tab's peer extrapolate a second into the
 * future (through walls). `push(m, receivedAtMs)` therefore translates
 * every sender timestamp into the receiver's clock domain via a smoothed
 * offset: the snapshots all carry `localT` (= `m.t + clockOffsetMs`), and
 * `sample()` only ever compares against `localT`. Without `receivedAtMs`
 * the legacy behaviour is preserved verbatim (`localT = m.t`) so unit
 * tests that inject a single synthetic clock domain keep working.
 */
export class SnapshotBuffer {
  private snaps: SnapshotEntry[] = [];
  /** Smoothed (receiver clock − sender clock) offset in ms; null until
   *  the first receive-time-stamped push. */
  private clockOffsetMs: number | null = null;
  /** Inter-arrival jitter EMA (ms) for adaptive delay on shaky links. */
  private jitterMs = 0;
  private lastRecvMs: number | null = null;
  private lastSenderT: number | null = null;

  constructor(private readonly delayMs = DEFAULT_DELAY_MS) {}

  push(m: StateMessage, receivedAtMs?: number): void {
    const last = this.snaps[this.snaps.length - 1];
    if (last && m.seq <= last.msg.seq) return; // out-of-order / duplicate
    let localT: number;
    if (receivedAtMs !== undefined && Number.isFinite(receivedAtMs)) {
      if (this.lastRecvMs !== null && this.lastSenderT !== null) {
        const recvGap = receivedAtMs - this.lastRecvMs;
        const sendGap = m.t - this.lastSenderT;
        if (recvGap >= 0 && sendGap >= 0 && recvGap < CLOCK_RESYNC_MS && sendGap < CLOCK_RESYNC_MS) {
          const sampleJitter = Math.min(400, Math.abs(recvGap - sendGap));
          this.jitterMs = this.jitterMs * 0.85 + sampleJitter * 0.15;
        }
      }
      this.lastRecvMs = receivedAtMs;
      this.lastSenderT = m.t;
      const sampledOffset = receivedAtMs - m.t;
      if (this.clockOffsetMs === null || Math.abs(sampledOffset - this.clockOffsetMs) > CLOCK_RESYNC_MS) {
        // First sample, or a >2s disagreement (tab sleep/resume, jump):
        // trust the fresh sample outright instead of EMA-ing across it.
        this.clockOffsetMs = sampledOffset;
      } else {
        // Steady state: network jitter moves the estimate by ~1 tick at
        // a time; the 0.9/0.1 EMA keeps `localT` from jittering with it.
        this.clockOffsetMs = this.clockOffsetMs * 0.9 + sampledOffset * 0.1;
      }
      localT = m.t + this.clockOffsetMs;
    } else {
      localT = m.t;
    }
    // Snap cleanly on respawn (!alive -> alive) or large teleport (>25u) so a
    // respawned tank/entity never slides visually across the whole arena.
    const isTeleportOrRespawn =
      last !== undefined &&
      ((!last.msg.alive && m.alive) ||
        Math.hypot(m.x - last.msg.x, m.z - last.msg.z) > SNAP_TELEPORT_DIST);
    if (isTeleportOrRespawn) {
      this.snaps = [{ msg: m, localT }];
      return;
    }
    // Monotonicity: the smoothed offset can nudge `localT` backwards by
    // a hair between two pushes; binary search needs strictly rising
    // timestamps, so clamp to last+1ms instead of reordering.
    if (last && localT <= last.localT) localT = last.localT + 1;
    this.snaps.push({ msg: m, localT });
    if (this.snaps.length > MAX_SNAPSHOTS) this.snaps.shift();
  }

  get size(): number {
    return this.snaps.length;
  }

  get latest(): StateMessage | null {
    return this.snaps[this.snaps.length - 1]?.msg ?? null;
  }

  /** Effective render delay (ms): equals `delayMs` on clean/unit-test feeds,
   *  smoothly expands up to MAX_ADAPTIVE_DELAY_MS when network jitter > 15ms. */
  get effectiveDelayMs(): number {
    if (this.lastRecvMs === null || this.jitterMs <= 15) return this.delayMs;
    return Math.min(MAX_ADAPTIVE_DELAY_MS, Math.max(this.delayMs, this.delayMs + (this.jitterMs - 15) * 1.4));
  }

  clear(): void {
    this.snaps = [];
    this.clockOffsetMs = null;
    this.jitterMs = 0;
    this.lastRecvMs = null;
    this.lastSenderT = null;
  }

  /** Sample at `nowMs`. With `out` (a caller-owned scratch pose) the
   *  result is written into it and returned — zero allocation per
   *  sample, for per-frame render loops; without it a fresh pose is
   *  allocated exactly as before (callers may keep the reference). */
  sample(nowMs: number, out?: PoseSnapshot): PoseSnapshot | null {
    const n = this.snaps.length;
    if (n === 0) return null;
    const newest = this.snaps[n - 1];
    const target = nowMs - this.effectiveDelayMs;

    if (n === 1 || target >= newest.localT) {
      // At/past the newest snapshot: extrapolate along heading by speed,
      // capped so a vanished peer freezes instead of driving forever.
      const ageMs = Math.max(0, target - newest.localT);
      const capped = Math.min(ageMs, MAX_EXTRAPOLATION_MS) / 1000;
      const vx = Math.sin(newest.msg.hullYaw) * newest.msg.speed;
      const vz = Math.cos(newest.msg.hullYaw) * newest.msg.speed;
      const pose = out ?? ({} as PoseSnapshot);
      pose.x = newest.msg.x + vx * capped;
      pose.z = newest.msg.z + vz * capped;
      pose.hullYaw = newest.msg.hullYaw;
      pose.turretYaw = newest.msg.turretYaw;
      pose.speed = newest.msg.speed;
      pose.hp = newest.msg.hp;
      pose.alive = newest.msg.alive;
      pose.scale = newest.msg.scale;
      pose.extrapolating = ageMs > 0;
      return pose;
    }

    // Find surrounding pair (binary search on localT).
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.snaps[mid].localT <= target) lo = mid + 1;
      else hi = mid;
    }
    const b = this.snaps[lo].msg;
    const aEntry = this.snaps[Math.max(0, lo - 1)];
    const a = aEntry.msg;
    const span = this.snaps[lo].localT - aEntry.localT;
    const f = span > 0 ? Math.max(0, Math.min(1, (target - aEntry.localT) / span)) : 0;
    const pose = out ?? ({} as PoseSnapshot);
    pose.x = a.x + (b.x - a.x) * f;
    pose.z = a.z + (b.z - a.z) * f;
    pose.hullYaw = lerpAngle(a.hullYaw, b.hullYaw, f);
    pose.turretYaw = lerpAngle(a.turretYaw, b.turretYaw, f);
    pose.speed = a.speed + (b.speed - a.speed) * f;
    pose.hp = b.hp;
    pose.alive = b.alive;
    pose.scale = b.scale ?? a.scale;
    pose.extrapolating = false;
    return pose;
  }
}

/** Wrap-aware yaw difference in [-PI, PI]. */
export const angleDelta = (a: number, b: number): number => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
