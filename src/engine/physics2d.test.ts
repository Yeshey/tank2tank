// Headless Rapier2D physics core tests (Phase 1 — BABYLON_RAPIER2D_PLAN.md).
//
// These tests pin the exact tuned drive feel of useTankControls.ts and the
// hullYaw convention of constants.hullYawFromQuaternion:
//   forward = (sin(hullYaw), cos(hullYaw)) in XZ, LEFT (A/+keyTurn)
//   INCREASES hullYaw, rapierAngle = -hullYaw internally.
//
// Broad-phase note: Rapier 0.21 only refreshes query proxies inside a
// world step. PhysicsWorld2D therefore publishes a sync* on the NEXT
// step() (zero-input warm-up substep) and gates removed colliders in its
// filter predicates immediately. Tests step once after syncing before
// querying, mirroring the real GameEngine loop (sync → step → fire).
import { describe, it, expect, afterEach } from 'vitest';
import {
  PhysicsWorld2D,
  PHYSICS_FIXED_DT,
  LOCAL_TANK_ID,
  GROUP_LOCAL_TANK,
  GROUP_STATIC_WALL,
  GROUP_KINEMATIC_ACTOR,
  BASE_CRUISE_SPEED_SCALE,
  STRAIGHT_MOMENTUM_MAX_BONUS,
  driveStartupProfile,
  DRIFT_LATERAL_GRIP_RATE,
  DRIFT_SPEED_THRESHOLD,
  LATERAL_GRIP_RATE,
  driftCarvingFloor,
  driftIntensity,
  driftSpeedThresholdFor,
  driftStopBrakeRate,
  polygonTierHalfHeight,
} from './physics2d';
import type {
  TankDriveInput,
  WallColliderDef,
  KinematicBodyDef,
  ShellRayHit,
  DynamicPolygonDef,
} from './types';
import {
  BODY_WIDTH,
  BODY_DEPTH,
  TANK_COLLIDER_HALF_WIDTH_PAD,
  TANK_BODY_MASS,
  TANK_GROUND_Y,
  MAX_LINEAR_VELOCITY,
  MAX_ANGULAR_VELOCITY,
  hullYawFromQuaternion,
  hullYawQuaternion,
  screenRelativeDriveAxes,
} from '../constants';

const DT = PHYSICS_FIXED_DT;
const LOCAL_HALF_W = BODY_WIDTH / 2 + TANK_COLLIDER_HALF_WIDTH_PAD; // 0.93
const LOCAL_HALF_D = BODY_DEPTH / 2; // 1.025

const IDLE: TankDriveInput = {
  demand: 0,
  keyTurn: 0,
  touchActive: false,
  touchTurn: 0,
  speedMultiplier: 1,
  turnMultiplier: 1,
};
function drive(over: Partial<TankDriveInput> = {}): TankDriveInput {
  return { ...IDLE, ...over };
}

/** Step `seconds` of simulated time at the fixed rate; collect ram hits. */
function runFor(
  w: PhysicsWorld2D,
  input: TankDriveInput,
  seconds: number,
): { last: ReturnType<PhysicsWorld2D['step']>; maxSpeed: number; ramHits: ReturnType<PhysicsWorld2D['step']>['ramContacts'] } {
  let last = w.step(input, 0);
  let maxSpeed = 0;
  const ramHits: ReturnType<PhysicsWorld2D['step']>['ramContacts'] = [];
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    last = w.step(input, DT);
    if (last.speed > maxSpeed) maxSpeed = last.speed;
    for (const c of last.ramContacts) ramHits.push(c);
  }
  return { last, maxSpeed, ramHits };
}

function wall(
  id: string,
  x: number,
  z: number,
  width: number,
  depth: number,
  kind: WallColliderDef['kind'] = 'maze',
): WallColliderDef {
  return { id, x, z, width, depth, kind };
}
/** Dynamic-polygon def helper (Rapier3D): y defaults near the floor rest height. */
function dynPoly(over: Partial<DynamicPolygonDef> & { id: string }): DynamicPolygonDef {
  return { x: 0, y: 0.6, z: 0, yaw: 0, level: 2, scale: 1, mass: 16, ...over };
}
function dynPose(w: PhysicsWorld2D, id: string) {
  const p = w.getDynamicPolygonPoses().find((q) => q.id === id);
  expect(p, `dynamic polygon ${id} pose`).toBeDefined();
  return p as NonNullable<typeof p>;
}
function kin(over: Partial<KinematicBodyDef> & { id: string }): KinematicBodyDef {
  return {
    kind: 'remote',
    x: 0,
    z: 0,
    yaw: 0,
    halfWidth: LOCAL_HALF_W,
    halfDepth: LOCAL_HALF_D,
    ...over,
  };
}
/** One real substep: publishes sync* proxies (Rapier broad-phase refresh). */
function publish(w: PhysicsWorld2D): void {
  w.step(IDLE, DT);
}
function mustHit(hit: ShellRayHit | null): ShellRayHit {
  expect(hit).not.toBeNull();
  return hit as ShellRayHit;
}

const live: PhysicsWorld2D[] = [];
async function make(x = 0, z = 0, yaw = 0): Promise<PhysicsWorld2D> {
  const w = await PhysicsWorld2D.create(x, z, yaw);
  live.push(w);
  return w;
}
afterEach(() => {
  while (live.length) live.pop()?.dispose();
});

describe('PhysicsWorld2D creation & pose', () => {
  it('creates at the requested pose with convention-exact yaw', async () => {
    const w = await make(3, -4, Math.PI / 3);
    const pose = w.getLocalPose();
    expect(pose.x).toBeCloseTo(3, 6);
    expect(pose.z).toBeCloseTo(-4, 6);
    expect(pose.hullYaw).toBeCloseTo(Math.PI / 3, 6);
    expect(pose.speed).toBe(0);
    expect(pose.parked).toBe(false);
  });

  it('round-trips hullYaw through the THREE-quaternion convention', async () => {
    // constants.hullYawFromQuaternion(hullYawQuaternion(yaw)) === yaw;
    // the 2D world must agree with that same convention.
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    for (const yaw of [0, Math.PI / 2, -Math.PI / 2, Math.PI, -2.4, 1.1]) {
      expect(hullYawFromQuaternion(hullYawQuaternion(yaw))).toBeCloseTo(wrap(yaw), 9);
      const w = await make(0, 0, yaw);
      // ±PI is the same heading; compare wrapped (Rapier may return -PI).
      expect(wrap(w.getLocalPose().hullYaw - yaw)).toBeCloseTo(0, 6);
    }
  });

  it('forward at yaw 0 is +Z; forward at yaw +90deg is +X', async () => {
    const w0 = await make(0, 0, 0);
    const r0 = runFor(w0, drive({ demand: 1 }), 1.5).last;
    expect(r0.x).toBeCloseTo(0, 5);
    expect(r0.z).toBeGreaterThan(1);
    expect(r0.vz).toBeGreaterThan(0);

    const w90 = await make(0, 0, Math.PI / 2);
    const r90 = runFor(w90, drive({ demand: 1 }), 1.5).last;
    expect(r90.x).toBeGreaterThan(1);
    expect(Math.abs(r90.z)).toBeLessThan(0.05);
    expect(r90.vx).toBeGreaterThan(0);
  });

  it('interaction groups are the spec bits', () => {
    expect(GROUP_LOCAL_TANK).toBe(0x0001);
    expect(GROUP_STATIC_WALL).toBe(0x0002);
    expect(GROUP_KINEMATIC_ACTOR).toBe(0x0004);
  });

  it('dispose is idempotent and post-dispose calls fail closed', async () => {
    const w = await PhysicsWorld2D.create(1, 2, 0.5);
    const before = w.getLocalPose(); // seed the cached pose dispose serves
    w.dispose();
    expect(() => w.dispose()).not.toThrow();
    expect(w.getLocalPose()).toMatchObject({ x: before.x, z: before.z });
    expect(w.getLocalPose().hullYaw).toBeCloseTo(before.hullYaw, 6);
    expect(w.step(drive({ demand: 1 }), DT).speed).toBe(0);
    expect(w.castShellRay(0, 0, 0, 1, 10)).toBeNull();
    expect(w.verifyPeerHit(0, 0, 0, 10)).toEqual({ clear: true });
  });
});

