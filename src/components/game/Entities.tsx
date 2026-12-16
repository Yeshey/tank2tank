import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import type { RapierRigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import { TankModel } from './TankModel';
import type { EntityWorld } from '../../lib/entityWorld';
import {
  BODY_WIDTH, BODY_HEIGHT, BODY_DEPTH, COLLIDER_Y_OFFSET, TANK_COLLIDER_HALF_WIDTH_PAD,
  TANK_GROUND_Y, nowSeconds, nowMs, hpBarView, HP_BAR_WIDTH, HP_BAR_FILL_HEIGHT,
  PLAYER_COLORS,
} from '../../constants';
import { pooledRoundedBoxGeometry, pooledStandardMaterial } from '../../helpers/pooledGeometry';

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
}

/** Renders simulated entities (AI tanks / bosses / wild polygons) from
 *  interpolated snapshots — the entity twin of RemoteTanks. AI/bosses
 *  reuse TankModel (scaled); polygons are pooled boxes. Each entity has
 *  a kinematic Rapier body driven from its pose so tanks/shells collide
 *  with it locally; HP is authority-owned (snapshots carry hp/maxHp). */
export function Entities({ world }: { world: EntityWorld }) {
  const visuals = useRef(new Map<string, EntVisual>());
  const setVisual = (entityId: string, patch: Partial<EntVisual>) => {
    const cur = visuals.current.get(entityId) ?? { group: null, body: null, turret: null, hpBar: null, hpBarFill: null };
    visuals.current.set(entityId, { ...cur, ...patch });
  };

  useFrame((state) => {
    const nowMsV = nowMs();
    for (const pose of world.poses(nowMsV)) {
      const v = visuals.current.get(pose.entityId);
      if (!v?.group) continue;
      const y = TANK_GROUND_Y;
      v.group.position.set(pose.x, y, pose.z);
      v.group.rotation.set(0, pose.hullYaw - Math.PI, 0);
      if (v.turret) v.turret.rotation.set(0, pose.turretYaw - pose.hullYaw, 0);
      if (v.body) {
        const s = Math.max(0.2, pose.scale);
        v.body.setNextKinematicTranslation({ x: pose.x, y, z: pose.z });
        const half = (pose.hullYaw - Math.PI) / 2;
        v.body.setNextKinematicRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
        v.body.setEnabled(pose.alive);
        void s;
      }
      const hb = v.hpBar;
      const fill = v.hpBarFill;
      if (hb && fill) {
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
          if (m && m.color.getHexString() !== view.color.replace('#', '')) m.color.set(view.color);
        }
      }
      v.group.visible = pose.alive;
    }
  });

  const entries = world.list();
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
                <TankModel
                  turretRef={(t: THREE.Group | null) => setVisual(e.entityId, { turret: t })}
                  hpBarRef={(g: THREE.Group | null) => setVisual(e.entityId, { hpBar: g })}
                  hpBarFillRef={(m: THREE.Mesh | null) => setVisual(e.entityId, { hpBarFill: m })}
                  color={KIND_COLOR[e.entityKind] ?? PLAYER_COLORS[1]}
                />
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

function EntityPolygon(props: { kind: string; level: number; hpBarRef: (g: THREE.Group | null) => void; hpBarFillRef: (m: THREE.Mesh | null) => void }) {
  // Pooled geometry/materials only — no per-mount allocation (FPS gate).
  const geo = pooledRoundedBoxGeometry(1.6, 1.2, 1.6, 2, 0.12);
  const mat = pooledStandardMaterial({ color: KIND_COLOR.polygon, roughness: 0.8, metalness: 0.1 });
  return (
    <group position={[0, 0.6, 0]}>
      <mesh geometry={geo} material={mat} castShadow receiveShadow />
      <group ref={props.hpBarRef} position={[0, 1.5, 0]}>
        <mesh>
          <planeGeometry args={[HP_BAR_WIDTH * 2, HP_BAR_FILL_HEIGHT]} />
          <meshBasicMaterial color="#263238" transparent opacity={0.75} depthTest={false} />
        </mesh>
        <mesh ref={props.hpBarFillRef} position={[0, 0, 0.01]}>
          <planeGeometry args={[HP_BAR_WIDTH * 2, HP_BAR_FILL_HEIGHT]} />
          <meshBasicMaterial color="#7cb342" transparent opacity={0.95} depthTest={false} />
        </mesh>
      </group>
    </group>
  );
}

// nowSeconds kept for parity with RemoteTanks' clock discipline (unused here).
void nowSeconds;
