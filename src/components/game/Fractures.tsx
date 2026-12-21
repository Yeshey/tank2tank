import { memo, useEffect, useMemo } from 'react';
import { BufferGeometry, DoubleSide, Float32BufferAttribute, MeshBasicMaterial } from 'three';
import { WALL_PRESENTATION_HEIGHT } from '../../constants';

export interface Scar {
  x: number;
  y: number;
  z: number;
  damage: number;
}

let fractureMaterial: MeshBasicMaterial | null = null;
/** Lazy module-level shared material: identical settings for every
 *  damaged wall, allocated once for the process lifetime. */
function getFractureMaterial(): MeshBasicMaterial {
  if (!fractureMaterial) {
    fractureMaterial = new MeshBasicMaterial({
      vertexColors: true,
      side: DoubleSide,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
  }
  return fractureMaterial;
}

interface Props {
  x: number;
  z: number;
  width: number;
  depth: number;
  severity: number;
  hit?: Scar;
}

/** Tapered, forked fissures in the plane of the struck face. Build the
 *  chips and shaded lips together, once per damage change. */
export const Fractures = memo(function Fractures({ x, z, width, depth, severity, hit }: Props) {
  const geo = useMemo(() => {
    const vertices: number[] = [];
    const colors: number[] = [];
    const height = WALL_PRESENTATION_HEIGHT;
    const dx = (hit?.x ?? x) - x;
    const dz = (hit?.z ?? z) - z;
    const alongX = hit ? Math.abs(dz) / depth >= Math.abs(dx) / width : width > depth;
    const half = (alongX ? width : depth) / 2;
    const face = (alongX ? depth : width) / 2;
    const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));
    const u = clamp(alongX ? dx : dz, half - 0.19);
    const v = Math.max(0.25, Math.min(height - 0.25, hit?.y ?? height * 0.48));
    const side = (alongX ? dz : dx) < 0 ? -1 : 1;
    let seed = (Math.imul(Math.round(x * 13), 1973) ^ Math.imul(Math.round(z * 13), 9277)) >>> 0;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    function point(a: number, b: number, shade: number, back: boolean) {
      const normal = (face + 0.008) * side * (back ? -1 : 1);
      const h = Math.max(0.1, Math.min(height - 0.1, b));
      const t = clamp(a, half - 0.15);
      vertices.push(alongX ? t : normal, h, alongX ? normal : t);
      colors.push(shade, shade * 1.09, shade * 1.22);
    }
    function fissure(a: number, b: number, angle: number, steps: number, size: number, back: boolean) {
      for (let i = 0; i < steps; i++) {
        const heading = angle + (random() - 0.5) * 1.15;
        const length = (0.11 + 0.15 * random()) * (0.65 + severity);
        const da = Math.cos(heading), db = Math.sin(heading);
        const endA = a + da * length, endB = b + db * length;
        const r = size * (1 - i / steps);
        point(a - db * r, b + da * r, 0.09, back);
        point(a + db * r, b - da * r, 0.035, back);
        point(endA - db * r * 0.65, endB + da * r * 0.65, 0.14, back);
        point(a + db * r, b - da * r, 0.035, back);
        point(endA + db * r * 0.65, endB - da * r * 0.65, 0.055, back);
        point(endA - db * r * 0.65, endB + da * r * 0.65, 0.14, back);
        if (i === 2 && steps > 4) fissure(endA, endB, heading + (random() < 0.5 ? -0.8 : 0.8), 3, size * 0.55, back);
        a = endA;
        b = endB;
      }
    }
    for (const back of [false, true]) {
      if (back && hit && severity < 0.4) continue;
      const radius = (0.105 + severity * 0.15) * (back ? 0.7 : 1);
      for (let i = 0; i < 10; i++) {
        const angle = i * Math.PI / 5;
        const r = radius * (0.8 + random() * 0.55);
        point(u, v, 0.025, back);
        point(u + Math.cos(angle) * r, v + Math.sin(angle) * r, 0.16, back);
        point(u + Math.cos(angle + 0.64) * r, v + Math.sin(angle + 0.64) * r, 0.45, back);
      }
      for (let i = 0; i < 4 + Math.floor(5 * severity); i++) {
        fissure(u, v, i * 2.4 + random() * 0.34, 3 + Math.floor(6 * severity), 0.024 + severity * 0.033, back);
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(vertices, 3));
    geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
    return geo;
  }, [x, z, width, depth, severity, hit]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <mesh position={[x, 0, z]} geometry={geo} material={getFractureMaterial()} />;
});