describe('tank driving physics (responsive smooth acceleration + straight-line momentum)', () => {
  const BASE_MAX = MAX_LINEAR_VELOCITY * BASE_CRUISE_SPEED_SCALE;
  const OVERDRIVE_MAX = BASE_MAX * (1 + STRAIGHT_MOMENTUM_MAX_BONUS);

  it('progressive throttle ramp: nimble stock tank starts quickly yet non-instantaneously to brisk cruise', async () => {
    const w = await make(0, 0, 0);
    const launch = runFor(w, drive({ demand: 1 }), 0.15).last;
    // Brand-new stock tank (heaviness = 0) gets going promptly right after
    // input while still smoothly accelerating rather than teleporting to top speed.
    expect(launch.speed).toBeGreaterThan(1.8);
    expect(launch.speed).toBeLessThan(BASE_MAX * 0.45);
    expect(launch.vz).toBeGreaterThan(0);

    const mid = runFor(w, drive({ demand: 1 }), 0.45).last;
    expect(mid.speed).toBeGreaterThan(launch.speed * 2);
    expect(mid.speed).toBeLessThan(BASE_MAX * 0.98);

    const cruise = runFor(w, drive({ demand: 1 }), 1.4).last;
    expect(cruise.speed).toBeGreaterThan(BASE_MAX * 0.95);
    expect(cruise.speed).toBeLessThanOrEqual(OVERDRIVE_MAX + 1e-6);
    expect(cruise.z).toBeGreaterThan(15);
  });

  it('heaviness from upgrades makes startup progressively slower while preserving top speed', async () => {
    const stockProfile = driveStartupProfile(0);
    const midProfile = driveStartupProfile(0.5);
    const heavyProfile = driveStartupProfile(1);
    expect(stockProfile.launchFloor).toBeGreaterThan(midProfile.launchFloor);
    expect(midProfile.launchFloor).toBeGreaterThan(heavyProfile.launchFloor);
    expect(stockProfile.rampRate).toBeGreaterThan(heavyProfile.rampRate * 2);

    const wStock = await make(0, 0, 0);
    const wMid = await make(0, 0, 0);
    const wHeavy = await make(0, 0, 0);
    const s0 = runFor(wStock, drive({ demand: 1, heaviness: 0 }), 0.25).last.speed;
    const sMid = runFor(wMid, drive({ demand: 1, heaviness: 0.5 }), 0.25).last.speed;
    const sHeavy = runFor(wHeavy, drive({ demand: 1, heaviness: 1 }), 0.25).last.speed;
    expect(s0).toBeGreaterThan(sMid * 1.25);
    expect(sMid).toBeGreaterThan(sHeavy * 1.25);

    // Once rolling straight, even a heavy upgraded tank still reaches full overdrive.
    const heavyCruise = runFor(wHeavy, drive({ demand: 1, heaviness: 1 }), 4.5).last.speed;
    expect(heavyCruise).toBeGreaterThan(BASE_MAX * 1.2);
  });

  it('straight-line momentum builds speed over base cruise and bleeds on sharp turns or braking', async () => {
    const w = await make(0, 0, 0);
    const early = runFor(w, drive({ demand: 1 }), 1.0).last;
    const earlyMomentum = w.getStraightMomentum();
    expect(early.speed).toBeLessThanOrEqual(BASE_MAX * 1.08);

    // Keep driving straight for another 3s -> momentum climbs toward 1 and speed surges into overdrive.
    const sustained = runFor(w, drive({ demand: 1 }), 3.2).last;
    const peakMomentum = w.getStraightMomentum();
    expect(peakMomentum).toBeGreaterThan(earlyMomentum + 0.5);
    expect(peakMomentum).toBeGreaterThan(0.85);
    expect(sustained.speed).toBeGreaterThan(BASE_MAX * 1.25);
    expect(sustained.speed).toBeLessThanOrEqual(OVERDRIVE_MAX + 1e-6);

    // Turning hard bleeds straight-line momentum back down.
    runFor(w, drive({ demand: 1, keyTurn: 1 }), 0.9);
    expect(w.getStraightMomentum()).toBeLessThan(peakMomentum - 0.3);

    // Braking/stopping drains momentum cleanly.
    runFor(w, drive({ demand: 0 }), 0.8);
    expect(w.getStraightMomentum()).toBeLessThan(0.2);
  });

  it('partial demand caps below full-demand cruise', async () => {
    const half = await make(0, 0, 0);
    const full = await make(0, 0, 0);
    const hs = runFor(half, drive({ demand: 0.5 }), 3).last.speed;
    const fs = runFor(full, drive({ demand: 1 }), 3).last.speed;
    expect(hs).toBeGreaterThan(1);
    expect(hs).toBeLessThan(fs * 0.75);
  });

  it('brake-before-reverse: counter-throttle brakes first, never jumps straight to reverse', async () => {
    const w = await make(0, 0, 0);
    runFor(w, drive({ demand: 1 }), 2);
    const before = w.getLocalPose();
    expect(before.vz).toBeGreaterThan(3);
    // 0.1s of full reverse demand: hull must still be moving FORWARD
    // (braking), just slower — no instantaneous sign flip.
    const braking = runFor(w, drive({ demand: -1 }), 0.1).last;
    expect(braking.vz).toBeGreaterThan(0);
    expect(braking.vz).toBeLessThan(before.vz);
    // Sustained reverse demand eventually drives backwards.
    const reversed = runFor(w, drive({ demand: -1 }), 2).last;
    expect(reversed.vz).toBeLessThan(-2);
    expect(reversed.z).toBeLessThan(before.z);
  });

  it('brake-before-reverse still holds at high speed: half a second of reverse demand brakes through zero, never jumps', async () => {
    const w = await make(0, 0, 0);
    runFor(w, drive({ demand: 1 }), 2.5);
    const before = w.getLocalPose();
    expect(before.vz).toBeGreaterThan(12);
    // 0.1s of reverse: still clearly forward (drift-glide braking).
    const braking = runFor(w, drive({ demand: -1 }), 0.1).last;
    expect(braking.vz).toBeGreaterThan(1);
    expect(braking.vz).toBeLessThan(before.vz);
    // 0.5s total of reverse demand: forward motion has bled through
    // zero toward reverse (the old crisp rate stopped dead in ~0.3s
    // and then spent the rest of the window creeping back — the drift
    // glide instead crosses zero smoothly, never snapping).
    const crossed = runFor(w, drive({ demand: -1 }), 0.4).last;
    expect(crossed.vz).toBeGreaterThan(-before.vz * 0.5);
    expect(crossed.vz).toBeLessThan(before.vz * 0.6);
    // Sustained reverse still ends up driving backwards cleanly.
    const reversed = runFor(w, drive({ demand: -1 }), 2).last;
    expect(reversed.vz).toBeLessThan(-2);
    expect(reversed.z).toBeLessThan(before.z);
  });

  it('releasing input brakes to a stop', async () => {
    const w = await make(0, 0, 0);
    runFor(w, drive({ demand: 1 }), 1.5);
    const stopped = runFor(w, drive(), 2.5).last;
    expect(stopped.speed).toBeLessThan(0.05);
    expect(stopped.moving).toBe(false);
  });

  it('lateral track grip cancels crosswise slip fast, keeps forward travel', async () => {
    const yaw = Math.PI / 4;
    const w = await make(0, 0, yaw);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    // Pure sideways shove: side dir = (fz, -fx); 3 u/s.
    w.applyLocalImpulse(fz * TANK_BODY_MASS * 3, -fx * TANK_BODY_MASS * 3);
    const immediate = w.step(IDLE, 0);
    expect(Math.hypot(immediate.vx, immediate.vz)).toBeCloseTo(3, 4);
    const settled = runFor(w, drive(), 0.5).last;
    // Grip (1-exp(-5t)) kills >90% of the slip within 0.5s.
    expect(settled.speed).toBeLessThan(0.55);
    // Sideways shove at +45deg hull: drifted +x / -z, not along forward.
    expect(settled.x).toBeGreaterThan(0.1);
    expect(settled.z).toBeLessThan(-0.1);
  });

  it('A (keyTurn +1) increases hullYaw and arcs forward toward +X; D mirrors', async () => {
    const left = await make(0, 0, 0);
    const l = runFor(left, drive({ demand: 1, keyTurn: 1 }), 0.6).last;
    expect(l.hullYaw).toBeGreaterThan(0.5);
    expect(l.hullYaw).toBeLessThan(Math.PI / 2 + 0.2);
    // Started facing +Z, turning left bends the path toward +X.
    expect(l.x).toBeGreaterThan(0);
    expect(l.vx).toBeGreaterThan(0);
    expect(l.angVel).toBeGreaterThan(0);

    const right = await make(0, 0, 0);
    const r = runFor(right, drive({ demand: 1, keyTurn: -1 }), 0.6).last;
    expect(r.hullYaw).toBeCloseTo(-l.hullYaw, 6);
    expect(r.x).toBeCloseTo(-l.x, 6);
    expect(r.z).toBeCloseTo(l.z, 6);
    expect(r.angVel).toBeLessThan(0);
  });

  it('yaw sign matches hullYawFromQuaternion forward vector at several headings', async () => {
    // After turning left from yaw0, the hull forward (sin,cos) must be
    // the quaternion convention's forward of the new yaw.
    for (const yaw0 of [0, -Math.PI / 2, Math.PI]) {
      const w = await make(0, 0, yaw0);
      runFor(w, drive({ demand: 1, keyTurn: 1 }), 0.5);
      const pose = w.getLocalPose();
      const q = hullYawQuaternion(pose.hullYaw);
      // THREE forward = q*(0,0,-1) = (-2(xz+wy), ., 2(x^2+y^2)-1)
      const fx = -2 * (q.x * q.z + q.w * q.y);
      const fz = 2 * (q.x * q.x + q.y * q.y) - 1;
      expect(fx).toBeCloseTo(Math.sin(pose.hullYaw), 6);
      expect(fz).toBeCloseTo(Math.cos(pose.hullYaw), 6);
      // Mid-turn the velocity lags the hull (grip is exponential, not
      // instant): it must still ALIGN with forward within the lag the
      // tuned grip allows, and point generally along it (>45deg cone).
      const sp = Math.hypot(pose.vx, pose.vz);
      if (sp > 0.5) {
        const along = (pose.vx * Math.sin(pose.hullYaw) + pose.vz * Math.cos(pose.hullYaw)) / sp;
        expect(along).toBeGreaterThan(Math.SQRT1_2);
      }
    }
  });

  it('touch steering turns left with positive touchTurn and clamps angular velocity', async () => {
    const w = await make(0, 0, 0);
    const { last, maxSpeed: maxAng } = (() => {
      let last = w.step(IDLE, 0);
      let maxAng = 0;
      for (let i = 0; i < 120; i++) {
        last = w.step(drive({ touchActive: true, touchTurn: 1 }), DT);
        maxAng = Math.max(maxAng, Math.abs(last.angVel));
      }
      return { last, maxSpeed: maxAng };
    })();
    // 2s at ~2.47 rad/s ≈ 4.9 rad total — wrapped into [-PI, PI].
    expect(Math.abs(last.hullYaw)).toBeGreaterThan(1);
    expect(last.angVel).toBeGreaterThan(0);
    expect(maxAng).toBeLessThanOrEqual(MAX_ANGULAR_VELOCITY + 1e-6);
  });

  it('speedMultiplier scales cruise speed; turnMultiplier scales turn rate', async () => {
    const s1 = await make(0, 0, 0);
    const s2 = await make(0, 0, 0);
    const v1 = runFor(s1, drive({ demand: 1 }), 3).last.speed;
    const v2 = runFor(s2, drive({ demand: 1, speedMultiplier: 2 }), 3).last.speed;
    expect(v2).toBeGreaterThan(v1 * 1.5);
    expect(v2).toBeLessThanOrEqual(OVERDRIVE_MAX * 2 + 1e-6);

    const t1w = await make(0, 0, 0);
    const t2w = await make(0, 0, 0);
    const a1 = runFor(t1w, drive({ keyTurn: 1 }), 0.5).last.angVel;
    const a2 = runFor(t2w, drive({ keyTurn: 1, turnMultiplier: 2 }), 0.5).last.angVel;
    expect(a1).toBeGreaterThan(0);
    expect(a2).toBeCloseTo(a1 * 2, 3);
    expect(a2).toBeLessThanOrEqual(MAX_ANGULAR_VELOCITY * 2 + 1e-6);
  });

  it('fixed-step accumulator: sub-step dt does not move, dt clamps at 0.1s', async () => {
    const w = await make(0, 0, 0);
    const r0 = w.step(drive({ demand: 1 }), DT * 0.4);
    expect(r0.z).toBe(0);
    const r1 = w.step(drive({ demand: 1 }), DT * 0.6); // crosses one fixed step
    expect(r1.z).toBeGreaterThan(0);
    // Huge dt clamps to 0.1s = 6 substeps, not 600.
    const clamped = await make(0, 0, 0);
    const a = clamped.step(drive({ demand: 1 }), 10);
    const b = await make(0, 0, 0);
    let rb = b.step(drive({ demand: 1 }), 0);
    for (let i = 0; i < 6; i++) rb = b.step(drive({ demand: 1 }), DT);
    expect(a.z).toBeCloseTo(rb.z, 9);
    expect(a.speed).toBeCloseTo(rb.speed, 9);
  });

  it('approach velocity is the PRE-step velocity (ram closing speed source)', async () => {
    const w = await make(0, 0, 0);
    runFor(w, drive({ demand: 1 }), 1.5);
    const before = w.getLocalPose();
    const r = w.step(drive(), DT);
    expect(r.approachVx).toBeCloseTo(before.vx, 9);
    expect(r.approachVz).toBeCloseTo(before.vz, 9);
  });
});

