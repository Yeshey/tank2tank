import { RoundedBox } from '@react-three/drei';
import { WALL_COLOR, WALL_METALNESS, WALL_ROUGHNESS, WALL_SMOOTHNESS, WALL_PRESENTATION_HEIGHT, wallCornerRadius, wallPresentationSize } from '../../constants';

interface RoundedWallProps {
  position: [number, number, number];
  size: [number, number, number];
}

/** Thick rounded studio maze wall (visual only; collider owned by MazeField).
 *  Renders at WALL_PRESENTATION_HEIGHT (QA P3 @002970d: reference walls are
 *  chunky waist-high blocks, ours read as low kerbs at the generator's 2.2u)
 *  on the SAME ground footprint, seated on the floor (centre y = h/2 relative
 *  to the caller's position anchor, which MazeField places at WALL_HEIGHT/2 —
 *  so the visual drops by (PRESENTATION - generator)/2 to stay grounded).
 *  The collider in MazeField keeps the generator box: honest blocking,
 *  identical footprint, shells stop at the visible edge. */
export function RoundedWall({ position, size }: RoundedWallProps) {
  const presentationSize = wallPresentationSize(size);
  const radius = wallCornerRadius(presentationSize);
  const groundedY = position[1] - (size[1] - WALL_PRESENTATION_HEIGHT) / 2;
  return (
    <RoundedBox
      args={presentationSize}
      radius={radius}
      smoothness={WALL_SMOOTHNESS}
      position={[position[0], groundedY, position[2]]}
      castShadow
      receiveShadow
    >
      <meshStandardMaterial color={WALL_COLOR} metalness={WALL_METALNESS} roughness={WALL_ROUGHNESS} />
    </RoundedBox>
  );
}
