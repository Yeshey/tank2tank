import { forwardRef, useRef, useMemo, useEffect } from 'react';
import { useThree } from '@react-three/fiber';
// No longer need useFrame here if it was only for the grid
// No longer need TankRef type here
// import { useFrame } from '@react-three/fiber';
// import type { TankRef } from '../game/Tank';
import { Plane } from '@react-three/drei';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RigidBody, CuboidCollider } from '@react-three/rapier';
import * as THREE from 'three';
import { InfiniteGridHelper } from '../../helpers/InfiniteGridHelper'; // ADJUST PATH AS NEEDED
import { PHYSICS_GROUND_SIDE_LENGTH, RAYCAST_PLANE_SIDE_LENGTH } from '../../constants';

// --- Remove tankRef from the interface ---
type SceneSetupProps = Record<string, unknown>;

export const SceneSetup = forwardRef<THREE.Mesh, SceneSetupProps>(
    // Remove tankRef from the props destructuring
    // ({ tankRef }, ref) => {
    (_props, ref) => {

        // tankWorldPos is no longer needed if grid isn't moved manually
        // const tankWorldPos = useMemo(() => new THREE.Vector3(), []);

        // Bundled studio environment (QA BUG-4): drei <Environment preset>
        // fetched an HDR from a third-party CDN at runtime — breaks the
        // self-contained IPFS/offline story. RoomEnvironment via PMREM is
        // generated locally, zero network requests.
        const gl = useThree((st) => st.gl);
        const scene = useThree((st) => st.scene);
        const envMap = useMemo(() => {
            const pmrem = new THREE.PMREMGenerator(gl);
            const tex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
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
            const helper = new InfiniteGridHelper(
                2, 12, 0xd3d8de, 140
            );
            const material = helper.material as THREE.ShaderMaterial;
            material.transparent = true;
            material.depthWrite = false;
            helper.position.y = -0.01;
            return helper;
        }, []);

        // Ref for the grid helper primitive (optional, only needed if accessed)
        const gridPrimitiveRef = useRef<InfiniteGridHelper>(null!);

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
                 <ambientLight intensity={1} />
                 <directionalLight
                    position={[10, 18, 6]}
                    intensity={2.2}
                    castShadow
                    // ... shadow props ...
                     shadow-mapSize-width={2048}
                    shadow-mapSize-height={2048}
                    shadow-camera-far={50}
                    shadow-camera-left={-15}
                    shadow-camera-right={15}
                    shadow-camera-top={15}
                    shadow-camera-bottom={-15}
                />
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
                            0.1, // Keep thickness small for a ground plane
                            PHYSICS_GROUND_SIDE_LENGTH / 2
                        ]} 
                        position={[0, -0.1, 0]} 
                    />
                </RigidBody>

                {/* Invisible Plane for Raycasting */}
                <Plane
                    ref={ref} // Assign the forwarded ref for raycasting
                    args={[RAYCAST_PLANE_SIDE_LENGTH, RAYCAST_PLANE_SIDE_LENGTH]}
                    rotation={[-Math.PI / 2, 0, 0]}
                    position={[0, -0.05, 0]}
                    name="raycastPlane"
                    visible={false}
                >
                    <meshBasicMaterial side={THREE.DoubleSide} transparent={true} opacity={0} depthWrite={false} />
                </Plane>
            </>
        );
    });
SceneSetup.displayName = 'SceneSetup';