describe('playful high-speed drift', () => {
  const BASE_MAX = MAX_LINEAR_VELOCITY * BASE_CRUISE_SPEED_SCALE;
  const wrapAngleToPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  /** Hull-space slip of a step result: cross-track velocity component. */
  const slipOf = (r: ReturnType<PhysicsWorld2D['step']>) =>
    r.vx * Math.cos(r.hullYaw) - r.vz * Math.sin(r.hullYaw);

  it('drift tuning helpers: threshold, carve floor taper, intensity and brake rates', () => {
    expect(DRIFT_SPEED_THRESHOLD).toBeCloseTo(BASE_MAX * 0.36, 6);
    expect(driftSpeedThresholdFor(BASE_MAX)).toBeCloseTo(DRIFT_SPEED_THRESHOLD, 6);
    expect(driftSpeedThresholdFor(BASE_MAX * 2)).toBeCloseTo(DRIFT_SPEED_THRESHOLD * 2, 6);
    expect(LATERAL_GRIP_RATE).toBeGreaterThan(DRIFT_LATERAL_GRIP_RATE);

    // Carve floor: full through 120°, tapering to the hairpin floor.
    expect(driftCarvingFloor(0)).toBe(0.9);
    expect(driftCarvingFloor(Math.PI / 2)).toBe(0.9);
    expect(driftCarvingFloor((2 * Math.PI) / 3)).toBeCloseTo(0.9, 6);
    expect(driftCarvingFloor((5 * Math.PI) / 6)).toBeCloseTo(0.725, 6);
    expect(driftCarvingFloor(Math.PI)).toBe(0.55);
    expect(driftCarvingFloor(-Math.PI)).toBe(0.55);
    expect(driftCarvingFloor(NaN)).toBe(0.9);

    // Intensity: 0 when slow or driving straight; 1 when fast + turning.
    const base = { baseMaxSpeed: BASE_MAX };
    expect(driftIntensity({ ...base, speed0: BASE_MAX, touchActive: true, touchMag: 1, touchTurn: 1, touchAngleDelta: Math.PI / 2 })).toBe(1);
    expect(driftIntensity({ ...base, speed0: BASE_MAX, touchActive: false, keyTurn: 0 })).toBe(0);
    expect(driftIntensity({ ...base, speed0: 2, touchActive: true, touchMag: 1, touchTurn: 1, touchAngleDelta: Math.PI / 2 })).toBe(0);
    expect(driftIntensity({ ...base, speed0: BASE_MAX, touchActive: true, touchMag: 0.1, touchAngleDelta: 1.6 })).toBe(0);
    expect(driftIntensity({ ...base, speed0: DRIFT_SPEED_THRESHOLD, keyTurn: 1 })).toBe(0);
    expect(driftIntensity({ ...base, speed0: BASE_MAX, keyTurn: 0.2 })).toBe(0);
    expect(driftIntensity({ ...base, speed0: BASE_MAX, keyTurn: 1 })).toBe(1);
    expect(driftStopBrakeRate(3, false)).toBe(15);
    expect(driftStopBrakeRate(3, true)).toBe(15);
    expect(driftStopBrakeRate(18, false)).toBeCloseTo(4.8, 6);
    expect(driftStopBrakeRate(18, true)).toBeCloseTo(6, 6);
    expect(driftStopBrakeRate(6, false)).toBeGreaterThan(4.8);
    expect(driftStopBrakeRate(6, false)).toBeLessThan(15);
  });

  function stickAt(target: number, yaw: number) {
    const axes = screenRelativeDriveAxes(
      { x: Math.sin(target), y: -Math.cos(target) },
      { x: Math.sin(yaw), z: Math.cos(yaw) },
      { right: [1, 0], screenUp: [0, 1] },
    );
    return drive({
      touchActive: true, touchMagnitude: 1, touchTurn: axes.turn,
      demand: axes.throttle, touchAngleDelta: wrapAngleToPi(target - yaw),
    });
  }

  it.each([0, 3])('locks yaw immediately when releasing a turn at %i u/s', async (speed) => {
    const w = await make(0, 0, 0);
    const turning = runFor(w, drive({ keyTurn: 1 }), 0.6).last;
    expect(turning.angVel).toBeGreaterThan(1);
    w.setLocalVelocity(speed * Math.sin(turning.hullYaw), speed * Math.cos(turning.hullYaw));
    for (let i = 0; i < 9; i++) {
      const pose = w.step(IDLE, DT);
      expect(Math.abs(pose.angVel)).toBe(0);
      expect(pose.hullYaw).toBeCloseTo(turning.hullYaw, 6);
    }
  });

  it('keeps small thumb corrections planted and settles without weaving across the target', async () => {
    const w = await make(0, 0, 0);
    let pose = runFor(w, drive({ demand: 1 }), 3).last;
    for (const degrees of [3, -3, 5, -12, 8, 0]) {
      const target = degrees * Math.PI / 180;
      const start = pose.hullYaw;
      const sign = Math.sign(target - start);
      for (let i = 0; i < 30; i++) {
        const input = stickAt(target, pose.hullYaw);
        expect(driftIntensity({ ...input, speed0: pose.speed, baseMaxSpeed: BASE_MAX, touchMag: 1 })).toBe(0);
        const prev = pose;
        pose = w.step(input, 2 * DT);
        expect(sign * (pose.hullYaw - prev.hullYaw)).toBeGreaterThanOrEqual(-1e-6);
        expect(sign * (target - pose.hullYaw)).toBeGreaterThanOrEqual(-1e-6);
      }
      if (Math.abs(degrees) === 3) expect(Math.abs(pose.hullYaw)).toBe(0);
      else expect(Math.abs(target - pose.hullYaw)).toBeLessThan(0.02);
      expect(Math.abs(pose.angVel)).toBeLessThan(0.001);
      expect(Math.abs(slipOf(pose))).toBeLessThan(0.05);
    }
  });

  it.each([90, -135])('carves through a %i° mobile corner and regains grip on exit', async (degrees) => {
    const w = await make(0, 0, 0);
    let pose = runFor(w, drive({ demand: 1 }), 4).last;
    const target = degrees * Math.PI / 180;
    const preSpeed = pose.speed;
    expect(preSpeed).toBeGreaterThan(BASE_MAX);
    let maxSlip = 0;
    for (let i = 0; i < 120; i++) {
      const previousError = Math.abs(target - pose.hullYaw);
      pose = w.step(stickAt(target, pose.hullYaw), DT);
      maxSlip = Math.max(maxSlip, Math.abs(slipOf(pose)));
      expect(pose.speed).toBeGreaterThan(preSpeed * 0.5);
      expect(Math.abs(target - pose.hullYaw)).toBeLessThanOrEqual(previousError + 1e-6);
    }
    expect(maxSlip).toBeGreaterThan(1.5);
    expect(Math.abs(target - pose.hullYaw)).toBeLessThan(0.02);
    expect(Math.abs(pose.angVel)).toBeLessThan(0.001);
    expect(Math.abs(slipOf(pose))).toBeLessThan(0.05);
  });

  it('mobile sideways stick at LOW speed still turns crisply without phantom thrust', async () => {
    const w = await make(0, 0, 0);
    runFor(w, drive({ demand: 1 }), 0.2); // just rolling (~2-3 u/s)
    const preSpeed = w.getLocalPose().speed;
    expect(preSpeed).toBeLessThan(DRIFT_SPEED_THRESHOLD);
    const turn = drive({
      touchActive: true, touchTurn: 1, demand: 0,
      touchMagnitude: 1, touchAngleDelta: Math.PI / 2,
    });
    const after = runFor(w, turn, 0.3).last;
    // No carve thrust below the drift threshold: speed bleeds off under
    // the crisp low-speed brake/grip instead of jumping up, while the
    // hull still yaws smartly toward the stick (angVel ~1.45 rad/s).
    expect(after.speed).toBeLessThan(preSpeed);
    expect(after.hullYaw).toBeGreaterThan(0.2);
    expect(after.angVel).toBeGreaterThan(0.8);
  });

  it('arrests steering on release while existing sideways momentum glides out', async () => {
    const w = await make(0, 0, 0);
    runFor(w, drive({ demand: 1 }), 4);
    const turning = runFor(w, drive({ demand: 1, keyTurn: 1 }), 0.4).last;
    expect(Math.abs(slipOf(turning))).toBeGreaterThan(1.5);
    const first = w.step(IDLE, DT);
    expect(Math.abs(slipOf(first))).toBeGreaterThan(Math.abs(slipOf(turning)) * 0.7);
    expect(first.angVel).toBeLessThan(turning.angVel);
    const settled = runFor(w, IDLE, 0.2).last;
    expect(Math.abs(settled.angVel)).toBeLessThan(0.03);
    expect(Math.abs(settled.hullYaw - turning.hullYaw)).toBeLessThan(0.14);
  });

  it('glides to a stop from overdrive without inventing yaw', async () => {
    const w = await make(0, 0, 0.7);
    const pre = runFor(w, drive({ demand: 1 }), 4).last;
    expect(pre.speed).toBeGreaterThan(BASE_MAX);
    let pose = pre;
    for (let i = 1; i <= 30; i++) {
      const previousSpeed = pose.speed;
      pose = w.step(IDLE, DT);
      expect(pose.speed).toBeLessThanOrEqual(previousSpeed + 1e-5);
      expect(Math.abs(pose.hullYaw - pre.hullYaw)).toBeLessThan(0.05);
      expect(Math.abs(pose.angVel)).toBeLessThan(0.001);
      if (i === 9) expect(pose.speed).toBeGreaterThan(pre.speed * 0.35);
      if (i === 20) expect(pose.speed).toBeGreaterThan(0.3);
    }
    expect(pose.speed).toBeLessThan(0.3);
  });

  it('setLocalVelocity sets exact velocity and rejects NaN / parked / disposed', async () => {
    const w = await make(0, 0, 0);
    w.setLocalVelocity(3, -4);
    const r = w.step(IDLE, 0);
    expect(r.vx).toBeCloseTo(3, 6);
    expect(r.vz).toBeCloseTo(-4, 6);
    expect(w.getLocalPose().speed).toBeCloseTo(5, 6);
    // NaN / Infinity are ignored (velocity unchanged).
    w.setLocalVelocity(NaN, 1);
    w.setLocalVelocity(1, Infinity);
    expect(w.getLocalPose().vx).toBeCloseTo(3, 6);
    expect(w.getLocalPose().vz).toBeCloseTo(-4, 6);
    // Parked: ignored.
    w.parkLocalTank();
    w.setLocalVelocity(9, 9);
    expect(w.getLocalPose().speed).toBe(0);
    // Disposed: ignored, no throw.
    w.teleportLocalTank(0, 0, 0);
    w.dispose();
    expect(() => w.setLocalVelocity(1, 1)).not.toThrow();
    expect(w.getLocalPose().speed).toBe(0);
  });

  it('removeKinematic removes immediately (ray-miss + drive-through) and tolerates unknown ids', async () => {
    const w = await make(0, 0, 0);
    w.syncKinematics([kin({ id: 'victim', x: 0, z: 6 })]);
    publish(w);
    expect(mustHit(w.castShellRay(0, 0, 0, 1, 30)).id).toBe('victim');
    w.removeKinematic('victim');
    // Same-frame (pre-step) raycast already misses the removed body.
    expect(w.castShellRay(0, 0, 0, 1, 30)).toBeNull();
    // Unknown / double removal is a safe no-op.
    expect(() => w.removeKinematic('nope')).not.toThrow();
    expect(() => w.removeKinematic('victim')).not.toThrow();
    // And the tank drives straight through the former body line.
    const { last, ramHits } = runFor(w, drive({ demand: 1 }), 3);
    expect(last.z).toBeGreaterThan(7);
    expect(ramHits.filter((c) => c.otherId === 'victim')).toHaveLength(0);
    // Re-syncing the id afterwards resurrects it cleanly as a fresh body.
    w.syncKinematics([kin({ id: 'victim', x: 30, z: 30 })]);
    publish(w);
    expect(mustHit(w.castShellRay(30, 20, 0, 1, 30)).id).toBe('victim');
  });
});

