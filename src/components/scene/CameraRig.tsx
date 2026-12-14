// src/components/scene/CameraRig.tsx
import { useRef, useEffect, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { TankRef } from '../game/Tank';
import {
    BASE_CAMERA_OFFSET,
    LOOK_AT_OFFSET,
    MAX_WORLD_PAN_DISTANCE, // This becomes the pan distance for the SHORTER screen dimension edge
    POSITION_SMOOTH_RATE,
    LOOK_AT_SMOOTH_RATE,
    dampingFactor,
    MIN_CAMERA_Z_OFFSET_FOR_FULL_PAN,
    Z_PAN_SCALING_AT_MIN_CZO,
    USE_ASPECT_RATIO_FOR_PAN,
    cameraPanBasis,
} from '../../constants';

const tankPositionVec = new THREE.Vector3();
const projectVec = new THREE.Vector3();
const desiredBaseCameraPosition = new THREE.Vector3();
const worldPanOffset = new THREE.Vector3();
const finalDesiredCameraPosition = new THREE.Vector3();
const desiredPanLookAtTargetOnPlane = new THREE.Vector3();

export function CameraRig({ tankRef }: { tankRef: React.RefObject<TankRef | null> }) {
    const { camera, size } = useThree();

    // Test/diagnostic surface (same class as SceneSetup's
    // __tank2tankSunRig): project a world point to viewport pixels with
    // the LIVE camera (pan included), so E2E tests can aim the mouse at
    // a real world target instead of guessing screen coordinates.
    useEffect(() => {
        const w = window as unknown as {
            __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number; z: number };
        };
        w.__tank2tankProject = (x, y, z) => {
            projectVec.set(x, y, z).project(camera);
            return {
                x: (projectVec.x * 0.5 + 0.5) * window.innerWidth,
                y: (-projectVec.y * 0.5 + 0.5) * window.innerHeight,
                z: projectVec.z,
            };
        };
        return () => { delete w.__tank2tankProject; };
    }, [camera]);
    const mousePosNormalized = useRef({ x: 0, y: 0 });
    const currentCameraPosition = useRef(new THREE.Vector3());
    const currentLookAt = useRef(new THREE.Vector3());
    const [isInitialized, setIsInitialized] = useState(false);

    useEffect(() => {
        if (tankRef.current?.group && !isInitialized) {
            const tempTankPos = new THREE.Vector3();
            tankRef.current.group.getWorldPosition(tempTankPos);
            const initialCameraPos = tempTankPos.clone().add(BASE_CAMERA_OFFSET);
            camera.position.copy(initialCameraPos);
            currentCameraPosition.current.copy(initialCameraPos);
            const initialLookTarget = tempTankPos.clone().add(LOOK_AT_OFFSET);
            camera.lookAt(initialLookTarget);
            currentLookAt.current.copy(initialLookTarget);
            setIsInitialized(true);
        }
        const handleMouseMove = (event: MouseEvent) => {
            mousePosNormalized.current.x = (event.clientX / size.width) * 2 - 1;
            mousePosNormalized.current.y = -(event.clientY / size.height) * 2 + 1;
        };
        window.addEventListener('mousemove', handleMouseMove);
        return () => window.removeEventListener('mousemove', handleMouseMove);
    }, [size.width, size.height, tankRef, isInitialized, camera]);

    useFrame((_, delta) => {
        if (!isInitialized) {
            if (tankRef.current?.group) {
                const tempTankPos = new THREE.Vector3();
                tankRef.current.group.getWorldPosition(tempTankPos);
                const initialCameraPos = tempTankPos.clone().add(BASE_CAMERA_OFFSET);
                camera.position.copy(initialCameraPos);
                currentCameraPosition.current.copy(initialCameraPos);
                const initialLookTarget = tempTankPos.clone().add(LOOK_AT_OFFSET);
                camera.lookAt(initialLookTarget);
                currentLookAt.current.copy(initialLookTarget);
                setIsInitialized(true);
            }
            return;
        }
        if (!tankRef.current?.group) return;

        const visualGroup = tankRef.current.group;
        visualGroup.getWorldPosition(tankPositionVec);

        desiredBaseCameraPosition.copy(tankPositionVec).add(BASE_CAMERA_OFFSET);

        const normalizedMouseX = mousePosNormalized.current.x;
        const normalizedMouseY = mousePosNormalized.current.y;

        let panXMultiplier = MAX_WORLD_PAN_DISTANCE;
        let panZMultiplier = MAX_WORLD_PAN_DISTANCE;

        if (USE_ASPECT_RATIO_FOR_PAN) { // Check the new constant
            const screenAspectRatio = size.width / size.height;
            if (screenAspectRatio > 1) { // Landscape
                panZMultiplier = MAX_WORLD_PAN_DISTANCE * screenAspectRatio;
            } else if (screenAspectRatio < 1) { // Portrait
                panXMultiplier = MAX_WORLD_PAN_DISTANCE / screenAspectRatio;
            }
            // If square or USE_ASPECT_RATIO_FOR_PAN is false, multipliers remain MAX_WORLD_PAN_DISTANCE
        }
        // If USE_ASPECT_RATIO_FOR_PAN is false, panXMultiplier and panZMultiplier
        // will remain initialized to MAX_WORLD_PAN_DISTANCE, giving uniform pan reach.

        const panAmountX = normalizedMouseX * panXMultiplier;
        const panAmountZ = -normalizedMouseY * panZMultiplier;

        // Azimuth-aware pan (45° diagonal overview): screen-right /
        // screen-up project onto the ground along the camera's ground
        // axes, so the view center follows the cursor ON SCREEN. At the
        // legacy 0° azimuth this reduces to panAmountX / panAmountZ
        // unchanged (see cameraPanBasis in constants.ts).
        const panBasis = cameraPanBasis();
        const panScreenRight = panAmountX;
        const panScreenUp = panAmountZ; // == -normalizedMouseY * panZMultiplier
        const panX = panScreenRight * panBasis.right[0] + panScreenUp * panBasis.screenUp[0];
        const panZ = panScreenRight * panBasis.right[1] + panScreenUp * panBasis.screenUp[1];

        // Adaptive scale based on the camera's ground-plane distance
        // (was: z-component alone, which read a 45° rig at face value:
        // BASE.z=16 with MIN=8 still gave full pan — only a near-top-down
        // rig scales down, and legacy 0°/10u views are unchanged).
        const actualCameraGroundOffset = Math.hypot(BASE_CAMERA_OFFSET.x, BASE_CAMERA_OFFSET.z);
        let zPanScale = 1.0;
        if (actualCameraGroundOffset < MIN_CAMERA_Z_OFFSET_FOR_FULL_PAN) {
            if (MIN_CAMERA_Z_OFFSET_FOR_FULL_PAN <= 0) {
                zPanScale = Z_PAN_SCALING_AT_MIN_CZO;
            } else {
                const t = Math.max(0, actualCameraGroundOffset) / MIN_CAMERA_Z_OFFSET_FOR_FULL_PAN;
                zPanScale = Z_PAN_SCALING_AT_MIN_CZO + t * (1.0 - Z_PAN_SCALING_AT_MIN_CZO);
            }
        }
        const panScale = zPanScale;

        worldPanOffset.set(panX * panScale, 0, panZ * panScale);

        finalDesiredCameraPosition.copy(desiredBaseCameraPosition).add(worldPanOffset);

        // Adaptive Look-At Y
        let lookAtTargetY = tankPositionVec.y + LOOK_AT_OFFSET.y;
        if (normalizedMouseY < 0) {
            const yAdjustFactor = -normalizedMouseY;
            // If aspect ratio is used, panZMultiplier reflects that.
            const potentialZPanForTilt = Math.abs(-normalizedMouseY * panZMultiplier);
            const yDropAmountBase = potentialZPanForTilt * 0.15;
            const yDropAmount = yDropAmountBase * panScale;
            lookAtTargetY -= yAdjustFactor * yDropAmount;
        }

        desiredPanLookAtTargetOnPlane
            .copy(tankPositionVec)
            .add(worldPanOffset)
            .setY(lookAtTargetY);

        // Exponential damping (frame-rate independent): same closing rate
        // at 20 / 60 / 144 fps instead of a fixed per-frame step.
        currentCameraPosition.current.lerp(finalDesiredCameraPosition, dampingFactor(POSITION_SMOOTH_RATE, delta));
        currentLookAt.current.lerp(desiredPanLookAtTargetOnPlane, dampingFactor(LOOK_AT_SMOOTH_RATE, delta));

        camera.position.copy(currentCameraPosition.current);
        camera.lookAt(currentLookAt.current);
    });

    return null;
}