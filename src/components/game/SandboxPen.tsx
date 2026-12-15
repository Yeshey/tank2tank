// Sandbox pen (human 2026-12-15 ~16:35 CET, 0a2 slice 2, Lane 1):
// while the join gate is locked the player drives/fires inside a
// sealed pen of destructible walls around spawn instead of being
// frozen behind the overlay. Pure geometry/economy lives in
// constants.ts (sandboxWalls/sandboxCrackLevel/sandboxGunDamage…);
// this component renders the standing walls (pooled slab geometry,
// crack overlay by quartile) + their Rapier colliders, and reports
// wall state up so GameScene can route shell impacts. Destroyed
// walls render nothing and have no collider — the breakout gap.
import { useMemo } from 'react';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import {
  SANDBOX_WALL_THICKNESS, WALL_COLOR, WALL_METALNESS, WALL_ROUGHNESS,
  WALL_ENVMAP_INTENSITY, WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE,
  WALL_BEVEL_SEGMENTS, wallCornerRadius, wallPresentationSize,
  sandboxCrackLevel, sandboxWalls, type SandboxWallDef,
} from '../../constants';
import { pooledWallSlabGeometry, pooledStandardMaterial } from '../../helpers/pooledGeometry';
import { WALL_HEIGHT } from '../../lib/maze';

export interface SandboxWallState {
  id: string;
  hpLeft: number;
  hpMax: number;
  destroyed: boolean;
}

interface SandboxPenProps {
  /** per-wall hp map (id -> hpLeft); absent = pristine */
  wallHp?: Record<string, number>;
  /** true when the pen has dissolved (gate ready): render nothing */
  dissolved?: boolean;
}

// Crack overlay colour per quartile (0 pristine = no overlay).
const CRACK_COLORS = ['', '#6b7178', '#4c5258', '#22262b'];

/** One standing pen/ext wall: pooled flat-top slab + fixed collider.
 *  The slab geometry spans y∈[0,h] (MazeField convention), so it sits
 *  at y=0; the collider centres at WALL_HEIGHT/2 like maze walls. */
export function SandboxWall({ def, crack }: { def: SandboxWallDef; crack: number }) {
  const size: [number, number, number] = def.axis === 'x'
    ? [def.len, WALL_HEIGHT, SANDBOX_WALL_THICKNESS]
    : [SANDBOX_WALL_THICKNESS, WALL_HEIGHT, def.len];
  const p = wallPresentationSize(size);
  const radius = wallCornerRadius(p);
  const geo = pooledWallSlabGeometry(p[0], p[1], p[2], radius, WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, WALL_BEVEL_SEGMENTS);
  const mat = pooledStandardMaterial({ color: crack > 0 ? CRACK_COLORS[crack] : WALL_COLOR, metalness: WALL_METALNESS, roughness: WALL_ROUGHNESS, envMapIntensity: WALL_ENVMAP_INTENSITY });
  // Crack lines: a few thin dark boxes proud of the inner face, count
  // grows with the quartile (cheap, pooled — no texture churn).
  const crackLines = useMemo(() => {
    if (crack === 0) return [] as { x: number; y: number; z: number; ry: number }[];
    const n = crack * 2;
    const out: { x: number; y: number; z: number; ry: number }[] = [];
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n - 0.5;
      const along = t * def.len * 0.7;
      const y = 0.5 + (i % 3) * 0.45;
      out.push(def.axis === 'x'
        ? { x: def.x + along, y, z: def.z + SANDBOX_WALL_THICKNESS / 2 + 0.03, ry: (i % 2 ? 1 : -1) * 0.5 }
        : { x: def.x + SANDBOX_WALL_THICKNESS / 2 + 0.03, y, z: def.z + along, ry: (i % 2 ? 1 : -1) * 0.5 });
    }
    return out;
  }, [crack, def]);
  const crackGeo = pooledStandardMaterial({ color: '#15181c', roughness: 1 });
  return (
    <group>
      <mesh geometry={geo} material={mat} position={[def.x, 0, def.z]} castShadow receiveShadow />
      {crackLines.map((c, i) => (
        <mesh key={i} position={[c.x, c.y, c.z]} rotation={[0, c.ry, 0.35]} material={crackGeo}>
          <boxGeometry args={[0.06, 0.9, 0.04]} />
        </mesh>
      ))}
      <RigidBody type="fixed" colliders={false} position={[def.x, WALL_HEIGHT / 2, def.z]}>
        <CuboidCollider args={[size[0] / 2, size[1] / 2, size[2] / 2]} />
      </RigidBody>
    </group>
  );
}

export function SandboxPen({ wallHp, dissolved = false }: SandboxPenProps) {
  const walls = useMemo(() => sandboxWalls(), []);
  if (dissolved) return null;
  return (
    <group>
      {walls.map((w) => {
        const hpLeft = wallHp?.[w.id] ?? w.hp;
        if (hpLeft <= 0) return null; // destroyed: gap (breakout)
        return <SandboxWall key={w.id} def={w} crack={sandboxCrackLevel(hpLeft, w.hp)} />;
      })}
    </group>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function sandboxWallBoxes(wallHp: Record<string, number> | undefined, dissolved: boolean) {
  if (dissolved) return [] as { id: string; minX: number; maxX: number; minZ: number; maxZ: number }[];
  return sandboxWalls()
    .filter((w) => (wallHp?.[w.id] ?? w.hp) > 0)
    .map((w) => (w.axis === 'x'
      ? { id: w.id, minX: w.x - w.len / 2, maxX: w.x + w.len / 2, minZ: w.z - SANDBOX_WALL_THICKNESS / 2, maxZ: w.z + SANDBOX_WALL_THICKNESS / 2 }
      : { id: w.id, minX: w.x - SANDBOX_WALL_THICKNESS / 2, maxX: w.x + SANDBOX_WALL_THICKNESS / 2, minZ: w.z - w.len / 2, maxZ: w.z + w.len / 2 }));
}

export type { SandboxWallDef };