describe('wall collision: sliding, CCD, sync semantics', () => {
  it('slides smoothly along an angled wall without snagging or tunnelling', async () => {
    // Wall face at z = 7.5 (centre 8, depth 1). Hull half-depth 1.025,
    // so centre contact z ≈ 6.475. Heading mostly +X, slightly into wall.
    const w = await make(0, 5, Math.PI / 2 - 0.3);
    w.syncWalls([wall('w1', 0, 8, 120, 1)]);
    let maxZ = -Infinity;
    let last = w.step(IDLE, 0);
    for (let i = 0; i < 180; i++) {
      last = w.step(drive({ demand: 1 }), DT);
      maxZ = Math.max(maxZ, last.z);
    }
    expect(maxZ).toBeGreaterThan(5.8); // reached & slid along the wall face
    expect(maxZ).toBeLessThan(6.75); // never punches through the face
    expect(last.x).toBeGreaterThan(12); // slid a long way along it
    expect(last.speed).toBeGreaterThan(6); // kept driving, no snag-stop
    expect(last.z).toBeGreaterThan(4.5); // glanced cleanly without bouncing back
  });

  it('zero tunnelling at max overdrive speed into a thin wall (CCD)', async () => {
    const w = await make(0, 0, 0);
    w.syncWalls([wall('thin', 0, 8, 40, 0.2)]);
    publish(w);
    // Slam at beyond-overdrive velocity straight at the 0.2-thick wall.
    const overdriveMax = MAX_LINEAR_VELOCITY * BASE_CRUISE_SPEED_SCALE * (1 + STRAIGHT_MOMENTUM_MAX_BONUS);
    w.applyLocalImpulse(0, TANK_BODY_MASS * (overdriveMax + 4));
    let maxZ = -Infinity;
    for (let i = 0; i < 180; i++) {
      const r = w.step(drive({ demand: 1 }), DT);
      maxZ = Math.max(maxZ, r.z);
    }
    // Wall near face z=7.9; contact centre ≈ 6.875. Must stay behind it.
    expect(maxZ).toBeLessThan(7.2);
    expect(w.getLocalPose().speed).toBeLessThan(1);
  });

  it('head-on wall stop: hull halts at contact distance, no creep-through', async () => {
    const w = await make(0, 0, 0);
    w.syncWalls([wall('w1', 0, 6, 20, 1)]);
    const { last } = runFor(w, drive({ demand: 1 }), 4);
    expect(last.z).toBeGreaterThan(4.2);
    expect(last.z).toBeLessThan(4.85); // contact ≈ 4.475 + solver slop
    expect(last.speed).toBeLessThan(0.6);
  });

  it('syncWalls removal is effective immediately for queries and next-frame driving', async () => {
    const w = await make(0, 0, 0);
    w.syncWalls([wall('w1', 0, 10, 10, 1)]);
    publish(w);
    expect(mustHit(w.castShellRay(0, 0, 0, 1, 30)).id).toBe('w1');
    w.syncWalls([]);
    // Same-frame (pre-step) raycast must already miss the dead wall.
    expect(w.castShellRay(0, 0, 0, 1, 30)).toBeNull();
    expect(w.verifyPeerHit(0, 0, 0, 20)).toEqual({ clear: true });
    // And the tank drives straight through the former wall line
    // (needs >2s from rest to cover 9.5u at the tuned ramp/damping).
    const { last } = runFor(w, drive({ demand: 1 }), 3.5);
    expect(last.z).toBeGreaterThan(11);
    expect(last.speed).toBeGreaterThan(2);
  });

  it('syncWalls incremental diff: kept walls stay, moved walls move, kinds preserved', async () => {
    const w = await make(0, 0, 0);
    w.syncWalls([wall('a', 0, 10, 10, 1), wall('b', 20, 10, 10, 1, 'stash')]);
    publish(w);
    expect(mustHit(w.castShellRay(0, 0, 0, 1, 30)).id).toBe('a');
    expect(mustHit(w.castShellRay(20, 0, 0, 1, 30))).toMatchObject({ id: 'b', kind: 'stash' });
    // Move 'a' closer, drop 'b'.
    w.syncWalls([wall('a', 0, 6, 10, 1)]);
    publish(w);
    const moved = mustHit(w.castShellRay(0, 0, 0, 1, 30));
    expect(moved.id).toBe('a');
    expect(moved.z).toBeCloseTo(5.5, 4);
    expect(w.castShellRay(20, 0, 0, 1, 30)).toBeNull();
  });

  it('kinematics pass through walls (zero solver pairs) but still raycast', async () => {
    const w = await make(60, 60, 0);
    w.syncWalls([wall('mid', 0, 6, 20, 1)]);
    publish(w);
    for (let i = 0; i <= 10; i++) {
      w.syncKinematics([kin({ id: 'ghost', x: 0, z: i * 1.2 })]);
      w.step(IDLE, DT);
    }
    const hit = mustHit(w.castShellRay(0, 20, 0, -1, 30));
    expect(hit).toMatchObject({ id: 'ghost', kind: 'remote' });
    expect(hit.z).toBeCloseTo(13.025, 4);
  });
});

