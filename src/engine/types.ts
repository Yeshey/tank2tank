import type { WallBox } from '../lib/maze';
import type { NetStatus } from '../lib/netClient';
import type { UpgradeState, DerivedUpgrades } from '../lib/upgrades';
import type { StashRoom } from '../lib/worldEvents';
import type { KillFeedEntry, SandboxEconomy, JoinGateState } from '../constants';
import type { ScoreEntry } from '../components/ui/Hud';
import type { RadarBlip } from '../components/ui/MiniMap';
import type { SpawnNearResult } from '../lib/spawnNearPeers';

export interface Vec2XZ {
  x: number;
  z: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type WallKind = 'maze' | 'sandbox' | 'stash';

export interface WallColliderDef {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  kind: WallKind;
}

export type KinematicKind = 'remote' | 'entity' | 'dummy';

export interface KinematicBodyDef {
  id: string;
  kind: KinematicKind;
  x: number;
  y?: number;
  z: number;
  yaw: number;
  halfWidth: number;
  halfHeight?: number;
  halfDepth: number;
}

export interface DynamicPolygonDef {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  level: number;
  scale: number;
  mass: number;
  /** 'authority' = local peer drives wander/aggro thrust; 'replica' = remote
   *  authority owns truth and this dynamic body softly converges to syncPose. */
  mode?: 'authority' | 'replica';
  /** Deterministic phase offset (rad) for organic bobbing & spin direction. */
  hoverPhase?: number;
  /** Authority creep destination (wander ring or nearby player). */
  targetX?: number;
  targetZ?: number;
  targetSpeed?: number;
  /** Replica soft-spring reconciliation target (from authority EntityMessage). */
  syncX?: number;
  syncY?: number;
  syncZ?: number;
  syncVx?: number;
  syncVy?: number;
  syncVz?: number;
}

export interface DynamicBodyPose {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  speed: number;
}

export interface DynamicWreckSpawnDef {
  id: number;
  kind: 'tank' | 'polygon';
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  polygonLevel?: number;
  vx: number;
  vy: number;
  vz: number;
  angVx: number;
  angVy: number;
  angVz: number;
}

export interface TankDriveInput {
  /** Signed forward/back demand in [-1, 1] (keyboard W/S or projected touch stick). */
  demand: number;
  /** Signed keyboard turn in [-1, 1] (+1 = left/CCW, -1 = right/CW). */
  keyTurn: number;
  /** True when the touch drive stick is actively steering. */
  touchActive: boolean;
  /** Touch stick proportional turn in [-1, 1] (screen-relative). */
  touchTurn: number;
  /** Raw touch-stick push strength in [0, 1] (e.g. hypot of the stick
   *  vector). Physics uses this — NOT the cosine-projected demand — for
   *  the touch speed cap, so sweeping the stick sideways at speed can
   *  never snap-clamp the hull to a crawl. Defaults to
   *  max(|demand|, |touchTurn|) when omitted. */
  touchMagnitude?: number;
  /** Signed angle in [-PI, PI] from hull forward to the desired world
   *  stick direction (0 = straight ahead, ±PI/2 = sideways, ±PI = behind).
   *  Drives the high-speed drift carve (floor taper) in physics2d. */
  touchAngleDelta?: number;
  speedMultiplier: number;
  turnMultiplier: number;
  /** Normalized [0, 1] upgrade-driven startup inertia: 0 = brand-new stock
   *  tank (snappy launch right after input), 1 = heavily upgraded tank
   *  (weightier, slower spool-up from rest). Defaults to 0 when omitted. */
  heaviness?: number;
  /** Normalized [0, 1] shield overdrive charge (straight-line high speed
   *  with active shield): boosts maneuvering authority and makes the tank
   *  harder to stop. Defaults to 0 when omitted. */
  shieldCharge?: number;
  /** PC Spacebar handbrake: locks the road wheels & continuous tracks while
   *  allowing a playful drift/skid to a stop. */
  handbrake?: boolean;
}

export type RayHitKind = 'wall' | 'sandbox' | 'stash' | 'remote' | 'entity' | 'dummy' | 'local';

export interface ShellRayHit {
  /** Parametric hit distance along ray in [0, maxDist]. */
  toi: number;
  /** Normalized fraction in [0, 1] along segment of length maxDist. */
  t: number;
  x: number;
  z: number;
  nx: number;
  nz: number;
  kind: RayHitKind;
  id: string;
}

export interface RamContactEvent {
  otherId: string;
  otherKind: KinematicKind;
  otherX: number;
  otherZ: number;
}

export interface WallContactEvent {
  wallId: string;
  wallKind: WallKind;
  /** Outward unit normal pointing from wall toward the local tank in XZ. */
  nx: number;
  nz: number;
  /** Pre-impact closing speed into the wall along -normal (u/s). */
  impactSpeed: number;
}

export type ShellRound = 'standard' | 'piercing' | 'heavy' | 'hostile' | 'siege';

export interface SimShell {
  id: number;
  x: number;
  y: number;
  z: number;
  originX?: number;
  originZ?: number;
  dirX: number;
  dirZ: number;
  speed: number;
  life: number;
  maxLife: number;
  owner: string;
  round: ShellRound;
  replica?: boolean;
  damage?: number;
  bouncesLeft?: number;
  penetrationHp?: number;
  knockback?: number;
  hitIds?: string[];
}

export interface SimBurst {
  id: number;
  x: number;
  y: number;
  z: number;
  color: string;
  bornAt: number;
  dx?: number;
  dz?: number;
  energy?: number;
  kind?: 'wall' | 'tank' | 'ricochet' | 'shield' | 'ram' | 'explosion';
}

export interface SimTread {
  id: number;
  x: number;
  z: number;
  yaw: number;
  bornAt: number;
  scale?: number;
}

export interface SimWreck {
  id: number;
  start: number;
  x: number;
  /** Real 3D center height from Rapier3D dynamic wreck body (omitted in legacy tests). */
  y?: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  turretYaw?: number;
  /** Real 3D tumbling orientation from Rapier3D dynamic wreck body. */
  qx?: number;
  qy?: number;
  qz?: number;
  qw?: number;
  color: string;
  scale: number;
  kind: 'tank' | 'polygon';
  polygonLevel?: number;
  bossVariant?: 'boss' | 'boss-siege';
}

export interface SimScar {
  /** Unique stable crack id (`scar-${seq}`); the engine keys scars by
   *  this id so several independent cracks can live on one wall. */
  id: string;
  /** Stable deterministic crack-shape seed (never changes as the
   *  crack grows — the renderer branches outward from the same seed). */
  seed: number;
  wallId: string;
  x: number;
  y: number;
  z: number;
  wallX: number;
  wallZ: number;
  width: number;
  depth: number;
  damage: number;
  maxHp: number;
  /** Number of hits merged into this crack (starts at 1). */
  hits: number;
  /** Sim elapsed seconds when this crack was created. */
  createdAt: number;
  /** Sim elapsed seconds of the most recent hit merged into it. */
  lastHitAt: number;
  /** Fade multiplier in [0, 1], driven purely by crack age — strictly
   *  independent of wall HP/regeneration. */
  opacity: number;
}

export interface TankJuiceState {
  pitch: number;
  roll: number;
  bob: number;
  recoil: number;
  squash: number;
  wheelAngle: number;
  wheelAngleLeft: number;
  wheelAngleRight: number;
  wheelAngles: number[];
  /** Per-wheel vertical spring travel (10 wheels: 0..4 left, 5..9 right)
   *  relative to rest; drives flexible road wheels & dynamic track belt. */
  wheelOffsets?: number[];
  /** Ride-height squat (<= 0) when shield overdrive lowers the hull. */
  squat?: number;
  /** Vertical airborne hop (>= 0) during high-speed wall slams / launches. */
  airY?: number;
}

export interface LocalTankRenderState {
  x: number;
  y: number;
  z: number;
  hullYaw: number;
  turretYaw: number;
  vx: number;
  vz: number;
  speed: number;
  alive: boolean;
  aliveChangedAt: number | null;
  hp: number;
  maxHp: number;
  scale: number;
  color: string;
  name: string;
  shield: number;
  shieldMax: number;
  /** Current XP-derived tank level (1..); gently expands camera view per level. */
  level?: number;
  /** Shield upgrade rank (0..4); scales electric shatter & charge power. */
  shieldLevel?: number;
  /** Normalized [0, 1] straight-line shield overdrive charge state:
   *  drives electric glow, squat stance, maneuvering boost & camera zoom-out. */
  shieldCharge?: number;
  spawnProtected: boolean;
  spawnProtectedUntil: number;
  moving: boolean;
  juice: TankJuiceState;
}

export interface DummyRenderState {
  key: string;
  name: string;
  color: string;
  x: number;
  y: number;
  z: number;
  hullYaw: number;
  turretYaw: number;
  alive: boolean;
  aliveChangedAt: number | null;
  hp: number;
  maxHp: number;
  sandboxOnly: boolean;
}

export interface RemoteTankRenderState {
  peerId: string;
  name: string;
  color: string;
  x: number;
  y: number;
  z: number;
  hullYaw: number;
  turretYaw: number;
  speed: number;
  hp: number;
  maxHp: number;
  scale?: number;
  alive: boolean;
  aliveChangedAt: number | null;
  moving: boolean;
  juice: TankJuiceState;
}

export interface EntityRenderState {
  entityId: string;
  kind: 'ai' | 'boss' | 'polygon';
  name: string;
  x: number;
  y: number;
  z: number;
  hullYaw: number;
  turretYaw: number;
  speed: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  level: number;
  scale: number;
  /** Airborne bounce offset (>= 0) when wedged or launched by a fast tank. */
  airY?: number;
  /** Tumble pitch/roll angles while airborne or sliding from an impact. */
  tiltX?: number;
  tiltZ?: number;
  /** Real 3D orientation quaternion from Rapier3D dynamic polygon body. */
  qx?: number;
  qy?: number;
  qz?: number;
  qw?: number;
}

export interface SandboxWallRenderState {
  id: string;
  x: number;
  z: number;
  axis: 'x' | 'z';
  len: number;
  hpLeft: number;
  hpMax: number;
}

export interface StashRenderState {
  room: StashRoom;
  wallHp: Readonly<Record<string, number>>;
  looted: boolean;
  crateHp: number;
  crateMaxHp: number;
}

export type VfxEvent =
  | { type: 'muzzleFlash'; x: number; y: number; z: number; dirX: number; dirZ: number; round: ShellRound }
  | { type: 'impact'; x: number; y: number; z: number; color: string; energy: number; dx?: number; dz?: number; isWall: boolean }
  | { type: 'ricochet'; x: number; y: number; z: number; nx: number; nz: number; dirX: number; dirZ: number }
  | { type: 'shieldHit'; x: number; y: number; z: number; intensity: number }
  | { type: 'shieldRam'; x: number; y: number; z: number; targetX: number; targetZ: number; charged: boolean }
  | { type: 'explosion'; x: number; y: number; z: number; color: string; scale: number }
  | { type: 'wallBreak'; x: number; y: number; z: number; width: number; depth: number }
  | { type: 'bossCharge'; x: number; y: number; z: number; turretYaw: number; entityId: string }
  | { type: 'shieldShatter'; x: number; y: number; z: number; radius: number; level: number }
  | { type: 'shieldChargeFlash'; x: number; y: number; z: number; scale: number }
  | { type: 'wallSlam'; x: number; y: number; z: number; nx: number; nz: number; intensity: number; shielded: boolean };

/** Lightweight immutable snapshot consumed by React HUD components at <=10 Hz + discrete events. */
export interface HudSnapshot {
  playerName: string;
  hp: number;
  maxHp: number;
  alive: boolean;
  shield: number;
  shieldMax: number;
  level: number;
  speedMultiplier: number;
  cooldownEndsAtSeconds: number;
  cooldownDurationSeconds: number;
  scores: ScoreEntry[];
  feed: KillFeedEntry[];
  notice: string | null;
  noticeRaisedAtSeconds: number | null;
  noticeLifeSeconds: number;
  spawnProtectedSeconds: number;
  netStatus: NetStatus;
  eco: UpgradeState;
  stats: DerivedUpgrades;
  sandboxEco: SandboxEconomy;
  sandboxActive: boolean;
  joinGate: JoinGateState;
  joinHold: boolean;
  spawnNearInfo: SpawnNearResult | null;
  walls: WallBox[];
  blips: RadarBlip[];
  shellCount: number;
  remoteCount: number;
  standingSandboxWallCount: number;
  joinStartedAtMs: number;
}

/** Read-only frame state read by Babylon ArenaRenderer on every scene.onBeforeRenderObservable. */
export interface RenderFrameState {
  elapsedTime: number;
  localTank: LocalTankRenderState;
  dummies: readonly DummyRenderState[];
  remotes: readonly RemoteTankRenderState[];
  entities: readonly EntityRenderState[];
  walls: readonly WallBox[];
  wallsVersion: number;
  scars: readonly SimScar[];
  scarsVersion: number;
  sandboxActive: boolean;
  sandboxWalls: readonly SandboxWallRenderState[];
  sandboxVersion: number;
  stashes: readonly StashRenderState[];
  stashesVersion: number;
  shells: readonly SimShell[];
  bursts: readonly SimBurst[];
  treads: readonly SimTread[];
  treadsVersion: number;
  wrecks: readonly SimWreck[];
  /** Drain newly emitted VFX events since last render frame. */
  drainVfxEvents: () => VfxEvent[];
}
