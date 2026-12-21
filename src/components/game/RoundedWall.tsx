import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { WallBox } from '../../lib/maze';
import { pooledWallSlabGeometry, pooledStandardMaterial, pooledPlaneGeometry } from '../../helpers/pooledGeometry';
import {
  WALL_COLOR, WALL_METALNESS, WALL_ROUGHNESS, WALL_ENVMAP_INTENSITY, WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, WALL_BEVEL_SEGMENTS,
  WALL_PRESENTATION_SEGMENT_GAP,
  wallCornerRadius, wallPresentationSize, wallPresentationSegmentLengths, wallGeometryBucketKey,
} from '../../constants';

interface RoundedWallProps {
  position: [number, number, number];
  size: [number, number, number];
}

/** Flat-top upright studio maze slab (visual only; collider owned by
 *  MazeField). Renders at WALL_PRESENTATION_HEIGHT on the SAME ground
 *  footprint as a floor-based extruded slab (#29953670 Lane 1, reference
 *  remodel): pillowed vertical corners, perfectly flat top — NOT the old
 *  uniform RoundedBox whose every-edge rounding read as fat blobby bars.
 *  The slab geometry spans y∈[0,h], so it seats on the floor at y=0
 *  regardless of the caller's anchor height. Kept for the source guards +
 *  any single-wall consumer; the maze field pools walls through
 *  WallInstances below (#29953663, TOP MISSION B). */
export function RoundedWall({ position, size }: RoundedWallProps) {
  const presentationSize = wallPresentationSize(size);
  const radius = wallCornerRadius(presentationSize);
  // Segmented blocks (#29953725): long runs render as full-cell slabs with
  // shadow-seam gaps (presentation only; the full-run collider stays in
  // MazeField, so seams never open a corridor). Short walls render as
  // the single block they always were. Geometries pooled/process-lifetime.
  const horizontal = presentationSize[0] >= presentationSize[2];
  const runLen = horizontal ? presentationSize[0] : presentationSize[2];
  const segs = wallPresentationSegmentLengths(runLen);
  const geometries = segs.map((len) => pooledWallSlabGeometry(horizontal ? len : presentationSize[0], presentationSize[1], horizontal ? presentationSize[2] : len, radius, WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, WALL_BEVEL_SEGMENTS));
  let cursor = -runLen / 2;
  return (
    <>
      {segs.map((len, i) => {
        const off = cursor + len / 2;
        cursor += len + WALL_PRESENTATION_SEGMENT_GAP;
        return (
          <mesh key={i} geometry={geometries[i]} position={horizontal ? [position[0] + off, 0, position[2]] : [position[0], 0, position[2] + off]} castShadow receiveShadow>
            <meshStandardMaterial color={WALL_COLOR} metalness={WALL_METALNESS} roughness={WALL_ROUGHNESS} vertexColors envMapIntensity={WALL_ENVMAP_INTENSITY} />
          </mesh>
        );
      })}
    </>
  );
}

/** Smallest power of two >= n (1 for n<=1). Stable InstancedMesh
 *  capacities: chunk crossings / wall breaks that stay within the same
 *  power-of-two bucket never remount the mesh or reallocate buffers. */
function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

let contactShadowMaterial: THREE.ShaderMaterial | null = null;
/** Lazy module-level singleton contact-shadow material: constructing it
 *  once (and never disposing/replacing it) means the GLSL program is
 *  never recompiled when walls.length changes. Same shaders/settings
 *  as the former inline <shaderMaterial />. */
function getContactShadowMaterial(): THREE.ShaderMaterial {
  if (!contactShadowMaterial) {
    contactShadowMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: `
            varying vec2 offset;
            varying vec2 halfSize;
            void main() {
              vec2 size = vec2(instanceMatrix[0].x, instanceMatrix[2].z);
              offset = position.xy * size;
              halfSize = size * .5 - 1.;
              gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position.x, 0., position.y, 1.);
            }
          `,
      fragmentShader: `
            varying vec2 offset;
            varying vec2 halfSize;
            void main() {
              vec2 d = abs(offset) - halfSize + .16;
              float r = max(0., length(max(d, 0.)) - .16);
              gl_FragColor = vec4(.17, .24, .33, .28 * exp(-4.6 * r));
            }
          `,
    });
  }
  return contactShadowMaterial;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);

/** Pooled instanced renderer for the visible maze (#29953663, TOP MISSION B):
 *  one shared material + one flat-top slab geometry per distinct rendered
 *  size bucket (`wallGeometryBucketKey`, WALL_PRESENTATION_HEIGHT inside),
 *  drawn as a single InstancedMesh
 *  per bucket instead of minting geometry per wall segment every time
 *  chunks stream in/out. Colliders stay in MazeField's RigidBodies
 *  (unchanged) — and note the visual is NOT parented to those bodies:
 *  instances are floor-based (slab spans y∈[0,h]) seated at y=0 in world
 *  space, exactly like the grounded RoundedWall above. Walls never move
 *  within a chunk, so the matrices are written once per walls-array
 *  change — zero per-frame work. Same material, cast+receive shadows. */