describe('castShellRay', () => {
  it('hits a maze wall at the exact face point with opposing normal + toi/t', async () => {
    const w = await make(0, 0, 0);
    w.syncWalls([wall('w1', 0, 10, 10, 1)]);
    publish(w);
    const hit = mustHit(w.castShellRay(0, 0, 0, 1, 30));
    expect(hit.id).toBe('w1');
    expect(hit.kind).toBe('wall');
    expect(hit.x).toBeCloseTo(0, 6);
    expect(hit.z).toBeCloseTo(9.5, 4);
    expect(hit.nx).toBeCloseTo(0, 6);
    expect(hit.nz).toBeCloseTo(-1, 6);
    expect(hit.toi).toBeCloseTo(9.5, 4);
    expect(hit.t).toBeCloseTo(9.5 / 30, 6);
    // Ricochet reflection: d' = d - 2(d.n)n flips z, keeps x.
    const d = { x: 0, z: 1 };
    const dot = d.x * hit.nx + d.z * hit.nz;
    expect(d.x - 2 * dot * hit.nx).toBeCloseTo(0, 6);
    expect(d.z - 2 * dot * hit.nz).toBeCloseTo(-1, 6);
  });

  it('diagonal ray ricochet normal is the wall face normal', async () => {
    const w = await make(0, 0, 0);
    w.syncWalls([wall('w1', 0, 10, 10, 1)]);
    publish(w);
    const s = Math.SQRT1_2;
    const hit = mustHit(w.castShellRay(-5, 5, s, s, 30));
    expect(hit.id).toBe('w1');
    expect(hit.z).toBeCloseTo(9.5, 3);
    expect(hit.x).toBeCloseTo(-0.5, 3);
    expect(hit.nx).toBeCloseTo(0, 6);
    expect(hit.nz).toBeCloseTo(-1, 6);
    expect(hit.toi).toBeCloseTo(4.5 * Math.SQRT2, 3);
  });

  it('hits a kinematic remote, respects excludeIds, wallsOnly, and nearest-wins', async () => {
    const w = await make(0, 0, 0);
    w.syncWalls([wall('w1', 0, 10, 10, 1)]);
    w.syncKinematics([kin({ id: 'peer-1', x: 0, z: 6 })]);
    publish(w);
    const remote = mustHit(w.castShellRay(0, 0, 0, 1, 30));
    expect(remote).toMatchObject({ id: 'peer-1', kind: 'remote' });
    expect(remote.z).toBeCloseTo(6 - LOCAL_HALF_D, 4);
    expect(remote.toi).toBeCloseTo(6 - LOCAL_HALF_D, 4);

    const through = mustHit(
      w.castShellRay(0, 0, 0, 1, 30, { excludeIds: new Set(['peer-1']) }),
    );
    expect(through.id).toBe('w1');

    const wallsOnly = mustHit(w.castShellRay(0, 0, 0, 1, 30, { wallsOnly: true }));
    expect(wallsOnly.id).toBe('w1');

    // Excluding everything on the line → null, not a phantom hit.
    expect(
      w.castShellRay(0, 0, 0, 1, 30, { excludeIds: new Set(['peer-1', 'w1']) }),
    ).toBeNull();
  });

  it('local tank is excluded by default, hittable with includeLocal', async () => {
    const w = await make(0, 0, 0);
    publish(w); // publish local collider proxy
    expect(w.castShellRay(-5, 0, 1, 0, 30)).toBeNull();
    const hit = mustHit(w.castShellRay(-5, 0, 1, 0, 30, { includeLocal: true }));
    expect(hit).toMatchObject({ id: LOCAL_TANK_ID, kind: 'local' });
    expect(hit.x).toBeCloseTo(-LOCAL_HALF_W, 4);
    expect(hit.nx).toBeCloseTo(-1, 6);
    // Owner-exclusion pattern used by the shell system:
    expect(
      w.castShellRay(-5, 0, 1, 0, 30, {
        includeLocal: true,
        excludeIds: new Set([LOCAL_TANK_ID]),
      }),
    ).toBeNull();
  });

  it('respects maxDist, normalizes direction, and rejects degenerate rays', async () => {
    const w = await make(0, 0, 0);
    w.syncWalls([wall('w1', 0, 10, 10, 1)]);
    publish(w);
    expect(w.castShellRay(0, 0, 0, 1, 5)).toBeNull();
    expect(w.castShellRay(0, 0, 0, 0, 30)).toBeNull();
    expect(w.castShellRay(0, 0, 0, 1, 0)).toBeNull();
    expect(w.castShellRay(0, 0, NaN, 1, 30)).toBeNull();
    // Non-unit direction still reports toi in world units.
    const hit = mustHit(w.castShellRay(0, 0, 0, 7, 30));
    expect(hit.toi).toBeCloseTo(9.5, 4);
    expect(hit.t).toBeCloseTo(9.5 / 30, 6);
  });

  it('reports wall kinds sandbox/stash distinctly', async () => {
    const w = await make(0, 0, 0);
    w.syncWalls([
      wall('sb', 0, 10, 10, 1, 'sandbox'),
      wall('st', 20, 10, 10, 1, 'stash'),
    ]);
    publish(w);
    expect(mustHit(w.castShellRay(0, 0, 0, 1, 30))).toMatchObject({ id: 'sb', kind: 'sandbox' });
    expect(mustHit(w.castShellRay(20, 0, 0, 1, 30))).toMatchObject({ id: 'st', kind: 'stash' });
  });
});

describe('ram contacts', () => {
  it('fires RamContactEvent with pre-impact approach velocity, exactly the struck peer', async () => {
    const w = await make(0, 0, 0);
    w.syncKinematics([kin({ id: 'peer-1', x: 0, z: 6 })]);
    publish(w);
    let ram: ReturnType<PhysicsWorld2D['step']> | null = null;
    for (let i = 0; i < 300 && !ram; i++) {
      const r = w.step(drive({ demand: 1 }), DT);
      if (r.ramContacts.length) ram = r;
    }
    expect(ram).not.toBeNull();
    const event = (ram as NonNullable<typeof ram>).ramContacts;
    expect(event).toHaveLength(1);
    expect(event[0]).toMatchObject({ otherId: 'peer-1', otherKind: 'remote' });
    expect(event[0].otherZ).toBeCloseTo(6, 4);
    // Closing speed: approach captured BEFORE the solver ate the hit.
    const done = ram as NonNullable<typeof ram>;
    expect(done.approachVz).toBeGreaterThan(3);
    expect(done.speed).toBeLessThan(done.approachVz); // impact absorbed
    expect(Math.hypot(done.approachVx, done.approachVz)).toBeGreaterThan(3);
  });

  it('ram against an entity reports entity kind; far peers never fire', async () => {
    const w = await make(0, 0, 0);
    w.syncKinematics([
      kin({ id: 'far', kind: 'dummy', x: 40, z: 40 }),
      kin({ id: 'poly-7', kind: 'entity', x: 0, z: 5 }),
    ]);
    publish(w);
    const { ramHits } = runFor(w, drive({ demand: 1 }), 3);
    expect(ramHits).toHaveLength(1);
    expect(ramHits[0]).toMatchObject({ otherId: 'poly-7', otherKind: 'entity' });
  });

  it('slow contact still reports (event is penetration-based, not speed-gated)', async () => {
    const w = await make(0, 0, 0);
    // Peer nose 1.45u ahead of the hull nose; a 10%-demand creep covers
    // that in ~3s at the tuned ramp (equilibrium ≈0.6 u/s), so give it 6s.
    w.syncKinematics([kin({ id: 'peer-1', x: 0, z: 3.5 })]);
    publish(w);
    const { ramHits } = runFor(w, drive({ demand: 0.1 }), 6);
    expect(ramHits.length).toBeGreaterThanOrEqual(1);
    expect(ramHits[0].otherId).toBe('peer-1');
  });
});

