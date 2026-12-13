import { useMemo } from 'react';
import * as THREE from 'three';

/** Brief expanding ring + flash sphere at an impact point. Purely visual;
 *  lifetime handled by parent removal. */
export function ImpactBurst({ position, color = '#ffb347' }: { position: [number, number, number]; color?: string }) {
  const mat = useMemo(
    () => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }),
    [color],
  );
  return (
    <group position={position}>
      <mesh material={mat} scale={1}>
        <sphereGeometry args={[0.28, 16, 12]} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.3, 0.55, 24]} />
        <meshBasicMaterial color={color} transparent opacity={0.7} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

/** Faint tread mark decal left behind by a moving tank. */
export function TreadMark({ position, yaw }: { position: [number, number, number]; yaw: number }) {
  return (
    <mesh position={position} rotation={[-Math.PI / 2, 0, -yaw]} renderOrder={1}>
      <planeGeometry args={[0.34, 0.9]} />
      <meshBasicMaterial color="#9aa0a6" transparent opacity={0.35} depthWrite={false} />
    </mesh>
  );
}
