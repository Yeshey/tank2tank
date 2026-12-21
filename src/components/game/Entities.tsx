import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import type { RapierRigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import { TankModel } from './TankModel';
import type { EntityWorld } from '../../lib/entityWorld';
import {
  BODY_WIDTH, BODY_HEIGHT, BODY_DEPTH, COLLIDER_Y_OFFSET, TANK_COLLIDER_HALF_WIDTH_PAD,
  DEAD_TANK_PARK_Y, CAMERA_X_OFFSET, CAMERA_Z_OFFSET, nowSeconds, nowMs, hpBarView, HP_BAR_WIDTH, HP_BAR_FILL_HEIGHT,
  HP_BAR_TRACK_COLOR, HP_BAR_OPACITY,
  PLAYER_COLORS,
} from '../../constants';
import { classifyRenderLod, distSqToCameraFocus } from '../../lib/renderLod';
import { pooledRoundedBoxGeometry, pooledStandardMaterial, pooledPlaneGeometry, pooledBasicMaterial, pooledCylinderGeometry } from '../../helpers/pooledGeometry';

const _rq = new THREE.Quaternion();
const _rhq = new THREE.Quaternion();

// Boss/AI tint by kind (hostile palette, distinct from player blues).
const KIND_COLOR: Record<string, string> = {
  ai: '#c2571b',
  boss: '#8e2434',
  polygon: '#7a6a3a',
};

const entityBodyUserDataCache = new Map<string, { type: 'entity'; entityId: string }>();
function entityBodyUserData(entityId: string) {
  let u = entityBodyUserDataCache.get(entityId);
  if (!u) { u = { type: 'entity', entityId }; entityBodyUserDataCache.set(entityId, u); }
  return u;
}

interface EntVisual {
  group: THREE.Group | null;
  body: RapierRigidBody | null;
  turret: THREE.Group | null;
  hpBar: THREE.Group | null;
  hpBarFill: THREE.Mesh | null;
  /** Last HP-bar fill colour applied ('' = never): compared against the
   *  pure `hpBarView` colour instead of allocating a hex string via
   *  `m.color.getHexString()` + `.replace('#','')` every frame. */
  lastHpColor: string;
  warning?: THREE.Group | null;
}

/** Renders simulated entities (AI tanks / bosses / wild polygons) from
 *  interpolated snapshots — the entity twin of RemoteTanks. AI/bosses
 *  reuse TankModel (scaled); polygons are pooled boxes. Each entity has
 *  a kinematic Rapier body driven from its pose so tanks/shells collide
 *  with it locally; HP is authority-owned (snapshots carry hp/maxHp). */
export function Entities({ world }: { world: EntityWorld }) {
  const visuals = useRef(new Map<string, EntVisual>());
  const setVisual = (entityId: string, patch: Partial<EntVisual>) => {
    const cur = visuals.current.get(entityId) ?? { group: null, body: null, turret: null, hpBar: null, hpBarFill: null, lastHpColor: '' };
    visuals.current.set(entityId, { ...cur, ...patch });
  };

  const entries = world.list();
  const activeIds = entries.map((e) => e.entityId).join(',');
  // Leak fix (Round-2): departed entities used to linger forever in the
  // per-frame visual map and the module-level body userData cache.
  useEffect(() => {
    const live = new Set(activeIds ? activeIds.split(',') : []);
    for (const id of Array.from(visuals.current.keys())) {
      if (!live.has(id)) visuals.current.delete(id);
    }
    for (const id of Array.from(entityBodyUserDataCache.keys())) {
      if (!live.has(id)) entityBodyUserDataCache.delete(id);
    }
  }, [activeIds]);

  useFrame((state) => {
    const nowMsV = nowMs();
    for (const pose of world.poses(nowMsV)) {
      const v = visuals.current.get(pose.entityId);
      if (!v?.group) continue;
      const y = pose.kind === 'polygon' ? 0 : 0.34 * pose.scale;
      v.group.position.set(pose.x, y, pose.z);
      v.group.rotation.set(0, pose.hullYaw - Math.PI, 0);
      if (v.turret) v.turret.rotation.set(0, pose.turretYaw - pose.hullYaw, 0);
      // Distance LOD (Round-2, mirrors RemoteTanks): collider only in
      // 'near'; dead entities park at DEAD_TANK_PARK_Y (matching
      // RemoteTanks — previously only setEnabled, leaving a parked-at-
      // arena translation behind); 'culled' hides the group;
      // 'coarse'/'dead' skip the HP-bar billboard.
      const lod = classifyRenderLod(
        distSqToCameraFocus(pose.x, pose.z, state.camera.position.x, state.camera.position.z, CAMERA_X_OFFSET, CAMERA_Z_OFFSET),
        pose.alive,
      );
      if (v.body) {
        const s = Math.max(0.2, pose.scale);
        if (lod === 'dead') {
          v.body.setEnabled(false);
          v.body.setNextKinematicTranslation({ x: pose.x, y: DEAD_TANK_PARK_Y, z: pose.z });
        } else if (lod === 'near') {
          v.body.setNextKinematicTranslation({ x: pose.x, y, z: pose.z });
          const half = (pose.hullYaw - Math.PI) / 2;
          v.body.setNextKinematicRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
          v.body.setEnabled(true);
        } else {
          v.body.setEnabled(false);
        }
        void s;
      }
      if (lod === 'culled') {
        v.group.visible = false;
        continue;
      }
      if (v.warning) {
        // The authority holds still and locks aim before each volley.
        // This cue follows the same speed and heading on every client.
        v.warning.visible = pose.alive && pose.speed < 0.05 && lod === 'near';
        v.warning.rotation.y = pose.turretYaw - pose.hullYaw;
        v.warning.scale.x = 1 + 0.2 * Math.sin(state.clock.elapsedTime * 28);
      }
      const hb = v.hpBar;
      const fill = v.hpBarFill;
      if ((lod === 'coarse' || lod === 'dead') && hb) hb.visible = false;
      if (hb && fill && lod !== 'coarse' && lod !== 'dead') {
        const view = hpBarView(pose.hp, pose.maxHp, true);
        hb.visible = view.visible && pose.alive;
        if (hb.visible) {
          state.camera.getWorldQuaternion(_rq);
          hb.parent?.getWorldQuaternion(_rhq);
          _rhq.invert();
          hb.quaternion.copy(_rhq.multiply(_rq));
          fill.scale.set(HP_BAR_WIDTH * view.fraction, HP_BAR_FILL_HEIGHT, 1);
          fill.position.x = -(HP_BAR_WIDTH * (1 - view.fraction)) / 2;
          const m = fill.material as THREE.MeshBasicMaterial;
          if (m && v.lastHpColor !== view.color) { m.color.set(view.color); v.lastHpColor = view.color; }
        }
      }
      v.group.visible = pose.alive;
    }
  });

  return (
    <group>
      {entries.map((e) => {
        const s = Math.max(0.2, e.scale);
        const isTank = e.entityKind !== 'polygon';
        return (
          <group key={e.entityId}>
            <RigidBody
              ref={(b: RapierRigidBody | null) => setVisual(e.entityId, { body: b })}
              type="kinematicPosition"
              colliders={false}
              canSleep={false}
              ccd={true}
              userData={entityBodyUserData(e.entityId)}
            >
              <CuboidCollider
                args={[(BODY_WIDTH / 2 + TANK_COLLIDER_HALF_WIDTH_PAD) * s, (BODY_HEIGHT / 2) * s, (BODY_DEPTH / 2) * s]}
                position={[0, COLLIDER_Y_OFFSET, 0]}
              />
            </RigidBody>
            <group ref={(g: THREE.Group | null) => setVisual(e.entityId, { group: g })} scale={s}>
              {isTank ? (
                <>
                <TankModel
                  turretRef={(t: THREE.Group | null) => setVisual(e.entityId, { turret: t })}
                  hpBarRef={(g: THREE.Group | null) => setVisual(e.entityId, { hpBar: g })}
                  hpBarFillRef={(m: THREE.Mesh | null) => setVisual(e.entityId, { hpBarFill: m })}
                  color={e.entityId === 'boss-siege' ? '#572b87' : KIND_COLOR[e.entityKind] ?? PLAYER_COLORS[1]}
                />
                <group ref={(warning) => setVisual(e.entityId, { warning })} visible={false}>
                  <mesh geometry={pooledPlaneGeometry(1, 1)} rotation={[-Math.PI / 2, 0, 0]}
                    scale={[0.09, 6, 1]} position={[0, 0.07, -5.3]}
                    material={pooledBasicMaterial({ color: '#ff451a', transparent: true, opacity: 0.58, depthWrite: false })} />
                  <mesh position={[0, 0.5, -2.35]} geometry={pooledRoundedBoxGeometry(0.33, 0.33, 0.33, 2, 0.16)}
                    material={pooledBasicMaterial({ color: '#ffbb36' })} />
                </group>
                {e.entityKind === 'boss' && (
                  <group>
                    {[-1, 1].map((side) => (
                      <mesh key={side} position={[side * 1.07, 0.48, 0.15]} castShadow receiveShadow
                        geometry={pooledRoundedBoxGeometry(0.46, 0.37, e.entityId === 'boss-siege' ? 2.3 : 1.25, 2, 0.08)}
                        material={pooledStandardMaterial({ color: e.entityId === 'boss-siege' ? '#322841' : '#572637', roughness: 0.55 })} />
                    ))}
                  </group>
                )}
                </>
              ) : (
                <EntityPolygon kind={e.entityKind} level={e.level} hpBarRef={(g: THREE.Group | null) => setVisual(e.entityId, { hpBar: g })} hpBarFillRef={(m: THREE.Mesh | null) => setVisual(e.entityId, { hpBarFill: m })} />
              )}
            </group>
          </group>
        );
      })}
    </group>
  );
}

/** Diep.io-style destructible tiers: crisp toy prisms, pooled only. */
const POLYGON_VISUALS: Record<number, { color: string; geo: () => THREE.BufferGeometry }> = {
  1: { color: '#f0c441', geo: () => pooledCylinderGeometry(0.95, 0.95, 0.85, 3) },
  2: { color: '#e87a4a', geo: () => pooledRoundedBoxGeometry(1.3, 0.95, 1.3, 3, 0.14) },
  3: { color: '#5b7cfa', geo: () => pooledCylinderGeometry(1.1, 1.1, 1.0, 5) },
  4: { color: '#9b5de5', geo: () => pooledCylinderGeometry(1.2, 1.2, 1.25, 6) },
};

function EntityPolygon(props: { kind: string; level: number; hpBarRef: (g: THREE.Group | null) => void; hpBarFillRef: (m: THREE.Mesh | null) => void }) {
  // Pooled geometry/materials only — no per-mount allocation (FPS gate).
  // The old JSX <planeGeometry>/<meshBasicMaterial> minted fresh GPU
  // resources per polygon and R3F never disposed them on unmount.
  const visual = POLYGON_VISUALS[Math.max(1, Math.min(4, Math.floor(props.level) || 1))];
  const geo = visual.geo();
  const mat = pooledStandardMaterial({ color: visual.color, roughness: 0.8, metalness: 0.1 });
  const planeGeo = pooledPlaneGeometry(1, 1);
  const trackMat = pooledBasicMaterial({ color: HP_BAR_TRACK_COLOR, transparent: true, opacity: HP_BAR_OPACITY, depthTest: false, depthWrite: false });
  // Per-entity fill material (owns this polygon's HP colour, written by
  // the Entities useFrame): NOT pooled, so dispose on unmount.
  const fillMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color: '#7cb342', transparent: true, opacity: 0.95, depthTest: false, depthWrite: false }),
    [],
  );
  useEffect(() => () => { fillMat.dispose(); }, [fillMat]);
  const spinRef = useRef<THREE.Group | null>(null);
  useFrame((state) => {
    if (spinRef.current) spinRef.current.rotation.y = state.clock.elapsedTime * 0.5;
  });
  return (
    <group position={[0, 0.6, 0]}>
      <group ref={spinRef}>
        <mesh geometry={geo} material={mat} castShadow receiveShadow />
      </group>
      <group ref={props.hpBarRef} position={[0, 1.5, 0]}>
        <mesh geometry={planeGeo} material={trackMat} scale={[HP_BAR_WIDTH * 2, HP_BAR_FILL_HEIGHT, 1]} />
        <mesh ref={props.hpBarFillRef} geometry={planeGeo} material={fillMat} position={[0, 0, 0.01]} scale={[HP_BAR_WIDTH * 2, HP_BAR_FILL_HEIGHT, 1]} />
      </group>
    </group>
  );
}

// nowSeconds kept for parity with RemoteTanks' clock discipline (unused here).
void nowSeconds;
