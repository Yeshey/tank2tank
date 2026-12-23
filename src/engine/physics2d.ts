// Headless Rapier2D physics core (Phase 1 of the Babylon.js 8 + Rapier2D
// migration — see docs/BABYLON_RAPIER2D_PLAN.md).
//
// Coordinate & yaw convention (verified against src/constants.ts
// `hullYawQuaternion` / `hullYawFromQuaternion` and
// src/hooks/useTankControls.ts):
//   * World XZ maps directly onto Rapier2D (x, y): rapier.x = world.x,
//     rapier.y = world.z.
//   * Tank2Tank hullYaw: forward = (sin(hullYaw), cos(hullYaw)) in XZ, and
//     turning LEFT (A / ArrowLeft, +keyTurn) INCREASES hullYaw. In 3D that
//     was a +Y torque impulse; THREE rotY(theta) with theta = hullYaw + PI
//     maps (0,0,-1) to (sin(hullYaw), 0, cos(hullYaw)).
//   * In 2D (x, y=z) a standard rotation by `angle` maps (0, 1) to
//     (-sin(angle), cos(angle)). Matching (sin(hullYaw), cos(hullYaw))
//     gives rapierAngle = -hullYaw, hullYaw = -body.rotation(), and a
//     positive hull torque (left) is NEGATIVE rapier torque. All drive
//     code below works in hull-space variables and negates at the Rapier
//     call site so the tuned feel of useTankControls.ts is preserved
//     bit-for-bit in intent.
//
// Broad-phase note (Rapier 0.21 internals, measured): the broad-phase
// proxy tree is refreshed only inside the raw physics pipeline step.
// A freshly created or moved collider is INVISIBLE to castRay/castShape
// queries until the next world.step(), while a removed collider stays
// queryable (with its last proxy) until that same step. `propagate…`
// only syncs collider transforms from bodies; it does not refresh
// proxies. Gameplay integrity needs the opposite of the raw semantics
// for half a frame in two places, so this wrapper layers a one-step
// "pending" concept on top:
//   * Walls/kins added or moved by sync* are marked in `syncVersion`
//     and the next step() call performs one warm-up substep with zero
//     local input BEFORE applying drive input, publishing their proxies
//     before any query the caller issues afterwards. Queries issued
//     between sync* and the next step() see the PREVIOUS broad-phase
//     snapshot (Rapier's own semantics) — callers that need a
//     same-frame shell ray after a chunk sync step the world first.
//   * Removed walls/kins are additionally gated by the filter
//     predicates (stale proxies answer "not this collider"), so a
//     destroyed wall is unhittable IMMEDIATELY, even before the warm-up
//     purges its proxy. The local tank similarly still answers local
//     rays while parked (its collider is disabled in Rapier but the
//     stale proxy still resolves) — covered by the same gate.
import {
  MOVE_FORCE,
  BRAKE_FORCE_MULTIPLIER,
  MAX_LINEAR_VELOCITY,
  TURN_TORQUE,
  BRAKE_TORQUE_MULTIPLIER,
  MAX_ANGULAR_VELOCITY,
  BODY_WIDTH,
  BODY_DEPTH,
  TANK_COLLIDER_HALF_WIDTH_PAD,
  TANK_BODY_MASS,
  TANK_LINEAR_DAMPING,
  TANK_ANGULAR_DAMPING,
  INITIAL_SPAWN_HULL_YAW,
  SPAWN_POSITION,
} from '../constants';
import type {
  WallColliderDef,
  KinematicBodyDef,
  TankDriveInput,
  ShellRayHit,
  RamContactEvent,
} from './types';

type RapierMod = typeof import('@dimforge/rapier2d-compat');
type RapierWorld = InstanceType<RapierMod['World']>;
type RapierRigidBody = InstanceType<RapierMod['RigidBody']>;
type RapierCollider = InstanceType<RapierMod['Collider']>;
type RapierEventQueue = InstanceType<RapierMod['EventQueue']>;

/** Fixed simulation step (60 Hz), matching the render-loop cadence the
 *  tuned drive constants in useTankControls.ts were balanced at. */
export const PHYSICS_FIXED_DT = 1 / 60;
/** Shared id reported for the local tank in shell-ray hits. */
export const LOCAL_TANK_ID = 'local';

