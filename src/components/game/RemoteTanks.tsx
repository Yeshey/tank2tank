import { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import type { RapierRigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import { TankModel } from './TankModel';
import { PlayerNameTag } from './PlayerNameTag';
import type { RemoteWorld } from '../../lib/remoteWorld';
import { angleDelta } from '../../lib/protocol';
import { BODY_WIDTH, BODY_HEIGHT, BODY_DEPTH, COLLIDER_Y_OFFSET, TANK_COLLIDER_HALF_WIDTH_PAD, TANK_GROUND_Y, DEAD_TANK_PARK_Y, destroyedScaleAt, nameTagSpeedEmaStep, NAME_TAG_MOVING_SPEED_UPS, nowSeconds, springStepInto, springKickInto, hullAccelInto, springTargetsInto, WHEEL_ZS, wheelTrackSpeeds, wheelTrackAngleStep, WHEEL_TRACK_HALF_WIDTH, RECOIL_STIFFNESS, RECOIL_DAMPING_ZETA, RECOIL_KICK_VELOCITY, SHADOW_JUICE_AMP, hpBarView, MAX_HP, HP_BAR_WIDTH, HP_BAR_FILL_HEIGHT, type SpringState } from '../../constants';
import { setRemoteShadowActive } from '../../helpers/shadowActivity';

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
  // Mirror of each peer's motion verdict for React props: PlayerNameTag
  // stamps visibility flips itself, so RemoteTanks only needs to flip
  // this on start/stop (rare) — never per frame.
  const [movingByPeer, setMovingByPeer] = useState<Record<string, boolean>>({});
  const rosterIds = roster.map((t) => t.peerId).join(',');
  useEffect(() => {
    const live = new Set(rosterIds ? rosterIds.split(',') : []);
    setMovingByPeer((prev) => {
      // Hand-rolled (no Object.fromEntries): deleted on the Safari<16
      // surface; a render-phase throw here strands that engine too
      // (QA @f36c850 BUG-QA-F36-2 class — shim runs post-start only).
      const next: Record<string, boolean> = {};
      for (const [id, v] of Object.entries(prev)) if (live.has(id)) next[id] = v;
      return Object.keys(next).length === Object.keys(prev).length ? prev : next;
    });
  }, [rosterIds]);

  const setVisual = (peerId: string, patch: Partial<RemoteVisual>) => {
    const cur = visuals.current.get(peerId) ?? { group: null, body: null, turret: null, alive: null, aliveChangedAt: null, lastX: null, lastZ: null, speedEma: 0, moving: false, juiceGroup: null, hpBar: null, hpBarFill: null, barrel: null, wheelRefs: [], pitch: { x: 0, v: 0 }, roll: { x: 0, v: 0 }, bob: { x: 0, v: 0 }, recoilState: { x: 0, v: 0 }, recoilPrevYaw: null, prevVx: 0, prevVz: 0, seeded: false, acc: { fwdAcc: 0, latAcc: 0 }, tgt: { pitch: 0, roll: 0, bob: 0 }, wheelAngleLeft: 0, wheelAngleRight: 0, wheelAngles: new Array<number>(WHEEL_ZS.length * 2).fill(0), trk: { left: 0, right: 0 }, prevHullYaw: null, lastRecoilAt: null };
    visuals.current.set(peerId, { ...cur, ...patch });
  };

  const setWheel = (peerId: string, index: number, g: THREE.Group | null) => {
    const cur = visuals.current.get(peerId);
    if (!cur) return;
    cur.wheelRefs[index] = g;
  };

  const wheelCb = (peerId: string, index: number) => {
    let byPeer = wheelCbCache.current.get(peerId);
    if (!byPeer) { byPeer = []; wheelCbCache.current.set(peerId, byPeer); }
    if (!byPeer[index]) byPeer[index] = (g: THREE.Group | null) => setWheel(peerId, index, g);
    return byPeer[index];
  };
  const wheelCbCache = useRef(new Map<string, ((g: THREE.Group | null) => void)[]>());

  useFrame((state, delta) => {
    const now = nowSeconds();
    // On-demand shadow signal (#29953683): raised while any peer's
    // pose actually changed or its juice is still oscillating.
    let anyActive = false;
    for (const { tank, pose } of world.poses()) {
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
      v.group.position.set(pose.x, TANK_GROUND_Y, pose.z);
      v.group.rotation.set(0, pose.hullYaw - Math.PI, 0);
      // Drive the kinematic collider from the same interpolated pose
      // (player collision): Rapier resolves local-vs-remote overlap
      // against the dynamic local body — separation + impulse for free.
      // Yaw quaternion mirrors the visual (hullYaw - PI about Y).
      if (v.body) {
        if (!pose.alive) {
          // Dead remote: disable + park the kinematic collider far below
          // the arena so no invisible solid wall remains (mirror Tank.tsx
          // parked-dead handling; Entities.tsx only setEnabled's).
          v.body.setEnabled(false);
          v.body.setNextKinematicTranslation({ x: pose.x, y: DEAD_TANK_PARK_Y, z: pose.z });
        } else {
          v.body.setEnabled(true);
          v.body.setNextKinematicTranslation({ x: pose.x, y: TANK_GROUND_Y, z: pose.z });
          const half = (pose.hullYaw - Math.PI) / 2;
          v.body.setNextKinematicRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
        }
      }
      if (v.turret) v.turret.rotation.set(0, angleDelta(pose.hullYaw, pose.turretYaw), 0);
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
            if (m && m.color.getHexString() !== view.color.replace('#', '')) m.color.set(view.color);
          }
        }
      }
      for (let wi = 0; wi < v.wheelRefs.length; wi++) {
        const w = v.wheelRefs[wi];
        if (!w) continue;
        w.rotation.x = -(v.wheelAngles[wi] ?? (wi < WHEEL_ZS.length ? v.wheelAngleLeft : v.wheelAngleRight));
      }
      // Stamp alive flips (first sighting seeds the state without a
      // flip), then ease the group scale to/from 0 — hidden only at 0.
      if (v.alive !== pose.alive) {
        if (v.alive !== null) v.aliveChangedAt = now;
        v.alive = pose.alive;
      }
      const scale = v.aliveChangedAt === null ? (pose.alive ? 1 : 0) : destroyedScaleAt(v.aliveChangedAt, now, pose.alive);
      v.group.scale.setScalar(Math.max(0, scale));
      v.group.visible = scale > 0;
    }
    setRemoteShadowActive(anyActive);
  });

  return (
    <group>
      {roster.map((t) => (
        <RigidBody
          key={t.peerId}
          ref={(b: RapierRigidBody | null) => setVisual(t.peerId, { body: b })}
          type="kinematicPosition"
          colliders={false}
          canSleep={false}
          ccd={true}
          userData={remoteBodyUserData(t.peerId)}
        >
          <CuboidCollider args={[BODY_WIDTH / 2 + TANK_COLLIDER_HALF_WIDTH_PAD, BODY_HEIGHT / 2, BODY_DEPTH / 2]} position={[0, COLLIDER_Y_OFFSET, 0]} />
        </RigidBody>
      ))}
      {roster.map((t) => (
        <group
          key={t.peerId}
          ref={(g: THREE.Group | null) => setVisual(t.peerId, { group: g })}
        >
          <group ref={(g: THREE.Group | null) => setVisual(t.peerId, { juiceGroup: g })}>
            <TankModel
              turretRef={(turret: THREE.Group | null) => setVisual(t.peerId, { turret })}
              barrelRef={(b: THREE.Group | null) => setVisual(t.peerId, { barrel: b })}
              hpBarRef={(g: THREE.Group | null) => setVisual(t.peerId, { hpBar: g })}
              hpBarFillRef={(m: THREE.Mesh | null) => setVisual(t.peerId, { hpBarFill: m })}
              wheelRefs={WHEEL_ZS.flatMap((_, i) => [wheelCb(t.peerId, i), wheelCb(t.peerId, i + WHEEL_ZS.length)])}
              color={t.color}
            >
              {/* Parked = full tag, driving = dimmed ghost (#29953614) —
                  was hardcoded `visible`, so moving remotes shouted a
                  full-opacity label forever while the local tag hid. */}
              <PlayerNameTag name={t.name} visible={!movingByPeer[t.peerId]} />
            </TankModel>
          </group>
        </group>
      ))}
    </group>
  );
}
