import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import type { RapierRigidBody, CollisionEnterPayload } from '@react-three/rapier';
import { Shield } from './Shield';
import { TrackShoes } from './TrackShoes';
import { TankModel } from './TankModel';
import { PlayerNameTag } from './PlayerNameTag';
import { isAliveBodyOutOfPlane } from '../../lib/physicsGuards';
import { useTankControls } from '../../hooks/useTankControls';
import { useTurretAiming } from '../../hooks/useTurretAiming';
import { BODY_WIDTH, BODY_HEIGHT, BODY_DEPTH, COLLIDER_Y_OFFSET, TANK_HULL_COLOR, TANK_GROUND_Y, INITIAL_SPAWN_HULL_YAW, TANK_COLLIDER_HALF_WIDTH_PAD, TANK_BODY_MASS, TANK_LINEAR_DAMPING, TANK_ANGULAR_DAMPING, DUMMY_TURRET_SWEEP_SPEED, DUMMY_TURRET_SWEEP_AMPLITUDE, DEAD_TANK_PARK_Y, SPAWN_POSITION, destroyedScaleAt, nowSeconds, MAX_HP as MAX_HP_REF, springStepInto, springKickInto, hullAccelInto, springTargetsInto, WHEEL_ZS, wheelTrackSpeeds, wheelTrackAngleStep, WHEEL_TRACK_HALF_WIDTH, RECOIL_STIFFNESS, RECOIL_DAMPING_ZETA, RECOIL_KICK_VELOCITY, IMPACT_SQUASH_STIFFNESS, IMPACT_SQUASH_DAMPING_ZETA, IMPACT_SQUASH_KICK_VELOCITY, IMPACT_SQUASH_MAX, spawnClearHeading, hullYawQuaternion, hullYawFromQuaternion, hpBarView, HP_BAR_WIDTH, HP_BAR_FILL_HEIGHT, type SpringState } from '../../constants';

export interface TankRef {
  rigidBody: RapierRigidBody | null;
  group: THREE.Group | null;
  turret: THREE.Group | null;
  muzzle: THREE.Object3D | null;
  /** world position + horizontal forward direction of the barrel */
  getMuzzleWorld: (outPos: THREE.Vector3, outDir: THREE.Vector3) => boolean;
  /** world yaw of hull (0 = -Z forward) */
  getHullYaw: () => number;
  /** Cosmetic spring impulse (#29953660): 'recoil' kicks the barrel droop
   *  spring (fire), 'impact' kicks the hull squash spring (being hit).
   *  Visual only — physics/wire untouched. */
  kickVisual: (kind: 'recoil' | 'impact') => void;
  /** Teleport-resync juice to rest (BUG-QA82D-1): GameScene calls this
   *  after writing its respawn teleport so the juice velocity memory,
   *  yaw-rate cache and springs never read the teleport as drive. */
  resyncJuice?: () => void;
  /** Live cosmetic state for the E2E juice proof (idle-vs-accel pair). wheelAngle is the legacy mean of the two track angles (positive under forward drive); wheelAngleLeft/Right are the differential track angles (#29953712) the reverse/pivot proof reads. */
  getJuice: () => { pitch: number; roll: number; bob: number; recoil: number; squash: number; wheelAngle: number; wheelAngleLeft: number; wheelAngleRight: number };
  /** Death-window diagnostic (BUG-QA966-1 instrument): reads the Tank's
   *  own dead/alive useFrame branch + body readbacks so the smoke E2E can
   *  prove park/un-park ordering without hooks on the render path. */
  getDeadDbg?: () => { name: string; deadFrames: number; parkY: number; unparkFrames: number; unparkY: number; lastDead: boolean; events: string[] };
}

