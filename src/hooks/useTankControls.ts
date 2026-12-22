import { useCallback, useEffect, useRef, useState } from 'react';
import type { RapierRigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import {
  MOVE_FORCE, BRAKE_FORCE_MULTIPLIER, MAX_LINEAR_VELOCITY,
  TURN_TORQUE, BRAKE_TORQUE_MULTIPLIER, MAX_ANGULAR_VELOCITY,
  screenRelativeDriveAxes, keysAreStuck,
} from '../constants';
import { touchInput, touchInputEpoch, resetTouchInput } from '../helpers/touchInput';

const _worldQuat = new THREE.Quaternion();
// World-space hull forward: the body quaternion applied ONCE here,
// then read (never re-rotated) by the touch-stick projection, drive
// demand, traction and braking below (QA BUG-29: a second rotation
// drove the tank along 2x yaw instead of its nose).
const _worldForwardDir = new THREE.Vector3(0, 0, -1);
const _velocity = new THREE.Vector3();
const _angVel = new THREE.Vector3();
const _impulse = new THREE.Vector3();
const _torque = new THREE.Vector3();

export function useTankControls(
  rigidBodyRef: React.RefObject<RapierRigidBody | null>,
  enabled = true,
  speedMultiplier = 1,
  turnMultiplier = 1,
) {
  const keysPressed = useRef<Record<string, boolean>>({});
  const [isMoving, setIsMoving] = useState(false);
  const movingRef = useRef(false);
  const throttle = useRef(0);
  // Last touch epoch this tank was driven under (BUG-QAE230-1): when
  // the epoch advances (death/respawn invalidation in GameScene), a
  // deflection written by a finger that stayed down across the gate
  // must not resurrect — centre the sticks once here too.
  const lastEpochRef = useRef(touchInputEpoch);

  // Test-only diagnostic surface (same class as __tank2tankTouchInput):
  // live latched-key record so E2E can assert the latch itself cleared
  // across the death gate, not just that the tank stopped moving (a
  // wall-wedged tank reads ~0 travel either way — vacuous).
  const syncKeysSurface = useCallback(() => {
    if (typeof window !== 'undefined') {
      (window as unknown as { __tank2tankKeys?: Record<string, boolean> }).__tank2tankKeys = keysPressed.current;
    }
  }, []);
  useEffect(() => {
    syncKeysSurface();
    return () => {
      const w = window as unknown as { __tank2tankKeys?: Record<string, boolean> };
      if (w.__tank2tankKeys === keysPressed.current) delete w.__tank2tankKeys;
    };
  }, [syncKeysSurface]);

  useEffect(() => {
    if (!enabled) return;
    const down = (e: KeyboardEvent) => { keysPressed.current[e.key.toLowerCase()] = true; };
    const up = (e: KeyboardEvent) => { keysPressed.current[e.key.toLowerCase()] = false; };
    // Focus lost before keyup (Alt-Tab to another app, incoming call,
    // screen-reader jump): the keyup is never delivered, so a latched
    // drive key would pin the tank at full throttle forever. Clear
    // every latched key on blur / tab-hidden — it is a no-op in normal
    // focused play and the correct fail-safe: no input seen, no drive.
    const clearAll = () => { throttle.current = 0; keysPressed.current = {}; syncKeysSurface(); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') clearAll(); };
    // pagehide is the LAST event a bfcache-frozen/discarded page gets:
    // blur + visibility-hidden do NOT reliably precede it (the page is
    // frozen with its JS heap intact), so without this a held W rides
    // the freeze and resurrects as phantom throttle on restore
    // (#29953595, fifth leg of #29953591-94). Clearing on pagehide is
    // a no-op for a normal unload — the correct fail-safe either way.
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', clearAll);
    window.addEventListener('pagehide', clearAll);
    // pageshow (bfcache restore, #29953600): the mirror of pagehide.
    // Some shells drop pagehide on the way into the freezer (iOS tab
    // discard / app-switcher paths) while the JS heap survives frozen,
    // so a latch frozen mid-hold would resurrect on restore with no
    // key down. Clearing on pageshow is a no-op in normal play (it
    // only fires at an activation boundary, never mid-hold) — the
    // correct fail-safe: input seen after restore must be re-pressed.
    window.addEventListener('pageshow', clearAll);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', clearAll);
      window.removeEventListener('pagehide', clearAll);
      window.removeEventListener('pageshow', clearAll);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, syncKeysSurface]);

  // Alive gate drops (tank destroyed -> respawn): keys latched while
  // alive must not survive the death window. The listener effect above
  // removes its handlers when `enabled` goes false, so a keyup during
  // those 2.5s is never heard — and on respawn the stale latch would
  // resurrect as phantom full throttle with no key held (the keyboard
  // twin of the touch reset in TouchControls, which clears on
  // `enabled=false`). Clearing is a no-op in normal play (no keys
  // latched across the gate) — the correct fail-safe: no input seen,
  // no drive. Re-pressing after respawn re-latches via keydown.
  useEffect(() => {
    if (!enabled) { throttle.current = 0; keysPressed.current = {}; syncKeysSurface(); }
  }, [enabled, syncKeysSurface]);

  // Unmount: never leave latched keys behind for a remount to
  // resurrect as phantom throttle.
  useEffect(() => () => { keysPressed.current = {}; }, []);

  const updateMovement = useCallback((delta: number) => {
    const rb = rigidBodyRef.current;
    if (!rb || !enabled) return;
    // BUG-QAE230-1: a stick deflection that was live before the death
    // gate (finger still down on respawn, its moves re-asserting the
    // old vector through the surviving capture) must not drive the
    // fresh tank. On the first enabled frame after an epoch bump,
    // centre the sticks; the writer's next move still writes, but the
    // epoch check in touchInput has already dropped it until lift.
    if (lastEpochRef.current !== touchInputEpoch) {
      throttle.current = 0;
      lastEpochRef.current = touchInputEpoch;
      resetTouchInput();
    }
    // Fail-safe net (see keysAreStuck): a latch that somehow outlived
    // the clearing effect above (e.g. the gate flipped within one
    // frame) must not drive — treat it as no keys at all.
    const keys = keysAreStuck(keysPressed.current, enabled) ? {} : keysPressed.current;
    _velocity.copy(rb.linvel());
    _angVel.copy(rb.angvel());
    _worldQuat.copy(rb.rotation());
    let applyingForce = false;
    let applyingTorque = false;

    // Touch drive stick (mobile): SCREEN-relative (human playtest
    // 2026-12-14 — tank-relative stick-up fought the 45 deg camera).
    // Desired ground direction comes from the stick through the camera
    // pan basis; throttle/turn are its projection onto the live hull
    // forward (see screenRelativeDriveAxes). Hull forward from the body
    // quaternion, transformed once for all input sources (BUG-29).
    _worldForwardDir.set(0, 0, -1).applyQuaternion(_worldQuat);
    // Tracks resist crosswise sliding while still letting the hull pivot.
    // Exponential grip is stable across variable render rates.
    const slip = _velocity.x * _worldForwardDir.z - _velocity.z * _worldForwardDir.x;
    if (Math.abs(slip) > 0.01) {
      const grip = slip * (1 - Math.exp(-5 * delta)) * rb.mass();
      _impulse.set(-_worldForwardDir.z * grip, 0, _worldForwardDir.x * grip);
      rb.applyImpulse(_impulse, true);
    }
    const stick = screenRelativeDriveAxes(
      touchInput.drive,
      { x: _worldForwardDir.x, z: _worldForwardDir.z },
    );
    // Build torque progressively from rest. Counter-throttle brakes
    // immediately and only loads the opposite track direction after stopping.
    const keysAxis = Number(!!(keys.w || keys.arrowup)) - Number(!!(keys.s || keys.arrowdown));
    const demand = keysAxis || (touchInput.drive.active ? stick.throttle : 0);
    const longitudinal = _velocity.dot(_worldForwardDir);
    const dt = Math.min(delta, 0.1);
    if (Math.abs(demand) > 0.001 && demand * longitudinal >= -0.05) {
      throttle.current += (demand - throttle.current) * (1 - Math.exp(-10 * dt));
      _impulse.copy(_worldForwardDir).multiplyScalar(MOVE_FORCE * speedMultiplier * throttle.current * dt);
      rb.applyImpulse(_impulse, true);
      applyingForce = true;
    } else {
      throttle.current = 0;
    }
    const effectiveTurn = Number.isFinite(turnMultiplier) && turnMultiplier > 0 ? turnMultiplier : 1;
    const turnTorque = TURN_TORQUE * effectiveTurn;
    const maxAngVel = MAX_ANGULAR_VELOCITY * effectiveTurn;
    if (touchInput.drive.active && Math.abs(stick.turn) > 0.001) {
      // Angular damping while the stick steers: proportional turn alone
      // (capped at maxAngVel, generic brake gated off while
      // applyingTorque) oscillated ±40° around the desired heading in
      // the probe — counter-torque opposing current yaw rate settles
      // the hull onto the stick direction. Touch branch only: keyboard
      // feel unchanged.
      const damp = THREE.MathUtils.clamp(_angVel.y / maxAngVel, -1, 1) * 0.4;
      _torque.set(0, turnTorque * delta * (stick.turn - damp), 0);
      rb.applyTorqueImpulse(_torque, true);
      applyingTorque = true;
    }

    if (keys['a'] || keys['q'] || keys['arrowleft']) {
      _torque.set(0, turnTorque * delta, 0);
      rb.applyTorqueImpulse(_torque, true);
      applyingTorque = true;
    }
    if (keys['d'] || keys['arrowright']) {
      _torque.set(0, -turnTorque * delta, 0);
      rb.applyTorqueImpulse(_torque, true);
      applyingTorque = true;
    }
    if (!applyingForce && Math.abs(longitudinal) > 0.001) {
      const rate = Math.abs(demand) > 0.001 ? 15 : BRAKE_FORCE_MULTIPLIER * 14;
      const brake = Math.min(Math.abs(longitudinal), (Math.abs(longitudinal) * rate + 2) * dt);
      _impulse.copy(_worldForwardDir).multiplyScalar(-Math.sign(longitudinal) * brake * rb.mass());
      rb.applyImpulse(_impulse, true);
    }
    if (!applyingTorque && Math.abs(_angVel.y) > 0.01) {
      _torque.set(0, -_angVel.y * BRAKE_TORQUE_MULTIPLIER * Math.min(1, delta * 10), 0);
      rb.applyTorqueImpulse(_torque, true);
    }
    _velocity.copy(rb.linvel());
    if (_velocity.length() > MAX_LINEAR_VELOCITY * speedMultiplier) {
      _velocity.normalize().multiplyScalar(MAX_LINEAR_VELOCITY * speedMultiplier);
      rb.setLinvel(_velocity, true);
    }
    _angVel.copy(rb.angvel());
    if (Math.abs(_angVel.y) > maxAngVel) {
      _angVel.y = Math.sign(_angVel.y) * maxAngVel;
      rb.setAngvel(_angVel, true);
    }
    const moving = _velocity.lengthSq() > 0.1 || Math.abs(_angVel.y) > 0.1;
    if (moving !== movingRef.current) {
      movingRef.current = moving;
      setIsMoving(moving);
    }
  }, [rigidBodyRef, enabled, speedMultiplier, turnMultiplier]);

  return { isMoving, updateMovement };
}
