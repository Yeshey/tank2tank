import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import { getChunkWalls, getChunksAround, type WallBox } from '../../lib/maze';
import { MAZE_STREAM_CHECK_INTERVAL_MS } from '../../constants';
import { RoundedWall } from './RoundedWall';
import type { TankRef } from './Tank';

interface MazeFieldProps {
  tankRef: React.RefObject<TankRef | null>;
  onWallsChange?: (walls: WallBox[]) => void;
}

const Field = memo(function Field({ walls }: { walls: WallBox[] }) {
  return (
    <>
      {walls.map((w) => (
        <RigidBody key={w.id} type="fixed" colliders={false} position={w.position}>
          <RoundedWall position={[0, 0, 0]} size={w.size} />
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
export function MazeField({ tankRef, onWallsChange }: MazeFieldProps) {
  const [chunkKeys, setChunkKeys] = useState<string[]>(() => getChunksAround(0, 0, 1).map(([x, z]) => `${x},${z}`));
  const cbRef = useRef(onWallsChange);
  cbRef.current = onWallsChange;

  const { keys, walls, wallBoxes } = useMemo(() => {
    const ws: WallBox[] = [];
    for (const k of chunkKeys) {
      const [x, z] = k.split(',').map(Number);
      ws.push(...getChunkWalls(x, z));
    }
    return { keys: chunkKeys, walls: ws, wallBoxes: ws };
  }, [chunkKeys]);

  useEffect(() => {
    cbRef.current?.(wallBoxes);
  }, [wallBoxes]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const g = tankRef.current?.group;
      if (!g) return;
      const p = new THREE.Vector3();
      g.getWorldPosition(p);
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
