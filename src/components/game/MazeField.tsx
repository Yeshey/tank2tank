import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import { getChunkWalls, getChunksAround, type WallBox } from '../../lib/maze';
import { isValidStreamPos } from '../../lib/physicsGuards';
import { MAZE_STREAM_CHECK_INTERVAL_MS } from '../../constants';
import { WallInstances } from './RoundedWall';
import type { TankRef } from './Tank';

const _streamPos = new THREE.Vector3(); // reused by the 150ms stream check (#29953669: no per-tick alloc)

interface MazeFieldProps {
  tankRef: React.RefObject<TankRef | null>;
  onWallsChange?: (walls: WallBox[]) => void;
  /** Destroyed arena wall ids (destructible walls, 2026-12-16): filtered
   *  from render, colliders, and the reported shell/radar boxes. */
  destroyedIds?: ReadonlySet<string>;
}

const Field = memo(function Field({ walls }: { walls: WallBox[] }) {
  return (
    <>
      {/* Visuals pooled into instanced meshes (#29953663 TOP MISSION B):
          one geometry/material per size bucket instead of a fresh
          RoundedBox per segment on every chunk stream. Colliders below
          are unchanged (full generator box, honest blocking). */}
      <WallInstances walls={walls} />
      {walls.map((w) => (
        <RigidBody key={w.id} type="fixed" colliders={false} position={w.position}>
          {/* Rounded corners shrink the visual; full box collider keeps the
              maze honest (walls visibly block). */}
          <CuboidCollider args={[w.size[0] / 2, w.size[1] / 2, w.size[2] / 2]} />
        </RigidBody>
      ))}
    </>
  );
});

/** Streams deterministic chunks around the player (3x3 blocks), diffing by
 *  chunk key so unchanged chunks never remount. Reports visible walls upward
 *  for shells + radar. */
export function MazeField({ tankRef, onWallsChange, destroyedIds }: MazeFieldProps) {
  const [chunkKeys, setChunkKeys] = useState<string[]>(() => getChunksAround(0, 0, 1).map(([x, z]) => `${x},${z}`));
  const cbRef = useRef(onWallsChange);
  cbRef.current = onWallsChange;

  const { keys, walls, wallBoxes } = useMemo(() => {
    const ws: WallBox[] = [];
    for (const k of chunkKeys) {
      const [x, z] = k.split(',').map(Number);
      ws.push(...getChunkWalls(x, z));
    }
    const alive = destroyedIds && destroyedIds.size
      ? ws.filter((w) => !destroyedIds.has(w.id))
      : ws;
    return { keys: chunkKeys, walls: alive, wallBoxes: alive };
  }, [chunkKeys, destroyedIds]);

  useEffect(() => {
    cbRef.current?.(wallBoxes);
  }, [wallBoxes]);

  useEffect(() => {
    const id = window.setInterval(() => {
      // Prefer the authoritative Rapier body translation (the group
      // matrixWorld can lag a respawn teleport); reject parked
      // (y < -10) or non-finite poses so a parked dead tank NEVER
      // unmounts the live arena walls by streaming bogus chunks.
      const g = tankRef.current?.group;
      const rbPos = tankRef.current?.rigidBody?.translation() ?? null;
      let p: { x: number; y: number; z: number } | null = null;
      if (rbPos && isValidStreamPos(rbPos.x, rbPos.y, rbPos.z)) {
        p = rbPos;
      } else if (g) {
        g.getWorldPosition(_streamPos);
        if (isValidStreamPos(_streamPos.x, _streamPos.y, _streamPos.z)) p = _streamPos;
      }
      if (!p) return;
      const next = getChunksAround(p.x, p.z, 1).map(([x, z]) => `${x},${z}`);
      setChunkKeys((prev) =>
        prev.length === next.length && prev.every((k, i) => k === next[i]) ? prev : next,
      );
    }, MAZE_STREAM_CHECK_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [tankRef]);

  void keys;
  return <Field walls={walls} />;
}
