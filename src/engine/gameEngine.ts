// Headless 60 Hz GameEngine (Phase 2 of the Babylon.js 8 + Rapier2D
// migration — see docs/BABYLON_RAPIER2D_PLAN.md).
//
// This class owns the ENTIRE simulation that used to live inside
// GameScene.tsx (the 76-ref React mirror): local tank driving + turret
// aiming, Rapier2D-synced walls/sandbox/stash colliders, shells with
// ricochets, rams, upgrades/economy, AI entity authority + committee
// consensus, wrecks/treads/bursts, spawn protection, safe-vicinity
// spawning, and the libp2p netClient bridge. It is pure TypeScript on
// top of PhysicsWorld2D + src/lib/*: ZERO React, ZERO Three.js, ZERO
// Babylon.js imports, so it runs identically in a browser tab, in
// Vitest, and (later) under a Babylon render loop that only reads
// RenderFrameState snapshots and drains VfxEvents.
//
// Parity rules carried over from GameScene.tsx, point by point:
//  - keyboard latch cleared on blur/pagehide/pageshow/visibilitychange
//    and on the alive flip; touch epoch invalidated on alive flip
//    (BUG-QAE230-1);
//  - turret aim arbitration via decideTurretAim (touch stick wins,
//    hold after lift until a real mouse move, else mouse ground point),
//    slewing at TURRET_ROTATE_SPEED * turretMultiplier (useTurretAiming);
//  - cosmetic juice springs stepped with the same pure helpers Tank.tsx
//    / RemoteTanks.tsx use (hullAccelInto, springTargetsInto,
//    springStepInto, wheelTrackSpeeds, wheelTrackAngleStep);
//  - shells step against ONE source of truth: PhysicsWorld2D.castShellRay
//    (walls/kinematics, with face normals for ricochets) competed
//    against circle hits at SHELL_HIT_RADIUS / entity 1.35*scale
//    (Shells.tsx earliest-t sweep), BUG-32 local-sim guard intact;
//  - victim-authoritative hit/ram claims, shield-first damage split,
//    spawn protection (15 s, cleared by the first live-arena shot);
//  - death rebuild reset (resetUpgradesOnDeath) + safe vicinity respawn;
//  - entity authority via electEntityCommittee + stepEntityDeterministic
//    with AI-vs-AI retaliation, throttled gossipsub publishing;
//  - every window.__tank2tank* diagnostic hook GameScene registered.
//
// Old-iPhone/Safari < 16 safety: no Object.fromEntries, no
// Object.hasOwn, no String.replaceAll anywhere in this file.

import {
  ARENA_WALL_HP,
  BODY_DEPTH,
  BODY_WIDTH,
  BURST_TANK_COLOR,
  BURST_WALL_COLOR,
  FIRE_COOLDOWN,
  IMPACT_BURST_MAX,
  INITIAL_SPAWN_HULL_YAW,
  MAX_HP,
  MAX_LINEAR_VELOCITY,
  PLAYER_COLORS,
  RESPAWN_DELAY,
  SANDBOX_POINTS_PER_KILL,
  SANDBOX_POINTS_PER_TARGET_KILL,
  SANDBOX_POINTS_PER_WALL_BREAK,
  SANDBOX_POINTS_PER_WALL_HIT,
  SANDBOX_TARGETS,
  SHELL_DAMAGE,
  SHELL_HIT_RADIUS,
  SHELL_LIFE,
  SHELL_RADIUS,
  SHELL_SPEED,
  SPAWN_POSITION,
  TANK_BODY_MASS,
  TANK_COLLIDER_HALF_WIDTH_PAD,
  TANK_GROUND_Y,
  TREAD_MARK_MAX,
  TREAD_MARK_MIN_SPEED,
  TURRET_ROTATE_SPEED,
  WHEEL_ZS,
  decideTurretAim,
  hullAccelInto,
  isNoticeExpired,
  joinStageFor,
  keysAreStuck,
  nameTagSpeedEmaStep,
  NAME_TAG_MOVING_SPEED_UPS,
  noticeLifeSeconds as noticeLifeFor,
  nowMs,
  nowSeconds,
  pruneBursts,
  pruneKillFeed,
  pruneTreads,
  pushKillFeedEntry,
  sandboxDamageWall,
  sandboxWalls,
  cameraPanBasis,
  screenRelativeDriveAxes,
  shouldDropTread,
  spawnClearHeading,
  springKickInto,
  springStepInto,
  springTargetsInto,
  touchAimDirection,
  viewElevationSin,
  wheelTrackAngleStep,
  wheelTrackSpeeds,
  type JoinGateState,
  type KillFeedEntry,
  type SandboxEconomy,
  type SpringState,
} from '../constants';
import {
  sharedAudioEngine,
  spatialGainForDistance,
  spatialPanFromWorldOffset,
  type SfxKind,
  type SfxPlayOptions,
} from '../lib/audio';
import {
  applyBulletJitter,
  damageFighter,
  isSpawnProtected,
  localSimShouldApplyShellHit,
  reflectDirXZ,
  segmentPointT,
  shellClearsTargetVertically,
  spawnProtectionRemaining,
  SPAWN_PROTECTION_SECONDS,
  targetVerticalBounds,
  type BoxXZ,
  type FighterState,
} from '../lib/combat';
import {
  CHARGE_COST,
  closingSpeed,
  computeRamKnockback,
  computeWallSlam,
  createShieldChargeState,
  entityMassFor,
  ramClaimForContact,
  ramSelfDamageForTarget,
  remoteVelocityFromPose,
  resolveDynamicRamImpulse,
  shieldRamDamage,
  shieldShatterSpec,
  stepShieldCharge,
  tankMassFor,
  type ShieldChargeState,
} from '../lib/ramCollision';
import {
  applyWheelImpact,
  createSuspensionState,
  resetSuspensionState,
  stepSuspension,
  type SuspensionState,
} from '../lib/trackSuspension';
import {
  AiConsensusTracker,
  electEntityCommittee,
  hashEntityState,
  type EntityCommittee,
} from '../lib/aiConsensus';
import {
  applyEntityImpulse,
  chunkEntities,
  damageEntity,
  entityAnchors,
  ENTITY_KIND_SPEED,
  entityVictimId,
  initialEntityState,
  isSiegeBossId,
  resolvePolygonCollisions,
  retaliateEntity,
  stepEntityDeterministic,
  type EntityState,
} from '../lib/entities';
import { EntityWorld } from '../lib/entityWorld';
import { chunkOfWorld, getChunkWalls, getChunksAround, type WallBox } from '../lib/maze';
import { createNetClient, spatialShardingEnabled, type NetClient, type NetClientOptions, type NetStatus } from '../lib/netClient';
import type { PrivateKey } from '@libp2p/interface';
import {
  decodePersistedPrivateKey,
  generatePersistedPrivateKey,
  loadTankSession,
  saveTankSession,
  SESSION_RESTORE_SEQ_BUMP,
  type PersistedTankSession,
} from '../lib/sessionPersist';
import { canonicalPeerId } from '../lib/peerId';
import { angleDelta, type EntityMessage, type NetMessage, type PoseSnapshot } from '../lib/protocol';
import { RemoteWorld, type RemoteTank } from '../lib/remoteWorld';
import { pickSafeVicinitySpawn, shouldMoveOnInitialJoin, type SpawnNearResult } from '../lib/spawnNearPeers';
import { SpatialBoxGrid } from '../lib/spatialGrid';
import {
  damageStashWall,
  findStashNear,
  isStashCrateId,
  rollStashReward,
  stashAllWallBoxes,
  stashCrateBox,
  stashCrateId,
  stashWallInitialHp,
  stashesAround,
  STASH_CRATE_HP,
  type StashRoom,
} from '../lib/worldEvents';
import {
  awardPoints,
  buyUpgrade as buyUpgradePure,
  deriveUpgrades,
  gunDamageFromUpgrades,
  initialUpgrades,
  resetUpgradesOnDeath,
  shieldBreakRegenDelay,
  POINTS_PER_ENTITY_KILL,
  SHIELD_HIT_REGEN_DELAY_S,
  type DerivedUpgrades,
  type UpgradeState,
  type UpgradeTrack,
} from '../lib/upgrades';
import { invalidateTouchInputEpoch, resetTouchInput, touchInput, touchInputEpoch } from '../helpers/touchInput';
import {
  BASE_CRUISE_SPEED_SCALE,
  LOCAL_TANK_ID,
  PhysicsWorld2D,
  POLYGON_HOVER_BOB_AMP,
  POLYGON_HOVER_CLEARANCE,
  polygonBodyMassFor,
  polygonTierHalfHeight,
} from './physics2d';
import type {
  DummyRenderState,
  DynamicBodyPose,
  DynamicPolygonDef,
  EntityRenderState,
  HudSnapshot,
  KinematicBodyDef,
  LocalTankRenderState,
  RamContactEvent,
  RemoteTankRenderState,
  RenderFrameState,
  SandboxWallRenderState,
  ShellRayHit,
  SimBurst,
  SimScar,
  SimShell,
  SimTread,
  SimWreck,
  StashRenderState,
  TankDriveInput,
  TankJuiceState,
  VfxEvent,
  WallColliderDef,
  WallContactEvent,
} from './types';
import type { RadarBlip } from '../components/ui/MiniMap';
import type { ScoreEntry } from '../components/ui/Hud';

export interface GameEngineOptions {
  playerName: string;
  /** Headless/unit-test mode: never creates a libp2p client; the join
   *  gate reads as the labelled offline choice (unlocked, no pen). */
  disableNetwork?: boolean;
  /** Mount the two legacy range dummies (GameScene ?dummies=1 set). */
  dummies?: boolean;
  /** Pin the join gate at the topic stage (E2E ?holdJoin=1 parity). */
  holdJoin?: boolean;
  /** Register the window.__tank2tank* diagnostic hooks in start(). */
  registerWindowDiagnostics?: boolean;
  /** Auto-run a rAF tick loop from start() in browsers (default true).
   *  The Babylon renderer drives tick() itself and should pass false. */
  autoTick?: boolean;
  /** Optional pre-loaded session snapshot (unit tests / deterministic reload). */
  restoredSession?: PersistedTankSession | null;
  /** Optional Storage override for session persistence (unit tests). */
  sessionStorage?: Storage | null;
}

const LOCAL_KEY = 'local';
/** Effective self id used for committee elections / victim checks
 *  before a real peer id exists (headless solo authority). */
const HEADLESS_SELF_ID = 'local';
const COLLIDER_RANGE = 80; // task parity: kinematic sync radius (world units)
const WITNESS_RANGE_SQ = 72 * 72; // loaded 3x3 chunks cover ~72u — peer-witness gate
/** A new wall hit within this XZ distance (and |dy| <= 1.25) of an
 *  existing crack on the SAME wall grows that crack in place; farther
 *  hits anchor a SECOND independent crack on the same wall. */
export const SCAR_MERGE_RADIUS = 1.75;
export const SCAR_MAX_PER_WALL = 8;
export const SCAR_MAX_TOTAL = 128;
/** Cracks live this long from their last hit, fading over the final
 *  SCAR_FADE_S seconds — independent of wall HP (see tick). */
export const SCAR_LIFETIME_S = 24;
export const SCAR_FADE_S = 6;
/** Very slow wall HP regeneration, starting WALL_REGEN_DELAY_S after a
 *  wall's last hit: a 680 HP wall takes ~3.8 min to fully recover. */
export const WALL_REGEN_DELAY_S = 8;
export const WALL_REGEN_HP_PER_S = 3;
const SHELL_Y = TANK_GROUND_Y + 0.55;
const MUZZLE_FORWARD = 2.4; // turret offset + barrel tip, along turret dir
const HUD_SNAPSHOT_INTERVAL_S = 0.1; // <=10 Hz throttled HUD notifications
const BLIPS_INTERVAL_S = 0.12;
const ENTITY_PUBLISH_INTERVAL_S = 0.1;
/** Remote peers silent longer than this stop qualifying for entity
 *  committee authority so local peers seamlessly take over polygons & AI
 *  long before RemoteWorld/EntityWorld prune timeouts ever expire. */
export const ENTITY_AUTHORITY_LIVENESS_MS = 4_000;
/** Clock-free fixed epoch for entity authority election: avoids tab-uptime
 *  or wall-clock skew split-brain across devices and eliminates 60s handoff storms. */
const ENTITY_COMMITTEE_EPOCH = 0;
/** Maximum non-lethal hit XP allowed per entity life (prevents infinite XP farming). */
const MAX_HIT_XP_PER_ENTITY = (maxHp: number): number => Math.max(1, Math.min(20, Math.ceil(maxHp / 10)));

/** Parse birth chunk coordinates from a deterministic chunk entityId (`chunk-<cx>-<cz>-...`). */
function parseChunkEntityCoords(entityId: string): [number, number] | null {
  const m = /^chunk-(-?\d+)-(-?\d+)-/.exec(entityId);
  if (!m) return null;
  const cx = Number(m[1]);
  const cz = Number(m[2]);
  return Number.isFinite(cx) && Number.isFinite(cz) ? [cx, cz] : null;
}

interface PendingEntityHit {
  seq: number;
  damage: number;
  sentAt: number;
  lastSentAt: number;
  resendCount: number;
  predictedKill: boolean;
  xpAwarded: number;
}
interface EntityPrediction {
  entityId: string;
  confirmedHp: number;
  confirmedAlive: boolean;
  confirmedSeq: number;
  /** Sim elapsed time of the newest remote snapshot heard from authority
   *  for this entity (used to tell live-diverged authority from silent/dead one). */
  lastAuthorityUpdateAt: number;
  /** Sim elapsed time when we escalated an unacked hit by publishing a direct
   *  authoritative entity damage/death broadcast (distinguishes asymmetric mesh
   *  or dropped hits from a true outbound network blackhole). */
  escalatedAt?: number;
  pendingHits: PendingEntityHit[];
  predictedDeadAt: number | null;
  hitXpCount: number;
}

interface DummyDef {
  key: string;
  name: string;
  color: string;
  x: number;
  z: number;
}
const RANGE_DUMMIES: DummyDef[] = [
  { key: 'dummy-orange', name: 'Range Orange', color: PLAYER_COLORS[1], x: 18, z: 3 },
  { key: 'dummy-green', name: 'Range Green', color: PLAYER_COLORS[2], x: 9, z: -10 },
];
const SANDBOX_TARGET_DEFS: DummyDef[] = SANDBOX_TARGETS.map((t) => ({
  key: t.key,
  name: t.name,
  color: t.color,
  x: t.x,
  z: t.z,
}));
const SANDBOX_TARGET_KEYS: ReadonlySet<string> = new Set(SANDBOX_TARGETS.map((t) => t.key));

const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const clampStep = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const POLYGON_AGGRO_RANGE = 18;
/** Deterministic hover phase in [0, 2π) so every peer bobs & spins each polygon in sync. */
function polygonHoverPhase(entityId: string): number {
  let h = 2166136261;
  for (let i = 0; i < entityId.length; i++) {
    h ^= entityId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) / 4294967296) * Math.PI * 2;
}

interface JuiceSim {
  pitch: SpringState;
  roll: SpringState;
  bob: SpringState;
  recoil: SpringState;
  squash: SpringState;
  prevVx: number;
  prevVz: number;
  prevYaw: number | null;
  seeded: boolean;
  resync: boolean;
  wheelAngleLeft: number;
  wheelAngleRight: number;
  wheelAngles: number[];
  acc: { fwdAcc: number; latAcc: number };
  tgt: { pitch: number; roll: number; bob: number };
  trk: { left: number; right: number };
}
function makeJuice(): JuiceSim {
  return {
    pitch: { x: 0, v: 0 },
    roll: { x: 0, v: 0 },
    bob: { x: 0, v: 0 },
    recoil: { x: 0, v: 0 },
    squash: { x: 0, v: 0 },
    prevVx: 0,
    prevVz: 0,
    prevYaw: null,
    seeded: false,
    resync: true,
    wheelAngleLeft: 0,
    wheelAngleRight: 0,
    wheelAngles: new Array<number>(WHEEL_ZS.length * 2).fill(0),
    acc: { fwdAcc: 0, latAcc: 0 },
    tgt: { pitch: 0, roll: 0, bob: 0 },
    trk: { left: 0, right: 0 },
  };
}
function juiceSnapshot(j: JuiceSim): TankJuiceState {
  const wheelAngle = (j.wheelAngleLeft + j.wheelAngleRight) / 2;
  return {
    pitch: j.pitch.x,
    roll: j.roll.x,
    bob: j.bob.x,
    recoil: j.recoil.x,
    squash: j.squash.x,
    wheelAngle,
    wheelAngleLeft: j.wheelAngleLeft,
    wheelAngleRight: j.wheelAngleRight,
    wheelAngles: j.wheelAngles.slice(),
  };
}

interface DummySim {
  def: DummyDef;
  sandboxOnly: boolean;
  turretYaw: number;
}
interface RemoteSample {
  tank: RemoteTank;
  pose: PoseSnapshot;
}
interface ShellTarget {
  key: string;
  kind: 'local' | 'dummy' | 'remote' | 'entity';
  x: number;
  z: number;
  radius: number;
  bottomY: number;
  topY: number;
  name: string;
  entityId?: string;
  entityKind?: 'polygon' | 'ai' | 'boss';
  polygonLevel?: number;
}
interface LastImpact {
  victim?: string;
  shooter?: string;
  at?: { x: number; y: number; z: number };
  shellId?: number;
  damage?: number;
}

type BoxWithId = BoxXZ & { id: string; wall: WallBox };

const idleNetStatus = (): NetStatus => ({
  state: 'connecting',
  peerId: '',
  peers: 0,
  relayPeers: 0,
  playerPeers: 0,
  topicPeers: 0,
  transports: [],
  ipfsCid: null,
  ipfsSeeded: false,
  blocksFetched: 0,
  bytesFetched: 0,
  blocksServed: 0,
  bytesServed: 0,
});

export class GameEngine {
  readonly physics: PhysicsWorld2D;
  private readonly playerName: string;
  private readonly disableNetwork: boolean;
  private readonly wantDummies: boolean;
  private readonly holdJoin: boolean;
  private readonly registerDiagnostics: boolean;
  private readonly autoTick: boolean;

  private disposed = false;
  private running = false;
  private rafId = 0;
  private lastRafMs = 0;

  // --- clock (sim domain; deterministic, advances only inside tick) ---
  private elapsed = 0;

  // --- local fighter / economy ---
  private fighters: Record<string, FighterState> = {};
  private readonly kills: Record<string, number> = {};
  private eco: UpgradeState = initialUpgrades();
  private shield = 0;
  /** Elapsed time (s) until which shield regeneration is paused (1.5s on
   *  partial hit; 10s->5.5s on full exhaustion, faster at higher shield ranks). */
  private shieldRegenBlockedUntil = 0;
  private hpRegenAcc = 0;
  private cooldownLeft = 0;
  private cooldownEndsAt = 0;
  /** Wall-clock (`nowSeconds`) stamp of the same shot, stamped ONCE in
   *  fire() and strictly monotonic per shot — the HUD snapshot returns
   *  this verbatim instead of re-deriving a drifting wallDelta. */
  private cooldownEndsAtWall = 0;
  private cooldownDuration = FIRE_COOLDOWN;
  private spawnProtectedUntil = 0;
  private localAlivePrev = true;
  private localAliveChangedAt: number | null = null;
  private readonly dummyAliveChangedAt = new Map<string, number>();

  // --- input ---
  private keys: Record<string, boolean> = {};
  private mouseFireHeld = false;
  private lastTouchEpoch = touchInputEpoch;
  private heldAimDir: { x: number; z: number } | null = null;
  private autoAimGroundPoint: { x: number; z: number } | null = null;
  private turretYaw: number = INITIAL_SPAWN_HULL_YAW;

  // --- pose cache (last physics step) ---
  private pose = { x: SPAWN_POSITION[0], y: TANK_GROUND_Y, z: SPAWN_POSITION[2], hullYaw: INITIAL_SPAWN_HULL_YAW, vx: 0, vz: 0, speed: 0, moving: false };
  /** Tracks last Rapier3D-synced polygon coordinates so external teleports
   *  (e.g. tests or authority handoff) resync cleanly into Rapier3D. */
  private readonly lastPhysPolyPos = new Map<string, { x: number; y: number; z: number }>();
  /** Live Rapier3D dynamic poses for non-authority (replica) polygons nearby. */
  private readonly replicaPolyPoses = new Map<string, DynamicBodyPose>();
  /** Rate-limit map for continuous replica-polygon push impulse claims. */
  private readonly replicaPushLastSent = new Map<string, number>();

  // --- juice & suspension ---
  private readonly localJuice: JuiceSim = makeJuice();
  private readonly suspension: SuspensionState = createSuspensionState();
  private readonly shieldChargeState: ShieldChargeState = createShieldChargeState();
  private shieldChargeIntensity = 0;
  private shieldChargeRamMult = 1;
  private lastAngVel = 0;
  private lastWallSlamAt = -Infinity;
  private readonly remoteJuice = new Map<string, JuiceSim & { prevX: number | null; prevZ: number | null; speedEma: number; recoilPrevYaw: number | null; lastRecoilAt: number | null }>();
  private readonly remoteMoving = new Map<string, boolean>();

  // --- world streaming ---
  private walls: WallBox[] = [];
  private wallsVersion = 0;
  private wallGrid: SpatialBoxGrid<BoxWithId> = new SpatialBoxGrid<BoxWithId>([]);
  private readonly nearbyScratch: WallBox[] = [];
  private readonly wallById = new Map<string, WallBox>();
  private lastStreamKey = '';
  private readonly destroyedWalls = new Set<string>();
  private readonly wallDamage = new Map<string, number>();
  /** Keyed by scar.id (NOT wallId): several anchored cracks may live
   *  on one wall; each fades on its own clock. */
  private readonly scars = new Map<string, SimScar>();
  private scarIdSeq = 1;
  /** wallId -> sim elapsed of its most recent damage (drives regen). */
  private readonly wallLastHitAt = new Map<string, number>();
  private scarsVersion = 0;
  private readonly sandboxWallHp: Record<string, number> = {};
  private readonly sandboxDefs = sandboxWalls();
  private readonly stashWallHp: Record<string, number> = {};
  private readonly lootedStashes = new Set<string>();
  private streamedStashes: StashRoom[] = [];
  private stashesVersion = 0;
  stashTarget: StashRoom | null = null;

  // --- shells / fx state ---
  private shells: SimShell[] = [];
  private bursts: SimBurst[] = [];
  private treads: SimTread[] = [];
  private treadsVersion = 0;
  private wrecks: SimWreck[] = [];
  private readonly recentRams = new Map<string, SimWreck>();
  private readonly vfxQueue: VfxEvent[] = [];
  private shellIdSeq = 1;
  private burstIdSeq = 1;
  private treadIdSeq = 1;
  private wreckIdSeq = 1;
  private threadAnchor: { x: number; z: number } | null = null;
  private readonly remoteTreadAnchors = new Map<string, { x: number; z: number }>();
  /** Optimistic local predictions for non-authority entities (0ms local hit/kill
   *  feel, idempotent retry on shaky links, clean rollback only on true divergence). */
  private readonly entityPredictions = new Map<string, EntityPrediction>();
  /** Session-wide monotonic Lamport sequence per entityId — never resets when
   *  driving away and returning, so claimEntitySeq never drops returning peers. */
  private readonly entityMaxSeq = new Map<string, number>();
  /** Local authority takeover leases (sim elapsed s) when a nominal primary is
   *  silent/unresponsive, so stepEntities never deletes a freshly adopted sim. */
  private readonly entityTakeoverUntil = new Map<string, number>();
  /** First sim elapsed time we started watching a local chunk entity with no
   *  network snapshot yet (safety net hydrates missing polygons after 1.8s). */
  private readonly chunkEntityWatchedSince = new Map<string, number>();
  /** Cooldown map preventing duplicate kill bounty awards for the same entity death. */
  private readonly entityKillBountyClaimed = new Map<string, number>();
  /** Sim elapsed time when each local `entitySims` entry was created (used so a
   *  freshly-arrived primary adopts an existing peer's live HP/pos cleanly). */
  private readonly entitySimBornAt = new Map<string, number>();
  /** Sim elapsed time when an entity last respawned (prevents stale pre-respawn death merge). */
  private readonly entityLastRespawnAt = new Map<string, number>();
  /** Entity sims originally spawned during cold-start solo mode (`remoteWorld.size === 0`);
   *  when existing peers connect, we adopt their live HP/pose/alive state cleanly. */
  private readonly soloEntitySims = new Set<string>();
  /** Delayed post-join entity flushes so newly grafted GossipSub meshes receive full polygon state. */
  private readonly pendingEntityFlush = new Map<string, { x: number; z: number; at: number }>();
  /** Last known chunk key per remote peer (triggers immediate entity flush on entry). */
  private readonly peerLastChunk = new Map<string, string>();
  private remoteFireCount = 0;
  private lastImpact: LastImpact | null = null;

  // --- HUD ---
  /** Internal entries carry a wall-clock `bornAtWall` stamp beside the
   *  sim-domain `bornAt` so HUD fade timers never drift (see fire()). */
  private feed: Array<KillFeedEntry & { bornAtWall?: number }> = [];
  private feedIdSeq = 1;
  private notice: string | null = null;
  private noticeRaisedAt: number | null = null;
  /** Wall-clock stamp paired with noticeRaisedAt (stamped once in
   *  showNotice; null whenever the notice clears). */
  private noticeRaisedAtWall: number | null = null;
  private noticeDestroyed = false;
  private blips: RadarBlip[] = [];
  private blipAcc = 0;
  private readonly hudListeners = new Set<(snap: HudSnapshot) => void>();
  private lastHudNotifyAt = -1;

  // --- dummies / remotes / entities ---
  private readonly dummySims = new Map<string, DummySim>();
  private readonly remoteWorld = new RemoteWorld();
  private readonly entityWorld = new EntityWorld();
  private readonly entitySims = new Map<string, EntityState>();
  private readonly committees = new Map<string, EntityCommittee>();
  private readonly aiConsensus = new AiConsensusTracker();
  private entityPublishAcc = 0;
  private readonly entityLastNetPub = new Map<string, { at: number; hp: number; alive: boolean; x: number; z: number }>();
  private lastRemoteSample: RemoteSample[] = [];
  private witnessClips = 0;
  private witnessBlockedHits = 0;

  /** Peer-witness telemetry: wall-clipped claimed moves seen within
   *  witness range (diagnostics only — never drops gameplay). */
  getWitnessClips(): number {
    return this.witnessClips;
  }

  /** Peer-witness telemetry: hit claims whose shooter->victim segment
   *  crosses an intact wall, both endpoints within witness range. */
  getWitnessBlockedHits(): number {
    return this.witnessBlockedHits;
  }

  // --- networking / join gate ---
  private net: NetClient | null = null;
  private netStatus: NetStatus = idleNetStatus();
  private localPeerId = '';
  private seq = 1;
  private offlineChosen = false;
  private forceEnterArena = false;
  private arenaEntered = false;
  private spawnArenaEntered = false;
  private sceneReady = false;
  private joinStartedAtMs = nowMs();
  private playersFirstSeenAtMs: number | null = null;
  private joinGate: JoinGateState = joinStageFor({ elapsedMs: 0, sceneReady: false });
  private sandboxActive = true;
  private publishAcc = 0;
  private pruneAcc = 0;
  private lastPublish: { x: number; z: number; hullYaw: number; turretYaw: number; hp: number; alive: boolean; scale: number; xp: number; at: number } | null = null;
  private rosterKey = '';
  private readonly syncedWallPeers = new Set<string>();
  private readonly ramLastClaim = new Map<string, number>();
  private ramSeq = 1;
  private spawnNearPlaced = false;
  private spawnNearInFlight = false;
  private spawnNearCancelled = false;
  private spawnNearInfo: SpawnNearResult | null = null;
  private spawnNearLastTryAt = -Infinity;
  private respawnSalt = 0;
  localRespawnPos: [number, number, number] = [SPAWN_POSITION[0], SPAWN_POSITION[1], SPAWN_POSITION[2]];
  private sessionPrivateKey: PrivateKey | null = null;
  private sessionPrivateKeyB64: string | null = null;
  private readonly sessionStorageOverride: Storage | null | undefined;
  private lastSessionSaveWallMs = 0;
  private isPageUnloading = false;
  private lastXpPublished = -1;
  private lastXpPublishedAt = -Infinity;
  private lastTickWallMs = nowMs();
  private bgKeepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private bgKeepaliveWorker: Worker | null = null;
  private bgKeepaliveWorkerUrl: string | null = null;

  private constructor(
    physics: PhysicsWorld2D,
    options: GameEngineOptions,
    sessionInit?: {
      saved: PersistedTankSession | null;
      privateKey: PrivateKey | null;
      privateKeyB64: string | null;
    },
  ) {
    this.physics = physics;
    this.playerName = options.playerName || 'Player';
    this.disableNetwork = options.disableNetwork === true;
    this.wantDummies = options.dummies === true;
    this.holdJoin = options.holdJoin === true;
    this.registerDiagnostics = options.registerWindowDiagnostics === true;
    this.autoTick = options.autoTick !== false;
    this.sessionStorageOverride = options.sessionStorage;
    this.sessionPrivateKey = sessionInit?.privateKey ?? null;
    this.sessionPrivateKeyB64 = sessionInit?.privateKeyB64 ?? null;
    if (this.disableNetwork) {
      this.netStatus = { ...idleNetStatus(), state: 'offline' };
    }
    const saved = sessionInit?.saved ?? null;
    if (saved) {
      this.eco = {
        points: saved.eco.points,
        spentPoints: saved.eco.spentPoints,
        survivalBankS: saved.eco.survivalBankS,
        levels: { ...saved.eco.levels },
      };
      const restoredStats = deriveUpgrades(this.eco);
      this.shield = Math.max(0, Math.min(saved.shield, restoredStats.shieldMax));
      this.turretYaw = saved.turretYaw;
      this.pose = {
        x: saved.x,
        y: TANK_GROUND_Y * restoredStats.tankScale,
        z: saved.z,
        hullYaw: saved.hullYaw,
        vx: 0,
        vz: 0,
        speed: 0,
        moving: false,
      };
      this.localRespawnPos = [saved.x, SPAWN_POSITION[1], saved.z];
      this.kills[LOCAL_KEY] = saved.kills;
      this.seq = saved.seq + SESSION_RESTORE_SEQ_BUMP;
      this.shellIdSeq = saved.shellIdSeq + SESSION_RESTORE_SEQ_BUMP;
      this.ramSeq = saved.ramSeq + SESSION_RESTORE_SEQ_BUMP;
      this.spawnNearPlaced = true;
      if (saved.arenaEntered && !this.holdJoin) {
        this.arenaEntered = true;
        this.spawnArenaEntered = true;
      }
      this.physics.setLocalTankScale(restoredStats.tankScale);
      const restoredHp = saved.alive ? Math.max(1, Math.min(saved.hp, restoredStats.maxHp)) : 0;
      this.fighters[LOCAL_KEY] = {
        key: LOCAL_KEY,
        name: this.playerName,
        color: PLAYER_COLORS[0],
        hp: restoredHp,
        alive: saved.alive,
        respawnAt: saved.alive ? null : this.elapsed + RESPAWN_DELAY,
      };
      this.localAlivePrev = saved.alive;
      if (!saved.alive) this.physics.parkLocalTank();
    } else {
      this.fighters[LOCAL_KEY] = {
        key: LOCAL_KEY,
        name: this.playerName,
        color: PLAYER_COLORS[0],
        hp: deriveUpgrades(this.eco).maxHp,
        alive: true,
        respawnAt: null,
      };
    }
    if (this.wantDummies) {
      for (const def of RANGE_DUMMIES) {
        this.fighters[def.key] = { key: def.key, name: def.name, color: def.color, hp: MAX_HP, alive: true, respawnAt: null };
        this.dummySims.set(def.key, { def, sandboxOnly: false, turretYaw: 0 });
      }
    }
    for (const def of SANDBOX_TARGET_DEFS) {
      this.fighters[def.key] = { key: def.key, name: def.name, color: def.color, hp: MAX_HP, alive: true, respawnAt: null };
      this.dummySims.set(def.key, { def, sandboxOnly: true, turretYaw: 0 });
    }
    for (const w of this.sandboxDefs) this.sandboxWallHp[w.id] = w.hp;
    this.streamWalls(this.pose.x, this.pose.z);
    this.recomputeGate();
    this.sandboxActive = !this.joinGate.unlocked && this.joinGate.stage !== 'ready';
  }

  static async create(options: GameEngineOptions): Promise<GameEngine> {
    const saved =
      options.restoredSession !== undefined
        ? options.restoredSession
        : !options.disableNetwork
          ? loadTankSession(Date.now(), options.sessionStorage)
          : null;
    let privateKey: PrivateKey | null = null;
    let privateKeyB64: string | null = null;
    if (saved) {
      privateKey = decodePersistedPrivateKey(saved.privateKeyB64);
      privateKeyB64 = privateKey ? saved.privateKeyB64 : null;
    }
    if (!privateKey && (!options.disableNetwork || options.sessionStorage)) {
      try {
        const gen = await generatePersistedPrivateKey();
        privateKey = gen.privateKey;
        privateKeyB64 = gen.privateKeyB64;
      } catch {
        privateKey = null;
        privateKeyB64 = null;
      }
    }
    const spawnX = saved ? saved.x : SPAWN_POSITION[0];
    const spawnZ = saved ? saved.z : SPAWN_POSITION[2];
    const spawnYaw = saved ? saved.hullYaw : INITIAL_SPAWN_HULL_YAW;
    const physics = await PhysicsWorld2D.create(spawnX, spawnZ, spawnYaw);
    return new GameEngine(physics, options, { saved, privateKey, privateKeyB64 });
  }

