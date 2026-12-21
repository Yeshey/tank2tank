import { Fractures } from './Fractures';
// Sealed stash room renderer (Lane 14 `world-events` slice 1,
// #29956563). Placement/economy live in src/lib/worldEvents.ts
// (pure, seeded); this component streams the same 3x3 chunks as
// MazeField and draws the chamber ring for any stash chunk among
// them: three plain slabs (N/E/S — pooled geometry + fixed
// colliders, the SandboxWall shape) plus the west WEAK wall, which
// cracks by quartile as its hp drops, vanishes at 0 (the entry gap),
// and reads slightly warmer/darker than the plain slabs so it is
// findable. The loot crate inside hides once the local tank enters
// the chamber (pure containment, polled on the stream tick — no
// 60Hz React churn).
//
// Damage plumbing is GameScene's (shell hits on the weak wall's id
// route through the same earliest-t sweep as sandbox pen walls);
// this component only renders state it is handed down.
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import { CELL, WALL_HEIGHT } from '../../lib/maze';
import {
  STASH_CELLS, STASH_SIDE_WALL_HP, STASH_WALL_THICKNESS, stashContainsPoint, stashesAround, type StashRoom,
} from '../../lib/worldEvents';
import {
  WALL_COLOR, WALL_METALNESS, WALL_ROUGHNESS, WALL_ENVMAP_INTENSITY,
  WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, WALL_BEVEL_SEGMENTS,
  wallCornerRadius, wallPresentationSize, sandboxCrackLevel, MAZE_STREAM_CHECK_INTERVAL_MS,
} from '../../constants';
import { pooledWallSlabGeometry, pooledStandardMaterial } from '../../helpers/pooledGeometry';
import type { TankRef } from './Tank';

const _eventPos = new THREE.Vector3();

/** Weak-wall tint: a touch warmer/darker than the maze slabs so the
 *  blastable wall reads at overview distance (still in the
 *  reference's grey family — not a neon marker). */
const WEAK_WALL_COLOR = '#8f8a80';
const LOOT_CRATE_COLOR = '#c9973f';

/** One plain chamber slab (pooled flat-top geometry spanning
 *  y∈[0,h] like the sandbox pen walls, full-box fixed collider).
 *  Like the weak wall it cracks as it takes shell damage and
 *  vanishes (mesh AND collider) once its hp hits 0 — every chamber
 *  wall is breakable, not just the entry wall. */
function StashSlab({ x, z, axis, len, hpLeft, hpMax }: { x: number; z: number; axis: 'x' | 'z'; len: number; hpLeft: number; hpMax: number }) {
  const size: [number, number, number] = axis === 'x'
    ? [len, WALL_HEIGHT, STASH_WALL_THICKNESS]
    : [STASH_WALL_THICKNESS, WALL_HEIGHT, len];
  const p = wallPresentationSize(size);
  const geo = pooledWallSlabGeometry(p[0], p[1], p[2], wallCornerRadius(p), WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, WALL_BEVEL_SEGMENTS);
  const mat = pooledStandardMaterial({ color: WALL_COLOR, metalness: WALL_METALNESS, roughness: WALL_ROUGHNESS, vertexColors: true, envMapIntensity: WALL_ENVMAP_INTENSITY });
  if (hpLeft <= 0) return null;
  const crack = sandboxCrackLevel(hpLeft, hpMax);
  return (
    <group>
      <mesh geometry={geo} material={mat} position={[x, 0, z]} castShadow receiveShadow />
      {crack > 0 && <Fractures x={x} z={z} width={p[0]} depth={p[2]} severity={crack / 3} />}
      <RigidBody type="fixed" colliders={false} position={[x, WALL_HEIGHT / 2, z]}>
        <CuboidCollider args={[size[0] / 2, size[1] / 2, size[2] / 2]} />
      </RigidBody>
    </group>
  );
}

/** The blastable west wall: warmer tint + crack lines by quartile,
 *  gone entirely once opened (hp <= 0 — the entry gap). */
function StashWeakWall({ stash, hpLeft }: { stash: StashRoom; hpLeft: number }) {
  const crack = sandboxCrackLevel(hpLeft, stash.weakWallHp);
  const len = stash.aabb.maxZ - stash.aabb.minZ + STASH_WALL_THICKNESS;
  const size: [number, number, number] = [STASH_WALL_THICKNESS, WALL_HEIGHT, len];
  const p = wallPresentationSize(size);
  const geo = pooledWallSlabGeometry(p[0], p[1], p[2], wallCornerRadius(p), WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, WALL_BEVEL_SEGMENTS);
  const mat = pooledStandardMaterial({ color: WEAK_WALL_COLOR, metalness: WALL_METALNESS, roughness: WALL_ROUGHNESS, vertexColors: true, envMapIntensity: WALL_ENVMAP_INTENSITY });
  if (hpLeft <= 0) return null;
  return (
    <group>
      <mesh geometry={geo} material={mat} position={[stash.weakWall.x, 0, stash.weakWall.z]} castShadow receiveShadow />
      {crack > 0 && <Fractures x={stash.weakWall.x} z={stash.weakWall.z} width={p[0]} depth={p[2]} severity={crack / 3} />}
      <RigidBody type="fixed" colliders={false} position={[stash.weakWall.x, WALL_HEIGHT / 2, stash.weakWall.z]}>
        <CuboidCollider args={[size[0] / 2, size[1] / 2, size[2] / 2]} />
      </RigidBody>
    </group>
  );
}

