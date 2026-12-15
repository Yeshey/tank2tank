import { forwardRef, useRef, useMemo, useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
// No longer need useFrame here if it was only for the grid
// No longer need TankRef type here
// import { useFrame } from '@react-three/fiber';
// import type { TankRef } from '../game/Tank';
import { Plane } from '@react-three/drei';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import * as THREE from 'three';
import { InfiniteGridHelper } from '../../helpers/InfiniteGridHelper'; // ADJUST PATH AS NEEDED
import { PHYSICS_GROUND_SIDE_LENGTH, RAYCAST_PLANE_SIDE_LENGTH, SUN_SHADOW_FAR, sunRigForTarget, sunShadowHalfExtentForAspect, cameraOffsetForAspect, GRID_MINOR_SIZE, GRID_MAJOR_SIZE, GRID_COLOR, GRID_FADE_DISTANCE, SUN_INITIAL_POSITION, SUN_LIGHT_INTENSITY, AMBIENT_LIGHT_INTENSITY, SUN_SHADOW_MAP_SIZE, SUN_SHADOW_BIAS, SUN_SHADOW_RADIUS, HEMISPHERE_SKY_COLOR, HEMISPHERE_GROUND_COLOR, HEMISPHERE_LIGHT_INTENSITY, ENVIRONMENT_BLUR, PHYSICS_GROUND_HALF_THICKNESS, PHYSICS_GROUND_Y, RAYCAST_PLANE_Y, GRID_HELPER_Y, shadowRefreshDue, nowSeconds } from '../../constants';
import { angleDelta } from '../../lib/protocol';
import { remoteShadowActive } from '../../helpers/shadowActivity';
import { shellShadowActive } from '../game/Shells';
import type { TankRef } from '../game/Tank';

// --- tankRef is optional: when wired, the studio sun follows the tank ---
interface SceneSetupProps {
    /** local tank, so the sun/shadow rig can follow it through the infinite maze */
    tankRef?: React.RefObject<TankRef | null>;
}

export const SceneSetup = forwardRef<THREE.Mesh, SceneSetupProps>(
    ({ tankRef }, ref) => {

        // tankWorldPos is no longer needed if grid isn't moved manually
        // const tankWorldPos = useMemo(() => new THREE.Vector3(), []);

        // Bundled studio environment (QA BUG-4): drei <Environment preset>
        // fetched an HDR from a third-party CDN at runtime — breaks the
        // self-contained IPFS/offline story. RoomEnvironment via PMREM is
        // generated locally, zero network requests.
        const gl = useThree((st) => st.gl);
        const scene = useThree((st) => st.scene);
        // Shadow box sized to the ACTUAL viewport aspect AND the live
        // (possibly portrait-pulled-back, #29953605) camera offset: the
        // helper derives half-extents from the passed offset, so a 390x844
        // phone's wider footprint stays shadow-covered too.
        const aspectNow = useThree((st) => st.size.width / Math.max(st.size.height, 1));
        const shadowHalfExtent = sunShadowHalfExtentForAspect(aspectNow, cameraOffsetForAspect(aspectNow));
        const envMap = useMemo(() => {
            const pmrem = new THREE.PMREMGenerator(gl);
            const tex = pmrem.fromScene(new RoomEnvironment(), ENVIRONMENT_BLUR).texture;
            pmrem.dispose();
            return tex;
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, []);
        useEffect(() => {
            scene.environment = envMap;
            return () => {
                if (scene.environment === envMap) scene.environment = null;
                envMap.dispose();
            };
        }, [scene, envMap]);

        const gridHelper = useMemo(() => {
            // ... Grid helper creation ...
            // QA BUG-7: reference grid is faint light-gray — lighter colour
            // (#d3d8de vs bluer/heavier #c4c9d1) so lines recede under walls/tank.
            // Finer cell-aligned tiles (#29953606, refined #29953613): 0.75u
            // minor lines (8 per 6u maze cell, QA @002970d "grid still
            // coarser than ref") under 6u major cell-edge lines — replaces
            // the coarse (2u, 12u) pairing QA flagged as too sparse (P3).
            const helper = new InfiniteGridHelper(
                GRID_MINOR_SIZE, GRID_MAJOR_SIZE, GRID_COLOR, GRID_FADE_DISTANCE
            );
            const material = helper.material as THREE.ShaderMaterial;
            material.transparent = true;
            material.depthWrite = false;
            helper.position.y = GRID_HELPER_Y;
            return helper;
        }, []);

        // Ref for the grid helper primitive (optional, only needed if accessed)
        const gridPrimitiveRef = useRef<InfiniteGridHelper>(null!);

        // --- Studio sun rig follows the local tank (infinite maze) ---
        // The light used to sit fixed at [10,18,6] with a ±15u shadow box at
        // the origin: past spawn every wall/tank shadow silently vanished.
        // Snap the rig to a 1u grid (sunRigForTarget) so shadows stay crisp
        // around the player and do not crawl/shimmer while driving.
        const sunRef = useRef<THREE.DirectionalLight>(null!);
        const sunTargetRef = useRef<THREE.Object3D>(null!);
        const sunRigKey = useRef('');
        const sunWorldPos = useRef(new THREE.Vector3());
        // On-demand shadow refresh (#29953683): `shadowMap.autoUpdate`
        // is off (GameScene Canvas) — this gate flags `needsUpdate`
        // only when a caster moved. Local signals come from the tank
        // ref each frame; peer/shell signals are module flags their
        // owners raise while active (see helpers/shadowActivity).
        const shadowPrev = useRef({ x: 0, z: 0, yaw: 0, seeded: false, lastRefresh: -Infinity, count: 0 });
        useFrame(() => {
            const light = sunRef.current;
            const target = sunTargetRef.current;
            const group = tankRef?.current?.group;
            if (!light || !target || !group) return;
            group.getWorldPosition(sunWorldPos.current);
            const sp = shadowPrev.current;
            const now = nowSeconds();
            const dx = sp.seeded ? sunWorldPos.current.x - sp.x : 1;
            const dz = sp.seeded ? sunWorldPos.current.z - sp.z : 1;
            const yawNow = tankRef?.current?.getHullYaw?.() ?? 0;
            // Wrap-aware yaw delta: a parked tank at the ±pi seam must
            // not read as a ~2pi turn every frame (angleDelta, protocol).
            const dyaw = sp.seeded ? angleDelta(sp.yaw, yawNow) : 1;
            sp.x = sunWorldPos.current.x; sp.z = sunWorldPos.current.z; sp.yaw = yawNow; sp.seeded = true;
            const j = tankRef?.current?.getJuice?.();
            const juiceAmp = j ? Math.max(Math.abs(j.pitch), Math.abs(j.roll), Math.abs(j.bob), Math.abs(j.squash), Math.abs(j.recoil)) : 0;
            if (shadowRefreshDue({ localX: dx, localZ: dz, localYaw: dyaw, rigKey: sunRigKey.current, peerActive: remoteShadowActive(), shellLive: shellShadowActive(), juiceAmp, nowSeconds: now, lastRefreshSeconds: sp.lastRefresh })) {
                gl.shadowMap.needsUpdate = true;
                sp.lastRefresh = now;
                sp.count++;
                (window as unknown as { __tank2tankShadowRefreshes?: number }).__tank2tankShadowRefreshes = sp.count;
            }
            // QA BUG-14: the tank group is nested inside a Rapier RigidBody
            // that syncs its WORLD transform — group.position (local) stays
            // ~origin forever, so the rig never followed past spawn. Must use
            // getWorldPosition (exactly as CameraRig does).
            group.getWorldPosition(sunWorldPos.current);
            const p = sunWorldPos.current;
            const key = `${Math.round(p.x)}:${Math.round(p.z)}`;
            if (key === sunRigKey.current) return;
            // Rig crossed a snap cell: force the map (shadowRefreshDue
            // has no rig signal — a cell crossing IS caster motion for
            // the streamed walls). The gate below already stamped
            // lastRefresh when due; this stamp keeps the next gate
            // honest when the cell crossed on an otherwise-still frame.
            gl.shadowMap.needsUpdate = true;
            sp.lastRefresh = nowSeconds();
            sp.count++;
            (window as unknown as { __tank2tankShadowRefreshes?: number }).__tank2tankShadowRefreshes = sp.count;
            sunRigKey.current = key;
            const rig = sunRigForTarget(p.x, p.z);
            light.position.set(...rig.lightPosition);
            target.position.set(...rig.targetPosition);
            target.updateMatrixWorld();
            // Test/diagnostic surface (QA BUG-14): lets the smoke E2E prove
            // the rig follows the WORLD tank position after driving off
            // spawn, instead of trusting the helper alone.
            (window as unknown as { __tank2tankSunRig?: typeof rig }).__tank2tankSunRig = rig;
        });

        useEffect(() => {
            const light = sunRef.current;
            const target = sunTargetRef.current;
            if (!light || !target) return;
            // QA BUG-14: the rendered <object3D ref={sunTargetRef}> must BE the
            // light's target. Previously the effect added light.target's
            // default (origin) target to the scene and useFrame moved a
            // different, unreferenced object — the light aimed at (0,0,0)
            // forever, skewing shadows away from spawn. The ref'd object is
            // already in the scene graph (rendered below), so no scene.add.
            light.target = target;
            target.updateMatrixWorld();
            return () => {
                if (light.target === target) light.target = new THREE.Object3D();
            };
        }, []);

        // --- Ensure the useFrame that moved the grid IS REMOVED ---
        /*
         useFrame(() => {
            // THIS BLOCK SHOULD BE GONE
         });
        */
         // ---------------------------------------------------------

        return (
            <>
                {/* ... Lights, Environment ... */}
                 <ambientLight intensity={AMBIENT_LIGHT_INTENSITY} />
                 {/* Hemisphere fill (#29953696): bright studio bounce — sky white onto tops, pale floor bounce onto flanks; sun keeps modelling. */}
                 <hemisphereLight args={[HEMISPHERE_SKY_COLOR, HEMISPHERE_GROUND_COLOR, HEMISPHERE_LIGHT_INTENSITY]} />
                 <directionalLight
                    ref={sunRef}
                    position={SUN_INITIAL_POSITION}
                    intensity={SUN_LIGHT_INTENSITY}
                    castShadow
                    shadow-mapSize-width={SUN_SHADOW_MAP_SIZE}
                    shadow-mapSize-height={SUN_SHADOW_MAP_SIZE}
                    shadow-camera-far={SUN_SHADOW_FAR}
                    shadow-camera-left={-shadowHalfExtent}
                    shadow-camera-right={shadowHalfExtent}
                    shadow-camera-top={shadowHalfExtent}
                    shadow-camera-bottom={-shadowHalfExtent}
                    shadow-bias={SUN_SHADOW_BIAS}
                    shadow-radius={SUN_SHADOW_RADIUS}
                />
                {/* sun target object, moved with the light by the rig above */}
                <object3D ref={sunTargetRef} position={[0, 0, 0]} />
                {/* env lighting: bundled RoomEnvironment (see envMap above) — no CDN fetch */}

                {/* Primitive for the grid helper */}
                <primitive
                    object={gridHelper}
                    ref={gridPrimitiveRef} // Assign ref if needed elsewhere
                />

                {/* ... Physics Ground ... */}
                <RigidBody type="fixed" colliders="cuboid" name="physicsGround">
                    {/* Use the constant for CuboidCollider args (half-extents) */}
                    <CuboidCollider 
                        args={[
                            PHYSICS_GROUND_SIDE_LENGTH / 2,
                            PHYSICS_GROUND_HALF_THICKNESS,
                            PHYSICS_GROUND_SIDE_LENGTH / 2
                        ]}
                        position={[0, PHYSICS_GROUND_Y, 0]}
                    />
                </RigidBody>

                {/* Invisible Plane for Raycasting */}
                <Plane
                    ref={ref} // Assign the forwarded ref for raycasting
                    args={[RAYCAST_PLANE_SIDE_LENGTH, RAYCAST_PLANE_SIDE_LENGTH]}
                    rotation={[-Math.PI / 2, 0, 0]}
                    position={[0, RAYCAST_PLANE_Y, 0]}
                    name="raycastPlane"
                    visible={false}
                >
                    <meshBasicMaterial side={THREE.DoubleSide} transparent={true} opacity={0} depthWrite={false} />
                </Plane>
            </>
        );
    });
SceneSetup.displayName = 'SceneSetup';