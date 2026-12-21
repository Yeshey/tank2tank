import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import {
  BURST_DEFAULT_COLOR,
  BURST_TANK_COLOR,
  BURST_WALL_COLOR,
  burstAlphaStep,
  burstVisual,
  treadOpacity,
  treadPairPositions,
  treadStripQuaternion,
  treadAlphaStep,
  IMPACT_BURST_LIFE_SECONDS,
  IMPACT_BURST_MAX,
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

/** Per-instance fade for the pooled instanced FX (QA BUG-37, P1): injects
 *  an `aFade` instanced attribute through a name-matched varying.
 *
 *  The original patch (47339ad) assigned `vFade = aFade;` in a vertex
 *  shader that never declared the varying, and wrote
 *  `diffuseColor.a *= vFade;` as the first line of `void main()` — BEFORE
 *  three.js declares `vec4 diffuseColor` (in meshbasic_frag's main, after
 *  `#include <clipping_planes_fragment>`). Both errors are hard
 *  WebGLProgram compile failures: the tread trail and the burst pool
 *  NEVER COMPILED (no tread marks ever rendered), and every E2E masked
 *  them behind the `/WebGL/` error filter. Fix, per the upstream
 *  `onBeforeCompile` idiom:
 *   1. declare `varying float vFade;` in BOTH shaders (vertex gets
 *      `attribute float aFade;` too, written by the value in `begin_vertex`);
 *   2. multiply AFTER `#include <color_fragment>` — `diffuseColor` exists
 *      by then and vertex colours (if any) have already been applied;
 *   3. give the material a `customProgramCacheKey` — the default cache key
 *      hashes `onBeforeCompile.toString()` and three.js dedups programs
 *      by key, so an unkeyed patched material shares its program slot
 *      with the UNPATCHED pool twin (and vice versa) depending on mount
 *      order. The key makes the patched slot distinct and stable.
 *
 *  These materials are deliberately NOT pool-served via
 *  `pooledBasicMaterial`: `onBeforeCompile` is assigned after the pool
 *  returns the shared instance, so the last mounted consumer's patch
 *  would mutate the material every other (unpatched) consumer renders
 *  with — the latent collision the missing cache key compounded. Fresh
 *  material per consumer (trail = 1, burst pool = 4) is invisible.
 *  Disposal stays with the USE sites' existing owners (the trail/burst
 *  geometries are pooled and never disposed; the materials are
 *  app-lifetime singletons like every other pooled resource — the pool
 *  never grows past these four). */
const FADE_VERTEX_DECL = 'attribute float aFade;\nvarying float vFade;\n';
const FADE_FRAGMENT_DECL = 'varying float vFade;\n';
const FADE_PROGRAM_CACHE_KEY = 'tank2tank-instanced-fade-v1';
// eslint-disable-next-line react-refresh/only-export-components -- exported for the BUG-37 behavioural unit test (constants.test.ts runs the patch on a probe material); the file's components stay the default surface
export function applyInstanceFade(material: THREE.MeshBasicMaterial): THREE.MeshBasicMaterial {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = FADE_VERTEX_DECL + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n\tvFade = aFade;',
    );
    shader.fragmentShader = FADE_FRAGMENT_DECL + shader.fragmentShader.replace(
      '#include <color_fragment>',
      '#include <color_fragment>\n\tdiffuseColor.a *= vFade;',
    );
  };
  material.customProgramCacheKey = () => FADE_PROGRAM_CACHE_KEY;
  return material;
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
  const mat = useMemo(
    () => applyInstanceFade(new THREE.MeshBasicMaterial({ color: TREAD_MARK_COLOR, transparent: true, depthWrite: false, side: THREE.DoubleSide })),
    [],
  );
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

