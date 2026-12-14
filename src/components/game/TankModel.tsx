import { forwardRef } from 'react';
import * as THREE from 'three';
import { RoundedBox } from '@react-three/drei';
import {
  BODY_WIDTH, BODY_HEIGHT, BODY_DEPTH, BODY_EDGE_RADIUS, BODY_SMOOTHNESS,
  TURRET_RADIUS, TURRET_HEIGHT, BARREL_RADIUS, BARREL_LENGTH, BARREL_COLOR, MUZZLE_BORE_COLOR,
  TURRET_GROUP_Y_OFFSET, TURRET_GROUP_Z_OFFSET, BARREL_Z_OFFSET,
  WHEEL_RADIUS, WHEEL_THICKNESS, WHEEL_ZS, WHEEL_Y_OFFSET, WHEEL_X_OFFSET,
  TANK_HULL_COLOR,
  TREAD_LENGTH, TREAD_HEIGHT, TREAD_THICKNESS,
  TREAD_COLOR, WHEEL_COLOR, WHEEL_HUB_COLOR, WHEEL_HUB_RADIUS, WHEEL_HUB_THICKNESS,
} from '../../constants';

interface TankModelProps extends React.ComponentPropsWithoutRef<'group'> {
  turretRef: React.Ref<THREE.Group>;
  muzzleRef?: React.Ref<THREE.Object3D>;
  color?: string;
}

/** Toy-like rounded tank per docs/reference/arena-view.jpg:
 *  rounded hull, charcoal treads with 5 road wheels/side, rounded turret,
 *  cylindrical barrel with hollow muzzle. */
export const TankModel = forwardRef<THREE.Group, TankModelProps>(
  ({ turretRef, muzzleRef, color = TANK_HULL_COLOR, ...props }, ref) => (
    <group ref={ref} {...props}>
      <RoundedBox
        args={[BODY_WIDTH, BODY_HEIGHT, BODY_DEPTH]}
        radius={BODY_EDGE_RADIUS}
        smoothness={BODY_SMOOTHNESS}
        castShadow receiveShadow
      >
        <meshStandardMaterial color={color} metalness={0.15} roughness={0.55} />
      </RoundedBox>

      {/* Treads + 5 road wheels per side */}
      {[-1, 1].map((side) => (
        <group key={side}>
          <RoundedBox
            args={[TREAD_THICKNESS, TREAD_HEIGHT, TREAD_LENGTH]}
            radius={0.12} smoothness={3}
            position={[side * (BODY_WIDTH / 2 + TREAD_THICKNESS / 2 - 0.04), WHEEL_Y_OFFSET - 0.02, 0]}
            castShadow receiveShadow
          >
            <meshStandardMaterial color={TREAD_COLOR} metalness={0.1} roughness={0.9} />
          </RoundedBox>
          {WHEEL_ZS.map((z) => (
            // Ref: pale disc + dark hub cap on the charcoal tread. Both
            // cylinders share the wheel centre (hub thicker, so its cap
            // protrudes past the disc face and reads at overview zoom).
            <group key={`${side}-${z}`} position={[side * (WHEEL_X_OFFSET + TREAD_THICKNESS - 0.02), WHEEL_Y_OFFSET, z]} rotation={[0, 0, Math.PI / 2]}>
              <mesh castShadow>
                <cylinderGeometry args={[WHEEL_RADIUS, WHEEL_RADIUS, WHEEL_THICKNESS, 20]} />
                <meshStandardMaterial color={WHEEL_COLOR} metalness={0.3} roughness={0.6} />
              </mesh>
              <mesh castShadow>
                <cylinderGeometry args={[WHEEL_HUB_RADIUS, WHEEL_HUB_RADIUS, WHEEL_HUB_THICKNESS, 16]} />
                <meshStandardMaterial color={WHEEL_HUB_COLOR} metalness={0.3} roughness={0.6} />
              </mesh>
            </group>
          ))}
        </group>
      ))}

      {/* Turret + barrel with hollow muzzle */}
      <group ref={turretRef} position={[0, TURRET_GROUP_Y_OFFSET, TURRET_GROUP_Z_OFFSET]}>
        <RoundedBox
          args={[TURRET_RADIUS * 1.7, TURRET_HEIGHT, TURRET_RADIUS * 2.1]}
          radius={0.18} smoothness={4}
          castShadow receiveShadow
        >
          <meshStandardMaterial color={color} metalness={0.2} roughness={0.5} />
        </RoundedBox>
        <mesh castShadow position={[0, 0.03, BARREL_Z_OFFSET]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[BARREL_RADIUS, BARREL_RADIUS * 1.15, BARREL_LENGTH, 20]} />
          <meshStandardMaterial color={BARREL_COLOR} metalness={0.55} roughness={0.4} />
        </mesh>
        {/* hollow muzzle bore */}
        <mesh
          position={[0, 0.03, BARREL_Z_OFFSET - BARREL_LENGTH / 2 - 0.005]}
          rotation={[Math.PI / 2, 0, 0]}
        >
          <cylinderGeometry args={[BARREL_RADIUS * 0.62, BARREL_RADIUS * 0.62, 0.02, 16]} />
          <meshBasicMaterial color={MUZZLE_BORE_COLOR} />
        </mesh>
        <group ref={muzzleRef ?? undefined} position={[0, 0.03, BARREL_Z_OFFSET - BARREL_LENGTH / 2]} />
      </group>
      {props.children}
    </group>
  ),
);
TankModel.displayName = 'TankModel';