export function WallInstances({ walls }: { walls: WallBox[] }) {
  const contacts = useRef<THREE.InstancedMesh>(null);
  const meshRefs = useRef<Map<string, THREE.InstancedMesh>>(new Map());
  const buckets = useMemo(() => {
    const byKey = new Map<string, { size: [number, number, number]; radius: number; positions: [number, number, number][] }>();
    for (const w of walls) {
      const p = wallPresentationSize(w.size);
      // Segmented blocks (#29953725 Lane 1, TOP MISSION A): split the long
      // axis into full-cell slabs (fine shadow seams) so endless merged runs
      // read as the reference's short slabs, never as one endless bar.
      // Presentation only — colliders/radar keep the full generator box,
      // so a seam never opens a corridor (gap << tank width).
      const horizontal = p[0] >= p[2];
      const runLen = horizontal ? p[0] : p[2];
      const segs = wallPresentationSegmentLengths(runLen);
      let cursor = -runLen / 2;
      for (const len of segs) {
        const off = cursor + len / 2;
        cursor += len + WALL_PRESENTATION_SEGMENT_GAP;
        const segSize: [number, number, number] = horizontal ? [len, p[1], p[2]] : [p[0], p[1], len];
        const segRadius = wallCornerRadius(segSize);
        // Bucket key derives from the SEGMENT size (not the full run), so
        // equal-length blocks from different runs share one pool entry.
        const key = wallGeometryBucketKey(segSize);
        const pos: [number, number, number] = horizontal
          ? [w.position[0] + off, 0, w.position[2]]
          : [w.position[0], 0, w.position[2] + off];
        const b = byKey.get(key);
        if (b) b.positions.push(pos);
        else byKey.set(key, { size: segSize, radius: segRadius, positions: [pos] });
      }
    }
    return [...byKey.entries()].map(([key, b]) => ({ key, ...b }));
  }, [walls]);
  // Material + per-bucket geometries are process-lifetime pooled
  // (#29953665): previously the memo disposed and rebuilt EVERY bucket
  // geometry whenever the bucket-key set changed — i.e. potentially on
  // every chunk stream-in — recreating identical slab geometry
  // buffers the pool already held. InstancedMesh args recompute from the
  // pooled instances per render; counts still come from the effect below.
  const material = pooledStandardMaterial({ color: WALL_COLOR, metalness: WALL_METALNESS, roughness: WALL_ROUGHNESS, vertexColors: true, envMapIntensity: WALL_ENVMAP_INTENSITY });
  const geometries = new Map(buckets.map((b) => [b.key, pooledWallSlabGeometry(b.size[0], b.size[1], b.size[2], b.radius, WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, WALL_BEVEL_SEGMENTS)]));
  const contactCapacity = Math.max(256, nextPow2(walls.length));
  // Contact shadows soften the base of each slab without a screen-space
  // occlusion pass. All footprints share one ground-aligned draw.
  useEffect(() => {
    const mesh = contacts.current;
    if (!mesh) return;
    const n = Math.min(walls.length, contactCapacity);
    for (let i = 0; i < n; i++) {
      const wall = walls[i];
      _m.makeScale(wall.size[0] + 2, 1, wall.size[2] + 2);
      _m.setPosition(wall.position[0], 0.008, wall.position[2]);
      mesh.setMatrixAt(i, _m);
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [walls, contactCapacity]);
  useEffect(() => {
    for (const b of buckets) {
      const mesh = meshRefs.current.get(b.key);
      if (!mesh) continue;
      b.positions.forEach((pos, i) => {
        _v.set(pos[0], pos[1], pos[2]);
        _m.compose(_v, _q, _s);
        mesh.setMatrixAt(i, _m);
      });
      mesh.count = b.positions.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
    // Diagnostic surface for the smoke E2E: instance count must equal the
    // wall count (no dropped/overdrawn instances) at any streamed position.
    (window as unknown as { __tank2tankWallInstances?: number }).__tank2tankWallInstances =
      buckets.reduce((n, b) => n + b.positions.length, 0);
  }, [buckets]);
  return (
    <>
      <instancedMesh ref={contacts} args={[pooledPlaneGeometry(1, 1), getContactShadowMaterial(), contactCapacity]} frustumCulled={false} renderOrder={1} />
      {buckets.map((b) => (
        <instancedMesh
          key={b.key}
          ref={(mesh: THREE.InstancedMesh | null) => {
            if (mesh) meshRefs.current.set(b.key, mesh);
            else meshRefs.current.delete(b.key);
          }}
          args={[geometries.get(b.key), material, Math.max(32, nextPow2(b.positions.length))]}
          castShadow
          receiveShadow
          frustumCulled={false}
        />
      ))}
    </>
  );
}
