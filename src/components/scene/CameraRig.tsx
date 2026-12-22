import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { TankRef } from '../game/Tank';
import { aimPan, BASE_CAMERA_OFFSET, CAMERA_DESIGN_ASPECT, dampingFactor, LOOK_AT_SMOOTH_RATE } from '../../constants';
import { touchInput } from '../../helpers/touchInput';
import { isFiniteVec3, sanitizedCameraCenter } from '../../lib/physicsGuards';

export interface Tank2TankCameraDiag {
  aspect: number; pullback: number; offset: [number, number, number]; pan: [number, number, number];
}

export function CameraRig({ tankRef }: { tankRef: React.RefObject<TankRef | null> }) {
  const { camera, gl, pointer } = useThree();
  const rig = useMemo(() => ({
    center: new THREE.Vector3(), pan: new THREE.Vector3(), target: new THREE.Vector3(),
    diag: { aspect: CAMERA_DESIGN_ASPECT, pullback: 1, offset: BASE_CAMERA_OFFSET.toArray(), pan: [0, 0, 0] } as Tank2TankCameraDiag,
  }), []);

  useEffect(() => {
    const w = window as unknown as {
      __tank2tankCamera?: Tank2TankCameraDiag;
      __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number; z: number };
    };
    const point = new THREE.Vector3();
    w.__tank2tankProject = (x, y, z) => {
      const rect = gl.domElement.getBoundingClientRect();
      point.set(x, y, z).project(camera);
      return {
        x: rect.left + (point.x + 1) * rect.width / 2,
        y: rect.top + (1 - point.y) * rect.height / 2,
        z: point.z,
      };
    };
    return () => { delete w.__tank2tankProject; delete w.__tank2tankCamera; };
  }, [camera, gl]);

  useFrame((_, dt) => {
    // Prefer the authoritative Rapier body translation: the visual
    // group's matrixWorld can lag behind the body (e.g. a respawn
    // teleport between renders), and a parked (y < -10) or non-finite
    // read must never be followed — sanitizedCameraCenter falls back
    // to the group pose, else null (stay at the wreck while dead).
    const rbPos = tankRef.current?.rigidBody?.translation() ?? null;
    const group = tankRef.current?.group;
    let groupPos: { x: number; y: number; z: number } | null = null;
    if (group) {
      group.getWorldPosition(rig.center);
      groupPos = rig.center;
    }
    const center = sanitizedCameraCenter(rbPos, groupPos);
    if (!center) return; // Stay at the wreck while the body is parked.
    rig.center.set(center.x, center.y, center.z);
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;

    // Translate both ends of the viewing ray together. Perspective, frame
    // rate, diagonal input and monitor width cannot increase peek range.
    const { aim, aimTouched, mouseMovedSinceTouch } = touchInput;
    if (aim.active) {
      // A circular stick already measures radius. Undo the rectangular
      // mouse mapping so the peek follows the stick's projected direction.
      const x = aim.x / CAMERA_DESIGN_ASPECT;
      const y = aim.y;
      const scale = Math.hypot(aim.x, aim.y) / (Math.hypot(x, y) || 1);
      aimPan(x * scale, y * scale, rig.target);
    } else if (aimTouched && !mouseMovedSinceTouch) {
      rig.target.set(0, 0, 0);
    } else if (mouseMovedSinceTouch) {
      aimPan(pointer.x, -pointer.y, rig.target);
    } else {
      rig.target.set(0, 0, 0);
    }
    // Lerp-ing a NaN vector stays NaN forever (permanent freeze): reset
    // any poisoned pan/target before and after the lerp so the camera
    // can ALWAYS recover next frame.
    if (!isFiniteVec3(rig.target)) rig.target.set(0, 0, 0);
    if (!isFiniteVec3(rig.pan)) rig.pan.set(0, 0, 0);
    rig.pan.lerp(rig.target, dampingFactor(LOOK_AT_SMOOTH_RATE, safeDt));
    if (!isFiniteVec3(rig.target)) rig.target.set(0, 0, 0);
    if (!isFiniteVec3(rig.pan)) rig.pan.set(0, 0, 0);
    rig.center.add(rig.pan);
    rig.center.y = 0.55;
    camera.position.copy(rig.center).add(BASE_CAMERA_OFFSET);
    camera.lookAt(rig.center);
    rig.pan.toArray(rig.diag.pan);
    (window as unknown as { __tank2tankCamera?: Tank2TankCameraDiag }).__tank2tankCamera = rig.diag;
  });

  return null;
}
