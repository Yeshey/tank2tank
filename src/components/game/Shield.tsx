import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { RapierRigidBody } from '@react-three/rapier';
import { ShaderMaterial, type Mesh } from 'three';
import { CHARGE_SPEED, CHARGE_COST } from '../../lib/ramCollision';
import { nowSeconds } from '../../constants';
import { pooledSphereGeometry } from '../../helpers/pooledGeometry';

// Fresnel rim plus two narrow, branching discharge bands on the shield.
// The shader runs only over the tank, with no textures or screen pass.
const vertexShader = `
  varying vec3 local;
  varying float rim;
  void main() {
    vec4 p = modelViewMatrix * vec4(position, 1.);
    local = position;
    rim = 1. - max(0., dot(normalize(normalMatrix * normal), normalize(-p.xyz)));
    gl_Position = projectionMatrix * p;
  }
`;
const fragmentShader = `
  uniform float seconds;
  uniform float charge;
  uniform float strength;
  varying vec3 local;
  varying float rim;
  float noise(float x) {
    float a = floor(x);
    return mix(fract(sin(a * 78.17) * 4375.3), fract(sin((a + 1.) * 78.17) * 4375.3), fract(x)) - .5;
  }
  void main() {
    float x = atan(local.x, local.z) + 13. * floor(seconds * 19.);
    float y = local.y - .24 * sin(3. * x) - .32 * noise(x * 8.) - .17 * noise(x * 29.);
    float bolt = min(abs(y), abs(y + .28 * sin(x * 4.) + .09 * noise(x * 42.)) + .014);
    float arc = charge * (exp(-bolt * 55.) + .45 * exp(-bolt * 13.));
    float glow = pow(rim, 2.2);
    vec3 cyan = mix(vec3(.015,.38,.98), vec3(.55,1.,1.), min(1., arc + glow * .3));
    gl_FragColor = vec4(cyan, min(.98, (.055 + .68 * glow) * strength + arc));
    #include <colorspace_fragment>
  }
`;

export function Shield({ body, pool, protectedUntil }: {
  body: React.RefObject<RapierRigidBody | null>;
  pool: React.RefObject<number>;
  /** Spawn-protection deadline (performance-clock seconds, see
   *  constants.nowSeconds); while it is in the future the bubble
   *  shows even with an empty shield pool. Optional: existing
   *  pool-only callers keep identical behaviour. */
  protectedUntil?: React.RefObject<number>;
}) {
  const mesh = useRef<Mesh>(null);
  const mat = useMemo(() => new ShaderMaterial({
    uniforms: { seconds: { value: 0 }, charge: { value: 0 }, strength: { value: 0 } },
    vertexShader,
    fragmentShader,
    depthWrite: false,
    transparent: true,
  }), []);
  const uniforms = mat.uniforms;
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame(({ clock }) => {
    if (!mesh.current || !body.current) return;
    const spawnProt = protectedUntil ? nowSeconds() < protectedUntil.current : false;
    mesh.current.visible = pool.current > 0 || spawnProt;
    if (!mesh.current.visible) return;
    const velocity = body.current.linvel();
    const speed = Math.hypot(velocity.x, velocity.z);
    uniforms.seconds.value = clock.elapsedTime;
    if (spawnProt && pool.current <= 0) {
      // Spawn protection with no shield pool: a gently pulsing
      // shimmer so the invincible bubble is unmistakable.
      uniforms.strength.value = 0.55 + 0.25 * Math.sin(clock.elapsedTime * 8);
      uniforms.charge.value = 0.25;
    } else {
      uniforms.strength.value = Math.min(1, 0.38 + pool.current / 40);
      uniforms.charge.value = pool.current >= CHARGE_COST ? Math.min(1, Math.max(0, (speed - 10) / (CHARGE_SPEED - 10))) : 0;
    }
  });
  return (
    <mesh ref={mesh} scale={[1.58, 1.21, 1.95]} position={[0, 0.15, 0]} renderOrder={3} geometry={pooledSphereGeometry(1, 32, 18)} material={mat} />
  );
}
