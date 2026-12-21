import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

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

export function pooledSphereGeometry(radius: number, widthSegments: number, heightSegments: number, thetaLength: number = Math.PI): THREE.SphereGeometry {
  return pooled(geometryCache, `sp:${radius},${widthSegments},${heightSegments},${thetaLength}`,
    () => new THREE.SphereGeometry(radius, widthSegments, heightSegments, 0, Math.PI * 2, 0, thetaLength)) as THREE.SphereGeometry;
}

export function pooledPlaneGeometry(width: number, height: number): THREE.PlaneGeometry {
  return pooled(geometryCache, `pl:${width},${height}`,
    () => new THREE.PlaneGeometry(width, height)) as THREE.PlaneGeometry;
}

export function pooledRingGeometry(innerRadius: number, outerRadius: number, segments: number): THREE.RingGeometry {
  return pooled(geometryCache, `rg:${innerRadius},${outerRadius},${segments}`,
    () => new THREE.RingGeometry(innerRadius, outerRadius, segments)) as THREE.RingGeometry;
}

/** Flat-top upright wall slab (#29953670 Lane 1, reference remodel;
 *  bullnose follow-up): a rounded-rect FOOTPRINT (radius = the wall corner
 *  radius — chunky bullnose vertical corners like the reference slabs)
 *  extruded up to `height` with a SMALL top/bottom bevel (WALL_BEVEL_*),
 *  so the top face stays FLAT (reading paler than the sides from the sun)
 *  inside a softened rim — NOT the old uniform RoundedBox's blobby
 *  every-edge rounding. Floor-based: geometry spans y ∈ [0, height], so
 *  instance matrices seat it at y=0 (MazeField presets each wall RigidBody
 *  at the generator-box centre; the visual is NOT centred on it).
 *  ExtrudeGeometry builds in XY and extrudes along +Z, so we rotateX(-90°)
 *  to stand it Y-up with the footprint in XZ (shape Y → world -Z...
 *  footprint symmetric, so the sign is invisible).
 *
 *  Footprint/height compensation (verified against the pinned three.js
 *  ExtrudeGeometry): with a bevel, three expands the contour outward by
 *  bevelSize and extends z by bevelThickness at BOTH ends (z from
 *  −bevelThickness to depth+bevelThickness). To keep the rendered wall on
 *  the EXACT requested footprint/height — shells stop at the visible wall
 *  face and the radar honest — the shape is inset by bevelSize on every
 *  side (its corner radius shrinks by the same amount, so the bevelled
 *  silhouette lands back on the requested rounded rect), depth is reduced
 *  by 2×bevelThickness, and the solid is translated +bevelThickness in z
 *  before standing it up. The bevel amount is clamped so degenerate thin
 *  walls keep a positive core (falls back to a sharp slab, then a box).
 *  Degenerate (zero-size) footprints fall back to a plain BoxGeometry —
 *  same sharp-fallback policy as wallCornerRadius. Pooled/process-lifetime
 *  like every entry here; never disposed. */
export function pooledWallSlabGeometry(width: number, height: number, depth: number, radius: number, curveSegments = 6, bevelSize = 0, bevelSegments = 3): THREE.BufferGeometry {
  return pooled(geometryCache, `ws:${width},${height},${depth},${radius},${curveSegments},${bevelSize},${bevelSegments}`, () => {
    const w = Number.isFinite(width) && width > 0 ? width : 0;
    const d = Number.isFinite(depth) && depth > 0 ? depth : 0;
    const h = Number.isFinite(height) && height > 0 ? height : 0;
    if (w === 0 || d === 0 || h === 0) {
      const box = new THREE.BoxGeometry(Math.max(w, 0.01), Math.max(h, 0.01), Math.max(d, 0.01));
      box.translate(0, Math.max(h, 0.01) / 2, 0);
      return box;
    }
    const safeBevel = Number.isFinite(bevelSize) && bevelSize > 0 ? bevelSize : 0;
    // Keep a positive core: the bevel cannot eat the whole footprint or
    // height. Thin/degenerate walls degrade to a sharp slab (bevel 0).
    const bev = Math.min(safeBevel, Math.min(w, d, h) / 4);
    const core = bev > 0 && h - 2 * bev > 0 ? bev : 0;
    const rOuter = Math.min(Math.max(radius, 0), w / 2, d / 2);
    const r = Math.max(0, rOuter - core);
    const hw = w / 2 - core;
    const hd = d / 2 - core;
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
    const geo = core > 0
      ? new THREE.ExtrudeGeometry(s, { depth: h - 2 * core, bevelEnabled: true, bevelThickness: core, bevelSize: core, bevelSegments, curveSegments })
      : new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments });
    if (core > 0) geo.translate(0, 0, core); // bevel extends z to −core…depth+core → now 0…h
    geo.rotateX(-Math.PI / 2); // extrusion +Z → +Y; shape plane → XZ ground
    // Cool indirect light at the foot of the wall, white at the bevel.
    // Baked per pooled vertex, independent of chunk count.
    const positions = geo.getAttribute('position');
    const shades = new Float32Array(positions.count * 3);
    for (let i = 0; i < positions.count; i++) {
      const t = Math.max(0, Math.min(1, positions.getY(i) / h));
      shades[3 * i] = 0.62 + 0.54 * t;
      shades[3 * i + 1] = 0.73 + 0.44 * t;
      shades[3 * i + 2] = 0.87 + 0.35 * t;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(shades, 3));
    geo.computeVertexNormals();
    return geo;
  }) as THREE.BufferGeometry;
}

