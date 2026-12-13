import { useCallback, useEffect, useRef, useState } from 'react';
import type { RapierRigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import {
  MOVE_FORCE, BRAKE_FORCE_MULTIPLIER, MAX_LINEAR_VELOCITY,
  TURN_TORQUE, BRAKE_TORQUE_MULTIPLIER, MAX_ANGULAR_VELOCITY,
} from '../constants';

const _worldQuat = new THREE.Quaternion();
const _forwardDir = new THREE.Vector3(0, 0, -1);
const _velocity = new THREE.Vector3();
const _angVel = new THREE.Vector3();
const _impulse = new THREE.Vector3();
const _torque = new THREE.Vector3();

export function useTankControls(
  rigidBodyRef: React.RefObject<RapierRigidBody | null>,
  enabled = true,
) {
  const keysPressed = useRef<Record<string, boolean>>({});
  const [isMoving, setIsMoving] = useState(false);
  const movingRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    const down = (e: KeyboardEvent) => { keysPressed.current[e.key.toLowerCase()] = true; };
    const up = (e: KeyboardEvent) => { keysPressed.current[e.key.toLowerCase()] = false; };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [enabled]);

  const updateMovement = useCallback((delta: number) => {
    const rb = rigidBodyRef.current;
    if (!rb || !enabled) return;
    const keys = keysPressed.current;
    _velocity.copy(rb.linvel());
    _angVel.copy(rb.angvel());
    _worldQuat.copy(rb.rotation());
    let applyingForce = false;
    let applyingTorque = false;

    if (keys['w'] || keys['arrowup']) {
      _impulse.copy(_forwardDir).applyQuaternion(_worldQuat).multiplyScalar(MOVE_FORCE * delta);
      rb.applyImpulse(_impulse, true);
      applyingForce = true;
    }
    if (keys['s'] || keys['arrowdown']) {
      _impulse.copy(_forwardDir).applyQuaternion(_worldQuat).multiplyScalar(-MOVE_FORCE * delta);
      rb.applyImpulse(_impulse, true);
      applyingForce = true;
    }
    if (keys['a'] || keys['q'] || keys['arrowleft']) {
      _torque.set(0, TURN_TORQUE * delta, 0);
      rb.applyTorqueImpulse(_torque, true);
      applyingTorque = true;
    }
    if (keys['d'] || keys['arrowright']) {
      _torque.set(0, -TURN_TORQUE * delta, 0);
      rb.applyTorqueImpulse(_torque, true);
      applyingTorque = true;
    }
    if (!applyingForce && _velocity.lengthSq() > 0.01) {
      _impulse.copy(_velocity).multiplyScalar(-BRAKE_FORCE_MULTIPLIER * Math.min(1, delta * 10));
      rb.applyImpulse(_impulse, true);
    }
    if (!applyingTorque && Math.abs(_angVel.y) > 0.01) {
      _torque.set(0, -_angVel.y * BRAKE_TORQUE_MULTIPLIER * Math.min(1, delta * 10), 0);
      rb.applyTorqueImpulse(_torque, true);
    }
    _velocity.copy(rb.linvel());
    if (_velocity.length() > MAX_LINEAR_VELOCITY) {
      _velocity.normalize().multiplyScalar(MAX_LINEAR_VELOCITY);
      rb.setLinvel(_velocity, true);
    }
    _angVel.copy(rb.angvel());
    if (Math.abs(_angVel.y) > MAX_ANGULAR_VELOCITY) {
      _angVel.y = Math.sign(_angVel.y) * MAX_ANGULAR_VELOCITY;
      rb.setAngvel(_angVel, true);
    }
    const moving = _velocity.lengthSq() > 0.1 || Math.abs(_angVel.y) > 0.1;
    if (moving !== movingRef.current) {
      movingRef.current = moving;
      setIsMoving(moving);
    }
  }, [rigidBodyRef, enabled]);

  return { isMoving, updateMovement };
}