describe('park / teleport / impulse / scale', () => {
  it('parked tank never moves, collides, or raycasts as local', async () => {
    const w = await make(0, 0, 0);
    runFor(w, drive({ demand: 1 }), 1);
    publish(w);
    w.parkLocalTank();
    const parked = w.getLocalPose();
    expect(parked.parked).toBe(true);
    expect(parked.speed).toBe(0);
    const { last } = runFor(w, drive({ demand: 1, keyTurn: 1 }), 1);
    expect(last.x).toBeCloseTo(parked.x, 3);
    expect(last.z).toBeCloseTo(parked.z, 3);
    expect(last.speed).toBe(0);
    expect(w.castShellRay(parked.x - 5, parked.z, 1, 0, 30, { includeLocal: true })).toBeNull();
    // Impulse while parked is a no-op for pose.
    w.applyLocalImpulse(0, TANK_BODY_MASS * 5);
    w.step(drive({ demand: 1 }), DT);
    expect(w.getLocalPose().speed).toBe(0);
  });

  it('parked tank does not collide: a kinematic can be teleported onto it silently', async () => {
    const w = await make(0, 0, 0);
    publish(w);
    w.parkLocalTank();
    w.syncKinematics([kin({ id: 'peer-1', x: 0, z: 0 })]); // dead-on overlap
    const { ramHits, last } = runFor(w, drive({ demand: 1 }), 1);
    expect(last.ramContacts).toHaveLength(0);
    expect(ramHits).toHaveLength(0);
    expect(last.x).toBe(0);
    expect(last.z).toBe(0);
  });

  it('teleport repositions instantly with zero velocity and restores collision', async () => {
    const w = await make(0, 0, 0);
    runFor(w, drive({ demand: 1 }), 1);
    w.parkLocalTank();
    w.teleportLocalTank(10, -3, Math.PI / 2);
    const pose = w.getLocalPose();
    expect(pose).toMatchObject({ parked: false, speed: 0 });
    expect(pose.x).toBeCloseTo(10, 6);
    expect(pose.z).toBeCloseTo(-3, 6);
    expect(pose.hullYaw).toBeCloseTo(Math.PI / 2, 6);
    // Drives +X from the new heading, no residual +Z velocity.
    const r = runFor(w, drive({ demand: 1 }), 1).last;
    expect(r.x).toBeGreaterThan(10.5);
    expect(Math.abs(r.vz)).toBeLessThan(0.5);
    // Post-step local raycast finds the teleported hull.
    const hit = mustHit(w.castShellRay(6, -3, 1, 0, 30, { includeLocal: true }));
    expect(hit.id).toBe(LOCAL_TANK_ID);
  });

  it('teleport without yaw keeps current heading', async () => {
    const w = await make(0, 0, 0.7);
    w.teleportLocalTank(5, 5);
    expect(w.getLocalPose().hullYaw).toBeCloseTo(0.7, 6);
  });

  it('applyLocalImpulse knocks the hull (ram knockback surface)', async () => {
    const w = await make(0, 0, 0);
    w.applyLocalImpulse(0, TANK_BODY_MASS * 4);
    const r = w.step(IDLE, 0);
    expect(r.vz).toBeCloseTo(4, 4);
    const w2 = await make(0, 0, 0);
    w2.applyLocalImpulse(NaN, 1);
    expect(w2.getLocalPose().speed).toBe(0);
  });

  it('setLocalTankScale grows the collider (wall stop moves out)', async () => {
    const base = await make(0, 0, 0);
    base.syncWalls([wall('w1', 0, 6, 20, 1)]);
    const baseZ = runFor(base, drive({ demand: 1 }), 4).last.z;

    const big = await make(0, 0, 0);
    big.syncWalls([wall('w1', 0, 6, 20, 1)]);
    big.setLocalTankScale(2);
    const bigZ = runFor(big, drive({ demand: 1 }), 4).last.z;
    // Double half-depth: contact centre 2*1.025 closer to origin
    // (base contact ≈ 4.45; scaled contact ≈ 4.45 - 1.025 = 3.43).
    expect(baseZ - bigZ).toBeCloseTo(LOCAL_HALF_D, 0);
    expect(bigZ).toBeLessThan(3.6);
    // Invalid scales ignored.
    big.setLocalTankScale(0);
    big.setLocalTankScale(-2);
    big.setLocalTankScale(NaN);
    expect(big.getLocalPose().x).toBeCloseTo(0, 4);
  });
});

describe('peer-witness verification', () => {
  it('verifyPeerMove detects a wall clip with sane toi and passes a clear corridor', async () => {
    const w = await make(50, 50, 0);
    w.syncWalls([wall('w1', 0, 10, 10, 1)]);
    publish(w);
    // Hull (halfDepth 1.025) travelling z 8 -> 12 crosses face 9.5:
    // shape cast toi ≈ (9.5 - 1.025 - 8) / 4 = 0.119.
    const clip = w.verifyPeerMove(0, 8, 0, 12, LOCAL_HALF_W, LOCAL_HALF_D, 0);
    expect(clip.clipped).toBe(true);
    expect(clip.toi).toBeGreaterThan(0.05);
    expect(clip.toi).toBeLessThan(0.25);
    // Same travel beside the wall (x=8): clear.
    expect(w.verifyPeerMove(8, 8, 8, 12, LOCAL_HALF_W, LOCAL_HALF_D, 0)).toEqual({
      clipped: false,
      toi: 1,
    });
    // Short hop that stops before the wall: clear.
    expect(w.verifyPeerMove(0, 6, 0, 7, LOCAL_HALF_W, LOCAL_HALF_D, 0).clipped).toBe(false);
    // Stationary inside the wall: clipped at toi 0.
    expect(w.verifyPeerMove(0, 10, 0, 10, LOCAL_HALF_W, LOCAL_HALF_D, 0)).toEqual({
      clipped: true,
      toi: 0,
    });
    // Stationary in open floor: clear.
    expect(w.verifyPeerMove(0, 0, 0, 0, LOCAL_HALF_W, LOCAL_HALF_D, 0).clipped).toBe(false);
  });

  it('verifyPeerMove ignores other tanks (walls only)', async () => {
    const w = await make(50, 50, 0);
    w.syncKinematics([kin({ id: 'peer-1', x: 0, z: 10 })]);
    publish(w);
    // Path straight through a peer: not a WALL clip.
    expect(w.verifyPeerMove(0, 8, 0, 12, LOCAL_HALF_W, LOCAL_HALF_D, 0).clipped).toBe(false);
  });

  it('verifyPeerHit detects wall occlusion with wallId and passes clear LOS', async () => {
    const w = await make(50, 50, 0);
    w.syncWalls([wall('shield-wall', 0, 10, 10, 1, 'sandbox')]);
    publish(w);
    expect(w.verifyPeerHit(0, 0, 0, 20)).toEqual({ clear: false, wallId: 'shield-wall' });
    expect(w.verifyPeerHit(20, 0, 20, 20)).toEqual({ clear: true });
    // Target before the wall: clear. Wall beyond target does not count.
    expect(w.verifyPeerHit(0, 0, 0, 5)).toEqual({ clear: true });
    // Degenerate segment: clear.
    expect(w.verifyPeerHit(0, 0, 0, 0)).toEqual({ clear: true });
    // Removed wall immediately clears LOS.
    w.syncWalls([]);
    expect(w.verifyPeerHit(0, 0, 0, 20)).toEqual({ clear: true });
  });
});

describe('kinematic sync behaviour', () => {
  it('moving a kinematic peer moves its raycast/ram target', async () => {
    const w = await make(0, 0, 0);
    w.syncKinematics([kin({ id: 'peer-1', x: 0, z: 20 })]);
    publish(w);
    expect(mustHit(w.castShellRay(0, 0, 0, 1, 40)).z).toBeCloseTo(20 - LOCAL_HALF_D, 3);
    w.syncKinematics([kin({ id: 'peer-1', x: 0, z: 8 })]);
    publish(w);
    expect(mustHit(w.castShellRay(0, 0, 0, 1, 40)).z).toBeCloseTo(8 - LOCAL_HALF_D, 3);
    // Removal: ray no longer finds it.
    w.syncKinematics([]);
    publish(w);
    expect(w.castShellRay(0, 0, 0, 1, 40)).toBeNull();
  });

  it('rotated kinematic peer raycasts with rotated extents', async () => {
    const w = await make(40, 40, 0);
    // Peer yawed 90deg: its half-depth now lies along X.
    w.syncKinematics([kin({ id: 'peer-1', x: 0, z: 10, yaw: Math.PI / 2 })]);
    publish(w);
    const alongZ = mustHit(w.castShellRay(0, 0, 0, 1, 40));
    expect(alongZ.z).toBeCloseTo(10 - LOCAL_HALF_W, 3);
    const alongX = mustHit(w.castShellRay(-10, 10, 1, 0, 40));
    expect(alongX.x).toBeCloseTo(-LOCAL_HALF_D, 3);
  });

  it('contact with the nearest peer fires once and holds (no event spam)', async () => {
    const w = await make(0, 0, 0);
    // 'a' directly ahead; 'b' behind it — the hull can only reach 'a'
    // (kinematics never overlap each other for the solver).
    w.syncKinematics([
      kin({ id: 'a', x: 0, z: 5 }),
      kin({ id: 'b', x: 0, z: 12 }),
    ]);
    publish(w);
    let sawA = 0;
    let sawB = 0;
    for (let i = 0; i < 240; i++) {
      const r = w.step(drive({ demand: 1 }), DT);
      for (const c of r.ramContacts) {
        if (c.otherId === 'a') sawA += 1;
        if (c.otherId === 'b') sawB += 1;
      }
    }
    expect(sawA).toBe(1); // deduped: one event per continuous contact
    expect(sawB).toBe(0);
  });

  it('two peers side by side both report in one run', async () => {
    const w = await make(0, 0, 0);
    // Straddle the hull nose: each overlaps half the nose width.
    w.syncKinematics([
      kin({ id: 'left', x: -0.9, z: 3.2 }),
      kin({ id: 'right', x: 0.9, z: 3.2 }),
    ]);
    publish(w);
    const { ramHits } = runFor(w, drive({ demand: 1 }), 3);
    const ids = ramHits.map((c) => c.otherId).sort();
    expect(ids).toEqual(['left', 'right']);
  });
});

