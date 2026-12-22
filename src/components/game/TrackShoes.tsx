import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { InstancedMesh, Matrix4 } from 'three';
import { BODY_WIDTH, TRACK_BAND_THICKNESS, TRACK_BAND_WIDTH, TREAD_CENTER_INSET, WHEEL_CORNER_RADIUS, WHEEL_RADIUS, WHEEL_Y_OFFSET, WHEEL_ZS } from '../../constants';

const half = WHEEL_ZS[4];
const radius = WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH;
const halfLoop = 2 * half + Math.PI * radius;
const count = 32;

// One draw for both continuous belts. The lower run travels backwards
// relative to the chassis, so the shoe in contact stays planted.
export function TrackShoes({ motion }: { motion: { current: { wheelAngleLeft: number; wheelAngleRight: number } } }) {
  const mesh = useRef<InstancedMesh>(null);
  const matrix = useMemo(() => new Matrix4(), []);
  const last = useRef([NaN, NaN]);
  useFrame(() => {
    const m = mesh.current;
    if (!m) return;
    for (let side = 0; side < 2; side++) {
      const phase = (side ? motion.current.wheelAngleRight : motion.current.wheelAngleLeft) * WHEEL_RADIUS / 0.76;
      if (last.current[side] === phase) continue;
      last.current[side] = phase;
      const x = (side ? 1 : -1) * (BODY_WIDTH / 2 + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET);
      for (let i = 0; i < count; i++) {
        const d = (i * 2 * halfLoop / count + phase % (2 * halfLoop) + 2 * halfLoop) % (2 * halfLoop);
        const sign = d < halfLoop ? 1 : -1;
        const u = d % halfLoop;
        const angle = Math.max(0, u - 2 * half) / radius;
        const z = u < 2 * half ? u - half : half + radius * Math.sin(angle);
        matrix.makeRotationX(-angle);
        matrix.setPosition(x, WHEEL_Y_OFFSET - sign * radius * Math.cos(angle), sign * z);
        m.setMatrixAt(side * count + i, matrix);
      }
      m.instanceMatrix.needsUpdate = true;
    }
  });
  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, count * 2]} scale={[1, 0.63, 0.76]} position={[0, -0.12, 0]} frustumCulled={false}>
      <boxGeometry args={[TRACK_BAND_THICKNESS + 0.035, 0.065, 0.135]} />
      <meshStandardMaterial color="#48515c" roughness={0.85} />
    </instancedMesh>
  );
}
