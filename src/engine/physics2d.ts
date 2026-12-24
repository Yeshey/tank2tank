// Headless Rapier3D physics core (powered by @dimforge/rapier3d-compat).
//
// Right-handed Y-up 3D coordinate & yaw convention (identical to Babylon.js):
//   * World (x, y, z) maps 1:1 onto Rapier3D (x, y, z). Ground plane top = y=0.
//   * Tank2Tank hullYaw: forward = (sin(hullYaw), 0, cos(hullYaw)) in XZ, and
//     turning LEFT (A / ArrowLeft, +keyTurn) INCREASES hullYaw (+Y rotation).
//   * Quaternion for yaw around +Y: (0, sin(yaw/2), 0, cos(yaw/2)).
//   * Local tank: dynamic 3D rigid body with pitch/roll locked (never flips
//     upside down) and free Y translation (real 3D gravity + wall-slam hops).
//   * Nearby polygons: real 3D dynamic rigid bodies (real 3D prism/box shapes,
//     tier-scaled masses, floor/wall/polygon collisions, real 3D tumbling).
//   * Destroyed wrecks: real 3D dynamic rigid bodies colliding with floor & walls.
//   * Shell rays: real 3D horizontal rays at shell height Y (automatically pass
//     underneath airborne polygons and airborne tanks).
import {
  MOVE_FORCE,
  MAX_LINEAR_VELOCITY,
  TURN_TORQUE,
  MAX_ANGULAR_VELOCITY,
  BODY_WIDTH,
  BODY_DEPTH,
  TANK_COLLIDER_HALF_WIDTH_PAD,
  TANK_BODY_MASS,
  TANK_LINEAR_DAMPING,
  TANK_ANGULAR_DAMPING,
  TANK_GROUND_Y,
  INITIAL_SPAWN_HULL_YAW,
  SPAWN_POSITION,
} from '../constants';
import type {
  WallColliderDef,
  KinematicBodyDef,
  DynamicPolygonDef,
  DynamicBodyPose,
  DynamicWreckSpawnDef,
  TankDriveInput,
  ShellRayHit,
  RamContactEvent,
  WallContactEvent,
} from './types';

type RapierMod = typeof import('@dimforge/rapier3d-compat');
type RapierWorld = InstanceType<RapierMod['World']>;
type RapierRigidBody = InstanceType<RapierMod['RigidBody']>;
type RapierCollider = InstanceType<RapierMod['Collider']>;
type RapierColliderDesc = InstanceType<RapierMod['ColliderDesc']>;
type RapierEventQueue = InstanceType<RapierMod['EventQueue']>;

/** Fixed simulation step (60 Hz), matching the tuned drive cadence. */
export const PHYSICS_FIXED_DT = 1 / 60;
/** Shared id reported for the local tank in shell-ray hits. */
export const LOCAL_TANK_ID = 'local';
/** Snappy studio-world downward gravity (m/s²). */
export const PHYSICS_GRAVITY_Y = -24;

/** Tuned tank mobility envelope layered over MAX_LINEAR_VELOCITY / MOVE_FORCE.
 *  Stock Level-1 tank cruises at 12 * 1.12 = 13.44 u/s (17.74 u/s at peak
 *  straight momentum); Speed upgrades scale briskly upward from there. */
export const BASE_CRUISE_SPEED_SCALE = 1.12;
export const STRAIGHT_MOMENTUM_MAX_BONUS = 0.32;
export const DRIVE_ACCEL_FORCE_SCALE = 3.2;
const STOCK_LAUNCH_FLOOR = 0.65;
const HEAVY_LAUNCH_FLOOR = 0.2;
const STOCK_THROTTLE_RAMP_RATE = 11.5;
const HEAVY_THROTTLE_RAMP_RATE = 2.8;
const STOCK_ACCEL_SCALE = 1.25;
const HEAVY_ACCEL_SCALE = 0.78;
export const LATERAL_GRIP_RATE = 6.8;
export const DRIFT_LATERAL_GRIP_RATE = 2.3;
export const DRIFT_SPEED_FRACTION = 0.36;
export const DRIFT_SPEED_THRESHOLD =
  MAX_LINEAR_VELOCITY * BASE_CRUISE_SPEED_SCALE * DRIFT_SPEED_FRACTION;
export const DRIFT_TOUCH_MAGNITUDE_MIN = 0.25;
export const DRIFT_TURN_BOOST = 1.55;
export const DRIFT_ANGVEL_BOOST = 1.3;
export const DRIFT_BRAKE_COAST_RATE = 4.8;
export const DRIFT_BRAKE_REVERSE_RATE = 6.0;
const DRIFT_START_ANGLE = 0.58;
const TOUCH_DEADBAND = 0.06;
const TOUCH_RESPONSE = 16;
const ANGULAR_STOP_RATE = 22;
const MOMENTUM_BUILD_SECONDS = 2.6;
const MOMENTUM_GENTLE_TURN_DECAY = 0.22;
const MOMENTUM_SHARP_TURN_DECAY = 0.9;
const MOMENTUM_STOP_DECAY = 1.75;

/** Compute startup launch parameters from normalized upgrade heaviness [0, 1]. */
export function driveStartupProfile(heaviness = 0): {
  launchFloor: number;
  rampRate: number;
  accelScale: number;
} {
  const h = Number.isFinite(heaviness) ? Math.max(0, Math.min(1, heaviness)) : 0;
  return {
    launchFloor: STOCK_LAUNCH_FLOOR + (HEAVY_LAUNCH_FLOOR - STOCK_LAUNCH_FLOOR) * h,
    rampRate: STOCK_THROTTLE_RAMP_RATE * Math.pow(HEAVY_THROTTLE_RAMP_RATE / STOCK_THROTTLE_RAMP_RATE, h),
    accelScale: STOCK_ACCEL_SCALE + (HEAVY_ACCEL_SCALE - STOCK_ACCEL_SCALE) * h,
  };
}

// 32-bit InteractionGroups: (membership << 16) | filter.
export const GROUP_LOCAL_TANK = 0x0001;
export const GROUP_STATIC_WALL = 0x0002;
export const GROUP_KINEMATIC_ACTOR = 0x0004;
export const GROUP_GROUND = 0x0008;
export const GROUP_DYNAMIC_PROP = 0x0010;
export const GROUP_WRECK = 0x0020;

const LOCAL_TANK_GROUPS =
  (GROUP_LOCAL_TANK << 16) |
  (GROUP_GROUND | GROUP_STATIC_WALL | GROUP_KINEMATIC_ACTOR | GROUP_DYNAMIC_PROP);
const STATIC_WALL_GROUPS =
  (GROUP_STATIC_WALL << 16) |
  (GROUP_LOCAL_TANK | GROUP_DYNAMIC_PROP | GROUP_WRECK);
const KINEMATIC_ACTOR_GROUPS =
  (GROUP_KINEMATIC_ACTOR << 16) |
  (GROUP_LOCAL_TANK | GROUP_DYNAMIC_PROP);
const GROUND_GROUPS =
  (GROUP_GROUND << 16) |
  (GROUP_LOCAL_TANK | GROUP_DYNAMIC_PROP | GROUP_WRECK);
const DYNAMIC_PROP_GROUPS =
  (GROUP_DYNAMIC_PROP << 16) |
  (GROUP_GROUND | GROUP_STATIC_WALL | GROUP_LOCAL_TANK | GROUP_KINEMATIC_ACTOR | GROUP_DYNAMIC_PROP);
const WRECK_GROUPS =
  (GROUP_WRECK << 16) |
  (GROUP_GROUND | GROUP_STATIC_WALL);

// Queries match both directions (queryMembership & colliderFilter) AND
// (colliderMembership & queryFilter). Using LOCAL_TANK as queryMembership
// passes walls, kinematics, dynamic props, and local tank, while queryFilter
// selects which memberships may answer (ground & wrecks excluded).
const QUERY_HIT_WALLS_ONLY =
  (((GROUP_LOCAL_TANK | GROUP_STATIC_WALL) << 16) | GROUP_STATIC_WALL) >>> 0;
const QUERY_HIT_ALL =
  (((GROUP_LOCAL_TANK | GROUP_STATIC_WALL | GROUP_KINEMATIC_ACTOR | GROUP_DYNAMIC_PROP) << 16) |
    (GROUP_LOCAL_TANK | GROUP_STATIC_WALL | GROUP_KINEMATIC_ACTOR | GROUP_DYNAMIC_PROP)) >>> 0;

const LOCAL_HALF_WIDTH = BODY_WIDTH / 2 + TANK_COLLIDER_HALF_WIDTH_PAD;
const LOCAL_HALF_DEPTH = BODY_DEPTH / 2;
const WALL_HALF_HEIGHT = 1.6;
const STASH_CRATE_HALF_HEIGHT = 0.75;
const FLOOR_HALF_EXTENT = 25000;
const FLOOR_HALF_THICKNESS = 1.0;

// Polygon 3D prism dimensions (matching entityMeshes.ts 1:1).
const POLY_HEIGHTS = [0.85, 0.95, 1.0, 1.25] as const;
const POLY_RADII = [0.95, 0.92, 1.1, 1.2] as const;
const POLY_SIDES = [3, 4, 5, 6] as const;

