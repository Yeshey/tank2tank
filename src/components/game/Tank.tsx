import { forwardRef, useImperativeHandle, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import type { RapierRigidBody } from '@react-three/rapier';
import { TankModel } from './TankModel';
import { PlayerNameTag } from './PlayerNameTag';
import { useTankControls } from '../../hooks/useTankControls';
import { useTurretAiming } from '../../hooks/useTurretAiming';
import { BODY_WIDTH, BODY_HEIGHT, BODY_DEPTH, COLLIDER_Y_OFFSET } from '../../constants';

export interface TankRef {
  rigidBody: RapierRigidBody | null;
  group: THREE.Group | null;
  turret: THREE.Group | null;
  muzzle: THREE.Object3D | null;
  /** world position + horizontal forward direction of the barrel */
  getMuzzleWorld: (outPos: THREE.Vector3, outDir: THREE.Vector3) => boolean;
  /** world yaw of hull (0 = -Z forward) */
  getHullYaw: () => number;
}

interface TankProps {
  name?: string;
  color?: string;
  position?: THREE.Vector3 | [number, number, number];
  groundPlaneRef: React.RefObject<THREE.Mesh | null>;
  /** training dummy: parked, slowly sweeping turret, no input */
  dummy?: boolean;
  turretSpeed?: number;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _fwd = new THREE.Vector3();

export const Tank = forwardRef<TankRef, TankProps>(
  ({ name = 'Tank', color = '#5dade2', position = [0, 0.5, 0], groundPlaneRef, dummy = false, turretSpeed = 0.35 }, ref) => {
    const rigidBodyRef = useRef<RapierRigidBody>(null);
    const visualGroupRef = useRef<THREE.Group>(null);
    const turretRef = useRef<THREE.Group>(null);
    const muzzleRef = useRef<THREE.Object3D>(null);
    const { isMoving, updateMovement } = useTankControls(rigidBodyRef, !dummy);
    const { updateAiming } = useTurretAiming(turretRef, visualGroupRef, groundPlaneRef);

    useImperativeHandle(ref, () => ({
      rigidBody: rigidBodyRef.current,
      group: visualGroupRef.current,
      turret: turretRef.current,
      muzzle: muzzleRef.current,
      getMuzzleWorld: (outPos, outDir) => {
        if (!muzzleRef.current || !turretRef.current) return false;
        muzzleRef.current.getWorldPosition(outPos);
        turretRef.current.getWorldQuaternion(_q);
        _fwd.set(0, 0, -1).applyQuaternion(_q);
        _fwd.y = 0;
        if (_fwd.lengthSq() < 1e-8) return false;
        _fwd.normalize();
        outDir.copy(_fwd);
        return true;
      },
      getHullYaw: () => {
        if (!visualGroupRef.current) return 0;
        visualGroupRef.current.getWorldQuaternion(_q);
        _v.set(0, 0, -1).applyQuaternion(_q);
        return Math.atan2(_v.x, _v.z);
      },
    }));

    useFrame((state, delta) => {
      if (!rigidBodyRef.current) return;
      if (!dummy) {
        updateMovement(delta);
        updateAiming(delta);
      } else if (turretRef.current) {
        turretRef.current.rotation.y = Math.sin(state.clock.elapsedTime * turretSpeed) * 0.9;
      }
    });

    return (
      <RigidBody
        ref={rigidBodyRef}
        colliders={false}
        position={position}
        mass={50}
        linearDamping={0.5}
        angularDamping={0.8}
        enabledRotations={[false, true, false]}
        ccd={true}
        userData={{ type: 'tank', name }}
      >
        <TankModel ref={visualGroupRef} turretRef={turretRef} muzzleRef={muzzleRef} color={color}>
          <PlayerNameTag name={name} visible={!isMoving} />
        </TankModel>
        <CuboidCollider
          args={[BODY_WIDTH / 2 + 0.12, BODY_HEIGHT / 2, BODY_DEPTH / 2]}
          position={[0, COLLIDER_Y_OFFSET, 0]}
        />
      </RigidBody>
    );
  },
);
Tank.displayName = 'Tank';
