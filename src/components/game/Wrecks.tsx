import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import { nowSeconds } from '../../constants';
import { pooledCylinderGeometry, pooledRoundedBoxGeometry, pooledStandardMaterial } from '../../helpers/pooledGeometry';
import { TankModel } from './TankModel';

export interface Wreck {
  id: number;
  start: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  color: string;
  scale: number;
  /** rammed polygons fly as their own prism, not as a tank (default 'tank') */
  kind?: 'tank' | 'polygon';
  polygonLevel?: number;
}

const hideHpBar = (bar: Group | null) => { if (bar) bar.visible = false; };

/** Pooled polygon prism for a rammed polygon (tier colour unless an
 *  explicit non-empty wreck colour was passed). */
function PolygonWreckPrism({ level: levelRaw, color }: { level?: number; color: string }) {
  const level = Math.max(1, Math.min(4, Math.floor(levelRaw ?? 1) || 1));
  const visual = POLYGON_WRECK_VISUALS[level];
  const polygonColor = typeof color === 'string' && color.length > 0 ? color : visual.color;
  return (
    <mesh
      geometry={visual.geo()}
      material={pooledStandardMaterial({ color: polygonColor, roughness: 0.8, metalness: 0.1 })}
      castShadow
      receiveShadow
    />
  );
}

/** Diep.io-style polygon tiers — byte-identical pooled visuals to the
 *  live EntityPolygon prisms in Entities.tsx (no unpooled leaks). */
const POLYGON_WRECK_VISUALS: Record<number, { color: string; geo: () => ReturnType<typeof pooledCylinderGeometry> | ReturnType<typeof pooledRoundedBoxGeometry> }> = {
  1: { color: '#f0c441', geo: () => pooledCylinderGeometry(0.95, 0.95, 0.85, 3) },
  2: { color: '#e87a4a', geo: () => pooledRoundedBoxGeometry(1.3, 0.95, 1.3, 3, 0.14) },
  3: { color: '#5b7cfa', geo: () => pooledCylinderGeometry(1.1, 1.1, 1.0, 5) },
  4: { color: '#9b5de5', geo: () => pooledCylinderGeometry(1.2, 1.2, 1.25, 6) },
};

/** A dead fighter's Rapier body parks immediately. Its tumbling visual
 *  carries the contact momentum until the airburst, without a collider. */
export function WreckFlight({ wreck, onBurst }: { wreck: Wreck; onBurst: (w: Wreck, x: number, y: number, z: number) => void }) {
  const group = useRef<Group>(null);
  const exploded = useRef(false);
  useFrame(() => {
    const g = group.current;
    if (!g || exploded.current) return;
    const t = Math.min(0.52, nowSeconds() - wreck.start);
    const x = wreck.x + t * wreck.vx;
    const z = wreck.z + t * wreck.vz;
    const y = 0.45 + 9.5 * t - 10.5 * t * t;
    g.position.set(x, y, z);
    g.rotation.set(t * 3.8, wreck.yaw + Math.PI + t * 2.1, t * 2.8);
    if (t >= 0.52) {
      exploded.current = true;
      g.visible = false;
      onBurst(wreck, x, y, z);
    }
  });
  return (
    <group ref={group} scale={wreck.scale} position={[wreck.x, 0.45, wreck.z]}>
      {wreck.kind === 'polygon' ? (
        <PolygonWreckPrism level={wreck.polygonLevel} color={wreck.color} />
      ) : (
        <TankModel color={wreck.color} turretRef={null} hpBarRef={hideHpBar} />
      )}
    </group>
  );
}