interface TankProps {
  name?: string;
  color?: string;
  position?: THREE.Vector3 | [number, number, number];
  groundPlaneRef: React.RefObject<THREE.Mesh | null>;
  /** training dummy: parked, slowly sweeping turret, no input */
  dummy?: boolean;
  turretSpeed?: number;
  /** destroyed: ease the model to scale 0 + park the physics body.
   *  Without this, local/dummy tanks stayed fully solid on death (shells
   *  passed through, `getHp()<=0` skipped hits) and teleported back on
   *  respawn — while RemoteTanks popped `visible` hard. Matches the
   *  remote render via destroyedScaleAt (#29953574). */
  dead?: boolean;
  /** Join-gate hold (#29953739 Lane 1, 0a2 slice 1): while the P2P
   *  join is pending the local tank cannot drive (no silent
   *  half-connected arena). Sandbox driving arrives next slice. */
  holdControls?: boolean;
  /** Live fighter hp for the floating HP bar (#29953745): GameScene
   *  passes fighters[key].hp (local + dummies). Undefined = full
   *  (bar hidden for local, full-green for an always-shown dummy). */
  fighterHp?: number;
  /** Maximum HP for scaling the floating bar (defaults to MAX_HP). */
  maxHp?: number;
  /** Always show the bar even at full hp (dummy/enemy rule); the
   *  local player passes false (bar only when damaged). */
  hpBarAlways?: boolean;
  /** Rapier collision-enter relay (player ram arbitration, 2026-12-16):
   *  forwarded to this tank's CuboidCollider. Only the LOCAL tank passes
   *  it; dummies/remotes omit it. */
  onColliderCollisionEnter?: (payload: CollisionEnterPayload) => void;
  /** Arena speed upgrade multiplier (2026-12-16); dummies omit. */
  speedMultiplier?: number;
  /** Hull turn-rate / maneuverability multiplier; dummies omit. */
  turnMultiplier?: number;
  /** Visual hull scale (grows subtly with earned points); dummies omit. */
  tankScale?: number;
  turretMultiplier?: number;
  shield?: React.RefObject<number>;
  approachVelocity?: React.RefObject<{ x: number; z: number }>;
  /** Dynamic respawn target ref (safe vicinity spot near other players);
   *  read ONLY in the dead->alive un-park leg so `<RigidBody position>`
   *  stays identity-stable and never triggers Rapier prop resets. */
  respawnPositionRef?: React.RefObject<[number, number, number]>;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _hq = new THREE.Quaternion();
const _fwd = new THREE.Vector3();

export const Tank = forwardRef<TankRef, TankProps>(
  ({ name = 'Tank', color = TANK_HULL_COLOR, position = SPAWN_POSITION, groundPlaneRef, dummy = false, turretSpeed = DUMMY_TURRET_SWEEP_SPEED, dead = false, holdControls = false, fighterHp, maxHp = MAX_HP_REF, hpBarAlways = false, onColliderCollisionEnter, shield, approachVelocity, respawnPositionRef, turretMultiplier = 1, speedMultiplier = 1, turnMultiplier = 1, tankScale = 1 }, ref) => {
    const rigidBodyRef = useRef<RapierRigidBody>(null);
    const visualGroupRef = useRef<THREE.Group>(null);
    const turretRef = useRef<THREE.Group>(null);
    const muzzleRef = useRef<THREE.Object3D>(null);
    const barrelRef = useRef<THREE.Group>(null);
    const juiceGroupRef = useRef<THREE.Group>(null);
    const hpBarGroupRef = useRef<THREE.Group>(null);
    const hpBarFillRef = useRef<THREE.Mesh>(null);
    const wheelRefs = useRef<(THREE.Group | null)[]>([]);
    // Stable per-wheel callback refs (index: side*5+wheel) — TankModel
    // reads wheelRefs[index] for its spin groups; identity-stable so
    // React never re-fires them per render (#29953660).
    const wheelRefCbs = useMemo(
      () => Array.from({ length: WHEEL_ZS.length * 2 }, (_, i) => (g: THREE.Group | null) => { wheelRefs.current[i] = g; }),
      [],
    );
    const juiceRef = useRef({
      pitch: { x: 0, v: 0 } as SpringState,
      roll: { x: 0, v: 0 } as SpringState,
      bob: { x: 0, v: 0 } as SpringState,
      recoil: { x: 0, v: 0 } as SpringState,
      squash: { x: 0, v: 0 } as SpringState,
      prevVx: 0, prevVz: 0, wheelAngle: 0, wheelAngleLeft: 0, wheelAngleRight: 0, wheelAngles: new Array<number>(WHEEL_ZS.length * 2).fill(0), prevYaw: null as number | null, seeded: false,
      // Reused scratch for the in-place juice step (#29953676) — seeded
      // once with the ref, never re-minted per frame.
      acc: { fwdAcc: 0, latAcc: 0 }, tgt: { pitch: 0, roll: 0, bob: 0 }, trk: { left: 0, right: 0 },
    });
    // Stable mount rotation (THREE rotation.y = hullYaw + PI per the
    // hullYawQuaternion derivation in constants.ts) — allocated once,
    // never per render; dummies pass undefined (authored yaw 0).
    const initialRotation = useMemo(
      () => (dummy ? undefined : [0, INITIAL_SPAWN_HULL_YAW + Math.PI, 0] as [number, number, number]),
      [dummy],
    );
    const controlsEnabled = !dummy && !dead && !holdControls;
    // Live hp mirror for the HP-bar useFrame leg (render-phase write is
    // fine: fighters state already re-rendered this tank with the new
    // value; the frame loop just reads the latest).
    const fighterHpRef = useRef(fighterHp);
    fighterHpRef.current = fighterHp;
    const maxHpRef = useRef(maxHp);
    maxHpRef.current = maxHp;
    const hpBarAlwaysRef = useRef(hpBarAlways);
    hpBarAlwaysRef.current = hpBarAlways;
    const tankScaleRef = useRef(tankScale);
    tankScaleRef.current = Number.isFinite(tankScale) && tankScale > 0 ? tankScale : 1;
    const { isMoving, updateMovement } = useTankControls(rigidBodyRef, controlsEnabled, speedMultiplier, turnMultiplier);
    // Aim inversion must use the JUICE-FREE wrapper (the juice group sits
    // between the Rapier body and the turret): inverting a pitched/rolled
    // visual quat would leak up to ~0.14 rad of tilt into turret yaw under
    // hard accel (#29953660). The wrapper's world quat is the body's.
    const { updateAiming } = useTurretAiming(turretRef, juiceGroupRef, groundPlaneRef, turretMultiplier);
    // Alive-flip stamp (performance clock, same as PlayerNameTag): the
    // model eases to/from scale 0 over DESTROYED_FADE_SECONDS instead
    // of popping — or, before this slice, never reacting to death.
    const deadRef = useRef(dead);
    const aliveChangedAtRef = useRef<number | null>(null);
    if (deadRef.current !== dead) {
      deadRef.current = dead;
      aliveChangedAtRef.current = nowSeconds();
    }
    const parkedRef = useRef(false);
    const deadDbgRef = useRef({ deadFrames: 0, parkY: NaN, unparkFrames: 0, unparkY: NaN, lastDead: false, events: [] as string[] });
    // BUG-QA966-1 root cause (library-verified @react-three/rapier esm):
    // `useUpdateRigidBodyOptions` re-applies ALL mutable RigidBody options
    // in an effect whose deps include `vectorToTuple(props.userData)` =
    // `[userData]` — a FRESH object identity per Tank render re-fires that
    // effect, and `setRigidBodyOptions` first decomposes
    // `object.matrixWorld` back onto the body (`setTranslation(
    // _position, false)`). In the death→respawn window the object still
    // carries the park pose when the alive-commit lands, so the effect
    // stomped the freshly teleported body back to y=-100 while Dynamic
    // (gravity re-asserted by the same pass) — free-fall to y≈-162,
    // identity quat, intermittently (~50% of smoke runs; parkedRef had
    // already cleared so nothing re-teleported). Identity-stable userData
    // stops the effect re-firing on ordinary re-renders.
    const rigidBodyUserData = useMemo(() => ({ type: 'tank', name }), [name]);
    // Teleport-resync refs (BUG-QA82D-1): Tank's un-park leg + GameScene
    // respawn teleport run between frames; the juice step below must
    // treat the next frame as a fresh seed, never as velocity.
    const jPrevVelRef = useRef({ x: 0, z: 0 });
    const jPrevYawRef = useRef<number | null>(null);
    const jResyncRef = useRef(true);

    useImperativeHandle(ref, () => ({
      // Live getters: callers (CameraRig/MazeField/GameScene) must never
      // read a stale null captured between renders.
      get rigidBody() { return rigidBodyRef.current; },
      get group() { return visualGroupRef.current; },
      get turret() { return turretRef.current; },
      get muzzle() { return muzzleRef.current; },
      getMuzzleWorld: (outPos, outDir) => {
        if (!muzzleRef.current || !turretRef.current) return false;
        muzzleRef.current.getWorldPosition(outPos);
        turretRef.current.getWorldQuaternion(_q);
        _fwd.set(0, 0, -1).applyQuaternion(_q);
        _fwd.y = 0;
        if (_fwd.lengthSq() < 1e-8) return false;
        _fwd.normalize();
        outDir.copy(_fwd);
        return true;
      },
      getHullYaw: () => {
        // BUG-QAD0-1 (#29953720 Lane 1): read the AUTHORITATIVE Rapier
        // body, not the juice-group world quaternion. The render sync
        // copies body→object per frame, so the group read served a
        // stale pre-teleport yaw after respawn (QA trace: body readback
        // 1.466 vs pose −1.571 ≥5s) — every consumer (12Hz publish,
        // __tank2tankPlayerPose diagnostic, tread yaw) inherits the lag.
        // The juice step below already derives yawNow this way. Falls
        // back to the juice group only before the body mounts.
        const rb = rigidBodyRef.current;
        if (rb) return hullYawFromQuaternion(rb.rotation());
        if (!juiceGroupRef.current) return 0;
        juiceGroupRef.current.getWorldQuaternion(_q);
        _v.set(0, 0, -1).applyQuaternion(_q);
        return Math.atan2(_v.x, _v.z);
      },
      getDeadDbg: () => { const d = deadDbgRef.current; return { name, deadFrames: d.deadFrames, parkY: d.parkY, unparkFrames: d.unparkFrames, unparkY: d.unparkY, lastDead: d.lastDead, events: [...d.events] }; },
      resyncJuice: () => {
        jResyncRef.current = true;
        const j = juiceRef.current;
        j.pitch.x = 0; j.pitch.v = 0; j.roll.x = 0; j.roll.v = 0; j.bob.x = 0; j.bob.v = 0;
        j.wheelAngle = 0; j.wheelAngleLeft = 0; j.wheelAngleRight = 0; j.wheelAngles.fill(0);
        j.prevVx = 0; j.prevVz = 0; j.prevYaw = null; j.seeded = false;
      },
      kickVisual: (kind) => {
        const j = juiceRef.current;
        if (kind === 'recoil') springKickInto(j.recoil, j.recoil, RECOIL_KICK_VELOCITY);
        else springKickInto(j.squash, j.squash, IMPACT_SQUASH_KICK_VELOCITY);
      },
      getJuice: () => {
        const j = juiceRef.current;
        return { pitch: j.pitch.x, roll: j.roll.x, bob: j.bob.x, recoil: j.recoil.x, squash: j.squash.x, wheelAngle: j.wheelAngle, wheelAngleLeft: j.wheelAngleLeft, wheelAngleRight: j.wheelAngleRight };
      },
    }));

    useFrame((state, delta) => {
      const rb = rigidBodyRef.current;
      if (!rb) return;
      // Physics body for the dead window: a scale-0 visual with a live
      // Rapier body is an invisible wall. Park it far below the arena
      // (and stop its velocity) while dead; restore the spawn translation
      // exactly once when alive returns (GameScene.respawn ALSO teleports
      // the body to the spawn point — the two writes agree on respawn,
      // and while dead respawn's teleport is then overridden next frame
      // until the fighters-state flip lands the same tick).
      { const d = deadDbgRef.current; d.lastDead = dead; if (dead) { d.deadFrames++; if (d.events.length < 60) d.events.push(`park@${state.clock.elapsedTime.toFixed(2)}`); } }
      if (dead) {
        // Park unconditionally every frame (BUG-QA82D-1 decisive
        // trace @8a1e7b1+: body stranded at y=-162 = pure free-fall
        // from -100 over ~3.5s, rotation identity, React alive. The
        // latch-guarded `if (!parkedRef)` park let GameScene.respawn
        // flip the body Dynamic between dead frames and the stepper
        // free-fell it. Re-asserting Dynamic+kinematic+gravityScale
        // every dead frame makes the park exact regardless of which
        // writer ran last; the alive branch below is then the single
        // authoritative un-park+teleport.) KinematicPositionBased +
        // gravityScale 0: the stepper cannot move a kinematic body
        // between this leg and the Physics step on hitch frames.
        parkedRef.current = true;
        rb.setBodyType(2, true); // RigidBodyType.KinematicPositionBased
        rb.setGravityScale(0, true);
        rb.setTranslation({ x: 0, y: DEAD_TANK_PARK_Y, z: 0 }, true);
        rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
        deadDbgRef.current.parkY = rb.translation().y;
      } else if (!dead && parkedRef.current) {
        deadDbgRef.current.unparkFrames++;
        if (deadDbgRef.current.events.length < 60) deadDbgRef.current.events.push(`unpark@${state.clock.elapsedTime.toFixed(2)}`);
        parkedRef.current = false;
        // Un-park + teleport. Dynamic + gravity + wake BEFORE the
        // translation/rotation writes (BUG-QAE677-1: writes on a
        // kinematic ghost are discarded by the stepper).
        rb.setBodyType(0, true); // RigidBodyType.Dynamic
        rb.setGravityScale(1, true);
        // Restore to the live respawn target (safe vicinity spot when
        // other players exist, or `position` solo) — the same point
        // GameScene.respawn teleports the body to, so the two writes agree.
        const targetPos = respawnPositionRef?.current ?? position;
        const [px, py, pz] = Array.isArray(targetPos) ? targetPos : [targetPos.x, targetPos.y, targetPos.z];
        // Teleport-resync (BUG-QA82D-1): snap the juice velocity
        // memory/yaw cache and zero the springs so the teleport never
        // reads as a drive spike (QA batch deflection 0.947).
        jResyncRef.current = true;
        rb.setTranslation({ x: px ?? 0, y: py ?? TANK_GROUND_Y, z: pz ?? 0 }, true);
        deadDbgRef.current.unparkY = rb.translation().y;
        rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
        // Respawn heading (#29953671): face the clearest run from the
        // reset point. Local player only; dummies keep authored yaw 0.
        if (!dummy) {
          const _hy = spawnClearHeading({ x: px ?? 0, z: pz ?? 0 }).yaw;
          rb.setRotation(hullYawQuaternion(_hy), true);
          // Belt-and-braces (#29953715): wake explicitly so even a body
          // that slept between the writes syncs next frame.
          rb.wakeUp();
        }
      }
      // Self-heal an alive body stranded out-of-plane (parked below the
      // arena at DEAD_TANK_PARK_Y, popped above the walls, stuck
      // Kinematic after a ram/respawn race, or NaN): at y < -10 the tank
      // drives freely BELOW all wall colliders (y = 0..2.2) while still
      // publishing (x, z) to peers. Restore Dynamic + ground Y in place.
      if (!dead) {
        const tr = rb.translation();
        const bt = rb.bodyType();
        if (isAliveBodyOutOfPlane(tr.y, bt, tr.x, tr.z)) {
          rb.setBodyType(0, true); // RigidBodyType.Dynamic
          rb.setGravityScale(1, true);
          const sx = Number.isFinite(tr.x) ? tr.x : 0;
          const sz = Number.isFinite(tr.z) ? tr.z : 0;
          rb.setTranslation({ x: sx, y: TANK_GROUND_Y, z: sz }, true);
          const lv = rb.linvel();
          rb.setLinvel({ x: Number.isFinite(lv.x) ? lv.x : 0, y: 0, z: Number.isFinite(lv.z) ? lv.z : 0 }, true);
          rb.wakeUp();
        }
      }
      if (!dummy && !dead) {
        updateMovement(delta);
        updateAiming(delta);
      } else if (!dead && turretRef.current) {
        turretRef.current.rotation.y = Math.sin(state.clock.elapsedTime * turretSpeed) * DUMMY_TURRET_SWEEP_AMPLITUDE;
      }
      // Cosmetic spring juice (#29953660): step the under-damped springs
      // toward accel-derived targets from the Rapier velocity (body stays
      // authoritative — these write ONLY the inner juice group + barrel
      // recoil group + wheel spins). Parked/dead tanks ease to rest.
      const j = juiceRef.current;
      const vel = rb.linvel();
      // Rapier drains contact events after ALL fixed substeps. Sample the
      // incoming velocity once after input, before the next physics batch.
      // Later substeps would otherwise overwrite it with post-impact zero.
      if (approachVelocity) {
        approachVelocity.current.x = vel.x;
        approachVelocity.current.z = vel.z;
      }
      // Teleport resync (BUG-QA82D-1): after any un-park/respawn write
      // this frame is a FRESH seed — the parked velocity memory and
      // pre-teleport yaw must not read as a vehicle spike. Zero the
      // springs + velocity memory once, re-seed prev samples, then
      // fall through to the normal step so the tank rests instantly.
      if (jResyncRef.current) {
        jResyncRef.current = false;
        const jj = juiceRef.current;
        jj.pitch.x = 0; jj.pitch.v = 0; jj.roll.x = 0; jj.roll.v = 0;
        jj.bob.x = 0; jj.bob.v = 0; jj.wheelAngleLeft = 0; jj.wheelAngleRight = 0; jj.wheelAngle = 0; jj.wheelAngles.fill(0);
        j.prevVx = vel.x; j.prevVz = vel.z; j.prevYaw = null; j.seeded = false;
        jPrevVelRef.current = { x: vel.x, z: vel.z };
        jPrevYawRef.current = null;
      }
      // Measure acceleration over the rendered interval. Integrate the
      // springs in small steps so low-FPS clients still settle on time.
      const dt = Math.min(Math.max(delta, 0), 0.5);
      // Yaw from the physics quaternion (juice-free): forward (sinφ,cosφ).
      const yawNow = hullYawFromQuaternion(_q.copy(rb.rotation()));
      // Defensive: a yaw jumping >90deg in one frame, or a speed
      // teleport (>25u/s), resyncs prev* instead of consuming it as a
      // drive spike. Catches GameScene respawn teleports that land
      // between this Tank's own teleport branches (identity-quat /
      // parked-y residue under batch load, BUG-QA82D-1).
      if (j.seeded && Math.abs(vel.x * vel.x + vel.z * vel.z) > 625) {
        j.prevVx = vel.x; j.prevVz = vel.z; j.prevYaw = yawNow;
      }
      if (!j.seeded) { j.prevVx = vel.x; j.prevVz = vel.z; j.prevYaw = yawNow; j.seeded = true; }
      let fwdAcc = 0; let latAcc = 0; let speed = 0; let fwdSpeed = 0; let yawRate = 0;
      if (!dead && dt > 0) {
        hullAccelInto(j.acc, j.prevVx, j.prevVz, vel.x, vel.z, yawNow, dt);
        fwdAcc = j.acc.fwdAcc; latAcc = j.acc.latAcc;
        speed = Math.hypot(vel.x, vel.z);
        fwdSpeed = vel.x * Math.sin(yawNow) + vel.z * Math.cos(yawNow);
        // Wrap-aware yaw rate (#29953712): a parked tank at the ±π seam
        // must not read as a 2π/s pivot. Shortest-arc delta / dt.
        let dYaw = yawNow - (j.prevYaw ?? yawNow);
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        yawRate = dYaw / dt;
      }
      j.prevVx = vel.x; j.prevVz = vel.z; j.prevYaw = yawNow;
      springTargetsInto(j.tgt, fwdAcc, latAcc, speed);
      // In-place steps (#29953676): the allocating springStep minted a
      // fresh {x,v} per spring per tank per frame (5×60Hz×tanks).
      const steps = Math.max(1, Math.ceil(dt * 60));
      const step = dt / steps;
      for (let i = 0; i < steps; i++) {
        springStepInto(j.pitch, j.pitch, j.tgt.pitch, step);
        springStepInto(j.roll, j.roll, j.tgt.roll, step);
        springStepInto(j.bob, j.bob, j.tgt.bob, step);
        springStepInto(j.recoil, j.recoil, 0, step, RECOIL_STIFFNESS, RECOIL_DAMPING_ZETA);
        springStepInto(j.squash, j.squash, 0, step, IMPACT_SQUASH_STIFFNESS, IMPACT_SQUASH_DAMPING_ZETA);
      }
      // Differential track spin (#29953712): signed forward speed ±
      // yaw-rate×half-track per side (reverse = negative, pivot =
      // opposite signs) instead of unsigned scalar speed on both.
      wheelTrackSpeeds(j.trk, fwdSpeed, yawRate, WHEEL_TRACK_HALF_WIDTH);
      j.wheelAngleLeft = wheelTrackAngleStep(j.wheelAngleLeft, j.trk.left, dt);
      j.wheelAngleRight = wheelTrackAngleStep(j.wheelAngleRight, j.trk.right, dt);
      j.wheelAngle = (j.wheelAngleLeft + j.wheelAngleRight) / 2;
      // Per-wheel angles (#29953728): corner wheels roll at their own
      // (larger) radius — same ground speed, fewer rad/s than middles.
      for (let wi = 0; wi < j.wheelAngles.length; wi++) {
        const sideIdx = wi < WHEEL_ZS.length ? wi : wi - WHEEL_ZS.length;
        const speed = wi < WHEEL_ZS.length ? j.trk.left : j.trk.right;
        j.wheelAngles[wi] = wheelTrackAngleStep(j.wheelAngles[wi], speed, dt, sideIdx);
      }
      const jg = juiceGroupRef.current;
      if (jg) { jg.rotation.set(j.pitch.x, 0, j.roll.x); jg.position.set(0, j.bob.x, 0); }
      if (barrelRef.current) {
        barrelRef.current.rotation.set(j.recoil.x, 0, 0);
        barrelRef.current.position.z = Math.max(0, j.recoil.x) * 0.85;
      }
      for (let wi = 0; wi < wheelRefs.current.length; wi++) {
        const w = wheelRefs.current[wi];
        if (!w) continue;
        // TankModel index: side*WHEEL_ZS.length + wheel — first half is
        // side −1 (left when facing forward), second half side +1.
        w.rotation.x = -(j.wheelAngles[wi] ?? (wi < WHEEL_ZS.length ? j.wheelAngleLeft : j.wheelAngleRight));
      }
      // Floating HP bar (#29953745): billboard to the camera, fill
      // left-anchored at hp/maxHp, tint steps green->amber->red.
      // Pure view from refs (fighterHp prop mirrored below) — zero
      // React state per frame. Hidden at full for the local player
      // (HUD pill covers it) and when dead (group scales to 0 anyway).
      {
        const hb = hpBarGroupRef.current;
        const fill = hpBarFillRef.current;
        if (hb && fill) {
          const maxHpNow = maxHpRef.current;
          const view = hpBarView(fighterHpRef.current ?? maxHpNow, maxHpNow, hpBarAlwaysRef.current);
          hb.visible = view.visible && !dead;
          if (hb.visible) {
            // billboard: local quat = parentWorld^-1 * cameraWorld
            // (the bar group lives inside the rotated hull, so a raw
            // copy would compound hull yaw).
            state.camera.getWorldQuaternion(_q);
            hb.parent?.getWorldQuaternion(_hq);
            _hq.invert();
            hb.quaternion.copy(_hq.multiply(_q));
            fill.scale.set(HP_BAR_WIDTH * view.fraction, HP_BAR_FILL_HEIGHT, 1);
            fill.position.x = -(HP_BAR_WIDTH * (1 - view.fraction)) / 2;
            const m = fill.material as THREE.MeshBasicMaterial;
            if (m && m.color.getHexString() !== view.color.replace('#', '')) m.color.set(view.color);
          }
        }
      }
      const g = visualGroupRef.current;
      if (g) {
        const scale = aliveChangedAtRef.current === null ? (dead ? 0 : 1) : destroyedScaleAt(aliveChangedAtRef.current, nowSeconds(), !dead);
        const sq = 1 - Math.min(IMPACT_SQUASH_MAX, Math.max(0, j.squash.x));
        g.scale.setScalar(Math.max(0, scale) * sq * tankScaleRef.current);
        g.visible = scale > 0;
      }
    });

    return (
      <RigidBody
        ref={rigidBodyRef}
        colliders={false}
        position={position}
        // Fresh-mount heading (#29953744, QA BUG-QA-B1C-1): local player
        // only — dummies keep authored yaw 0 + their sweep. Turret-local
        // 0 is hull-forward by nesting, so this alone puts hull+cannon
        // broadside/screen-left in frame 1 (no turret seed, no per-frame
        // cost); the mouse slew owns the turret from the first move.
        rotation={initialRotation}
        mass={TANK_BODY_MASS}
        linearDamping={TANK_LINEAR_DAMPING}
        angularDamping={TANK_ANGULAR_DAMPING}
        enabledRotations={[false, true, false]}
        // Lock Y translation: gravity/ram collisions can NEVER push an
        // alive tank above the walls or below the arena floor (where it
        // would drive straight through every wall collider). Rapier
        // setTranslation still moves the body to DEAD_TANK_PARK_Y when
        // dead and back to TANK_GROUND_Y on respawn.
        enabledTranslations={[true, false, true]}
        // canSleep=false (#29953715 Lane 1, BUG-QAAB-1 REAL root cause —
        // trace-respawn probe, proven live twice): @react-three/rapier's
        // mesh-sync does `if (isSleeping) return` BEFORE copying the body
        // transform to the object, so a tank parked/slept during the
        // death window keeps its STALE visual quaternion after respawn
        // teleports it — setRotation+setTranslation land on the body
        // (readbackYaw in the old probe was correct) but the rendered
        // hull never turns, reading yaw≈0/π under batch load while solo
        // frame timing happened to wake the body first. Tanks are few
        // and always driven/aimed, so never sleeping is free.
        canSleep={false}
        ccd={true}
        userData={rigidBodyUserData}
      >
        {shield && !dead && <Shield body={rigidBodyRef} pool={shield} />}
        <group ref={juiceGroupRef}>
          <TankModel ref={visualGroupRef} turretRef={turretRef} muzzleRef={muzzleRef} barrelRef={barrelRef} wheelRefs={wheelRefCbs} hpBarRef={hpBarGroupRef} hpBarFillRef={hpBarFillRef} color={color}>
            {!dummy && <TrackShoes motion={juiceRef} />}
            <PlayerNameTag name={name} visible={!isMoving && !dead} />
          </TankModel>
        </group>
        <CuboidCollider
          args={[BODY_WIDTH / 2 + TANK_COLLIDER_HALF_WIDTH_PAD, BODY_HEIGHT / 2, BODY_DEPTH / 2]}
          position={[0, COLLIDER_Y_OFFSET, 0]}
          onCollisionEnter={onColliderCollisionEnter}
        />
      </RigidBody>
    );
  },
);
Tank.displayName = 'Tank';