describe('local wall contacts', () => {
  it.each([
    { x: 0, z: 1, nx: 0, nz: -1 }, { x: 0, z: -1, nx: 0, nz: 1 },
    { x: 1, z: 0, nx: -1, nz: 0 }, { x: -1, z: 0, nx: 1, nz: 0 },
  ])('reports outward ($nx, $nz) and only the incoming normal speed on sync', async ({ x, z, nx, nz }) => {
    const w = await make();
    const d = (x ? LOCAL_HALF_W : LOCAL_HALF_D) + 0.49;
    w.syncWalls([wall('edge', d * x, d * z, x ? 1 : 30, z ? 1 : 30, 'stash')]);
    w.setLocalVelocity(20 * x + 3 * z, 20 * z - 3 * x);
    const result = w.step(IDLE, 0);
    expect(result.wallContacts).toEqual([{ wallId: 'edge', wallKind: 'stash', nx, nz, impactSpeed: 20 }]);
    expect(result.ramContacts).toEqual([]);
    expect(result.speed).toBeLessThan(5);
    expect(w.step(IDLE, DT).wallContacts).toEqual([]);
  });

  it('captures velocity after drive impulses on the actual contact substep of a long frame', async () => {
    const w = await make();
    w.syncWalls([wall('barrier', 0, LOCAL_HALF_D + 1.15, 20, 1)]);
    publish(w);
    w.setLocalVelocity(0, 11);
    const result = w.step(drive({ demand: 1 }), 0.1);
    expect(result.wallContacts).toHaveLength(1);
    const hit = result.wallContacts[0];
    expect(hit).toMatchObject({ wallId: 'barrier', wallKind: 'maze', nx: 0, nz: -1 });
    expect(hit.impactSpeed).toBeGreaterThan(result.approachVz);
    expect(hit.impactSpeed).toBeLessThanOrEqual(MAX_LINEAR_VELOCITY * BASE_CRUISE_SPEED_SCALE + 0.5);
    expect(result.speed).toBeLessThan(1);
  });

  it('returns empty contacts when parked or disposed', async () => {
    const w = await make();
    w.parkLocalTank();
    w.syncWalls([wall('edge', 0, 0, 3, 3)]);
    expect(w.step(IDLE, DT).wallContacts).toEqual([]);
    w.dispose();
    expect(w.step(IDLE, DT).wallContacts).toEqual([]);
  });
});

describe('shield charge drive modifiers', () => {
  it('zero and omitted charge give exactly the same motion through cruise, turn, coast and reverse', async () => {
    const a = await make(), b = await make();
    for (const input of [drive({ demand: 1 }), drive({ demand: 1, keyTurn: 1 }), IDLE, drive({ demand: -1 })]) {
      for (let i = 0; i < 80; i++) {
        expect(a.step(input, DT)).toEqual(b.step({ ...input, shieldCharge: 0 }, DT));
      }
    }
  });

  it('adds turn authority and a small straight-line cruise bonus', async () => {
    const a = await make(), b = await make();
    const regular = runFor(a, drive({ demand: 1 }), 5).last;
    const charged = runFor(b, drive({ demand: 1, shieldCharge: 1 }), 5).last;
    expect(charged.speed).toBeGreaterThan(regular.speed);
    expect(charged.speed).toBeLessThan(regular.speed * 1.1);
    a.setLocalVelocity(0, 16);
    b.setLocalVelocity(0, 16);
    const turn = drive({ demand: 1, keyTurn: 1 });
    const normalTurn = a.step(turn, DT);
    const chargedTurn = b.step({ ...turn, shieldCharge: 1 }, DT);
    expect(chargedTurn.angVel / normalTurn.angVel).toBeCloseTo(1.3, 4);
  });

  it.each([0, -1])('takes longer to stop from the same speed with demand %i', async demand => {
    const distances: number[] = [];
    for (const shieldCharge of [0, 1]) {
      const w = await make();
      w.setLocalVelocity(0, 17);
      let result = w.getLocalPose();
      for (let i = 0; i < 180 && result.vz > 0.01; i++) {
        w.step(drive({ demand, shieldCharge }), DT);
        result = w.getLocalPose();
      }
      expect(result.vz).toBeLessThanOrEqual(0.01);
      distances.push(result.z);
    }
    expect(distances[1]).toBeGreaterThan(distances[0] * 1.1);
  });
});

