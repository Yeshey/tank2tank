import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { WallBox } from '../../lib/maze';
import { pooledWallSlabGeometry, pooledStandardMaterial } from '../../helpers/pooledGeometry';
import {
  WALL_COLOR, WALL_METALNESS, WALL_ROUGHNESS, WALL_ENVMAP_INTENSITY, WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, WALL_BEVEL_SEGMENTS,
  wallCornerRadius, wallPresentationSize, wallGeometryBucketKey,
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
  // Pooled, process-lifetime (#29953665) — never disposed.
  const geometry = pooledWallSlabGeometry(presentationSize[0], presentationSize[1], presentationSize[2], radius, WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, WALL_BEVEL_SEGMENTS);
  return (
    <mesh geometry={geometry} position={[position[0], 0, position[2]]} castShadow receiveShadow>
      <meshStandardMaterial color={WALL_COLOR} metalness={WALL_METALNESS} roughness={WALL_ROUGHNESS} envMapIntensity={WALL_ENVMAP_INTENSITY} />
    </mesh>
  );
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
  const meshRefs = useRef<Map<string, THREE.InstancedMesh>>(new Map());
  const buckets = useMemo(() => {
    const byKey = new Map<string, { size: [number, number, number]; radius: number; positions: [number, number, number][] }>();
    for (const w of walls) {
      const p = wallPresentationSize(w.size);
      const radius = wallCornerRadius(p);
      const key = wallGeometryBucketKey(w.size);
      const b = byKey.get(key);
      if (b) b.positions.push([w.position[0], 0, w.position[2]]);
      else byKey.set(key, { size: p, radius, positions: [[w.position[0], 0, w.position[2]]] });
    }
    return [...byKey.entries()].map(([key, b]) => ({ key, ...b }));
  }, [walls]);
  // Material + per-bucket geometries are process-lifetime pooled
  // (#29953665): previously the memo disposed and rebuilt EVERY bucket
  // geometry whenever the bucket-key set changed — i.e. potentially on
  // every chunk stream-in — recreating identical slab geometry
  // buffers the pool already held. InstancedMesh args recompute from the
  // pooled instances per render; counts still come from the effect below.
  const material = pooledStandardMaterial({ color: WALL_COLOR, metalness: WALL_METALNESS, roughness: WALL_ROUGHNESS, envMapIntensity: WALL_ENVMAP_INTENSITY });
  const geometries = new Map(buckets.map((b) => [b.key, pooledWallSlabGeometry(b.size[0], b.size[1], b.size[2], b.radius, WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, WALL_BEVEL_SEGMENTS)]));
  // Write instance matrices once buckets (or their counts) change.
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
      {buckets.map((b) => (
        <instancedMesh
          key={b.key}
          ref={(mesh: THREE.InstancedMesh | null) => {
            if (mesh) meshRefs.current.set(b.key, mesh);
            else meshRefs.current.delete(b.key);
          }}
          args={[geometries.get(b.key), material, Math.max(1, b.positions.length)]}
          castShadow
          receiveShadow
          frustumCulled={false}
        />
      ))}
    </>
  );
}