export function polygonTierHalfHeight(level: number, scale = 1): number {
  const idx = Math.max(0, Math.min(3, Math.floor(Number.isFinite(level) ? level : 1) - 1));
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return (POLY_HEIGHTS[idx] * s) / 2;
}

/** Real Rapier3D mass per polygon tier (tank mass is TANK_BODY_MASS = 50). */
export function polygonBodyMassFor(level: number): number {
  const idx = Math.max(0, Math.min(3, Math.floor(Number.isFinite(level) ? level : 1) - 1));
  // Lv 1 Triangle = 9 (18% of tank), Lv 2 Square = 16 (32%),
  // Lv 3 Pentagon = 28 (56%), Lv 4 Hexagon = 48 (96% of tank).
  const masses = [9, 16, 28, 48] as const;
  return masses[idx];
}

function buildPolygonColliderDesc(R: RapierMod, level: number, scale: number): RapierColliderDesc {
  const idx = Math.max(0, Math.min(3, Math.floor(Number.isFinite(level) ? level : 1) - 1));
  const s = Math.max(0.2, Number.isFinite(scale) ? scale : 1);
  const halfH = (POLY_HEIGHTS[idx] * s) / 2;
  if (idx === 1) {
    // Tier 2 rounded square -> crisp cuboid matching 1.3 * scale width/depth.
    return R.ColliderDesc.cuboid(0.65 * s, halfH, 0.65 * s);
  }
  const sides = POLY_SIDES[idx];
  const r = POLY_RADII[idx] * s;
  const pts = new Float32Array(sides * 2 * 3);
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const bot = i * 3;
    pts[bot] = x;
    pts[bot + 1] = -halfH;
    pts[bot + 2] = z;
    const top = (sides + i) * 3;
    pts[top] = x;
    pts[top + 1] = halfH;
    pts[top + 2] = z;
  }
  return R.ColliderDesc.convexHull(pts) ?? R.ColliderDesc.cylinder(halfH, r * 0.85);
}

interface WallEntry {
  body: RapierRigidBody;
  collider: RapierCollider;
  def: WallColliderDef;
}
interface KinematicEntry {
  body: RapierRigidBody;
  collider: RapierCollider;
  def: KinematicBodyDef;
}
// Polygon anti-gravity hover & self-righting tuning (Rapier3D dynamic bodies).
export const POLYGON_HOVER_CLEARANCE = 0.16;
export const POLYGON_HOVER_BOB_AMP = 0.08;
export const POLYGON_HOVER_BOB_FREQ = 2.1;

interface DynamicPolygonEntry {
  body: RapierRigidBody;
  collider: RapierCollider;
  level: number;
  scale: number;
  mass: number;
  mode: 'authority' | 'replica';
  hoverPhase: number;
  targetX?: number;
  targetZ?: number;
  targetSpeed?: number;
  syncX?: number;
  syncY?: number;
  syncZ?: number;
  syncVx?: number;
  syncVy?: number;
  syncVz?: number;
  suppressSyncUntil: number;
}
interface DynamicWreckEntry {
  body: RapierRigidBody;
  collider: RapierCollider;
  id: number;
}
interface WallMeta {
  id: string;
  kind: WallColliderDef['kind'];
}
interface KinematicMeta {
  id: string;
  kind: KinematicBodyDef['kind'];
}
interface DynamicPolygonMeta {
  id: string;
}

export interface PhysicsStepResult {
  x: number;
  y: number;
  z: number;
  hullYaw: number;
  vx: number;
  vy: number;
  vz: number;
  /** Hull-space angular velocity: positive = hullYaw increasing (left). */
  angVel: number;
  speed: number;
  moving: boolean;
  ramContacts: RamContactEvent[];
  wallContacts: WallContactEvent[];
  /** Hull velocity captured before this step's substeps ran. */
  approachVx: number;
  approachVz: number;
}

export interface LocalPose {
  x: number;
  y: number;
  z: number;
  hullYaw: number;
  vx: number;
  vy: number;
  vz: number;
  speed: number;
  parked: boolean;
}

// Rapier3D WASM init is once-per-process; cache the promise.
let rapierInitPromise: Promise<RapierMod> | null = null;
function ensureRapier(): Promise<RapierMod> {
  if (!rapierInitPromise) {
    rapierInitPromise = (async () => {
      const mod = await import('@dimforge/rapier3d-compat');
      const R: RapierMod =
        (mod as unknown as { default?: RapierMod }).default ??
        (mod as unknown as RapierMod);
      await R.init();
      return R;
    })();
  }
  return rapierInitPromise;
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
function quatFromYaw(yaw: number): { x: number; y: number; z: number; w: number } {
  const half = finiteOr(yaw, 0) * 0.5;
  return { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
}
function yawFromQuat(q: { x: number; y: number; z: number; w: number }): number {
  return wrapAngle(Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z)));
}
function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}
function positiveOr(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}
function smooth01(value: number): number {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
}
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Drift engagement speed for a given (upgrade-scaled) base cruise speed. */
export function driftSpeedThresholdFor(baseMaxSpeed: number): number {
  const base = positiveOr(baseMaxSpeed, MAX_LINEAR_VELOCITY * BASE_CRUISE_SPEED_SCALE);
  return base * DRIFT_SPEED_FRACTION;
}

/** Forward carve floor while power-sliding through a fast stick direction change. */
export function driftCarvingFloor(touchAngleDelta: number): number {
  const a = Math.abs(Number.isFinite(touchAngleDelta) ? touchAngleDelta : 0);
  const taperStart = (Math.PI * 2) / 3; // 120°
  if (a <= taperStart) return 0.9;
  if (a >= Math.PI) return 0.55;
  return lerp(0.9, 0.55, (a - taperStart) / (Math.PI - taperStart));
}

export interface DriftIntensityParams {
  speed0: number;
  baseMaxSpeed: number;
  touchActive?: boolean;
  touchMag?: number;
  touchTurn?: number;
  touchAngleDelta?: number;
  keyTurn?: number;
}

function sharpTouchTurn(angle: number, fullAngle: number): number {
  return Number.isFinite(angle) ? smooth01((Math.abs(angle) - DRIFT_START_ANGLE) / (fullAngle - DRIFT_START_ANGLE)) : 0;
}

/** Only deliberate steering at speed can loosen lateral grip. */
export function driftIntensity(p: DriftIntensityParams): number {
  const threshold = driftSpeedThresholdFor(p.baseMaxSpeed);
  if (!Number.isFinite(p.speed0) || p.speed0 <= threshold) return 0;
  const speedFactor = smooth01((p.speed0 - threshold) / threshold);
  const keyboard = smooth01((Math.abs(clampUnit(p.keyTurn ?? 0)) - 0.2) / 0.6);
  const touch = p.touchActive && clamp01(p.touchMag ?? 0) > DRIFT_TOUCH_MAGNITUDE_MIN
    ? sharpTouchTurn(p.touchAngleDelta ?? 0, 1.48) : 0;
  return speedFactor * Math.max(keyboard, touch);
}

/** Ease into firmer braking as the glide slows, with full bite below 4.5 u/s. */
export function driftStopBrakeRate(speedAbs: number, reverseBraking: boolean): number {
  const s = Number.isFinite(speedAbs) ? speedAbs : 0;
  const glide = reverseBraking ? DRIFT_BRAKE_REVERSE_RATE : DRIFT_BRAKE_COAST_RATE;
  return lerp(15, glide, smooth01((s - 4.5) / 2.5));
}

export class PhysicsWorld2D {
  private readonly R: RapierMod;
  private readonly world: RapierWorld;
  private readonly eventQueue: RapierEventQueue;
  private readonly localBody: RapierRigidBody;
  private readonly localCollider: RapierCollider;
  private readonly localHandle: number;
  private localScale = 1;
  private throttle = 0;
  private straightMomentum = 0;
  private accumulator = 0;
  private simTime = 0;
  private parked = false;
  private disposed = false;
  private lastPose: LocalPose | null = null;
  private syncPending = false;
  private readonly walls = new Map<string, WallEntry>();
  private readonly wallMetaByHandle = new Map<number, WallMeta>();
  private readonly kinematics = new Map<string, KinematicEntry>();
  private readonly kinematicMetaByHandle = new Map<number, KinematicMeta>();
  private readonly dynamicPolygons = new Map<string, DynamicPolygonEntry>();
  private readonly dynamicPolygonMetaByHandle = new Map<number, DynamicPolygonMeta>();
  private readonly dynamicWrecks = new Map<number, DynamicWreckEntry>();
  private readonly staleHandles = new Set<number>();

  private constructor(
    R: RapierMod,
    world: RapierWorld,
    eventQueue: RapierEventQueue,
    localBody: RapierRigidBody,
    localCollider: RapierCollider,
  ) {
    this.R = R;
    this.world = world;
    this.eventQueue = eventQueue;
    this.localBody = localBody;
    this.localCollider = localCollider;
    this.localHandle = localCollider.handle;
  }