/** Tuned tank mobility envelope layered over MAX_LINEAR_VELOCITY / MOVE_FORCE:
 *  - Base cruise speed is brisk (1.5x MAX_LINEAR_VELOCITY = 18 u/s) so maze
 *    corridors feel fluid rather than sluggish.
 *  - Sustained straight-line driving with minimal turning builds smooth
 *    momentum up to +40% overdrive (25.2 u/s * speedMultiplier).
 *  - Startup responsiveness scales with upgrade `heaviness` in [0, 1]:
 *    brand-new stock tanks (heaviness = 0) launch quickly right after input,
 *    while upgraded tanks progressively take longer to spool up from rest. */
export const BASE_CRUISE_SPEED_SCALE = 1.5;
export const STRAIGHT_MOMENTUM_MAX_BONUS = 0.4;
export const DRIVE_ACCEL_FORCE_SCALE = 3.2;
const STOCK_LAUNCH_FLOOR = 0.65;
const HEAVY_LAUNCH_FLOOR = 0.2;
const STOCK_THROTTLE_RAMP_RATE = 11.5;
const HEAVY_THROTTLE_RAMP_RATE = 2.8;
const STOCK_ACCEL_SCALE = 1.25;
const HEAVY_ACCEL_SCALE = 0.78;
const LATERAL_GRIP_RATE = 6.8;
const MOMENTUM_BUILD_SECONDS = 2.6;
const MOMENTUM_GENTLE_TURN_DECAY = 0.22;
const MOMENTUM_SHARP_TURN_DECAY = 0.9;
const MOMENTUM_STOP_DECAY = 1.75;

/** Compute startup launch parameters from normalized upgrade heaviness [0, 1].
 *  0 = nimble stock tank (starts moving briskly right after input);
 *  1 = fully upgraded heavy tank (longer, weightier spool-up). */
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
//   local tank: member of LOCAL, collides with STATIC walls + KINEMATIC
//   static wall: member of STATIC, collides with LOCAL only
//   kinematic actor: member of KINEMATIC, collides with LOCAL only
// Kinematic-vs-Static and Kinematic-vs-Kinematic pairs therefore fail the
// interaction test in the broad/narrow phase and cost zero solver work.
export const GROUP_LOCAL_TANK = 0x0001;
export const GROUP_STATIC_WALL = 0x0002;
export const GROUP_KINEMATIC_ACTOR = 0x0004;

const LOCAL_TANK_GROUPS =
  (GROUP_LOCAL_TANK << 16) | (GROUP_STATIC_WALL | GROUP_KINEMATIC_ACTOR);
const STATIC_WALL_GROUPS = (GROUP_STATIC_WALL << 16) | GROUP_LOCAL_TANK;
const KINEMATIC_ACTOR_GROUPS = (GROUP_KINEMATIC_ACTOR << 16) | GROUP_LOCAL_TANK;
// Query groups are NOT simply a collider's own groups: a query hits a
// collider when (queryMembership & colliderFilter) and
// (colliderMembership & queryFilter) are both non-zero. Walls/kinematics
// filter on LOCAL, so the query membership must include the LOCAL bit;
// the query filter selects which memberships it may hit.
const QUERY_HIT_WALLS_ONLY =
  (((GROUP_LOCAL_TANK | GROUP_STATIC_WALL | GROUP_KINEMATIC_ACTOR) << 16) |
    GROUP_STATIC_WALL) >>>
  0;
const QUERY_HIT_ALL =
  (((GROUP_LOCAL_TANK | GROUP_STATIC_WALL | GROUP_KINEMATIC_ACTOR) << 16) |
    0xffff) >>>
  0;

const LOCAL_HALF_WIDTH = BODY_WIDTH / 2 + TANK_COLLIDER_HALF_WIDTH_PAD;
const LOCAL_HALF_DEPTH = BODY_DEPTH / 2;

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
interface WallMeta {
  id: string;
  kind: WallColliderDef['kind'];
}
interface KinematicMeta {
  id: string;
  kind: KinematicBodyDef['kind'];
}

