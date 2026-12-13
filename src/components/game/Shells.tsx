import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { segmentBoxT, segmentPointT, type BoxXZ } from '../../lib/combat';
import type { WallBox } from '../../lib/maze';
import { SHELL_DAMAGE } from '../../constants';
import { ImpactBurst } from './Effects';

export interface Shell {
  id: number;
  from: THREE.Vector3;
  dir: THREE.Vector3;
  speed: number;
  life: number;
  owner: string;
}

export interface Target {
  key: string;
  name: string;
  getPos: () => THREE.Vector3 | null;
  getHp: () => number;
  applyHit: (shooter: string, damage: number) => boolean; // returns died
}

interface ShellsProps {
  shells: Shell[];
  walls: WallBox[];
  targets: React.RefObject<Target[]>;
  onExpire: (ids: number[]) => void;
  onImpact: (record: { at: THREE.Vector3; color: string; victim?: string; shooter?: string }) => void;
  onKill: (victimKey: string) => void;
}

const _prev = new THREE.Vector3();
const _next = new THREE.Vector3();
const _hit = new THREE.Vector3();

/** Steps shells deterministically against maze boxes + tank targets using the
 *  pure swept-segment tests in src/lib/combat.ts. */
export function Shells({ shells, walls, targets, onExpire, onImpact, onKill }: ShellsProps) {
  const meshRefs = useRef(new Map<number, THREE.Mesh>());
  const burstsRef = useRef<{ id: number; at: THREE.Vector3; color: string }[]>([]);
  const burstId = useRef(1);
  const wallBoxes = useMemo<BoxXZ[]>(
    () => walls.map((w) => ({
      minX: w.position[0] - w.size[0] / 2, maxX: w.position[0] + w.size[0] / 2,
      minZ: w.position[2] - w.size[2] / 2, maxZ: w.position[2] + w.size[2] / 2,
    })),
    [walls],
  );
  const boxesRef = useRef(wallBoxes);
  boxesRef.current = wallBoxes;

  useFrame((_, delta) => {
    if (!shells.length) return;
    const expired: number[] = [];
    const list = targets.current ?? [];
    for (const shell of shells) {
      shell.life -= delta;
      const mesh = meshRefs.current.get(shell.id);
      _prev.copy(shell.from);
      _next.copy(shell.from).addScaledVector(shell.dir, shell.speed * delta);
      let bestT = Infinity;
      let hitTarget: Target | null = null;
      _hit.copy(_next);
      for (const box of boxesRef.current) {
        const t = segmentBoxT(_prev, _next, box);
        if (t !== null && t < bestT) {
          bestT = t;
          hitTarget = null;
        }
      }
      for (const target of list) {
        if (target.key === shell.owner) continue;
        const p = target.getPos();
        if (!p || target.getHp() <= 0) continue;
        const t = segmentPointT(_prev, _next, p.x, p.z, 1.35);
        if (t !== null && t < bestT) {
          bestT = t;
          hitTarget = target;
        }
      }
      if (bestT !== Infinity) {
        _hit.copy(_prev).lerp(_next, bestT);
        const color = hitTarget ? '#e74c3c' : '#d9dde2';
        burstsRef.current = [
          ...burstsRef.current.slice(-12),
          { id: burstId.current++, at: _hit.clone(), color },
        ];
        if (hitTarget) {
          const died = hitTarget.applyHit(shell.owner, SHELL_DAMAGE);
          onImpact({ at: _hit.clone(), color, victim: hitTarget.key, shooter: shell.owner });
          if (died) onKill(hitTarget.key);
        } else {
          onImpact({ at: _hit.clone(), color });
        }
        expired.push(shell.id);
        meshRefs.current.delete(shell.id);
        continue;
      }
      if (shell.life <= 0) {
        expired.push(shell.id);
        meshRefs.current.delete(shell.id);
        continue;
      }
      shell.from.copy(_next);
      if (mesh) mesh.position.copy(_next);
    }
    if (expired.length) onExpire(expired);
  });

  return (
    <>
      {shells.map((s) => (
        <mesh
          key={s.id}
          ref={(m) => {
            if (m) meshRefs.current.set(s.id, m);
            else meshRefs.current.delete(s.id);
          }}
          position={s.from.toArray()}
        >
          <sphereGeometry args={[0.16, 14, 10]} />
          <meshStandardMaterial color="#f5c542" emissive="#f39c12" emissiveIntensity={0.7} roughness={0.4} />
        </mesh>
      ))}
      {burstsRef.current.map((b) => (
        <ImpactBurst key={b.id} position={b.at.toArray() as [number, number, number]} color={b.color} />
      ))}
    </>
  );
}