  static async create(
    initialX: number = SPAWN_POSITION[0],
    initialZ: number = SPAWN_POSITION[2],
    initialYaw: number = INITIAL_SPAWN_HULL_YAW,
  ): Promise<PhysicsWorld2D> {
    const R = await ensureRapier();
    const x = finiteOr(initialX, SPAWN_POSITION[0]);
    const z = finiteOr(initialZ, SPAWN_POSITION[2]);
    const yaw = finiteOr(initialYaw, INITIAL_SPAWN_HULL_YAW);
    const world = new R.World({ x: 0, y: PHYSICS_GRAVITY_Y, z: 0 });
    world.timestep = PHYSICS_FIXED_DT;
    const eventQueue = new R.EventQueue(true);

    // Infinite-feeling studio floor (top surface at exact y = 0).
    const floorBody = world.createRigidBody(
      R.RigidBodyDesc.fixed().setTranslation(0, -FLOOR_HALF_THICKNESS, 0),
    );
    world.createCollider(
      R.ColliderDesc.cuboid(FLOOR_HALF_EXTENT, FLOOR_HALF_THICKNESS, FLOOR_HALF_EXTENT)
        .setFriction(0.28)
        .setFrictionCombineRule(R.CoefficientCombineRule.Min)
        .setRestitution(0.32)
        .setRestitutionCombineRule(R.CoefficientCombineRule.Min)
        .setCollisionGroups(GROUND_GROUPS)
        .setSolverGroups(GROUND_GROUPS),
      floorBody,
    );

    const bodyDesc = R.RigidBodyDesc.dynamic()
      .setTranslation(x, TANK_GROUND_Y, z)
      .setRotation(quatFromYaw(yaw))
      .enabledRotations(false, true, false)
      .setLinearDamping(TANK_LINEAR_DAMPING)
      .setAngularDamping(TANK_ANGULAR_DAMPING)
      .setCanSleep(false)
      .setCcdEnabled(true);
    const localBody = world.createRigidBody(bodyDesc);

    const colliderDesc = R.ColliderDesc.cuboid(LOCAL_HALF_WIDTH, TANK_GROUND_Y, LOCAL_HALF_DEPTH)
      .setMass(TANK_BODY_MASS)
      .setFriction(0)
      .setFrictionCombineRule(R.CoefficientCombineRule.Min)
      .setRestitution(0)
      .setRestitutionCombineRule(R.CoefficientCombineRule.Min)
      .setCollisionGroups(LOCAL_TANK_GROUPS)
      .setSolverGroups(LOCAL_TANK_GROUPS)
      .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS);
    const localCollider = world.createCollider(colliderDesc, localBody);

