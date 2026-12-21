import { useCallback, useEffect, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { TURRET_ROTATE_SPEED, viewElevationSin, touchAimDirection, decideTurretAim } from '../constants';
import { touchInput } from '../helpers/touchInput';

const targetPoint = new THREE.Vector3();
const aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.55);
const turretWorldPos = new THREE.Vector3();
const tankWorldQuat = new THREE.Quaternion();
const targetWorldQuat = new THREE.Quaternion();
const parentInverseQuat = new THREE.Quaternion();

const yAxis = new THREE.Vector3(0, 1, 0);

export function useTurretAiming(
    turretRef: React.RefObject<THREE.Group | null>,
    tankVisualRef: React.RefObject<THREE.Group | null>,
    groundPlaneRef: React.RefObject<THREE.Mesh | null>,
    turretMultiplier: number,
) {
    const { camera, raycaster, pointer } = useThree();
    const heading = useRef(new THREE.Quaternion());
    const tracking = useRef(false);
    const heldDirection = useRef<{x: number; z: number} | null>(null);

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
    const rotateTowardDirection = useCallback((dx: number, dz: number, delta: number) => {
        if (!turretRef.current || !tankVisualRef.current) return;
        tankVisualRef.current.getWorldQuaternion(tankWorldQuat);
        // Keep a world-space heading so turning the chassis cannot speed
        // up a wide swing or pull a settled barrel off its target.
        if (!tracking.current) {
            turretRef.current.getWorldQuaternion(heading.current);
            tracking.current = true;
        }
        targetWorldQuat.setFromAxisAngle(yAxis, Math.atan2(dx, dz) + Math.PI);
        heading.current.rotateTowards(targetWorldQuat, TURRET_ROTATE_SPEED * turretMultiplier * delta);
        parentInverseQuat.copy(tankWorldQuat).invert();
        turretRef.current.quaternion.copy(parentInverseQuat).multiply(heading.current);
    }, [turretRef, tankVisualRef, turretMultiplier]);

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
            // Compensate for the foreshortened vertical axis of the floor.
            const dir = touchAimDirection({ x: touchInput.aim.x, y: touchInput.aim.y / viewElevationSin });
            heldDirection.current = dir;
            if (dir) rotateTowardDirection(dir.x, dir.z, delta);
            return;
        }
        if (source === 'hold') {
            // Complete short flicks at the physical slew rate even after
            // the thumb lifts, stabilizing aim while the hull turns.
            const dir = touchInput.aimTouched && heldDirection.current;
            if (dir) rotateTowardDirection(dir.x, dir.z, delta);
            return;
        }

        // A fresh canvas has a synthetic centre pointer. Keep the gun
        // aligned to the hull until the first intentional aim input.
        if (!touchInput.mouseMovedSinceTouch || (pointer.x === 0 && pointer.y === 0)) {
            tracking.current = false;
            return;
        }
        raycaster.setFromCamera(pointer, camera);
        if (raycaster.ray.intersectPlane(aimPlane, targetPoint)) {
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