  // ------------------------------------------------------------------
  // Lifecycle
  // ------------------------------------------------------------------

  start(): void {
    if (this.running || this.disposed) return;
    this.running = true;
    this.isPageUnloading = false;
    this.spawnNearCancelled = false;
    this.lastTickWallMs = nowMs();
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      window.addEventListener('blur', this.clearKeys);
      window.addEventListener('beforeunload', this.onPageUnload);
      window.addEventListener('pagehide', this.clearKeys);
      window.addEventListener('pagehide', this.onPageHide);
      window.addEventListener('pageshow', this.clearKeys);
      window.addEventListener('pageshow', this.onPageShow);
      window.addEventListener('pointermove', this.onPointerMove);
      window.addEventListener('pointerdown', this.onPointerDown);
      window.addEventListener('pointerup', this.onPointerUp);
      window.addEventListener('pointercancel', this.onPointerUp);
      document.addEventListener('visibilitychange', this.onVisibility);
      this.syncKeysSurface();
      if (this.autoTick) {
        this.lastRafMs = nowMs();
        const loop = (ms: number) => {
          if (!this.running) return;
          const dt = Math.min(0.1, Math.max(0, (ms - this.lastRafMs) / 1000));
          this.lastRafMs = ms;
          this.tick(dt, this.autoAimGroundPoint);
          this.rafId = requestAnimationFrame(loop);
        };
        this.rafId = requestAnimationFrame(loop);
      }
      if (!this.disableNetwork) {
        this.startBackgroundKeepalive();
      }
    }
    if (this.registerDiagnostics) this.registerWindowDiagnosticsNow();
    this.persistSessionNow(true);
    if (!this.disableNetwork && !this.net) void this.startNetwork();
  }

  stop(): void {
    const wasRunning = this.running;
    this.running = false;
    this.stopBackgroundKeepalive();
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('blur', this.clearKeys);
      window.removeEventListener('beforeunload', this.onPageUnload);
      window.removeEventListener('pagehide', this.clearKeys);
      window.removeEventListener('pagehide', this.onPageHide);
      window.removeEventListener('pageshow', this.clearKeys);
      window.removeEventListener('pageshow', this.onPageShow);
      window.removeEventListener('pointermove', this.onPointerMove);
      window.removeEventListener('pointerdown', this.onPointerDown);
      window.removeEventListener('pointerup', this.onPointerUp);
      window.removeEventListener('pointercancel', this.onPointerUp);
      document.removeEventListener('visibilitychange', this.onVisibility);
    }
    if (this.registerDiagnostics) this.unregisterWindowDiagnostics();
    this.spawnNearCancelled = true;
    if (this.net) {
      const net = this.net;
      this.net = null;
      const pid = this.localPeerId;
      // On browser reload/pagehide, omit `bye` so peers keep our tank in place
      // while the tab reloads (~1-2s) and seamlessly resumes with the same PeerID.
      // Normal teardown (React unmount / retry / tests) still sends `bye`.
      if (pid && !this.isPageUnloading) {
        try {
          net.publish({ kind: 'bye', peerId: pid });
        } catch {
          // never throw during teardown
        }
      }
      void net.stop().catch(() => undefined);
    }
    void wasRunning;
  }

  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.hudListeners.clear();
    sharedAudioEngine().updateTracks({
      localSpeed: 0,
      localAirborne: false,
      localWheelsLocked: false,
      localSkid: 0,
      remoteLevel: 0,
      remoteSpeed: 0,
      remotePan: 0,
    });
    this.physics.dispose();
  }

  private async startNetwork(): Promise<void> {
    let client: NetClient;
    try {
      const spatialPosition = spatialShardingEnabled()
        ? () => {
            const p = this.physics.getLocalPose();
            return { x: p.x, z: p.z };
          }
        : undefined;
      const netOpts: NetClientOptions = { spatialPosition };
      if (this.sessionPrivateKey) netOpts.privateKey = this.sessionPrivateKey;
      client = createNetClient((msg, from) => this.handleRemoteMessage(msg, from), netOpts);
    } catch {
      return;
    }
    this.net = client;
    client.onStatus((s) => {
      const prevPeerId = this.localPeerId;
      const prevState = this.netStatus.state;
      this.netStatus = s;
      if (s.peerId) this.localPeerId = s.peerId;
      this.recomputeGate();
      if (this.joinGate.unlocked && this.localPeerId && (!prevPeerId || (prevState !== 'online' && s.state === 'online'))) {
        this.publishLocalStateNow({ includeXp: true });
      }
      this.notifyHudNow();
    });
    try {
      await client.start();
    } catch (e) {
      this.netStatus = { ...idleNetStatus(), state: 'error', error: String(e) };
      this.recomputeGate();
      this.notifyHudNow();
    }
  }

  private restartNetwork(): void {
    if (this.net) {
      const net = this.net;
      this.net = null;
      const pid = this.localPeerId;
      if (pid) {
        try {
          net.publish({ kind: 'bye', peerId: pid });
        } catch {
          // teardown must never throw
        }
      }
      void net.stop().catch(() => undefined);
    }
    if (!this.disableNetwork) void this.startNetwork();
  }

  // ------------------------------------------------------------------
  // DOM listeners (browser only; registered by start())
  // ------------------------------------------------------------------

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    this.keys[e.key.toLowerCase()] = true;
    this.syncKeysSurface();
    if (e.code === 'Space') {
      const t = e.target as { tagName?: string } | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      e.preventDefault();
    }
  };
  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys[e.key.toLowerCase()] = false;
    this.syncKeysSurface();
  };
  private readonly clearKeys = (): void => {
    this.keys = {};
    this.mouseFireHeld = false;
    this.syncKeysSurface();
  };
  private readonly onVisibility = (): void => {
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden') {
      this.clearKeys();
      this.publishLocalStateNow({ includeXp: true });
      this.persistSessionNow(true);
    } else if (document.visibilityState === 'visible') {
      this.publishLocalStateNow({ includeXp: true });
    }
  };
  private readonly onPageUnload = (): void => {
    this.persistSessionNow(true);
    this.isPageUnloading = true;
  };
  private readonly onPageShow = (): void => {
    this.clearKeys();
    this.isPageUnloading = false;
    if (this.running && !this.disposed && !this.disableNetwork && !this.net) {
      void this.startNetwork();
    }
  };
  private readonly onPageHide = (): void => {
    this.clearKeys();
    this.persistSessionNow(true);
    this.isPageUnloading = true;
    // Close active WebRTC/relay connections cleanly WITHOUT broadcasting `bye`
    // so remote peers immediately close stale streams (preventing half-open
    // gossipsub streams when we reconnect with the same PeerID ~1.5s later)
    // while keeping our tank in place during the reload window.
    if (this.net) {
      const net = this.net;
      this.net = null;
      void net.stop().catch(() => undefined);
    }
  };

  /** Save current tank snapshot into per-tab sessionStorage so a page reload
   *  restores the exact same tank (PeerID, pose, HP, shield, XP, upgrades). */
  persistSessionNow(force = false): boolean {
    if (!this.sessionPrivateKeyB64) return false;
    const nowWall = Date.now();
    if (!force && nowWall - this.lastSessionSaveWallMs < 1000) return false;
    this.lastSessionSaveWallMs = nowWall;
    const me = this.localFighter();
    return saveTankSession(
      {
        version: 1,
        savedAtWallMs: nowWall,
        playerName: this.playerName,
        privateKeyB64: this.sessionPrivateKeyB64,
        x: this.pose.x,
        z: this.pose.z,
        hullYaw: this.pose.hullYaw,
        turretYaw: this.turretYaw,
        hp: me?.hp ?? MAX_HP,
        shield: this.shield,
        alive: me?.alive ?? true,
        kills: this.kills[LOCAL_KEY] ?? 0,
        eco: {
          points: this.eco.points,
          spentPoints: this.eco.spentPoints,
          survivalBankS: this.eco.survivalBankS,
          levels: { ...this.eco.levels },
        },
        seq: this.seq,
        shellIdSeq: this.shellIdSeq,
        ramSeq: this.ramSeq,
        arenaEntered: this.arenaEntered,
      },
      this.sessionStorageOverride,
    );
  }

  /** Start a background heartbeat driver so unfocused / occluded / hidden
   *  browser tabs (where requestAnimationFrame pauses at 0 Hz) keep publishing
   *  state and processing incoming combat instead of disappearing for peers. */
  private startBackgroundKeepalive(): void {
    this.stopBackgroundKeepalive();
    // Prefer an inline Blob Web Worker (immune to Chrome/Firefox intensive
    // background tab timer throttling) with a 1 Hz setInterval fallback.
    try {
      if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob(['setInterval(function(){postMessage(0);},1000);'], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        const worker = new Worker(url);
        worker.onmessage = () => {
          this.stepBackgroundKeepalive();
        };
        worker.onerror = () => {
          // If the worker ever fails, ensure the setInterval fallback is active.
          if (!this.bgKeepaliveTimer && this.running && !this.disposed) {
            this.bgKeepaliveTimer = setInterval(() => this.stepBackgroundKeepalive(), 1000);
          }
        };
        this.bgKeepaliveWorker = worker;
        this.bgKeepaliveWorkerUrl = url;
        return;
      }
    } catch {
      // Fallback to setInterval below when Workers/Blobs are restricted.
    }
    this.bgKeepaliveTimer = setInterval(() => this.stepBackgroundKeepalive(), 1000);
  }

  private stopBackgroundKeepalive(): void {
    if (this.bgKeepaliveTimer !== null) {
      clearInterval(this.bgKeepaliveTimer);
      this.bgKeepaliveTimer = null;
    }
    if (this.bgKeepaliveWorker !== null) {
      try {
        this.bgKeepaliveWorker.terminate();
      } catch {
        // ignore teardown errors
      }
      this.bgKeepaliveWorker = null;
    }
    if (this.bgKeepaliveWorkerUrl !== null) {
      try {
        URL.revokeObjectURL(this.bgKeepaliveWorkerUrl);
      } catch {
        // ignore teardown errors
      }
      this.bgKeepaliveWorkerUrl = null;
    }
  }

  /** Invoked at ~1 Hz by the background worker/timer; steps the simulation and
   *  publishes a fresh state heartbeat whenever rAF has paused (>=900ms gap). */
  stepBackgroundKeepalive(nowWallMs: number = nowMs()): boolean {
    if (!this.running || this.disposed) return false;
    if (nowWallMs - this.lastTickWallMs < 900) return false;
    this.tick(0.05, null);
    this.publishLocalStateNow();
    this.persistSessionNow(false);
    return true;
  }
  private readonly onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') touchInput.mouseMovedSinceTouch = true;
  };
  private readonly onPointerDown = (e: PointerEvent): void => {
    if (e.button === 0 && e.pointerType === 'mouse') {
      const target = e.target as { closest?: (sel: string) => unknown } | null;
      if (target && typeof target.closest === 'function' && target.closest('[data-hud-interactive="true"]')) {
        return;
      }
      this.mouseFireHeld = true;
      this.fire();
    }
  };
  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.button === 0 || e.type === 'pointercancel') {
      this.mouseFireHeld = false;
    }
  };
  setMouseFireHeld(held: boolean): void {
    this.mouseFireHeld = held === true;
    if (this.mouseFireHeld) this.fire();
  }
  private syncKeysSurface(): void {
    if (typeof window !== 'undefined') {
      (window as unknown as { __tank2tankKeys?: Record<string, boolean> }).__tank2tankKeys = this.keys;
    }
  }

  setKeys(keys: Record<string, boolean>): void {
    const next: Record<string, boolean> = {};
    if (keys) {
      for (const k of Object.keys(keys)) next[k.toLowerCase()] = keys[k] === true;
    }
    this.keys = next;
    this.syncKeysSurface();
  }

  setAimGroundPoint(point: { x: number; z: number } | null): void {
    this.autoAimGroundPoint = point;
  }

  // ------------------------------------------------------------------
  // Small accessors used by diagnostics/tests
  // ------------------------------------------------------------------

  get elapsedTime(): number {
    return this.elapsed;
  }
  get peerId(): string {
    return this.localPeerId;
  }
  get witnessClipCount(): number {
    return this.witnessClips;
  }
  private effectiveSelfId(): string {
    return this.localPeerId || HEADLESS_SELF_ID;
  }
  private stats(): DerivedUpgrades {
    return deriveUpgrades(this.eco);
  }
  private localFighter(): FighterState {
    return this.fighters[LOCAL_KEY];
  }
  private localAirY(): number {
    const physAir = Math.max(0, this.pose.y - TANK_GROUND_Y * this.stats().tankScale);
    return Math.max(this.suspension.airY, physAir);
  }

  // ------------------------------------------------------------------
  // Join gate
  // ------------------------------------------------------------------

  private recomputeGate(): JoinGateState {
    const now = nowMs();
    if (this.netStatus.playerPeers > 0 && this.playersFirstSeenAtMs === null) {
      this.playersFirstSeenAtMs = now;
    }
    const gate = joinStageFor({
      elapsedMs: now - this.joinStartedAtMs,
      totalMs: 20_000,
      status: this.netStatus,
      sceneReady: this.sceneReady,
      offlineChosen: this.offlineChosen,
      forceEnterArena: this.forceEnterArena || this.arenaEntered,
      nowMs: now,
      playersFirstSeenAtMs: this.playersFirstSeenAtMs,
    });
    let effective = gate;
    if (this.holdJoin && !this.offlineChosen && this.netStatus.state !== 'error' && !this.arenaEntered && !this.forceEnterArena) {
      // E2E holdJoin pin: the gate stays locked in the sandbox pen
      // until playOffline()/enterAnyway() (GameScene parity).
      effective = { ...gate, stage: 'topic', stageIndex: 3, unlocked: false };
    } else if (this.holdJoin && this.forceEnterArena && !this.offlineChosen && this.netStatus.state !== 'error') {
      effective = { ...gate, stage: 'ready', stageIndex: 4, unlocked: true, timedOut: false };
    } else if (this.arenaEntered && !this.offlineChosen && this.netStatus.state !== 'error') {
      effective = { ...gate, stage: 'ready', stageIndex: 4, unlocked: true, timedOut: false };
    }
    if (effective.stage === 'ready') this.arenaEntered = true;
    const unlockedNow = effective.unlocked && (effective.stage === 'ready' || effective.stage === 'offline');
    if (unlockedNow && !this.spawnArenaEntered) {
      this.spawnArenaEntered = true;
      // Activate on the SIM clock: the deadline must be in elapsed
      // seconds (tick-domain), never wall time — using elapsed here
      // keeps the 15 s window measured in simulated seconds.
      this.spawnProtectedUntil = this.elapsed + SPAWN_PROTECTION_SECONDS;
    }
    this.joinGate = effective;
    this.sandboxActive = !effective.unlocked && effective.stage !== 'ready';
    return effective;
  }

  playOffline(): void {
    this.offlineChosen = true;
    this.recomputeGate();
    this.notifyHudNow();
  }

  retryJoin(): void {
    this.playersFirstSeenAtMs = null;
    this.arenaEntered = false;
    this.forceEnterArena = false;
    this.offlineChosen = false;
    this.spawnNearPlaced = false;
    this.spawnNearInFlight = false;
    this.spawnNearCancelled = false;
    this.spawnNearInfo = null;
    this.spawnArenaEntered = false;
    this.spawnProtectedUntil = 0;
    this.joinStartedAtMs = nowMs();
    this.netStatus = idleNetStatus();
    this.recomputeGate();
    this.restartNetwork();
    this.notifyHudNow();
  }

  enterAnyway(): void {
    this.forceEnterArena = true;
    this.recomputeGate();
    this.notifyHudNow();
  }

  setSceneReady(): void {
    this.sceneReady = true;
    this.recomputeGate();
    this.notifyHudNow();
  }

  // ------------------------------------------------------------------
  // Spawn protection / notices / feed
  // ------------------------------------------------------------------

  private activateSpawnProtection(): void {
    this.spawnProtectedUntil = this.elapsed + SPAWN_PROTECTION_SECONDS;
  }
  private clearSpawnProtection(): void {
    this.spawnProtectedUntil = 0;
  }
  private showNotice(text: string, destroyed = false): void {
    this.notice = text;
    this.noticeDestroyed = destroyed;
    this.noticeRaisedAt = this.elapsed;
    this.noticeRaisedAtWall = nowSeconds();
    this.notifyHudNow();
  }
  private pushFeed(text: string): void {
    this.feed = pushKillFeedEntry(this.feed, { id: this.feedIdSeq++, text, bornAt: this.elapsed, bornAtWall: nowSeconds() } as Array<KillFeedEntry & { bornAtWall?: number }>[number]);
    this.notifyHudNow();
  }

  // ------------------------------------------------------------------
  // HUD snapshot + subscription
  // ------------------------------------------------------------------

  subscribeHud(listener: (snap: HudSnapshot) => void): () => void {
    this.hudListeners.add(listener);
    return () => {
      this.hudListeners.delete(listener);
    };
  }

  private notifyHudNow(): void {
    if (this.hudListeners.size === 0) return;
    this.lastHudNotifyAt = this.elapsed;
    const snap = this.getHudSnapshot();
    for (const listener of this.hudListeners) {
      try {
        listener(snap);
      } catch {
        // a broken HUD listener must never break the sim loop
      }
    }
  }

  getLocalPose(): { x: number; z: number; hullYaw: number } {
    return { x: this.pose.x, z: this.pose.z, hullYaw: this.pose.hullYaw };
  }

  getHudSnapshot(): HudSnapshot {
    const me = this.localFighter();
    const stats = this.stats();
    const wallDelta = nowSeconds() - this.elapsed;
    const localXp = Math.max(0, Math.round(this.eco.points + this.eco.spentPoints));
    const scores: ScoreEntry[] = [];
    for (const f of Object.values(this.fighters)) {
      if (!this.sandboxActive && SANDBOX_TARGET_KEYS.has(f.key)) continue;
      scores.push({
        id: f.key,
        name: f.name,
        color: f.color,
        kills: f.key === LOCAL_KEY ? (this.kills[LOCAL_KEY] ?? 0) : 0,
        xp: f.key === LOCAL_KEY ? localXp : 0,
        hp: f.hp,
        alive: f.alive,
      });
    }
    const remoteList = this.remoteWorld.list();
    for (const t of remoteList) {
      scores.push({
        id: t.peerId,
        name: t.name,
        color: t.color,
        kills: this.kills[t.peerId] ?? 0,
        xp: Math.max(0, Math.round(t.xp ?? 0)),
        hp: t.hp,
        alive: t.alive,
      });
    }
    scores.sort((a, b) => {
      const xpDiff = (b.xp ?? 0) - (a.xp ?? 0);
      if (xpDiff !== 0) return xpDiff;
      const killDiff = b.kills - a.kills;
      if (killDiff !== 0) return killDiff;
      if (a.id === LOCAL_KEY && b.id !== LOCAL_KEY) return -1;
      if (b.id === LOCAL_KEY && a.id !== LOCAL_KEY) return 1;
      return a.name.localeCompare(b.name);
    });
    const ecoCopy: UpgradeState = {
      points: this.eco.points,
      spentPoints: this.eco.spentPoints,
      survivalBankS: this.eco.survivalBankS,
      levels: { ...this.eco.levels },
    };
    let standingSandboxWallCount = 0;
    for (const hp of Object.values(this.sandboxWallHp)) {
      if (hp > 0) standingSandboxWallCount += 1;
    }
    const feedWall: KillFeedEntry[] = this.feed.map((e) => ({
      id: e.id,
      text: e.text,
      bornAt: e.bornAtWall ?? e.bornAt + wallDelta,
    }));
    return {
      playerName: this.playerName,
      hp: me?.hp ?? stats.maxHp,
      maxHp: stats.maxHp,
      alive: me?.alive ?? true,
      shield: Math.round(this.shield),
      shieldMax: stats.shieldMax,
      level: stats.level,
      speedMultiplier: stats.speedMultiplier,
      cooldownEndsAtSeconds: this.cooldownEndsAt > 0 ? this.cooldownEndsAtWall : 0,
      cooldownDurationSeconds: this.cooldownDuration,
      scores,
      feed: feedWall,
      notice: this.notice,
      noticeRaisedAtSeconds: this.noticeRaisedAt !== null ? (this.noticeRaisedAtWall ?? this.noticeRaisedAt + wallDelta) : null,
      noticeLifeSeconds: noticeLifeFor(this.noticeDestroyed),
      spawnProtectedSeconds: Math.ceil(
        spawnProtectionRemaining(this.spawnProtectedUntil || null, this.elapsed),
      ),
      netStatus: this.netStatus,
      eco: ecoCopy,
      stats,
      sandboxEco: {
        points: this.eco.points,
        damageLevel: this.eco.levels.damage,
        heavyLevel: this.eco.levels.heavy,
      } satisfies SandboxEconomy,
      sandboxActive: this.sandboxActive,
      joinGate: this.joinGate,
      joinHold: !this.joinGate.unlocked && this.joinGate.stage !== 'ready',
      spawnNearInfo: this.spawnNearInfo,
      walls: this.walls,
      blips: this.blips.slice(),
      shellCount: this.shells.length,
      remoteCount: remoteList.length,
      standingSandboxWallCount,
      joinStartedAtMs: this.joinStartedAtMs,
    };
  }

  // ------------------------------------------------------------------
  // Upgrades
  // ------------------------------------------------------------------

  buyUpgrade(track: UpgradeTrack): boolean {
    if (!this.localFighter()?.alive) return false;
    const prev = this.eco;
    const next = buyUpgradePure(prev, track);
    if (next === prev) return false;
    this.eco = next;
    if (track === 'maxHp') {
      const deltaHp = Math.max(0, deriveUpgrades(next).maxHp - deriveUpgrades(prev).maxHp);
      const cur = this.localFighter();
      if (cur?.alive && deltaHp > 0) {
        this.fighters[LOCAL_KEY] = { ...cur, hp: Math.min(deriveUpgrades(next).maxHp, cur.hp + deltaHp) };
      }
    } else if (track === 'shield') {
      const prevMax = deriveUpgrades(prev).shieldMax;
      const nextMax = deriveUpgrades(next).shieldMax;
      const deltaShield = Math.max(0, nextMax - prevMax);
      if (prevMax <= 0 && deltaShield > 0) {
        // First shield unlock grants an immediate fresh pool.
        this.shield = Math.min(nextMax, deltaShield);
        this.shieldRegenBlockedUntil = 0;
      } else if (this.shield <= 0 && this.elapsed < this.shieldRegenBlockedUntil) {
        // Already exhausted: upgrading shield speeds up the remaining lockout
        // to the higher rank's delay without letting players bypass shatter cooldown.
        const maxRemaining = this.elapsed + shieldBreakRegenDelay(next.levels.shield);
        if (this.shieldRegenBlockedUntil > maxRemaining) {
          this.shieldRegenBlockedUntil = maxRemaining;
        }
      } else if (deltaShield > 0) {
        this.shield = Math.min(nextMax, this.shield + deltaShield);
      }
    }
    this.physics.setLocalTankScale(this.stats().tankScale);
    this.notifyHudNow();
    return true;
  }

  buySandboxUpgrade(track: 'damage' | 'heavy'): boolean {
    const prev = this.eco;
    const next = buyUpgradePure(prev, track);
    if (next === prev) return false;
    this.eco = next;
    this.physics.setLocalTankScale(this.stats().tankScale);
    this.notifyHudNow();
    return true;
  }

  private award(amount: number): void {
    this.eco = awardPoints(this.eco, amount);
  }

  // ------------------------------------------------------------------
  // Audio helpers (spatialized world SFX + rolling tracks)
  // ------------------------------------------------------------------

  private playLocalSfx(kind: SfxKind, opts?: SfxPlayOptions): void {
    sharedAudioEngine().play(kind, opts);
  }

  private playWorldSfx(
    kind: SfxKind,
    x: number,
    z: number,
    opts?: Omit<SfxPlayOptions, 'distance' | 'pan'>,
  ): void {
    const dx = x - this.pose.x;
    const dz = z - this.pose.z;
    const distance = Math.hypot(dx, dz);
    const pan = spatialPanFromWorldOffset(dx, dz);
    sharedAudioEngine().play(kind, { ...opts, distance, pan });
  }

  private updateTrackAudio(remotes: RemoteSample[]): void {
    const me = this.localFighter();
    const alive = me?.alive === true;
    const speed = alive ? this.pose.speed : 0;
    const handbrake = alive && this.keys[' '] === true;
    // Compute lateral slip intensity for drift / handbrake skid audio.
    const airborne = this.localAirY() > 0.05;
    let skid = 0;
    if (alive && !airborne && speed > 1.8) {
      const fx = Math.sin(this.pose.hullYaw);
      const fz = Math.cos(this.pose.hullYaw);
      const latSpeed = Math.abs(-fz * this.pose.vx + fx * this.pose.vz);
      if (handbrake) {
        skid = Math.min(1, (speed - 1.5) / 14);
      } else if (latSpeed > 2.6) {
        skid = Math.min(0.85, (latSpeed - 2.4) / 10);
      }
    }

    // Aggregate nearby moving remote players & AI/boss tank tracks in stereo.
    let weightSum = 0;
    let maxGain = 0;
    let panWeighted = 0;
    let speedWeighted = 0;
    const trackRange = 36;
    const accum = (x: number, z: number, spd: number) => {
      if (spd < 0.35) return;
      const dx = x - this.pose.x;
      const dz = z - this.pose.z;
      const dist = Math.hypot(dx, dz);
      const g = spatialGainForDistance(dist, trackRange);
      if (g <= 0.015) return;
      if (g > maxGain) maxGain = g;
      weightSum += g;
      panWeighted += spatialPanFromWorldOffset(dx, dz, 18) * g;
      speedWeighted += spd * g;
    };
    for (const { pose } of remotes) {
      if (!pose.alive) continue;
      accum(pose.x, pose.z, Math.abs(pose.speed));
    }
    const seen = new Set<string>();
    for (const sim of this.entitySims.values()) {
      seen.add(sim.entityId);
      if (!sim.alive || sim.kind === 'polygon') continue;
      accum(sim.x, sim.z, Math.abs(sim.speed));
    }
    for (const e of this.entityWorld.list()) {
      if (seen.has(e.entityId) || !e.alive || e.entityKind === 'polygon') continue;
      accum(e.x, e.z, Math.abs(e.speed));
    }

    sharedAudioEngine().updateTracks({
      localSpeed: speed,
      localAirborne: airborne,
      localWheelsLocked: handbrake,
      localSkid: skid,
      localScale: this.stats().tankScale,
      remoteLevel: Math.min(1, maxGain + Math.max(0, weightSum - maxGain) * 0.35),
      remoteSpeed: weightSum > 0 ? speedWeighted / weightSum : 0,
      remotePan: weightSum > 0 ? panWeighted / weightSum : 0,
    });
  }

  // ------------------------------------------------------------------
  // Damage helpers
  // ------------------------------------------------------------------

  private shieldSplit(damage: number): number {
    if (this.shield <= 0) return damage;
    const before = this.shield;
    const absorbed = Math.min(this.shield, Math.max(0, damage));
    this.shield -= absorbed;
    if (before > 0 && this.shield <= 0) {
      this.shield = 0;
      this.triggerShieldShatter(this.pose.x, this.pose.z);
    } else if (absorbed > 0) {
      this.shieldRegenBlockedUntil = Math.max(
        this.shieldRegenBlockedUntil,
        this.elapsed + SHIELD_HIT_REGEN_DELAY_S,
      );
      this.playLocalSfx('shieldHit', { intensity: Math.min(1.2, 0.55 + absorbed / 40) });
    }
    return damage - absorbed;
  }

  private applyLocalWheelImpactWorld(worldDirX: number, worldDirZ: number, strength: number): void {
    const yaw = this.pose.hullYaw;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    // Hull right (+X in local space) is (-cos yaw, sin yaw) since local -Z is forward.
    const rx = -fz;
    const rz = fx;
    const localX = worldDirX * rx + worldDirZ * rz;
    const localZ = worldDirX * fx + worldDirZ * fz;
    applyWheelImpact(this.suspension, localX, localZ, strength);
  }

  private resetShieldCharge(): void {
    this.shieldChargeState.active = false;
    this.shieldChargeState.straightTimer = 0;
    this.shieldChargeState.intensity = 0;
    this.shieldChargeIntensity = 0;
    this.shieldChargeRamMult = 1;
  }

  /** Trigger electric shatter explosion whenever the shield breaks (wall slam,
   *  enemy fire, or ram). Deals modest AoE damage scaling with shield level
   *  and pushes nearby entities outward. */
  private triggerShieldShatter(x: number, z: number): void {
    this.resetShieldCharge();
    const level = Math.max(1, Math.floor(this.eco.levels.shield) || 1);
    // Substantial recharge delay after exhaustion (faster at higher shield ranks)
    // so shattered shields cannot immediately regenerate and spam explosions.
    this.shieldRegenBlockedUntil = Math.max(
      this.shieldRegenBlockedUntil,
      this.elapsed + shieldBreakRegenDelay(level),
    );
    this.playLocalSfx('shieldShatter', { intensity: Math.min(1.4, 0.95 + 0.1 * level) });
    const spec = shieldShatterSpec(level);
    const radiusSq = spec.radius * spec.radius;
    this.pushBurst(x, 0.8, z, '#00d8ff', 1.9 + 0.25 * level, 'shield');
    this.vfxQueue.push({
      type: 'shieldShatter',
      x,
      y: TANK_GROUND_Y,
      z,
      radius: spec.radius,
      level,
    });
    // Damage & knock back nearby local simulated entities (polygons, AI, bosses).
    for (const sim of this.entitySims.values()) {
      if (!sim.alive) continue;
      const dx = sim.x - x;
      const dz = sim.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq > radiusSq) continue;
      const dist = Math.sqrt(dSq);
      const falloff = Math.max(0.35, 1 - (dist / spec.radius) * 0.65);
      const ux = dist > 1e-4 ? dx / dist : 1;
      const uz = dist > 1e-4 ? dz / dist : 0;
      if (sim.kind === 'polygon' && sim.physicsDriven && this.physics.hasDynamicPolygon(sim.entityId)) {
        const mass = polygonBodyMassFor(sim.level);
        const horizImp = Math.min(26, spec.knockback * falloff) * mass * 0.65;
        const upImp = (7.5 + 2.5 * falloff) * mass;
        this.physics.applyDynamicPolygonImpulse(
          sim.entityId,
          ux * horizImp,
          upImp,
          uz * horizImp,
          -uz * mass * 2.8 * falloff,
          mass * 1.4 * falloff,
          ux * mass * 2.8 * falloff,
        );
      } else {
        const push = spec.knockback * falloff / Math.max(0.5, entityMassFor(sim.kind, sim.level, sim.scale));
        applyEntityImpulse(sim, ux * push, uz * push, sim.kind === 'polygon' ? 7 * falloff : 0, sim.kind === 'polygon' ? 4.5 * falloff : 0, sim.kind === 'polygon' ? 0.6 * falloff : 0);
      }
      const dmg = Math.max(1, Math.round(spec.damage * falloff));
      if (damageEntity(sim, dmg)) {
        this.handleKillEntity(sim);
      }
    }
    // Non-authority entities: optimistic local damage + victim-authoritative hit claims + 3D blast impulse.
    for (const e of this.entityWorld.list()) {
      if (this.entitySims.has(e.entityId)) continue;
      const view = this.effectiveEntityView(e);
      if (!view.alive) continue;
      const rep = this.replicaPolyPoses.get(e.entityId);
      const ex = rep ? rep.x : e.x;
      const ez = rep ? rep.z : e.z;
      const dx = ex - x;
      const dz = ez - z;
      const dSq = dx * dx + dz * dz;
      if (dSq > radiusSq) continue;
      const dist = Math.sqrt(dSq);
      const falloff = Math.max(0.35, 1 - (dist / spec.radius) * 0.65);
      const dmg = Math.max(1, Math.round(spec.damage * falloff));
      if (e.entityKind === 'polygon' && this.physics.hasDynamicPolygon(e.entityId)) {
        const ux = dist > 1e-4 ? dx / dist : 1;
        const uz = dist > 1e-4 ? dz / dist : 0;
        const mass = polygonBodyMassFor(e.level);
        const horizImp = Math.min(26, spec.knockback * falloff) * mass * 0.65;
        const upImp = (7.5 + 2.5 * falloff) * mass;
        const tx = -uz * mass * 2.8 * falloff;
        const ty = mass * 1.4 * falloff;
        const tz = ux * mass * 2.8 * falloff;
        this.physics.applyDynamicPolygonImpulse(e.entityId, ux * horizImp, upImp, uz * horizImp, tx, ty, tz);
        this.physics.suppressDynamicPolygonSync(e.entityId, 0.35);
        this.publishEntityImpulse(e.entityId, ux * horizImp, upImp, uz * horizImp, tx, ty, tz);
      }
      this.applyOptimisticEntityHit(e.entityId, e, dmg, this.shellIdSeq++, {
        isLocalShooter: true,
        hitX: ex,
        hitZ: ez,
      });
    }
    if (this.net && this.localPeerId) {
      // Remote players inside blast radius.
      for (const { tank, pose } of this.lastRemoteSample) {
        if (!pose.alive) continue;
        const dx = pose.x - x;
        const dz = pose.z - z;
        const dSq = dx * dx + dz * dz;
        if (dSq > radiusSq) continue;
        const falloff = Math.max(0.35, 1 - (Math.sqrt(dSq) / spec.radius) * 0.65);
        const dmg = Math.max(1, Math.round(spec.damage * falloff));
        this.net.publish({
          kind: 'hit',
          victim: tank.peerId,
          shooter: this.localPeerId,
          shooterName: this.playerName,
          damage: dmg,
          seq: this.shellIdSeq++,
        });
      }
    }
    // Sandbox / training dummies.
    for (const sim of this.dummySims.values()) {
      const f = this.fighters[sim.def.key];
      if (!f?.alive) continue;
      if (sim.sandboxOnly && !this.sandboxActive) continue;
      const dx = sim.def.x - x;
      const dz = sim.def.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq > radiusSq) continue;
      const falloff = Math.max(0.35, 1 - (Math.sqrt(dSq) / spec.radius) * 0.65);
      const dmg = Math.max(1, Math.round(spec.damage * falloff));
      if (this.applyHitToFighter(sim.def.key, LOCAL_KEY, dmg)) {
        this.handleKillFighter(sim.def.key);
      }
    }
    // Nearby arena walls take modest electric blast damage.
    const wallDmg = Math.round(spec.damage * 2);
    for (const w of this.walls) {
      const dx = w.position[0] - x;
      const dz = w.position[2] - z;
      if (dx * dx + dz * dz > (spec.radius + 4) * (spec.radius + 4)) continue;
      this.applyWallDamage(w.id, wallDmg, true, { x: w.position[0], y: TANK_GROUND_Y, z: w.position[2] });
    }
  }

  private processWallContacts(contacts: WallContactEvent[], speedMultiplier: number): void {
    if (contacts.length === 0) return;
    const me = this.localFighter();
    if (!me?.alive) return;
    let best = contacts[0];
    for (let i = 1; i < contacts.length; i++) {
      if (contacts[i].impactSpeed > best.impactSpeed) best = contacts[i];
    }
    const baseMaxSpeed = MAX_LINEAR_VELOCITY * BASE_CRUISE_SPEED_SCALE * speedMultiplier;
    if (best.impactSpeed >= 2.5) {
      this.applyLocalWheelImpactWorld(
        -best.nx,
        -best.nz,
        Math.min(1, best.impactSpeed / Math.max(1, baseMaxSpeed)),
      );
    }
    const slam = this.elapsed - this.lastWallSlamAt >= 0.35
      ? computeWallSlam(best.impactSpeed, baseMaxSpeed, this.shield, this.eco.levels.shield)
      : { triggered: false, hpDamage: 0, shieldAbsorbed: 0, shieldBroken: false, reboundSpeed: 0, airPopVy: 0, intensity: 0 };
    if (!slam.triggered) {
      if (best.impactSpeed >= 2.2) {
        this.playLocalSfx('wallBumpSoft', {
          intensity: Math.min(1.0, 0.30 + (best.impactSpeed / Math.max(1, baseMaxSpeed)) * 0.85),
        });
      }
      return;
    }
    this.lastWallSlamAt = this.elapsed;
    this.playLocalSfx('wallSlamHard', { intensity: Math.min(1.4, 0.78 + 0.55 * slam.intensity) });
    this.applyLocalWheelImpactWorld(-best.nx, -best.nz, slam.intensity);
    springKickInto(this.localJuice.squash, this.localJuice.squash, 4 * slam.intensity);
    this.physics.applyLocalImpulse(
      best.nx * slam.reboundSpeed * TANK_BODY_MASS,
      best.nz * slam.reboundSpeed * TANK_BODY_MASS,
      slam.airPopVy * TANK_BODY_MASS,
    );
    const hitX = this.pose.x - best.nx * 1.1;
    const hitZ = this.pose.z - best.nz * 1.1;
    this.pushBurst(
      hitX,
      0.75,
      hitZ,
      slam.shieldBroken ? '#00d8ff' : BURST_WALL_COLOR,
      1.3 + slam.intensity,
      slam.shieldBroken ? 'shield' : 'wall',
      best.nx,
      best.nz,
    );
    this.vfxQueue.push({
      type: 'wallSlam',
      x: hitX,
      y: TANK_GROUND_Y,
      z: hitZ,
      nx: best.nx,
      nz: best.nz,
      intensity: slam.intensity,
      shielded: slam.shieldBroken,
    });
    if (slam.shieldBroken) {
      // Full-speed wall slam with shield active: shield absorbs 100% of damage and shatters!
      this.shield = 0;
      this.triggerShieldShatter(this.pose.x, this.pose.z);
      this.notifyHudNow();
    } else if (slam.hpDamage > 0 && !isSpawnProtected(this.spawnProtectedUntil || null, this.elapsed)) {
      this.damageLocalFighter(slam.hpDamage, { attackerId: 'wall', attackerName: 'Wall', kind: 'ram' });
    }
  }

  /**
   * Apply damage to the local fighter (shield-first). Returns true iff
   * this hit killed. Death parks the physics body immediately.
   */
  private damageLocalFighter(
    damage: number,
    opts: { attackerId: string; attackerName: string; kind: 'hit' | 'ram' | 'entity' },
  ): boolean {
    const cur = this.localFighter();
    if (!cur?.alive) return false;
    const now = this.elapsed;
    const r = damageFighter(cur, this.shieldSplit(damage), now, RESPAWN_DELAY);
    if (r.state === cur) return false;
    this.fighters[LOCAL_KEY] = r.state;
    springKickInto(this.localJuice.squash, this.localJuice.squash, 4);
    if (r.died) {
      this.localAliveChangedAt = now;
      this.kills[opts.attackerId] = (this.kills[opts.attackerId] ?? 0) + 1;
      if (opts.kind === 'ram') {
        this.pushFeed(`💥 ${opts.attackerName} rammed ${cur.name} to death`);
      } else {
        this.pushFeed(`🎯 ${opts.attackerName} destroyed ${cur.name}`);
      }
      this.showNotice('💀 Destroyed — respawning…', true);
      this.physics.parkLocalTank();
    } else if (r.state.hp < cur.hp) {
      if (opts.kind === 'ram') {
        this.showNotice(`💥 Rammed by ${opts.attackerName}!`, false);
      } else if (opts.kind === 'entity') {
        this.showNotice('💥 Hit! Hull damaged', false);
      } else {
        this.showNotice(`💥 Hit by ${opts.attackerName}!`, false);
      }
    }
    this.publishLocalStateNow();
    this.notifyHudNow();
    return r.died;
  }

  /**
   * Local-sim shell hit on a local/dummy fighter. Returns true iff the
   * fighter died. BUG-32 guard + spawn protection live here (the same
   * pure guard GameScene's Target.applyHit used).
   */
  private applyHitToFighter(key: string, shooter: string, damage: number): boolean {
    const localKeys = this.localFighterKeys();
    if (!localSimShouldApplyShellHit({ shooter, victimKey: key, localKey: LOCAL_KEY, localKeys })) return false;
    if (key === LOCAL_KEY && isSpawnProtected(this.spawnProtectedUntil || null, this.elapsed)) return false;
    const cur = this.fighters[key];
    if (!cur) return false;
    const r = damageFighter(cur, damage, this.elapsed, RESPAWN_DELAY);
    this.fighters[key] = r.state;
    if (key !== LOCAL_KEY && r.died) this.markAliveChanged(key);
    return r.died;
  }

  private localFighterKeys(): ReadonlySet<string> {
    const set = new Set<string>([LOCAL_KEY]);
    for (const d of RANGE_DUMMIES) set.add(d.key);
    for (const d of SANDBOX_TARGET_DEFS) set.add(d.key);
    return set;
  }

  private markAliveChanged(key: string): void {
    if (key === LOCAL_KEY) this.localAliveChangedAt = this.elapsed;
    else this.dummyAliveChangedAt.set(key, this.elapsed);
  }

  private handleKillFighter(victimKey: string): void {
    const victim = this.fighters[victimKey];
    this.kills[LOCAL_KEY] = (this.kills[LOCAL_KEY] ?? 0) + 1;
    this.pushFeed(`🎯 ${this.playerName} destroyed ${victim?.name ?? victimKey}`);
    const pts = SANDBOX_TARGET_KEYS.has(victimKey) ? SANDBOX_POINTS_PER_TARGET_KILL : SANDBOX_POINTS_PER_KILL;
    this.award(pts);
    this.notifyHudNow();
  }

  private handleKillEntity(sim: EntityState): void {
    this.claimEntityKillBounty(sim.entityId, sim.kind, sim.name, sim.value);
    if (sim.kind === 'polygon') {
      this.playWorldSfx('polygonBreak', sim.x, sim.z, { pitch: 1.2 - (sim.level - 1) * 0.12 });
    } else {
      this.playWorldSfx('explosion', sim.x, sim.z, { pitch: sim.kind === 'boss' ? 0.76 : 0.96 });
    }
  }

  // ------------------------------------------------------------------
  // Walls / sandbox / stash damage
  // ------------------------------------------------------------------

  /** Per-wall HP ceiling: maze.ts may stamp thicker slabs with their
   *  own `maxHp`; anything missing/invalid falls back to the shared
   *  ARENA_WALL_HP so every wall still breaks after the same number of
   *  hits unless a generator explicitly toughens it. */
  private wallMaxHpFor(wallId: string): number {
    const raw = (this.wallById.get(wallId) as { maxHp?: number } | undefined)?.maxHp;
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : ARENA_WALL_HP;
  }

  private recordWallScar(
    wallId: string,
    wallX: number,
    wallZ: number,
    width: number,
    depth: number,
    wallMaxHp: number,
    damage: number,
    at: { x: number; y: number; z: number },
  ): void {
    // Merge into the closest crack on THIS wall section when the hit lands
    // near it — anchored: id/x/y/z/seed NEVER move when growing.
    let nearest: SimScar | undefined;
    let nearestDist = Infinity;
    for (const sc of this.scars.values()) {
      if (sc.wallId !== wallId) continue;
      if (Math.abs(sc.y - at.y) > 1.25) continue;
      const d = Math.hypot(sc.x - at.x, sc.z - at.z);
      if (d <= SCAR_MERGE_RADIUS && d < nearestDist) {
        nearest = sc;
        nearestDist = d;
      }
    }
    if (nearest) {
      nearest.damage = Math.min(wallMaxHp, nearest.damage + Math.max(0, damage));
      nearest.hits += 1;
      nearest.lastHitAt = this.elapsed;
      nearest.opacity = 1;
      this.scarsVersion++;
      return;
    }
    let wallScars = 0;
    let oldestOnWall: SimScar | undefined;
    for (const sc of this.scars.values()) {
      if (sc.wallId !== wallId) continue;
      wallScars++;
      if (!oldestOnWall || sc.createdAt < oldestOnWall.createdAt) oldestOnWall = sc;
    }
    if (wallScars >= SCAR_MAX_PER_WALL && oldestOnWall) this.scars.delete(oldestOnWall.id);
    const seq = this.scarIdSeq++;
    let seed = 2166136261;
    for (let i = 0; i < wallId.length; i++) seed = Math.imul(seed ^ wallId.charCodeAt(i), 16777619);
    seed = Math.imul(seed ^ Math.round(at.x * 100), 16777619);
    seed = Math.imul(seed ^ Math.round(at.z * 100), 16777619);
    seed = Math.imul(seed ^ seq, 16777619) >>> 0;
    this.scars.set(`scar-${seq}`, {
      id: `scar-${seq}`,
      seed,
      wallId,
      x: at.x,
      y: at.y,
      z: at.z,
      wallX,
      wallZ,
      width,
      depth,
      damage: Math.max(1, damage),
      maxHp: wallMaxHp,
      hits: 1,
      createdAt: this.elapsed,
      lastHitAt: this.elapsed,
      opacity: 1,
    });
    while (this.scars.size > SCAR_MAX_TOTAL) {
      let oldest: SimScar | undefined;
      for (const sc of this.scars.values()) {
        if (!oldest || sc.createdAt < oldest.createdAt) oldest = sc;
      }
      if (!oldest) break;
      this.scars.delete(oldest.id);
    }
    this.scarsVersion++;
  }

  private clearScarsForWall(wallId: string): void {
    let removed = false;
    for (const sc of [...this.scars.values()]) {
      if (sc.wallId === wallId) {
        this.scars.delete(sc.id);
        removed = true;
      }
    }
    if (removed) this.scarsVersion++;
  }

  private findStashWallBox(wallId: string): { room: StashRoom; box: { id: string; minX: number; maxX: number; minZ: number; maxZ: number; hpMax: number } } | null {
    for (const room of this.streamedStashes) {
      const box = stashAllWallBoxes(room).find((b) => b.id === wallId);
      if (box) return { room, box };
    }
    return null;
  }

  private applyWallDamage(
    wallId: string,
    damage: number,
    broadcast: boolean,
    at?: { x: number; y: number; z: number },
    shellSeq?: number,
    earnPoints = false,
  ): boolean {
    if (this.destroyedWalls.has(wallId)) return false;
    const wallMaxHp = this.wallMaxHpFor(wallId);
    const total = (this.wallDamage.get(wallId) ?? 0) + Math.max(0, damage);
    this.wallDamage.set(wallId, total);
    this.wallLastHitAt.set(wallId, this.elapsed);
    if (at && total < wallMaxHp) {
      const wb = this.wallById.get(wallId);
      if (wb) {
        this.recordWallScar(wallId, wb.position[0], wb.position[2], wb.size[0], wb.size[2], wallMaxHp, damage, at);
      }
    }
    const net = this.net;
    const selfId = this.localPeerId;
    if (broadcast && net && selfId && at) {
      net.publish({ kind: 'wallHit', peerId: selfId, wallId, seq: shellSeq ?? 0, t: nowMs(), damage, at });
    }
    if (total >= wallMaxHp) {
      this.destroyedWalls.add(wallId);
      for (const sc of [...this.scars.values()]) {
        if (sc.wallId === wallId) this.scars.delete(sc.id);
      }
      this.wallLastHitAt.delete(wallId);
      this.scarsVersion++;
      this.wallDamage.delete(wallId);
      this.physics.removeWall(wallId);
      this.lastStreamKey = ''; // force a re-stream without the dead wall
      if (broadcast && net && selfId) {
        net.publish({ kind: 'wallDown', peerId: selfId, wallId, seq: shellSeq ?? 0, t: nowMs() });
      }
      if (earnPoints) this.award(SANDBOX_POINTS_PER_WALL_BREAK);
      if (at) {
        const wb = this.wallById.get(wallId);
        this.pushBurst(at.x, at.y, at.z, BURST_WALL_COLOR, 2.2, 'wall');
        this.vfxQueue.push({
          type: 'wallBreak', x: at.x, y: at.y, z: at.z,
          width: wb?.size[0] ?? 6, depth: wb?.size[2] ?? 1.4,
        });
      }
      this.notifyHudNow();
      return true;
    }
    if (earnPoints) this.award(SANDBOX_POINTS_PER_WALL_HIT);
    return false;
  }

  private handleSandboxHit(wallId: string, damage: number): void {
    const cur = this.sandboxWallHp[wallId];
    if (cur === undefined || cur <= 0) return;
    const next = sandboxDamageWall(cur, damage);
    this.sandboxWallHp[wallId] = next;
    const broke = next <= 0 && cur > 0;
    this.award(broke ? SANDBOX_POINTS_PER_WALL_BREAK : SANDBOX_POINTS_PER_WALL_HIT);
    if (broke) this.showNotice('🧱 Sandbox wall broken — breakout!', false);
    this.notifyHudNow();
  }

  private handleStashHit(
    wallId: string,
    damage: number,
    attackerOwner?: string,
    at?: { x: number; y: number; z: number },
  ): boolean {
    if (!wallId.startsWith('stash-')) return false;
    const initialHp = stashWallInitialHp(wallId);
    if (initialHp <= 0) return false;
    const base = this.stashWallHp[wallId] ?? initialHp;
    if (base <= 0) return false;
    const next = damageStashWall(base, damage);
    this.stashWallHp[wallId] = next;
    this.stashesVersion++;
    const broke = next <= 0 && base > 0;
    const isCrate = isStashCrateId(wallId);
    const hitSection = isCrate ? null : this.findStashWallBox(wallId);
    if (!isCrate && !broke && at && hitSection) {
      const { box } = hitSection;
      this.recordWallScar(
        wallId,
        (box.minX + box.maxX) / 2,
        (box.minZ + box.maxZ) / 2,
        box.maxX - box.minX,
        box.maxZ - box.minZ,
        initialHp,
        damage,
        at,
      );
    }
    const net = this.net;
    const selfId = this.localPeerId;
    if (net && selfId) {
      net.publish({ kind: 'wallHit', peerId: selfId, wallId, seq: this.seq++, t: nowMs(), damage, at: at ?? { x: 0, y: TANK_GROUND_Y, z: 0 } });
      if (broke) net.publish({ kind: 'wallDown', peerId: selfId, wallId, seq: this.seq++, t: nowMs() });
    }
    if (!broke && attackerOwner === LOCAL_KEY) {
      this.award(1);
    }
    if (broke) {
      if (isCrate) {
        const chamber = this.streamedStashes.find((s) => wallId === stashCrateId(s.chunk[0], s.chunk[1]));
        if (chamber) {
          this.lootedStashes.add(chamber.id);
          this.pushBurst(chamber.center.x, TANK_GROUND_Y + 0.6, chamber.center.z, '#f5c542', 2.4, 'explosion');
          this.vfxQueue.push({
            type: 'explosion',
            x: chamber.center.x,
            y: TANK_GROUND_Y + 0.6,
            z: chamber.center.z,
            color: '#f5c542',
            scale: 1.25,
          });
        }
        // Only the player who deals the destroying blow collects the stash!
        if (attackerOwner === LOCAL_KEY) {
          const reward = rollStashReward();
          this.award(reward);
          this.showNotice(`🎁 Stash destroyed! +${reward} pts`, false);
          this.pushFeed(`🎁 ${this.playerName} cracked a stash (+${reward} pts)`);
          this.notifyHudNow();
        }
      } else {
        this.clearScarsForWall(wallId);
        this.physics.removeWall(wallId);
        if (attackerOwner === LOCAL_KEY) {
          this.award(SANDBOX_POINTS_PER_WALL_BREAK);
        }
        this.showNotice('🗝️ Stash wall blasted open!', false);
        const bx = hitSection ? (hitSection.box.minX + hitSection.box.maxX) / 2 : (at?.x ?? 0);
        const bz = hitSection ? (hitSection.box.minZ + hitSection.box.maxZ) / 2 : (at?.z ?? 0);
        const bw = hitSection ? hitSection.box.maxX - hitSection.box.minX : 6;
        const bd = hitSection ? hitSection.box.maxZ - hitSection.box.minZ : 1.4;
        if (hitSection || at) {
          this.pushBurst(bx, TANK_GROUND_Y + 0.6, bz, BURST_WALL_COLOR, 2.2, 'wall');
          this.vfxQueue.push({
            type: 'wallBreak',
            x: bx,
            y: TANK_GROUND_Y + 0.6,
            z: bz,
            width: bw,
            depth: bd,
          });
        }
      }
    }
    return broke;
  }

  // ------------------------------------------------------------------
  // Bursts / wrecks
  // ------------------------------------------------------------------

  private pushBurst(x: number, y: number, z: number, color: string, energy: number, kind: SimBurst['kind'], dx?: number, dz?: number): void {
    this.bursts.push({ id: this.burstIdSeq++, x, y, z, color, bornAt: this.elapsed, dx, dz, energy, kind });
    if (this.bursts.length > IMPACT_BURST_MAX) {
      this.bursts.splice(0, this.bursts.length - IMPACT_BURST_MAX);
    }
  }

  private launchWreck(wreck: SimWreck): void {
    if (this.wrecks.length > 3) {
      const removed = this.wrecks.splice(0, this.wrecks.length - 3);
      for (const old of removed) this.physics.removeDynamicWreck(old.id);
    }
    const startY = wreck.y !== undefined && Number.isFinite(wreck.y)
      ? wreck.y
      : wreck.kind === 'polygon'
        ? polygonTierHalfHeight(wreck.polygonLevel ?? 1, wreck.scale) + 0.08
        : TANK_GROUND_Y * wreck.scale;
    const horizSpeed = Math.hypot(wreck.vx, wreck.vz);
    const upVy = wreck.kind === 'polygon'
      ? Math.max(8.5, Math.min(13.0, 8.2 + horizSpeed * 0.25))
      : Math.max(9.0, Math.min(13.5, 8.8 + horizSpeed * 0.22));
    const dirX = horizSpeed > 1e-4 ? wreck.vx / horizSpeed : Math.sin(wreck.yaw);
    const dirZ = horizSpeed > 1e-4 ? wreck.vz / horizSpeed : Math.cos(wreck.yaw);
    this.physics.spawnDynamicWreck({
      id: wreck.id,
      kind: wreck.kind,
      x: wreck.x,
      y: startY,
      z: wreck.z,
      yaw: wreck.yaw,
      scale: wreck.scale,
      polygonLevel: wreck.polygonLevel,
      vx: wreck.vx * 1.35,
      vy: upVy,
      vz: wreck.vz * 1.35,
      angVx: dirZ * 5.2 + 1.8,
      angVy: 3.1,
      angVz: -dirX * 5.2 - 1.4,
    });
    const spawned = this.physics.getDynamicWreckPose(wreck.id);
    this.wrecks.push({
      ...wreck,
      y: spawned ? spawned.y : startY,
      ...(spawned ? { qx: spawned.qx, qy: spawned.qy, qz: spawned.qz, qw: spawned.qw } : {}),
      start: this.elapsed,
    });
  }

  private confirmRam(key: string): void {
    const wreck = this.recentRams.get(key);
    if (!wreck) return;
    this.recentRams.delete(key);
    if (this.elapsed - wreck.start < 1.25) this.launchWreck(wreck);
  }

  private stepWrecks(): void {
    if (this.wrecks.length === 0) return;
    const survivors: SimWreck[] = [];
    for (const w of this.wrecks) {
      const t = this.elapsed - w.start;
      const pose = this.physics.getDynamicWreckPose(w.id);
      if (pose) {
        w.x = pose.x;
        w.y = pose.y;
        w.z = pose.z;
        w.qx = pose.qx;
        w.qy = pose.qy;
        w.qz = pose.qz;
        w.qw = pose.qw;
      }
      const life = pose ? 0.85 : 0.52;
      if (t >= life) {
        const bx = pose ? pose.x : w.x + Math.min(0.52, t) * w.vx;
        const bz = pose ? pose.z : w.z + Math.min(0.52, t) * w.vz;
        const by = pose ? Math.max(0.35, pose.y) : 0.45 + 9.5 * 0.52 - 10.5 * 0.52 * 0.52;
        this.physics.removeDynamicWreck(w.id);
        this.pushBurst(bx, by, bz, '#ff5b15', 2.8, 'explosion');
        this.vfxQueue.push({ type: 'explosion', x: bx, y: by, z: bz, color: '#ff5b15', scale: w.scale });
      } else {
        survivors.push(w);
      }
    }
    this.wrecks = survivors;
  }

  // ------------------------------------------------------------------
  // World streaming + physics sync
  // ------------------------------------------------------------------

  private streamWalls(x: number, z: number): void {
    const chunks = getChunksAround(x, z, 1);
    let key = '';
    for (const [cx, cz] of chunks) key += `${cx},${cz};`;
    key += `d${this.destroyedWalls.size}`;
    if (key === this.lastStreamKey) return;
    this.lastStreamKey = key;
    const raw: WallBox[] = [];
    const destroyedGeo = new Set<string>();
    const geoKey = (w: WallBox): string =>
      `${w.position[0]},${w.position[2]},${w.size[0]},${w.size[2]}`;
    for (const [cx, cz] of chunks) {
      for (const w of getChunkWalls(cx, cz)) {
        if (this.destroyedWalls.has(w.id)) {
          destroyedGeo.add(geoKey(w));
        } else {
          raw.push(w);
        }
      }
    }
    const seenGeo = new Set<string>();
    const out: WallBox[] = [];
    for (const w of raw) {
      const gk = geoKey(w);
      if (destroyedGeo.has(gk) || seenGeo.has(gk)) continue;
      seenGeo.add(gk);
      out.push(w);
    }
    this.walls = out;
    this.wallsVersion++;
    this.wallById.clear();
    const boxes: BoxWithId[] = [];
    for (const w of out) {
      this.wallById.set(w.id, w);
      boxes.push({
        wall: w,
        id: w.id,
        minX: w.position[0] - w.size[0] / 2,
        maxX: w.position[0] + w.size[0] / 2,
        minZ: w.position[2] - w.size[2] / 2,
        maxZ: w.position[2] + w.size[2] / 2,
      });
    }
    this.wallGrid = new SpatialBoxGrid<BoxWithId>(boxes);
    const rooms = stashesAround(x, z, 1);
    const prevIds = this.streamedStashes.map((s) => s.id).join('|');
    const nextIds = rooms.map((s) => s.id).join('|');
    this.streamedStashes = rooms;
    void prevIds;
    if (prevIds !== nextIds) this.stashesVersion++;
  }

  private nearbyWalls(x: number, z: number): WallBox[] {
    this.nearbyScratch.length = 0;
    this.wallGrid.querySegment(x - 6, z - 6, x + 6, z + 6, (box) => {
      this.nearbyScratch.push(box.wall);
    });
    return this.nearbyScratch;
  }

  /** Fetch maze walls around an entity even if it currently sits outside our
   *  local 3x3 streamed wall grid, so AI/boss tanks we author never lose wall
   *  collision and walk inside solid walls! */
  private wallsForEntity(x: number, z: number): WallBox[] {
    const dx = x - this.pose.x;
    const dz = z - this.pose.z;
    if (dx * dx + dz * dz <= 58 * 58) {
      return this.nearbyWalls(x, z).slice();
    }
    const out: WallBox[] = [];
    const [ecx, ecz] = chunkOfWorld(x, z);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        for (const w of getChunkWalls(ecx + ox, ecz + oz)) {
          if (this.destroyedWalls.has(w.id)) continue;
          if (Math.abs(w.position[0] - x) <= w.size[0] / 2 + 7 && Math.abs(w.position[2] - z) <= w.size[2] / 2 + 7) {
            out.push(w);
          }
        }
      }
    }
    return out;
  }

  private buildWallColliderDefs(): WallColliderDef[] {
    const defs: WallColliderDef[] = [];
    for (const w of this.walls) {
      defs.push({ id: w.id, x: w.position[0], z: w.position[2], width: w.size[0], depth: w.size[2], kind: 'maze' });
    }
    if (this.sandboxActive) {
      for (const d of this.sandboxDefs) {
        if ((this.sandboxWallHp[d.id] ?? d.hp) <= 0) continue;
        defs.push(
          d.axis === 'x'
            ? { id: d.id, x: d.x, z: d.z, width: d.len, depth: 0.9, kind: 'sandbox' }
            : { id: d.id, x: d.x, z: d.z, width: 0.9, depth: d.len, kind: 'sandbox' },
        );
      }
    }
    for (const room of this.streamedStashes) {
      for (const b of stashAllWallBoxes(room, this.stashWallHp)) {
        defs.push({
          id: b.id,
          x: (b.minX + b.maxX) / 2,
          z: (b.minZ + b.maxZ) / 2,
          width: b.maxX - b.minX,
          depth: b.maxZ - b.minZ,
          kind: 'stash',
        });
      }
      if (!this.lootedStashes.has(room.id)) {
        const crate = stashCrateBox(room, this.stashWallHp);
        if (crate) {
          defs.push({
            id: crate.id,
            x: (crate.minX + crate.maxX) / 2,
            z: (crate.minZ + crate.maxZ) / 2,
            width: crate.maxX - crate.minX,
            depth: crate.maxZ - crate.minZ,
            kind: 'stash',
          });
        }
      }
    }
    return defs;
  }

  private sampleRemotes(): RemoteSample[] {
    const out: RemoteSample[] = [];
    this.remoteWorld.forEachPose((tank, pose) => {
      out.push({ tank, pose: { ...pose } });
    });
    return out;
  }

  private publishEntityImpulse(
    entityId: string,
    ix: number,
    iy: number,
    iz: number,
    tx = 0,
    ty = 0,
    tz = 0,
  ): void {
    if (!this.net || !this.localPeerId) return;
    const clampImp = (v: number, lim: number) => (Number.isFinite(v) ? Math.max(-lim, Math.min(lim, v)) : 0);
    const cix = clampImp(ix, 2400);
    const ciy = clampImp(iy, 2400);
    const ciz = clampImp(iz, 2400);
    const ctx = clampImp(tx, 1400);
    const cty = clampImp(ty, 1400);
    const ctz = clampImp(tz, 1400);
    this.net.publish({
      kind: 'entityImpulse',
      peerId: this.localPeerId,
      entityId,
      seq: this.seq++,
      t: nowMs(),
      ix: cix,
      iy: ciy,
      iz: ciz,
      ...(ctx || cty || ctz ? { tx: ctx, ty: cty, tz: ctz } : {}),
    });
  }

  private syncPhysicsColliders(localX: number, localZ: number, remotes: RemoteSample[]): void {
    this.physics.syncWalls(this.buildWallColliderDefs());
    const halfW = BODY_WIDTH / 2 + TANK_COLLIDER_HALF_WIDTH_PAD;
    const halfD = BODY_DEPTH / 2;
    const kins: KinematicBodyDef[] = [];
    const dynPolys: DynamicPolygonDef[] = [];
    const activePlayers: { x: number; z: number }[] = [];
    if (this.localFighter()?.alive) activePlayers.push({ x: localX, z: localZ });
    for (const { tank, pose } of remotes) {
      if (!pose.alive) continue;
      activePlayers.push({ x: pose.x, z: pose.z });
      const dx = pose.x - localX;
      const dz = pose.z - localZ;
      if (dx * dx + dz * dz > COLLIDER_RANGE * COLLIDER_RANGE) continue;
      const rScale = typeof pose.scale === 'number' && Number.isFinite(pose.scale) && pose.scale > 0 ? pose.scale : 1;
      kins.push({
        id: tank.peerId,
        kind: 'remote',
        x: pose.x,
        y: TANK_GROUND_Y * rScale,
        z: pose.z,
        yaw: pose.hullYaw,
        halfWidth: halfW * rScale,
        halfHeight: TANK_GROUND_Y * rScale,
        halfDepth: halfD * rScale,
      });
    }
    for (const sim of this.entitySims.values()) {
      if (!sim.alive) {
        sim.physicsDriven = false;
        this.lastPhysPolyPos.delete(sim.entityId);
        continue;
      }
      const edx = sim.x - localX;
      const edz = sim.z - localZ;
      if (edx * edx + edz * edz > COLLIDER_RANGE * COLLIDER_RANGE) {
        sim.physicsDriven = false;
        this.lastPhysPolyPos.delete(sim.entityId);
        continue;
      }
      if (sim.kind === 'polygon') {
        const halfH = polygonTierHalfHeight(sim.level, sim.scale);
        const airY = Math.max(0, sim.airY ?? 0);
        const desiredY = halfH + airY;
        const prev = this.lastPhysPolyPos.get(sim.entityId);
        if (prev && this.physics.hasDynamicPolygon(sim.entityId)) {
          // If external code or a test directly teleported sim.x/z/airY,
          // re-seat the live Rapier3D dynamic body to match immediately.
          if (
            Math.abs(sim.x - prev.x) > 0.25 ||
            Math.abs(sim.z - prev.z) > 0.25 ||
            Math.abs(airY - prev.y) > 0.35
          ) {
            this.physics.setDynamicPolygonPose(
              sim.entityId,
              sim.x,
              desiredY,
              sim.z,
              sim.pushVx ?? 0,
              sim.airVy ?? 0,
              sim.pushVz ?? 0,
            );
            sim.y3d = desiredY;
            this.lastPhysPolyPos.set(sim.entityId, { x: sim.x, y: airY, z: sim.z });
          }
        }
        // Compute gentle creep/wander target for authority polygon propulsion.
        let nearest: { x: number; z: number } | null = null;
        let nearestDist = Infinity;
        for (const p of activePlayers) {
          const d = Math.hypot(p.x - sim.x, p.z - sim.z);
          if (d < nearestDist) {
            nearestDist = d;
            nearest = p;
          }
        }
        const aggro = nearest !== null && nearestDist <= POLYGON_AGGRO_RANGE;
        if (!aggro && Math.hypot(sim.wanderX - sim.x, sim.wanderZ - sim.z) < 3) {
          const a = (((sim.seq * 2654435761) >>> 0) / 4294967296) * Math.PI * 2;
          sim.wanderX = sim.anchorX + Math.cos(a) * 24;
          sim.wanderZ = sim.anchorZ + Math.sin(a) * 24;
        }
        const polySpeed = ENTITY_KIND_SPEED.polygon;
        dynPolys.push({
          id: sim.entityId,
          x: sim.x,
          y: sim.y3d !== undefined && Number.isFinite(sim.y3d) ? sim.y3d : halfH + POLYGON_HOVER_CLEARANCE + airY,
          z: sim.z,
          yaw: sim.hullYaw,
          level: sim.level,
          scale: sim.scale,
          mass: polygonBodyMassFor(sim.level),
          mode: 'authority',
          hoverPhase: polygonHoverPhase(sim.entityId),
          targetX: aggro && nearest ? nearest.x : sim.wanderX,
          targetZ: aggro && nearest ? nearest.z : sim.wanderZ,
          targetSpeed: aggro ? polySpeed : polySpeed * 0.5,
        });
        sim.physicsDriven = true;
      } else {
        kins.push({
          id: sim.entityId,
          kind: 'entity',
          x: sim.x,
          y: TANK_GROUND_Y * sim.scale,
          z: sim.z,
          yaw: sim.hullYaw,
          halfWidth: halfW * sim.scale,
          halfHeight: TANK_GROUND_Y * sim.scale,
          halfDepth: halfD * sim.scale,
        });
      }
    }
    for (const e of this.entityWorld.list()) {
      if (this.entitySims.has(e.entityId)) continue;
      const view = this.effectiveEntityView(e);
      if (!view.alive) continue;
      const rep = this.replicaPolyPoses.get(e.entityId);
      const sampled = !rep && e.entityKind !== 'polygon' ? this.entityWorld.samplePose(e.entityId) : null;
      const exWorld = rep ? rep.x : sampled ? sampled.x : e.x;
      const ezWorld = rep ? rep.z : sampled ? sampled.z : e.z;
      const ex = exWorld - localX;
      const ez = ezWorld - localZ;
      if (ex * ex + ez * ez > COLLIDER_RANGE * COLLIDER_RANGE) continue;
      if (e.entityKind === 'polygon') {
        const halfH = polygonTierHalfHeight(e.level, e.scale);
        const syncY = e.y !== undefined && Number.isFinite(e.y) ? e.y : halfH + POLYGON_HOVER_CLEARANCE;
        dynPolys.push({
          id: e.entityId,
          x: e.x,
          y: syncY,
          z: e.z,
          yaw: e.hullYaw,
          level: e.level,
          scale: e.scale,
          mass: polygonBodyMassFor(e.level),
          mode: 'replica',
          hoverPhase: polygonHoverPhase(e.entityId),
          syncX: e.x,
          syncY,
          syncZ: e.z,
          syncVx: e.vx ?? 0,
          syncVy: e.vy ?? 0,
          syncVz: e.vz ?? 0,
        });
      } else {
        const halfH = TANK_GROUND_Y * e.scale;
        kins.push({
          id: e.entityId,
          kind: 'entity',
          x: exWorld,
          y: halfH,
          z: ezWorld,
          yaw: sampled ? sampled.hullYaw : e.hullYaw,
          halfWidth: halfW * e.scale,
          halfHeight: halfH,
          halfDepth: halfD * e.scale,
        });
      }
    }
    for (const sim of this.dummySims.values()) {
      const f = this.fighters[sim.def.key];
      if (!f?.alive) continue;
      if (sim.sandboxOnly && !this.sandboxActive) continue;
      const ddx = sim.def.x - localX;
      const ddz = sim.def.z - localZ;
      if (ddx * ddx + ddz * ddz > COLLIDER_RANGE * COLLIDER_RANGE) continue;
      kins.push({
        id: sim.def.key,
        kind: 'dummy',
        x: sim.def.x,
        y: TANK_GROUND_Y,
        z: sim.def.z,
        yaw: 0,
        halfWidth: halfW,
        halfHeight: TANK_GROUND_Y,
        halfDepth: halfD,
      });
    }
    this.physics.syncDynamicPolygons(dynPolys);
    this.physics.syncKinematics(kins);
  }

  /** Pull live Rapier3D dynamic polygon transforms back into EntityState &
   *  replicaPolyPoses right after physics.step() so shells, AI, HUD, and
   *  Babylon rendering read exact 3D positions, velocities & quaternions. */
  private syncDynamicPolygonsFromPhysics(): void {
    const poses = this.physics.getDynamicPolygonPoses();
    const seen = new Set<string>();
    const seenReplica = new Set<string>();
    for (const p of poses) {
      seen.add(p.id);
      const sim = this.entitySims.get(p.id);
      if (sim && sim.alive) {
        const halfH = polygonTierHalfHeight(sim.level, sim.scale);
        const restTopY = halfH + POLYGON_HOVER_CLEARANCE + POLYGON_HOVER_BOB_AMP;
        sim.x = p.x;
        sim.z = p.z;
        sim.y3d = p.y;
        sim.vx3d = p.vx;
        sim.vy3d = p.vy;
        sim.vz3d = p.vz;
        sim.airY = Math.max(0, p.y - restTopY);
        sim.airVy = p.vy;
        sim.qx = p.qx;
        sim.qy = p.qy;
        sim.qz = p.qz;
        sim.qw = p.qw;
        sim.speed = Math.hypot(p.vx, p.vz);
        sim.hullYaw = Math.atan2(
          2 * (p.qw * p.qy + p.qx * p.qz),
          1 - 2 * (p.qy * p.qy + p.qz * p.qz),
        );
        this.lastPhysPolyPos.set(p.id, { x: p.x, y: sim.airY, z: p.z });
      } else {
        seenReplica.add(p.id);
        this.replicaPolyPoses.set(p.id, p);
      }
    }
    for (const id of [...this.lastPhysPolyPos.keys()]) {
      if (!seen.has(id)) this.lastPhysPolyPos.delete(id);
    }
    for (const id of [...this.replicaPolyPoses.keys()]) {
      if (!seenReplica.has(id)) this.replicaPolyPoses.delete(id);
    }
  }

  // ------------------------------------------------------------------
  // Firing
  // ------------------------------------------------------------------

  /** Clamp muzzle spawn along the turret ray so firing right next to a wall
   *  never spawns a shell on the far side of the wall (fixes shots visually
   *  passing through walls at point-blank range). */
  private clampedMuzzlePoint(
    cx: number,
    cz: number,
    dirX: number,
    dirZ: number,
    dist: number,
    y: number,
  ): { x: number; z: number; blocked: boolean } {
    const wallHit = this.physics.castShellRay(cx, cz, dirX, dirZ, dist, { wallsOnly: true, y });
    if (wallHit) {
      const clamped = Math.max(0.25, Math.min(dist, wallHit.toi - 0.14));
      return { x: cx + dirX * clamped, z: cz + dirZ * clamped, blocked: true };
    }
    return { x: cx + dirX * dist, z: cz + dirZ * dist, blocked: false };
  }

  fire(): boolean {
    if (this.disposed) return false;
    this.recomputeGate();
    const me = this.localFighter();
    if (!me?.alive || this.cooldownLeft > 0) return false;
    const sandbox = this.sandboxActive;
    const stats = this.stats();
    if (!sandbox && isSpawnProtected(this.spawnProtectedUntil || null, this.elapsed)) {
      this.clearSpawnProtection();
    }
    const effectiveCooldown = sandbox ? FIRE_COOLDOWN : stats.reloadSeconds;
    this.cooldownLeft = effectiveCooldown;
    this.cooldownDuration = effectiveCooldown;
    this.cooldownEndsAt = this.elapsed + effectiveCooldown;
    this.cooldownEndsAtWall = Math.max(this.cooldownEndsAtWall + 0.001, nowSeconds() + effectiveCooldown);
    const dirX = Math.sin(this.turretYaw);
    const dirZ = Math.cos(this.turretYaw);
    const jittered = applyBulletJitter({ x: dirX, y: 0, z: dirZ });
    const scale = stats.tankScale;
    const muzzle = this.clampedMuzzlePoint(this.pose.x, this.pose.z, dirX, dirZ, MUZZLE_FORWARD * scale, SHELL_Y);
    const mx = muzzle.x;
    const mz = muzzle.z;
    const bounces = sandbox ? 0 : stats.ricochetBounces;
    const penLevel = sandbox ? 0 : stats.penetrationLevel;
    const penHp = sandbox ? 1 : stats.penetrationHealth;
    const knockback = sandbox ? 1 : stats.bulletKnockbackMultiplier;
    const shell: SimShell = {
      id: this.shellIdSeq++,
      x: mx,
      y: SHELL_Y,
      z: mz,
      originX: this.pose.x,
      originZ: this.pose.z,
      dirX: jittered.x,
      dirZ: jittered.z,
      speed: SHELL_SPEED,
      life: SHELL_LIFE,
      maxLife: SHELL_LIFE,
      owner: LOCAL_KEY,
      damage: gunDamageFromUpgrades(this.eco),
      bouncesLeft: bounces > 0 ? bounces : undefined,
      penetrationHp: penHp,
      knockback,
      hitIds: [],
      round: penLevel > 0 || stats.damageMultiplier > 1 ? 'piercing' : stats.heavyMultiplier > 1 ? 'heavy' : 'standard',
    };
    this.shells.push(shell);
    springKickInto(this.localJuice.recoil, this.localJuice.recoil, 6);
    this.vfxQueue.push({ type: 'muzzleFlash', x: mx, y: shell.y, z: mz, dirX: jittered.x, dirZ: jittered.z, round: shell.round });
    this.publishLocalStateNow();
    if (!sandbox && this.net && this.localPeerId) {
      this.net.publish({
        kind: 'fire',
        peerId: this.localPeerId,
        name: this.playerName,
        seq: shell.id,
        t: nowMs(),
        from: { x: mx, y: shell.y, z: mz },
        dir: { x: jittered.x, y: 0, z: jittered.z },
        ...(bounces > 0 ? { bounces } : {}),
        ...(penLevel > 0 ? { penetration: penLevel } : {}),
        ...(knockback > 1.01 ? { knockback: Math.round(knockback * 100) / 100 } : {}),
      });
    }
    this.notifyHudNow();
    return true;
  }

  // ------------------------------------------------------------------
  // Shell simulation (PhysicsWorld2D raycast + circle targets)
  // ------------------------------------------------------------------

  private buildShellTargets(remotes: RemoteSample[]): ShellTarget[] {
    const targets: ShellTarget[] = [];
    const me = this.localFighter();
    if (me?.alive) {
      const localScale = this.stats().tankScale;
      const bounds = targetVerticalBounds('local', localScale, this.localAirY());
      targets.push({ key: LOCAL_KEY, kind: 'local', x: this.pose.x, z: this.pose.z, radius: SHELL_HIT_RADIUS * localScale, bottomY: bounds.bottomY, topY: bounds.topY, name: me.name });
    }
    for (const sim of this.dummySims.values()) {
      const f = this.fighters[sim.def.key];
      if (!f?.alive) continue;
      if (sim.sandboxOnly && !this.sandboxActive) continue;
      const bounds = targetVerticalBounds('dummy', 1, 0);
      targets.push({ key: sim.def.key, kind: 'dummy', x: sim.def.x, z: sim.def.z, radius: SHELL_HIT_RADIUS, bottomY: bounds.bottomY, topY: bounds.topY, name: f.name });
    }
    for (const { tank, pose } of remotes) {
      if (!pose.alive) continue;
      const rScale = typeof pose.scale === 'number' && Number.isFinite(pose.scale) && pose.scale > 0 ? pose.scale : 1;
      const bounds = targetVerticalBounds('remote', rScale, 0);
      targets.push({ key: tank.peerId, kind: 'remote', x: pose.x, z: pose.z, radius: SHELL_HIT_RADIUS * rScale, bottomY: bounds.bottomY, topY: bounds.topY, name: tank.name });
    }
    const seen = new Set<string>();
    for (const sim of this.entitySims.values()) {
      seen.add(sim.entityId);
      if (!sim.alive) continue;
      const bounds = sim.kind === 'polygon' && sim.physicsDriven && sim.y3d !== undefined
        ? (() => {
            const halfH = polygonTierHalfHeight(sim.level, sim.scale);
            return { bottomY: Math.max(0, sim.y3d - halfH), topY: sim.y3d + halfH };
          })()
        : targetVerticalBounds(sim.kind, sim.scale, sim.airY ?? 0, sim.level);
      targets.push({
        key: entityVictimId(sim.entityId),
        kind: 'entity',
        x: sim.x,
        z: sim.z,
        radius: 1.35 * sim.scale,
        bottomY: bounds.bottomY,
        topY: bounds.topY,
        name: sim.name,
        entityId: sim.entityId,
        entityKind: sim.kind,
        polygonLevel: sim.kind === 'polygon' ? sim.level : undefined,
      });
    }
    for (const e of this.entityWorld.list()) {
      if (seen.has(e.entityId)) continue;
      const view = this.effectiveEntityView(e);
      if (!view.alive) continue;
      const rep = this.replicaPolyPoses.get(e.entityId);
      const sampled = !rep && e.entityKind !== 'polygon' ? this.entityWorld.samplePose(e.entityId) : null;
      const bounds = rep && e.entityKind === 'polygon'
        ? (() => {
            const halfH = polygonTierHalfHeight(e.level, e.scale);
            return { bottomY: Math.max(0, rep.y - halfH), topY: rep.y + halfH };
          })()
        : targetVerticalBounds(e.entityKind, e.scale, 0, e.level);
      targets.push({
        key: entityVictimId(e.entityId),
        kind: 'entity',
        x: rep ? rep.x : sampled ? sampled.x : e.x,
        z: rep ? rep.z : sampled ? sampled.z : e.z,
        radius: 1.35 * e.scale,
        bottomY: bounds.bottomY,
        topY: bounds.topY,
        name: e.name,
        entityId: e.entityId,
        entityKind: e.entityKind,
        polygonLevel: e.entityKind === 'polygon' ? e.level : undefined,
      });
    }
    return targets;
  }

  private publishHitClaim(
    victimKey: string,
    shooterId: string,
    shooterName: string,
    damage: number,
    shellId: number,
    kbX?: number,
    kbZ?: number,
  ): void {
    if (!this.net || !this.localPeerId) return;
    const hasKb = typeof kbX === 'number' && Number.isFinite(kbX) && typeof kbZ === 'number' && Number.isFinite(kbZ) && (Math.abs(kbX) > 0.01 || Math.abs(kbZ) > 0.01);
    this.net.publish({
      kind: 'hit',
      victim: victimKey,
      shooter: shooterId,
      shooterName,
      damage: Math.min(1000, Math.max(1, Math.round(damage))),
      seq: shellId,
      ...(hasKb
        ? {
            kbX: Math.max(-2400, Math.min(2400, Math.round((kbX as number) * 10) / 10)),
            kbZ: Math.max(-2400, Math.min(2400, Math.round((kbZ as number) * 10) / 10)),
          }
        : {}),
    });
  }

  private targetPenetrationCost(target: ShellTarget): number {
    if (target.kind === 'entity') {
      if (target.entityKind === 'polygon') {
        const lvl = target.polygonLevel ?? 1;
        return lvl === 1 ? 0.55 : lvl === 2 ? 0.85 : lvl === 3 ? 1.2 : 1.75;
      }
      if (target.entityKind === 'boss') return 2.1;
      return 1.15;
    }
    return 1.15;
  }

  /** Apply crisp physical knockback impulse when a shell strikes a polygon,
   *  AI/boss tank, or player tank. Returns {kbX, kbZ} for remote tank hits. */
  private applyBulletKnockback(
    target: ShellTarget,
    shell: SimShell,
    dmg: number,
  ): { kbX: number; kbZ: number } {
    const kbMult = typeof shell.knockback === 'number' && Number.isFinite(shell.knockback) && shell.knockback > 0
      ? shell.knockback
      : 1;
    const dmgScale = Math.sqrt(Math.max(0.3, dmg / SHELL_DAMAGE));
    const dirX = shell.dirX;
    const dirZ = shell.dirZ;
    if (target.kind === 'entity' && target.entityId) {
      if (target.entityKind === 'polygon' && this.physics.hasDynamicPolygon(target.entityId)) {
        const mass = polygonBodyMassFor(target.polygonLevel ?? 1);
        const sqrtM = Math.sqrt(mass);
        const horizImp = Math.min(28, (4.8 + 2.6 * (kbMult - 1)) * dmgScale * sqrtM * 0.9);
        const upImp = (1.6 + 1.1 * (kbMult - 1)) * sqrtM * 0.55;
        const tx = -dirZ * sqrtM * 0.9 * kbMult;
        const ty = 0.45 * sqrtM * kbMult;
        const tz = dirX * sqrtM * 0.9 * kbMult;
        this.physics.applyDynamicPolygonImpulse(
          target.entityId,
          dirX * horizImp,
          upImp,
          dirZ * horizImp,
          tx,
          ty,
          tz,
        );
        if (!this.entitySims.has(target.entityId)) {
          this.physics.suppressDynamicPolygonSync(target.entityId, 0.25);
          this.publishEntityImpulse(target.entityId, dirX * horizImp, upImp, dirZ * horizImp, tx, ty, tz);
        }
        return { kbX: 0, kbZ: 0 };
      }
      const sim = this.entitySims.get(target.entityId);
      if (sim?.alive) {
        const massRatio = Math.max(0.7, entityMassFor(sim.kind, sim.level, sim.scale) / 22);
        const push = Math.min(12, ((3.2 + 2.0 * (kbMult - 1)) * dmgScale) / massRatio);
        applyEntityImpulse(sim, dirX * push, dirZ * push, 0, 0, 0);
      }
      return { kbX: 0, kbZ: 0 };
    }
    const tankImp = Math.min(210, (56 + 38 * (kbMult - 1)) * dmgScale);
    if (target.kind === 'local') {
      this.physics.applyLocalImpulse(dirX * tankImp, dirZ * tankImp, 0);
      this.applyLocalWheelImpactWorld(dirX, dirZ, Math.min(0.65, 0.25 * kbMult));
      return { kbX: 0, kbZ: 0 };
    }
    if (target.kind === 'remote') {
      return { kbX: dirX * tankImp, kbZ: dirZ * tankImp };
    }
    return { kbX: 0, kbZ: 0 };
  }

  // ------------------------------------------------------------------
  // Entity Lamport sequence, optimistic prediction, reconciliation & takeover
  // ------------------------------------------------------------------

  private nextEntitySeq(entityId: string, minSeq = 0): number {
    const next = Math.max(minSeq, (this.entityMaxSeq.get(entityId) ?? 0) + 1);
    this.entityMaxSeq.set(entityId, next);
    return next;
  }

  private observeEntitySeq(entityId: string, seq: number): void {
    if (Number.isFinite(seq) && seq > (this.entityMaxSeq.get(entityId) ?? 0)) {
      this.entityMaxSeq.set(entityId, seq);
    }
  }

  private effectiveEntityView(e: EntityMessage): { hp: number; alive: boolean; predictedDead: boolean } {
    if (!e.alive) return { hp: 0, alive: false, predictedDead: false };
    const pred = this.entityPredictions.get(e.entityId);
    if (!pred) return { hp: e.hp, alive: e.alive, predictedDead: false };
    let pendingDmg = 0;
    for (const h of pred.pendingHits) pendingDmg += h.damage;
    const hp = Math.max(0, e.hp - pendingDmg);
    const predictedDead = pred.predictedDeadAt !== null || hp <= 0;
    return { hp: predictedDead ? 0 : hp, alive: !predictedDead, predictedDead };
  }

  private buildEntityMessage(sim: EntityState, nowPub = nowMs()): EntityMessage {
    sim.seq = this.nextEntitySeq(sim.entityId, sim.seq + 1);
    const has3dKin = sim.kind === 'polygon' && sim.physicsDriven && sim.y3d !== undefined;
    return {
      kind: 'entity',
      peerId: this.effectiveSelfId(),
      entityId: sim.entityId,
      entityKind: sim.kind,
      name: sim.name,
      seq: sim.seq,
      t: nowPub,
      x: sim.x,
      z: sim.z,
      hullYaw: sim.hullYaw,
      turretYaw: sim.turretYaw,
      speed: sim.speed,
      hp: sim.hp,
      maxHp: sim.maxHp,
      alive: sim.alive,
      level: sim.level,
      scale: sim.scale,
      value: sim.value,
      ...(has3dKin
        ? {
            y: sim.y3d,
            vx: sim.vx3d ?? 0,
            vy: sim.vy3d ?? 0,
            vz: sim.vz3d ?? 0,
          }
        : {}),
    };
  }

  private publishEntityNow(sim: EntityState): void {
    const nowPub = nowMs();
    const msg = this.buildEntityMessage(sim, nowPub);
    this.entityWorld.applyEntity(msg);
    const hasRemotePeers = (this.netStatus.playerPeers ?? 0) > 0 || this.remoteWorld.size > 0;
    if (this.net && hasRemotePeers && this.localPeerId) {
      this.entityLastNetPub.set(sim.entityId, { at: this.elapsed, hp: sim.hp, alive: sim.alive, x: sim.x, z: sim.z });
      this.net.publish({ ...msg, peerId: this.localPeerId });
    }
  }

  private flushOwnedEntitiesNear(x: number, z: number, radius = 160): void {
    if (!this.net || !this.localPeerId) return;
    const rSq = radius * radius;
    for (const sim of this.entitySims.values()) {
      const dx = sim.x - x;
      const dz = sim.z - z;
      if (dx * dx + dz * dz <= rSq) {
        this.publishEntityNow(sim);
      }
    }
  }

  private syncDestroyedWallsNear(x: number, z: number, radius = 160): void {
    const net = this.net;
    const selfId = this.localPeerId;
    if (!net || !selfId) return;
    const now = nowMs();
    const rSq = radius * radius;
    let sent = 0;
    for (const wallId of this.destroyedWalls) {
      if (sent >= 64) break;
      // Match chunk coords embedded in wallId (`w:<cx>,<cz>:...`) when present
      // so we only re-sync walls relevant to the returning peer's region.
      const m = /^w:(-?\d+),(-?\d+):/.exec(wallId);
      if (m) {
        const wx = (Number(m[1]) + 0.5) * 48;
        const wz = (Number(m[2]) + 0.5) * 48;
        if ((wx - x) * (wx - x) + (wz - z) * (wz - z) > (radius + 64) * (radius + 64)) continue;
      }
      sent++;
      net.publish({ kind: 'wallDown', peerId: selfId, wallId, seq: this.seq++, t: now });
    }
    for (const wallId of Object.keys(this.stashWallHp)) {
      if (sent >= 64) break;
      if ((this.stashWallHp[wallId] ?? 1) > 0) continue;
      const m = /^stash-(-?\d+)-(-?\d+)-/.exec(wallId);
      if (m) {
        const sx = (Number(m[1]) + 0.5) * 48;
        const sz = (Number(m[2]) + 0.5) * 48;
        if ((sx - x) * (sx - x) + (sz - z) * (sz - z) > rSq + 64 * 64) continue;
      }
      sent++;
      net.publish({ kind: 'wallDown', peerId: selfId, wallId, seq: this.seq++, t: now });
    }
  }

  private claimEntityKillBounty(entityId: string, kind: EntityMessage['entityKind'], name: string, value: number): number {
    const prevClaim = this.entityKillBountyClaimed.get(entityId);
    if (prevClaim !== undefined && this.elapsed - prevClaim < 4.0) return 0;
    this.entityKillBountyClaimed.set(entityId, this.elapsed);
    const pts = kind === 'polygon' ? value : Math.max(POINTS_PER_ENTITY_KILL, value);
    this.award(pts);
    this.pushFeed(`🎯 ${this.playerName} destroyed ${name}`);
    this.notifyHudNow();
    return pts;
  }

  /** Apply optimistic local hit/kill prediction on a non-authority entity for
   *  0ms responsive HP bars & polygon shatters, publish the hit claim, and
   *  track pending hits for idempotent retry or rollback on bad connectivity. */
  private applyOptimisticEntityHit(
    entityId: string,
    meta: EntityMessage,
    dmg: number,
    shellId: number,
    opts: { isLocalShooter: boolean; shooterName?: string; hitX: number; hitZ: number; skipPublish?: boolean },
  ): { applied: boolean; predictedKill: boolean } {
    if (!meta.alive || dmg <= 0) return { applied: false, predictedKill: false };
    let pred = this.entityPredictions.get(entityId);
    if (!pred) {
      pred = {
        entityId,
        confirmedHp: meta.hp,
        confirmedAlive: meta.alive,
        confirmedSeq: meta.seq,
        lastAuthorityUpdateAt: -Infinity,
        pendingHits: [],
        predictedDeadAt: null,
        hitXpCount: 0,
      };
      this.entityPredictions.set(entityId, pred);
    }
    const view = this.effectiveEntityView(meta);
    if (!view.alive || view.hp <= 0) {
      // Already predicted dead: never double-hit or award extra XP!
      return { applied: false, predictedKill: false };
    }
    const afterHp = Math.max(0, view.hp - dmg);
    const predictedKill = afterHp <= 0;
    let xpAwarded = 0;
    if (opts.isLocalShooter) {
      if (predictedKill) {
        xpAwarded = this.claimEntityKillBounty(entityId, meta.entityKind, meta.name, meta.value);
      } else if (pred.hitXpCount < MAX_HIT_XP_PER_ENTITY(meta.maxHp)) {
        pred.hitXpCount += 1;
        this.award(1);
        xpAwarded = 1;
      }
    }
    pred.pendingHits.push({
      seq: shellId,
      damage: dmg,
      sentAt: this.elapsed,
      lastSentAt: this.elapsed,
      resendCount: 0,
      predictedKill,
      xpAwarded,
    });
    if (predictedKill) {
      pred.predictedDeadAt = this.elapsed;
      this.physics.removeDynamicPolygon(entityId);
      this.physics.removeKinematic(entityId);
      if (opts.isLocalShooter) {
        if (meta.entityKind === 'polygon') {
          this.playWorldSfx('polygonBreak', opts.hitX, opts.hitZ, { pitch: 1.2 - (meta.level - 1) * 0.12 });
        } else {
          this.playWorldSfx('explosion', opts.hitX, opts.hitZ, { pitch: meta.entityKind === 'boss' ? 0.76 : 0.96 });
        }
      }
    }
    if (!opts.skipPublish) {
      this.publishHitClaim(
        entityVictimId(entityId),
        this.effectiveSelfId(),
        opts.shooterName ?? this.playerName,
        dmg,
        shellId,
      );
    }
    return { applied: true, predictedKill };
  }

  private reconcileEntityPrediction(msg: EntityMessage): void {
    const pred = this.entityPredictions.get(msg.entityId);
    if (!pred) return;
    pred.lastAuthorityUpdateAt = this.elapsed;
    if (!msg.alive) {
      // Authority confirmed death — optimistic prediction converged!
      this.entityPredictions.delete(msg.entityId);
      return;
    }
    if (msg.alive && !pred.confirmedAlive) {
      // Entity respawned on authority — clear stale pre-death predictions.
      this.entityPredictions.delete(msg.entityId);
      return;
    }
    if (msg.hp < pred.confirmedHp) {
      let acked = pred.confirmedHp - msg.hp;
      pred.confirmedHp = msg.hp;
      pred.confirmedSeq = msg.seq;
      while (acked > 0 && pred.pendingHits.length > 0) {
        const head = pred.pendingHits[0];
        if (head.damage <= acked + 0.5) {
          acked -= head.damage;
          pred.pendingHits.shift();
        } else {
          head.damage -= acked;
          acked = 0;
        }
      }
      if (pred.pendingHits.length === 0) {
        this.entityPredictions.delete(msg.entityId);
      }
    }
  }

  private rollbackEntityPrediction(entityId: string): void {
    const pred = this.entityPredictions.get(entityId);
    if (!pred) return;
    let xpToRevert = 0;
    let hadPredictedKill = false;
    for (const h of pred.pendingHits) {
      xpToRevert += h.xpAwarded;
      if (h.predictedKill) hadPredictedKill = true;
    }
    if (xpToRevert > 0) {
      this.eco = { ...this.eco, points: Math.max(0, this.eco.points - xpToRevert) };
    }
    if (hadPredictedKill) {
      this.entityKillBountyClaimed.delete(entityId);
    }
    this.entityPredictions.delete(entityId);
    this.notifyHudNow();
  }

  private stepEntityPredictions(): void {
    if (this.entityPredictions.size === 0) return;
    const rttS = Math.max(0.15, Math.min(2.5, (this.netStatus.bestPeerRttMs ?? 150) / 1000));
    const retryIntervalS = Math.max(0.35, Math.min(1.5, rttS * 1.4));
    const resolveTimeoutS = Math.max(2.2, Math.min(5.0, rttS * 3.5 + 1.2));
    const selfId = canonicalPeerId(this.effectiveSelfId());
    const nowWall = nowMs();
    for (const [entityId, pred] of [...this.entityPredictions.entries()]) {
      // If we became authority while hits were in flight, fold remaining
      // predicted damage into our authoritative sim immediately and broadcast!
      const localSim = this.entitySims.get(entityId);
      if (localSim) {
        if (localSim.alive) {
          let totalPending = 0;
          for (const h of pred.pendingHits) totalPending += h.damage;
          if (totalPending > 0) {
            const died = damageEntity(localSim, totalPending);
            if (died && localSim.kind === 'polygon') this.physics.removeDynamicPolygon(entityId);
            this.publishEntityNow(localSim);
          }
        }
        this.entityPredictions.delete(entityId);
        continue;
      }
      const meta = this.entityWorld.get(entityId);
      if (!meta || !meta.alive) {
        this.entityPredictions.delete(entityId);
        continue;
      }
      if (pred.pendingHits.length === 0) {
        this.entityPredictions.delete(entityId);
        continue;
      }
      // Reliable idempotent retry: re-send the exact same (shooter, victim, seq)
      // on lossy/shaky connections. claimHitSeq on the receiver guarantees zero
      // double-damage if the original delivery already landed!
      for (const h of [...pred.pendingHits]) {
        if (h.resendCount < 3 && this.elapsed - h.lastSentAt >= retryIntervalS) {
          h.resendCount += 1;
          h.lastSentAt = this.elapsed;
          this.publishHitClaim(entityVictimId(entityId), this.effectiveSelfId(), this.playerName, h.damage, h.seq);
        }
      }
      // Synchronous test hubs or fast local deliveries may have already
      // reconciled & cleared this prediction during the retry publish above.
      if (!this.entityPredictions.has(entityId) || pred.pendingHits.length === 0) continue;
      const oldest = pred.pendingHits[0];
      if (this.elapsed - oldest.sentAt < resolveTimeoutS) continue;
      // Timeout reached: distinguish a LIVE authority that actively sent fresh
      // snapshots AFTER our shot from a SILENT/DISCONNECTED authority.
      const primary = this.committees.get(entityId)?.primary ?? null;
      const primaryLive =
        primary !== null &&
        primary !== selfId &&
        this.lastRemoteSample.some(
          (r) => canonicalPeerId(r.tank.peerId) === primary && nowWall - r.tank.lastSeenMs <= ENTITY_AUTHORITY_LIVENESS_MS,
        );
      const authorityActivelyPublishing = pred.lastAuthorityUpdateAt > oldest.sentAt + 0.4;
      const authFresh = primaryLive && authorityActivelyPublishing;
      if (!authFresh) {
        const adopted = this.adoptEntityLocally(entityId, 12);
        if (adopted && adopted.alive) {
          let totalPending = 0;
          for (const h of pred.pendingHits) totalPending += h.damage;
          if (totalPending > 0) {
            const died = damageEntity(adopted, totalPending);
            if (died && adopted.kind === 'polygon') this.physics.removeDynamicPolygon(entityId);
          }
          this.publishEntityNow(adopted);
        }
        this.entityPredictions.delete(entityId);
      } else if (pred.escalatedAt === undefined) {
        // Primary IS live & publishing full-HP snapshots, yet our `hit` claims
        // weren't applied (asymmetric mesh, dropped hit, or chunk mismatch).
        // Escalate ONCE by publishing our merged lower-HP / dead `entity` state
        // directly so the primary merges `min(hp)` / `dead` and converges!
        // Only if our outbound link is a true blackhole (primary STILL never
        // reflects our escalation) do we roll back below.
        pred.escalatedAt = this.elapsed;
        if (this.net && this.localPeerId) {
          const view = this.effectiveEntityView(meta);
          const nextSeq = this.nextEntitySeq(entityId, meta.seq + 1);
          const escMsg: EntityMessage = {
            ...meta,
            peerId: this.effectiveSelfId(),
            seq: nextSeq,
            t: nowWall,
            hp: view.hp,
            alive: view.alive,
          };
          this.net.publish(escMsg);
        }
      } else if (this.elapsed - pred.escalatedAt >= 1.4 && pred.lastAuthorityUpdateAt > pred.escalatedAt + 0.3) {
        // Even our escalated entity broadcast was ignored while the primary
        // kept publishing fresh full-HP snapshots -> genuine outbound blackhole;
        // cleanly roll back HP, alive state, and optimistic XP.
        this.rollbackEntityPrediction(entityId);
      }
    }
  }

  /** Fail-open local adoption with a persistent takeover lease when a
   *  non-authority entity's elected authority is silent or missing —
   *  guarantees no polygon can ever stay invincible or invisible. */
  private adoptEntityLocally(
    entityId: string,
    leaseS = 12,
    fallbackAnchor?: { entityId: string; kind: EntityMessage['entityKind']; x: number; z: number; level: number },
  ): EntityState | null {
    const existing = this.entitySims.get(entityId);
    if (existing) {
      if (leaseS > 0) this.entityTakeoverUntil.set(entityId, Math.max(this.entityTakeoverUntil.get(entityId) ?? 0, this.elapsed + leaseS));
      return existing;
    }
    const seen = this.entityWorld.get(entityId);
    if (!seen && !fallbackAnchor) return null;
    const liveDyn = (seen?.entityKind ?? fallbackAnchor?.kind) === 'polygon' ? this.physics.getDynamicPolygonPose(entityId) : null;
    const sim: EntityState = seen
      ? {
          entityId: seen.entityId,
          kind: seen.entityKind,
          name: seen.name,
          x: liveDyn ? liveDyn.x : seen.x,
          z: liveDyn ? liveDyn.z : seen.z,
          hullYaw: seen.hullYaw,
          turretYaw: seen.turretYaw,
          speed: liveDyn ? Math.hypot(liveDyn.vx, liveDyn.vz) : seen.speed,
          hp: seen.hp,
          maxHp: seen.maxHp,
          alive: seen.alive,
          level: seen.level,
          scale: seen.scale,
          value: seen.value,
          seq: this.nextEntitySeq(entityId, seen.seq + 1),
          respawnInS: seen.alive ? 0 : seen.entityKind === 'boss' ? 45 : seen.entityKind === 'ai' ? 12 : 8,
          wanderX: liveDyn ? liveDyn.x : seen.x,
          wanderZ: liveDyn ? liveDyn.z : seen.z,
          anchorX: fallbackAnchor ? fallbackAnchor.x : seen.x,
          anchorZ: fallbackAnchor ? fallbackAnchor.z : seen.z,
          fireInS: 1.5,
          ...(liveDyn
            ? {
                physicsDriven: true,
                y3d: liveDyn.y,
                vx3d: liveDyn.vx,
                vy3d: liveDyn.vy,
                vz3d: liveDyn.vz,
                qx: liveDyn.qx,
                qy: liveDyn.qy,
                qz: liveDyn.qz,
                qw: liveDyn.qw,
              }
            : {}),
        }
      : {
          ...initialEntityState(fallbackAnchor!),
          seq: this.nextEntitySeq(entityId, 1),
        };
    this.entitySims.set(entityId, sim);
    this.entitySimBornAt.set(entityId, this.elapsed);
    if (leaseS > 0) this.entityTakeoverUntil.set(entityId, Math.max(this.entityTakeoverUntil.get(entityId) ?? 0, this.elapsed + leaseS));
    if (liveDyn) {
      const halfH = polygonTierHalfHeight(sim.level, sim.scale);
      this.lastPhysPolyPos.set(entityId, { x: liveDyn.x, y: Math.max(0, liveDyn.y - halfH), z: liveDyn.z });
      this.replicaPolyPoses.delete(entityId);
    }
    return sim;
  }

  private stepShells(dt: number, remotes: RemoteSample[]): void {
    if (this.shells.length === 0) return;
    const targets = this.buildShellTargets(remotes);
    const survivors: SimShell[] = [];
    for (const shell of this.shells) {
      if (shell.life <= 0) continue;
      const flight = Math.min(dt, shell.life);
      shell.life -= dt;
      const prevX = shell.originX ?? shell.x;
      const prevZ = shell.originZ ?? shell.z;
      shell.originX = undefined;
      shell.originZ = undefined;
      const nextX = shell.x + shell.dirX * shell.speed * flight;
      const nextZ = shell.z + shell.dirZ * shell.speed * flight;
      const segLen = Math.hypot(nextX - prevX, nextZ - prevZ);
      const shellVertRadius = shell.round === 'heavy' ? SHELL_RADIUS * 1.4 : SHELL_RADIUS;
      const exclude = new Set<string>();
      exclude.add(shell.owner);
      if (shell.owner === LOCAL_KEY) exclude.add(LOCAL_TANK_ID);
      if (shell.hitIds && shell.hitIds.length > 0) {
        for (const hid of shell.hitIds) exclude.add(hid);
      }
      // Exclude airborne targets whose bottom clears cleanly above this shell
      // so shots visibly flying underneath airborne polygons/tanks pass under them!
      for (const t of targets) {
        if (shellClearsTargetVertically(shell.y, shellVertRadius, t.bottomY, t.topY)) {
          exclude.add(t.key);
          if (t.entityId) exclude.add(t.entityId);
          if (t.kind === 'local') exclude.add(LOCAL_TANK_ID);
        }
      }
      const rayHit: ShellRayHit | null =
        segLen > 1e-9
          ? this.physics.castShellRay(prevX, prevZ, shell.dirX, shell.dirZ, segLen, { excludeIds: exclude, y: shell.y })
          : null;
      let bestT = rayHit ? rayHit.t : Infinity;
      let bestTarget: ShellTarget | null = null;
      let bestKind: 'circle' | 'ray-target' | null = null;
      for (const t of targets) {
        if (t.key === shell.owner) continue;
        if (exclude.has(t.key) || (t.entityId && exclude.has(t.entityId))) continue;
        if (shellClearsTargetVertically(shell.y, shellVertRadius, t.bottomY, t.topY)) continue;
        const ct = segmentPointT({ x: prevX, y: 0, z: prevZ }, { x: nextX, y: 0, z: nextZ }, t.x, t.z, t.radius);
        if (ct !== null && ct < bestT) {
          bestT = ct;
          bestTarget = t;
          bestKind = 'circle';
        }
      }
      // A kinematic ray hit whose circle test lost (shell clipped the
      // collider box outside the circle radius) still counts as a tank hit.
      if (rayHit && (rayHit.kind === 'remote' || rayHit.kind === 'entity' || rayHit.kind === 'dummy') && bestTarget === null) {
        const found = targets.find((t) => t.key === rayHit.id || t.entityId === rayHit.id);
        if (
          found &&
          !exclude.has(found.key) &&
          !(found.entityId && exclude.has(found.entityId)) &&
          !shellClearsTargetVertically(shell.y, shellVertRadius, found.bottomY, found.topY)
        ) {
          bestTarget = found;
          bestKind = 'ray-target';
          bestT = rayHit.t;
        }
      }
      const hitWall = rayHit && bestTarget === null && (rayHit.kind === 'wall' || rayHit.kind === 'sandbox' || rayHit.kind === 'stash');
      if (bestTarget !== null || hitWall) {
        const hitX = rayHit && bestKind !== 'circle' ? rayHit.x : prevX + (nextX - prevX) * bestT;
        const hitZ = rayHit && bestKind !== 'circle' ? rayHit.z : prevZ + (nextZ - prevZ) * bestT;
        const dmg = shell.damage ?? SHELL_DAMAGE;
        const isTankHit = bestTarget !== null;
        this.pushBurst(hitX, shell.y, hitZ, isTankHit ? BURST_TANK_COLOR : BURST_WALL_COLOR, shell.round === 'heavy' ? 1.65 : 1, isTankHit ? 'tank' : 'wall', shell.dirX, shell.dirZ);
        this.lastImpact = { victim: bestTarget?.key, shooter: shell.owner, at: { x: hitX, y: shell.y, z: hitZ }, shellId: shell.id, damage: dmg };
        let willContinue = false;
        let wallBroke = false;
        if (shell.replica) {
          // Replica shells only draw impacts; damage arrives via the
          // shooter's victim-authoritative claims.
          if (!isTankHit) this.vfxQueue.push({ type: 'impact', x: hitX, y: shell.y, z: hitZ, color: BURST_WALL_COLOR, energy: 1, isWall: true });
        } else if (isTankHit && bestTarget) {
          this.resolveShellTankHit(bestTarget, shell, dmg, hitX, hitZ);
        } else if (rayHit) {
          if (rayHit.kind === 'wall') {
            wallBroke = this.applyWallDamage(rayHit.id, dmg, true, { x: hitX, y: shell.y, z: hitZ }, shell.id, shell.owner === LOCAL_KEY);
          } else if (rayHit.kind === 'sandbox') {
            const beforeHp = this.sandboxWallHp[rayHit.id] ?? 0;
            this.handleSandboxHit(rayHit.id, dmg);
            wallBroke = beforeHp > 0 && (this.sandboxWallHp[rayHit.id] ?? 0) <= 0;
          } else if (rayHit.kind === 'stash') {
            wallBroke = this.handleStashHit(rayHit.id, dmg, shell.owner, { x: hitX, y: shell.y, z: hitZ });
          }
        }
        // Diep.io-style bullet penetration: upgraded shells (penetrationHp > 1.05)
        // pierce straight through targets (and through breached walls!) while they
        // retain penetration health.
        if (isTankHit && bestTarget) {
          const penHp = shell.penetrationHp ?? 1;
          if (penHp > 1.05) {
            if (!shell.hitIds) shell.hitIds = [];
            shell.hitIds.push(bestTarget.key);
            if (bestTarget.entityId) shell.hitIds.push(bestTarget.entityId);
            const remaining = penHp - this.targetPenetrationCost(bestTarget);
            shell.penetrationHp = remaining;
            if (remaining > 0.05 && shell.life > 0) {
              willContinue = true;
              shell.x = nextX;
              shell.z = nextZ;
              survivors.push(shell);
            }
          }
        } else if (!isTankHit && rayHit && wallBroke && (shell.penetrationHp ?? 1) > 1.25 && shell.life > 0) {
          shell.penetrationHp = (shell.penetrationHp ?? 1) - 1.2;
          willContinue = true;
          shell.x = hitX + shell.dirX * 0.25;
          shell.z = hitZ + shell.dirZ * 0.25;
          survivors.push(shell);
        } else if (!isTankHit && (shell.bouncesLeft ?? 0) > 0 && rayHit) {
          willContinue = true;
          shell.bouncesLeft = (shell.bouncesLeft ?? 0) - 1;
          // Reset full bullet lifespan on every wall ricochet.
          shell.life = shell.maxLife;
          const reflected = reflectDirXZ({ x: shell.dirX, y: 0, z: shell.dirZ }, rayHit.nx, rayHit.nz);
          shell.dirX = reflected.x;
          shell.dirZ = reflected.z;
          shell.x = hitX + rayHit.nx * 0.12;
          shell.z = hitZ + rayHit.nz * 0.12;
          this.vfxQueue.push({ type: 'ricochet', x: hitX, y: shell.y, z: hitZ, nx: rayHit.nx, nz: rayHit.nz, dirX: reflected.x, dirZ: reflected.z });
          this.playWorldSfx('ricochet', hitX, hitZ, { intensity: shell.owner === LOCAL_KEY ? 1.0 : 0.72 });
          survivors.push(shell);
        } else if (!isTankHit) {
          this.playWorldSfx('wallHit', hitX, hitZ, { intensity: shell.round === 'heavy' ? 1.25 : 0.9 });
          if (!shell.replica) {
            this.vfxQueue.push({ type: 'impact', x: hitX, y: shell.y, z: hitZ, color: BURST_WALL_COLOR, energy: shell.round === 'heavy' ? 1.65 : 1, isWall: true });
          }
        }
        if (!willContinue) continue; // shell consumed
        continue;
      }
      if (shell.life <= 0) continue;
      shell.x = nextX;
      shell.z = nextZ;
      survivors.push(shell);
    }
    this.shells = survivors;
  }

  private resolveShellTankHit(target: ShellTarget, shell: SimShell, dmg: number, hitX: number, hitZ: number): void {
    const owner = shell.owner;
    const kb = this.applyBulletKnockback(target, shell, dmg);
    if (target.kind === 'entity' && target.entityId) {
      const isPoly = target.entityKind === 'polygon';
      let sim = this.entitySims.get(target.entityId);
      if (!sim && owner === LOCAL_KEY) {
        // Immediate fail-open adoption ONLY if nominal primary is already gone/
        // offline; otherwise use optimistic local prediction (0ms snappy HP &
        // shatter) with reliable idempotent retries and silent-primary takeover.
        const committee = this.committees.get(target.entityId);
        const selfId = canonicalPeerId(this.effectiveSelfId());
        const nowWall = nowMs();
        const primaryMissing = !committee?.primary || (
          committee.primary !== selfId &&
          !this.lastRemoteSample.some(
            (r) => canonicalPeerId(r.tank.peerId) === committee.primary && nowWall - r.tank.lastSeenMs <= ENTITY_AUTHORITY_LIVENESS_MS,
          )
        );
        if (primaryMissing) {
          sim = this.adoptEntityLocally(target.entityId, 12) ?? undefined;
          this.entityPredictions.delete(target.entityId);
        }
      }
      if (sim) {
        this.soloEntitySims.delete(sim.entityId);
        const died = damageEntity(sim, dmg);
        if (died && isPoly) this.physics.removeDynamicPolygon(sim.entityId);
        if (!died) {
          if (owner === LOCAL_KEY) this.award(1);
          if (isPoly) {
            this.playWorldSfx('polygonHit', hitX, hitZ, {
              pitch: 1.22 - ((target.polygonLevel ?? 1) - 1) * 0.12,
              intensity: owner === LOCAL_KEY ? 1.0 : 0.72,
            });
          } else {
            this.playWorldSfx('hit', hitX, hitZ, {
              pitch: sim.kind === 'boss' ? 0.8 : 1.0,
              intensity: shell.round === 'heavy' ? 1.2 : 0.92,
            });
          }
        }
        if (!died && owner.startsWith('entity:')) {
          const attackerId = owner.slice('entity:'.length);
          if (attackerId !== target.entityId) retaliateEntity(sim, attackerId);
        }
        if (died) {
          if (owner === LOCAL_KEY) {
            this.handleKillEntity(sim);
          } else if (owner.startsWith('entity:')) {
            const attackerId = owner.slice('entity:'.length);
            this.kills[owner] = (this.kills[owner] ?? 0) + 1;
            const label = this.entitySims.get(attackerId)?.name ?? this.entityWorld.get(attackerId)?.name ?? attackerId;
            this.pushFeed(`🎯 ${label} destroyed ${sim.name}`);
            if (isPoly) {
              this.playWorldSfx('polygonBreak', hitX, hitZ, { pitch: 1.2 - (sim.level - 1) * 0.12 });
            } else {
              this.playWorldSfx('explosion', hitX, hitZ, { pitch: sim.kind === 'boss' ? 0.76 : 0.96 });
            }
          } else {
            this.publishHitClaim(target.key, this.effectiveSelfId(), this.playerName, dmg, shell.id);
          }
        }
        // Broadcast damage/death immediately (don't wait 100ms-2000ms).
        this.publishEntityNow(sim);
        return;
      }
      // Non-authority entity: optimistic local prediction (0ms HP drop & instant
      // shatter on predicted kill) + idempotent hit claim to the authority.
      const meta = this.entityWorld.get(target.entityId);
      if (meta && (owner === LOCAL_KEY || owner.startsWith('entity:'))) {
        const aiSim = owner.startsWith('entity:') ? this.entitySims.get(owner.slice('entity:'.length)) : undefined;
        const predRes = this.applyOptimisticEntityHit(target.entityId, meta, dmg, shell.id, {
          isLocalShooter: owner === LOCAL_KEY,
          shooterName: aiSim?.name ?? this.playerName,
          hitX,
          hitZ,
        });
        if (predRes.applied && !predRes.predictedKill) {
          if (isPoly) {
            this.playWorldSfx('polygonHit', hitX, hitZ, {
              pitch: 1.22 - ((target.polygonLevel ?? 1) - 1) * 0.12,
              intensity: owner === LOCAL_KEY ? 1.0 : 0.72,
            });
          } else {
            this.playWorldSfx('hit', hitX, hitZ, { intensity: shell.round === 'heavy' ? 1.2 : 0.9 });
          }
        }
      }
      return;
    }
    if (target.kind === 'remote') {
      // Victim-authoritative: claim only (local shooter or AI shooter).
      if (owner === LOCAL_KEY) this.award(1);
      if (owner === LOCAL_KEY || owner.startsWith('entity:')) {
        const aiSim = owner.startsWith('entity:') ? this.entitySims.get(owner.slice('entity:'.length)) : undefined;
        this.publishHitClaim(target.key, this.effectiveSelfId(), aiSim?.name ?? this.playerName, dmg, shell.id, kb.kbX, kb.kbZ);
      }
      this.playWorldSfx('hit', hitX, hitZ, { intensity: shell.round === 'heavy' ? 1.2 : 0.95 });
      this.vfxQueue.push({ type: 'impact', x: hitX, y: shell.y, z: hitZ, color: BURST_TANK_COLOR, energy: 1, isWall: false });
      return;
    }
    // local / dummy fighter target
    if (target.kind === 'local' && owner.startsWith('entity:')) {
      // Entity shells have no shooter machine to claim from; the victim
      // sim applies here directly (GameScene.handleImpact leg), shield-first.
      if (isSpawnProtected(this.spawnProtectedUntil || null, this.elapsed)) {
        this.playLocalSfx('shieldHit', { intensity: 0.75, pitch: 1.15 });
        this.vfxQueue.push({ type: 'shieldHit', x: hitX, y: shell.y, z: hitZ, intensity: 1 });
        return;
      }
      const shieldBefore = this.shield;
      const died = this.damageLocalFighter(dmg, { attackerId: owner, attackerName: 'Enemy', kind: 'entity' });
      if (shieldBefore > 0) {
        this.vfxQueue.push({ type: 'shieldHit', x: hitX, y: shell.y, z: hitZ, intensity: Math.min(1, shieldBefore / Math.max(1, dmg)) });
      }
      void died;
      return;
    }
    const died = this.applyHitToFighter(target.key, owner, dmg);
    if (target.key === LOCAL_KEY) {
      springKickInto(this.localJuice.squash, this.localJuice.squash, 4);
    } else if (died) {
      this.playWorldSfx('explosion', hitX, hitZ);
    } else {
      if (owner === LOCAL_KEY) this.award(1);
      this.playWorldSfx('hit', hitX, hitZ, { intensity: shell.round === 'heavy' ? 1.2 : 0.95 });
    }
    if (died && owner === LOCAL_KEY) {
      this.handleKillFighter(target.key);
    }
    this.vfxQueue.push({ type: 'impact', x: hitX, y: shell.y, z: hitZ, color: BURST_TANK_COLOR, energy: died ? 2.4 : 1, isWall: false });
  }

  // ------------------------------------------------------------------
  // Ram collisions
  // ------------------------------------------------------------------

  private processRamContacts(contacts: RamContactEvent[], approachVx: number, approachVz: number, remotes: RemoteSample[]): void {
    if (contacts.length === 0) return;
    const me = this.localFighter();
    if (!me?.alive) return;
    const approach = { x: approachVx, z: approachVz };
    const stats = this.stats();
    for (const contact of contacts) {
      let victimKey: string | null = null;
      let otherVel = { x: 0, z: 0 };
      let otherYaw = 0;
      let otherTurretYaw = 0;
      let color = '#c2571b';
      let scale = 1;
      let isPolygon = false;
      let polygonLevel: number | undefined;
      let bossVariant: SimWreck['bossVariant'] = undefined;
      let localSimTarget = false;
      let isDummy = false;
      let isEntity = false;
      if (contact.otherKind === 'remote') {
        const peerId = canonicalPeerId(contact.otherId);
        const sample = remotes.find((r) => canonicalPeerId(r.tank.peerId) === peerId);
        const pose = sample?.pose ?? this.remoteWorld.get(peerId)?.buffer.latest;
        if (!pose) continue;
        victimKey = peerId;
        otherVel = remoteVelocityFromPose(pose.hullYaw, pose.speed);
        otherYaw = pose.hullYaw;
        otherTurretYaw = pose.turretYaw ?? pose.hullYaw;
        color = sample?.tank.color ?? this.remoteWorld.get(peerId)?.color ?? color;
        scale = typeof pose.scale === 'number' && Number.isFinite(pose.scale) && pose.scale > 0 ? pose.scale : 1;
      } else if (contact.otherKind === 'entity') {
        const sim = this.entitySims.get(contact.otherId);
        const remoteMeta = sim ? undefined : this.entityWorld.get(contact.otherId);
        const meta = sim ?? remoteMeta;
        if (!meta) continue;
        const entityKind = sim ? sim.kind : remoteMeta!.entityKind;
        victimKey = entityVictimId(contact.otherId);
        isEntity = true;
        localSimTarget = sim !== undefined;
        otherVel = remoteVelocityFromPose(meta.hullYaw, meta.speed);
        otherYaw = meta.hullYaw;
        otherTurretYaw = meta.turretYaw ?? meta.hullYaw;
        scale = meta.scale;
        isPolygon = entityKind === 'polygon';
        polygonLevel = isPolygon ? meta.level : undefined;
        bossVariant = entityKind === 'boss'
          ? (isSiegeBossId(contact.otherId) ? 'boss-siege' : 'boss')
          : undefined;
        color = isPolygon
          ? ''
          : isSiegeBossId(contact.otherId)
            ? '#572b87'
            : entityKind === 'boss'
              ? '#8e2434'
              : '#c2571b';
      } else {
        const f = this.fighters[contact.otherId];
        if (!f) continue;
        victimKey = contact.otherId;
        isDummy = true;
        localSimTarget = true;
        otherTurretYaw = this.dummySims.get(contact.otherId)?.turretYaw ?? 0;
        color = f.color;
      }
      if (!victimKey || victimKey === this.effectiveSelfId()) continue;
      const normal = { x: contact.otherX - this.pose.x, z: contact.otherZ - this.pose.z };
      const approachSpeed = closingSpeed(approach, { x: 0, z: 0 }, normal);
      if (approachSpeed < 1) continue; // stationary victim must not mirror
      const closing = closingSpeed(approach, otherVel, normal);
      const now = this.elapsed;
      const claim = ramClaimForContact({ victimPeerId: victimKey, closingSpeed: closing }, now, this.ramLastClaim.get(victimKey));
      if (!claim) continue;
      for (const [id, at] of this.ramLastClaim) {
        if (now - at > 2) {
          this.ramLastClaim.delete(id);
          this.recentRams.delete(id);
        }
      }
      this.ramLastClaim.set(victimKey, now);
      const charged = shieldRamDamage(approachSpeed, closing, this.shield);
      const baseRamDamage = charged || claim.damage;
      const damage = Math.round(baseRamDamage * stats.bodyDamageMultiplier * this.shieldChargeRamMult);
      if (charged) this.shieldSplit(CHARGE_COST);
      const kb = computeRamKnockback(normal, closing);
      springKickInto(this.localJuice.squash, this.localJuice.squash, 4);
      this.applyLocalWheelImpactWorld(normal.x, normal.z, Math.min(1, closing / 16));
      if (isPolygon) {
        this.playLocalSfx('ramPolygon', {
          intensity: Math.min(1.3, 0.5 + closing / 15),
          pitch: 1.18 - ((polygonLevel ?? 1) - 1) * 0.11,
        });
      } else {
        this.playLocalSfx('ramTank', {
          intensity: Math.min(1.35, 0.58 + closing / 14),
          pitch: bossVariant ? 0.78 : 1,
        });
      }
      const attackerMass = tankMassFor(stats.tankScale, this.shieldChargeIntensity);
      const victimMass = isEntity
        ? entityMassFor(isPolygon ? 'polygon' : bossVariant ? 'boss' : 'ai', polygonLevel ?? 1, scale)
        : tankMassFor(scale, 0);
      const dyn = resolveDynamicRamImpulse({
        attackerVx: approachVx,
        attackerVz: approachVz,
        victimVx: otherVel.x,
        victimVz: otherVel.z,
        normalX: normal.x,
        normalZ: normal.z,
        attackerMass,
        victimMass,
        victimKind: isPolygon ? 'polygon' : bossVariant ? 'boss' : isEntity ? 'ai' : isDummy ? 'dummy' : 'remote',
        shieldCharge: this.shieldChargeIntensity,
      });
      const midX = (this.pose.x + contact.otherX) / 2;
      const midZ = (this.pose.z + contact.otherZ) / 2;
      this.pushBurst(midX, 0.85, midZ, charged ? '#00cfff' : '#ffb74d', charged ? 1.7 : 1, 'ram');
      this.vfxQueue.push({
        type: 'shieldRam',
        x: midX,
        y: 0.85,
        z: midZ,
        targetX: contact.otherX,
        targetZ: contact.otherZ,
        charged: charged > 0,
      });
      const simForWreck = isEntity && localSimTarget ? this.entitySims.get(contact.otherId) : undefined;
      const wreck: SimWreck = {
        id: this.wreckIdSeq++,
        start: now,
        x: contact.otherX,
        ...(simForWreck?.y3d !== undefined ? { y: simForWreck.y3d } : {}),
        z: contact.otherZ,
        vx: kb.x * 0.29,
        vz: kb.z * 0.29,
        yaw: otherYaw,
        turretYaw: otherTurretYaw,
        color,
        scale,
        kind: isPolygon ? 'polygon' : 'tank',
        polygonLevel,
        ...(bossVariant ? { bossVariant } : {}),
      };
      // --- resolve damage FIRST, then recoil (zero-slowdown kill) ---
      // Whether the ram kills decides the recoil: a destroyed target
      // launches away and the attacker keeps its full pre-impact
      // speed (no backward knockback, solver velocity restored,
      // victim collider removed NOW); a survivor keeps the normal
      // recoil impulse.
      let killed = false;
      let publishedClaim = false;
      if (isDummy && victimKey) {
        killed = this.applyHitToFighter(victimKey, LOCAL_KEY, damage);
        if (killed) this.handleKillFighter(victimKey);
      } else if (isEntity && localSimTarget && victimKey) {
        const sim = this.entitySims.get(contact.otherId);
        if (sim) {
          killed = damageEntity(sim, damage);
          if (killed) {
            if (sim.kind === 'polygon') this.physics.removeDynamicPolygon(sim.entityId);
            this.handleKillEntity(sim);
          }
          this.publishEntityNow(sim);
        }
      } else if (isEntity && victimKey) {
        // Non-authority entity ram: apply optimistic local damage/kill prediction
        // (0ms HP drop, instant shatter & kill XP, reliable idempotent retry).
        const meta = this.entityWorld.get(contact.otherId);
        if (meta) {
          const pred = this.applyOptimisticEntityHit(contact.otherId, meta, damage, this.shellIdSeq++, {
            isLocalShooter: true,
            hitX: contact.otherX,
            hitZ: contact.otherZ,
          });
          killed = pred.predictedKill;
          publishedClaim = pred.applied;
        }
        if (!killed) this.recentRams.set(victimKey, wreck);
      } else {
        // Remote player tank ram: predicted kill from the last known hp so
        // kills don't stall the tank; claim publishes victim-authoritatively.
        const knownHp = this.remoteWorld.get(victimKey)?.hp;
        killed = typeof knownHp === 'number' && Number.isFinite(knownHp) && knownHp > 0 && knownHp <= damage;
        this.recentRams.set(victimKey, wreck);
        if (this.net && this.localPeerId) {
          publishedClaim = true;
          this.net.publish({
            kind: 'ram',
            victim: victimKey,
            attacker: this.localPeerId,
            attackerName: this.playerName,
            damage,
            relativeSpeed: claim.relativeSpeed,
            seq: this.ramSeq++,
            t: nowMs(),
          });
        }
      }
      // Ramming objects (polygons, AI, bosses, dummies) also deals modest
      // self-contact damage to the attacker's own tank (shield absorbs first,
      // spawn protection still shields new respawns).
      if (!isSpawnProtected(this.spawnProtectedUntil || null, this.elapsed)) {
        const selfVictimKind: 'polygon' | 'ai' | 'boss' | 'remote' | 'dummy' =
          isPolygon ? 'polygon' : bossVariant ? 'boss' : isEntity ? 'ai' : isDummy ? 'dummy' : 'remote';
        const selfDmg = ramSelfDamageForTarget(
          selfVictimKind,
          polygonLevel ?? 1,
          closing,
          stats.bodyDamageMultiplier,
        );
        if (selfDmg > 0) {
          const curLocal = this.localFighter();
          if (curLocal?.alive) {
            const hpDmg = this.shieldSplit(selfDmg);
            if (hpDmg > 0) {
              const res = damageFighter(curLocal, hpDmg, now, RESPAWN_DELAY);
              if (res.state !== curLocal) {
                this.fighters[LOCAL_KEY] = res.state;
                if (res.died) {
                  this.localAliveChangedAt = now;
                  this.showNotice('💀 Destroyed — respawning…', true);
                  this.physics.parkLocalTank();
                }
                this.publishLocalStateNow();
              }
            }
            this.notifyHudNow();
          }
        }
      }
      if (killed) {
        // Zero slowdown: skip the backward knockback entirely, remove
        // the victim's kinematic collider synchronously, and restore
        // the full pre-impact approach velocity the solver ate.
        this.physics.removeKinematic(contact.otherId);
        this.physics.setLocalVelocity(approachVx, approachVz);
        this.pose.vx = approachVx;
        this.pose.vz = approachVz;
        this.pose.speed = Math.hypot(approachVx, approachVz);
        // Launch the victim's own wreck immediately on kill (and clear
        // recentRams so a later network confirm never double-launches).
        this.recentRams.delete(victimKey);
        this.launchWreck(wreck);
        void publishedClaim;
      } else {
        // Surviving target: dynamic Rapier3D polygons (both authority AND replica)
        // already exchanged real 3D momentum with our tank in the solver — add a
        // crisp 3D wedge hop & tumble torque on fast/charged rams without
        // overwriting tank vel, and forward an entityImpulse when non-authority.
        const sim = isEntity && localSimTarget ? this.entitySims.get(contact.otherId) : undefined;
        const isDynPoly = isPolygon && this.physics.hasDynamicPolygon(contact.otherId);
        if (isDynPoly) {
          const mass = polygonBodyMassFor(polygonLevel ?? 1);
          const nLen = Math.hypot(normal.x, normal.z);
          const nx = nLen > 1e-4 ? normal.x / nLen : Math.sin(this.pose.hullYaw);
          const nz = nLen > 1e-4 ? normal.z / nLen : Math.cos(this.pose.hullYaw);
          const kickStrength = Math.min(1.5, Math.max(0.35, (closing - 4) / 10) + this.shieldChargeIntensity * 0.7);
          const doWedge = closing >= 6.5 || this.shieldChargeIntensity > 0.2 || dyn.wedgedAirVy > 0.5;
          const upImp = doWedge ? (dyn.wedgedAirVy > 0.5 ? dyn.wedgedAirVy : 3.2 * kickStrength) * mass : 0;
          const fwdImp = doWedge ? Math.max(0, closing * 0.18 + this.shieldChargeIntensity * 3.5) * mass : 0;
          const tx = doWedge ? -nz * mass * 2.1 * kickStrength : 0;
          const ty = doWedge ? mass * (dyn.victimSpin * 0.35 || 1.2) : 0;
          const tz = doWedge ? nx * mass * 2.1 * kickStrength : 0;
          if (doWedge) {
            this.physics.applyDynamicPolygonImpulse(
              contact.otherId,
              nx * fwdImp,
              upImp,
              nz * fwdImp,
              tx,
              ty,
              tz,
            );
          }
          if (!localSimTarget) {
            // Non-authority player rammed a replica polygon: pause soft-spring
            // briefly for 0 ms feel and forward the real impulse to authority.
            this.physics.suppressDynamicPolygonSync(contact.otherId, 0.32);
            const shoveImp = Math.max(fwdImp, Math.min(16, closing * 0.85) * mass);
            this.publishEntityImpulse(contact.otherId, nx * shoveImp, upImp, nz * shoveImp, tx, ty, tz);
          }
        } else {
          if (sim?.alive) {
            applyEntityImpulse(sim, dyn.victimPushVx, dyn.victimPushVz, dyn.victimSpin, dyn.wedgedAirVy, dyn.wedgedTilt);
          }
          if (!charged) {
            this.physics.setLocalVelocity(dyn.attackerNextVx, dyn.attackerNextVz);
            this.pose.vx = dyn.attackerNextVx;
            this.pose.vz = dyn.attackerNextVz;
            this.pose.speed = Math.hypot(dyn.attackerNextVx, dyn.attackerNextVz);
          }
        }
      }
    }
  }

  /** Forward gentle continuous bulldozing impulses when the local player
   *  pushes a non-authority (replica) polygon so the authority peer mirrors
   *  the shove smoothly in P2P (~8 Hz throttled, zero idle traffic). */
  private syncReplicaPolygonPushes(): void {
    if (!this.net || !this.localPeerId || this.replicaPolyPoses.size === 0) return;
    if (!this.localFighter()?.alive || this.pose.speed < 1.2) return;
    const tankScale = this.stats().tankScale;
    const tankReach = (Math.max(BODY_WIDTH, BODY_DEPTH) / 2 + TANK_COLLIDER_HALF_WIDTH_PAD) * tankScale + 1.5;
    for (const [entityId, rep] of this.replicaPolyPoses) {
      const meta = this.entityWorld.get(entityId);
      if (!meta || !meta.alive || meta.entityKind !== 'polygon') continue;
      const dx = rep.x - this.pose.x;
      const dz = rep.z - this.pose.z;
      const dist = Math.hypot(dx, dz);
      if (dist > tankReach * meta.scale || dist < 1e-4) continue;
      // Check if our tank is moving toward this polygon and imparting velocity beyond authority's latest.
      const nx = dx / dist;
      const nz = dz / dist;
      const toward = this.pose.vx * nx + this.pose.vz * nz;
      if (toward < 1.5) continue;
      const lastSent = this.replicaPushLastSent.get(entityId) ?? -Infinity;
      if (this.elapsed - lastSent < 0.125) continue;
      const dvx = rep.vx - (meta.vx ?? 0);
      const dvz = rep.vz - (meta.vz ?? 0);
      if (Math.hypot(dvx, dvz) < 0.8) continue;
      this.replicaPushLastSent.set(entityId, this.elapsed);
      this.physics.suppressDynamicPolygonSync(entityId, 0.22);
      const mass = polygonBodyMassFor(meta.level);
      this.publishEntityImpulse(entityId, dvx * mass * 0.65, 0, dvz * mass * 0.65);
    }
  }

  // ------------------------------------------------------------------
  // Respawn
  // ------------------------------------------------------------------

  private respawnFighter(key: string): void {
    const cur = this.fighters[key];
    if (!cur?.alive && cur?.respawnAt !== null && cur?.respawnAt !== undefined && this.elapsed >= cur.respawnAt) {
      // claim below via the shared path
    } else if (cur?.alive || !cur?.respawnAt) {
      return;
    }
    if (key === LOCAL_KEY) {
      let sx = SPAWN_POSITION[0];
      let sz = SPAWN_POSITION[2];
      const others = this.lastRemoteSample.map(({ tank, pose }) => {
        const p = tank.buffer.latest ?? pose;
        return { peerId: tank.peerId, x: p.x, z: p.z };
      });
      if (others.length > 0) {
        const spot = pickSafeVicinitySpawn({
          players: others,
          selfPeerId: this.localPeerId,
          salt: ++this.respawnSalt,
          destroyedWallIds: this.destroyedWalls,
        });
        sx = spot.x;
        sz = spot.z;
      }
      this.localRespawnPos = [sx, SPAWN_POSITION[1], sz];
      const yaw = spawnClearHeading({ x: sx, z: sz }, this.walls).yaw;
      this.eco = resetUpgradesOnDeath(this.eco);
      const respawnMaxHp = this.stats().maxHp;
      this.fighters[LOCAL_KEY] = { ...cur, hp: respawnMaxHp, alive: true, respawnAt: null };
      this.localAliveChangedAt = this.elapsed;
      this.shield = 0;
      this.shieldRegenBlockedUntil = 0;
      this.hpRegenAcc = 0;
      this.physics.setLocalTankScale(this.stats().tankScale);
      this.physics.teleportLocalTank(sx, sz, yaw);
      this.turretYaw = yaw;
      this.pose = { x: sx, y: TANK_GROUND_Y * this.stats().tankScale, z: sz, hullYaw: yaw, vx: 0, vz: 0, speed: 0, moving: false };
      this.resyncLocalJuice();
      this.threadAnchor = null;
      this.activateSpawnProtection();
      this.publishLocalStateNow();
      this.notifyHudNow();
      return;
    }
    this.fighters[key] = { ...cur, hp: MAX_HP, alive: true, respawnAt: null };
    if (key !== LOCAL_KEY) this.markAliveChanged(key);
  }

  private checkRespawns(): void {
    for (const f of Object.values(this.fighters)) {
      if (!f.alive && f.respawnAt !== null && this.elapsed >= f.respawnAt) {
        this.respawnFighter(f.key);
      }
    }
  }

  // ------------------------------------------------------------------
  // Teleport (diagnostics / staging)
  // ------------------------------------------------------------------

  teleportLocal(x: number, z: number, yaw?: number): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
    const pose = this.physics.getLocalPose();
    const targetYaw = yaw !== undefined && Number.isFinite(yaw) ? yaw : pose.hullYaw;
    this.physics.teleportLocalTank(x, z, targetYaw);
    if (yaw !== undefined && Number.isFinite(yaw)) this.turretYaw = targetYaw;
    this.pose = { x, y: TANK_GROUND_Y * this.stats().tankScale, z, hullYaw: targetYaw, vx: 0, vz: 0, speed: 0, moving: false };
    this.localRespawnPos = [x, SPAWN_POSITION[1], z];
    this.resyncLocalJuice();
    this.threadAnchor = null;
    this.publishLocalStateNow();
    return true;
  }

  private resyncLocalJuice(): void {
    const j = this.localJuice;
    j.pitch.x = 0;
    j.pitch.v = 0;
    j.roll.x = 0;
    j.roll.v = 0;
    j.bob.x = 0;
    j.bob.v = 0;
    j.wheelAngleLeft = 0;
    j.wheelAngleRight = 0;
    for (let i = 0; i < j.wheelAngles.length; i++) j.wheelAngles[i] = 0;
    j.prevVx = 0;
    resetSuspensionState(this.suspension);
    this.resetShieldCharge();
    this.lastAngVel = 0;
    j.prevVz = 0;
    j.prevYaw = null;
    j.seeded = false;
    j.resync = true;
  }

  // ------------------------------------------------------------------
  // Juice stepping (pure helpers, Tank.tsx / RemoteTanks.tsx parity)
  // ------------------------------------------------------------------

  private stepLocalJuice(dt: number): void {
    const j = this.localJuice;
    const vel = this.pose;
    const vx = vel.vx;
    const vz = vel.vz;
    const yawNow = vel.hullYaw;
    if (j.resync) {
      j.resync = false;
      j.pitch.x = 0;
      j.pitch.v = 0;
      j.roll.x = 0;
      j.roll.v = 0;
      j.bob.x = 0;
      j.bob.v = 0;
      j.wheelAngleLeft = 0;
      j.wheelAngleRight = 0;
      for (let i = 0; i < j.wheelAngles.length; i++) j.wheelAngles[i] = 0;
      j.prevVx = vx;
      j.prevVz = vz;
      j.prevYaw = null;
      j.seeded = false;
    }
    if (j.seeded && vx * vx + vz * vz > 625) {
      j.prevVx = vx;
      j.prevVz = vz;
      j.prevYaw = yawNow;
    }
    if (!j.seeded) {
      j.prevVx = vx;
      j.prevVz = vz;
      j.prevYaw = yawNow;
      j.seeded = true;
    }
    const alive = this.localFighter()?.alive === true;
    let fwdSpeed = 0;
    let yawRate = 0;
    if (!alive || dt <= 0) {
      j.tgt.pitch = 0;
      j.tgt.roll = 0;
      j.tgt.bob = 0;
    } else {
      hullAccelInto(j.acc, j.prevVx, j.prevVz, vx, vz, yawNow, dt);
      fwdSpeed = vx * Math.sin(yawNow) + vz * Math.cos(yawNow);
      const dYaw = angleDelta(j.prevYaw ?? yawNow, yawNow);
      yawRate = dt > 0 ? dYaw / dt : 0;
      springTargetsInto(j.tgt, j.acc.fwdAcc, j.acc.latAcc, Math.hypot(vx, vz));
    }
    j.prevVx = vx;
    j.prevVz = vz;
    j.prevYaw = yawNow;
    const steps = Math.max(1, Math.ceil(dt * 60));
    const step = dt > 0 ? dt / steps : 0;
    if (step > 0) {
      for (let i = 0; i < steps; i++) {
        springStepInto(j.pitch, j.pitch, j.tgt.pitch, step);
        springStepInto(j.roll, j.roll, j.tgt.roll, step);
        springStepInto(j.bob, j.bob, j.tgt.bob, step);
        springStepInto(j.recoil, j.recoil, 0, step, 140, 0.3);
        springStepInto(j.squash, j.squash, 0, step, 120, 0.4);
      }
    }
    stepSuspension(
      this.suspension,
      {
        forwardAccel: alive ? j.acc.fwdAcc : 0,
        lateralAccel: alive ? j.acc.latAcc : 0,
        speed: alive ? Math.hypot(vx, vz) : 0,
        angVel: alive ? this.lastAngVel : 0,
        shieldCharge: alive ? this.shieldChargeIntensity : 0,
        scale: this.stats().tankScale,
      },
      dt,
    );
    const handbrakeHeld = alive && this.keys[' '] === true;
    if (handbrakeHeld) {
      // Spacebar handbrake locks the road wheels & continuous tracks completely while the hull drifts/skids.
      j.trk.left = 0;
      j.trk.right = 0;
    } else {
      wheelTrackSpeeds(j.trk, fwdSpeed, yawRate);
      j.wheelAngleLeft = wheelTrackAngleStep(j.wheelAngleLeft, j.trk.left, dt);
      j.wheelAngleRight = wheelTrackAngleStep(j.wheelAngleRight, j.trk.right, dt);
      for (let wi = 0; wi < j.wheelAngles.length; wi++) {
        const sideIdx = wi < WHEEL_ZS.length ? wi : wi - WHEEL_ZS.length;
        const speed = wi < WHEEL_ZS.length ? j.trk.left : j.trk.right;
        j.wheelAngles[wi] = wheelTrackAngleStep(j.wheelAngles[wi], speed, dt, sideIdx);
      }
    }
  }

  private remoteJuiceFor(peerId: string): JuiceSim & { prevX: number | null; prevZ: number | null; speedEma: number; recoilPrevYaw: number | null; lastRecoilAt: number | null } {
    let j = this.remoteJuice.get(peerId);
    if (!j) {
      j = { ...makeJuice(), prevX: null, prevZ: null, speedEma: 0, recoilPrevYaw: null, lastRecoilAt: null };
      this.remoteJuice.set(peerId, j);
    }
    return j;
  }

  private stepRemoteJuice(peerId: string, pose: PoseSnapshot, dt: number): void {
    const j = this.remoteJuiceFor(peerId);
    const prevX = j.prevX;
    const prevZ = j.prevZ;
    if (prevX !== null && prevZ !== null && dt > 0) {
      const inst = Math.hypot(pose.x - prevX, pose.z - prevZ) / dt;
      j.speedEma = nameTagSpeedEmaStep(j.speedEma, inst, dt);
    }
    j.prevX = pose.x;
    j.prevZ = pose.z;
    this.remoteMoving.set(peerId, pose.alive && j.speedEma > NAME_TAG_MOVING_SPEED_UPS);
    if (!pose.alive || dt <= 0) {
      j.tgt.pitch = 0;
      j.tgt.roll = 0;
      j.tgt.bob = 0;
      return;
    }
    if (!j.seeded) {
      j.prevVx = 0;
      j.prevVz = 0;
      j.seeded = true;
    }
    if (j.recoilPrevYaw !== null) {
      const dYaw = Math.abs(angleDelta(j.recoilPrevYaw, pose.turretYaw));
      if (dYaw > 0.35 && (j.lastRecoilAt === null || this.elapsed - j.lastRecoilAt > 0.1)) {
        j.lastRecoilAt = this.elapsed;
        springKickInto(j.recoil, j.recoil, 6);
      }
    }
    j.recoilPrevYaw = pose.turretYaw;
    const vx = prevX !== null && dt > 0 ? (pose.x - (prevX as number)) / dt : 0;
    const vz = prevZ !== null && dt > 0 ? (pose.z - (prevZ as number)) / dt : 0;
    hullAccelInto(j.acc, j.prevVx, j.prevVz, vx, vz, pose.hullYaw, dt);
    springTargetsInto(j.tgt, j.acc.fwdAcc, j.acc.latAcc, Math.hypot(vx, vz));
    springStepInto(j.pitch, j.pitch, j.tgt.pitch, dt);
    springStepInto(j.roll, j.roll, j.tgt.roll, dt);
    springStepInto(j.bob, j.bob, j.tgt.bob, dt);
    springStepInto(j.recoil, j.recoil, 0, dt, 140, 0.3);
    j.prevVx = vx;
    j.prevVz = vz;
    const fwdSpeed = vx * Math.sin(pose.hullYaw) + vz * Math.cos(pose.hullYaw);
    const yawRate = j.prevYaw !== null && dt > 0 ? angleDelta(j.prevYaw, pose.hullYaw) / dt : 0;
    j.prevYaw = pose.hullYaw;
    wheelTrackSpeeds(j.trk, fwdSpeed, yawRate);
    j.wheelAngleLeft = wheelTrackAngleStep(j.wheelAngleLeft, j.trk.left, dt);
    j.wheelAngleRight = wheelTrackAngleStep(j.wheelAngleRight, j.trk.right, dt);
    for (let wi = 0; wi < j.wheelAngles.length; wi++) {
      const sideIdx = wi < WHEEL_ZS.length ? wi : wi - WHEEL_ZS.length;
      const speed = wi < WHEEL_ZS.length ? j.trk.left : j.trk.right;
      j.wheelAngles[wi] = wheelTrackAngleStep(j.wheelAngles[wi], speed, dt, sideIdx);
    }
  }

  // ------------------------------------------------------------------
  // Turret aiming
  // ------------------------------------------------------------------

  private stepTurretAim(dt: number, aimGroundPoint: { x: number; z: number } | null, hullYawDelta = 0): void {
    if (dt <= 0) return;
    // The turret ring is physically mounted to the hull: any hull rotation
    // carries the turret with it first, then the turret motor slews relative
    // to the hull (compounding speed when turning the same way, slowing when
    // turning opposite to the hull).
    if (hullYawDelta !== 0 && Number.isFinite(hullYawDelta)) {
      this.turretYaw = wrapAngle(this.turretYaw + hullYawDelta);
    }
    const aimMag = Math.hypot(touchInput.aim.x || 0, touchInput.aim.y || 0);
    const source = decideTurretAim({
      aimActive: touchInput.aim.active,
      aimMagnitude: aimMag,
      touchUsed: touchInput.aimTouched === true,
      mouseMovedSinceTouch: touchInput.mouseMovedSinceTouch === true,
    });
    const slew = (targetYaw: number) => {
      const maxStep = TURRET_ROTATE_SPEED * this.stats().turretMultiplier * dt;
      const delta = angleDelta(this.turretYaw, targetYaw);
      this.turretYaw = wrapAngle(this.turretYaw + clampStep(delta, -maxStep, maxStep));
    };
    if (source === 'touch') {
      touchInput.aimTouched = true;
      touchInput.mouseMovedSinceTouch = false;
      const dir = touchAimDirection({ x: touchInput.aim.x, y: touchInput.aim.y / viewElevationSin });
      if (dir) {
        this.heldAimDir = dir;
        slew(Math.atan2(dir.x, dir.z));
      }
      return;
    }
    if (source === 'hold') {
      if (this.heldAimDir) slew(Math.atan2(this.heldAimDir.x, this.heldAimDir.z));
      return;
    }
    if (aimGroundPoint && Number.isFinite(aimGroundPoint.x) && Number.isFinite(aimGroundPoint.z)) {
      const dx = aimGroundPoint.x - this.pose.x;
      const dz = aimGroundPoint.z - this.pose.z;
      if (dx * dx + dz * dz > 1e-9) slew(Math.atan2(dx, dz));
    }
  }

  // ------------------------------------------------------------------
  // Entities (authority sim + consensus + throttled publishing)
  // ------------------------------------------------------------------

  private stepEntities(dt: number): void {
    if (!this.joinGate.unlocked) return;
    const selfId = canonicalPeerId(this.effectiveSelfId());
    const nowWall = nowMs();
    const combatPlayers: { peerId: string; x: number; z: number }[] = [];
    // Authority roster ALWAYS includes the watching local client (even
    // while respawning) plus only FRESHLY heard remote peers, so a
    // disconnecting/silent peer hands off polygons & AI seamlessly
    // without anything ever disappearing.
    const authorityPlayers: { peerId: string; x: number; z: number }[] = [
      { peerId: selfId, x: this.pose.x, z: this.pose.z },
    ];
    const me = this.localFighter();
    if (me?.alive) combatPlayers.push({ peerId: selfId, x: this.pose.x, z: this.pose.z });
    for (const { tank, pose } of this.lastRemoteSample) {
      const peerId = canonicalPeerId(tank.peerId);
      const silentMs = nowWall - tank.lastSeenMs;
      if (pose.alive && Number.isFinite(silentMs) && silentMs <= 6_000) {
        combatPlayers.push({ peerId, x: pose.x, z: pose.z });
      }
      if (Number.isFinite(silentMs) && silentMs <= ENTITY_AUTHORITY_LIVENESS_MS) {
        authorityPlayers.push({ peerId, x: pose.x, z: pose.z });
      }
    }
    const [cx, cz] = chunkOfWorld(this.pose.x, this.pose.z);
    // Process any delayed post-join entity flushes once newly grafted peers settle.
    if (this.pendingEntityFlush.size > 0) {
      for (const [peerKey, req] of [...this.pendingEntityFlush.entries()]) {
        if (this.elapsed >= req.at) {
          this.pendingEntityFlush.delete(peerKey);
          this.flushOwnedEntitiesNear(req.x, req.z, 160);
        }
      }
    }
    // Fixed clock-free epoch (0): tab uptime differed by join time across
    // peers, causing 50% committee split-brain!
    const epoch = ENTITY_COMMITTEE_EPOCH;
    const specs = [...entityAnchors()];
    const specIds = new Set<string>(specs.map((a) => a.entityId));
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (const a of chunkEntities(cx + dx, cz + dz)) {
          if (!specIds.has(a.entityId)) {
            specIds.add(a.entityId);
            specs.push(a);
          }
        }
      }
    }
    // Include any polygon/entity pushed across a chunk boundary into our
    // vicinity (within 80u) so its committee, physics, and shooting never break!
    for (const e of this.entityWorld.list()) {
      if (specIds.has(e.entityId)) continue;
      if (Math.hypot(e.x - this.pose.x, e.z - this.pose.z) <= 80) {
        specIds.add(e.entityId);
        specs.push({ entityId: e.entityId, kind: e.entityKind, x: e.x, z: e.z, level: e.level });
      }
    }
    for (const sim of this.entitySims.values()) {
      if (specIds.has(sim.entityId)) continue;
      const leased = (this.entityTakeoverUntil.get(sim.entityId) ?? -Infinity) > this.elapsed;
      if (leased || Math.hypot(sim.x - this.pose.x, sim.z - this.pose.z) <= 85) {
        specIds.add(sim.entityId);
        specs.push({ entityId: sim.entityId, kind: sim.kind, x: sim.anchorX, z: sim.anchorZ, level: sim.level });
      }
    }
    const otherEntities: { peerId: string; x: number; z: number }[] = [];
    for (const e of this.entityWorld.list()) {
      if (e.alive && e.entityKind !== 'polygon') {
        const liveSim = this.entitySims.get(e.entityId);
        otherEntities.push({ peerId: e.entityId, x: liveSim ? liveSim.x : e.x, z: liveSim ? liveSim.z : e.z });
      }
    }
    for (const sim of this.entitySims.values()) {
      if (sim.alive && sim.kind !== 'polygon' && !otherEntities.some((o) => o.peerId === sim.entityId)) {
        otherEntities.push({ peerId: sim.entityId, x: sim.x, z: sim.z });
      }
    }
    const seenSpec = new Set<string>();
    for (const anchor of specs) {
      if (seenSpec.has(anchor.entityId)) continue;
      seenSpec.add(anchor.entityId);
      const maxAuthRange = anchor.kind === 'polygon' ? 68 : 120;
      const maxAuthRangeSq = maxAuthRange * maxAuthRange;
      const entChunk = parseChunkEntityCoords(anchor.entityId);
      const liveKnown = this.entitySims.get(anchor.entityId) ?? this.entityWorld.get(anchor.entityId);
      const refX = liveKnown ? liveKnown.x : anchor.x;
      const refZ = liveKnown ? liveKnown.z : anchor.z;
      const nearbyAuth = authorityPlayers.filter((p) => {
        // A remote peer can ONLY be elected primary for a chunk entity if that
        // peer actually has the chunk loaded in its 3x3 window (prevents electing
        // a peer 2 chunks away who never simulates it and drops all hits!).
        if (entChunk) {
          const [pcx, pcz] = chunkOfWorld(p.x, p.z);
          if (Math.abs(pcx - entChunk[0]) > 1 || Math.abs(pcz - entChunk[1]) > 1) return false;
        }
        const adx = p.x - refX;
        const adz = p.z - refZ;
        const bdx = p.x - anchor.x;
        const bdz = p.z - anchor.z;
        return adx * adx + adz * adz <= maxAuthRangeSq || bdx * bdx + bdz * bdz <= maxAuthRangeSq;
      });
      // For far-away global anchors with NO live player within range, skip
      // electing/simulating them (prevents distant players fighting over or
      // broadcasting entities 600u away from everyone).
      const selfDistSq = Math.min(
        (this.pose.x - refX) ** 2 + (this.pose.z - refZ) ** 2,
        (this.pose.x - anchor.x) ** 2 + (this.pose.z - anchor.z) ** 2,
      );
      if (nearbyAuth.length === 0 && selfDistSq > maxAuthRangeSq) {
        this.entitySims.delete(anchor.entityId);
        this.committees.delete(anchor.entityId);
        this.chunkEntityWatchedSince.delete(anchor.entityId);
        continue;
      }
      const eligiblePlayers = nearbyAuth.length > 0 ? nearbyAuth : authorityPlayers;
      // Do not exclude peers via untrustedSet during live gameplay (lag/packet
      // loss must never permanently split committees between honest clients).
      const committee = electEntityCommittee(anchor.entityId, anchor, eligiblePlayers, epoch);
      this.committees.set(anchor.entityId, committee);
      const leaseUntil = this.entityTakeoverUntil.get(anchor.entityId) ?? -Infinity;
      const hasActiveLease = leaseUntil > this.elapsed;
      if (!hasActiveLease && leaseUntil !== -Infinity) {
        this.entityTakeoverUntil.delete(anchor.entityId);
      }
      if (committee.primary !== selfId && !hasActiveLease) {
        this.entitySims.delete(anchor.entityId);
        // Hydration safety net: if we are near a deterministic chunk entity and
        // have NOT received ANY snapshot from its nominal primary after 1.8s
        // (packet lost / primary silent), adopt locally with a 10s lease so no
        // polygon stays invisible to one player!
        const known = this.entityWorld.get(anchor.entityId);
        if (!known && selfDistSq <= maxAuthRangeSq) {
          const watchedSince = this.chunkEntityWatchedSince.get(anchor.entityId);
          if (watchedSince === undefined) {
            this.chunkEntityWatchedSince.set(anchor.entityId, this.elapsed);
          } else if (this.elapsed - watchedSince >= 1.8) {
            const hydrated = this.adoptEntityLocally(anchor.entityId, 10, anchor);
            this.chunkEntityWatchedSince.delete(anchor.entityId);
            if (hydrated) this.publishEntityNow(hydrated);
          }
        } else {
          this.chunkEntityWatchedSince.delete(anchor.entityId);
        }
        continue;
      }
      this.chunkEntityWatchedSince.delete(anchor.entityId);
      let sim = this.entitySims.get(anchor.entityId);
      if (!sim) {
        const seen = this.entityWorld.get(anchor.entityId);
        const liveDyn = (seen?.entityKind ?? anchor.kind) === 'polygon' ? this.physics.getDynamicPolygonPose(anchor.entityId) : null;
        sim = seen
          ? {
              entityId: seen.entityId,
              kind: seen.entityKind,
              name: seen.name,
              x: liveDyn ? liveDyn.x : seen.x,
              z: liveDyn ? liveDyn.z : seen.z,
              hullYaw: seen.hullYaw,
              turretYaw: seen.turretYaw,
              speed: liveDyn ? Math.hypot(liveDyn.vx, liveDyn.vz) : seen.speed,
              hp: seen.hp,
              maxHp: seen.maxHp,
              alive: seen.alive,
              level: seen.level,
              scale: seen.scale,
              value: seen.value,
              seq: this.nextEntitySeq(anchor.entityId, seen.seq + 1),
              respawnInS: seen.alive ? 0 : seen.entityKind === 'boss' ? 45 : seen.entityKind === 'ai' ? 12 : 8,
              wanderX: liveDyn ? liveDyn.x : seen.x,
              wanderZ: liveDyn ? liveDyn.z : seen.z,
              anchorX: anchor.x,
              anchorZ: anchor.z,
              fireInS: 1.5,
              ...(liveDyn
                ? {
                    physicsDriven: true,
                    y3d: liveDyn.y,
                    vx3d: liveDyn.vx,
                    vy3d: liveDyn.vy,
                    vz3d: liveDyn.vz,
                    qx: liveDyn.qx,
                    qy: liveDyn.qy,
                    qz: liveDyn.qz,
                    qw: liveDyn.qw,
                  }
                : {}),
            }
          : {
              ...initialEntityState(anchor),
              seq: this.nextEntitySeq(anchor.entityId, 1),
            };
        this.entitySims.set(anchor.entityId, sim);
        this.entitySimBornAt.set(anchor.entityId, this.elapsed);
        if (!seen && this.remoteWorld.size === 0) {
          this.soloEntitySims.add(anchor.entityId);
        }
        if (liveDyn) {
          const halfH = polygonTierHalfHeight(sim.level, sim.scale);
          this.lastPhysPolyPos.set(anchor.entityId, { x: liveDyn.x, y: Math.max(0, liveDyn.y - halfH), z: liveDyn.z });
          this.replicaPolyPoses.delete(anchor.entityId);
        }
        // Immediately publish newly adopted/created sim so nearby peers converge fast.
        this.publishEntityNow(sim);
      }
      const wasAlive = sim.alive;
      const prevX = sim.x;
      const prevZ = sim.z;
      const walls = this.wallsForEntity(sim.x, sim.z);
      let firedBossCharge = false;
      stepEntityDeterministic(sim, dt, combatPlayers, {
        walls,
        otherEntities,
        onFire: (from, dir) => {
          const sx = sim?.x ?? from.x;
          const sz = sim?.z ?? from.z;
          const muzzleDist = Math.hypot(from.x - sx, from.z - sz);
          const muzzle = muzzleDist > 0.25
            ? this.clampedMuzzlePoint(sx, sz, dir.x, dir.z, muzzleDist, from.y)
            : { x: from.x, z: from.z, blocked: false };
          const shell: SimShell = {
            id: this.shellIdSeq++,
            x: muzzle.x,
            y: from.y,
            z: muzzle.z,
            originX: sx,
            originZ: sz,
            dirX: dir.x,
            dirZ: dir.z,
            speed: SHELL_SPEED,
            life: SHELL_LIFE,
            maxLife: SHELL_LIFE,
            owner: entityVictimId(sim?.entityId ?? anchor.entityId),
            round: sim && isSiegeBossId(sim.entityId) ? 'siege' : 'hostile',
          };
          this.shells.push(shell);
          this.playWorldSfx('remoteFire', muzzle.x, muzzle.z, { pitch: sim?.kind === 'boss' ? 0.76 : 0.96 });
          springKickInto(this.localJuice.recoil, this.localJuice.recoil, 0);
          if (sim && sim.kind === 'boss' && !firedBossCharge) {
            firedBossCharge = true;
            this.vfxQueue.push({ type: 'bossCharge', x: sim.x, y: from.y, z: sim.z, turretYaw: sim.turretYaw, entityId: sim.entityId });
          }
          if (this.net && this.localPeerId) {
            this.net.publish({
              kind: 'fire',
              peerId: this.localPeerId,
              name: sim?.name ?? 'Enemy',
              seq: shell.id,
              t: nowMs(),
              from: { x: muzzle.x, y: from.y, z: muzzle.z },
              dir: { x: dir.x, y: 0, z: dir.z },
            });
          }
        },
      });
      // Optional peer-witness check (logged/tracked, never drops locally):
      // our own authority step must never clip a wall we synced. Gated to
      // witness range: beyond ~72u our streamed walls are not loaded,
      // so a verdict there would be meaningless (audit #2).
      if (committee.witnesses.includes(selfId) || committee.committee.length > 0) {
        const wdx = sim.x - this.pose.x;
        const wdz = sim.z - this.pose.z;
        if (wdx * wdx + wdz * wdz <= WITNESS_RANGE_SQ) {
          const halfW = (BODY_WIDTH / 2 + TANK_COLLIDER_HALF_WIDTH_PAD) * sim.scale;
          const halfD = (BODY_DEPTH / 2) * sim.scale;
          const verdict = this.physics.verifyPeerMove(prevX, prevZ, sim.x, sim.z, halfW, halfD, sim.hullYaw);
          if (verdict.clipped) this.witnessClips++;
        }
      }
      if (wasAlive !== sim.alive) {
        if (!wasAlive && sim.alive) this.entityLastRespawnAt.set(sim.entityId, this.elapsed);
        // Immediate publish on death OR respawn so all peers agree instantly!
        this.publishEntityNow(sim);
        if (wasAlive && !sim.alive && this.net && this.localPeerId) {
          const stateHash = hashEntityState({ entityId: sim.entityId, tick: sim.seq, x: sim.x, z: sim.z, hp: sim.hp, maxHp: sim.maxHp, alive: sim.alive });
          this.net.publish({ kind: 'entityAttest', peerId: this.localPeerId, entityId: sim.entityId, epoch, tick: sim.seq, event: 'kill', stateHash, seq: this.seq++, t: nowMs() });
        }
      }
    }
    for (const id of [...this.entitySims.keys()]) {
      if (!seenSpec.has(id)) {
        const leased = (this.entityTakeoverUntil.get(id) ?? -Infinity) > this.elapsed;
        const sim = this.entitySims.get(id);
        const nearSelf = sim ? Math.hypot(sim.x - this.pose.x, sim.z - this.pose.z) <= 85 : false;
        if (!leased && !nearSelf) {
          this.entitySims.delete(id);
          this.entityTakeoverUntil.delete(id);
          this.entitySimBornAt.delete(id);
          this.soloEntitySims.delete(id);
        }
      }
    }
    if (this.entitySims.size > 1) {
      const kinematicEntities = [...this.entitySims.values()].filter((s) => !s.physicsDriven);
      if (kinematicEntities.length > 1) resolvePolygonCollisions(kinematicEntities, this.walls);
    }
    for (const id of [...this.committees.keys()]) {
      if (!seenSpec.has(id)) this.committees.delete(id);
    }
    for (const id of [...this.chunkEntityWatchedSince.keys()]) {
      if (!seenSpec.has(id)) this.chunkEntityWatchedSince.delete(id);
    }
    this.stepEntityPredictions();
    this.entityPublishAcc += dt;
    if (this.entityPublishAcc >= ENTITY_PUBLISH_INTERVAL_S) {
      this.entityPublishAcc = 0;
      this.entityWorld.prune(20_000, seenSpec);
      const nowPub = nowMs();
      const hasRemotePeers = (this.netStatus.playerPeers ?? 0) > 0 || this.remoteWorld.size > 0;
      for (const id of [...this.entityLastNetPub.keys()]) {
        if (!this.entitySims.has(id)) this.entityLastNetPub.delete(id);
      }
      for (const sim of this.entitySims.values()) {
        const prev = this.entityLastNetPub.get(sim.entityId);
        const stateFlipped = !prev || prev.hp !== sim.hp || prev.alive !== sim.alive;
        let nearRemote = false;
        const pubRange = sim.kind === 'polygon' ? 140 : 200;
        const pubRangeSq = pubRange * pubRange;
        if (authorityPlayers.length > 1) {
          for (let pi = 1; pi < authorityPlayers.length; pi++) {
            const ddx = authorityPlayers[pi].x - sim.x;
            const ddz = authorityPlayers[pi].z - sim.z;
            if (ddx * ddx + ddz * ddz <= pubRangeSq) {
              nearRemote = true;
              break;
            }
          }
        } else {
          nearRemote = true;
        }
        const movedSincePub = prev ? Math.hypot(sim.x - prev.x, sim.z - prev.z) : 999;
        const polyActive = sim.kind === 'polygon' && (sim.speed > 1.2 || (sim.airY ?? 0) > 0.35 || movedSincePub > 0.65);
        const intervalS = (sim.kind === 'polygon'
          ? (polyActive ? 150 : 1200)
          : nearRemote
            ? 200
            : 1500) / 1000;
        const shouldNetPub = this.net && hasRemotePeers && this.localPeerId && (stateFlipped || (nearRemote && this.elapsed - (prev?.at ?? -Infinity) >= intervalS));
        if (shouldNetPub) {
          this.publishEntityNow(sim);
        } else {
          // Keep local entityWorld up to date without burning Lamport seq unnecessarily.
          const has3dKin = sim.kind === 'polygon' && sim.physicsDriven && sim.y3d !== undefined;
          this.entityWorld.applyEntity({
            kind: 'entity',
            peerId: this.effectiveSelfId(),
            entityId: sim.entityId,
            entityKind: sim.kind,
            name: sim.name,
            seq: Math.max(sim.seq, (this.entityWorld.get(sim.entityId)?.seq ?? 0) + 1),
            t: nowPub,
            x: sim.x,
            z: sim.z,
            hullYaw: sim.hullYaw,
            turretYaw: sim.turretYaw,
            speed: sim.speed,
            hp: sim.hp,
            maxHp: sim.maxHp,
            alive: sim.alive,
            level: sim.level,
            scale: sim.scale,
            value: sim.value,
            ...(has3dKin
              ? {
                  y: sim.y3d,
                  vx: sim.vx3d ?? 0,
                  vy: sim.vy3d ?? 0,
                  vz: sim.vz3d ?? 0,
                }
              : {}),
          });
        }
      }
    }
  }

  // ------------------------------------------------------------------
  // Networking: publish + remote message handling
  // ------------------------------------------------------------------

  private publishLocalStateNow(opts?: { includeXp?: boolean }): boolean {
    if (!this.joinGate.unlocked) return false;
    const client = this.net;
    if (!client || !this.localPeerId) return false;
    const me = this.localFighter();
    const hp = me?.hp ?? MAX_HP;
    const alive = me?.alive ?? true;
    const scale = this.stats().tankScale;
    const xp = Math.max(0, Math.round(this.eco.points + this.eco.spentPoints));
    // Keep normal 20 Hz movement frames on compact binary 0x07 (no `xp` field),
    // and attach `xp` (backwards-compatible JSON fallback) on change, every 1.5s,
    // or when explicitly greeting a newcomer / returning peer.
    const includeXp =
      opts?.includeXp === true ||
      xp !== this.lastXpPublished ||
      this.elapsed - this.lastXpPublishedAt >= 1.5;
    client.publish({
      kind: 'state',
      peerId: this.localPeerId,
      seq: this.seq++,
      t: nowMs(),
      name: this.playerName,
      color: PLAYER_COLORS[0],
      x: this.pose.x,
      z: this.pose.z,
      hullYaw: this.pose.hullYaw,
      turretYaw: this.turretYaw,
      speed: this.pose.speed,
      hp,
      alive,
      scale,
      ...(includeXp ? { xp } : {}),
    });
    if (includeXp) {
      this.lastXpPublished = xp;
      this.lastXpPublishedAt = this.elapsed;
    }
    this.lastPublish = { x: this.pose.x, z: this.pose.z, hullYaw: this.pose.hullYaw, turretYaw: this.turretYaw, hp, alive, scale, xp, at: this.elapsed };
    return true;
  }

  private refreshRoster(): void {
    const list = this.remoteWorld.list().map((t) => ({ peerId: t.peerId, name: t.name, color: t.color }));
    const key = list.map((t) => `${t.peerId}:${t.name}:${t.color}`).sort().join('|');
    if (key === this.rosterKey) return;
    this.rosterKey = key;
    try {
      this.net?.reportPlayers(list.map((t) => t.peerId));
    } catch {
      // diagnostics only
    }
    let hasNewPeer = false;
    for (const p of list) {
      if (!this.syncedWallPeers.has(p.peerId)) {
        this.syncedWallPeers.add(p.peerId);
        hasNewPeer = true;
      }
    }
    const net = this.net;
    const selfId = this.localPeerId;
    if (hasNewPeer && net && selfId) {
      const now = nowMs();
      let sent = 0;
      for (const wallId of this.destroyedWalls) {
        if (sent++ >= 64) break;
        net.publish({ kind: 'wallDown', peerId: selfId, wallId, seq: this.seq++, t: now });
      }
      for (const wallId of Object.keys(this.stashWallHp)) {
        if ((this.stashWallHp[wallId] ?? 1) <= 0 && sent++ < 64) {
          net.publish({ kind: 'wallDown', peerId: selfId, wallId, seq: this.seq++, t: now });
        }
      }
    }
    this.notifyHudNow();
  }

  injectRemoteMessage(msg: NetMessage, from?: string): void {
    const sender = from ?? (msg as { peerId?: string }).peerId ?? '';
    this.handleRemoteMessage(msg, sender);
  }

  handleRemoteMessage(msg: NetMessage, from: string): void {
    void from;
    if (msg.kind === 'state') {
      const peerId = canonicalPeerId(msg.peerId);
      if (peerId === canonicalPeerId(this.effectiveSelfId()) && this.localPeerId) return;
      const prevTank = this.remoteWorld.get(msg.peerId);
      const prevLatest = prevTank?.buffer.latest ?? null;
      const prevLastSeenMs = prevTank?.lastSeenMs ?? -Infinity;
      const isNewPeer = !prevTank;
      this.remoteWorld.applyState(msg);
      const seqJumped = prevLatest !== null && msg.seq - prevLatest.seq >= 500;
      const returnedFromSilence = !isNewPeer && (seqJumped || (Number.isFinite(prevLastSeenMs) && nowMs() - prevLastSeenMs > 3_500));
      const [pcx, pcz] = chunkOfWorld(msg.x, msg.z);
      const chunkKey = `${pcx},${pcz}`;
      const movedChunk = this.peerLastChunk.get(peerId) !== chunkKey;
      this.peerLastChunk.set(peerId, chunkKey);
      if (isNewPeer || returnedFromSilence) {
        this.flushOwnedEntitiesNear(msg.x, msg.z, 160);
        this.syncDestroyedWallsNear(msg.x, msg.z, 160);
        this.publishLocalStateNow({ includeXp: true });
        // Schedule a second flush 1.5s later once GossipSub finishes grafting
        // with the newcomer so no polygon state is missed on cold start.
        this.pendingEntityFlush.set(peerId, { x: msg.x, z: msg.z, at: this.elapsed + 1.5 });
      } else if (movedChunk) {
        // Peer just entered a new chunk: immediately send our owned entity states
        // near them (including dead ones) so nothing is ever invisible for 2s!
        this.flushOwnedEntitiesNear(msg.x, msg.z, 160);
      }
      // Optional peer-witness wall-clip check on the sender's claimed
      // move — only within witness range of us (audit #2): beyond the
      // streamed 3x3 chunks we hold no walls to witness against.
      if (prevLatest && msg.alive) {
        const wdx = msg.x - this.pose.x;
        const wdz = msg.z - this.pose.z;
        if (wdx * wdx + wdz * wdz <= WITNESS_RANGE_SQ) {
          const verdict = this.physics.verifyPeerMove(
            prevLatest.x,
            prevLatest.z,
            msg.x,
            msg.z,
            BODY_WIDTH / 2 + TANK_COLLIDER_HALF_WIDTH_PAD,
            BODY_DEPTH / 2,
            msg.hullYaw,
          );
          if (verdict.clipped) this.witnessClips++;
        }
      }
      if (!msg.alive && !this.remoteWorld.get(msg.peerId)?.alive) this.confirmRam(peerId);
      this.refreshRoster();
      this.trySpawnNearOnJoin();
      return;
    }
    if (msg.kind === 'entityAttest') {
      const committee = this.committees.get(msg.entityId);
      this.aiConsensus.recordAttestation(
        {
          peerId: msg.peerId,
          entityId: msg.entityId,
          epoch: msg.epoch,
          tick: msg.tick,
          event: msg.event,
          ...(msg.winnerPeerId !== undefined ? { winnerPeerId: msg.winnerPeerId } : {}),
          stateHash: msg.stateHash,
        },
        committee?.committee ?? [msg.peerId],
      );
      if (msg.event === 'kill' && msg.winnerPeerId) {
        const selfId = canonicalPeerId(this.effectiveSelfId());
        const winner = canonicalPeerId(msg.winnerPeerId);
        const meta = this.entityWorld.get(msg.entityId);
        if (winner === selfId) {
          // Authority confirmed WE got the killing blow — award bounty if not
          // already awarded optimistically (deduped by entityKillBountyClaimed).
          if (meta) {
            this.claimEntityKillBounty(msg.entityId, meta.entityKind, meta.name, meta.value);
          }
          this.entityPredictions.delete(msg.entityId);
        } else {
          // Another player landed the killing blow — if we optimistically
          // predicted a kill bounty for ourselves, cleanly roll back the excess!
          const pred = this.entityPredictions.get(msg.entityId);
          if (pred) {
            let excess = 0;
            for (const h of pred.pendingHits) {
              if (h.predictedKill && h.xpAwarded > 1) excess += h.xpAwarded - 1;
            }
            if (excess > 0) {
              this.eco = { ...this.eco, points: Math.max(0, this.eco.points - excess) };
              this.entityKillBountyClaimed.delete(msg.entityId);
              this.notifyHudNow();
            }
            this.entityPredictions.delete(msg.entityId);
          }
        }
      }
      return;
    }
    if (msg.kind === 'entityChallenge') {
      // Do not auto-untrust peers from remote challenges during live gameplay
      // so lag/packet loss can never create permanent split-brain committees.
      return;
    }
    if (msg.kind === 'entityImpulse') {
      if (msg.peerId === this.localPeerId) return;
      const sim = this.entitySims.get(msg.entityId);
      if (sim?.alive && sim.kind === 'polygon' && this.physics.hasDynamicPolygon(sim.entityId)) {
        this.physics.applyDynamicPolygonImpulse(
          sim.entityId,
          msg.ix,
          msg.iy,
          msg.iz,
          msg.tx ?? 0,
          msg.ty ?? 0,
          msg.tz ?? 0,
        );
        // Trigger an immediate next-tick broadcast so all peers converge fast.
        const prev = this.entityLastNetPub.get(sim.entityId);
        if (prev) prev.at = -Infinity;
      }
      return;
    }
    if (msg.kind === 'entity') {
      if (canonicalPeerId(msg.peerId) === canonicalPeerId(this.effectiveSelfId()) && this.localPeerId) return;
      this.observeEntitySeq(msg.entityId, msg.seq);
      const committee = this.committees.get(msg.entityId);
      const localSim = this.entitySims.get(msg.entityId);
      if (localSim) {
        // Concurrent authority merge (boundary overlap, chunk arrival, or
        // partition heal): preserve death/damage from the remote publisher and
        // converge to ONE authority within 1 RTT — zero split-brain!
        const remoteId = canonicalPeerId(msg.peerId);
        const remoteIsPrimary = committee?.primary === remoteId;
        const remoteAhead = msg.seq > localSim.seq;
        const bornAt = this.entitySimBornAt.get(msg.entityId) ?? -Infinity;
        const wasSoloSpawn = this.soloEntitySims.has(msg.entityId);
        const justArrived = wasSoloSpawn || this.elapsed - bornAt < 2.0;
        const recentlyRespawned = this.elapsed - (this.entityLastRespawnAt.get(msg.entityId) ?? -Infinity) <= 3.0;
        this.soloEntitySims.delete(msg.entityId);
        let mergedFromRemote = false;
        if (justArrived && !remoteIsPrimary && msg.seq >= 2) {
          // We just walked into a chunk and won hash-authority, while another
          // peer was already simulating this entity: adopt their live pose/HP/
          // alive state so their fought polygon never resets or teleports!
          localSim.x = msg.x;
          localSim.z = msg.z;
          localSim.hullYaw = msg.hullYaw;
          localSim.turretYaw = msg.turretYaw;
          localSim.speed = msg.speed;
          localSim.hp = Math.min(localSim.hp, msg.hp);
          if (!msg.alive) {
            localSim.alive = false;
            localSim.hp = 0;
            localSim.respawnInS = localSim.kind === 'boss' ? 45 : localSim.kind === 'ai' ? 12 : 8;
            if (localSim.kind === 'polygon') this.physics.removeDynamicPolygon(localSim.entityId);
          } else if (localSim.kind === 'polygon' && this.physics.hasDynamicPolygon(localSim.entityId)) {
            const halfH = polygonTierHalfHeight(localSim.level, localSim.scale);
            const targetY = msg.y !== undefined && Number.isFinite(msg.y) ? msg.y : halfH + POLYGON_HOVER_CLEARANCE;
            this.physics.setDynamicPolygonPose(localSim.entityId, msg.x, targetY, msg.z, msg.vx ?? 0, msg.vy ?? 0, msg.vz ?? 0);
            localSim.y3d = targetY;
          }
          this.entitySimBornAt.set(msg.entityId, -Infinity);
          mergedFromRemote = true;
        } else if (localSim.alive && !msg.alive && !recentlyRespawned) {
          localSim.alive = false;
          localSim.hp = 0;
          localSim.respawnInS = localSim.kind === 'boss' ? 45 : localSim.kind === 'ai' ? 12 : 8;
          if (localSim.kind === 'polygon') this.physics.removeDynamicPolygon(localSim.entityId);
          mergedFromRemote = true;
        } else if (localSim.alive && msg.alive && msg.hp < localSim.hp && !recentlyRespawned) {
          localSim.hp = msg.hp;
          mergedFromRemote = true;
        }
        const selfIdNow = canonicalPeerId(this.effectiveSelfId());
        const selfIsPrimary = committee?.primary === selfIdNow;
        const yieldToRemote = remoteIsPrimary || (!selfIsPrimary && remoteAhead) || (remoteAhead && remoteId < selfIdNow);
        if (yieldToRemote) {
          // If our local copy was killed or took more damage during a partition
          // while the incoming primary still thinks it's alive/healthier, notify
          // the primary once BEFORE yielding so it merges our death/damage too!
          const localHasMoreDamage = (!localSim.alive && msg.alive) || (localSim.alive && msg.alive && localSim.hp < msg.hp);
          this.entitySims.delete(msg.entityId);
          this.entityTakeoverUntil.delete(msg.entityId);
          this.entitySimBornAt.delete(msg.entityId);
          if (localHasMoreDamage) {
            this.publishEntityNow(localSim);
          } else {
            this.entityWorld.applyEntity(msg);
          }
          this.chunkEntityWatchedSince.delete(msg.entityId);
          this.reconcileEntityPrediction(msg);
          if (!msg.alive) this.confirmRam(entityVictimId(msg.entityId));
        } else {
          // We are authority: re-broadcast only if we merged new damage/death
          // or our state genuinely differs (with cooldown to prevent ping-pong).
          const stateDiffers = localSim.alive !== msg.alive || localSim.hp !== msg.hp;
          const lastPubAt = this.entityLastNetPub.get(msg.entityId)?.at ?? -Infinity;
          if (mergedFromRemote || (stateDiffers && this.elapsed - lastPubAt >= 0.15)) {
            this.publishEntityNow(localSim);
          }
        }
        return;
      }
      const res = this.entityWorld.applyEntityReconciled(msg, { expectedAuthority: committee?.primary });
      if (res.accepted) {
        this.chunkEntityWatchedSince.delete(msg.entityId);
        this.reconcileEntityPrediction(msg);
        if (!msg.alive) {
          if (msg.entityKind === 'polygon') this.physics.removeDynamicPolygon(msg.entityId);
          this.confirmRam(entityVictimId(msg.entityId));
        }
      }
      return;
    }
    if (msg.kind === 'bye') {
      const gone = canonicalPeerId(msg.peerId);
      this.remoteWorld.remove(msg.peerId);
      this.remoteJuice.delete(gone);
      this.peerLastChunk.delete(gone);
      this.refreshRoster();
      return;
    }
    if (msg.kind === 'fire') {
      if (msg.peerId === this.localPeerId) return;
      const shooterId = canonicalPeerId(msg.peerId);
      let originX = msg.from.x;
      let originZ = msg.from.z;
      let startX = msg.from.x;
      let startZ = msg.from.z;
      const shooterPose = this.remoteWorld.get(shooterId)?.buffer.latest;
      if (shooterPose && Math.hypot(msg.from.x - shooterPose.x, msg.from.z - shooterPose.z) <= MUZZLE_FORWARD * 3.5) {
        originX = shooterPose.x;
        originZ = shooterPose.z;
        const mDist = Math.hypot(msg.from.x - shooterPose.x, msg.from.z - shooterPose.z);
        if (mDist > 0.25) {
          const clamped = this.clampedMuzzlePoint(
            shooterPose.x,
            shooterPose.z,
            (msg.from.x - shooterPose.x) / mDist,
            (msg.from.z - shooterPose.z) / mDist,
            mDist,
            msg.from.y,
          );
          startX = clamped.x;
          startZ = clamped.z;
        }
      }
      const penLevel = typeof msg.penetration === 'number' && Number.isFinite(msg.penetration) && msg.penetration > 0
        ? msg.penetration
        : 0;
      const penHp = penLevel > 0 ? 1 + penLevel * 0.85 : 1;
      const shell: SimShell = {
        id: this.shellIdSeq++,
        x: startX,
        y: msg.from.y,
        z: startZ,
        originX,
        originZ,
        dirX: msg.dir.x,
        dirZ: msg.dir.z,
        speed: SHELL_SPEED,
        life: SHELL_LIFE,
        maxLife: SHELL_LIFE,
        owner: shooterId,
        replica: true,
        bouncesLeft: msg.bounces && msg.bounces > 0 ? msg.bounces : undefined,
        penetrationHp: penHp,
        knockback: typeof msg.knockback === 'number' && Number.isFinite(msg.knockback) && msg.knockback > 0 ? msg.knockback : 1,
        hitIds: [],
        round: msg.name === 'Siege Turtle' ? 'siege' : penLevel > 0 ? 'piercing' : 'hostile',
      };
      this.shells.push(shell);
      this.remoteFireCount++;
      this.playWorldSfx('remoteFire', startX, startZ, {
        pitch: msg.name === 'Siege Turtle' ? 0.76 : 1,
      });
      const j = this.remoteJuice.get(shooterId);
      if (j) springKickInto(j.recoil, j.recoil, 6);
      return;
    }
    if (msg.kind === 'wallHit' && msg.wallId.startsWith('stash-')) {
      const initial = stashWallInitialHp(msg.wallId);
      if (initial > 0) {
        const cur = this.stashWallHp[msg.wallId] ?? initial;
        if (cur > 0) {
          const next = damageStashWall(cur, msg.damage);
          this.stashWallHp[msg.wallId] = next;
          this.stashesVersion++;
          if (isStashCrateId(msg.wallId)) {
            if (next <= 0) {
              const chamber = this.streamedStashes.find((s) => msg.wallId === stashCrateId(s.chunk[0], s.chunk[1]));
              if (chamber) {
                this.lootedStashes.add(chamber.id);
                this.pushBurst(chamber.center.x, TANK_GROUND_Y + 0.6, chamber.center.z, '#f5c542', 2.4, 'explosion');
              }
            }
          } else if (next <= 0) {
            this.clearScarsForWall(msg.wallId);
            this.physics.removeWall(msg.wallId);
          } else if (msg.at) {
            const hitSection = this.findStashWallBox(msg.wallId);
            if (hitSection) {
              const { box } = hitSection;
              this.recordWallScar(
                msg.wallId,
                (box.minX + box.maxX) / 2,
                (box.minZ + box.maxZ) / 2,
                box.maxX - box.minX,
                box.maxZ - box.minZ,
                initial,
                msg.damage,
                msg.at,
              );
            }
          }
        }
      }
      return;
    }
    if (msg.kind === 'wallHit') {
      this.applyWallDamage(msg.wallId, msg.damage, false, msg.at);
      return;
    }
    if (msg.kind === 'wallDown' && msg.wallId.startsWith('stash-')) {
      if ((this.stashWallHp[msg.wallId] ?? stashWallInitialHp(msg.wallId)) > 0) {
        this.stashWallHp[msg.wallId] = 0;
        this.stashesVersion++;
        if (isStashCrateId(msg.wallId)) {
          const chamber = this.streamedStashes.find((s) => msg.wallId === stashCrateId(s.chunk[0], s.chunk[1]));
          if (chamber) {
            this.lootedStashes.add(chamber.id);
            this.pushBurst(chamber.center.x, TANK_GROUND_Y + 0.6, chamber.center.z, '#f5c542', 2.4, 'explosion');
          }
        } else {
          this.clearScarsForWall(msg.wallId);
          this.physics.removeWall(msg.wallId);
        }
      }
      return;
    }
    if (msg.kind === 'wallDown') {
      if (!this.destroyedWalls.has(msg.wallId)) {
        this.destroyedWalls.add(msg.wallId);
        for (const sc of [...this.scars.values()]) {
          if (sc.wallId === msg.wallId) this.scars.delete(sc.id);
        }
        this.wallLastHitAt.delete(msg.wallId);
        this.scarsVersion++;
        this.wallDamage.delete(msg.wallId);
        this.physics.removeWall(msg.wallId);
        this.lastStreamKey = '';
      }
      return;
    }
    if (msg.kind === 'hit' && msg.victim.startsWith('entity:')) {
      const entityId = msg.victim.slice('entity:'.length);
      let sim = this.entitySims.get(entityId);
      if (!sim) {
        // If we are the elected primary (or nobody else is authoritative and
        // this entity is in our vicinity), adopt locally and apply the hit
        // instead of silently dropping it!
        const selfId = canonicalPeerId(this.effectiveSelfId());
        const committee = this.committees.get(entityId);
        const known = this.entityWorld.get(entityId);
        const isPrimaryOrLocalFallback =
          committee?.primary === selfId ||
          (!committee && known !== undefined && Math.hypot(known.x - this.pose.x, known.z - this.pose.z) <= 80);
        if (isPrimaryOrLocalFallback) {
          sim = this.adoptEntityLocally(entityId, 12) ?? undefined;
        }
      }
      if (!sim) return;
      this.soloEntitySims.delete(sim.entityId);
      // Witness telemetry only (never drops the claim — ricochets and
      // E2E synthetic hits stay legitimate): count claims whose
      // shooter->entity segment crosses an intact wall while both the
      // shooter's known pose and the entity sit within witness range.
      {
        const shooterPose = this.remoteWorld.get(msg.shooter)?.buffer.latest
          ?? this.lastRemoteSample.find((r) => canonicalPeerId(r.tank.peerId) === canonicalPeerId(msg.shooter))?.pose;
        if (shooterPose) {
          const sdx = shooterPose.x - this.pose.x;
          const sdz = shooterPose.z - this.pose.z;
          const vdx = sim.x - this.pose.x;
          const vdz = sim.z - this.pose.z;
          if (sdx * sdx + sdz * sdz <= WITNESS_RANGE_SQ && vdx * vdx + vdz * vdz <= WITNESS_RANGE_SQ) {
            const verdict = this.physics.verifyPeerHit(shooterPose.x, shooterPose.z, sim.x, sim.z);
            if (!verdict.clear) this.witnessBlockedHits++;
          }
        }
      }
      const died = damageEntity(sim, msg.damage);
      if (died) {
        if (sim.kind === 'polygon') this.physics.removeDynamicPolygon(sim.entityId);
        this.kills[msg.shooter] = (this.kills[msg.shooter] ?? 0) + 1;
        this.pushFeed(`🎯 ${msg.shooterName} destroyed ${sim.name}`);
        if (this.net && this.localPeerId) {
          const stateHash = hashEntityState({ entityId: sim.entityId, tick: sim.seq, x: sim.x, z: sim.z, hp: sim.hp, maxHp: sim.maxHp, alive: sim.alive });
          this.net.publish({
            kind: 'entityAttest',
            peerId: this.localPeerId,
            entityId: sim.entityId,
            epoch: ENTITY_COMMITTEE_EPOCH,
            tick: sim.seq,
            event: 'kill',
            winnerPeerId: msg.shooter,
            stateHash,
            seq: this.seq++,
            t: nowMs(),
          });
        }
      }
      // Publish updated HP / death immediately so the remote shooter reconciles in 1 RTT!
      this.publishEntityNow(sim);
      return;
    }
    if (msg.kind === 'hit') {
      if (canonicalPeerId(msg.victim) !== canonicalPeerId(this.effectiveSelfId())) return;
      if (isSpawnProtected(this.spawnProtectedUntil || null, this.elapsed)) return;
      // Witness telemetry only (never drops the claim): count hit claims
      // whose shooter->victim segment crosses an intact wall while both
      // the shooter's known pose and this tank sit within witness range.
      {
        const shooterPose = this.remoteWorld.get(msg.shooter)?.buffer.latest
          ?? this.lastRemoteSample.find((r) => canonicalPeerId(r.tank.peerId) === canonicalPeerId(msg.shooter))?.pose;
        if (shooterPose) {
          const sdx = shooterPose.x - this.pose.x;
          const sdz = shooterPose.z - this.pose.z;
          if (sdx * sdx + sdz * sdz <= WITNESS_RANGE_SQ) {
            const verdict = this.physics.verifyPeerHit(shooterPose.x, shooterPose.z, this.pose.x, this.pose.z);
            if (!verdict.clear) this.witnessBlockedHits++;
          }
        }
      }
      this.damageLocalFighter(msg.damage, { attackerId: msg.shooter, attackerName: msg.shooterName, kind: 'hit' });
      if (typeof msg.kbX === 'number' && Number.isFinite(msg.kbX) && typeof msg.kbZ === 'number' && Number.isFinite(msg.kbZ)) {
        const clampedX = Math.max(-280, Math.min(280, msg.kbX));
        const clampedZ = Math.max(-280, Math.min(280, msg.kbZ));
        if (Math.abs(clampedX) > 0.01 || Math.abs(clampedZ) > 0.01) {
          this.physics.applyLocalImpulse(clampedX, clampedZ, 0);
          const len = Math.hypot(clampedX, clampedZ);
          if (len > 1e-4) this.applyLocalWheelImpactWorld(clampedX / len, clampedZ / len, Math.min(0.65, len / 180));
        }
      }
      return;
    }
    if (msg.kind === 'ram') {
      if (canonicalPeerId(msg.victim) !== canonicalPeerId(this.effectiveSelfId())) return;
      if (isSpawnProtected(this.spawnProtectedUntil || null, this.elapsed)) return;
      const cur = this.localFighter();
      if (!cur?.alive) return;
      const died = this.damageLocalFighter(msg.damage, { attackerId: msg.attacker, attackerName: msg.attackerName, kind: 'ram' });
      const attackerPose = this.lastRemoteSample.find((r) => canonicalPeerId(r.tank.peerId) === canonicalPeerId(msg.attacker))?.pose;
      if (attackerPose) {
        const kb = computeRamKnockback({ x: this.pose.x - attackerPose.x, z: this.pose.z - attackerPose.z }, msg.relativeSpeed);
        if (died) {
          this.launchWreck({
            id: this.wreckIdSeq++,
            start: this.elapsed,
            x: this.pose.x,
            z: this.pose.z,
            vx: kb.x * 0.29,
            vz: kb.z * 0.29,
            yaw: this.pose.hullYaw,
            turretYaw: this.turretYaw,
            color: cur.color,
            scale: this.stats().tankScale,
            kind: 'tank',
          });
        }
        if (kb.x !== 0 || kb.z !== 0) this.physics.applyLocalImpulse(kb.x, kb.z);
        this.pushBurst((this.pose.x + attackerPose.x) / 2, TANK_GROUND_Y + 0.6, (this.pose.z + attackerPose.z) / 2, '#ffb74d', 1, 'ram');
      }
      return;
    }
    // fx / greeter / peerIntro / upgradeManifest: inert at this layer.
  }

  // ------------------------------------------------------------------
  // Safe-vicinity initial join placement
  // ------------------------------------------------------------------

  private trySpawnNearOnJoin(): void {
    if (this.spawnNearPlaced || this.spawnNearInFlight || this.spawnNearCancelled) return;
    if (!this.joinGate.unlocked || this.joinGate.stage === 'offline' || this.offlineChosen) return;
    if (!this.net || !this.localPeerId) return;
    if (this.lastRemoteSample.length === 0 && this.remoteWorld.size === 0) return;
    if (this.elapsed - this.spawnNearLastTryAt < 0.5) return;
    void this.runSpawnNearJoin();
  }

  private async runSpawnNearJoin(): Promise<void> {
    this.spawnNearInFlight = true;
    this.spawnNearLastTryAt = this.elapsed;
    try {
      const client = this.net;
      if (!client || !this.localPeerId) return;
      let rtts: { peerId: string; rttMs: number; direct: boolean }[] = [];
      try {
        rtts = await client.measurePeerRtts();
      } catch {
        rtts = [];
      }
      if (this.spawnNearCancelled || this.disposed) return;
      const rttById = new Map<string, { peerId: string; rttMs: number; direct: boolean }>();
      for (const r of rtts) rttById.set(canonicalPeerId(r.peerId), r);
      const candidates: { peerId: string; rttMs?: number | null; direct?: boolean; x: number; z: number }[] = [];
      for (const { tank, pose } of this.remoteWorld.poses()) {
        const anchorPose = tank.buffer.latest ?? pose;
        const r = rttById.get(canonicalPeerId(tank.peerId));
        candidates.push({ peerId: tank.peerId, rttMs: r ? r.rttMs : undefined, direct: r ? r.direct : false, x: anchorPose.x, z: anchorPose.z });
      }
      const safe = pickSafeVicinitySpawn({ players: candidates, selfPeerId: this.localPeerId, destroyedWallIds: this.destroyedWalls });
      const myPos = this.physics.getLocalPose();
      const isMover =
        !safe.fallback &&
        safe.anchorPeerId !== null &&
        safe.anchorPose !== null &&
        shouldMoveOnInitialJoin({ selfPeerId: this.localPeerId, anchorPeerId: safe.anchorPeerId, selfPos: { x: myPos.x, z: myPos.z }, anchorPos: safe.anchorPose });
      const matchedRtt = safe.anchorPeerId ? rttById.get(canonicalPeerId(safe.anchorPeerId))?.rttMs ?? null : null;
      const res: SpawnNearResult = {
        x: safe.x,
        z: safe.z,
        anchorPeerId: safe.anchorPeerId,
        anchorRttMs: matchedRtt,
        radius: safe.radius,
        fallback: safe.fallback,
        placed: isMover,
        anchorPose: safe.anchorPose,
      };
      this.spawnNearInfo = res;
      this.notifyHudNow();
      if (this.spawnNearCancelled) return;
      if (res.fallback) return; // solo/all-walled: stay, retry on a later tick
      this.spawnNearPlaced = true;
      if (!isMover) return;
      if (!this.localFighter()?.alive) return;
      this.localRespawnPos = [res.x, SPAWN_POSITION[1], res.z];
      const yaw = spawnClearHeading({ x: res.x, z: res.z }, this.walls).yaw;
      this.physics.teleportLocalTank(res.x, res.z, yaw);
      this.turretYaw = yaw;
      this.pose = { x: res.x, y: TANK_GROUND_Y * this.stats().tankScale, z: res.z, hullYaw: yaw, vx: 0, vz: 0, speed: 0, moving: false };
      this.resyncLocalJuice();
      this.threadAnchor = null;
      this.publishLocalStateNow();
    } finally {
      this.spawnNearInFlight = false;
    }
  }

  // ------------------------------------------------------------------
  // Tick — the whole 60 Hz simulation in one deterministic pass
  // ------------------------------------------------------------------

  tick(dtRaw: number, aimGroundPoint: { x: number; z: number } | null): RenderFrameState {
    const dt = Number.isFinite(dtRaw) ? Math.max(0, Math.min(dtRaw, 0.1)) : 0;
    this.lastTickWallMs = nowMs();
    if (!this.disposed) {
      this.elapsed += dt;
      this.recomputeGate();

      // Touch epoch invalidation (BUG-QAE230-1).
      if (this.lastTouchEpoch !== touchInputEpoch) {
        this.lastTouchEpoch = touchInputEpoch;
        resetTouchInput();
      }

      if (this.cooldownLeft > 0) this.cooldownLeft = Math.max(0, this.cooldownLeft - dt);

      // Spawn protection expiry.
      if (this.spawnProtectedUntil > 0 && this.elapsed >= this.spawnProtectedUntil) {
        this.spawnProtectedUntil = 0;
      }

      // Respawn due fighters (local teleport + dummy revive).
      this.checkRespawns();

      const me = this.localFighter();
      const alive = me?.alive === true;
      if (alive !== this.localAlivePrev) {
        this.localAlivePrev = alive;
        this.clearKeys();
        invalidateTouchInputEpoch();
        this.lastTouchEpoch = touchInputEpoch;
        if (!alive) this.physics.parkLocalTank();
      }

      // Touch FIRE poll (cooldown inside fire() gates cadence).
      if (alive && touchInput.firing) this.fire();

      // Stream + sync colliders from the pre-step pose.
      const posePre = this.physics.getLocalPose();
      this.streamWalls(posePre.x, posePre.z);
      const remotes = this.sampleRemotes();
      this.lastRemoteSample = remotes;
      this.syncPhysicsColliders(posePre.x, posePre.z, remotes);

      // Drive input (useTankControls parity).
      const keys = keysAreStuck(this.keys, alive) ? {} : this.keys;
      const fwdX = Math.sin(posePre.hullYaw);
      const fwdZ = Math.cos(posePre.hullYaw);
      const stick = screenRelativeDriveAxes(touchInput.drive, { x: fwdX, z: fwdZ });
      const keysAxis = Number(!!(keys.w || keys.arrowup)) - Number(!!(keys.s || keys.arrowdown));
      const keyTurn = (keys.a || keys.q || keys.arrowleft ? 1 : 0) - (keys.d || keys.arrowright ? 1 : 0);
      const demand = alive ? keysAxis || (touchInput.drive.active ? stick.throttle : 0) : 0;
      // Raw stick push + signed angle from hull forward to the desired
      // world stick direction, so physics2d can cap/drift by push
      // strength and deflection angle instead of the cosine demand.
      let touchMagnitude = 0;
      let touchAngleDelta = 0;
      if (alive && touchInput.drive.active) {
        touchMagnitude = Math.max(0, Math.min(1, Math.hypot(touchInput.drive.x, touchInput.drive.y)));
        if (touchMagnitude > 0.001) {
          const basis = cameraPanBasis();
          const sx = touchInput.drive.x;
          const up = -touchInput.drive.y;
          const wx = sx * basis.right[0] + up * basis.screenUp[0];
          const wz = sx * basis.right[1] + up * basis.screenUp[1];
          const wLen = Math.hypot(wx, wz);
          if (wLen > 1e-9) {
            const ux = wx / wLen;
            const uz = wz / wLen;
            const crossY = fwdZ * ux - fwdX * uz;
            const dot = fwdX * ux + fwdZ * uz;
            touchAngleDelta = Math.atan2(crossY, dot);
          }
        }
      }
      const stats = this.stats();
      const input: TankDriveInput = {
        demand,
        keyTurn: alive ? keyTurn : 0,
        touchActive: alive && touchInput.drive.active,
        touchTurn: stick.turn,
        touchMagnitude,
        touchAngleDelta,
        speedMultiplier: stats.speedMultiplier,
        turnMultiplier: stats.turnMultiplier,
        heaviness: stats.startupHeaviness,
        shieldCharge: this.shieldChargeIntensity,
        handbrake: alive && this.keys[' '] === true,
      };
      const step = this.physics.step(input, dt);
      this.pose = { x: step.x, y: step.y, z: step.z, hullYaw: step.hullYaw, vx: step.vx, vz: step.vz, speed: step.speed, moving: step.moving };
      this.lastAngVel = step.angVel;
      this.syncDynamicPolygonsFromPhysics();

      // Shield straight-line overdrive charge state.
      const baseMaxSpeed = MAX_LINEAR_VELOCITY * BASE_CRUISE_SPEED_SCALE * stats.speedMultiplier;
      const turnCmd = Math.max(Math.abs(input.keyTurn), input.touchActive ? Math.abs(input.touchTurn) : 0);
      const chargeState = stepShieldCharge(this.shieldChargeState, {
        dt,
        speed: step.speed,
        baseMaxSpeed,
        angVel: step.angVel,
        turnCmd,
        shield: this.shield,
        shieldLevel: this.eco.levels.shield,
        alive: this.localFighter()?.alive === true,
      });
      this.shieldChargeIntensity = chargeState.intensity;
      this.shieldChargeRamMult = chargeState.ramMultiplier;
      if (chargeState.justActivated) {
        this.playLocalSfx('overdrive');
        this.vfxQueue.push({
          type: 'shieldChargeFlash',
          x: step.x,
          y: TANK_GROUND_Y,
          z: step.z,
          scale: stats.tankScale,
        });
      }

      const hullYawDelta = angleDelta(posePre.hullYaw, step.hullYaw);
      if (this.localFighter()?.alive) {
        this.stepTurretAim(dt, aimGroundPoint, hullYawDelta);
        if (this.cooldownLeft <= 0 && this.mouseFireHeld) {
          this.fire();
        }
      } else if (this.mouseFireHeld) {
        this.mouseFireHeld = false;
      }

      // Immovable wall impacts (wheel flex, full-speed wall slam, shield shatter).
      this.processWallContacts(step.wallContacts, stats.speedMultiplier);

      // Ram contacts from the step just taken.
      this.processRamContacts(step.ramContacts, step.approachVx, step.approachVz, remotes);

      // Forward continuous push impulses when bulldozing a non-authority polygon.
      this.syncReplicaPolygonPushes();

      // Entities + shells.
      this.stepEntities(dt);
      this.stepShells(dt, remotes);

      // Continuous tank track rolling & handbrake skid audio (local + nearby peers/AI).
      this.updateTrackAudio(remotes);

      // Regen (FrameDriver parity).
      this.stepRegen(dt);

      // Wall cracks fade/expire + very slow wall HP regen. The two are
      // STRICTLY independent: crack fade never heals a wall, and wall
      // regen never removes or shortens a crack.
      this.stepWallScarsAndRegen(dt);

      // Notice / feed expiry.
      if (this.noticeRaisedAt !== null) {
        const age = Math.max(0, this.elapsed - this.noticeRaisedAt);
        if (isNoticeExpired(age, noticeLifeFor(this.noticeDestroyed))) {
          this.noticeRaisedAt = null;
          this.noticeRaisedAtWall = null;
          this.notice = null;
        }
      }
      const liveFeed = pruneKillFeed(this.feed, this.elapsed);
      if (liveFeed !== this.feed) this.feed = liveFeed;

      // Juice (local + remotes), dummy turret sweeps.
      this.stepLocalJuice(dt);
      for (const { tank, pose } of remotes) this.stepRemoteJuice(tank.peerId, pose, dt);
      for (const sim of this.dummySims.values()) {
        const f = this.fighters[sim.def.key];
        if (f?.alive) {
          sim.turretYaw = Math.sin(this.elapsed * 0.35) * 0.9;
        }
      }

      // Treads (distance-spaced for local, remote players & AI/bosses) + prune.
      this.stepTreads(remotes);
      const liveTreads = pruneTreads(this.treads, this.elapsed);
      if (liveTreads !== this.treads) {
        this.treads = liveTreads;
        this.treadsVersion++;
      }
      this.bursts = pruneBursts(this.bursts, this.elapsed);
      this.stepWrecks();

      // Ram-smashing a stash crate: high-speed contact damages the crate
      // (only the destroyer collects it; passively driving in does not loot).
      if (this.localFighter()?.alive) {
        const approachSpeed = Math.hypot(step.approachVx, step.approachVz);
        if (approachSpeed >= 6) {
          const reach = 2.4 * stats.tankScale;
          for (const room of this.streamedStashes) {
            if (this.lootedStashes.has(room.id)) continue;
            const crateId = stashCrateId(room.chunk[0], room.chunk[1]);
            const crateHp = this.stashWallHp[crateId] ?? STASH_CRATE_HP;
            if (crateHp <= 0) continue;
            const dx = room.center.x - this.pose.x;
            const dz = room.center.z - this.pose.z;
            const dist = Math.hypot(dx, dz);
            if (dist <= reach) {
              const closing = closingSpeed({ x: step.approachVx, z: step.approachVz }, { x: 0, z: 0 }, { x: dx, z: dz });
              if (closing >= 5) {
                const lastAt = this.ramLastClaim.get(crateId) ?? -Infinity;
                if (this.elapsed - lastAt >= 0.35) {
                  this.ramLastClaim.set(crateId, this.elapsed);
                  const ramDmg = Math.round(Math.max(40, closing * 5) * stats.bodyDamageMultiplier);
                  const broke = this.handleStashHit(crateId, ramDmg, LOCAL_KEY);
                  if (broke) {
                    this.physics.removeWall(crateId);
                    this.physics.setLocalVelocity(step.approachVx, step.approachVz);
                    this.pose.vx = step.approachVx;
                    this.pose.vz = step.approachVz;
                    this.pose.speed = approachSpeed;
                  }
                }
              }
            }
          }
        }
      }

      // Timers: state publish (20 Hz active / 4 Hz idle), remote prune, blips.
      this.publishAcc += dt;
      if (this.publishAcc >= 0.05) {
        this.publishAcc = 0;
        if (this.joinGate.unlocked && this.net && this.localPeerId) {
          const meNow = this.localFighter();
          const hp = meNow?.hp ?? MAX_HP;
          const aliveNow = meNow?.alive ?? true;
          const scaleNow = this.stats().tankScale;
          const xpNow = Math.max(0, Math.round(this.eco.points + this.eco.spentPoints));
          const last = this.lastPublish;
          const changed =
            !last ||
            Math.hypot(this.pose.x - last.x, this.pose.z - last.z) > 0.02 ||
            Math.abs(this.pose.hullYaw - last.hullYaw) > 0.01 ||
            Math.abs(this.turretYaw - last.turretYaw) > 0.01 ||
            hp !== last.hp ||
            aliveNow !== last.alive ||
            Math.abs(scaleNow - last.scale) > 0.005 ||
            xpNow !== last.xp;
          if (changed || this.elapsed - (last?.at ?? -Infinity) >= 0.25) this.publishLocalStateNow();
        }
      }
      this.pruneAcc += dt;
      if (this.pruneAcc >= 1) {
        this.pruneAcc = 0;
        let connected: string[] = [];
        try {
          connected = this.net?.connectedPlayerPeerIds() ?? [];
        } catch {
          connected = [];
        }
        let connEvidence: Parameters<RemoteWorld['prune']>[2] = undefined;
        try {
          connEvidence = this.net?.connEvidence() ?? undefined;
        } catch {
          connEvidence = undefined;
        }
        if (this.remoteWorld.prune(undefined, connected, connEvidence).length > 0) this.refreshRoster();
      }
      this.blipAcc += dt;
      if (this.blipAcc >= BLIPS_INTERVAL_S) {
        this.blipAcc = 0;
        this.rebuildBlips(remotes);
      }

      // Safe-vicinity join placement watcher.
      this.trySpawnNearOnJoin();

      // Throttled HUD notification (<=10 Hz).
      if (this.elapsed - this.lastHudNotifyAt >= HUD_SNAPSHOT_INTERVAL_S) {
        this.notifyHudNow();
      }
      // Periodic per-tab session persistence (~1 Hz) so a reload always resumes
      // the exact same tank & PeerID without losing progress.
      if (this.sessionPrivateKeyB64) {
        this.persistSessionNow(false);
      }
    }
    return this.getRenderState();
  }

  /** Per-tick scar fade/expiry + slow wall HP regeneration (independent). */
  private stepWallScarsAndRegen(dt: number): void {
    for (const scar of this.scars.values()) {
      const age = this.elapsed - scar.lastHitAt;
      if (age >= SCAR_LIFETIME_S) {
        this.scars.delete(scar.id);
        this.scarsVersion++;
      } else if (age > SCAR_LIFETIME_S - SCAR_FADE_S) {
        scar.opacity = Math.max(0, Math.min(1, (SCAR_LIFETIME_S - age) / SCAR_FADE_S));
      } else {
        scar.opacity = 1;
      }
    }
    for (const [wallId, dmg] of this.wallDamage) {
      if (this.destroyedWalls.has(wallId)) continue;
      const lastHit = this.wallLastHitAt.get(wallId) ?? 0;
      if (this.elapsed - lastHit >= WALL_REGEN_DELAY_S) {
        const next = dmg - WALL_REGEN_HP_PER_S * dt;
        if (next <= 0) {
          this.wallDamage.delete(wallId);
          this.wallLastHitAt.delete(wallId);
        } else {
          this.wallDamage.set(wallId, next);
        }
      }
    }
  }

  private stepRegen(dt: number): void {
    const cur = this.localFighter();
    if (!cur?.alive || dt <= 0) return;
    const s = this.stats();
    if (this.shield < s.shieldMax && s.shieldRegenPerSecond > 0) {
      if (this.elapsed >= this.shieldRegenBlockedUntil) {
        this.shield = Math.min(s.shieldMax, this.shield + dt * s.shieldRegenPerSecond);
      }
    } else if (this.shield > s.shieldMax) {
      this.shield = s.shieldMax;
    }
    if (cur.hp < s.maxHp && s.hpRegenPerSecond > 0) {
      this.hpRegenAcc += dt * s.hpRegenPerSecond;
      const whole = Math.floor(this.hpRegenAcc);
      if (whole >= 1) {
        this.hpRegenAcc -= whole;
        const nextHp = Math.min(s.maxHp, cur.hp + whole);
        if (nextHp !== cur.hp) this.fighters[LOCAL_KEY] = { ...cur, hp: nextHp };
      }
    } else {
      this.hpRegenAcc = 0;
      if (cur.hp > s.maxHp) this.fighters[LOCAL_KEY] = { ...cur, hp: s.maxHp };
    }
  }

  private dropTreadFor(key: string, x: number, z: number, yaw: number, speed: number, scale: number, alive: boolean): void {
    if (!alive || speed <= TREAD_MARK_MIN_SPEED) {
      this.remoteTreadAnchors.delete(key);
      return;
    }
    const a = this.remoteTreadAnchors.get(key);
    if (!a || shouldDropTread(a.x, a.z, x, z)) {
      this.remoteTreadAnchors.set(key, { x, z });
      this.treads.push({ id: this.treadIdSeq++, x, z, yaw, bornAt: this.elapsed, scale });
      if (this.treads.length > TREAD_MARK_MAX) {
        this.treads.splice(0, this.treads.length - TREAD_MARK_MAX);
      }
      this.treadsVersion++;
    }
  }

  private stepTreads(remotes: RemoteSample[]): void {
    const me = this.localFighter();
    if (!me?.alive) {
      this.threadAnchor = null;
    } else if (this.pose.speed > TREAD_MARK_MIN_SPEED) {
      const a = this.threadAnchor;
      if (!a || shouldDropTread(a.x, a.z, this.pose.x, this.pose.z)) {
        this.threadAnchor = { x: this.pose.x, z: this.pose.z };
        this.treads.push({
          id: this.treadIdSeq++,
          x: this.pose.x,
          z: this.pose.z,
          yaw: this.pose.hullYaw,
          bornAt: this.elapsed,
          scale: this.stats().tankScale,
        });
        if (this.treads.length > TREAD_MARK_MAX) {
          this.treads.splice(0, this.treads.length - TREAD_MARK_MAX);
        }
        this.treadsVersion++;
      }
    } else {
      this.threadAnchor = null;
    }

    const seenKeys = new Set<string>();
    for (const { tank, pose } of remotes) {
      const key = `remote:${tank.peerId}`;
      seenKeys.add(key);
      const j = this.remoteJuice.get(tank.peerId);
      const speed = Math.max(Math.abs(pose.speed), j?.speedEma ?? 0);
      const scale = typeof pose.scale === 'number' && Number.isFinite(pose.scale) && pose.scale > 0 ? pose.scale : 1;
      this.dropTreadFor(key, pose.x, pose.z, pose.hullYaw, speed, scale, pose.alive);
    }

    const seenEnt = new Set<string>();
    for (const sim of this.entitySims.values()) {
      seenEnt.add(sim.entityId);
      if (sim.kind === 'polygon') continue;
      const key = `ent:${sim.entityId}`;
      seenKeys.add(key);
      this.dropTreadFor(key, sim.x, sim.z, sim.hullYaw, Math.abs(sim.speed), sim.scale, sim.alive);
    }
    for (const e of this.entityWorld.list()) {
      if (seenEnt.has(e.entityId) || e.entityKind === 'polygon') continue;
      const key = `ent:${e.entityId}`;
      seenKeys.add(key);
      this.dropTreadFor(key, e.x, e.z, e.hullYaw, Math.abs(e.speed), e.scale, e.alive);
    }
    for (const k of [...this.remoteTreadAnchors.keys()]) {
      if (!seenKeys.has(k)) this.remoteTreadAnchors.delete(k);
    }
  }

  private rebuildBlips(remotes: RemoteSample[]): void {
    const blips: RadarBlip[] = [];
    for (const sim of this.dummySims.values()) {
      if (sim.sandboxOnly && !this.sandboxActive) continue;
      const f = this.fighters[sim.def.key];
      blips.push({ x: sim.def.x, z: sim.def.z, color: sim.def.color, dead: !f?.alive });
    }
    for (const { tank, pose } of remotes) {
      blips.push({
        x: pose.x,
        z: pose.z,
        color: tank.color,
        dead: !pose.alive,
        alwaysShowOnEdge: true,
      });
    }
    let shownBossOnEdge = false;
    let nearestBossDistSq = Infinity;
    let nearestBossPos: { x: number; z: number } | null = null;
    for (const e of this.entityWorld.list()) {
      const sim = this.entitySims.get(e.entityId);
      const view = sim ? { hp: sim.hp, alive: sim.alive } : this.effectiveEntityView(e);
      if (!view.alive) continue;
      const rep = !sim ? this.replicaPolyPoses.get(e.entityId) : undefined;
      const sampled = !sim && !rep && e.entityKind !== 'polygon' ? this.entityWorld.samplePose(e.entityId) : null;
      const ex = sim ? sim.x : rep ? rep.x : sampled ? sampled.x : e.x;
      const ez = sim ? sim.z : rep ? rep.z : sampled ? sampled.z : e.z;
      const isBoss = e.entityKind === 'boss';
      if (isBoss) {
        const dSq = (ex - this.pose.x) ** 2 + (ez - this.pose.z) ** 2;
        if (dSq < nearestBossDistSq) {
          nearestBossDistSq = dSq;
          nearestBossPos = { x: ex, z: ez };
        }
        if (dSq <= 240 * 240) shownBossOnEdge = true;
      }
      blips.push({
        x: ex,
        z: ez,
        color: isBoss ? '#902999' : e.entityKind === 'ai' ? '#db4834' : '#bb962e',
        sizePx: isBoss ? 6 : 3,
        ...(isBoss && (ex - this.pose.x) ** 2 + (ez - this.pose.z) ** 2 <= 240 * 240 ? { alwaysShowOnEdge: true } : {}),
      });
    }
    for (const sim of this.entitySims.values()) {
      if (!sim.alive || this.entityWorld.get(sim.entityId)) continue;
      const isBoss = sim.kind === 'boss';
      if (isBoss) {
        const dSq = (sim.x - this.pose.x) ** 2 + (sim.z - this.pose.z) ** 2;
        if (dSq < nearestBossDistSq) {
          nearestBossDistSq = dSq;
          nearestBossPos = { x: sim.x, z: sim.z };
        }
        if (dSq <= 240 * 240) shownBossOnEdge = true;
      }
      blips.push({
        x: sim.x,
        z: sim.z,
        color: isBoss ? '#902999' : sim.kind === 'ai' ? '#db4834' : '#bb962e',
        sizePx: isBoss ? 6 : 3,
        ...(isBoss && (sim.x - this.pose.x) ** 2 + (sim.z - this.pose.z) ** 2 <= 240 * 240 ? { alwaysShowOnEdge: true } : {}),
      });
    }
    // Always point players toward the nearest boss on the radar rim even before
    // driving into its simulation chunks (scans anchors + nearby 5x5 chunks).
    if (!shownBossOnEdge) {
      const [bcx, bcz] = chunkOfWorld(this.pose.x, this.pose.z);
      for (const a of entityAnchors()) {
        if (a.kind !== 'boss') continue;
        const known = this.entitySims.get(a.entityId) ?? this.entityWorld.get(a.entityId);
        if (known && !known.alive) continue;
        const dSq = (a.x - this.pose.x) ** 2 + (a.z - this.pose.z) ** 2;
        if (dSq < nearestBossDistSq) {
          nearestBossDistSq = dSq;
          nearestBossPos = { x: a.x, z: a.z };
        }
      }
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          for (const a of chunkEntities(bcx + dx, bcz + dz)) {
            if (a.kind !== 'boss') continue;
            const known = this.entitySims.get(a.entityId) ?? this.entityWorld.get(a.entityId);
            if (known && !known.alive) continue;
            const dSq = (a.x - this.pose.x) ** 2 + (a.z - this.pose.z) ** 2;
            if (dSq < nearestBossDistSq) {
              nearestBossDistSq = dSq;
              nearestBossPos = { x: a.x, z: a.z };
            }
          }
        }
      }
      if (nearestBossPos) {
        blips.push({
          x: nearestBossPos.x,
          z: nearestBossPos.z,
          color: '#902999',
          sizePx: 6,
          alwaysShowOnEdge: true,
        });
      }
    }
    for (const shell of this.shells) {
      blips.push({ x: shell.x, z: shell.z, color: shell.owner === LOCAL_KEY ? '#de910a' : '#ec4141', sizePx: 1.7 });
    }
    this.blips = blips;
  }

  // ------------------------------------------------------------------
  // Render state
  // ------------------------------------------------------------------

  getRenderState(): RenderFrameState {
    const me = this.localFighter();
    const stats = this.stats();
    const localTank: LocalTankRenderState = {
      x: this.pose.x,
      y: TANK_GROUND_Y,
      z: this.pose.z,
      hullYaw: this.pose.hullYaw,
      turretYaw: this.turretYaw,
      vx: this.pose.vx,
      vz: this.pose.vz,
      speed: this.pose.speed,
      alive: me?.alive ?? true,
      aliveChangedAt: this.localAliveChangedAt,
      hp: me?.hp ?? stats.maxHp,
      maxHp: stats.maxHp,
      scale: stats.tankScale,
      color: PLAYER_COLORS[0],
      name: me?.name ?? this.playerName,
      shield: this.shield,
      shieldMax: stats.shieldMax,
      level: stats.level,
      shieldLevel: this.eco.levels.shield,
      shieldCharge: this.shieldChargeIntensity,
      spawnProtected: isSpawnProtected(this.spawnProtectedUntil || null, this.elapsed),
      spawnProtectedUntil: this.spawnProtectedUntil,
      moving: this.pose.moving,
      juice: {
        ...juiceSnapshot(this.localJuice),
        pitch: this.suspension.hullPitch,
        roll: this.suspension.hullRoll,
        bob: this.suspension.bob,
        wheelOffsets: this.suspension.wheelOffsets.slice(),
        squat: this.suspension.squat,
        airY: this.localAirY(),
      },
    };
    const dummies: DummyRenderState[] = [];
    for (const sim of this.dummySims.values()) {
      const f = this.fighters[sim.def.key];
      dummies.push({
        key: sim.def.key,
        name: sim.def.name,
        color: sim.def.color,
        x: sim.def.x,
        y: TANK_GROUND_Y,
        z: sim.def.z,
        hullYaw: 0,
        turretYaw: sim.turretYaw,
        alive: f?.alive ?? false,
        aliveChangedAt: this.dummyAliveChangedAt.get(sim.def.key) ?? null,
        hp: f?.hp ?? 0,
        maxHp: MAX_HP,
        sandboxOnly: sim.sandboxOnly,
      });
    }
    const remotes: RemoteTankRenderState[] = [];
    const sample = this.lastRemoteSample.length > 0 ? this.lastRemoteSample : this.sampleRemotes();
    for (const { tank, pose } of sample) {
      const j = this.remoteJuice.get(tank.peerId);
      const rScale = typeof pose.scale === 'number' && Number.isFinite(pose.scale) && pose.scale > 0 ? pose.scale : 1;
      remotes.push({
        peerId: tank.peerId,
        name: tank.name,
        color: tank.color,
        x: pose.x,
        y: TANK_GROUND_Y,
        z: pose.z,
        hullYaw: pose.hullYaw,
        turretYaw: pose.turretYaw,
        speed: pose.speed,
        hp: pose.hp,
        maxHp: Math.max(MAX_HP, pose.hp),
        scale: rScale,
        alive: pose.alive,
        aliveChangedAt: null,
        moving: this.remoteMoving.get(tank.peerId) ?? false,
        juice: j ? juiceSnapshot(j) : juiceSnapshot(makeJuice()),
      });
    }
    const entities: EntityRenderState[] = [];
    const seenEntity = new Set<string>();
    for (const e of this.entityWorld.list()) {
      seenEntity.add(e.entityId);
      const sim = this.entitySims.get(e.entityId);
      const view = sim ? { hp: sim.hp, alive: sim.alive } : this.effectiveEntityView(e);
      const rep = !sim ? this.replicaPolyPoses.get(e.entityId) : undefined;
      const sampled = !sim && !rep && e.entityKind !== 'polygon' ? this.entityWorld.samplePose(e.entityId) : null;
      const hasSimPhys = sim?.physicsDriven === true && sim.y3d !== undefined;
      const hasRepPhys = rep !== undefined && e.entityKind === 'polygon';
      const halfH = hasRepPhys ? polygonTierHalfHeight(e.level, e.scale) : 0;
      entities.push({
        entityId: e.entityId,
        kind: e.entityKind,
        name: e.name,
        x: sim ? sim.x : rep ? rep.x : sampled ? sampled.x : e.x,
        y: hasSimPhys ? (sim.y3d as number) : hasRepPhys ? rep.y : TANK_GROUND_Y,
        z: sim ? sim.z : rep ? rep.z : sampled ? sampled.z : e.z,
        hullYaw: sim ? sim.hullYaw : sampled ? sampled.hullYaw : e.hullYaw,
        turretYaw: sim ? sim.turretYaw : sampled ? sampled.turretYaw : e.turretYaw,
        speed: sim ? sim.speed : rep ? Math.hypot(rep.vx, rep.vz) : sampled ? sampled.speed : e.speed,
        hp: view.hp,
        maxHp: e.maxHp,
        alive: view.alive,
        level: e.level,
        scale: e.scale,
        airY: sim?.airY ?? (hasRepPhys ? Math.max(0, rep.y - halfH) : 0),
        tiltX: sim?.tiltX ?? 0,
        tiltZ: sim?.tiltZ ?? 0,
        ...(hasSimPhys && sim.qx !== undefined
          ? { qx: sim.qx, qy: sim.qy, qz: sim.qz, qw: sim.qw }
          : hasRepPhys
            ? { qx: rep.qx, qy: rep.qy, qz: rep.qz, qw: rep.qw }
            : {}),
      });
    }
    for (const sim of this.entitySims.values()) {
      if (seenEntity.has(sim.entityId)) continue;
      const hasPhys = sim.physicsDriven === true && sim.y3d !== undefined;
      entities.push({
        entityId: sim.entityId,
        kind: sim.kind,
        name: sim.name,
        x: sim.x,
        y: hasPhys ? (sim.y3d as number) : TANK_GROUND_Y,
        z: sim.z,
        hullYaw: sim.hullYaw,
        turretYaw: sim.turretYaw,
        speed: sim.speed,
        hp: sim.hp,
        maxHp: sim.maxHp,
        alive: sim.alive,
        level: sim.level,
        scale: sim.scale,
        airY: sim.airY ?? 0,
        tiltX: sim.tiltX ?? 0,
        tiltZ: sim.tiltZ ?? 0,
        ...(hasPhys && sim.qx !== undefined ? { qx: sim.qx, qy: sim.qy, qz: sim.qz, qw: sim.qw } : {}),
      });
    }
    const sandboxWallsRender: SandboxWallRenderState[] = this.sandboxActive
      ? this.sandboxDefs
          .filter((d) => (this.sandboxWallHp[d.id] ?? d.hp) > 0)
          .map((d) => ({ id: d.id, x: d.x, z: d.z, axis: d.axis, len: d.len, hpLeft: this.sandboxWallHp[d.id] ?? d.hp, hpMax: d.hp }))
      : [];
    const stashes: StashRenderState[] = this.streamedStashes.map((room) => {
      const crateId = stashCrateId(room.chunk[0], room.chunk[1]);
      const looted = this.lootedStashes.has(room.id);
      const crateHp = looted ? 0 : (this.stashWallHp[crateId] ?? STASH_CRATE_HP);
      return {
        room,
        wallHp: { ...this.stashWallHp },
        looted: looted || crateHp <= 0,
        crateHp: Math.max(0, crateHp),
        crateMaxHp: STASH_CRATE_HP,
      };
    });
    const queue = this.vfxQueue;
    return {
      elapsedTime: this.elapsed,
      localTank,
      dummies,
      remotes,
      entities,
      walls: this.walls,
      wallsVersion: this.wallsVersion,
      scars: [...this.scars.values()],
      scarsVersion: this.scarsVersion,
      sandboxActive: this.sandboxActive,
      sandboxWalls: sandboxWallsRender,
      sandboxVersion: this.sandboxWallHpVersion(),
      stashes,
      stashesVersion: this.stashesVersion,
      shells: this.shells,
      bursts: this.bursts,
      treads: this.treads,
      treadsVersion: this.treadsVersion,
      wrecks: this.wrecks,
      drainVfxEvents: () => {
        if (queue.length === 0) return [];
        return queue.splice(0, queue.length);
      },
    };
  }

  private sandboxWallHpVersion(): number {
    // Cheap monotonic derivation: sum of live pen-wall hp shrinks as
    // walls break; renderers keying on change also see sandboxActive.
    let v = 0;
    for (const d of this.sandboxDefs) v += Math.max(0, this.sandboxWallHp[d.id] ?? d.hp);
    return v;
  }

  // ------------------------------------------------------------------
  // Window diagnostics (window.__tank2tank* parity with GameScene)
  // ------------------------------------------------------------------

  private targetKeysForDiagnostics(): string[] {
    const keys: string[] = [LOCAL_KEY];
    for (const sim of this.dummySims.values()) keys.push(sim.def.key);
    for (const t of this.remoteWorld.list()) keys.push(t.peerId);
    const seen = new Set<string>();
    for (const e of this.entityWorld.list()) {
      seen.add(e.entityId);
      keys.push(entityVictimId(e.entityId));
    }
    for (const sim of this.entitySims.values()) {
      if (!seen.has(sim.entityId)) keys.push(entityVictimId(sim.entityId));
    }
    return keys;
  }

  private registerWindowDiagnosticsNow(): void {
    if (typeof window === 'undefined') return;
    const w = window as unknown as Record<string, unknown>;
    w.__tank2tankPlayerPose = () => ({
      x: this.pose.x,
      z: this.pose.z,
      hullYaw: this.pose.hullYaw,
      bodyYaw: this.pose.hullYaw,
      renderedYaw: this.pose.hullYaw,
    });
    w.__tank2tankTurretYaw = () => this.turretYaw;
    w.__tank2tankDummyPos = () => {
      const sim = this.dummySims.get('dummy-orange');
      return sim ? { x: sim.def.x, z: sim.def.z } : null;
    };
    w.__tank2tankEntities = () => {
      const out: { entityId: string; kind: string; hp: number; maxHp: number; alive: boolean; x: number; z: number; owned: boolean }[] = [];
      const seen = new Set<string>();
      for (const s of this.entitySims.values()) {
        seen.add(s.entityId);
        out.push({ entityId: s.entityId, kind: s.kind, hp: s.hp, maxHp: s.maxHp, alive: s.alive, x: s.x, z: s.z, owned: true });
      }
      for (const m of this.entityWorld.list()) {
        if (seen.has(m.entityId)) continue;
        seen.add(m.entityId);
        const view = this.effectiveEntityView(m);
        const rep = this.replicaPolyPoses.get(m.entityId);
        const sampled = !rep && m.entityKind !== 'polygon' ? this.entityWorld.samplePose(m.entityId) : null;
        out.push({
          entityId: m.entityId,
          kind: m.entityKind,
          hp: view.hp,
          maxHp: m.maxHp,
          alive: view.alive,
          x: rep ? rep.x : sampled ? sampled.x : m.x,
          z: rep ? rep.z : sampled ? sampled.z : m.z,
          owned: false,
        });
      }
      return out;
    };
    w.__tank2tankLastImpact = () => this.lastImpact;
    w.__tank2tankTargetKeys = () => this.targetKeysForDiagnostics();
    w.__tank2tankDestroyedWalls = () => [...this.destroyedWalls];
    w.__tank2tankDeadDbg = () => {
      const local = this.localFighter();
      const dummies: unknown[] = [];
      for (const sim of this.dummySims.values()) {
        const f = this.fighters[sim.def.key];
        dummies.push({ key: sim.def.key, alive: f?.alive ?? false, hp: f?.hp ?? 0 });
      }
      return {
        local: {
          alive: local?.alive ?? false,
          hp: local?.hp ?? 0,
          parked: this.physics.getLocalPose().parked,
          respawnAt: local?.respawnAt ?? null,
        },
        dummies,
      };
    };
    w.__tank2tankRemoteFireCount = () => this.remoteFireCount;
    w.__tank2tankTreadInstances = () => this.treads.length * 2;
    w.__tank2tankJuice = () => {
      const j = juiceSnapshot(this.localJuice);
      return { pitch: j.pitch, roll: j.roll, bob: j.bob, recoil: j.recoil, squash: j.squash, wheelAngle: j.wheelAngle, wheelAngleLeft: j.wheelAngleLeft, wheelAngleRight: j.wheelAngleRight, wheelAngles: j.wheelAngles };
    };
    w.__tank2tankAiConsensus = () => ({ untrusted: [...this.aiConsensus.untrustedSet()], activeEntities: this.entityWorld.size });
    w.__tank2tankSpawnNear = () => this.spawnNearInfo;
    w.__tank2tankRemotePrune = () => this.remoteWorld.lastPruneDecisions;
    w.__tank2tankInjectHit = (damage: number) => {
      const victim = this.effectiveSelfId();
      if (!victim) return false;
      // Test-only surface: clear spawn protection first so E2E
      // death/respawn tests exercise the real damage path.
      this.clearSpawnProtection();
      this.handleRemoteMessage({ kind: 'hit', victim, shooter: 'e2e-inject', shooterName: 'E2E', damage }, victim);
      return true;
    };
    w.__tank2tankRemoteShellHit = () => {
      const applies = localSimShouldApplyShellHit({ shooter: 'remote-peer-e2e', victimKey: LOCAL_KEY, localKey: LOCAL_KEY, localKeys: this.localFighterKeys() });
      if (!applies) return false;
      const cur = this.localFighter();
      if (!cur) return false;
      const r = damageFighter(cur, SHELL_DAMAGE, this.elapsed, RESPAWN_DELAY);
      this.fighters[LOCAL_KEY] = r.state;
      return true;
    };
    w.__tank2tankInjectRemotes = (count: number): number => {
      if (!Number.isFinite(count) || count <= 0) return 0;
      const n = Math.min(64, Math.floor(count));
      const t = nowMs();
      for (let i = 0; i < n; i++) {
        const dupName = i === 0 ? this.playerName : null;
        this.handleRemoteMessage(
          {
            kind: 'state',
            peerId: `e2e-remote-${i}`,
            seq: this.seq++,
            t,
            name: dupName ?? `E2E-${i}`,
            color: '#888888',
            x: 50 + i * 3,
            z: 50 + i * 3,
            hullYaw: 0,
            turretYaw: 0,
            speed: 0,
            hp: dupName ? 66 : 100,
            alive: true,
          },
          `e2e-remote-${i}`,
        );
      }
      return n;
    };
    w.__tank2tankInjectKillFeed = (count: number): number => {
      if (!Number.isFinite(count) || count <= 0) return 0;
      const n = Math.min(64, Math.floor(count));
      for (let i = 0; i < n; i++) this.pushFeed(`E2E kill ${i}`);
      return n;
    };
    w.__tank2tankInjectNetError = (message: string): boolean => {
      if (typeof message !== 'string' || message.trim().length === 0) {
        if (this.netStatus.state === 'error') this.netStatus = idleNetStatus();
      } else {
        this.netStatus = { ...idleNetStatus(), state: 'error', error: message };
      }
      this.recomputeGate();
      this.notifyHudNow();
      return true;
    };
    w.__tank2tankStash = () => {
      const s = findStashNear(this.pose.x, this.pose.z);
      this.stashTarget = s;
      if (!s) return null;
      return {
        id: s.id,
        chunk: s.chunk,
        center: s.center,
        weakWall: s.weakWall,
        hp: this.stashWallHp[s.weakWall.id] ?? s.weakWallHp,
        looted: this.lootedStashes.has(s.id),
      };
    };
    w.__tank2tankStashHit = (wallId: string, damage: number): boolean => {
      const before = this.stashWallHp[wallId] ?? stashWallInitialHp(wallId);
      this.handleStashHit(wallId, damage);
      return (this.stashWallHp[wallId] ?? stashWallInitialHp(wallId)) !== before;
    };
    w.__tank2tankTeleport = (x: number, y: number, z: number): boolean => {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false;
      return this.teleportLocal(x, z);
    };
    w.__tank2tankSandbox = () => ({
      points: this.eco.points,
      damageLevel: this.eco.levels.damage,
      heavyLevel: this.eco.levels.heavy,
      wallHp: { ...this.sandboxWallHp },
      active: this.sandboxActive,
    });
    w.__tank2tankSandboxHit = (wallId: string, damage: number): boolean => {
      const before = this.sandboxWallHp[wallId];
      this.handleSandboxHit(wallId, damage);
      return this.sandboxWallHp[wallId] !== before;
    };
    w.__tank2tankSandboxBuy = (track: 'damage' | 'heavy'): boolean => {
      this.buySandboxUpgrade(track);
      return true;
    };
    w.__tank2tankSandboxTargets = () =>
      SANDBOX_TARGET_DEFS.map((d) => {
        const f = this.fighters[d.key];
        return { key: d.key, name: d.name, x: d.x, z: d.z, hp: f?.hp ?? 0, alive: f?.alive ?? false };
      });
    w.__tank2tankKeys = this.keys;
    // Callable like every other diagnostic hook, and carrying live
    // `clips` / `blockedHits` properties for direct reads.
    const witnessStats = (() => ({
      clips: this.witnessClips,
      blockedHits: this.witnessBlockedHits,
    })) as (() => { clips: number; blockedHits: number }) & { clips: number; blockedHits: number };
    Object.defineProperty(witnessStats, 'clips', { enumerable: true, get: () => this.witnessClips });
    Object.defineProperty(witnessStats, 'blockedHits', { enumerable: true, get: () => this.witnessBlockedHits });
    w.__tank2tankWitnessStats = witnessStats;
  }

  private unregisterWindowDiagnostics(): void {
    if (typeof window === 'undefined') return;
    const w = window as unknown as Record<string, unknown>;
    const names = [
      '__tank2tankPlayerPose',
      '__tank2tankTurretYaw',
      '__tank2tankDummyPos',
      '__tank2tankEntities',
      '__tank2tankLastImpact',
      '__tank2tankTargetKeys',
      '__tank2tankDestroyedWalls',
      '__tank2tankDeadDbg',
      '__tank2tankRemoteFireCount',
      '__tank2tankTreadInstances',
      '__tank2tankJuice',
      '__tank2tankAiConsensus',
      '__tank2tankSpawnNear',
      '__tank2tankRemotePrune',
      '__tank2tankInjectHit',
      '__tank2tankRemoteShellHit',
      '__tank2tankInjectRemotes',
      '__tank2tankInjectKillFeed',
      '__tank2tankInjectNetError',
      '__tank2tankStash',
      '__tank2tankStashHit',
      '__tank2tankTeleport',
      '__tank2tankSandbox',
      '__tank2tankSandboxHit',
      '__tank2tankSandboxBuy',
      '__tank2tankSandboxTargets',
      '__tank2tankWitnessStats',
    ];
    for (const name of names) delete w[name];
  }
}

// (module-local helpers were inlined into the class above)
