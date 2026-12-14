// src/components/scene/CameraRig.tsx
import { useRef, useEffect, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { TankRef } from '../game/Tank';
import {
    BASE_CAMERA_OFFSET,
    cameraOffsetForAspect,
    cameraPullbackForAspect,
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
const aspectOffsetVec = new THREE.Vector3();
const tankFrameVec = new THREE.Vector3();
const _panBasis: { right: [number, number]; screenUp: [number, number] } = { right: [0, 0], screenUp: [0, 0] };
const _initPos = new THREE.Vector3();
const _initLook = new THREE.Vector3();
// Camera diagnostic, reused every frame (#29953669 Lane 1): the old
// per-frame object + two fresh arrays were GC churn on the 60Hz path.
const _cameraDiag: Tank2TankCameraDiag = { aspect: 0, pullback: 0, offset: [0, 0, 0], pan: [0, 0, 0] };
// Camera-pullback diagnostic (same class as __tank2tankSunRig): the LIVE
// offset is camera−tank (pan excluded), so a boot-time snapshot taken
// before damping settles can false-fail — tests poll until it matches
// cameraPullbackForAspect(aspect) (see mobile-touch portrait phase).
export interface Tank2TankCameraDiag {
    aspect: number; pullback: number; offset: [number, number, number]; pan: [number, number, number];
}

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
            tankRef.current.group.getWorldPosition(_initPos);
            _initLook.copy(_initPos).add(cameraOffsetForAspect(size.width / Math.max(size.height, 1)));
            camera.position.copy(_initLook);
            currentCameraPosition.current.copy(_initLook);
            _initLook.copy(_initPos).add(LOOK_AT_OFFSET);
            camera.lookAt(_initLook);
            currentLookAt.current.copy(_initLook);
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
                tankRef.current.group.getWorldPosition(_initPos);
                _initLook.copy(_initPos).add(cameraOffsetForAspect(size.width / Math.max(size.height, 1)));
                camera.position.copy(_initLook);
                currentCameraPosition.current.copy(_initLook);
                _initLook.copy(_initPos).add(LOOK_AT_OFFSET);
                camera.lookAt(_initLook);
                currentLookAt.current.copy(_initLook);
                setIsInitialized(true);
            }
            return;
        }
        if (!tankRef.current?.group) return;

        const visualGroup = tankRef.current.group;
        visualGroup.getWorldPosition(tankPositionVec);

        // Portrait pull-back (#29953605): same 45° ray, scaled per aspect
        // so narrow viewports keep a readable horizontal span. Smoothed
        // by the position lerp below, so rotate animates instead of snapping.
        const aspectNow = size.width / Math.max(size.height, 1);
        const pullback = cameraPullbackForAspect(aspectNow);
        aspectOffsetVec.copy(BASE_CAMERA_OFFSET).multiplyScalar(pullback);
        desiredBaseCameraPosition.copy(tankPositionVec).add(aspectOffsetVec);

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
        const panBasis = cameraPanBasis(BASE_CAMERA_OFFSET, _panBasis);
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

        // Pan reach scales with pullback so the same fraction of the
        // (wider) frame pans on a phone as on desktop.
        worldPanOffset.set(panX * panScale * pullback, 0, panZ * panScale * pullback);

        finalDesiredCameraPosition.copy(desiredBaseCameraPosition).add(worldPanOffset);

        // Adaptive Look-At Y
        let lookAtTargetY = tankPositionVec.y + LOOK_AT_OFFSET.y;
        if (normalizedMouseY < 0) {
            const yAdjustFactor = -normalizedMouseY;
            // If aspect ratio is used, panZMultiplier reflects that.
            const potentialZPanForTilt = Math.abs(-normalizedMouseY * panZMultiplier) * pullback;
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
        // Diagnostic: live offset is camera−tank (pan excluded). The
        // pullback field reports the TARGET scale (damping catches up
        // within ~1s), which is what tests poll for.
        tankFrameVec.copy(currentCameraPosition.current).sub(tankPositionVec);
        _cameraDiag.aspect = aspectNow;
        _cameraDiag.pullback = pullback;
        _cameraDiag.offset[0] = tankFrameVec.x; _cameraDiag.offset[1] = tankFrameVec.y; _cameraDiag.offset[2] = tankFrameVec.z;
        _cameraDiag.pan[0] = worldPanOffset.x; _cameraDiag.pan[1] = worldPanOffset.y; _cameraDiag.pan[2] = worldPanOffset.z;
        (window as unknown as { __tank2tankCamera?: Tank2TankCameraDiag }).__tank2tankCamera = _cameraDiag;
    });

    return null;
}