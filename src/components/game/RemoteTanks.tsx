import { useRef } from 'react';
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

  const setVisual = (peerId: string, patch: Partial<RemoteVisual>) => {
    const cur = visuals.current.get(peerId) ?? { group: null, turret: null, alive: null, aliveChangedAt: null };
    visuals.current.set(peerId, { ...cur, ...patch });
  };

  useFrame(() => {
    const now = nowSeconds();
    for (const { tank, pose } of world.poses()) {
      const v = visuals.current.get(tank.peerId);
      if (!v?.group) continue;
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
            <PlayerNameTag name={t.name} visible />
          </TankModel>
        </group>
      ))}
    </group>
  );
}
