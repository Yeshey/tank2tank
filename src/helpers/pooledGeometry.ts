import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * Process-lifetime pooled geometries/materials (#29953664 Lane 1 — TOP MISSION B).
 *
 * TankModel used to mint fresh geometry + material per mesh via drei/JSX:
 * 10 wheel discs + 10 hubs + hull + 2 treads + turret + barrel + bore per
 * tank, every mount (local tank + every remote + every respawn/remount).
 * Shells likewise allocated a sphere+material per shell. Walls were pooled
 * last slice (#29953663); this is the tank/shell twin — same rendered
 * parameters, shared instances.
 *
 * Intentionally NEVER disposed: these are app-lifetime singletons keyed by
 * their full construction parameters, so sharing them has no visual or
 * behavioural effect and re-creating them per unmount would defeat the
 * point. Disposal would also corrupt every other live mesh sharing the
 * instance (the exact bug class pooled resources must avoid).
 */
const geometryCache = new Map<string, THREE.BufferGeometry>();
const standardMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
const basicMaterialCache = new Map<string, THREE.MeshBasicMaterial>();

function pooled<T>(cache: Map<string, T>, key: string, make: () => T): T {
  const hit = cache.get(key);
  if (hit) return hit;
  const value = make();
  cache.set(key, value);
  // Diagnostic surface for the smoke E2E (same class as
  // __tank2tankWallInstances): counts must be >0 once a tank/shell renders.
  if (typeof window !== 'undefined') {
    const w = window as unknown as { __tank2tankPooledGeometries?: number; __tank2tankPooledMaterials?: number };
    w.__tank2tankPooledGeometries = geometryCache.size;
    w.__tank2tankPooledMaterials = standardMaterialCache.size + basicMaterialCache.size;
  }
  return value;
}

export function pooledRoundedBoxGeometry(width: number, height: number, depth: number, segments: number, radius: number): RoundedBoxGeometry {
  return pooled(geometryCache, `rb:${width},${height},${depth},${segments},${radius}`,
    () => new RoundedBoxGeometry(width, height, depth, segments, radius)) as RoundedBoxGeometry;
}

export function pooledCylinderGeometry(radiusTop: number, radiusBottom: number, height: number, radialSegments: number): THREE.CylinderGeometry {
  return pooled(geometryCache, `cy:${radiusTop},${radiusBottom},${height},${radialSegments}`,
    () => new THREE.CylinderGeometry(radiusTop, radiusBottom, height, radialSegments)) as THREE.CylinderGeometry;
}

export function pooledSphereGeometry(radius: number, widthSegments: number, heightSegments: number): THREE.SphereGeometry {
  return pooled(geometryCache, `sp:${radius},${widthSegments},${heightSegments}`,
    () => new THREE.SphereGeometry(radius, widthSegments, heightSegments)) as THREE.SphereGeometry;
}

export function pooledPlaneGeometry(width: number, height: number): THREE.PlaneGeometry {
  return pooled(geometryCache, `pl:${width},${height}`,
    () => new THREE.PlaneGeometry(width, height)) as THREE.PlaneGeometry;
}

export function pooledRingGeometry(innerRadius: number, outerRadius: number, segments: number): THREE.RingGeometry {
  return pooled(geometryCache, `rg:${innerRadius},${outerRadius},${segments}`,
    () => new THREE.RingGeometry(innerRadius, outerRadius, segments)) as THREE.RingGeometry;
}

export function pooledStandardMaterial(params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  const key = `std:${params.color}|${params.metalness}|${params.roughness}|${params.emissive}|${params.emissiveIntensity}`;
  return pooled(standardMaterialCache, key, () => new THREE.MeshStandardMaterial(params));
}

export function pooledBasicMaterial(params: THREE.MeshBasicMaterialParameters): THREE.MeshBasicMaterial {
  // Keyed by every behaviour-bearing field the pool's consumers pass, so
  // two materials differing only in transparency/blending never collide.
  // (Effects deliberately does NOT pool its burst/tread materials: each
  // instance animates its OWN opacity in useFrame.)
  const key = `bas:${params.color}|${params.transparent}|${params.opacity}|${params.depthWrite}|${params.side}`;
  return pooled(basicMaterialCache, key, () => new THREE.MeshBasicMaterial(params));
}

export function pooledGeometryCount(): number { return geometryCache.size; }
export function pooledMaterialCount(): number { return standardMaterialCache.size + basicMaterialCache.size; }
