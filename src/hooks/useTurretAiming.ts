import { useCallback } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
// Import constant
import { useEffect } from 'react';
import { TURRET_ROTATE_SPEED, TOUCH_TURRET_ROTATE_SPEED, touchAimDirection, decideTurretAim } from '../constants'; // Adjust path if needed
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

    // Hybrid reclaim: a REAL mouse move hands aim back to the mouse
    // after touch-aim latched a hold (see decideTurretAim). Filtered
    // on pointerType 'mouse' — touch/pen moves are the sticks' own
    // business, and R3F's `pointer` updates from those too (that
    // stale pointer is exactly what the hold exists to ignore).
    useEffect(() => {
        const onMove = (e: PointerEvent) => {
            if (e.pointerType === 'mouse') touchInput.mouseMovedSinceTouch = true;
        };
        window.addEventListener('pointermove', onMove);
        return () => window.removeEventListener('pointermove', onMove);
    }, []);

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

        // Aim-source arbitration (pure decideTurretAim in constants.ts):
        // the aim stick owns the turret while deflected; once touch-aimed
        // the heading HOLDS after release until a real mouse pointer
        // moves. Falling through to the mouse raycast on release was the
        // bug: on a phone `pointer` is stale/centred, so lifting the aim
        // thumb to hit FIRE slewed the barrel ~90-135° off the aim.
        const aimMag = Math.hypot(touchInput.aim.x || 0, touchInput.aim.y || 0);
        const source = decideTurretAim({
            aimActive: touchInput.aim.active,
            aimMagnitude: aimMag,
            touchUsed: touchInput.aimTouched === true,
            mouseMovedSinceTouch: touchInput.mouseMovedSinceTouch === true,
        });
        if (source === 'touch') {
            // Latch: touch has aimed this life; a later mouse move (the
            // listener above) is what reclaims the mouse path.
            touchInput.aimTouched = true;
            touchInput.mouseMovedSinceTouch = false;
            const dir = touchAimDirection(touchInput.aim);
            // ~300 deg/s on the touch stick (was the shared 90 deg/s:
            // human playtest 2026-12-14 called touch aiming broken).
            if (dir) rotateTowardDirection(dir.x, dir.z, delta, TOUCH_TURRET_ROTATE_SPEED);
            return;
        }
        if (source === 'hold') return; // turret keeps its last heading verbatim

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
