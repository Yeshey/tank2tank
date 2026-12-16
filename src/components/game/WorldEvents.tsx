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
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import { CELL, WALL_HEIGHT, getChunkWalls, getChunksAround } from '../../lib/maze';
import {
  STASH_CELLS, STASH_WALL_THICKNESS, stashContainsPoint, stashForChunk, type StashRoom,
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
const CRACK_COLORS = ['', '#6b7178', '#4c5258', '#22262b'];
const LOOT_CRATE_COLOR = '#c9973f';

/** One plain chamber slab (pooled flat-top geometry spanning
 *  y∈[0,h] like the sandbox pen walls, full-box fixed collider). */
function StashSlab({ x, z, axis, len }: { x: number; z: number; axis: 'x' | 'z'; len: number }) {
  const size: [number, number, number] = axis === 'x'
    ? [len, WALL_HEIGHT, STASH_WALL_THICKNESS]
    : [STASH_WALL_THICKNESS, WALL_HEIGHT, len];
  const p = wallPresentationSize(size);
  const geo = pooledWallSlabGeometry(p[0], p[1], p[2], wallCornerRadius(p), WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, WALL_BEVEL_SEGMENTS);
  const mat = pooledStandardMaterial({ color: WALL_COLOR, metalness: WALL_METALNESS, roughness: WALL_ROUGHNESS, envMapIntensity: WALL_ENVMAP_INTENSITY });
  return (
    <group>
      <mesh geometry={geo} material={mat} position={[x, 0, z]} castShadow receiveShadow />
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
  const mat = pooledStandardMaterial({ color: crack > 0 ? CRACK_COLORS[crack] : WEAK_WALL_COLOR, metalness: WALL_METALNESS, roughness: WALL_ROUGHNESS, envMapIntensity: WALL_ENVMAP_INTENSITY });
  const crackMat = pooledStandardMaterial({ color: '#15181c', roughness: 1 });
  const lines = useMemo(() => {
    if (crack === 0) return [] as { y: number; z: number; rz: number }[];
    const n = crack * 2;
    return Array.from({ length: n }, (_, i) => ({
      y: 0.5 + (i % 3) * 0.45,
      z: stash.weakWall.z + ((i + 0.5) / n - 0.5) * len * 0.7,
      rz: (i % 2 ? 1 : -1) * 0.5,
    }));
  }, [crack, len, stash.weakWall.z]);
  if (hpLeft <= 0) return null;
  return (
    <group>
      <mesh geometry={geo} material={mat} position={[stash.weakWall.x, 0, stash.weakWall.z]} castShadow receiveShadow />
      {lines.map((l, i) => (
        <mesh key={i} position={[stash.weakWall.x + STASH_WALL_THICKNESS / 2 + 0.03, l.y, l.z]} rotation={[0.35, 0, l.rz]} material={crackMat}>
          <boxGeometry args={[0.04, 0.9, 0.06]} />
        </mesh>
      ))}
      <RigidBody type="fixed" colliders={false} position={[stash.weakWall.x, WALL_HEIGHT / 2, stash.weakWall.z]}>
        <CuboidCollider args={[size[0] / 2, size[1] / 2, size[2] / 2]} />
      </RigidBody>
    </group>
  );
}

/** The sealed chamber: N/E/S plain slabs seal with the weak west
 *  wall; the gold crate sits at the centre until entered. */
function StashRoomView({ stash, weakHp, looted }: { stash: StashRoom; weakHp: number; looted: boolean }) {
  const t = STASH_WALL_THICKNESS;
  const span = STASH_CELLS * CELL;
  const len = span + t;
  const cx = stash.center.x;
  const cz = stash.center.z;
  return (
    <group>
      <StashSlab x={cx} z={stash.aabb.minZ} axis="x" len={len} />
      <StashSlab x={cx} z={stash.aabb.maxZ} axis="x" len={len} />
      <StashSlab x={stash.aabb.maxX} z={cz} axis="z" len={len} />
      <StashWeakWall stash={stash} hpLeft={weakHp} />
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
  /** per-weak-wall hp map (wall id -> hpLeft); absent = pristine */
  weakWallHp?: Record<string, number>;
  /** stash ids whose crate has been looted (crate hidden) */
  looted?: ReadonlySet<string>;
  /** fired (stream tick) when the tank enters a chamber — GameScene
   *  marks the crate looted + surfaces feedback */
  onStashEntered?: (stashId: string) => void;
}

function stashForChunkAround(x: number, z: number): StashRoom[] {
  const out: StashRoom[] = [];
  for (const [cx, cz] of getChunksAround(x, z, 1)) {
    const s = stashForChunk(cx, cz, undefined, getChunkWalls(cx, cz));
    if (s) out.push(s);
  }
  return out;
}

/** Streams stash rooms over the same 3x3 chunks MazeField draws
 *  (MazeField parity: 150ms poll, setState only on change). Chunk
 *  walls come from getChunkWalls — the identical lists MazeField
 *  collides with — so placement agrees with the rendered maze on
 *  every peer by construction. Entry detection runs on the same
 *  tick (pure AABB containment of the tank group position). */
export function WorldEvents({ tankRef, weakWallHp, looted, onStashEntered }: WorldEventsProps) {
  const [stashes, setStashes] = useState<StashRoom[]>(() => stashForChunkAround(0, 0));
  const enteredRef = useRef<string | null>(null);
  const cbRef = useRef(onStashEntered);
  cbRef.current = onStashEntered;

  useEffect(() => {
    const tick = () => {
      const g = tankRef.current?.group;
      if (!g) return;
      g.getWorldPosition(_eventPos);
      const p = _eventPos;
      const next = stashForChunkAround(p.x, p.z);
      let found: string | null = null;
      for (const s of next) {
        if (stashContainsPoint(s, p.x, p.z)) { found = s.id; break; }
      }
      if (found && found !== enteredRef.current) cbRef.current?.(found);
      enteredRef.current = found;
      setStashes((prev) =>
        prev.length === next.length && prev.every((s, i) => s.id === next[i].id) ? prev : next,
      );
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
          weakHp={weakWallHp?.[s.weakWall.id] ?? s.weakWallHp}
          looted={looted?.has(s.id) ?? false}
        />
      ))}
    </group>
  );
}
