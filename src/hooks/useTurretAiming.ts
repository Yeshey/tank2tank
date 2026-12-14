import { useCallback } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
// Import constant
import { TURRET_ROTATE_SPEED, TOUCH_TURRET_ROTATE_SPEED, touchAimDirection } from '../constants'; // Adjust path if needed
import { touchInput } from '../helpers/touchInput';

// Helper vectors/quaternions (keep these)
const targetPoint = new THREE.Vector3();
const turretWorldPos = new THREE.Vector3();
const tankWorldQuat = new THREE.Quaternion();
const targetWorldQuat = new THREE.Quaternion();
const parentInverseQuat = new THREE.Quaternion();
const targetLocalQuat = new THREE.Quaternion();
const yAxis = new THREE.Vector3(0, 1, 0);
const epsilon = 1e-5; // Keep epsilon

export function useTurretAiming(
    turretRef: React.RefObject<THREE.Group | null>,
    tankVisualRef: React.RefObject<THREE.Group | null>,
    groundPlaneRef: React.RefObject<THREE.Mesh | null> // Needs to be the raycast plane mesh
) {
    const { camera, raycaster, pointer } = useThree();

    // Rotate the turret toward a world-space ground direction (dx,dz).
    // Shared by mouse aim (raycast point -> direction) and the touch aim
    // stick (direction straight from the stick) so both paths turn the
    // turret with identical speed/epsilon behaviour.
    const rotateTowardDirection = useCallback((dx: number, dz: number, delta: number, speed: number = TURRET_ROTATE_SPEED) => {
        if (!turretRef.current || !tankVisualRef.current) return;
        turretRef.current.getWorldPosition(turretWorldPos);
        tankVisualRef.current.getWorldQuaternion(tankWorldQuat);

        // --- Correction: Add Math.PI for 180-degree offset ---
        // This assumes the barrel points down local -Z when turret rotation is 0
        const targetWorldAngleY = Math.atan2(dx, dz) + Math.PI;

        targetWorldQuat.setFromAxisAngle(yAxis, targetWorldAngleY);
        parentInverseQuat.copy(tankWorldQuat).invert();
        targetLocalQuat.copy(parentInverseQuat).multiply(targetWorldQuat);

        const step = speed * delta;
        const currentQuat = turretRef.current.quaternion;
        const angleDiff = currentQuat.angleTo(targetLocalQuat);

        if (angleDiff > epsilon) {
            const rotateStep = Math.min(step, angleDiff); // Prevent overshooting
            currentQuat.rotateTowards(targetLocalQuat, rotateStep);
        }
    }, [turretRef, tankVisualRef]);

    const updateAiming = useCallback((delta: number) => {
        if (!turretRef.current || !tankVisualRef.current || !groundPlaneRef.current) {
            return; // Exit if refs aren't ready
        }

        // Touch aim stick (mobile): the right thumbstick aims directly.
        // While it is held, it owns the turret — the mouse pointer does
        // not fight it (and on touch devices there is no hover pointer
        // anyway). Stick released -> mouse aim resumes unchanged.
        if (touchInput.aim.active) {
            const dir = touchAimDirection(touchInput.aim);
            // ~300 deg/s on the touch stick (was the shared 90 deg/s:
            // human playtest 2026-12-14 called touch aiming broken).
            if (dir) rotateTowardDirection(dir.x, dir.z, delta, TOUCH_TURRET_ROTATE_SPEED);
            return;
        }

        raycaster.setFromCamera(pointer, camera);
        const intersects = raycaster.intersectObject(groundPlaneRef.current);

        if (intersects.length > 0) {
            targetPoint.copy(intersects[0].point);
            turretRef.current.getWorldPosition(turretWorldPos);
            rotateTowardDirection(
                targetPoint.x - turretWorldPos.x,
                targetPoint.z - turretWorldPos.z,
                delta,
            );
        }
    }, [turretRef, tankVisualRef, groundPlaneRef, camera, raycaster, pointer, rotateTowardDirection]); // Dependencies

    return { updateAiming };
}
