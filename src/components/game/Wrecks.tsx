import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import { nowSeconds } from '../../constants';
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
}

const hideHpBar = (bar: Group | null) => { if (bar) bar.visible = false; };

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
      <TankModel color={wreck.color} turretRef={null} hpBarRef={hideHpBar} />
    </group>
  );
}
