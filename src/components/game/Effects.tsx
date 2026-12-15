import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import {
  BURST_DEFAULT_COLOR,
  burstVisual,
  treadOpacity,
  treadPairPositions,
  treadStripQuaternion,
  treadAlphaStep,
  TREAD_MARK_COLOR,
  TREAD_MARK_LENGTH,
  TREAD_MARK_OPACITY,
  TREAD_MARK_WIDTH,
  TREAD_MARK_Y,
  TREAD_MARK_MAX,
  IMPACT_SPHERE_BASE_OPACITY, IMPACT_RING_BASE_OPACITY,
  IMPACT_SPHERE_RADIUS, IMPACT_SPHERE_WIDTH_SEGMENTS, IMPACT_SPHERE_HEIGHT_SEGMENTS,
  IMPACT_RING_INNER_RADIUS, IMPACT_RING_OUTER_RADIUS, IMPACT_RING_SEGMENTS,
  IMPACT_SPHERE_MIN_SCALE,
  type BurstVisualResult,
} from '../../constants';
import { pooledPlaneGeometry, pooledRingGeometry, pooledSphereGeometry, pooledBasicMaterial } from '../../helpers/pooledGeometry';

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
    const v = burstVisual(clock.elapsedTime - bornAt, undefined, _burstOut);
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
 *  which mirrored diagonal headings, spawned on a timer, and never faded.
 *
 *  #29953678 Lane 1 (TOP MISSION B tail): the trail is now ONE pooled
 *  InstancedMesh (2×TREAD_MARK_MAX strips, 1 draw call) instead of up to
 *  220 React pairs × (plane + own material + useFrame) = 440 draw calls
 *  while driving. Per-instance alpha rides an `aFade` instanced attribute
 *  written in-place every frame from the SAME pure `treadOpacity` curve
 *  (via `treadAlphaStep`); matrices are composed only on drop/prune
 *  (tread identity changes), never per frame. Track state lives in a ref
 *  inside GameScene (positions are numbers, no Vector3 minting); this
 *  component owns only the mesh + ONE useFrame fade driver. The old
 *  per-pair `TreadMark` component is retained for source guards/tests
 *  but the live trail renders through `TreadTrail`. */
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

export interface TreadStripRecord {
  id: number;
  x: number;
  z: number;
  yaw: number;
  bornAt: number;
}

const _treadM = new THREE.Matrix4();
const _treadQ = new THREE.Quaternion();
const _treadP = new THREE.Vector3();
const _treadS = new THREE.Vector3(1, 1, 1);
const _burstOut: BurstVisualResult = { t: 0, opacity: 0, ringScale: 0, sphereScale: 0 };

/** Pooled instanced tread trail (#29953678): one InstancedMesh of
 *  2×TREAD_MARK_MAX strips sharing ONE pooled material (per-instance alpha
 *  via `aFade` attribute patched by `treadAlphaStep` through the pure
 *  `treadOpacity` curve) + ONE useFrame fade driver. `strips` is the
 *  GameScene ref-owned record list (already pruned by `pruneTreads` at
 *  the parent when identity changes); matrices are rewritten only when
 *  the strip-id signature changes (drop/prune), alphas every frame
 *  in-place. Zero allocations on the 60Hz path: module temps only. */
export function TreadTrail({ strips }: { strips: readonly TreadStripRecord[] }) {
  const meshRef = useRef<THREE.InstancedMesh>(null!);
  const count = TREAD_MARK_MAX * 2;
  const geo = useMemo(() => {
    const g = pooledPlaneGeometry(TREAD_MARK_WIDTH, TREAD_MARK_LENGTH).clone();
    g.setAttribute('aFade', new THREE.InstancedBufferAttribute(new Float32Array(count), 1));
    return g;
  }, [count]);
  const mat = useMemo(() => {
    const m = pooledBasicMaterial({ color: TREAD_MARK_COLOR, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    m.onBeforeCompile = (shader) => {
      shader.vertexShader = 'attribute float aFade;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n\tvFade = aFade;',
      );
      shader.fragmentShader = 'varying float vFade;\n' + shader.fragmentShader.replace(
        'void main() {',
        'void main() {\n\tdiffuseColor.a *= vFade;',
      );
    };
    return m;
  }, []);
  const sig = strips.map((s) => s.id).join(',');
  const sigRef = useRef('');
  useFrame(({ clock }) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const fadeAttr = geo.getAttribute('aFade') as THREE.InstancedBufferAttribute | undefined;
    const arr = fadeAttr?.array as Float32Array | undefined;
    if (!arr) return;
    if (sigRef.current !== sig) {
      sigRef.current = sig;
      let n = 0;
      for (const s of strips) {
        const [[lx, lz], [rx, rz]] = treadPairPositions(s.x, s.z, s.yaw);
        treadStripQuaternion(s.yaw, _treadQ);
        _treadP.set(lx, TREAD_MARK_Y, lz);
        _treadM.compose(_treadP, _treadQ, _treadS);
        mesh.setMatrixAt(n, _treadM);
        treadAlphaStep(arr, n, clock.elapsedTime - s.bornAt);
        n++;
        _treadP.set(rx, TREAD_MARK_Y, rz);
        _treadM.compose(_treadP, _treadQ, _treadS);
        mesh.setMatrixAt(n, _treadM);
        treadAlphaStep(arr, n, clock.elapsedTime - s.bornAt);
        n++;
        if (n >= count) break;
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      fadeAttr!.needsUpdate = true;
      mesh.computeBoundingSphere();
    } else {
      let n = 0;
      for (const s of strips) {
        treadAlphaStep(arr, n, clock.elapsedTime - s.bornAt);
        n++;
        treadAlphaStep(arr, n, clock.elapsedTime - s.bornAt);
        n++;
        if (n >= count) break;
      }
      fadeAttr!.needsUpdate = true;
    }
  });
  return (
    <instancedMesh
      ref={meshRef}
      args={[geo, mat, count]}
      frustumCulled={false}
      renderOrder={1}
      castShadow={false}
      receiveShadow={false}
    />
  );
}