/** One impact burst record (plain numbers; ref-owned pool in Shells —
 *  #29953679 Lane 1, TOP MISSION B tail). The old `Burst.at: Vector3`
 *  forced a `_hit.clone()` + a React `setBursts` per hit AND per expiry
 *  prune, and each live burst mounted TWO meshes with TWO own
 *  materials + TWO useFrame drivers while shells flew. Colour is the
 *  wall-amber / tank-red class string already resolved by the caller. */
export interface BurstRecord {
  energy?: number;
  dx?: number;
  dz?: number;
  id: number;
  x: number;
  y: number;
  z: number;
  color: string;
  bornAt: number;
}

const _burstM = new THREE.Matrix4();
const _burstQ = new THREE.Quaternion();
const _burstP = new THREE.Vector3();
const _burstS = new THREE.Vector3();
const _ringQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));

function burstFadeMaterial(color: string): THREE.MeshBasicMaterial {
  return applyInstanceFade(new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
}

/** Pooled instanced impact bursts (#29953679): up to IMPACT_BURST_MAX
 *  bursts as per-colour-class InstancedMeshes (flash spheres + flat
 *  rings) — 2 draw calls per class (wall-amber / tank-red), one shared
 *  fade material per class — replacing up to 16 React `ImpactBurst`
 *  components (2 own materials + 2 useFrames each) with zero setState
 *  per hit or expiry (the pool is ref-owned in Shells). Per-instance
 *  alpha rides an `aFade` instanced attribute from the SAME pure
 *  `burstVisual` curve (via `burstAlphaStep`, scaled by each layer's
 *  base opacity); instance scales come from the same curve, so
 *  sphere-shrinks/ring-expands reads identically — and a burst lands
 *  ONLY in its colour-class mesh (class = its resolved colour string;
 *  unknown classes fall back to the tank-red mesh, matching the old
 *  BURST_DEFAULT_COLOR default only in that a defaulted burst was
 *  never produced by the live Shells path). Matrices are rewritten
 *  every frame for the ≤16 live bursts (transforms are frame-time
 *  data here, unlike the static tread strips) with module temps only
 *  — zero allocations on the 60Hz path. `bursts` is the ref-owned pool
 *  list (already pruned/capped by `pruneBursts` at the caller).
 *  The retained single-pair `ImpactBurst` above stays for source
 *  guards; the live field never mounts it. Colliders/physics/wire
 *  untouched. */
export function ImpactBurstPool({ burstsRef }: { burstsRef: { current: readonly BurstRecord[] } }) {
  const meshRefs = useRef(new Map<string, THREE.InstancedMesh>());
  const count = IMPACT_BURST_MAX;
  // Every draw starts at instance zero. Give simultaneous wall and tank
  // hits independent fade buffers so a new hit cannot revive an old one.
  const geometry = useMemo(() => {
    const pool = new Map<string, THREE.BufferGeometry>();
    for (const color of [BURST_TANK_COLOR, BURST_WALL_COLOR]) {
      const sphere = pooledSphereGeometry(IMPACT_SPHERE_RADIUS, IMPACT_SPHERE_WIDTH_SEGMENTS, IMPACT_SPHERE_HEIGHT_SEGMENTS).clone();
      const ring = pooledRingGeometry(IMPACT_RING_INNER_RADIUS, IMPACT_RING_OUTER_RADIUS, IMPACT_RING_SEGMENTS).clone();
      for (const g of [sphere, ring]) g.setAttribute('aFade', new THREE.InstancedBufferAttribute(new Float32Array(count), 1));
      pool.set(`s:${color}`, sphere);
      pool.set(`r:${color}`, ring);
    }
    return pool;
  }, [count]);
  // One shared fade material per (layer, colour class): sphere/ring
  // layers carry different base opacities, so they never share.
  const sphereMats = useMemo(
    () => new Map([BURST_TANK_COLOR, BURST_WALL_COLOR].map((c) => [c, burstFadeMaterial(c)])),
    [],
  );
  const ringMats = useMemo(
    () => new Map([BURST_TANK_COLOR, BURST_WALL_COLOR].map((c) => [c, burstFadeMaterial(c)])),
    [],
  );
  useEffect(() => () => {
    for (const g of geometry.values()) g.dispose();
    for (const mat of sphereMats.values()) mat.dispose();
    for (const mat of ringMats.values()) mat.dispose();
  }, [geometry, sphereMats, ringMats]);
  const perClass = useMemo(() => new Map<string, number>(), []);
  useFrame(({ clock }) => {
    perClass.clear();
    let total = 0;
    for (const b of burstsRef.current) {
      const cls = b.color === BURST_WALL_COLOR ? BURST_WALL_COLOR : BURST_TANK_COLOR;
      const i = perClass.get(cls) ?? 0;
      if (i >= count) continue;
      perClass.set(cls, i + 1);
      total++;
      const age = clock.elapsedTime - b.bornAt;
      const v = burstVisual(age, undefined, _burstOut);
      _burstP.set(b.x, b.y, b.z);
      const sm = meshRefs.current.get(`s:${cls}`);
      if (sm) {
        _burstS.setScalar(Math.max(IMPACT_SPHERE_MIN_SCALE, v.sphereScale * (b.energy ?? 1)));
        _burstM.compose(_burstP, _burstQ, _burstS);
        sm.setMatrixAt(i, _burstM);
        const arr = (sm.geometry.getAttribute('aFade') as THREE.InstancedBufferAttribute | undefined)?.array as Float32Array | undefined;
        if (arr) burstAlphaStep(arr, i, age, IMPACT_SPHERE_BASE_OPACITY, IMPACT_BURST_LIFE_SECONDS);
      }
      const rm = meshRefs.current.get(`r:${cls}`);
      if (rm) {
        _burstS.setScalar(v.ringScale * (b.energy ?? 1));
        _burstM.compose(_burstP, _ringQ, _burstS);
        rm.setMatrixAt(i, _burstM);
        const arr = (rm.geometry.getAttribute('aFade') as THREE.InstancedBufferAttribute | undefined)?.array as Float32Array | undefined;
        if (arr) burstAlphaStep(arr, i, age, IMPACT_RING_BASE_OPACITY, IMPACT_BURST_LIFE_SECONDS);
      }
    }
    for (const [key, mesh] of meshRefs.current) {
      const cls = key.slice(2);
      mesh.count = perClass.get(cls) ?? 0;
      if (mesh.count === 0) continue;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.geometry.getAttribute('aFade').needsUpdate = true;
    }
    // Diagnostic surface for the smoke E2E (same class as the tread/wall
    // surfaces): live burst count must track the pool, never exceed MAX.
    if (typeof window !== 'undefined') {
      (window as unknown as { __tank2tankBurstInstances?: number }).__tank2tankBurstInstances = total;
    }
  });
  return (
    <>
      {[...sphereMats.entries()].map(([color, mat]) => (
        <instancedMesh
          key={`s:${color}`}
          ref={(mesh: THREE.InstancedMesh | null) => {
            if (mesh) meshRefs.current.set(`s:${color}`, mesh);
            else meshRefs.current.delete(`s:${color}`);
          }}
          args={[geometry.get(`s:${color}`), mat, count]}
          frustumCulled={false}
          renderOrder={2}
          castShadow={false}
          receiveShadow={false}
        />
      ))}
      {[...ringMats.entries()].map(([color, mat]) => (
        <instancedMesh
          key={`r:${color}`}
          ref={(mesh: THREE.InstancedMesh | null) => {
            if (mesh) meshRefs.current.set(`r:${color}`, mesh);
            else meshRefs.current.delete(`r:${color}`);
          }}
          args={[geometry.get(`r:${color}`), mat, count]}
          frustumCulled={false}
          renderOrder={2}
          castShadow={false}
          receiveShadow={false}
        />
      ))}
    </>
  );
}