    return new PhysicsWorld2D(R, world, eventQueue, localBody, localCollider);
  }

  // ------------------------------------------------------------------
  // Query filter predicates (stale-proxy gating lives here)
  // ------------------------------------------------------------------

  private isLiveWallHandle(handle: number): boolean {
    return !this.staleHandles.has(handle) && this.wallMetaByHandle.has(handle);
  }
  private isLiveKinematicHandle(handle: number): boolean {
    return !this.staleHandles.has(handle) && this.kinematicMetaByHandle.has(handle);
  }
  private isLiveDynamicPolygonHandle(handle: number): boolean {
    return !this.staleHandles.has(handle) && this.dynamicPolygonMetaByHandle.has(handle);
  }

  // ------------------------------------------------------------------
  // World sync: static walls, kinematic actors, dynamic 3D polygons & wrecks
  // ------------------------------------------------------------------

  syncWalls(walls: readonly WallColliderDef[]): void {
    if (this.disposed) return;
    const seen = new Set<string>();
    let changed = false;
    for (const w of walls) {
      if (!w || typeof w.id !== 'string') continue;
      seen.add(w.id);
      const halfY = w.kind === 'stash' && w.width <= 2.2 && w.depth <= 2.2
        ? STASH_CRATE_HALF_HEIGHT
        : WALL_HALF_HEIGHT;
      const existing = this.walls.get(w.id);
      if (!existing) {
        const body = this.world.createRigidBody(
          this.R.RigidBodyDesc.fixed()
            .setTranslation(finiteOr(w.x, 0), halfY, finiteOr(w.z, 0))
            .setCanSleep(true),
        );
        const collider = this.world.createCollider(
          this.R.ColliderDesc.cuboid(
            Math.max(w.width / 2, 0.001),
            halfY,
            Math.max(w.depth / 2, 0.001),
          )
            .setFriction(0.2)
            .setFrictionCombineRule(this.R.CoefficientCombineRule.Min)
            .setRestitution(0.35)
            .setRestitutionCombineRule(this.R.CoefficientCombineRule.Min)
            .setCollisionGroups(STATIC_WALL_GROUPS)
            .setSolverGroups(STATIC_WALL_GROUPS),
          body,
        );
        this.walls.set(w.id, {
          body,
          collider,
          def: { id: w.id, x: w.x, z: w.z, width: w.width, depth: w.depth, kind: w.kind },
        });
        this.wallMetaByHandle.set(collider.handle, { id: w.id, kind: w.kind });
        changed = true;
      } else if (
        existing.def.x !== w.x ||
        existing.def.z !== w.z ||
        existing.def.width !== w.width ||
        existing.def.depth !== w.depth ||
        existing.def.kind !== w.kind
      ) {
        existing.body.setTranslation(
          { x: finiteOr(w.x, 0), y: halfY, z: finiteOr(w.z, 0) },
          true,
        );
        existing.collider.setHalfExtents({
          x: Math.max(w.width / 2, 0.001),
          y: halfY,
          z: Math.max(w.depth / 2, 0.001),
        });
        existing.def = { id: w.id, x: w.x, z: w.z, width: w.width, depth: w.depth, kind: w.kind };
        this.wallMetaByHandle.set(existing.collider.handle, { id: w.id, kind: w.kind });
        changed = true;
      }
    }
    for (const [id, entry] of this.walls) {
      if (!seen.has(id)) {
        this.staleHandles.add(entry.collider.handle);
        this.world.removeRigidBody(entry.body);
        this.wallMetaByHandle.delete(entry.collider.handle);
        this.walls.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.syncPending = true;
      this.world.propagateModifiedBodyPositionsToColliders();
    }
  }

  /** Remove a wall immediately (same semantics as syncWalls without it). */
  removeWall(id: string): void {
    const entry = this.walls.get(id);
    if (!entry) return;
    this.staleHandles.add(entry.collider.handle);
    this.world.removeRigidBody(entry.body);
    this.wallMetaByHandle.delete(entry.collider.handle);
    this.walls.delete(id);
    this.syncPending = true;
  }

  syncKinematics(bodies: readonly KinematicBodyDef[]): void {
    if (this.disposed) return;
    const R = this.R;
    const seen = new Set<string>();
    let changed = false;
    for (const b of bodies) {
      if (!b || typeof b.id !== 'string') continue;
      seen.add(b.id);
      const halfY = positiveOr(b.halfHeight ?? TANK_GROUND_Y, TANK_GROUND_Y);
      const y = finiteOr(b.y ?? halfY, halfY);
      const rot = quatFromYaw(b.yaw);
      const existing = this.kinematics.get(b.id);
      if (!existing) {
        const body = this.world.createRigidBody(
          R.RigidBodyDesc.kinematicPositionBased()
            .setTranslation(finiteOr(b.x, 0), y, finiteOr(b.z, 0))
            .setRotation(rot)
            .setCanSleep(false),
        );
        const collider = this.world.createCollider(
          R.ColliderDesc.cuboid(
            Math.max(b.halfWidth, 0.001),
            halfY,
            Math.max(b.halfDepth, 0.001),
          )
            .setFriction(0)
            .setFrictionCombineRule(R.CoefficientCombineRule.Min)
            .setRestitution(0)
            .setRestitutionCombineRule(R.CoefficientCombineRule.Min)
            .setCollisionGroups(KINEMATIC_ACTOR_GROUPS)
            .setSolverGroups(KINEMATIC_ACTOR_GROUPS)
            .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS),
          body,
        );
        this.kinematics.set(b.id, {
          body,
          collider,
          def: { ...b },
        });
        this.kinematicMetaByHandle.set(collider.handle, { id: b.id, kind: b.kind });
        changed = true;
      } else {
        existing.body.setNextKinematicTranslation({
          x: finiteOr(b.x, 0),
          y,
          z: finiteOr(b.z, 0),
        });
        existing.body.setNextKinematicRotation(rot);
        if (
          existing.def.halfWidth !== b.halfWidth ||
          existing.def.halfDepth !== b.halfDepth ||
          existing.def.halfHeight !== b.halfHeight
        ) {
          existing.collider.setHalfExtents({
            x: Math.max(b.halfWidth, 0.001),
            y: halfY,
            z: Math.max(b.halfDepth, 0.001),
          });
          changed = true;
        }
        existing.def = { ...b };
        this.kinematicMetaByHandle.set(existing.collider.handle, {
          id: b.id,
          kind: b.kind,
        });
      }
    }
    for (const [id, entry] of this.kinematics) {
      if (!seen.has(id)) {
        this.staleHandles.add(entry.collider.handle);
        this.world.removeRigidBody(entry.body);
        this.kinematicMetaByHandle.delete(entry.collider.handle);
        this.kinematics.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.syncPending = true;
      this.world.propagateModifiedBodyPositionsToColliders();
    }
  }

  /** Sync nearby live polygons as REAL 3D dynamic rigid bodies in Rapier3D.
   *  Existing bodies keep their live Rapier3D momentum/spin/tumble untouched;
   *  only new polygons are spawned and out-of-range/dead polygons removed. */
  syncDynamicPolygons(defs: readonly DynamicPolygonDef[]): void {
    if (this.disposed) return;
    const R = this.R;
    const seen = new Set<string>();
    let changed = false;
    for (const d of defs) {
      if (!d || typeof d.id !== 'string') continue;
      seen.add(d.id);
      const existing = this.dynamicPolygons.get(d.id);
      if (!existing) {
        const halfH = polygonTierHalfHeight(d.level, d.scale);
        const defaultHoverY = halfH + POLYGON_HOVER_CLEARANCE;
        const startY = Math.max(halfH + 0.02, finiteOr(d.y, defaultHoverY));
        const body = this.world.createRigidBody(
          R.RigidBodyDesc.dynamic()
            .setTranslation(finiteOr(d.x, 0), startY, finiteOr(d.z, 0))
            .setRotation(quatFromYaw(d.yaw))
            .setLinearDamping(1.35)
            .setAngularDamping(1.45)
            .setCanSleep(false)
            .setCcdEnabled(true),
        );
        const colliderDesc = buildPolygonColliderDesc(R, d.level, d.scale)
          .setMass(positiveOr(d.mass, polygonBodyMassFor(d.level)))
          .setFriction(0.22)
          .setRestitution(0.36)
          .setCollisionGroups(DYNAMIC_PROP_GROUPS)
          .setSolverGroups(DYNAMIC_PROP_GROUPS)
          .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS);
        const collider = this.world.createCollider(colliderDesc, body);
        this.dynamicPolygons.set(d.id, {
          body,
          collider,
          level: d.level,
          scale: d.scale,
          mass: positiveOr(d.mass, polygonBodyMassFor(d.level)),
          mode: d.mode ?? 'authority',
          hoverPhase: finiteOr(d.hoverPhase, 0),
          targetX: d.targetX,
          targetZ: d.targetZ,
          targetSpeed: d.targetSpeed,
          syncX: d.syncX,
          syncY: d.syncY,
          syncZ: d.syncZ,
          syncVx: d.syncVx,
          syncVy: d.syncVy,
          syncVz: d.syncVz,
          suppressSyncUntil: 0,
        });
        this.dynamicPolygonMetaByHandle.set(collider.handle, { id: d.id });
        changed = true;
      } else {
        // Update mode & steering/sync targets without interrupting live 3D momentum.
        existing.mode = d.mode ?? 'authority';
        if (d.hoverPhase !== undefined && Number.isFinite(d.hoverPhase)) {
          existing.hoverPhase = d.hoverPhase;
        }
        existing.targetX = d.targetX;
        existing.targetZ = d.targetZ;
        existing.targetSpeed = d.targetSpeed;
        existing.syncX = d.syncX;
        existing.syncY = d.syncY;
        existing.syncZ = d.syncZ;
        existing.syncVx = d.syncVx;
        existing.syncVy = d.syncVy;
        existing.syncVz = d.syncVz;
      }
    }
    for (const [id, entry] of this.dynamicPolygons) {
      if (!seen.has(id)) {
        this.staleHandles.add(entry.collider.handle);
        this.world.removeRigidBody(entry.body);
        this.dynamicPolygonMetaByHandle.delete(entry.collider.handle);
        this.dynamicPolygons.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.syncPending = true;
      this.world.propagateModifiedBodyPositionsToColliders();
    }
  }

  /** Immediately remove a dynamic polygon (e.g. on kill) so it stops colliding NOW. */
  removeDynamicPolygon(id: string): void {
    if (this.disposed) return;
    const entry = this.dynamicPolygons.get(id);
    if (!entry) return;
    this.staleHandles.add(entry.collider.handle);
    this.world.removeRigidBody(entry.body);
    this.dynamicPolygonMetaByHandle.delete(entry.collider.handle);
    this.dynamicPolygons.delete(id);
    this.syncPending = true;
  }

  /** Teleport/re-seat an existing dynamic polygon (e.g. unit test placement). */
  setDynamicPolygonPose(id: string, x: number, y: number, z: number, vx = 0, vy = 0, vz = 0): void {
    const entry = this.dynamicPolygons.get(id);
    if (!entry || this.disposed) return;
    entry.body.setTranslation({ x: finiteOr(x, 0), y: finiteOr(y, 0.5), z: finiteOr(z, 0) }, true);
    entry.body.setLinvel({ x: finiteOr(vx, 0), y: finiteOr(vy, 0), z: finiteOr(vz, 0) }, true);
    this.world.propagateModifiedBodyPositionsToColliders();
  }

  /** Apply a real 3D physical impulse & torque kick to a dynamic polygon
   *  (e.g. shield shatter shockwave or high-speed wedge flip). */
  applyDynamicPolygonImpulse(
    id: string,
    ix: number,
    iy: number,
    iz: number,
    tx = 0,
    ty = 0,
    tz = 0,
  ): void {
    const entry = this.dynamicPolygons.get(id);
    if (!entry || this.disposed) return;
    if (Number.isFinite(ix) && Number.isFinite(iy) && Number.isFinite(iz)) {
      entry.body.applyImpulse({ x: ix, y: iy, z: iz }, true);
    }
    if (Number.isFinite(tx) && Number.isFinite(ty) && Number.isFinite(tz) && (tx || ty || tz)) {
      entry.body.applyTorqueImpulse({ x: tx, y: ty, z: tz }, true);
    }
  }

  /** Read back live 3D poses for all simulated dynamic polygons. */
  getDynamicPolygonPoses(): DynamicBodyPose[] {
    if (this.disposed || this.dynamicPolygons.size === 0) return [];
    const out: DynamicBodyPose[] = [];
    for (const [id, entry] of this.dynamicPolygons) {
      const t = entry.body.translation();
      const r = entry.body.rotation();
      const v = entry.body.linvel();
      out.push({
        id,
        x: t.x,
        y: t.y,
        z: t.z,
        vx: v.x,
        vy: v.y,
        vz: v.z,
        qx: r.x,
        qy: r.y,
        qz: r.z,
        qw: r.w,
        speed: Math.hypot(v.x, v.y, v.z),
      });
    }
    return out;
  }

  hasDynamicPolygon(id: string): boolean {
    return this.dynamicPolygons.has(id);
  }

  /** Pause replica soft-spring pull briefly after a local ram/shove so the
   *  local player feels 0 ms response while the entityImpulse reaches authority. */
  suppressDynamicPolygonSync(id: string, durationS = 0.28): void {
    const entry = this.dynamicPolygons.get(id);
    if (!entry || this.disposed) return;
    const dur = Number.isFinite(durationS) && durationS > 0 ? durationS : 0;
    entry.suppressSyncUntil = Math.max(entry.suppressSyncUntil, this.simTime + dur);
  }

  getDynamicPolygonPose(id: string): DynamicBodyPose | null {
    const entry = this.dynamicPolygons.get(id);
    if (!entry || this.disposed) return null;
    const t = entry.body.translation();
    const r = entry.body.rotation();
    const v = entry.body.linvel();
    return {
      id,
      x: t.x,
      y: t.y,
      z: t.z,
      vx: v.x,
      vy: v.y,
      vz: v.z,
      qx: r.x,
      qy: r.y,
      qz: r.z,
      qw: r.w,
      speed: Math.hypot(v.x, v.y, v.z),
    };
  }

  /** Spawn a real 3D dynamic tumbling wreck body (collides with walls & floor). */
  spawnDynamicWreck(def: DynamicWreckSpawnDef): void {
    if (this.disposed) return;
    if (this.dynamicWrecks.has(def.id)) this.removeDynamicWreck(def.id);
    const R = this.R;
    const s = Math.max(0.2, finiteOr(def.scale, 1));
    const startY = Math.max(0.45 * s, finiteOr(def.y, 0.55));
    const body = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(finiteOr(def.x, 0), startY, finiteOr(def.z, 0))
        .setRotation(quatFromYaw(def.yaw))
        .setLinvel(finiteOr(def.vx, 0), finiteOr(def.vy, 9), finiteOr(def.vz, 0))
        .setAngvel({ x: finiteOr(def.angVx, 3.5), y: finiteOr(def.angVy, 2.2), z: finiteOr(def.angVz, 2.8) })
        .setLinearDamping(0.35)
        .setAngularDamping(0.25)
        .setCanSleep(false)
        .setCcdEnabled(true),
    );
    const colliderDesc = def.kind === 'polygon'
      ? buildPolygonColliderDesc(R, def.polygonLevel ?? 1, s)
      : R.ColliderDesc.cuboid(LOCAL_HALF_WIDTH * s * 0.85, 0.42 * s, LOCAL_HALF_DEPTH * s * 0.85);
    colliderDesc
      .setMass(def.kind === 'polygon' ? polygonBodyMassFor(def.polygonLevel ?? 1) : 24 * s)
      .setFriction(0.28)
      .setRestitution(0.48)
      .setCollisionGroups(WRECK_GROUPS)
      .setSolverGroups(WRECK_GROUPS);
    const collider = this.world.createCollider(colliderDesc, body);
    this.dynamicWrecks.set(def.id, { body, collider, id: def.id });
    this.syncPending = true;
  }

  removeDynamicWreck(id: number): void {
    const entry = this.dynamicWrecks.get(id);
    if (!entry || this.disposed) return;
    this.staleHandles.add(entry.collider.handle);
    this.world.removeRigidBody(entry.body);
    this.dynamicWrecks.delete(id);
  }

  getDynamicWreckPose(id: number): DynamicBodyPose | null {
    const entry = this.dynamicWrecks.get(id);
    if (!entry || this.disposed) return null;
    const t = entry.body.translation();
    const r = entry.body.rotation();
    const v = entry.body.linvel();
    return {
      id: String(id),
      x: t.x,
      y: t.y,
      z: t.z,
      vx: v.x,
      vy: v.y,
      vz: v.z,
      qx: r.x,
      qy: r.y,
      qz: r.z,
      qw: r.w,
      speed: Math.hypot(v.x, v.y, v.z),
    };
  }

  // ------------------------------------------------------------------
  // Stepping: tuned arcade tank drive + real 3D dynamic world
  // ------------------------------------------------------------------

  step(input: TankDriveInput, dt: number): PhysicsStepResult {
    if (this.disposed) {
      const pose = this.lastPose ?? {
        x: 0, y: TANK_GROUND_Y, z: 0, hullYaw: 0, vx: 0, vy: 0, vz: 0, speed: 0, parked: this.parked,
      };
      return {
        x: pose.x, y: pose.y, z: pose.z, hullYaw: pose.hullYaw, vx: 0, vy: 0, vz: 0, angVel: 0,
        speed: 0, moving: false, ramContacts: [], wallContacts: [], approachVx: 0, approachVz: 0,
      };
    }
    const body = this.localBody;
    const startVel = body.linvel();
    const approachVx = startVel.x;
    const approachVz = startVel.z;
    const ramContacts: RamContactEvent[] = [];
    const wallContacts: WallContactEvent[] = [];
    const ramSeen = new Set<string>();

    if (this.syncPending) {
      this.syncPending = false;
      this.staleHandles.clear();
      this.rawStep(ramContacts, ramSeen, wallContacts);
    }

    const clampedDt = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0;
    this.accumulator += clampedDt;
    const targetYaw = input?.touchActive && Number.isFinite(input.touchAngleDelta)
      ? yawFromQuat(body.rotation()) + (input.touchAngleDelta as number) : undefined;
    let guard = 0;
    while (this.accumulator + 1e-9 >= PHYSICS_FIXED_DT && guard < 16) {
      this.accumulator -= PHYSICS_FIXED_DT;
      guard += 1;
      this.substep(input, targetYaw, PHYSICS_FIXED_DT, ramContacts, ramSeen, wallContacts);
    }
    if (guard >= 16) this.accumulator = 0;

    const pose = this.getLocalPose();
    const vel = body.linvel();
    const hullAngVel = body.angvel().y;
    return {
      x: pose.x,
      y: pose.y,
      z: pose.z,
      hullYaw: pose.hullYaw,
      vx: vel.x,
      vy: vel.y,
      vz: vel.z,
      angVel: hullAngVel,
      speed: pose.speed,
      moving: vel.x * vel.x + vel.z * vel.z > 0.1 || Math.abs(hullAngVel) > 0.1,
      ramContacts,
      wallContacts,
      approachVx,
      approachVz,
    };
  }

  private rawStep(
    ramContacts: RamContactEvent[], ramSeen: Set<string>, wallContacts: WallContactEvent[],
  ): void {
    const pre = this.localBody.linvel();
    this.world.step(this.eventQueue);
    this.drainContacts(ramContacts, ramSeen, wallContacts, pre.x, pre.z);
  }

  private substep(
    input: TankDriveInput,
    targetYaw: number | undefined,
    stepDt: number,
    ramContacts: RamContactEvent[],
    ramSeen: Set<string>,
    wallContacts: WallContactEvent[],
  ): void {
    if (this.disposed) return;
    const body = this.localBody;

    if (!this.parked) {
      const vel0 = body.linvel();
      const vx0 = vel0.x;
      const vz0 = vel0.z;
      const hullAngVel0 = body.angvel().y;
      const hullYaw = yawFromQuat(body.rotation());
      const fx = Math.sin(hullYaw);
      const fz = Math.cos(hullYaw);
      const mass = body.mass();
      const restY = TANK_GROUND_Y * this.localScale;
      const airHeight = Math.max(0, body.translation().y - restY);
      const traction = airHeight > 0.18 ? 0.35 : 1;

      let applyingForce = false;
      let applyingTorque = false;

      const demand = input?.handbrake === true ? 0 : clampUnit(input?.demand ?? 0);
      const handbrake = input?.handbrake === true;
      const speedMultiplier = positiveOr(input?.speedMultiplier ?? 1, 1);
      const charge = clamp01(input?.shieldCharge ?? 0);
      const effectiveTurn = positiveOr(input?.turnMultiplier ?? 1, 1) * (1 + 0.30 * charge);
      const stopScale = 1 - 0.38 * charge;
      const touchActive = input?.touchActive === true;
      const keyTurn = clampUnit(input?.keyTurn ?? 0);
      const touchTurn = touchActive ? clampUnit(input?.touchTurn ?? 0) : 0;
      const touchMag = touchActive
        ? clamp01(
            Number.isFinite(input?.touchMagnitude)
              ? (input.touchMagnitude as number)
              : Math.max(Math.abs(demand), Math.abs(touchTurn)),
          )
        : 0;
      const error = targetYaw === undefined ? 0 : targetYaw - hullYaw;
      const touchAngleDelta = Math.atan2(Math.sin(error), Math.cos(error));
      const approaching = hullAngVel0 * touchAngleDelta > 0 && Math.abs(hullAngVel0) > 0.08;
      const aligned = targetYaw !== undefined &&
        Math.abs(touchAngleDelta) < (approaching ? 0.01 : TOUCH_DEADBAND);
      const turnCmd = Math.max(Math.abs(keyTurn), aligned ? 0 : Math.abs(touchTurn));
      const longitudinal = vx0 * fx + vz0 * fz;
      const speed0 = Math.hypot(vx0, vz0);

      const baseMaxSpeed = MAX_LINEAR_VELOCITY * BASE_CRUISE_SPEED_SCALE * speedMultiplier;
      const driftThreshold = driftSpeedThresholdFor(baseMaxSpeed);

      const carveEngage =
        touchActive && touchMag > DRIFT_TOUCH_MAGNITUDE_MIN && speed0 > driftThreshold
          ? sharpTouchTurn(touchAngleDelta, 1) *
            smooth01((speed0 - driftThreshold) / (baseMaxSpeed * 0.17))
          : 0;
      const carveDemand = touchMag * driftCarvingFloor(touchAngleDelta);
      const effectiveDemand =
        carveEngage > 0
          ? lerp(demand, Math.max(demand, carveDemand), carveEngage)
          : demand;

      const drift = handbrake
        ? Math.max(
            smooth01((speed0 - driftThreshold * 0.55) / Math.max(1, driftThreshold)),
            driftIntensity({ speed0, baseMaxSpeed, touchActive, touchMag, touchAngleDelta, keyTurn }),
          )
        : driftIntensity({
            speed0,
            baseMaxSpeed,
            touchActive,
            touchMag,
            touchAngleDelta,
            keyTurn,
          });
      const baseGripRate = lerp(LATERAL_GRIP_RATE, DRIFT_LATERAL_GRIP_RATE, drift);
      const gripRate = (handbrake && speed0 > driftThreshold * 0.55 ? baseGripRate * 0.72 : baseGripRate) * traction;
      // Right vector = (-fz, 0, fx). Lateral slip along (-fz, fx):
      // wait: in 2D slip = vx0 * fz - vz0 * fx, impulse = (-fz * grip, fx * grip).
      // Checking dot((-fz, fx), (vx0, vz0)) = -fz*vx0 + fx*vz0 = -slip,
      // so adding (-fz * grip, fx * grip) opposes slip identically!
      const slip = vx0 * fz - vz0 * fx;
      if (Math.abs(slip) > 0.01) {
        const grip = slip * (1 - Math.exp(-gripRate * stepDt)) * mass;
        body.applyImpulse({ x: -fz * grip, y: 0, z: fx * grip }, true);
      }

      const turnTorque = TURN_TORQUE * effectiveTurn * lerp(1, DRIFT_TURN_BOOST, drift);
      const maxAngVel = MAX_ANGULAR_VELOCITY * effectiveTurn * lerp(1, DRIFT_ANGVEL_BOOST, drift);

      const drivingForward = effectiveDemand > 0.35 && longitudinal > baseMaxSpeed * 0.35;
      if (drivingForward) {
        const absAng = Math.abs(hullAngVel0);
        if (absAng < 0.45 && turnCmd < 0.2) {
          this.straightMomentum = Math.min(
            1,
            this.straightMomentum + stepDt / MOMENTUM_BUILD_SECONDS,
          );
        } else if (absAng < 1.0 && turnCmd < 0.55) {
          this.straightMomentum = Math.max(
            0,
            this.straightMomentum - MOMENTUM_GENTLE_TURN_DECAY * stepDt * stopScale,
          );
        } else {
          this.straightMomentum = Math.max(
            0,
            this.straightMomentum - MOMENTUM_SHARP_TURN_DECAY * stepDt,
          );
        }
      } else {
        this.straightMomentum = Math.max(
          0,
          this.straightMomentum - MOMENTUM_STOP_DECAY * stepDt * stopScale,
        );
      }

      const m = this.straightMomentum;
      const momentumCurve = m * m * (3 - 2 * m);
      const overdriveScale = 1 + (STRAIGHT_MOMENTUM_MAX_BONUS + 0.05 * charge) * momentumCurve;
      const maxSpeed = baseMaxSpeed * overdriveScale;

      if (Math.abs(effectiveDemand) > 0.001 && effectiveDemand * longitudinal >= -0.05) {
        const startup = driveStartupProfile(input?.heaviness ?? 0);
        const demandSign = Math.sign(effectiveDemand);
        const launchFloor = startup.launchFloor * Math.abs(effectiveDemand);
        if (this.throttle * demandSign < launchFloor) {
          this.throttle = demandSign * launchFloor;
        }
        this.throttle += (effectiveDemand - this.throttle) * (1 - Math.exp(-startup.rampRate * stepDt));

        const targetSpeed =
          effectiveDemand > 0
            ? maxSpeed * Math.abs(effectiveDemand)
            : baseMaxSpeed * 0.78 * Math.abs(effectiveDemand);
        const absLong = Math.abs(longitudinal);
        const approachRatio =
          targetSpeed > 0.01 ? Math.max(0, Math.min(1, (targetSpeed - absLong) / (targetSpeed * 0.28))) : 0;
        const driveGain = 0.55 + 0.45 * approachRatio;
        const momentumThrust = effectiveDemand > 0 ? 1 + 0.35 * momentumCurve : 1;
        const impulse =
          MOVE_FORCE *
          DRIVE_ACCEL_FORCE_SCALE *
          startup.accelScale *
          speedMultiplier *
          momentumThrust *
          driveGain *
          this.throttle *
          traction *
          stepDt;
        body.applyImpulse({ x: fx * impulse, y: 0, z: fz * impulse }, true);
        applyingForce = true;
      } else {
        this.throttle = 0;
      }

      // Critically damped heading control in hull space (+Y = left turn).
      if (touchActive && !aligned && Math.abs(touchTurn) > 0.001) {
        const omega = TOUCH_RESPONSE * Math.sqrt(effectiveTurn);
        const angle = targetYaw === undefined ? touchTurn : touchAngleDelta;
        const acceleration = omega * omega * angle - 2 * omega * hullAngVel0;
        body.setAngvel({ x: 0, y: hullAngVel0 + acceleration * stepDt, z: 0 }, true);
        applyingTorque = true;
      }

      // Keyboard steering (+1 = left/A = hullYaw increasing = +Y torque).
      if (Math.abs(keyTurn) > 0.001) {
        body.applyTorqueImpulse({ x: 0, y: keyTurn * turnTorque * stepDt, z: 0 }, true);
        applyingTorque = true;
      }

      if (!applyingTorque && hullAngVel0 !== 0) {
        const yawRate = speed0 <= driftThreshold ? 0 : hullAngVel0 * Math.exp(-ANGULAR_STOP_RATE * stepDt);
        body.setAngvel({ x: 0, y: Math.abs(yawRate) < 0.03 ? 0 : yawRate, z: 0 }, true);
      }

      if (!applyingForce && Math.abs(longitudinal) > 0.001) {
        const reverseBraking = Math.abs(effectiveDemand) > 0.001;
        const baseRate = driftStopBrakeRate(Math.abs(longitudinal), reverseBraking);
        const rate = (handbrake && Math.abs(longitudinal) > 3.5 ? baseRate * 0.82 : baseRate) * traction;
        const brake = Math.min(
          Math.abs(longitudinal),
          (Math.abs(longitudinal) * rate * stepDt + 2 * traction * stepDt) * stopScale,
        );
        const impulse = -Math.sign(longitudinal) * brake * mass;
        body.applyImpulse({ x: fx * impulse, y: 0, z: fz * impulse }, true);
      }

      // Horizontal velocity clamp (preserves vertical vy for real 3D hops/gravity!).
      const vel1 = body.linvel();
      let activeMaxSpeed = maxSpeed;
      if (applyingForce) {
        if (touchActive && touchMag > 0.05) {
          activeMaxSpeed = Math.min(maxSpeed, maxSpeed * touchMag);
        } else if (Math.abs(effectiveDemand) < 0.999) {
          activeMaxSpeed = Math.min(
            maxSpeed,
            (effectiveDemand > 0 ? maxSpeed : baseMaxSpeed * 0.78) * Math.abs(effectiveDemand),
          );
        }
      }
      const speed1 = Math.hypot(vel1.x, vel1.z);
      if (speed1 > activeMaxSpeed && speed1 > 0) {
        const s = activeMaxSpeed / speed1;
        body.setLinvel({ x: vel1.x * s, y: vel1.y, z: vel1.z * s }, true);
      }
      const hullAngVel1 = body.angvel().y;
      if (Math.abs(hullAngVel1) > maxAngVel) {
        body.setAngvel({ x: 0, y: Math.sign(hullAngVel1) * maxAngVel, z: 0 }, true);
      }
    }

    this.simTime += stepDt;
    this.stepDynamicPolygons(stepDt);

    this.rawStep(ramContacts, ramSeen, wallContacts);
  }

  /** Step anti-gravity hover, self-righting torque, ambient spin, authority
   *  wander/aggro thrust, and replica soft-spring reconciliation for all live
   *  Rapier3D dynamic polygons. Gentle enough that any ram/blast sends them
   *  flipping & bouncing naturally under real gravity before floating back up. */
  private stepDynamicPolygons(stepDt: number): void {
    if (this.dynamicPolygons.size === 0) return;
    for (const entry of this.dynamicPolygons.values()) {
      const body = entry.body;
      const t = body.translation();
      const v = body.linvel();
      const q = body.rotation();
      const av = body.angvel();
      const mass = entry.mass;
      const halfH = polygonTierHalfHeight(entry.level, entry.scale);
      if (t.y < halfH * 0.45) {
        body.setTranslation({ x: t.x, y: halfH, z: t.z }, true);
      }

      // World-space local +Y up axis from unit quaternion q.
      const upX = 2 * (q.x * q.y - q.w * q.z);
      const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
      const upZ = 2 * (q.y * q.z + q.w * q.x);

      // 1. Anti-gravity hover spring (active near floor/hover height, fades out
      //    smoothly when launched high or moving fast vertically so ballistic
      //    arcs & wall bounces play out under real -24 m/s² gravity).
      const hoverY =
        halfH +
        POLYGON_HOVER_CLEARANCE +
        Math.sin(this.simTime * POLYGON_HOVER_BOB_FREQ + entry.hoverPhase) * POLYGON_HOVER_BOB_AMP;
      const heightExcess = Math.max(0, t.y - (halfH + 0.55));
      const heightBlend = Math.max(0, 1 - heightExcess / 0.45);
      const vyBlend = Math.max(0, 1 - Math.max(0, Math.abs(v.y) - 2.2) / 2.6);
      const hoverBlend = heightBlend * vyBlend;
      if (hoverBlend > 0.01) {
        // Counter gravity + critically damped vertical spring toward hoverY.
        const errY = hoverY - t.y;
        const accelY = (-PHYSICS_GRAVITY_Y + errY * 26 - v.y * 8.5) * hoverBlend;
        const clampedAccelY = Math.max(-14, Math.min(46, accelY));
        body.applyImpulse({ x: 0, y: clampedAccelY * mass * stepDt, z: 0 }, true);
      }

      // 2. Magnetic upright righting torque + cozy idle Y spin (fades out while
      //    tumbling fast in mid-air so slammed polygons spin freely).
      const tumbleRate = Math.hypot(av.x, av.z);
      const rightBlend = heightBlend * Math.max(0, 1 - Math.max(0, tumbleRate - 3.5) / 4.0);
      if (rightBlend > 0.01 && upY < 0.998) {
        // Right-handed cross product up × (0, 1, 0) = (-upZ, 0, +upX);
        // normalize & scale by tilt angle so even a 180°-inverted polygon
        // smoothly flips upright (escapes the sin(π) = 0 equilibrium).
        const sinTilt = Math.hypot(upX, upZ);
        const angle = Math.acos(Math.max(-1, Math.min(1, upY)));
        let axisX = 1;
        let axisZ = 0;
        if (sinTilt > 0.08) {
          axisX = -upZ / sinTilt;
          axisZ = upX / sinTilt;
        }
        const kRight = 10.5 * angle * mass * rightBlend * stepDt;
        body.applyTorqueImpulse({ x: axisX * kRight, y: 0, z: axisZ * kRight }, true);
      }
      const horizSpeed = Math.hypot(v.x, v.z);
      if (hoverBlend > 0.4 && upY > 0.8 && horizSpeed < 3.5) {
        const spinSign = Math.sin(entry.hoverPhase * 3.1) >= 0 ? 1 : -1;
        const desiredSpin = spinSign * (0.62 - (entry.level - 1) * 0.08);
        const spinImpulseY = (desiredSpin - av.y) * mass * 0.32 * stepDt;
        body.applyTorqueImpulse({ x: 0, y: spinImpulseY, z: 0 }, true);
      }

      // 3. Authority wander/aggro propulsion OR Replica soft-spring sync.
      if (entry.mode === 'authority') {
        if (
          entry.targetX !== undefined &&
          entry.targetZ !== undefined &&
          entry.targetSpeed !== undefined &&
          entry.targetSpeed > 0 &&
          hoverBlend > 0.35 &&
          upY > 0.65 &&
          horizSpeed < entry.targetSpeed + 1.4
        ) {
          const dx = entry.targetX - t.x;
          const dz = entry.targetZ - t.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.25) {
            const desiredVx = (dx / dist) * entry.targetSpeed;
            const desiredVz = (dz / dist) * entry.targetSpeed;
            const blend = 1 - Math.exp(-2.8 * stepDt);
            const dvx = (desiredVx - v.x) * blend;
            const dvz = (desiredVz - v.z) * blend;
            body.applyImpulse({ x: dvx * mass, y: 0, z: dvz * mass }, true);
          }
        }
      } else if (
        this.simTime >= entry.suppressSyncUntil &&
        entry.syncX !== undefined &&
        entry.syncZ !== undefined
      ) {
        const errX = entry.syncX - t.x;
        const errZ = entry.syncZ - t.z;
        const targetY = entry.syncY !== undefined && Number.isFinite(entry.syncY) ? entry.syncY : hoverY;
        const errY = targetY - t.y;
        const horizErr = Math.hypot(errX, errZ);
        if (horizErr > 8.5) {
          body.setTranslation({ x: entry.syncX, y: Math.max(halfH, targetY), z: entry.syncZ }, true);
          body.setLinvel(
            { x: finiteOr(entry.syncVx, 0), y: finiteOr(entry.syncVy, 0), z: finiteOr(entry.syncVz, 0) },
            true,
          );
        } else if (horizErr > 0.14 || Math.abs(errY) > 0.22) {
          const svx = finiteOr(entry.syncVx, 0);
          const svy = finiteOr(entry.syncVy, 0);
          const svz = finiteOr(entry.syncVz, 0);
          const pullRate = horizErr > 2.0 ? 7.5 : 4.5;
          const goalVx = svx + Math.max(-18, Math.min(18, errX * 4.2));
          const goalVz = svz + Math.max(-18, Math.min(18, errZ * 4.2));
          const goalVy = Math.abs(errY) > 0.22 ? svy + Math.max(-12, Math.min(12, errY * 3.8)) : v.y;
          const alpha = 1 - Math.exp(-pullRate * stepDt);
          body.setLinvel(
            {
              x: v.x + (goalVx - v.x) * alpha,
              y: v.y + (goalVy - v.y) * alpha,
              z: v.z + (goalVz - v.z) * alpha,
            },
            true,
          );
        }
      }
    }
  }

  private drainContacts(
    ramContacts: RamContactEvent[],
    ramSeen: Set<string>,
    wallContacts: WallContactEvent[],
    preVx: number,
    preVz: number,
  ): void {
    this.eventQueue.drainCollisionEvents((handle1, handle2, started) => {
      if (!started) return;
      let otherHandle: number | null = null;
      if (handle1 === this.localHandle) otherHandle = handle2;
      else if (handle2 === this.localHandle) otherHandle = handle1;
      if (otherHandle === null) return;
      if (this.parked) return;
      const wallMeta = this.wallMetaByHandle.get(otherHandle);
      if (wallMeta) {
        const wall = this.walls.get(wallMeta.id)?.def;
        if (!wall) return;
        const tank = this.localBody.translation();
        const dx = tank.x - wall.x;
        const dz = tank.z - wall.z;
        const xFace = Math.abs(dx) - wall.width / 2 >= Math.abs(dz) - wall.depth / 2;
        const nx = xFace ? (dx < 0 ? -1 : 1) : 0;
        const nz = xFace ? 0 : (dz < 0 ? -1 : 1);
        const impactSpeed = Math.max(0, -(preVx * nx + preVz * nz));
        const prior = wallContacts.find(c => c.wallId === wall.id);
        if (!prior) {
          wallContacts.push({ wallId: wall.id, wallKind: wall.kind, nx, nz, impactSpeed });
        } else if (impactSpeed > prior.impactSpeed) {
          prior.nx = nx;
          prior.nz = nz;
          prior.impactSpeed = impactSpeed;
        }
        return;
      }
      const dynPolyMeta = this.dynamicPolygonMetaByHandle.get(otherHandle);
      if (dynPolyMeta && !ramSeen.has(dynPolyMeta.id)) {
        ramSeen.add(dynPolyMeta.id);
        const entry = this.dynamicPolygons.get(dynPolyMeta.id);
        if (!entry) return;
        const t = entry.body.translation();
        ramContacts.push({
          otherId: dynPolyMeta.id,
          otherKind: 'entity',
          otherX: t.x,
          otherZ: t.z,
        });
        return;
      }
      const meta = this.kinematicMetaByHandle.get(otherHandle);
      if (!meta || ramSeen.has(meta.id)) return;
      ramSeen.add(meta.id);
      const entry = this.kinematics.get(meta.id);
      if (!entry) return;
      const t = entry.body.translation();
      ramContacts.push({
        otherId: meta.id,
        otherKind: meta.kind,
        otherX: t.x,
        otherZ: t.z,
      });
    });
  }

  // ------------------------------------------------------------------
  // Park / teleport / impulse / scale / pose
  // ------------------------------------------------------------------

  parkLocalTank(): void {
    if (this.disposed || this.parked) return;
    this.throttle = 0;
    this.straightMomentum = 0;
    this.localBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.localBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.localCollider.setCollisionGroups(0);
    this.localCollider.setEnabled(false);
    this.localBody.setEnabled(false);
    this.parked = true;
    this.lastPose = this.getLocalPose();
  }

  teleportLocalTank(x: number, z: number, hullYaw?: number): void {
    if (this.disposed) return;
    const yaw = Number.isFinite(hullYaw)
      ? (hullYaw as number)
      : yawFromQuat(this.localBody.rotation());
    this.localBody.setEnabled(true);
    this.localCollider.setEnabled(true);
    this.localCollider.setCollisionGroups(LOCAL_TANK_GROUPS);
    this.parked = false;
    this.localBody.setTranslation(
      { x: finiteOr(x, 0), y: TANK_GROUND_Y * this.localScale, z: finiteOr(z, 0) },
      true,
    );
    this.localBody.setRotation(quatFromYaw(yaw), true);
    this.localBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.localBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.throttle = 0;
    this.straightMomentum = 0;
    this.accumulator = 0;
    this.world.propagateModifiedBodyPositionsToColliders();
    this.lastPose = this.getLocalPose();
  }

  /** Normalized [0, 1] straight-line overdrive momentum built while cruising. */
  getStraightMomentum(): number {
    return this.straightMomentum;
  }

  /** Apply a real 3D impulse (world XZ + optional upward Y hop!) to the local tank. */
  applyLocalImpulse(ix: number, iz: number, iy = 0): void {
    if (this.disposed || this.parked) return;
    if (!Number.isFinite(ix) || !Number.isFinite(iz)) return;
    const up = Number.isFinite(iy) ? iy : 0;
    this.localBody.applyImpulse({ x: ix, y: up, z: iz }, true);
  }

  /** Set the local hull horizontal velocity (preserves vertical vy unless provided). */
  setLocalVelocity(vx: number, vz: number, vy?: number): void {
    if (this.disposed || this.parked) return;
    if (!Number.isFinite(vx) || !Number.isFinite(vz)) return;
    const curY = vy !== undefined && Number.isFinite(vy) ? vy : this.localBody.linvel().y;
    this.localBody.setLinvel({ x: vx, y: curY, z: vz }, true);
  }

  /** Immediately remove a kinematic OR dynamic polygon body from the world. */
  removeKinematic(id: string): void {
    if (this.disposed) return;
    if (this.dynamicPolygons.has(id)) {
      this.removeDynamicPolygon(id);
      return;
    }
    const entry = this.kinematics.get(id);
    if (!entry) return;
    this.staleHandles.add(entry.collider.handle);
    this.world.removeRigidBody(entry.body);
    this.kinematicMetaByHandle.delete(entry.collider.handle);
    this.kinematics.delete(id);
    this.syncPending = true;
  }

  setLocalTankScale(scale: number): void {
    if (this.disposed || !Number.isFinite(scale) || scale <= 0) return;
    this.localScale = scale;
    const halfY = TANK_GROUND_Y * scale;
    this.localCollider.setHalfExtents({
      x: LOCAL_HALF_WIDTH * scale,
      y: halfY,
      z: LOCAL_HALF_DEPTH * scale,
    });
    const t = this.localBody.translation();
    if (t.y < halfY) {
      this.localBody.setTranslation({ x: t.x, y: halfY, z: t.z }, true);
    }
    // Pin mass so drive feel (impulse/mass) stays consistent across scales.
    this.localCollider.setMass(TANK_BODY_MASS);
    this.syncPending = true;
  }

  getLocalPose(): LocalPose {
    if (this.disposed) {
      return this.lastPose ?? {
        x: 0, y: TANK_GROUND_Y, z: 0, hullYaw: 0, vx: 0, vy: 0, vz: 0, speed: 0, parked: this.parked,
      };
    }
    const t = this.localBody.translation();
    const v = this.localBody.linvel();
    const pose: LocalPose = {
      x: t.x,
      y: t.y,
      z: t.z,
      hullYaw: yawFromQuat(this.localBody.rotation()),
      vx: v.x,
      vy: v.y,
      vz: v.z,
      speed: Math.hypot(v.x, v.z),
      parked: this.parked,
    };
    this.lastPose = pose;
    return pose;
  }

  // ------------------------------------------------------------------
  // Queries: true 3D shell raycast + peer-witness verification
  // ------------------------------------------------------------------

  castShellRay(
    fromX: number,
    fromZ: number,
    dirX: number,
    dirZ: number,
    maxDist: number,
    opts?: {
      y?: number;
      excludeIds?: ReadonlySet<string>;
      includeLocal?: boolean;
      wallsOnly?: boolean;
    },
  ): ShellRayHit | null {
    if (this.disposed) return null;
    if (!Number.isFinite(maxDist) || maxDist <= 0) return null;
    const len = Math.hypot(dirX, dirZ);
    if (!(len > 1e-12) || !Number.isFinite(len)) return null;
    const ndx = dirX / len;
    const ndz = dirZ / len;
    const includeLocal = opts?.includeLocal === true;
    const wallsOnly = opts?.wallsOnly === true;
    const excludeIds = opts?.excludeIds;
    const rayY = finiteOr(opts?.y ?? (TANK_GROUND_Y + 0.25), TANK_GROUND_Y + 0.25);

    const ray = new this.R.Ray(
      { x: finiteOr(fromX, 0), y: rayY, z: finiteOr(fromZ, 0) },
      { x: ndx, y: 0, z: ndz },
    );
    const hit = this.world.castRayAndGetNormal(
      ray,
      maxDist,
      true,
      undefined,
      wallsOnly ? QUERY_HIT_WALLS_ONLY : QUERY_HIT_ALL,
      undefined,
      undefined,
      (collider: RapierCollider) => {
        const handle = collider.handle;
        if (this.staleHandles.has(handle)) return false;
        if (handle === this.localHandle) {
          if (!includeLocal) return false;
          if (this.parked) return false;
          return !(excludeIds && excludeIds.has(LOCAL_TANK_ID));
        }
        const wall = this.wallMetaByHandle.get(handle);
        if (wall) return !(excludeIds && excludeIds.has(wall.id));
        if (wallsOnly) return false;
        if (this.isLiveDynamicPolygonHandle(handle)) {
          const poly = this.dynamicPolygonMetaByHandle.get(handle);
          return poly ? !(excludeIds && excludeIds.has(poly.id)) : false;
        }
        if (this.isLiveKinematicHandle(handle)) {
          const kin = this.kinematicMetaByHandle.get(handle);
          return kin ? !(excludeIds && excludeIds.has(kin.id)) : false;
        }
        return false;
      },
    );
    if (!hit) return null;
    const toi = hit.timeOfImpact;
    if (!Number.isFinite(toi) || toi < 0 || toi > maxDist) return null;
    const handle = hit.collider.handle;
    let kind: ShellRayHit['kind'] | null = null;
    let id = '';
    if (handle === this.localHandle) {
      if (this.parked || this.staleHandles.has(handle)) return null;
      kind = 'local';
      id = LOCAL_TANK_ID;
    } else {
      if (this.staleHandles.has(handle)) return null;
      const wall = this.wallMetaByHandle.get(handle);
      const poly = wall ? undefined : this.dynamicPolygonMetaByHandle.get(handle);
      const kin = wall || poly ? undefined : this.kinematicMetaByHandle.get(handle);
      if (wall) {
        kind = wall.kind === 'maze' ? 'wall' : wall.kind;
        id = wall.id;
      } else if (poly) {
        kind = 'entity';
        id = poly.id;
      } else if (kin) {
        kind = kin.kind;
        id = kin.id;
      }
    }
    if (kind === null) return null;
    const nx = hit.normal.x;
    const nz = hit.normal.z;
    const nLen = Math.hypot(nx, nz);
    return {
      toi,
      t: maxDist > 0 ? Math.max(0, Math.min(1, toi / maxDist)) : 0,
      x: finiteOr(fromX, 0) + ndx * toi,
      z: finiteOr(fromZ, 0) + ndz * toi,
      nx: nLen > 1e-12 ? nx / nLen : 0,
      nz: nLen > 1e-12 ? nz / nLen : 0,
      kind,
      id,
    };
  }

  verifyPeerMove(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    halfWidth: number,
    halfDepth: number,
    yaw: number,
  ): { clipped: boolean; toi: number } {
    if (this.disposed) return { clipped: false, toi: 1 };
    const shape = new this.R.Cuboid(
      Math.max(positiveOr(halfWidth, 0.001), 0.001),
      0.45,
      Math.max(positiveOr(halfDepth, 0.001), 0.001),
    );
    const rot = quatFromYaw(yaw);
    const dx = finiteOr(toX, 0) - finiteOr(fromX, 0);
    const dz = finiteOr(toZ, 0) - finiteOr(fromZ, 0);
    const isWall = (collider: RapierCollider) =>
      this.isLiveWallHandle(collider.handle);
    if (Math.hypot(dx, dz) < 1e-12) {
      const overlapping = this.world.intersectionWithShape(
        { x: finiteOr(fromX, 0), y: TANK_GROUND_Y, z: finiteOr(fromZ, 0) },
        rot,
        shape,
        undefined,
        QUERY_HIT_WALLS_ONLY,
        undefined,
        undefined,
        isWall,
      );
      return overlapping
        ? { clipped: true, toi: 0 }
        : { clipped: false, toi: 1 };
    }
    const hit = this.world.castShape(
      { x: finiteOr(fromX, 0), y: TANK_GROUND_Y, z: finiteOr(fromZ, 0) },
      rot,
      { x: dx, y: 0, z: dz },
      shape,
      0,
      1,
      true,
      undefined,
      QUERY_HIT_WALLS_ONLY,
      undefined,
      undefined,
      isWall,
    );
    if (!hit) return { clipped: false, toi: 1 };
    const toi = hit.time_of_impact;
    return {
      clipped: true,
      toi: Number.isFinite(toi) ? Math.max(0, Math.min(1, toi)) : 0,
    };
  }

  verifyPeerHit(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
  ): { clear: boolean; wallId?: string } {
    if (this.disposed) return { clear: true };
    const dx = finiteOr(toX, 0) - finiteOr(fromX, 0);
    const dz = finiteOr(toZ, 0) - finiteOr(fromZ, 0);
    const dist = Math.hypot(dx, dz);
    if (!(dist > 1e-12)) return { clear: true };
    const ray = new this.R.Ray(
      { x: finiteOr(fromX, 0), y: TANK_GROUND_Y, z: finiteOr(fromZ, 0) },
      { x: dx / dist, y: 0, z: dz / dist },
    );
    const hit = this.world.castRayAndGetNormal(
      ray,
      dist,
      true,
      undefined,
      QUERY_HIT_WALLS_ONLY,
      undefined,
      undefined,
      (collider: RapierCollider) => this.isLiveWallHandle(collider.handle),
    );
    if (!hit) return { clear: true };
    const meta = this.wallMetaByHandle.get(hit.collider.handle);
    return meta ? { clear: false, wallId: meta.id } : { clear: false };
  }

  hasLiveWall(id: string): boolean {
    return this.walls.has(id);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.lastPose = this.getLocalPose();
    this.walls.clear();
    this.wallMetaByHandle.clear();
    this.kinematics.clear();
    this.kinematicMetaByHandle.clear();
    this.dynamicPolygons.clear();
    this.dynamicPolygonMetaByHandle.clear();
    this.dynamicWrecks.clear();
    this.staleHandles.clear();
    this.eventQueue.free();
    this.world.free();
  }
}

export { PhysicsWorld2D as PhysicsWorld3D };
