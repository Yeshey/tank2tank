import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { reflectDirXZ, segmentBoxHit, segmentPointT, type BoxXZ } from '../../lib/combat';
import type { SpatialBoxGrid } from '../../lib/spatialGrid';
import type { WallBox } from '../../lib/maze';
import { BURST_TANK_COLOR, BURST_WALL_COLOR, IMPACT_BURST_MAX, SHELL_COLOR, SHELL_DAMAGE, SHELL_EMISSIVE_COLOR, SHELL_HIT_RADIUS, SHELL_RADIUS, SHELL_SPHERE_WIDTH_SEGMENTS, SHELL_SPHERE_HEIGHT_SEGMENTS, SHELL_EMISSIVE_INTENSITY, SHELL_ROUGHNESS, pruneBursts } from '../../constants';
import { pooledSphereGeometry, pooledStandardMaterial } from '../../helpers/pooledGeometry';

export type Burst = BurstRecord;

/** On-demand shadow signal (#29953683): true while a shell is live.
 *  Shells don't cast shadows themselves, but a live shell means fire
 *  happened nearby — recoil/muzzle motion may follow, so the sun map
 *  refreshes until the field clears. Polled by SceneSetup. */
let shellLive = false;
// eslint-disable-next-line react-refresh/only-export-components
export function shellShadowActive(): boolean { return shellLive; }
import { CombatLight } from './CombatLight';
import { ImpactBurstPool, type BurstRecord } from './Effects';

export interface Shell {
  id: number;
  from: THREE.Vector3;
  dir: THREE.Vector3;
  speed: number;
  life: number;
  owner: string;
  round?: 'standard' | 'piercing' | 'heavy' | 'hostile' | 'siege';
  /** Replicas draw impacts. Only the firing client publishes damage. */
  replica?: boolean;
  origin?: THREE.Vector3;
  /** sandbox-economy damage (upgraded gun); absent = stock SHELL_DAMAGE */
  damage?: number;
  /** Wall ricochets remaining; absent/0 = shell dies on first wall hit. */
  bouncesLeft?: number;
}

export interface Target {
  key: string;
  name: string;
  /** Write this target's centre into `out` (caller-owned temp, reused
   *  every frame — #29953676 zero-alloc shell sweep); null when dead/
   *  absent. Returns `out` or null. */
  getPos: (out: THREE.Vector3) => THREE.Vector3 | null;
  radius?: number;
  getHp: () => number;
  applyHit: (shooter: string, damage: number) => boolean; // returns died
}

interface ShellsProps {
  shellsRef: React.RefObject<Shell[]>;
  wallGrid: SpatialBoxGrid<BoxXZ & { id: string; wall: WallBox }>;
  targets: React.RefObject<Target[]>;
  /** standing sandbox pen walls (XZ boxes with stable ids) — shells
   *  compete against them like maze walls; hits route to onSandboxHit */
  sandboxWalls?: { id: string; minX: number; maxX: number; minZ: number; maxZ: number }[];
  onSandboxHit?: (wallId: string, damage: number) => void;
  /** stash-room weak walls ride the SAME earliest-t sweep (Lane 14
   *  #29956563); hits route to onStashHit by wall id */
  stashWalls?: { id: string; minX: number; maxX: number; minZ: number; maxZ: number }[];
  onStashHit?: (wallId: string, damage: number) => void;
  onExpire: (ids: number[]) => void;
  /** Arena wall hit (2026-12-16 destructible walls): wall id + damage
   *  for the wallHit/wallDown sync in GameScene. */
  onWallHit?: (wallId: string, damage: number, at: { x: number; y: number; z: number }, shellId: number, firedByPlayer: boolean) => void;
  onImpact: (record: { at: { x: number; y: number; z: number }; color: string; victim?: string; shooter?: string; shellId?: number; damage?: number }) => void;
  /** External burst queue (e.g. ram-impact sparks from GameScene):
   *  `useFrame` drains it into the ref-owned burst pool each frame —
   *  zero React render churn for the producer. */
  extraBurstsRef?: React.RefObject<{ x: number; y: number; z: number; color: string; energy?: number }[]>;
  onKill: (victimKey: string) => void;
}

const _prev = new THREE.Vector3();
const _next = new THREE.Vector3();
const _hit = new THREE.Vector3();
const _targetPos = new THREE.Vector3(); // reused across shells×targets (#29953676)
const _scale = new THREE.Vector3();
const _shellMat = new THREE.Matrix4(); // reused per-instance matrix (zero per-frame allocation)
/** Hard cap on simultaneously drawn shells (instanced pool size); the
 *  simulation keeps every shell — only rendering clamps to this many. */
const MAX_INSTANCED_SHELLS = 256;

/** Steps shells deterministically against maze boxes + tank targets using the
 *  pure swept-segment tests in src/lib/combat.ts. */
