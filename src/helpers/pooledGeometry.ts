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

/** Flat-top upright wall slab (#29953670 Lane 1, reference remodel): a
 *  rounded-rect FOOTPRINT (radius = the wall corner radius, pillowed
 *  vertical corners only) extruded straight up to `height` — no bevel, so
 *  the top face stays perfectly FLAT like the reference slabs instead of
 *  the uniform RoundedBox's blobby every-edge rounding. Floor-based:
 *  geometry spans y ∈ [0, height], so instance matrices seat it at y=0
 *  (MazeField presets each wall RigidBody at the generator-box centre;
 *  the visual is NOT centred on it). ExtrudeGeometry builds in XY and
 *  extrudes along +Z, so we rotateX(-90°) to stand it Y-up with the
 *  footprint in XZ (shape Y → world -Z... footprint symmetric, so the
 *  sign is invisible). Degenerate (zero-size) footprints fall back to a
 *  plain BoxGeometry — same sharp-fallback policy as wallCornerRadius.
 *  Pooled/process-lifetime like every entry here; never disposed. */
export function pooledWallSlabGeometry(width: number, height: number, depth: number, radius: number, curveSegments = 4): THREE.BufferGeometry {
  return pooled(geometryCache, `ws:${width},${height},${depth},${radius},${curveSegments}`, () => {
    const w = Number.isFinite(width) && width > 0 ? width : 0;
    const d = Number.isFinite(depth) && depth > 0 ? depth : 0;
    const h = Number.isFinite(height) && height > 0 ? height : 0;
    if (w === 0 || d === 0 || h === 0) {
      const box = new THREE.BoxGeometry(Math.max(w, 0.01), Math.max(h, 0.01), Math.max(d, 0.01));
      box.translate(0, Math.max(h, 0.01) / 2, 0);
      return box;
    }
    const r = Math.min(Math.max(radius, 0), w / 2, d / 2);
    const hw = w / 2;
    const hd = d / 2;
    const s = new THREE.Shape();
    s.moveTo(-hw + r, -hd);
    s.lineTo(hw - r, -hd);
    s.absarc(hw - r, -hd + r, r, -Math.PI / 2, 0, false);
    s.lineTo(hw, hd - r);
    s.absarc(hw - r, hd - r, r, 0, Math.PI / 2, false);
    s.lineTo(-hw + r, hd);
    s.absarc(-hw + r, hd - r, r, Math.PI / 2, Math.PI, false);
    s.lineTo(-hw, -hd + r);
    s.absarc(-hw + r, -hd + r, r, Math.PI, Math.PI * 1.5, false);
    const geo = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments });
    geo.rotateX(-Math.PI / 2); // extrusion +Z → +Y; shape plane → XZ ground
    geo.computeVertexNormals();
    return geo;
  }) as THREE.BufferGeometry;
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
