import { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { TankModel } from './TankModel';
import { PlayerNameTag } from './PlayerNameTag';
import type { RemoteWorld } from '../../lib/remoteWorld';
import { angleDelta } from '../../lib/protocol';
import { TANK_GROUND_Y, destroyedScaleAt, nowSeconds } from '../../constants';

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
}

// Ground-speed (u/s) above which a remote tank reads as "driving" and
// its name tag dims (local twin: Tank.tsx `visible={!isMoving}`). Sampled
// poses already interpolate ~120ms in the past, so frame-to-frame deltas
// are smooth; the EMA keeps a parked tank's tag steady and a crawling
// one from flickering the verdict at the threshold.
const NAME_TAG_MOVING_SPEED_UPS = 0.5;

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
      const next = Object.fromEntries(Object.entries(prev).filter(([id]) => live.has(id)));
      return Object.keys(next).length === Object.keys(prev).length ? prev : next;
    });
  }, [rosterIds]);

  const setVisual = (peerId: string, patch: Partial<RemoteVisual>) => {
    const cur = visuals.current.get(peerId) ?? { group: null, turret: null, alive: null, aliveChangedAt: null, lastX: null, lastZ: null, speedEma: 0, moving: false };
    visuals.current.set(peerId, { ...cur, ...patch });
  };

  useFrame((_state, delta) => {
    const now = nowSeconds();
    for (const { tank, pose } of world.poses()) {
      const v = visuals.current.get(tank.peerId);
      if (!v?.group) continue;
      // Name-tag motion verdict from sampled-pose travel (#29953614).
      // First sighting seeds lastX/lastZ (no verdict jump); a teleport
      // (respawn) reads as one fast frame but the EMA + threshold keep
      // it a brief dim, and the tag re-brightens as the tank settles.
      if (v.lastX !== null && v.lastZ !== null && delta > 0) {
        const inst = Math.hypot(pose.x - v.lastX, pose.z - v.lastZ) / delta;
        v.speedEma += (inst - v.speedEma) * Math.min(1, delta * 6);
      }
      v.lastX = pose.x;
      v.lastZ = pose.z;
      const moving = pose.alive && v.speedEma > NAME_TAG_MOVING_SPEED_UPS;
      if (moving !== v.moving) {
        v.moving = moving;
        const peerId = tank.peerId;
        setMovingByPeer((prev) => (prev[peerId] === moving ? prev : { ...prev, [peerId]: moving }));
      }
      v.group.position.set(pose.x, TANK_GROUND_Y, pose.z);
      v.group.rotation.set(0, pose.hullYaw - Math.PI, 0);
      if (v.turret) v.turret.rotation.set(0, angleDelta(pose.hullYaw, pose.turretYaw), 0);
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
  });

  return (
    <group>
      {roster.map((t) => (
        <group
          key={t.peerId}
          ref={(g: THREE.Group | null) => setVisual(t.peerId, { group: g })}
        >
          <TankModel
            turretRef={(turret: THREE.Group | null) => setVisual(t.peerId, { turret })}
            color={t.color}
          >
            {/* Parked = full tag, driving = dimmed ghost (#29953614) —
                was hardcoded `visible`, so moving remotes shouted a
                full-opacity label forever while the local tag hid. */}
            <PlayerNameTag name={t.name} visible={!movingByPeer[t.peerId]} />
          </TankModel>
        </group>
      ))}
    </group>
  );
}
