import { useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { segmentBoxT, segmentPointT, type BoxXZ } from '../../lib/combat';
import type { WallBox } from '../../lib/maze';
import { BURST_TANK_COLOR, BURST_WALL_COLOR, IMPACT_BURST_MAX, SHELL_COLOR, SHELL_DAMAGE, SHELL_EMISSIVE_COLOR, SHELL_HIT_RADIUS, SHELL_RADIUS, SHELL_SPHERE_WIDTH_SEGMENTS, SHELL_SPHERE_HEIGHT_SEGMENTS, SHELL_EMISSIVE_INTENSITY, SHELL_ROUGHNESS, pruneBursts } from '../../constants';
import { pooledSphereGeometry, pooledStandardMaterial } from '../../helpers/pooledGeometry';

export interface Burst {
  id: number;
  at: THREE.Vector3;
  color: string;
  bornAt: number;
}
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
  /** Write this target's centre into `out` (caller-owned temp, reused
   *  every frame — #29953676 zero-alloc shell sweep); null when dead/
   *  absent. Returns `out` or null. */
  getPos: (out: THREE.Vector3) => THREE.Vector3 | null;
  getHp: () => number;
  applyHit: (shooter: string, damage: number) => boolean; // returns died
}

interface ShellsProps {
  shells: Shell[];
  walls: WallBox[];
  targets: React.RefObject<Target[]>;
  onExpire: (ids: number[]) => void;
  onImpact: (record: { at: THREE.Vector3; color: string; victim?: string; shooter?: string; shellId?: number }) => void;
  onKill: (victimKey: string) => void;
}

const _prev = new THREE.Vector3();
const _next = new THREE.Vector3();
const _hit = new THREE.Vector3();
const _targetPos = new THREE.Vector3(); // reused across shells×targets (#29953676)

/** Steps shells deterministically against maze boxes + tank targets using the
 *  pure swept-segment tests in src/lib/combat.ts. */
export function Shells({ shells, walls, targets, onExpire, onImpact, onKill }: ShellsProps) {
  const meshRefs = useRef(new Map<number, THREE.Mesh>());
  // Bursts are React state (not a ref): they must unmount when they expire,
  // otherwise every shot leaves permanent sphere+ring litter in the arena.
  const [bursts, setBursts] = useState<Burst[]>([]);
  const burstsRef = useRef<Burst[]>(bursts);
  burstsRef.current = bursts;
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

  useFrame(({ clock }, delta) => {
    // Expire impact bursts even when no shells are in flight (the old code
    // early-returned here and never pruned: burstsRef only ever grew, capped
    // at the last 13 — permanent litter either way).
    // Identity prune (#29953666): no expiry = same array, no setState.
    const live = pruneBursts(burstsRef.current, clock.elapsedTime);
    if (live !== burstsRef.current) setBursts(live);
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
        const p = target.getPos(_targetPos);
        if (!p || target.getHp() <= 0) continue;
        const t = segmentPointT(_prev, _next, p.x, p.z, SHELL_HIT_RADIUS);
        if (t !== null && t < bestT) {
          bestT = t;
          hitTarget = target;
        }
      }
      if (bestT !== Infinity) {
        _hit.copy(_prev).lerp(_next, bestT);
        const color = hitTarget ? BURST_TANK_COLOR : BURST_WALL_COLOR;
        setBursts((prev) => [
          ...prev.slice(-(IMPACT_BURST_MAX - 1)),
          { id: burstId.current++, at: _hit.clone(), color, bornAt: clock.elapsedTime },
        ]);
        if (hitTarget) {
          const died = hitTarget.applyHit(shell.owner, SHELL_DAMAGE);
          onImpact({ at: _hit.clone(), color, victim: hitTarget.key, shooter: shell.owner, shellId: shell.id });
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

  // Pooled shell geometry/material (#29953664 Lane 1) — identical params,
  // shared across every shell instead of minting per shot; never disposed.
  const shellGeo = pooledSphereGeometry(SHELL_RADIUS, SHELL_SPHERE_WIDTH_SEGMENTS, SHELL_SPHERE_HEIGHT_SEGMENTS);
  const shellMat = pooledStandardMaterial({ color: SHELL_COLOR, emissive: SHELL_EMISSIVE_COLOR, emissiveIntensity: SHELL_EMISSIVE_INTENSITY, roughness: SHELL_ROUGHNESS });
  return (
    <>
      {shells.map((s) => (
        <mesh
          key={s.id}
          ref={(m) => {
            if (m) meshRefs.current.set(s.id, m);
            else meshRefs.current.delete(s.id);
          }}
          geometry={shellGeo}
          material={shellMat}
          position={s.from.toArray()}
        />
      ))}
      {bursts.map((b) => (
        <ImpactBurst key={b.id} position={b.at.toArray() as [number, number, number]} color={b.color} bornAt={b.bornAt} />
      ))}
    </>
  );
}