export interface PhysicsStepResult {
  x: number;
  z: number;
  hullYaw: number;
  vx: number;
  vz: number;
  /** Hull-space angular velocity: positive = hullYaw increasing (left). */
  angVel: number;
  speed: number;
  moving: boolean;
  ramContacts: RamContactEvent[];
  /** Hull velocity captured before this step's substeps ran, so ram
   *  closing-speed checks see the pre-impact velocity, not the
   *  post-solver velocity. */
  approachVx: number;
  approachVz: number;
}

export interface LocalPose {
  x: number;
  z: number;
  hullYaw: number;
  vx: number;
  vz: number;
  speed: number;
  parked: boolean;
}

// Rapier WASM init is once-per-process; cache the promise so concurrent
// or repeated create() calls share a single `init()`.
let rapierInitPromise: Promise<RapierMod> | null = null;
function ensureRapier(): Promise<RapierMod> {
  if (!rapierInitPromise) {
    rapierInitPromise = (async () => {
      const mod = await import('@dimforge/rapier2d-compat');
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
function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}
function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}
function positiveOr(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export class PhysicsWorld2D {
  private readonly R: RapierMod;
  private readonly world: RapierWorld;
  private readonly eventQueue: RapierEventQueue;
  private readonly localBody: RapierRigidBody;
  private readonly localCollider: RapierCollider;
  private readonly localHandle: number;
  private throttle = 0;
  private straightMomentum = 0;
  private accumulator = 0;
  private parked = false;
  private disposed = false;
  private lastPose: LocalPose | null = null;
  /** True while sync* has created/moved/removed colliders whose
   *  broad-phase proxies the next world.step() has not published yet. */
  private syncPending = false;
  private readonly walls = new Map<string, WallEntry>();
  private readonly wallMetaByHandle = new Map<number, WallMeta>();
  private readonly kinematics = new Map<string, KinematicEntry>();
  private readonly kinematicMetaByHandle = new Map<number, KinematicMeta>();
  /** Handles removed from the world whose stale proxies may still
   *  answer queries until the next step purges them. Filter predicates
   *  reject them, so removal is effective immediately at this layer. */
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
    // Zero gravity: the XZ plane is the whole world (rapier y = world z).
    const world = new R.World({ x: 0, y: 0 });
    world.timestep = PHYSICS_FIXED_DT;
    const eventQueue = new R.EventQueue(true);

    const bodyDesc = R.RigidBodyDesc.dynamic()
      .setTranslation(x, z)
      .setRotation(-yaw)
      .setLinearDamping(TANK_LINEAR_DAMPING)
      .setAngularDamping(TANK_ANGULAR_DAMPING)
      .setCanSleep(false)
      .setCcdEnabled(true);
    const localBody = world.createRigidBody(bodyDesc);

    const colliderDesc = R.ColliderDesc.cuboid(LOCAL_HALF_WIDTH, LOCAL_HALF_DEPTH)
      .setMass(TANK_BODY_MASS)
      .setFriction(0)
      .setRestitution(0)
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
    return (
      !this.staleHandles.has(handle) &&
      this.kinematicMetaByHandle.has(handle)
    );
  }

  // ------------------------------------------------------------------
  // World sync: static walls + kinematic actors (incremental diffs)
  // ------------------------------------------------------------------

  syncWalls(walls: readonly WallColliderDef[]): void {
    if (this.disposed) return;
    const seen = new Set<string>();
    let changed = false;
    for (const w of walls) {
      if (!w || typeof w.id !== 'string') continue;
      seen.add(w.id);
      const existing = this.walls.get(w.id);
      if (!existing) {
        // Each wall rides its own fixed body: body-attached colliders
        // track their body transform through propagation, and removal
        // is a single removeRigidBody with no parent-less leftovers.
        const body = this.world.createRigidBody(
          this.R.RigidBodyDesc.fixed()
            .setTranslation(finiteOr(w.x, 0), finiteOr(w.z, 0))
            .setCanSleep(true),
        );
        const collider = this.world.createCollider(
          this.R.ColliderDesc.cuboid(
            Math.max(w.width / 2, 0.001),
            Math.max(w.depth / 2, 0.001),
          )
            .setFriction(0)
            .setRestitution(0)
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
          { x: finiteOr(w.x, 0), y: finiteOr(w.z, 0) },
          true,
        );
        existing.collider.setHalfExtents({
          x: Math.max(w.width / 2, 0.001),
          y: Math.max(w.depth / 2, 0.001),
        });
        existing.def = { id: w.id, x: w.x, z: w.z, width: w.width, depth: w.depth, kind: w.kind };
        this.wallMetaByHandle.set(existing.collider.handle, { id: w.id, kind: w.kind });
        changed = true;
      }
    }
    // Remove stale walls synchronously: a destroyed/streamed-out wall is
    // unhittable and (after the next step's warm-up) uncollidable NOW.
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
      const rapierAngle = -finiteOr(b.yaw, 0);
      const existing = this.kinematics.get(b.id);
      if (!existing) {
        const body = this.world.createRigidBody(
          R.RigidBodyDesc.kinematicPositionBased()
            .setTranslation(finiteOr(b.x, 0), finiteOr(b.z, 0))
            .setRotation(rapierAngle)
            .setCanSleep(false),
        );
        const collider = this.world.createCollider(
          R.ColliderDesc.cuboid(
            Math.max(b.halfWidth, 0.001),
            Math.max(b.halfDepth, 0.001),
          )
            .setFriction(0)
            .setRestitution(0)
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
          y: finiteOr(b.z, 0),
        });
        existing.body.setNextKinematicRotation(rapierAngle);
        if (
          existing.def.halfWidth !== b.halfWidth ||
          existing.def.halfDepth !== b.halfDepth
        ) {
          existing.collider.setHalfExtents({
            x: Math.max(b.halfWidth, 0.001),
            y: Math.max(b.halfDepth, 0.001),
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

  // ------------------------------------------------------------------
  // Stepping: exact tuned drive physics from useTankControls.ts
  // ------------------------------------------------------------------

  step(input: TankDriveInput, dt: number): PhysicsStepResult {
    if (this.disposed) {
      const pose = this.lastPose ?? {
        x: 0, z: 0, hullYaw: 0, vx: 0, vz: 0, speed: 0, parked: this.parked,
      };
      return {
        x: pose.x, z: pose.z, hullYaw: pose.hullYaw, vx: 0, vz: 0, angVel: 0,
        speed: 0, moving: false, ramContacts: [], approachVx: 0, approachVz: 0,
      };
    }
    const body = this.localBody;
    const startVel = body.linvel();
    const approachVx = startVel.x;
    const approachVz = startVel.y;
    const ramContacts: RamContactEvent[] = [];
    const ramSeen = new Set<string>();

    // Publish pending sync* proxies BEFORE drive input is applied, so
    // this frame's collision solve and every query issued after step()
    // see the current wall/kinematic set. The warm-up substep runs
    // with zero drive demand: its only jobs are the broad/narrow-phase
    // refresh inside world.step() and kinematic advancement. Local
    // velocity is untouched by it (impulses/Damping are input-driven
    // in substep(), and Rapier damping applies inside the step — the
    // warm-up therefore does apply one step of linear/angular damping
    // to a coasting hull; negligible at 60 Hz and identical to simply
    // having stepped).
    if (this.syncPending) {
      this.syncPending = false;
      this.staleHandles.clear();
      this.rawStep(ramContacts, ramSeen);
    }

    const clampedDt = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0;
    this.accumulator += clampedDt;
    let guard = 0;
    while (this.accumulator + 1e-9 >= PHYSICS_FIXED_DT && guard < 16) {
      this.accumulator -= PHYSICS_FIXED_DT;
      guard += 1;
      this.substep(input, PHYSICS_FIXED_DT, ramContacts, ramSeen);
    }
    if (guard >= 16) this.accumulator = 0;

    const pose = this.getLocalPose();
    const vel = body.linvel();
    const hullAngVel = -body.angvel();
    return {
      x: pose.x,
      z: pose.z,
      hullYaw: pose.hullYaw,
      vx: vel.x,
      vz: vel.y,
      angVel: hullAngVel,
      speed: pose.speed,
      moving: vel.x * vel.x + vel.y * vel.y > 0.1 || Math.abs(hullAngVel) > 0.1,
      ramContacts,
      approachVx,
      approachVz,
    };
  }

  private rawStep(ramContacts: RamContactEvent[], ramSeen: Set<string>): void {
    this.world.step(this.eventQueue);
    this.drainRamContacts(ramContacts, ramSeen);
  }

  private substep(
    input: TankDriveInput,
    stepDt: number,
    ramContacts: RamContactEvent[],
    ramSeen: Set<string>,
  ): void {
    if (this.disposed) return;
    const body = this.localBody;

    if (!this.parked) {
      // Hull-space state captured ONCE at substep start (the original
      // code reads rb.linvel()/angvel()/rotation() into scratch vectors
      // first, then drives from those stale copies, refreshing only for
      // the post-impulse velocity clamps). Replicated faithfully.
      const vel0 = body.linvel();
      const vx0 = vel0.x;
      const vz0 = vel0.y;
      const hullAngVel0 = -body.angvel();
      const hullYaw = -body.rotation();
      const fx = Math.sin(hullYaw);
      const fz = Math.cos(hullYaw);
      const mass = body.mass();

      let applyingForce = false;
      let applyingTorque = false;

      // Lateral track grip: smooth exponential cancellation of crosswise slip
      // so fast cornering feels planted without feeling twitchy or icy.
      const slip = vx0 * fz - vz0 * fx;
      if (Math.abs(slip) > 0.01) {
        const grip = slip * (1 - Math.exp(-LATERAL_GRIP_RATE * stepDt)) * mass;
        body.applyImpulse({ x: -fz * grip, y: fx * grip }, true);
      }

      const demand = clampUnit(input?.demand ?? 0);
      const speedMultiplier = positiveOr(input?.speedMultiplier ?? 1, 1);
      const effectiveTurn = positiveOr(input?.turnMultiplier ?? 1, 1);
      const turnTorque = TURN_TORQUE * effectiveTurn;
      const maxAngVel = MAX_ANGULAR_VELOCITY * effectiveTurn;
      const keyTurn = clampUnit(input?.keyTurn ?? 0);
      const touchTurn = input?.touchActive ? clampUnit(input.touchTurn) : 0;
      const turnCmd = Math.max(Math.abs(keyTurn), Math.abs(touchTurn));
      const longitudinal = vx0 * fx + vz0 * fz;

      const baseMaxSpeed = MAX_LINEAR_VELOCITY * BASE_CRUISE_SPEED_SCALE * speedMultiplier;

      // Straight-line momentum: builds smoothly while driving forward with
      // minimal turning, holds through micro-corrections, and bleeds smoothly
      // on sharp turns, braking, reversing, or wall impacts.
      const drivingForward = demand > 0.35 && longitudinal > baseMaxSpeed * 0.35;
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
            this.straightMomentum - MOMENTUM_GENTLE_TURN_DECAY * stepDt,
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
          this.straightMomentum - MOMENTUM_STOP_DECAY * stepDt,
        );
      }

      // Smooth ease-in-out curve on momentum so straight-line overdrive
      // surges progressively rather than snapping.
      const m = this.straightMomentum;
      const momentumCurve = m * m * (3 - 2 * m);
      const overdriveScale = 1 + STRAIGHT_MOMENTUM_MAX_BONUS * momentumCurve;
      const maxSpeed = baseMaxSpeed * overdriveScale;

      if (Math.abs(demand) > 0.001 && demand * longitudinal >= -0.05) {
        // Upgrade-scaled startup curve: brand-new tanks (heaviness=0) jump
        // smoothly into motion right after input; upgraded tanks (heaviness->1)
        // take progressively longer to spool up from rest.
        const startup = driveStartupProfile(input?.heaviness ?? 0);
        const demandSign = Math.sign(demand);
        const launchFloor = startup.launchFloor * Math.abs(demand);
        if (this.throttle * demandSign < launchFloor) {
          this.throttle = demandSign * launchFloor;
        }
        this.throttle += (demand - this.throttle) * (1 - Math.exp(-startup.rampRate * stepDt));

        // Partial stick targets a proportional speed; full stick smoothly
        // accelerates toward base cruise and then into straight-line overdrive.
        const targetSpeed =
          demand > 0
            ? maxSpeed * Math.abs(demand)
            : baseMaxSpeed * 0.78 * Math.abs(demand);
        const absLong = Math.abs(longitudinal);
        const approachRatio =
          targetSpeed > 0.01 ? Math.max(0, Math.min(1, (targetSpeed - absLong) / (targetSpeed * 0.28))) : 0;
        // Maintain enough thrust near targetSpeed to counter linear damping
        // cleanly without slamming into the speed ceiling.
        const driveGain = 0.55 + 0.45 * approachRatio;
        const momentumThrust = demand > 0 ? 1 + 0.35 * momentumCurve : 1;
        const impulse =
          MOVE_FORCE *
          DRIVE_ACCEL_FORCE_SCALE *
          startup.accelScale *
          speedMultiplier *
          momentumThrust *
          driveGain *
          this.throttle *
          stepDt;
        body.applyImpulse({ x: fx * impulse, y: fz * impulse }, true);
        applyingForce = true;
      } else {
        this.throttle = 0;
      }

      // Touch steering: proportional turn with angular damping opposing
      // the current yaw rate so the hull settles instead of oscillating.
      // Hull-space torque is negated for Rapier (rapierAngle = -hullYaw).
      if (input?.touchActive && Math.abs(touchTurn) > 0.001) {
        const damp = Math.max(-1, Math.min(1, hullAngVel0 / maxAngVel)) * 0.4;
        const hullTorqueImpulse = turnTorque * stepDt * (touchTurn - damp);
        body.applyTorqueImpulse(-hullTorqueImpulse, true);
        applyingTorque = true;
      }

      // Keyboard steering (+1 = left/A = hullYaw increasing).
      if (Math.abs(keyTurn) > 0.001) {
        body.applyTorqueImpulse(-keyTurn * turnTorque * stepDt, true);
        applyingTorque = true;
      }

      // Brakes (only when not driving/turning through the same axis).
      if (!applyingForce && Math.abs(longitudinal) > 0.001) {
        const rate = Math.abs(demand) > 0.001 ? 15 : BRAKE_FORCE_MULTIPLIER * 14;
        const brake = Math.min(
          Math.abs(longitudinal),
          Math.abs(longitudinal) * rate * stepDt + 2 * stepDt,
        );
        const impulse = -Math.sign(longitudinal) * brake * mass;
        body.applyImpulse({ x: fx * impulse, y: fz * impulse }, true);
      }
      if (!applyingTorque && Math.abs(hullAngVel0) > 0.01) {
        const hullTorqueImpulse =
          -hullAngVel0 * BRAKE_TORQUE_MULTIPLIER * Math.min(1, stepDt * 10);
        body.applyTorqueImpulse(-hullTorqueImpulse, true);
      }

      // Post-impulse velocity clamps (respecting partial-demand cruise cap so
      // analog sticks hold steady intermediate speeds cleanly).
      const vel1 = body.linvel();
      const activeMaxSpeed =
        applyingForce && Math.abs(demand) < 0.999
          ? Math.min(
              maxSpeed,
              (demand > 0 ? maxSpeed : baseMaxSpeed * 0.78) * Math.abs(demand),
            )
          : maxSpeed;
      const speed1 = Math.hypot(vel1.x, vel1.y);
      if (speed1 > activeMaxSpeed && speed1 > 0) {
        const s = activeMaxSpeed / speed1;
        body.setLinvel({ x: vel1.x * s, y: vel1.y * s }, true);
      }
      const hullAngVel1 = -body.angvel();
      if (Math.abs(hullAngVel1) > maxAngVel) {
        body.setAngvel(-Math.sign(hullAngVel1) * maxAngVel, true);
      }
    }

    this.rawStep(ramContacts, ramSeen);
  }

  private drainRamContacts(
    ramContacts: RamContactEvent[],
    ramSeen: Set<string>,
  ): void {
    this.eventQueue.drainCollisionEvents((handle1, handle2, started) => {
      if (!started) return;
      let otherHandle: number | null = null;
      if (handle1 === this.localHandle) otherHandle = handle2;
      else if (handle2 === this.localHandle) otherHandle = handle1;
      if (otherHandle === null) return;
      if (this.parked) return;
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
        otherZ: t.y,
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
    this.localBody.setLinvel({ x: 0, y: 0 }, true);
    this.localBody.setAngvel(0, true);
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
      : -this.localBody.rotation();
    this.localBody.setEnabled(true);
    this.localCollider.setEnabled(true);
    this.localCollider.setCollisionGroups(LOCAL_TANK_GROUPS);
    this.parked = false;
    this.localBody.setTranslation(
      { x: finiteOr(x, 0), y: finiteOr(z, 0) },
      true,
    );
    this.localBody.setRotation(-yaw, true);
    this.localBody.setLinvel({ x: 0, y: 0 }, true);
    this.localBody.setAngvel(0, true);
    this.throttle = 0;
    this.straightMomentum = 0;
    this.accumulator = 0;
    this.world.propagateModifiedBodyPositionsToColliders();
    this.lastPose = this.getLocalPose();
  }

  /** Normalized [0, 1] straight-line overdrive momentum built while cruising
   *  forward without sharp turns. */
  getStraightMomentum(): number {
    return this.straightMomentum;
  }

  applyLocalImpulse(ix: number, iz: number): void {
    if (this.disposed || this.parked) return;
    if (!Number.isFinite(ix) || !Number.isFinite(iz)) return;
    this.localBody.applyImpulse({ x: ix, y: iz }, true);
  }

  setLocalTankScale(scale: number): void {
    if (this.disposed || !Number.isFinite(scale) || scale <= 0) return;
    this.localCollider.setHalfExtents({
      x: LOCAL_HALF_WIDTH * scale,
      y: LOCAL_HALF_DEPTH * scale,
    });
    // Resizing recomputes mass properties from density; re-pin the mass
    // so drive feel (impulse/mass) never drifts with visual scale.
    this.localCollider.setMass(TANK_BODY_MASS);
    this.syncPending = true;
  }

  getLocalPose(): LocalPose {
    if (this.disposed) {
      return this.lastPose ?? {
        x: 0, z: 0, hullYaw: 0, vx: 0, vz: 0, speed: 0, parked: this.parked,
      };
    }
    const t = this.localBody.translation();
    const v = this.localBody.linvel();
    const pose: LocalPose = {
      x: t.x,
      z: t.y,
      hullYaw: wrapAngle(-this.localBody.rotation()),
      vx: v.x,
      vz: v.y,
      speed: Math.hypot(v.x, v.y),
      parked: this.parked,
    };
    this.lastPose = pose;
    return pose;
  }

  // ------------------------------------------------------------------
  // Queries: shell raycast + peer-witness verification
  // ------------------------------------------------------------------

  castShellRay(
    fromX: number,
    fromZ: number,
    dirX: number,
    dirZ: number,
    maxDist: number,
    opts?: {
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

    const ray = new this.R.Ray(
      { x: finiteOr(fromX, 0), y: finiteOr(fromZ, 0) },
      { x: ndx, y: ndz },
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
        if (!this.isLiveKinematicHandle(handle)) return false;
        const kin = this.kinematicMetaByHandle.get(handle);
        if (kin) {
          if (wallsOnly) return false;
          return !(excludeIds && excludeIds.has(kin.id));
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
      const kin = wall ? undefined : this.kinematicMetaByHandle.get(handle);
      if (wall) {
        kind = wall.kind === 'maze' ? 'wall' : wall.kind;
        id = wall.id;
      } else if (kin) {
        kind = kin.kind;
        id = kin.id;
      }
    }
    if (kind === null) return null;
    const nx = hit.normal.x;
    const nz = hit.normal.y;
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
      Math.max(positiveOr(halfDepth, 0.001), 0.001),
    );
    const rot = -finiteOr(yaw, 0);
    const dx = finiteOr(toX, 0) - finiteOr(fromX, 0);
    const dz = finiteOr(toZ, 0) - finiteOr(fromZ, 0);
    const isWall = (collider: RapierCollider) =>
      this.isLiveWallHandle(collider.handle);
    if (Math.hypot(dx, dz) < 1e-12) {
      const overlapping = this.world.intersectionWithShape(
        { x: finiteOr(fromX, 0), y: finiteOr(fromZ, 0) },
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
      { x: finiteOr(fromX, 0), y: finiteOr(fromZ, 0) },
      rot,
      { x: dx, y: dz },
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
      { x: finiteOr(fromX, 0), y: finiteOr(fromZ, 0) },
      { x: dx / dist, y: dz / dist },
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

  /** Whether a collider handle is stale/unknown can be probed via the
   *  live handle checks above; this accessor exists for diagnostics. */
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
    this.staleHandles.clear();
    this.eventQueue.free();
    this.world.free();
  }
}
