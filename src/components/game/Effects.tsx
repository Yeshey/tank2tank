import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import {
  BURST_DEFAULT_COLOR,
  burstVisual,
  treadOpacity,
  treadPairPositions,
  treadStripQuaternion,
  TREAD_MARK_COLOR,
  TREAD_MARK_LENGTH,
  TREAD_MARK_OPACITY,
  TREAD_MARK_WIDTH,
  TREAD_MARK_Y,
  IMPACT_SPHERE_BASE_OPACITY, IMPACT_RING_BASE_OPACITY,
  IMPACT_SPHERE_RADIUS, IMPACT_SPHERE_WIDTH_SEGMENTS, IMPACT_SPHERE_HEIGHT_SEGMENTS,
  IMPACT_RING_INNER_RADIUS, IMPACT_RING_OUTER_RADIUS, IMPACT_RING_SEGMENTS,
  IMPACT_SPHERE_MIN_SCALE,
} from '../../constants';
import { pooledPlaneGeometry, pooledRingGeometry, pooledSphereGeometry } from '../../helpers/pooledGeometry';

/** Expanding ring + flash sphere at an impact point. Animates over
 *  IMPACT_BURST_LIFE_SECONDS (ring grows ease-out, sphere shrinks, both
 *  fade) and is REMOVED by the parent once its lifetime elapses — bursts
 *  used to be permanent litter (see Shells.pruneBursts usage). */
export function ImpactBurst({ position, color = BURST_DEFAULT_COLOR, bornAt }: { position: [number, number, number]; color?: string; bornAt: number }) {
  const sphereMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: IMPACT_SPHERE_BASE_OPACITY, depthWrite: false }),
    [color],
  );
  const ringMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: IMPACT_RING_BASE_OPACITY, depthWrite: false, side: THREE.DoubleSide }),
    [color],
  );
  // Geometries are process-lifetime pooled (#29953665 Lane 1 — the last
  // per-spawn minting twin of the tank/shell/wall slices): every hit burst
  // used to build + dispose a SphereGeometry and a RingGeometry, and every
  // tread mark (spawned continuously while driving) a PlaneGeometry.
  // Sharing one instance per parameter set is invisible (same params) and
  // the pool is never disposed. Materials stay PER-INSTANCE on purpose:
  // each burst/mark animates its own opacity in useFrame, so a shared
  // material would fade every live burst in lockstep.
  const sphereGeo = pooledSphereGeometry(IMPACT_SPHERE_RADIUS, IMPACT_SPHERE_WIDTH_SEGMENTS, IMPACT_SPHERE_HEIGHT_SEGMENTS);
  const ringGeo = pooledRingGeometry(IMPACT_RING_INNER_RADIUS, IMPACT_RING_OUTER_RADIUS, IMPACT_RING_SEGMENTS);
  // Materials are manual (not R3F-managed): dispose on unmount or every
  // expired burst leaks a GPU program instance. Geometries are POOLED and
  // process-lifetime — disposing them would corrupt every other live
  // burst sharing the instance (QA BUG-14 P3 class, pooled twin).
  useEffect(() => () => {
    sphereMat.dispose(); ringMat.dispose();
  }, [sphereMat, ringMat]);
  const sphereRef = useRef<THREE.Mesh>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const v = burstVisual(clock.elapsedTime - bornAt);
    if (sphereRef.current) {
      sphereRef.current.scale.setScalar(Math.max(IMPACT_SPHERE_MIN_SCALE, v.sphereScale));
    }
    if (ringRef.current) {
      ringRef.current.scale.setScalar(v.ringScale);
    }
    sphereMat.opacity = IMPACT_SPHERE_BASE_OPACITY * v.opacity;
    ringMat.opacity = IMPACT_RING_BASE_OPACITY * v.opacity;
  });
  return (
    <group position={position}>
      <mesh ref={sphereRef} material={sphereMat} geometry={sphereGeo} />
      <mesh ref={ringRef} material={ringMat} geometry={ringGeo} rotation={[-Math.PI / 2, 0, 0]} />
    </group>
  );
}

/** Faint tread-mark trail per docs/reference/arena-view.jpg: a PAIRED strip
 *  of decals, one under each tread (tank-relative lateral offsets), aligned
 *  along the hull heading at any yaw (treadStripQuaternion), fading out
 *  over TREAD_MARK_LIFE_SECONDS (treadOpacity) and pruned by the parent via
 *  pruneTreads. The old single centre dash used Euler [-π/2, 0, -yaw],
 *  which mirrored diagonal headings, spawned on a timer, and never faded. */
export function TreadMark({ position, yaw, bornAt }: { position: [number, number, number]; yaw: number; bornAt: number }) {
  const quat = useMemo(() => treadStripQuaternion(yaw), [yaw]);
  const [[lx, lz], [rx, rz]] = treadPairPositions(position[0], position[2], yaw);
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: TREAD_MARK_COLOR,
        transparent: true,
        opacity: TREAD_MARK_OPACITY,
        depthWrite: false,
      }),
    [],
  );
  const geo = pooledPlaneGeometry(TREAD_MARK_WIDTH, TREAD_MARK_LENGTH);
  // Material is per-instance (own fade clock); geometry is pooled above —
  // dispose only the material, never the shared plane.
  useEffect(() => () => { mat.dispose(); }, [mat]);
  useFrame(({ clock }) => {
    mat.opacity = treadOpacity(clock.elapsedTime - bornAt);
  });
  return (
    <>
      <mesh position={[lx, TREAD_MARK_Y, lz]} quaternion={quat} material={mat} geometry={geo} renderOrder={1} />
      <mesh position={[rx, TREAD_MARK_Y, rz]} quaternion={quat} material={mat} geometry={geo} renderOrder={1} />
    </>
  );
}
