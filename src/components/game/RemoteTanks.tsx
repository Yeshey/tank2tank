import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import type { RapierRigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import { TankModel } from './TankModel';
import { PlayerNameTag } from './PlayerNameTag';
import type { RemotePose, RemoteWorld } from '../../lib/remoteWorld';
import { angleDelta } from '../../lib/protocol';
import { BODY_WIDTH, BODY_HEIGHT, BODY_DEPTH, COLLIDER_Y_OFFSET, TANK_COLLIDER_HALF_WIDTH_PAD, TANK_GROUND_Y, DEAD_TANK_PARK_Y, destroyedScaleAt, nameTagSpeedEmaStep, NAME_TAG_MOVING_SPEED_UPS, nowSeconds, springStepInto, springKickInto, hullAccelInto, springTargetsInto, WHEEL_ZS, wheelTrackSpeeds, wheelTrackAngleStep, WHEEL_TRACK_HALF_WIDTH, RECOIL_STIFFNESS, RECOIL_DAMPING_ZETA, RECOIL_KICK_VELOCITY, SHADOW_JUICE_AMP, hpBarView, MAX_HP, HP_BAR_WIDTH, HP_BAR_FILL_HEIGHT, CAMERA_X_OFFSET, CAMERA_Z_OFFSET, type SpringState } from '../../constants';
import { setRemoteShadowActive } from '../../helpers/shadowActivity';
import { classifyRenderLod, distSqToCameraFocus } from '../../lib/renderLod';

const _rq = new THREE.Quaternion();
const _rhq = new THREE.Quaternion();

// Identity-stable userData per peer (same lesson as Tank.tsx: a fresh
// object per render re-fires RigidBody option sync). Tag doubles as the
// collision-event peer lookup in GameScene.
const remoteBodyUserDataCache = new Map<string, { type: 'remote-tank'; peerId: string }>();
function remoteBodyUserData(peerId: string) {
  let u = remoteBodyUserDataCache.get(peerId);
  if (!u) { u = { type: 'remote-tank', peerId }; remoteBodyUserDataCache.set(peerId, u); }
  return u;
}

export interface RemoteRosterEntry {
  peerId: string;
  name: string;
  color: string;
}

interface RemoteTanksProps {
  world: RemoteWorld;
  roster: RemoteRosterEntry[];
}

interface RemoteVisual {
  group: THREE.Group | null;
  /** Rapier kinematic-position body (player collision, 2026-12-16):
   *  driven from the interpolated pose each frame so the local dynamic
   *  tank physically collides with remotes instead of ghosting through.
   *  Kinematic, never dynamic — the owner stays authoritative. */
  body: RapierRigidBody | null;
  turret: THREE.Group | null;
  /** last sampled alive state (null until the first pose) */
  alive: boolean | null;
  /** performance-clock stamp of the last alive flip (see nowSeconds).
   *  The old code popped `group.visible = pose.alive` in one frame —
   *  same snap class as the name-tag pop (#29953572). Now the model
   *  eases to/from scale 0 over DESTROYED_FADE_SECONDS (#29953574),
   *  matching the local/dummy tanks in Tank.tsx. */
  aliveChangedAt: number | null;
  /** last sampled pose position (name-tag motion estimate, #29953614) */
  lastX: number | null;
  lastZ: number | null;
  /** EMA of sampled ground speed (u/s); tag dims above the threshold */
  speedEma: number;
  /** current motion verdict mirrored for the React `visible` prop flip */
  moving: boolean;
  /** Cosmetic spring state (#29953660): derived from interpolated pose
   *  velocity — zero new wire fields. Angles live on the juice wrapper
   *  around TankModel; squash scales the outer group. */
  juiceGroup: THREE.Group | null;
  /** Floating HP-bar billboard (#29953745): group + fill mesh refs. */
  hpBar: THREE.Group | null;
  hpBarFill: THREE.Mesh | null;
  /** Last HP-bar fill colour applied ('' = never): compared against the
   *  pure `hpBarView` colour instead of allocating a hex string via
   *  `m.color.getHexString()` + `.replace('#','')` every frame. */
  lastHpColor: string;
  barrel: THREE.Group | null;
  wheelRefs: (THREE.Group | null)[];
  pitch: SpringState;
  roll: SpringState;
  bob: SpringState;
  recoilState: SpringState;
  recoilPrevYaw: number | null;
  prevVx: number;
  prevVz: number;
  seeded: boolean;
  // Reused scratch for the in-place juice step (#29953676).
  acc: { fwdAcc: number; latAcc: number };
  tgt: { pitch: number; roll: number; bob: number };
  /** Differential track angles (#29953712): signed forward speed ±
   *  yaw-rate×half-track per side, mirroring Tank.tsx. */
  wheelAngleLeft: number;
  wheelAngleRight: number;
  /** Per-wheel angles (#29953728): corner radius for the end wheels. */
  wheelAngles: number[];
  trk: { left: number; right: number };
  prevHullYaw: number | null;
  lastRecoilAt: number | null;
}

interface RemoteTankItemProps {
  entry: RemoteRosterEntry;
  moving: boolean;
  onSetVisual: (peerId: string, patch: Partial<RemoteVisual>) => void;
  onSetWheel: (peerId: string, index: number, g: THREE.Group | null) => void;
  getWheelRefs: (peerId: string) => ((g: THREE.Group | null) => void)[];
}

/** One remote tank, memoized: parent re-renders (a peer's moving flip,
 *  roster churn) re-render only the affected item, and every ref
 *  callback is useCallback-stable per peer — so a `movingByPeer` flip
 *  for peer A never re-invokes ref callbacks for peer B or re-attaches
 *  its Rapier body (inline `(b) => setVisual(...)` arrows did both). */
const RemoteTankItem = memo(function RemoteTankItem({ entry, moving, onSetVisual, onSetWheel, getWheelRefs }: RemoteTankItemProps) {
  const { peerId } = entry;
  const bodyRef = useCallback((b: RapierRigidBody | null) => { onSetVisual(peerId, { body: b }); }, [peerId, onSetVisual]);
  const groupRef = useCallback((g: THREE.Group | null) => { onSetVisual(peerId, { group: g }); }, [peerId, onSetVisual]);
  const juiceGroupRef = useCallback((g: THREE.Group | null) => { onSetVisual(peerId, { juiceGroup: g }); }, [peerId, onSetVisual]);
  const turretRef = useCallback((t: THREE.Group | null) => { onSetVisual(peerId, { turret: t }); }, [peerId, onSetVisual]);
  const barrelRef = useCallback((g: THREE.Group | null) => { onSetVisual(peerId, { barrel: g }); }, [peerId, onSetVisual]);
  const hpBarRef = useCallback((g: THREE.Group | null) => { onSetVisual(peerId, { hpBar: g }); }, [peerId, onSetVisual]);
  const hpBarFillRef = useCallback((m: THREE.Mesh | null) => { onSetVisual(peerId, { hpBarFill: m }); }, [peerId, onSetVisual]);
  const wheelRefs = useMemo(() => getWheelRefs(peerId), [peerId, getWheelRefs]);
  void onSetWheel;
  return (
    <>
      <RigidBody
        ref={bodyRef}
        type="kinematicPosition"
        colliders={false}
        canSleep={false}
        ccd={true}
        userData={remoteBodyUserData(peerId)}
      >
        <CuboidCollider args={[BODY_WIDTH / 2 + TANK_COLLIDER_HALF_WIDTH_PAD, BODY_HEIGHT / 2, BODY_DEPTH / 2]} position={[0, COLLIDER_Y_OFFSET, 0]} />
      </RigidBody>
      <group ref={groupRef}>
        <group ref={juiceGroupRef}>
          <TankModel
            turretRef={turretRef}
            barrelRef={barrelRef}
            hpBarRef={hpBarRef}
            hpBarFillRef={hpBarFillRef}
            wheelRefs={wheelRefs}
            color={entry.color}
          >
            {/* Parked = full tag, driving = dimmed ghost (#29953614) —
                was hardcoded `visible`, so moving remotes shouted a
                full-opacity label forever while the local tag hid. */}
            <PlayerNameTag name={entry.name} visible={!moving} />
          </TankModel>
        </group>
      </group>
    </>
  );
});


/** Renders one kinematic toy tank per remote peer, driven every frame from
 *  the interpolated snapshot buffer. No physics body — remote tanks are
 *  visual only (the owner simulates its own body and publishes state).
 *
 *  Wire yaw convention (see protocol.ts): heading angle φ where forward =
 *  (sin φ, cos φ) in XZ. THREE rotation.y θ maps local −Z to heading
 *  θ + π, so θ = φ − π for the hull, and the turret (nested in the hull)
 *  takes the relative angle φ_turret − φ_hull. */
export function RemoteTanks({ world, roster }: RemoteTanksProps) {
  const visuals = useRef(new Map<string, RemoteVisual>());
  const posesBufRef = useRef<RemotePose[]>([]);
  // Mirror of each peer's motion verdict for React props: PlayerNameTag
  // stamps visibility flips itself, so RemoteTanks only needs to flip
  // this on start/stop (rare) — never per frame.
  const [movingByPeer, setMovingByPeer] = useState<Record<string, boolean>>({});
  const rosterIds = roster.map((t) => t.peerId).join(',');
  useEffect(() => {
    const live = new Set(rosterIds ? rosterIds.split(',') : []);
    // Leak fix (Round-2): departed peers used to linger forever in the
    // per-frame visual map, the wheel-ref callback cache, and the
    // module-level body userData cache — prune all three here.
    for (const id of Array.from(visuals.current.keys())) {
      if (!live.has(id)) visuals.current.delete(id);
    }
    for (const id of Array.from(wheelCbCache.current.keys())) {
      if (!live.has(id)) wheelCbCache.current.delete(id);
    }
    for (const id of Array.from(remoteBodyUserDataCache.keys())) {
      if (!live.has(id)) remoteBodyUserDataCache.delete(id);
    }
    setMovingByPeer((prev) => {
      // Hand-rolled (no Object.fromEntries): deleted on the Safari<16
      // surface; a render-phase throw here strands that engine too
      // (QA @f36c850 BUG-QA-F36-2 class — shim runs post-start only).
      const next: Record<string, boolean> = {};
      for (const [id, v] of Object.entries(prev)) if (live.has(id)) next[id] = v;
      return Object.keys(next).length === Object.keys(prev).length ? prev : next;
    });
  }, [rosterIds]);

  // Stable callbacks (Round-2): identity never changes across renders,
  // so memoized RemoteTankItems keep their refs attached when an
  // unrelated peer flips moving state.
  const setVisual = useCallback((peerId: string, patch: Partial<RemoteVisual>) => {
    const cur = visuals.current.get(peerId) ?? { group: null, body: null, turret: null, alive: null, aliveChangedAt: null, lastX: null, lastZ: null, speedEma: 0, moving: false, juiceGroup: null, hpBar: null, hpBarFill: null, lastHpColor: '', barrel: null, wheelRefs: [], pitch: { x: 0, v: 0 }, roll: { x: 0, v: 0 }, bob: { x: 0, v: 0 }, recoilState: { x: 0, v: 0 }, recoilPrevYaw: null, prevVx: 0, prevVz: 0, seeded: false, acc: { fwdAcc: 0, latAcc: 0 }, tgt: { pitch: 0, roll: 0, bob: 0 }, wheelAngleLeft: 0, wheelAngleRight: 0, wheelAngles: new Array<number>(WHEEL_ZS.length * 2).fill(0), trk: { left: 0, right: 0 }, prevHullYaw: null, lastRecoilAt: null };
    visuals.current.set(peerId, { ...cur, ...patch });
  }, []);

  const setWheel = useCallback((peerId: string, index: number, g: THREE.Group | null) => {
    const cur = visuals.current.get(peerId);
    if (!cur) return;
    cur.wheelRefs[index] = g;
  }, []);

  const wheelCbCache = useRef(new Map<string, ((g: THREE.Group | null) => void)[]>());
  const wheelCb = useCallback((peerId: string, index: number) => {
    let byPeer = wheelCbCache.current.get(peerId);
    if (!byPeer) { byPeer = []; wheelCbCache.current.set(peerId, byPeer); }
    if (!byPeer[index]) byPeer[index] = (g: THREE.Group | null) => setWheel(peerId, index, g);
    return byPeer[index];
  }, [setWheel]);
  const getWheelRefs = useCallback((peerId: string) => {
    const refs: ((g: THREE.Group | null) => void)[] = [];
    for (let i = 0; i < WHEEL_ZS.length * 2; i++) refs.push(wheelCb(peerId, i));
    return refs;
  }, [wheelCb]);

  useFrame((state, delta) => {
    const now = nowSeconds();
    // On-demand shadow signal (#29953683): raised while any peer's
    // pose actually changed or its juice is still oscillating.
    let anyActive = false;
    for (const { tank, pose } of world.posesInto(undefined, posesBufRef.current)) {
      const v = visuals.current.get(tank.peerId);
      if (!v?.group) continue;
      // Name-tag motion verdict from sampled-pose travel (#29953614).
      // First sighting seeds lastX/lastZ (no verdict jump); a teleport
      // (respawn) reads as one fast frame but the EMA + threshold keep
      // it a brief dim, and the tag re-brightens as the tank settles.
      const prevPoseX = v.lastX;
      const prevPoseZ = v.lastZ;
      if (v.lastX !== null && v.lastZ !== null && delta > 0) {
        const inst = Math.hypot(pose.x - v.lastX, pose.z - v.lastZ) / delta;
        v.speedEma = nameTagSpeedEmaStep(v.speedEma, inst, delta);
      }
      v.lastX = pose.x;
      v.lastZ = pose.z;
      const moving = pose.alive && v.speedEma > NAME_TAG_MOVING_SPEED_UPS;
      if (moving !== v.moving) {
        v.moving = moving;
        const peerId = tank.peerId;
        setMovingByPeer((prev) => (prev[peerId] === moving ? prev : { ...prev, [peerId]: moving }));
      }
      if (prevPoseX !== null && prevPoseZ !== null && (pose.x !== prevPoseX || pose.z !== prevPoseZ)) anyActive = true;
      // Distance LOD (Round-2): squared distance from the camera-focus
      // ground point (camera XZ minus the shipped offset), classified
      // once per pose. 'near' is the only tier with a Rapier collider;
      // 'detail'/'coarse' keep transforms (and detail keeps full
      // cosmetics); 'culled' hides the group outright.
      const lod = classifyRenderLod(
        distSqToCameraFocus(pose.x, pose.z, state.camera.position.x, state.camera.position.z, CAMERA_X_OFFSET, CAMERA_Z_OFFSET),
        pose.alive,
      );
      const isDead = lod === 'dead';
      // Stamp alive flips (first sighting seeds the state without a
      // flip), then ease the group scale to/from 0 — hidden only at 0.
      // Kept ahead of the LOD gates so a dead->alive respawn re-seeds
      // its scale clock even while the tank was culled.
      if (v.alive !== pose.alive) {
        if (v.alive !== null) v.aliveChangedAt = now;
        v.alive = pose.alive;
      }
      const scale = v.aliveChangedAt === null ? (pose.alive ? 1 : 0) : destroyedScaleAt(v.aliveChangedAt, now, pose.alive);
      if (lod === 'culled') {
        v.group.scale.setScalar(Math.max(0, scale));
        v.group.visible = false;
        if (v.body) v.body.setEnabled(false);
        continue;
      }
      v.group.position.set(pose.x, TANK_GROUND_Y, pose.z);
      v.group.rotation.set(0, pose.hullYaw - Math.PI, 0);
      // Drive the kinematic collider from the same interpolated pose
      // (player collision): Rapier resolves local-vs-remote overlap
      // against the dynamic local body — separation + impulse for free.
      // Yaw quaternion mirrors the visual (hullYaw - PI about Y).
      // Collider ONLY in 'near': farther tiers disable it without
      // moving it into the arena — except dead tanks, which also park
      // at DEAD_TANK_PARK_Y so no invisible solid wall remains.
      if (v.body) {
        if (isDead) {
          v.body.setEnabled(false);
          v.body.setNextKinematicTranslation({ x: pose.x, y: DEAD_TANK_PARK_Y, z: pose.z });
        } else if (lod === 'near') {
          v.body.setEnabled(true);
          v.body.setNextKinematicTranslation({ x: pose.x, y: TANK_GROUND_Y, z: pose.z });
          const half = (pose.hullYaw - Math.PI) / 2;
          v.body.setNextKinematicRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
        } else {
          v.body.setEnabled(false);
        }
      }
      if (v.turret) v.turret.rotation.set(0, angleDelta(pose.hullYaw, pose.turretYaw), 0);
      if (lod === 'coarse' || isDead) {
        // Coarse (and dead): hull/turret transform + death scale only.
        // Skip springs, recoil, wheel spins and the HP-bar billboard;
        // hide the HP bar so a stale billboard never lingers.
        if (v.hpBar) v.hpBar.visible = false;
        v.group.scale.setScalar(Math.max(0, scale));
        v.group.visible = scale > 0;
        continue;
      }
      // Cosmetic springs from interpolated velocity (#29953660) — the
      // same pure helpers the local tank uses; zero wire changes. Turret
      // yaw SNAP between samples (publisher rotate-to-fire) reads as a
      // recoil kick: a fresh >0.35 rad solve in <100ms. Pose velocity
      // from sampled positions (the name-tag inst/EMA above).
      const dt = Math.min(Math.max(delta, 0), 0.05);
      if (!v.seeded) { v.prevVx = 0; v.prevVz = 0; v.seeded = true; }
      const nowMsV = now * 1000;
      if (v.recoilPrevYaw !== null && pose.turretYaw !== undefined) {
        const dYaw = Math.abs(angleDelta(v.recoilPrevYaw, pose.turretYaw));
        if (dYaw > 0.35 && (v.lastRecoilAt === null || nowMsV - v.lastRecoilAt > 100)) {
          v.lastRecoilAt = nowMsV;
          v.recoilState = springKickInto(v.recoilState, v.recoilState, RECOIL_KICK_VELOCITY);
        }
      }
      v.recoilPrevYaw = pose.turretYaw ?? null;
      const vx = delta > 0 && prevPoseX !== null ? (pose.x - prevPoseX) / delta : 0;
      const vz = delta > 0 && prevPoseZ !== null ? (pose.z - prevPoseZ) / delta : 0;
      hullAccelInto(v.acc, v.prevVx, v.prevVz, vx, vz, pose.hullYaw, dt);
      const speed = Math.hypot(vx, vz);
      springTargetsInto(v.tgt, v.acc.fwdAcc, v.acc.latAcc, speed);
      // In-place steps (#29953676): no fresh {x,v} per spring per frame.
      springStepInto(v.pitch, v.pitch, v.tgt.pitch, dt);
      springStepInto(v.roll, v.roll, v.tgt.roll, dt);
      springStepInto(v.bob, v.bob, v.tgt.bob, dt);
      v.prevVx = vx; v.prevVz = vz;
      springStepInto(v.recoilState, v.recoilState, 0, dt, RECOIL_STIFFNESS, RECOIL_DAMPING_ZETA);
      if (!anyActive && (Math.abs(v.pitch.x) > SHADOW_JUICE_AMP || Math.abs(v.roll.x) > SHADOW_JUICE_AMP || Math.abs(v.bob.x) > SHADOW_JUICE_AMP || Math.abs(v.recoilState.x) > SHADOW_JUICE_AMP)) anyActive = true;
      // Differential track spin (#29953712): signed forward speed along
      // the interpolated hull heading ± wrap-aware yaw-rate×half-track.
      // v.prevHullYaw seeds null (first sighting) — delta reads 0 there.
      const fwdSpeed = vx * Math.sin(pose.hullYaw) + vz * Math.cos(pose.hullYaw);
      const yawRate = v.prevHullYaw !== null && dt > 0 ? angleDelta(v.prevHullYaw, pose.hullYaw) / dt : 0;
      v.prevHullYaw = pose.hullYaw;
      wheelTrackSpeeds(v.trk, pose.alive ? fwdSpeed : 0, pose.alive ? yawRate : 0, WHEEL_TRACK_HALF_WIDTH);
      v.wheelAngleLeft = wheelTrackAngleStep(v.wheelAngleLeft, v.trk.left, dt);
      v.wheelAngleRight = wheelTrackAngleStep(v.wheelAngleRight, v.trk.right, dt);
      for (let wi = 0; wi < v.wheelAngles.length; wi++) {
        const sideIdx = wi < WHEEL_ZS.length ? wi : wi - WHEEL_ZS.length;
        const speed = wi < WHEEL_ZS.length ? v.trk.left : v.trk.right;
        v.wheelAngles[wi] = wheelTrackAngleStep(v.wheelAngles[wi], speed, dt, sideIdx);
      }
      if (v.juiceGroup) { v.juiceGroup.rotation.set(v.pitch.x, 0, v.roll.x); v.juiceGroup.position.set(0, v.bob.x, 0); }
      if (v.barrel) v.barrel.rotation.set(v.recoilState.x, 0, 0);
      // Floating HP bar (#29953745): remotes ALWAYS show it (their hp
      // lives only in the scoreboard otherwise). Billboard via
      // parent-world inverse (bar sits inside the rotated hull group).
      {
        const hb = v.hpBar; const fill = v.hpBarFill;
        if (hb && fill) {
          const view = hpBarView(pose.hp, MAX_HP, true);
          hb.visible = view.visible && pose.alive;
          if (hb.visible) {
            state.camera.getWorldQuaternion(_rq);
            hb.parent?.getWorldQuaternion(_rhq); _rhq.invert();
            hb.quaternion.copy(_rhq.multiply(_rq));
            fill.scale.set(HP_BAR_WIDTH * view.fraction, HP_BAR_FILL_HEIGHT, 1);
            fill.position.x = -(HP_BAR_WIDTH * (1 - view.fraction)) / 2;
            const m = fill.material as THREE.MeshBasicMaterial;
            if (m && v.lastHpColor !== view.color) { m.color.set(view.color); v.lastHpColor = view.color; }
          }
        }
      }
      for (let wi = 0; wi < v.wheelRefs.length; wi++) {
        const w = v.wheelRefs[wi];
        if (!w) continue;
        w.rotation.x = -(v.wheelAngles[wi] ?? (wi < WHEEL_ZS.length ? v.wheelAngleLeft : v.wheelAngleRight));
      }
      v.group.scale.setScalar(Math.max(0, scale));
      v.group.visible = scale > 0;
    }
    setRemoteShadowActive(anyActive);
  });

  return (
    <group>
      {roster.map((t) => (
        <RemoteTankItem
          key={t.peerId}
          entry={t}
          moving={Boolean(movingByPeer[t.peerId])}
          onSetVisual={setVisual}
          onSetWheel={setWheel}
          getWheelRefs={getWheelRefs}
        />
      ))}
    </group>
  );
}
