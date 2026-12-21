import { useMemo, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { BURST_WALL_COLOR, IMPACT_BURST_LIFE_SECONDS, IMPACT_BURST_MAX, SHELL_LIFE } from '../../constants';
import type { BurstRecord } from './Effects';
import type { Shell } from './Shells';

const capacity = 256 * 3 + IMPACT_BURST_MAX * 16;
const vertexShader = `
  attribute vec4 originRadius;
  attribute vec4 motion;
  attribute vec4 tint;
  varying vec2 coord;
  varying vec4 pigment;
  varying float streak;
  void main() {
    vec4 center = viewMatrix * vec4(originRadius.xyz, 1.);
    vec3 travel = mat3(viewMatrix) * motion.xyz;
    vec2 axis = length(travel.xy) > 0.0001 ? normalize(travel.xy) : vec2(1., 0.);
    float radius = originRadius.w;
    center.xyz -= travel * (0.5 - position.x);
    center.xy += radius * (axis * position.x + vec2(-axis.y, axis.x) * position.y);
    gl_Position = projectionMatrix * center;
    coord = position.xy * 2.;
    pigment = tint;
    streak = motion.w;
  }
`;
const fragmentShader = `
  varying vec2 coord;
  varying vec4 pigment;
  varying float streak;
  void main() {
    float r = dot(coord, coord);
    float taper = smoothstep(-1., 0.85, coord.x);
    float alpha = mix(exp(-4.6 * r), taper * exp(-4. * coord.y * coord.y), streak);
    float core = mix(exp(-28. * r), taper * exp(-32. * coord.y * coord.y), streak);
    gl_FragColor = vec4(mix(pigment.rgb, vec3(1., 0.97, 0.82), core), alpha * pigment.a);
    #include <colorspace_fragment>
  }
`;

// One batched layer for selective bloom, muzzle flashes, wakes and hot
// fragments. Only the small quads enclosing luminous objects are shaded.
function createBatch() {
  const geo = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry();
  geo.setIndex(quad.index);
  geo.setAttribute('position', quad.attributes.position);
  // The instanced geometry now owns the index/position attribute;
  // dispose the temporary quad shell immediately (no leak).
  quad.dispose();
  const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * 12), 12, 1);
  buffer.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('originRadius', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
  geo.setAttribute('motion', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
  geo.setAttribute('tint', new THREE.InterleavedBufferAttribute(buffer, 4, 8));
  geo.instanceCount = 0;
  let count = 0;
  let lastCount = -1;
  const color = new THREE.Color();
  // Cached RGB per unique tint string: `color.set(tint)` re-parsed
  // the CSS hex on every particle (up to ~76k/sec in a firefight).
  // Parse once per distinct hex, then write components directly.
  const rgbCache = new Map<string, [number, number, number]>();
  function add(x: number, y: number, z: number, width: number, tint: string, alpha: number, dx = 0, dy = 0, dz = 0) {
    if (count >= capacity || alpha <= 0) return;
    const i = count++ * 12;
    const data = buffer.array;
    data[i] = x;
    data[i + 1] = y;
    data[i + 2] = z;
    data[i + 3] = width;
    data[i + 4] = dx;
    data[i + 5] = dy;
    data[i + 6] = dz;
    data[i + 7] = dx || dy || dz ? 1 : 0;
    let rgb = rgbCache.get(tint);
    if (!rgb) {
      color.set(tint);
      rgb = [color.r, color.g, color.b];
      rgbCache.set(tint, rgb);
    }
    data[i + 8] = rgb[0];
    data[i + 9] = rgb[1];
    data[i + 10] = rgb[2];
    data[i + 11] = alpha;
  }
  function flush() {
    if (count !== lastCount || count > 0) geo.instanceCount = count;
    if (count) {
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, count * 12);
      buffer.needsUpdate = true;
    }
    lastCount = count;
    count = 0;
  }
  return { geo, add, flush };
}

export function CombatLight({ shellsRef, burstsRef }: {
  shellsRef: React.RefObject<Shell[]>;
  burstsRef: React.RefObject<BurstRecord[]>;
}) {
  const batch = useMemo(createBatch, []);
  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  }), []);
  useEffect(() => () => {
    batch.geo.dispose();
    material.dispose();
  }, [batch, material]);
  useFrame(({ clock }) => {
    for (const shell of shellsRef.current) {
      if (shell.life <= 0) continue;
      const { from, dir, round } = shell;
      const age = SHELL_LIFE - shell.life;
      const length = Math.min(age * shell.speed, round === 'heavy' ? 3.1 : round === 'piercing' ? 4.2 : 2.25);
      const width = round === 'heavy' ? 1.15 : round === 'piercing' ? 0.52 : 0.76;
      const tint = round === 'heavy' ? '#ff4b11' : round === 'piercing' ? '#00a2ff' :
        round === 'siege' ? '#b436f5' : round === 'hostile' ? '#ef2641' : '#ff950c';
      if (age < 0.13) {
        const travel = age * shell.speed;
        batch.add(from.x - dir.x * travel, from.y, from.z - dir.z * travel, 2.6, '#ffb320', 1 - age / 0.13);
      }
      batch.add(from.x, from.y, from.z, width, tint, 0.98, dir.x * length, 0, dir.z * length);
      batch.add(from.x, from.y, from.z, width * 1.85, tint, 0.78);
    }
    for (const burst of burstsRef.current) {
      const t = clock.elapsedTime - burst.bornAt;
      if (t < 0) continue;
      const energy = burst.energy ?? 1;
      const fade = Math.max(0, 1 - t / IMPACT_BURST_LIFE_SECONDS);
      const { x, y, z } = burst;
      const wall = burst.color === BURST_WALL_COLOR;
      batch.add(x, y, z, (3.4 + t * 5) * energy, burst.color, fade * fade);
      for (let i = 0; i < 13; i++) {
        const angle = i * 2.4 + burst.id;
        const speed = (2.8 + (i % 5) * 1.3) * energy;
        const vx = Math.cos(angle) * speed - (burst.dx ?? 0) * 3;
        const vz = Math.sin(angle) * speed - (burst.dz ?? 0) * 3;
        const vy = (i % 4) * 1.7 + 0.6;
        const h = y + vy * t - 12 * t * t;
        if (h < 0) continue;
        const chip = wall && i % 3 === 0;
        const tint = chip ? '#647182' : i % 2 ? '#ff670c' : '#ffb61f';
        const tail = chip ? 0.018 : 0.079 * fade;
        batch.add(x + vx * t, h, z + vz * t, (chip ? 0.46 : 0.21) * energy, tint, fade,
          vx * tail, (vy - 24 * t) * tail, vz * tail);
      }
    }
    batch.flush();
  });
  return (
    <mesh geometry={batch.geo} material={material} frustumCulled={false} renderOrder={4} />
  );
}