describe('Rapier3D dynamic world: gravity, 3D polygons, wrecks & 3D raycasts', () => {
  it('real 3D gravity: an upward impulse hops the hull, then gravity settles it back on the floor', async () => {
    const w = await make(0, 0, 0);
    publish(w);
    const grounded = w.getLocalPose();
    expect(grounded.y).toBeCloseTo(TANK_GROUND_Y, 2);
    // 8 u/s upward impulse (mass * dv), zero horizontal impulse.
    w.applyLocalImpulse(0, 0, 8 * TANK_BODY_MASS);
    expect(w.getLocalPose().vy).toBeCloseTo(8, 4);
    let maxY = -Infinity;
    let last: { x: number; y: number; z: number; vy: number } = w.getLocalPose();
    for (let i = 0; i < 180; i++) {
      last = w.step(IDLE, DT);
      maxY = Math.max(maxY, last.y);
    }
    // Ballistic hop: v^2 / 2g = 64 / 48 ≈ 1.33u above rest (damping trims it a little).
    expect(maxY).toBeGreaterThan(TANK_GROUND_Y + 0.5);
    expect(maxY).toBeLessThan(TANK_GROUND_Y + 2);
    // Gravity pulled it cleanly back onto the studio floor (y = 0 top):
    // centre rests at TANK_GROUND_Y, vertical velocity dead, no bounce-away.
    expect(last.y).toBeCloseTo(TANK_GROUND_Y, 2);
    expect(Math.abs(last.vy)).toBeLessThan(0.05);
    expect(last.x).toBeCloseTo(grounded.x, 4);
    expect(last.z).toBeCloseTo(grounded.z, 4);
  });

  it('dynamic 3D polygon pushing scales with real mass: Lv1 (9) is shoved far faster than Lv4 (48), tank never dragged backward', async () => {
    async function shove(level: number, mass: number) {
      const w = await make(0, 0, 0);
      w.syncDynamicPolygons([dynPoly({ id: 'p', x: 0, z: 4.5, level, mass })]);
      publish(w);
      const startZ = dynPose(w, 'p').z;
      let maxPolySpeed = 0;
      let minTankVz = Infinity;
      let tankPassesStart = false;
      for (let i = 0; i < 180; i++) {
        const r = w.step(drive({ demand: 1 }), DT);
        const p = dynPose(w, 'p');
        maxPolySpeed = Math.max(maxPolySpeed, Math.hypot(p.vx, p.vz));
        minTankVz = Math.min(minTankVz, r.vz);
        if (r.z > startZ) tankPassesStart = true;
      }
      const finalPoly = dynPose(w, 'p');
      return {
        displacement: finalPoly.z - startZ,
        maxPolySpeed,
        finalPolySpeed: Math.hypot(finalPoly.vx, finalPoly.vz),
        minTankVz,
        tankPassesStart,
        tankFinalZ: w.getLocalPose().z,
      };
    }
    const light = await shove(1, 9);
    const heavy = await shove(4, 48);
    // Identical driving: the light prism is bulldozed much farther and faster.
    expect(light.displacement).toBeGreaterThan(heavy.displacement * 1.5);
    expect(light.maxPolySpeed).toBeGreaterThan(heavy.maxPolySpeed * 1.3);
    expect(light.finalPolySpeed).toBeGreaterThan(heavy.finalPolySpeed * 1.25);
    // Zero backward drag on the tank in both runs (approach velocity never
    // goes negative) and it keeps ploughing past the polygon's start line.
    expect(light.minTankVz).toBeGreaterThanOrEqual(0);
    expect(heavy.minTankVz).toBeGreaterThanOrEqual(0);
    expect(light.tankPassesStart).toBe(true);
    expect(heavy.tankPassesStart).toBe(true);
    expect(light.tankFinalZ).toBeGreaterThan(heavy.tankFinalZ);
  });

  it('dynamic 3D polygon bounces off a 3D maze wall and billiards into a second dynamic polygon', async () => {
    const w = await make(30, 30, 0);
    // Wall face at z = 9.5 spanning x in [-10, 10].
    w.syncWalls([wall('w1', 0, 10, 20, 1)]);
    w.syncDynamicPolygons([
      dynPoly({ id: 'a', x: 0, z: 8, level: 2, mass: 16, y: 0.5 }),
      dynPoly({ id: 'b', x: 0, z: 6, level: 2, mass: 16, y: 0.5 }),
    ]);
    publish(w);
    const bStart = dynPose(w, 'b');
    expect(Math.abs(bStart.z - 6)).toBeLessThan(0.05);
    // Launch 'a' hard at the wall and slightly up (real 3D impulse, mass 16).
    w.applyDynamicPolygonImpulse('a', 0, 8 * 16, 20 * 16);
    let maxVzA = -Infinity;
    let minVzAAfterWall = 0;
    let sawWallZone = false;
    let maxSpeedB = 0;
    let bSpeedAfterWallZone = 0;
    for (let i = 0; i < 300; i++) {
      w.step(IDLE, DT);
      const a = dynPose(w, 'a');
      const b = dynPose(w, 'b');
      maxVzA = Math.max(maxVzA, a.vz);
      // Wall zone: 'a' centre within ~1u of the wall face (9.5 - radius/contact).
      if (a.z > 8.5) sawWallZone = true;
      if (sawWallZone) {
        minVzAAfterWall = Math.min(minVzAAfterWall, a.vz);
        bSpeedAfterWallZone = Math.max(bSpeedAfterWallZone, Math.hypot(b.vx, b.vz));
      }
      maxSpeedB = Math.max(maxSpeedB, Math.hypot(b.vx, b.vz));
    }
    const aFinal = dynPose(w, 'a');
    const bFinal = dynPose(w, 'b');
    // 'a' really flew at the wall…
    expect(maxVzA).toBeGreaterThan(10);
    expect(sawWallZone).toBe(true);
    // …bounced back off it (velocity sign flip after reaching the wall)…
    expect(minVzAAfterWall).toBeLessThan(-0.3);
    // …and the rebound billiarded into 'b': 'b' only really moves after
    // 'a' has come back off the wall, and ends displaced from its start.
    expect(bSpeedAfterWallZone).toBeGreaterThan(1.5);
    expect(maxSpeedB).toBeGreaterThan(1.5);
    expect(Math.abs(bFinal.z - bStart.z)).toBeGreaterThan(0.3);
    // 'a' stayed in front of the wall face the whole time (no tunnelling).
    expect(aFinal.z).toBeLessThan(9.5);
    // Both are still live dynamic bodies with finite 3D poses.
    for (const p of [aFinal, bFinal]) {
      expect([p.x, p.y, p.z, p.vx, p.vy, p.vz, p.qx, p.qy, p.qz, p.qw]).toEqual(
        expect.arrayContaining([expect.any(Number)]),
      );
      expect(Number.isFinite(p.x + p.y + p.z + p.speed)).toBe(true);
    }
  });

  it('real 3D dynamic tumbling wreck: arcs under gravity, tumbles, bounces, settles, and does not block the tank', async () => {
    const w = await make(0, 0, 0);
    w.spawnDynamicWreck({
      id: 7, kind: 'tank', x: 0, y: 3, z: 3.5, yaw: 0.4, scale: 1,
      vx: 0, vy: 6, vz: 4, angVx: 4, angVy: 2, angVz: 3,
    });
    publish(w);
    const start = w.getDynamicWreckPose(7);
    expect(start).not.toBeNull();
    let maxY = -Infinity;
    let minYAfterArc = Infinity;
    let maxTiltXZ = 0;
    let arcApexSeen = false;
    let bouncedOffFloor = false;
    let prevVy = start!.vy;
    for (let i = 0; i < 180; i++) {
      w.step(IDLE, DT);
      const p = w.getDynamicWreckPose(7);
      expect(p).not.toBeNull();
      const pose = p as NonNullable<typeof p>;
      maxY = Math.max(maxY, pose.y);
      // Tumbling: the quaternion leaves pure yaw (qx/qz become substantial).
      maxTiltXZ = Math.max(maxTiltXZ, Math.hypot(pose.qx, pose.qz));
      // Arc apex: rises with the +6 vy launch, then gravity turns vy negative.
      if (prevVy > 0 && pose.vy <= 0) arcApexSeen = true;
      if (arcApexSeen) {
        minYAfterArc = Math.min(minYAfterArc, pose.y);
        // Floor bounce: falling fast, then vy flips positive off the floor.
        if (prevVy < -1 && pose.vy > 0.5) bouncedOffFloor = true;
      }
      prevVy = pose.vy;
    }
    const settled = w.getDynamicWreckPose(7) as NonNullable<ReturnType<PhysicsWorld2D['getDynamicWreckPose']>>;
    // Launched upward from y=3: apex above spawn, then fell back near the floor.
    expect(maxY).toBeGreaterThan(3.2);
    expect(arcApexSeen).toBe(true);
    expect(bouncedOffFloor).toBe(true);
    expect(minYAfterArc).toBeLessThan(1.5);
    // It tumbled through the air (not a flat yaw-only spin) and came to rest low.
    expect(maxTiltXZ).toBeGreaterThan(0.5);
    expect(settled.y).toBeLessThan(1.5);
    expect(settled.y).toBeGreaterThanOrEqual(0);
    expect(Math.abs(settled.qx) + Math.abs(settled.qz)).toBeGreaterThan(0.5);
    // The wreck is decor physics only (WRECK_GROUPS vs GROUND|WALL): the local
    // tank drives straight through its resting spot without slowing/blocking.
    const tankBefore = w.getLocalPose();
    expect(settled.z).toBeGreaterThan(tankBefore.z);
    const through = runFor(w, drive({ demand: 1 }), 2).last;
    expect(through.z).toBeGreaterThan(settled.z + 2);
    expect(through.speed).toBeGreaterThan(5);
    // Removal is clean and final.
    w.removeDynamicWreck(7);
    expect(w.getDynamicWreckPose(7)).toBeNull();
    expect(() => w.removeDynamicWreck(7)).not.toThrow();
    expect(w.getDynamicWreckPose(999)).toBeNull();
  });

  it('true 3D shell raycast: hits a grounded dynamic polygon at y=1.05, cleanly misses it when elevated', async () => {
    const w = await make(0, -20, 0);
    // Lv4 hexagon prism is 1.25 tall: grounded centre y≈0.625, top≈1.25 —
    // a horizontal ray at y=1.05 really passes through its upper body.
    w.syncDynamicPolygons([dynPoly({ id: 'p', x: 0, z: 8, level: 4, mass: 48, y: 0.65 })]);
    publish(w);
    // Let it settle into its low anti-gravity hover (~0.625 + 0.16 ± 0.08).
    for (let i = 0; i < 30; i++) w.step(IDLE, DT);
    const grounded = dynPose(w, 'p');
    expect(grounded.y).toBeGreaterThan(0.62);
    expect(grounded.y).toBeLessThan(1.0);
    const hit = mustHit(w.castShellRay(0, 0, 0, 1, 30, { y: 1.05 }));
    expect(hit).toMatchObject({ id: 'p', kind: 'entity' });
    expect(hit.z).toBeGreaterThan(6);
    expect(hit.z).toBeLessThan(8);
    expect(hit.toi).toBeGreaterThan(5);
    // Elevate the same polygon into the air: the y=1.05 ray now passes
    // cleanly UNDER it (its underside is above the ray) -> null.
    w.setDynamicPolygonPose('p', grounded.x, 3.0, grounded.z);
    expect(dynPose(w, 'p').y).toBeCloseTo(3.0, 6);
    expect(w.castShellRay(0, 0, 0, 1, 30, { y: 1.05 })).toBeNull();
    // And a ray at the elevated height really does find it — the miss
    // above is the 3D height gate, not a lost collider.
    // (One stepped frame so the teleported body publishes its new proxy:
    // Rapier queries see colliders only after a world step.)
    w.step(IDLE, DT);
    const lifted = dynPose(w, 'p');
    const airHit = mustHit(w.castShellRay(0, 0, 0, 1, 30, { y: Math.max(1.05, lifted.y) }));
    expect(lifted.y).toBeGreaterThan(2);
    expect(airHit).toMatchObject({ id: 'p', kind: 'entity' });
  });

  it('dynamic polygons float with anti-grav bob, spin gently, creep toward targets, and right themselves after a slam', async () => {
    const w = await make(40, 40, 0);
    w.syncDynamicPolygons([
      {
        ...dynPoly({ id: 'p', x: 0, z: 0, level: 2, mass: 16 }),
        mode: 'authority',
        hoverPhase: 0.7,
        targetX: 0,
        targetZ: 12,
        targetSpeed: 1.8,
      },
    ]);
    publish(w);
    const halfH = polygonTierHalfHeight(2, 1);
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < 150; i++) {
      w.step(IDLE, DT);
      const p = dynPose(w, 'p');
      if (i > 20) {
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
      }
    }
    const crept = dynPose(w, 'p');
    // Hovering cleanly above halfH with visible bobbing oscillation.
    expect(minY).toBeGreaterThan(halfH + 0.04);
    expect(maxY - minY).toBeGreaterThan(0.05);
    // Crept purposefully toward targetZ=12.
    expect(crept.z).toBeGreaterThan(2.5);
    // Now slam it upward with strong tumble torque: it arcs high under real
    // gravity, tilts mid-air, then settles back upright into hover!
    w.applyDynamicPolygonImpulse('p', 0, 11 * 16, 0, 16 * 5, 16 * 2, 16 * 4);
    let peakY = 0;
    let maxTilt = 0;
    for (let i = 0; i < 180; i++) {
      w.step(IDLE, DT);
      const p = dynPose(w, 'p');
      peakY = Math.max(peakY, p.y);
      const upY = 1 - 2 * (p.qx * p.qx + p.qz * p.qz);
      maxTilt = Math.max(maxTilt, 1 - upY);
    }
    const settled = dynPose(w, 'p');
    const settledUpY = 1 - 2 * (settled.qx * settled.qx + settled.qz * settled.qz);
    expect(peakY).toBeGreaterThan(halfH + 1.8);
    expect(maxTilt).toBeGreaterThan(0.5);
    expect(settledUpY).toBeGreaterThan(0.85);
    expect(settled.y).toBeGreaterThan(halfH + 0.04);
    expect(settled.y).toBeLessThan(halfH + 0.45);
  });

  it('replica dynamic polygon converges smoothly via soft-spring toward authority pose and honors brief local shove suppression', async () => {
    const w = await make(40, 40, 0);
    w.syncDynamicPolygons([
      {
        ...dynPoly({ id: 'rep', x: 0, z: 0, level: 1, mass: 9 }),
        mode: 'replica',
        hoverPhase: 1.2,
        syncX: 4.5,
        syncY: 0.6,
        syncZ: 0,
        syncVx: 0,
        syncVy: 0,
        syncVz: 0,
      },
    ]);
    publish(w);
    // Suppress sync briefly and apply a local shove in -X: should move in -X first.
    w.suppressDynamicPolygonSync('rep', 0.25);
    w.applyDynamicPolygonImpulse('rep', -9 * 8, 0, 0);
    for (let i = 0; i < 10; i++) w.step(IDLE, DT);
    expect(dynPose(w, 'rep').x).toBeLessThan(-0.4);
    // Once suppression expires, soft-spring pulls it smoothly to authority x=4.5.
    for (let i = 0; i < 120; i++) w.step(IDLE, DT);
    expect(Math.abs(dynPose(w, 'rep').x - 4.5)).toBeLessThan(0.35);
  });
});
