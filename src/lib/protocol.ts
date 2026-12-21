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
        inRange(m.value, 0, MAX_WIRE_ENTITY_VALUE)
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

// --- Compact binary codec for the hot-path `state` message -------------
// `state` is published at ~20 Hz per peer and carried everything-hot:
// JSON costs ~230 B + stringify/parse GC per peer per tick on every
// receiver. v1 layout (little-endian throughout):
//   magic     3 B   [0x54, 0x32, 0x01] = 'T','2',v1
//   flags     1 B   bit 0 = alive (other bits reserved, must be 0
//                   when decoding — a future flag bit is a new version)
//   seq       u32   (wraps at 2^32 — seq is only an ordering/dedup key
//                    within a session; SnapshotBuffer drops seq <= last
//                    so a wrapped publisher simply stops advancing,
//                    exactly the JSON path's behaviour past u32 too)
//   t         f64   sender performance.now() ms
//   x, z, hullYaw, turretYaw, speed, hp   6 x f32
//   peerId, name, color  u8-length-prefixed UTF-8 (lengths are BYTE
//                    lengths; the encoder rejects strings that cannot
//                    fit or would fail `isNetMessage`)
// That is 3+1+4+8+24 = 40 B fixed + strings (~60-100 B total for a
// real 52-char peer id). Any other kind falls back to JSON UTF-8
// (leading 0x7b '{'), so the wire stays 100% JSON-interoperable for
// everything except `state`, and `decodeMessage` auto-detects.
// `encodeMessage` above stays JSON for back-compat (existing tests
// and any external JSON consumers keep working byte-for-byte).
const STATE_MAGIC = [0x54, 0x32, 0x01] as const;
const STATE_FIXED_LEN = 3 + 1 + 4 + 8 + 6 * 4; // magic+flags+seq+t+6xf32
const STATE_FLAG_ALIVE = 0x01;

/** Binary-encode a message: compact v1 for `state`, JSON otherwise. */
export const encodeMessageBinary = (m: NetMessage): Uint8Array => {
  if (m.kind !== 'state') return encodeMessage(m);
  const enc = new TextEncoder();
  const parts = [enc.encode(m.peerId), enc.encode(m.name), enc.encode(m.color)];
  // A string whose UTF-8 length exceeds the u8 prefix cannot be
  // represented; `isNetMessage` caps peerId at 256 chars / name+color
  // at 64 chars, and multi-byte chars expand <=4x, so 256-char ids of
  // 4-byte runes could overflow — fall back to JSON rather than
  // truncate (the decoder would reject the result anyway).
  if (parts.some((p) => p.length > 255)) return encodeMessage(m);
  const total = STATE_FIXED_LEN + parts.reduce((n, p) => n + 1 + p.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set(STATE_MAGIC, 0);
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
  return out;
};

/** Decode a v1 binary `state`; null on any truncation/corruption. */
const decodeStateBinary = (data: Uint8Array): StateMessage | null => {
  if (data.length < STATE_FIXED_LEN + 3) return null; // fixed + 3 length bytes minimum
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
  if (off !== data.length) return null; // trailing bytes: not a v1 frame
  const m: StateMessage = {
    kind: 'state',
    peerId: strings[0],
    seq,
    t,
    name: strings[1],
    color: strings[2],
    x, z, hullYaw, turretYaw, speed, hp,
    alive: (flags & STATE_FLAG_ALIVE) !== 0,
  };
  // Same gauntlet as JSON: f32 rounding can push a borderline value
  // out of range (and NaN payloads decode to NaN) — validate before
  // returning so a hostile/corrupt frame never reaches consumers.
  return isNetMessage(m) ? m : null;
};

/** True if `data` carries the v1 binary-state magic. */
export const isBinaryStateFrame = (data: Uint8Array): boolean =>
  data.length >= 3 && data[0] === STATE_MAGIC[0] && data[1] === STATE_MAGIC[1] && data[2] === STATE_MAGIC[2];

export const decodeMessage = (data: Uint8Array): NetMessage | null => {
  try {
    if (isBinaryStateFrame(data)) return decodeStateBinary(data);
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
  /** true when extrapolating past the newest snapshot */
  extrapolating: boolean;
}

const MAX_SNAPSHOTS = 24;
/** Render delay: sample this far behind the newest snapshot. 60ms
 *  (was 120ms): at the 20 Hz publish cadence two snapshots span the
 *  window with margin, and the tank you see lags ~1 tick, not ~2. */
const DEFAULT_DELAY_MS = 60;
/** Extrapolation cap past the newest snapshot (was 1000ms): a peer
 *  that just went silent freezes after 250ms of ghost-driving
 *  instead of sailing through walls for a full second. */
const MAX_EXTRAPOLATION_MS = 250;
/** Clock-offset resync threshold: if a fresh (receivedAt - t) sample
 *  disagrees with the smoothed offset by more than this (tab
 *  sleep/resume, clock-domain jump), snap to the new sample instead
 *  of EMA-ing across a multi-second lie. */
const CLOCK_RESYNC_MS = 2000;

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

  constructor(private readonly delayMs = DEFAULT_DELAY_MS) {}

  push(m: StateMessage, receivedAtMs?: number): void {
    const last = this.snaps[this.snaps.length - 1];
    if (last && m.seq <= last.msg.seq) return; // out-of-order / duplicate
    let localT: number;
    if (receivedAtMs !== undefined && Number.isFinite(receivedAtMs)) {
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

  clear(): void {
    this.snaps = [];
    this.clockOffsetMs = null;
  }

  sample(nowMs: number): PoseSnapshot | null {
    const n = this.snaps.length;
    if (n === 0) return null;
    const newest = this.snaps[n - 1];
    const target = nowMs - this.delayMs;

    if (n === 1 || target >= newest.localT) {
      // At/past the newest snapshot: extrapolate along heading by speed,
      // capped so a vanished peer freezes instead of driving forever.
      const ageMs = Math.max(0, target - newest.localT);
      const capped = Math.min(ageMs, MAX_EXTRAPOLATION_MS) / 1000;
      const vx = Math.sin(newest.msg.hullYaw) * newest.msg.speed;
      const vz = Math.cos(newest.msg.hullYaw) * newest.msg.speed;
      return {
        x: newest.msg.x + vx * capped,
        z: newest.msg.z + vz * capped,
        hullYaw: newest.msg.hullYaw,
        turretYaw: newest.msg.turretYaw,
        speed: newest.msg.speed,
        hp: newest.msg.hp,
        alive: newest.msg.alive,
        extrapolating: ageMs > 0,
      };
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
    return {
      x: a.x + (b.x - a.x) * f,
      z: a.z + (b.z - a.z) * f,
      hullYaw: lerpAngle(a.hullYaw, b.hullYaw, f),
      turretYaw: lerpAngle(a.turretYaw, b.turretYaw, f),
      speed: a.speed + (b.speed - a.speed) * f,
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