export function Shells({ shellsRef, wallGrid, targets, sandboxWalls: sandboxBoxes, onSandboxHit, stashWalls: stashBoxes, onStashHit, onWallHit, onExpire, onImpact, onKill, extraBurstsRef }: ShellsProps) {
  const shellMeshRef = useRef<THREE.InstancedMesh>(null);
  // Bursts are a ref-owned pool rendered by the instanced
  // ImpactBurstPool (#29953679 Lane 1, TOP MISSION B tail) — previously
  // React state: every hit cloned the hit point + setState, every
  // prune at 60Hz risked another, and each live burst mounted 2 meshes
  // with 2 own materials + 2 useFrames. Records are plain numbers
  // pushed/pruned in place; the pool mutates its instance buffers per
  // frame and never triggers a React render.
  const burstsRef = useRef<BurstRecord[]>([]);
  const burstId = useRef(1);
  const wallGridRef = useRef(wallGrid);
  wallGridRef.current = wallGrid;

  useFrame(({ clock }, delta) => {
    const shells = shellsRef.current;
    const inst = shellMeshRef.current;
    shellLive = shells.length > 0;
    // Expire impact bursts in place even when no shells are in flight
    // (identity prune — the shared array is mutated only when a record
    // actually expired, matching pruneBursts' keep-identity contract).
    const live = pruneBursts(burstsRef.current, clock.elapsedTime);
    if (live !== burstsRef.current) burstsRef.current = live;
    // Drain externally queued bursts (ram sparks etc.) into the pool.
    const extra = extraBurstsRef?.current;
    if (extra && extra.length > 0) {
      for (const b of extra) {
        burstsRef.current.push({ id: burstId.current++, x: b.x, y: b.y, z: b.z, color: b.color, energy: b.energy, bornAt: clock.elapsedTime });
      }
      extra.length = 0;
      if (burstsRef.current.length > IMPACT_BURST_MAX) {
        burstsRef.current.splice(0, burstsRef.current.length - IMPACT_BURST_MAX);
      }
    }
    if (!shells.length) {
      if (inst && inst.count !== 0) {
        inst.count = 0;
        inst.instanceMatrix.needsUpdate = true;
      }
      return;
    }
    const expired: number[] = [];
    let visible = 0;
    const list = targets.current ?? [];
    for (const shell of shells) {
      if (shell.life <= 0) continue;
      const flight = Math.min(delta, shell.life);
      shell.life -= delta;
      // Start the first sweep inside the hull. A barrel pressed against
      // cover can extend through a slab, especially on the larger bosses.
      _prev.copy(shell.origin ?? shell.from);
      shell.origin = undefined;
      _next.copy(shell.from).addScaledVector(shell.dir, shell.speed * flight);
      let bestT = Infinity;
      let hitNx = 0;
      let hitNz = 0;
      let hitTarget: Target | null = null;
      let hitSandboxId: string | null = null;
      let hitStashId: string | null = null;
      let hitWallId: string | null = null;
      _hit.copy(_next);
      wallGridRef.current.querySegment(_prev.x, _prev.z, _next.x, _next.z, (box) => {
        const hit = segmentBoxHit(_prev, _next, box);
        if (hit !== null && hit.t < bestT) {
          bestT = hit.t;
          hitNx = hit.nx;
          hitNz = hit.nz;
          hitTarget = null;
          hitSandboxId = null;
          hitStashId = null;
          hitWallId = box.id;
        }
      });
      // Sandbox pen walls compete on the same earliest-t sweep.
      if (sandboxBoxes) {
        for (const box of sandboxBoxes) {
          const hit = segmentBoxHit(_prev, _next, box);
          if (hit !== null && hit.t < bestT) {
            bestT = hit.t;
            hitNx = hit.nx;
            hitNz = hit.nz;
            hitTarget = null;
            hitSandboxId = box.id;
            hitStashId = null;
            hitWallId = null;
          }
        }
      }
      if (stashBoxes) {
        for (const box of stashBoxes) {
          const hit = segmentBoxHit(_prev, _next, box);
          if (hit !== null && hit.t < bestT) {
            bestT = hit.t;
            hitNx = hit.nx;
            hitNz = hit.nz;
            hitTarget = null;
            hitSandboxId = null;
            hitStashId = box.id;
            hitWallId = null;
          }
        }
      }
      for (const target of list) {
        if (target.key === shell.owner) continue;
        const p = target.getPos(_targetPos);
        if (!p || target.getHp() <= 0) continue;
        const t = segmentPointT(_prev, _next, p.x, p.z, target.radius ?? SHELL_HIT_RADIUS);
        if (t !== null && t < bestT) {
          bestT = t;
          hitNx = 0;
          hitNz = 0;
          hitTarget = target;
          hitSandboxId = null;
          hitStashId = null;
          hitWallId = null;
        }
      }
      if (bestT !== Infinity) {
        _hit.copy(_prev).lerp(_next, bestT);
        const color = hitTarget ? BURST_TANK_COLOR : BURST_WALL_COLOR;
        const rec: BurstRecord = { id: burstId.current++, x: _hit.x, y: _hit.y, z: _hit.z, color, bornAt: clock.elapsedTime, dx: shell.dir.x, dz: shell.dir.z, energy: shell.round === 'heavy' ? 1.65 : 1 };
        burstsRef.current.push(rec);
        if (burstsRef.current.length > IMPACT_BURST_MAX) {
          burstsRef.current.splice(0, burstsRef.current.length - IMPACT_BURST_MAX);
        }
        const at = { x: _hit.x, y: _hit.y, z: _hit.z };
        if (shell.replica) {
          // A separate hit/wallHit claim arrives from the shooter.
          onImpact({ at, color });
        } else if (hitTarget) {
          const dmg = shell.damage ?? SHELL_DAMAGE;
          const died = hitTarget.applyHit(shell.owner, dmg);
          onImpact({ at, color, victim: hitTarget.key, shooter: shell.owner, shellId: shell.id, damage: dmg });
          if (died) {
            rec.energy = 2.4;
            if (shell.owner === 'local') onKill(hitTarget.key);
          }
        } else if (hitStashId) {
          onStashHit?.(hitStashId, shell.damage ?? SHELL_DAMAGE);
          onImpact({ at, color });
        } else if (hitSandboxId) {
          onSandboxHit?.(hitSandboxId, shell.damage ?? SHELL_DAMAGE);
          onImpact({ at, color });
        } else if (hitWallId) {
          onWallHit?.(hitWallId, shell.damage ?? SHELL_DAMAGE, at, shell.id, shell.owner === 'local');
          onImpact({ at, color });
        } else {
          onImpact({ at, color });
        }
        // Wall ricochet: a bounced shell already chipped/scored the
        // wall above (burst + callbacks ran); reflect it and keep it
        // flying from just off the face so it never re-collides with
        // the same face next frame. Tank/entity hits never bounce.
        if (!hitTarget && (shell.bouncesLeft ?? 0) > 0 && shell.life > 0) {
          shell.bouncesLeft = (shell.bouncesLeft ?? 0) - 1;
          const reflected = reflectDirXZ(shell.dir, hitNx, hitNz);
          shell.dir.set(reflected.x, 0, reflected.z);
          shell.from.set(_hit.x + hitNx * 0.12, _hit.y, _hit.z + hitNz * 0.12);
          if (inst && visible < MAX_INSTANCED_SHELLS) {
            const heavy = shell.round === 'heavy';
            const radius = heavy ? 1.55 : shell.round === 'piercing' ? 0.83 : 1;
            const length = heavy ? 2.25 : shell.round === 'piercing' ? 3.2 : 1.65;
            _shellMat.makeRotationY(Math.atan2(shell.dir.x, shell.dir.z));
            _shellMat.scale(_scale.set(radius, radius, length));
            _shellMat.setPosition(shell.from);
            inst.setMatrixAt(visible, _shellMat);
            visible++;
          }
          continue;
        }
        shell.life = 0;
        expired.push(shell.id);
        continue;
      }
      if (shell.life <= 0) {
        expired.push(shell.id);
        continue;
      }
      shell.from.copy(_next);
      if (inst && visible < MAX_INSTANCED_SHELLS) {
        const heavy = shell.round === 'heavy';
        const radius = heavy ? 1.55 : shell.round === 'piercing' ? 0.83 : 1;
        const length = heavy ? 2.25 : shell.round === 'piercing' ? 3.2 : 1.65;
        _shellMat.makeRotationY(Math.atan2(shell.dir.x, shell.dir.z));
        _shellMat.scale(_scale.set(radius, radius, length));
        _shellMat.setPosition(_next);
        inst.setMatrixAt(visible, _shellMat);
        visible++;
      }
    }
    if (expired.length) onExpire(expired);
    if (inst) {
      inst.count = visible;
      inst.instanceMatrix.needsUpdate = true;
    }
  });

  // Pooled shell geometry/material (#29953664 Lane 1) — identical params,
  // shared across every shell instead of minting per shot; never disposed.
  const shellGeo = pooledSphereGeometry(SHELL_RADIUS, SHELL_SPHERE_WIDTH_SEGMENTS, SHELL_SPHERE_HEIGHT_SEGMENTS);
  const shellMat = pooledStandardMaterial({ color: SHELL_COLOR, emissive: SHELL_EMISSIVE_COLOR, emissiveIntensity: SHELL_EMISSIVE_INTENSITY, roughness: SHELL_ROUGHNESS });
  return (
    <>
      <instancedMesh
        ref={(m: THREE.InstancedMesh | null) => { shellMeshRef.current = m; }}
        args={[shellGeo, shellMat, MAX_INSTANCED_SHELLS]}
        frustumCulled={false}
      />
      <CombatLight shellsRef={shellsRef} burstsRef={burstsRef} />
      <ImpactBurstPool burstsRef={burstsRef} />
    </>
  );
}

