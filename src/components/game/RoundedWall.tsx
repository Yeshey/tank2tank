import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { WallBox } from '../../lib/maze';
import {
  WALL_COLOR, WALL_METALNESS, WALL_ROUGHNESS, WALL_SMOOTHNESS, WALL_PRESENTATION_HEIGHT,
  wallCornerRadius, wallPresentationSize, wallGeometryBucketKey,
} from '../../constants';

interface RoundedWallProps {
  position: [number, number, number];
  size: [number, number, number];
}

/** Thick rounded studio maze wall (visual only; collider owned by MazeField).
 *  Renders at WALL_PRESENTATION_HEIGHT on the SAME ground footprint, seated
 *  on the floor (centre y = h/2 relative to the caller's position anchor,
 *  which MazeField places at WALL_HEIGHT/2 — so the visual drops by
 *  (PRESENTATION - generator)/2 to stay grounded). Kept for the source
 *  guards + any single-wall consumer; the maze field itself pools walls
 *  through WallInstances below (#29953663, TOP MISSION B). */
export function RoundedWall({ position, size }: RoundedWallProps) {
  const presentationSize = wallPresentationSize(size);
  const radius = wallCornerRadius(presentationSize);
  const groundedY = position[1] - (size[1] - WALL_PRESENTATION_HEIGHT) / 2;
  const geometry = useMemo(
    () => new RoundedBoxGeometry(presentationSize[0], presentationSize[1], presentationSize[2], WALL_SMOOTHNESS, radius),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [presentationSize[0], presentationSize[1], presentationSize[2], radius],
  );
  useEffect(() => () => { geometry.dispose(); }, [geometry]);
  return (
    <mesh geometry={geometry} position={[position[0], groundedY, position[2]]} castShadow receiveShadow>
      <meshStandardMaterial color={WALL_COLOR} metalness={WALL_METALNESS} roughness={WALL_ROUGHNESS} />
    </mesh>
  );
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);

/** Pooled instanced renderer for the visible maze (#29953663, TOP MISSION B):
 *  one shared material + one RoundedBoxGeometry per distinct rendered size
 *  bucket (`wallGeometryBucketKey`), drawn as a single InstancedMesh per
 *  bucket instead of a fresh drei RoundedBox (geometry AND material) per
 *  wall segment every time chunks stream in/out. Colliders stay in
 *  MazeField's RigidBodies (unchanged); instances sit at the same grounded
 *  transform RoundedWall computed (y = WALL_PRESENTATION_HEIGHT/2, since
 *  Field anchors position [0,0,0] inside a RigidBody at w.position with
 *  y = generator WALL_HEIGHT/2). Walls never move within a chunk, so the
 *  matrices are written once per walls-array change — zero per-frame work.
 *  Behaviour-preserving re-render must keep the same look: same geometry
 *  parameters (radius/smoothness from the single-sourced constants), same
 *  material, cast+receive shadows. */
export function WallInstances({ walls }: { walls: WallBox[] }) {
  const meshRefs = useRef<Map<string, THREE.InstancedMesh>>(new Map());
  const buckets = useMemo(() => {
    const byKey = new Map<string, { size: [number, number, number]; radius: number; positions: [number, number, number][] }>();
    for (const w of walls) {
      const p = wallPresentationSize(w.size);
      const radius = wallCornerRadius(p);
      const key = wallGeometryBucketKey(w.size);
      const groundedY = WALL_PRESENTATION_HEIGHT / 2;
      const b = byKey.get(key);
      if (b) b.positions.push([w.position[0], groundedY, w.position[2]]);
      else byKey.set(key, { size: p, radius, positions: [[w.position[0], groundedY, w.position[2]]] });
    }
    return [...byKey.entries()].map(([key, b]) => ({ key, ...b }));
  }, [walls]);
  const material = useMemo(
    () => new THREE.MeshStandardMaterial({ color: WALL_COLOR, metalness: WALL_METALNESS, roughness: WALL_ROUGHNESS }),
    [],
  );
  useEffect(() => () => { material.dispose(); }, [material]);
  // Geometries are pooled per bucket and disposed when the bucket set changes.
  const geometries = useMemo(
    () => new Map(buckets.map((b) => [b.key, new RoundedBoxGeometry(b.size[0], b.size[1], b.size[2], WALL_SMOOTHNESS, b.radius)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [buckets.map((b) => b.key).join('|')],
  );
  useEffect(() => () => { geometries.forEach((g) => g.dispose()); }, [geometries]);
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