/** Continuous track loop (#29953728 Lane 1, human directive 2026-12-15
 *  ~13:45 CET): ONE charcoal band per tank side forming a closed
 *  stadium/rounded-rectangle loop around the running gear — flat bottom
 *  run on the ground, arcs wrapping the front/rear corner wheels, top
 *  run tucked under the hull — instead of the old flat tread POD box
 *  behind the discs. Built as an extruded stadium RING (outer stadium
 *  minus inner stadium hole, halfStraight = corner-wheel centre offset,
 *  bandWidth = radial band width; bandWidth >= outerRadius yields the
 *  solid stadium the backing panel uses). Shape XY (x=tank Z, y=tank Y)
 *  extruded along +Z, then centred and rotateY(90deg) so the extrusion
 *  runs along tank X (sign-symmetric footprint, arc direction invisible).
 *  Pooled/process-lifetime like every entry here; never disposed. */
export function pooledTrackLoopGeometry(halfStraight: number, outerRadius: number, bandWidth: number, thickness: number, curveSegments = 12): THREE.BufferGeometry {
  return pooled(geometryCache, `tl:${halfStraight},${outerRadius},${bandWidth},${thickness},${curveSegments}`, () => {
    const a = Number.isFinite(halfStraight) && halfStraight > 0 ? halfStraight : 0;
    const rOut = Number.isFinite(outerRadius) && outerRadius > 0 ? outerRadius : 0.01;
    const thick = Number.isFinite(thickness) && thickness > 0 ? thickness : 0.01;
    const bw = Number.isFinite(bandWidth) && bandWidth > 0 ? bandWidth : 0;
    const rIn = rOut - bw;
    const stadium = <T extends THREE.Shape | THREE.Path>(target: T, r: number): T => {
      target.moveTo(-a, -r);
      target.lineTo(a, -r);
      target.absarc(a, 0, r, -Math.PI / 2, Math.PI / 2, false);
      target.lineTo(-a, r);
      target.absarc(-a, 0, r, Math.PI / 2, Math.PI * 1.5, false);
      target.closePath();
      return target;
    };
    const shape = stadium(new THREE.Shape(), rOut);
    if (rIn > 0.001) shape.holes.push(stadium(new THREE.Path(), rIn) as THREE.Path);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false, curveSegments });
    geo.translate(0, 0, -thick / 2); // extrusion centred on the band centreline
    geo.rotateY(Math.PI / 2); // shape X -> tank -Z (symmetric), shape Y -> tank Y, extrusion -> tank X
    geo.computeVertexNormals();
    return geo;
  }) as THREE.BufferGeometry;
}

export interface MergePart {
  geo: THREE.BufferGeometry;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
}

/** Rigid same-material part assembly merged ONCE per app lifetime
 *  (TankModel draw-call reduction): every tank shares the same merged
 *  hull/track/turret/barrel/static-wheel geometry instead of re-issuing
 *  ~45 separate WebGL draw calls per tank. Each part is cloned (the
 *  pooled source geometries are never mutated), converted to
 *  non-indexed so indexed + non-indexed parts can merge, stripped to
 *  the attributes shared by ALL parts (`position` + `normal` — e.g.
 *  `uv` is dropped when any part lacks it, which would otherwise make
 *  `mergeGeometries` fail), baked through its compose matrix, and
 *  merged. The merged result is pooled under `mg:<key>` like every
 *  entry here; the temporary clones are CPU-only (never rendered or
 *  uploaded) and are simply dropped for GC. Throws on an empty part
 *  list or a failed merge so attribute mismatches fail loudly in
 *  tests instead of surfacing as a missing mesh at runtime. */
export function pooledMergedGeometry(key: string, parts: () => readonly MergePart[]): THREE.BufferGeometry {
  return pooled(geometryCache, 'mg:' + key, () => {
    const list = parts();
    if (list.length === 0) {
      throw new Error(`pooledMergedGeometry(${key}): no parts to merge`);
    }
    // Attributes present on EVERY part (position + normal in practice);
    // anything else (uv, color, ...) is stripped per-clone below so the
    // merge inputs are attribute-identical.
    let shared: string[] | null = null;
    for (const part of list) {
      const names = Object.keys(part.geo.attributes);
      shared = shared === null ? names : shared.filter((n) => names.includes(n));
    }
    const wanted = ['position', 'normal'].filter((n) => shared !== null && shared.includes(n));
    const baked: THREE.BufferGeometry[] = [];
    for (const part of list) {
      const geo = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
      for (const name of Object.keys(geo.attributes)) {
        if (!wanted.includes(name)) geo.deleteAttribute(name);
      }
      const p = part.position ?? [0, 0, 0];
      const r = part.rotation ?? [0, 0, 0];
      const s = part.scale ?? [1, 1, 1];
      const mat = new THREE.Matrix4().compose(
        new THREE.Vector3(p[0], p[1], p[2]),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2])),
        new THREE.Vector3(s[0], s[1], s[2]),
      );
      geo.applyMatrix4(mat);
      baked.push(geo);
    }
    const merged = mergeGeometries(baked, false) as THREE.BufferGeometry | null;
    if (!merged) {
      throw new Error(`pooledMergedGeometry(${key}): mergeGeometries returned null (attribute mismatch across ${baked.length} parts)`);
    }
    return merged;
  });
}

export function pooledStandardMaterial(params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  const key = `std:${params.color}|${params.metalness}|${params.roughness}|${params.envMapIntensity}|${params.emissive}|${params.emissiveIntensity}|${params.vertexColors}`;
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
