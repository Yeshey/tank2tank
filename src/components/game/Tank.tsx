import { forwardRef, useImperativeHandle, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import type { RapierRigidBody } from '@react-three/rapier';
import { TankModel } from './TankModel';
import { PlayerNameTag } from './PlayerNameTag';
import { useTankControls } from '../../hooks/useTankControls';
import { useTurretAiming } from '../../hooks/useTurretAiming';
import { BODY_WIDTH, BODY_HEIGHT, BODY_DEPTH, COLLIDER_Y_OFFSET, TANK_HULL_COLOR, TANK_GROUND_Y, TANK_COLLIDER_HALF_WIDTH_PAD, TANK_BODY_MASS, TANK_LINEAR_DAMPING, TANK_ANGULAR_DAMPING, DUMMY_TURRET_SWEEP_SPEED, DUMMY_TURRET_SWEEP_AMPLITUDE, DEAD_TANK_PARK_Y, SPAWN_POSITION, destroyedScaleAt, nowSeconds } from '../../constants';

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
  /** destroyed: ease the model to scale 0 + park the physics body.
   *  Without this, local/dummy tanks stayed fully solid on death (shells
   *  passed through, `getHp()<=0` skipped hits) and teleported back on
   *  respawn — while RemoteTanks popped `visible` hard. Matches the
   *  remote render via destroyedScaleAt (#29953574). */
  dead?: boolean;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _fwd = new THREE.Vector3();

export const Tank = forwardRef<TankRef, TankProps>(
  ({ name = 'Tank', color = TANK_HULL_COLOR, position = SPAWN_POSITION, groundPlaneRef, dummy = false, turretSpeed = DUMMY_TURRET_SWEEP_SPEED, dead = false }, ref) => {
    const rigidBodyRef = useRef<RapierRigidBody>(null);
    const visualGroupRef = useRef<THREE.Group>(null);
    const turretRef = useRef<THREE.Group>(null);
    const muzzleRef = useRef<THREE.Object3D>(null);
    const controlsEnabled = !dummy && !dead;
    const { isMoving, updateMovement } = useTankControls(rigidBodyRef, controlsEnabled);
    const { updateAiming } = useTurretAiming(turretRef, visualGroupRef, groundPlaneRef);
    // Alive-flip stamp (performance clock, same as PlayerNameTag): the
    // model eases to/from scale 0 over DESTROYED_FADE_SECONDS instead
    // of popping — or, before this slice, never reacting to death.
    const deadRef = useRef(dead);
    const aliveChangedAtRef = useRef<number | null>(null);
    if (deadRef.current !== dead) {
      deadRef.current = dead;
      aliveChangedAtRef.current = nowSeconds();
    }
    const parkedRef = useRef(false);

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
      const rb = rigidBodyRef.current;
      if (!rb) return;
      // Physics body for the dead window: a scale-0 visual with a live
      // Rapier body is an invisible wall. Park it far below the arena
      // (and stop its velocity) while dead; restore the spawn translation
      // exactly once when alive returns (GameScene.respawn ALSO teleports
      // the body to the spawn point — the two writes agree on respawn,
      // and while dead respawn's teleport is then overridden next frame
      // until the fighters-state flip lands the same tick).
      if (dead && !parkedRef.current) {
        parkedRef.current = true;
        rb.setTranslation({ x: 0, y: DEAD_TANK_PARK_Y, z: 0 }, true);
        rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
      } else if (!dead && parkedRef.current) {
        parkedRef.current = false;
        // Restore to the spawn `position` prop — the same point
        // GameScene.respawn teleports the body to, so the two writes agree.
        const [px, py, pz] = Array.isArray(position) ? position : [position.x, position.y, position.z];
        rb.setTranslation({ x: px ?? 0, y: py ?? TANK_GROUND_Y, z: pz ?? 0 }, true);
        rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }
      if (!dummy && !dead) {
        updateMovement(delta);
        updateAiming(delta);
      } else if (!dead && turretRef.current) {
        turretRef.current.rotation.y = Math.sin(state.clock.elapsedTime * turretSpeed) * DUMMY_TURRET_SWEEP_AMPLITUDE;
      }
      const g = visualGroupRef.current;
      if (g) {
        const scale = aliveChangedAtRef.current === null ? (dead ? 0 : 1) : destroyedScaleAt(aliveChangedAtRef.current, nowSeconds(), !dead);
        g.scale.setScalar(Math.max(0, scale));
        g.visible = scale > 0;
      }
    });

    return (
      <RigidBody
        ref={rigidBodyRef}
        colliders={false}
        position={position}
        mass={TANK_BODY_MASS}
        linearDamping={TANK_LINEAR_DAMPING}
        angularDamping={TANK_ANGULAR_DAMPING}
        enabledRotations={[false, true, false]}
        ccd={true}
        userData={{ type: 'tank', name }}
      >
        <TankModel ref={visualGroupRef} turretRef={turretRef} muzzleRef={muzzleRef} color={color}>
          <PlayerNameTag name={name} visible={!isMoving && !dead} />
        </TankModel>
        <CuboidCollider
          args={[BODY_WIDTH / 2 + TANK_COLLIDER_HALF_WIDTH_PAD, BODY_HEIGHT / 2, BODY_DEPTH / 2]}
          position={[0, COLLIDER_Y_OFFSET, 0]}
        />
      </RigidBody>
    );
  },
);
Tank.displayName = 'Tank';
