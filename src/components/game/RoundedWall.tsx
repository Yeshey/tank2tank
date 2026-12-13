import { RoundedBox } from '@react-three/drei';
import { WALL_COLOR } from '../../constants';

interface RoundedWallProps {
  position: [number, number, number];
  size: [number, number, number];
}

/** Thick rounded studio maze wall (visual only; collider owned by MazeField). */
export function RoundedWall({ position, size }: RoundedWallProps) {
  const radius = Math.min(0.32, size[0] / 4, size[2] / 4, size[1] / 2);
  return (
    <RoundedBox args={size} radius={radius} smoothness={3} position={position} castShadow receiveShadow>
      <meshStandardMaterial color={WALL_COLOR} metalness={0.05} roughness={0.85} />
    </RoundedBox>
  );
}