/** The sealed chamber: N/E/S plain slabs seal with the weak west
 *  wall; the gold crate sits at the centre until entered. All four
 *  walls read their hp from the shared wall-hp map (absent = the
 *  wall's pristine budget) so damage cracks/vanishes any of them. */
function StashRoomView({ stash, wallHp, looted }: { stash: StashRoom; wallHp?: Readonly<Record<string, number>>; looted: boolean }) {
  const t = STASH_WALL_THICKNESS;
  const span = STASH_CELLS * CELL;
  const len = span + t;
  const cx = stash.center.x;
  const cz = stash.center.z;
  const [chunkX, chunkZ] = stash.chunk;
  return (
    <group>
      <StashSlab x={cx} z={stash.aabb.minZ} axis="x" len={len} hpLeft={wallHp?.[`stash-n:${chunkX},${chunkZ}`] ?? STASH_SIDE_WALL_HP} hpMax={STASH_SIDE_WALL_HP} />
      <StashSlab x={cx} z={stash.aabb.maxZ} axis="x" len={len} hpLeft={wallHp?.[`stash-s:${chunkX},${chunkZ}`] ?? STASH_SIDE_WALL_HP} hpMax={STASH_SIDE_WALL_HP} />
      <StashSlab x={stash.aabb.maxX} z={cz} axis="z" len={len} hpLeft={wallHp?.[`stash-e:${chunkX},${chunkZ}`] ?? STASH_SIDE_WALL_HP} hpMax={STASH_SIDE_WALL_HP} />
      <StashWeakWall stash={stash} hpLeft={wallHp?.[stash.weakWall.id] ?? stash.weakWallHp} />
      {!looted && (
        <mesh position={[cx, 0.55, cz]} castShadow receiveShadow>
          <boxGeometry args={[1.6, 1.1, 1.6]} />
          <meshStandardMaterial color={LOOT_CRATE_COLOR} roughness={0.7} metalness={0.1} />
        </mesh>
      )}
    </group>
  );
}

interface WorldEventsProps {
  /** player tank ref — drives chunk streaming + the looted poll */
  tankRef: React.RefObject<TankRef | null>;
  /** per-stash-wall hp map (wall id -> hpLeft) covering ALL chamber
   *  walls (weak + N/S/E side walls); absent = pristine */
  weakWallHp?: Record<string, number>;
  /** stash ids whose crate has been looted (crate hidden) */
  looted?: ReadonlySet<string>;
  /** fired (stream tick) when the tank enters a chamber — GameScene
   *  marks the crate looted + surfaces feedback */
  onStashEntered?: (stashId: string) => void;
  /** fired (stream tick) when the streamed stash list changes —
   *  GameScene mirrors it so shell collision boxes always cover the
   *  exact rooms being rendered (no second polling interval). */
  onStashesChange?: (stashes: StashRoom[]) => void;
}

/** Streams stash rooms over the same 3x3 chunks MazeField draws
 *  (MazeField parity: 150ms poll, setState only on change). Chunk
 *  walls come from getChunkWalls — the identical lists MazeField
 *  collides with — so placement agrees with the rendered maze on
 *  every peer by construction. Entry detection runs on the same
 *  tick (pure AABB containment of the tank group position). */
export function WorldEvents({ tankRef, weakWallHp, looted, onStashEntered, onStashesChange }: WorldEventsProps) {
  const [stashes, setStashes] = useState<StashRoom[]>(() => stashesAround(0, 0));
  const enteredRef = useRef<string | null>(null);
  const streamedRef = useRef<StashRoom[]>(stashes);
  const cbRef = useRef(onStashEntered);
  cbRef.current = onStashEntered;
  const stashesCbRef = useRef(onStashesChange);
  stashesCbRef.current = onStashesChange;

  useEffect(() => {
    const tick = () => {
      const g = tankRef.current?.group;
      if (!g) return;
      g.getWorldPosition(_eventPos);
      const p = _eventPos;
      const next = stashesAround(p.x, p.z);
      let found: string | null = null;
      for (const s of next) {
        if (stashContainsPoint(s, p.x, p.z)) { found = s.id; break; }
      }
      if (found && found !== enteredRef.current) cbRef.current?.(found);
      enteredRef.current = found;
      const prev = streamedRef.current;
      if (prev.length !== next.length || prev.some((s, i) => s.id !== next[i].id)) {
        streamedRef.current = next;
        setStashes(next);
        stashesCbRef.current?.(next);
      }
    };
    tick();
    const id = window.setInterval(tick, MAZE_STREAM_CHECK_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [tankRef]);

  return (
    <group>
      {stashes.map((s) => (
        <StashRoomView
          key={s.id}
          stash={s}
          wallHp={weakWallHp}
          looted={looted?.has(s.id) ?? false}
        />
      ))}
    </group>
  );
}
