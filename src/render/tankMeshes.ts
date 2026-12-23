// tankMeshes.ts — Babylon.js 8 procedural tank geometry + rigs (Phase 3b).
//
// Mirrors the Three.js TankModel/TrackShoes/RemoteTanks visuals in a
// right-handed Babylon scene (forward = local -Z):
//  - hullYaw - PI is the hull Y rotation (forward = (sin yaw, cos yaw));
//  - angleDelta(hullYaw, turretYaw) is the turret local Y rotation.
// Geometry kits are built once per Scene; TankRig instances share them.
// Remote tanks collapse to ~7 ThinInstance draws total (one per part
// template) regardless of peer count. Hot-path sync() writes only
// pre-allocated scratch buffers (zero per-frame allocation).

import { CreateBoxVertexData } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinderVertexData } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreatePlaneVertexData } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { CreateTorusVertexData } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import { CreateSphereVertexData } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { angleDelta } from '../lib/protocol';
import { classifyRenderLod, distSqToCameraFocus } from '../lib/renderLod';
import {
  BARREL_END_RADIUS_FACTOR, BARREL_LENGTH, BARREL_RADIUS, BARREL_SEGMENTS, BARREL_Y_OFFSET,
  BARREL_Z_OFFSET, BODY_DEPTH, BODY_HEIGHT, BODY_WIDTH,
  CAMERA_X_OFFSET, CAMERA_Z_OFFSET, HP_BAR_FILL_HEIGHT, HP_BAR_OPACITY,
  HP_BAR_TRACK_COLOR, HP_BAR_TRACK_HEIGHT, HP_BAR_WIDTH, HP_BAR_Y_OFFSET, HULL_ENVMAP_INTENSITY,
  HULL_METALNESS, HULL_ROUGHNESS, IMPACT_SQUASH_MAX, MANTLET_LENGTH, MANTLET_RADIUS,
  MANTLET_SEGMENTS, MANTLET_Z_OFFSET, MUZZLE_BORE_INSET,
  MUZZLE_BORE_RADIUS_FACTOR, MUZZLE_BORE_SEGMENTS, MUZZLE_BORE_THICKNESS, MUZZLE_RIM_RADIUS_FACTOR,
  MUZZLE_RIM_SEGMENTS, NAME_TAG_CANVAS_HEIGHT, NAME_TAG_CANVAS_WIDTH,
  NAME_TAG_FONT_PX, NAME_TAG_FONT_WEIGHT, NAME_TAG_HALO_COLOR, NAME_TAG_HALO_LINE_WIDTH_PX,
  NAME_TAG_HEIGHT, NAME_TAG_MAX_OPACITY, NAME_TAG_MOVING_OPACITY, NAME_TAG_TEXT_COLOR,
  NAME_TAG_WIDTH, NAME_TAG_Y_OFFSET, TRACK_BAND_THICKNESS, TRACK_BAND_WIDTH, TRACK_CURVE_SEGMENTS,
  TRACK_PANEL_RADIUS, TRACK_PANEL_THICKNESS, TREAD_CENTER_INSET, TREAD_COLOR,
  TREAD_METALNESS, TREAD_ROUGHNESS, TREAD_Y_DROP, TURRET_DEPTH_FACTOR, TURRET_DOME_FACTOR,
  TURRET_DOME_THETA_FACTOR,
  TURRET_GROUP_Y_OFFSET, TURRET_GROUP_Z_OFFSET, TURRET_HATCH_RADIUS, TURRET_HATCH_SEGMENTS,
  TURRET_HATCH_THICKNESS, TURRET_HATCH_Y_OFFSET,
  TURRET_HEIGHT, TURRET_METALNESS, TURRET_RADIUS, TURRET_ROUGHNESS, TURRET_SMOOTHNESS,
  TURRET_VISUAL_SCALE_Y, TURRET_WIDTH_FACTOR, WHEEL_COLOR, WHEEL_CORNER_HUB_RADIUS,
  WHEEL_CORNER_RADIUS, WHEEL_HUB_COLOR, WHEEL_HUB_RADIUS, WHEEL_HUB_SEGMENTS,
  WHEEL_HUB_THICKNESS, WHEEL_RADIUS, WHEEL_SEGMENTS, WHEEL_THICKNESS, WHEEL_X_OFFSET,
  WHEEL_Y_OFFSET, WHEEL_ZS, destroyedScaleAt, fitNameTagFontPx, hpBarView, nameTagOpacityAt,
  nameTagSpriteOpacity, TANK_GROUND_Y, PLAYER_COLORS,
} from '../constants';
import type { DummyRenderState, LocalTankRenderState, RemoteTankRenderState } from '../engine/types';

// ---------------------------------------------------------------------------
// Scratch (module-level, reused everywhere on the hot path)
// ---------------------------------------------------------------------------

const _AXIS_X = new Vector3(1, 0, 0);
const _AXIS_Y = new Vector3(0, 1, 0);
const _v = new Vector3(0, 0, 0);
const _v2 = new Vector3(0, 0, 0);
const _q = new Quaternion(0, 0, 0, 1);
const _q2 = new Quaternion(0, 0, 0, 1);
const _m = new Matrix();
const _m2 = new Matrix();
const _color = new Color3(0, 0, 0);

// Shared dimensions for local, remote and AI assemblies.
const BARREL_EXTENSION = 0.56;
const BARREL_SCALE_XZ = 0.62;
const TURRET_LIFT = 0.16;
const GUN_HEIGHT = BARREL_Y_OFFSET + TURRET_LIFT;
const MUZZLE_TIP = BARREL_Z_OFFSET - BARREL_LENGTH / 2 - BARREL_EXTENSION;
const BORE_RADIUS = BARREL_RADIUS * MUZZLE_BORE_RADIUS_FACTOR;
const LIP_RADIUS = BARREL_RADIUS * MUZZLE_RIM_RADIUS_FACTOR;
const LIP_DEPTH = (LIP_RADIUS - BORE_RADIUS) * BARREL_SCALE_XZ / 2;
const BORE_Z = MUZZLE_TIP + LIP_DEPTH - MUZZLE_BORE_INSET;

export function tankBoreTransform(out: Matrix): void {
  Matrix.ComposeToRef(
    _v2.setAll(BARREL_SCALE_XZ),
    Quaternion.RotationAxisToRef(_AXIS_X, -Math.PI / 2, _q),
    _v.set(0, GUN_HEIGHT, BORE_Z), out,
  );
}

const TRACK_SQUASH_Y = 0.64;
const TRACK_SQUASH_Z = 0.79;
const TRACK_GROUP_Y = (WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH - WHEEL_Y_OFFSET) * TRACK_SQUASH_Y - TANK_GROUND_Y;
const MIDDLE_RADIUS = WHEEL_RADIUS * 1.36;
const TRACK_SHOE_COLOR = '#48515c';
const TRACK_SHOE_COUNT = 32;
const TRACK_RADIUS = WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH;
const TRACK_CENTER_Y = (WHEEL_Y_OFFSET - TREAD_Y_DROP) * TRACK_SQUASH_Y + TRACK_GROUP_Y;
const TRACK_HALF = WHEEL_ZS[WHEEL_ZS.length - 1];
const TRACK_X = BODY_WIDTH / 2 + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET;
const SHOE_HEIGHT = 0.055;
const SHOE_DEPTH = 0.135;
const FLOOR_GAP = 0.006;
const SHOE_HALF_LOOP = 2 * TRACK_HALF + Math.PI * TRACK_RADIUS;
const _shoeBefore = new Vector3();
const _shoeAfter = new Vector3();

function suspensionTravel(offset: number): number {
  return Number.isFinite(offset) ? Math.min(0.11, Math.max(-0.06, offset)) : 0;
}

/** C1 interpolation through the wheel centres, constant beyond the end axles.
 * All lengths are in the unsquashed track group's local coordinates. */
export function computeTrackBeltYAtZ(
  z: number, wheelOffsetsSide: ArrayLike<number>, isTopRun: boolean,
  wheelZs: ArrayLike<number>, restBottomY: number, restTopY: number,
): number {
  let i = 0;
  while (i + 1 < wheelZs.length && z >= wheelZs[i + 1]) i++;
  let offset = suspensionTravel(wheelOffsetsSide[i]);
  if (i + 1 < wheelZs.length && z > wheelZs[i]) {
    const t = (z - wheelZs[i]) / (wheelZs[i + 1] - wheelZs[i]);
    offset += (suspensionTravel(wheelOffsetsSide[i + 1]) - offset) * t * t * (3 - 2 * t);
  }
  return isTopRun ? restTopY + offset : restBottomY + Math.max(0, offset);
}

// Blend compression around each end instead of stepping at the axle line.
// Positive travel lifts the entire section, including the contact patch.
function beltTravel(z: number, relativeY: number, offsets: Float64Array): number {
  const top = computeTrackBeltYAtZ(z, offsets, true, WHEEL_ZS, 0, 0);
  if (top >= 0 || relativeY >= 0) return top;
  const bottom = computeTrackBeltYAtZ(z, offsets, false, WHEEL_ZS, 0, 0);
  const t = Math.min(1, -relativeY / WHEEL_CORNER_RADIUS);
  return top + (bottom - top) * t * t * (3 - 2 * t);
}

function sampleShoe(distance: number, offsets: Float64Array, out: Vector3): void {
  const d = (distance + 2 * SHOE_HALF_LOOP) % (2 * SHOE_HALF_LOOP);
  const sign = d < SHOE_HALF_LOOP ? 1 : -1;
  const u = d % SHOE_HALF_LOOP;
  const angle = Math.max(0, u - 2 * TRACK_HALF) / TRACK_RADIUS;
  const z = sign * (u < 2 * TRACK_HALF ? u - TRACK_HALF : TRACK_HALF + TRACK_RADIUS * Math.sin(angle));
  const y = -sign * TRACK_RADIUS * Math.cos(angle);
  out.set(0, WHEEL_Y_OFFSET + y + beltTravel(z, y, offsets), z);
}

// ---------------------------------------------------------------------------
// Procedural geometry builders
// ---------------------------------------------------------------------------

/** Clean chamfered/rounded box matching THREE RoundedBoxGeometry's read:
 *  a box whose corners/edges are filleted to `radius` with `smoothness`
 *  arc segments per corner. Built as a superellipsoid-ish rounded box via
 *  a subdivided box grid snapped onto the rounded-box SDF surface, then
 *  analytic normals — no pinching, silhouette matches the toy hull. */
export function createRoundedBoxVertexData(
  w: number,
  h: number,
  d: number,
  radius: number,
  smoothness: number,
): VertexData {
  if (radius <= 0) return CreateBoxVertexData({ width: w, height: h, depth: d });
  const steps = Math.max(1, Math.round(smoothness));
  const segments = steps * 2 + 1;
  const r = Math.max(0, Math.min(radius, w / 2, h / 2, d / 2));
  const ix = Math.max(0, w / 2 - r);
  const iy = Math.max(0, h / 2 - r);
  const iz = Math.max(0, d / 2 - r);
  // Sample the fillets densely and span each flat face with a single quad.
  const coordinate = (i: number, inner: number) => i <= steps
    ? -inner - r * (1 - i / steps)
    : inner + r * ((i - steps - 1) / steps);
  const verts: number[] = [];
  const normals: number[] = [];
  const idx: number[] = [];
  const push = (x: number, y: number, z: number): number => {
    // Snap the box-surface point onto the rounded box: clamp to the inner
    // box, then push out along the corner-sphere direction by `r`.
    const cx = Math.max(-ix, Math.min(ix, x));
    const cy = Math.max(-iy, Math.min(iy, y));
    const cz = Math.max(-iz, Math.min(iz, z));
    let dx = x - cx; let dy = y - cy; let dz = z - cz;
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-9) { dx = dx / len * r; dy = dy / len * r; dz = dz / len * r; }
    else { dx = (x < 0 ? -r : r); dy = 0; dz = 0; }
    normals.push(dx / r, dy / r, dz / r);
    verts.push(cx + dx, cy + dy, cz + dz);
    return verts.length / 3 - 1;
  };
  const face = (fixed: 'x' | 'y' | 'z', sign: number) => {
    const grid: number[][] = [];
    for (let j = 0; j <= segments; j++) {
      grid.push([]);
      for (let i = 0; i <= segments; i++) {
        const x = fixed === 'x' ? sign * w / 2 : coordinate(i, ix);
        const y = fixed === 'y' ? sign * h / 2 : coordinate(j, iy);
        const z = fixed === 'z' ? sign * d / 2 : coordinate(fixed === 'x' ? i : j, iz);
        grid[j].push(push(x, y, z));
      }
    }
    for (let j = 0; j < segments; j++) {
      for (let i = 0; i < segments; i++) {
        const a = grid[j][i]; const b = grid[j][i + 1];
        const c = grid[j + 1][i]; const e = grid[j + 1][i + 1];
        if ((fixed === 'z') === (sign > 0)) idx.push(a, c, b, b, c, e);
        else idx.push(a, b, c, b, e, c);
      }
    }
  };
  face('x', 1); face('x', -1); face('y', 1); face('y', -1); face('z', 1); face('z', -1);
  const out = new VertexData();
  out.positions = verts;
  out.indices = idx;
  out.normals = normals;
  out.uvs = new Float32Array((verts.length / 3) * 2);
  return out;
}

/** Build flat-shaded (unshared-face) extruded convex polygon along X from a
 *  CCW (z, y) side profile. Used for the reference tank's crisp sloped-glacis
 *  hull silhouette with clean planar studio lighting. */
export function createSlopedHullVertexData(
  width: number,
  height: number,
  depth: number,
): VertexData {
  const hx = Math.max(0.05, width / 2);
  const h = Math.max(0.05, height);
  const hz = Math.max(0.05, depth / 2);
  // CCW profile in (z, y) seen from +X (-Z = front nose, +Z = rear transom).
  const profile: [number, number][] = [
    [-hz * 0.88, -h * 0.32], // lower front chin
    [hz * 0.88, -h * 0.32],  // lower rear belly
    [hz * 0.98, h * 0.44],   // rear upper transom
    [hz * 0.78, h * 0.58],   // rear upper deck bevel
    [-hz * 0.36, h * 0.58],  // top of sloped glacis
    [-hz * 1.0, h * 0.08],   // front glacis nose
  ];
  const positions: number[] = [];
  const indices: number[] = [];
  const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    const base = positions.length / 3;
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    indices.push(base, base + 1, base + 2);
  };
  const pushQuad = (a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number]) => {
    pushTri(a, b, c);
    pushTri(a, c, d);
  };
  const n = profile.length;
  // Perimeter faces (crisp unshared normals per bevel/slope face).
  for (let i = 0; i < n; i++) {
    const [z0, y0] = profile[i];
    const [z1, y1] = profile[(i + 1) % n];
    pushQuad([-hx, y0, z0], [-hx, y1, z1], [hx, y1, z1], [hx, y0, z0]);
  }
  // Left (-hx) and right (+hx) flat hull side walls.
  let cz = 0;
  let cy = 0;
  for (const [z, y] of profile) { cz += z; cy += y; }
  cz /= n;
  cy /= n;
  for (let i = 0; i < n; i++) {
    const [z0, y0] = profile[i];
    const [z1, y1] = profile[(i + 1) % n];
    pushTri([hx, cy, cz], [hx, y0, z0], [hx, y1, z1]);
    pushTri([-hx, cy, cz], [-hx, y1, z1], [-hx, y0, z0]);
  }
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  const normals = new Float32Array(positions.length);
  VertexData.ComputeNormals(positions, indices, normals);
  vd.normals = normals;
  vd.uvs = new Float32Array((positions.length / 3) * 2);
  return vd;
}

/** Build the reference tank's crisp beveled octagonal turret (flat-shaded
 *  sloped cheeks, narrower front face, subtle roof chamfer) with local -Z
 *  facing forward. */
export function createFacetedTurretVertexData(
  width: number,
  height: number,
  depth: number,
): VertexData {
  const hw = Math.max(0.05, width / 2);
  const h = Math.max(0.05, height);
  const hd = Math.max(0.05, depth / 2);
  // CCW octagon in XZ seen from +Y (-Z = front mantlet face, +Z = rear bustle).
  const ringXZ: [number, number][] = [
    [-hw * 0.56, -hd * 1.0],  // front-left cheek corner
    [hw * 0.56, -hd * 1.0],   // front-right cheek corner
    [hw * 1.0, -hd * 0.34],   // mid-front right
    [hw * 0.92, hd * 0.64],   // rear-side right
    [hw * 0.58, hd * 1.0],    // rear-right bustle
    [-hw * 0.58, hd * 1.0],   // rear-left bustle
    [-hw * 0.92, hd * 0.64],  // rear-side left
    [-hw * 1.0, -hd * 0.34],  // mid-front left
  ];
  const yBot = -h * 0.44;
  const yMid = h * 0.36;
  const yTop = h * 0.52;
  const layers: { y: number; sx: number; sz: number }[] = [
    { y: yBot, sx: 1.0, sz: 1.0 },
    { y: yMid, sx: 0.88, sz: 0.90 },
    { y: yTop, sx: 0.74, sz: 0.78 },
  ];
  const positions: number[] = [];
  const indices: number[] = [];
  const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    const base = positions.length / 3;
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    indices.push(base, base + 1, base + 2);
  };
  const pushQuad = (a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number]) => {
    pushTri(a, b, c);
    pushTri(a, c, d);
  };
  const n = ringXZ.length;
  for (let l = 0; l < layers.length - 1; l++) {
    const lo = layers[l];
    const hi = layers[l + 1];
    for (let i = 0; i < n; i++) {
      const [x0, z0] = ringXZ[i];
      const [x1, z1] = ringXZ[(i + 1) % n];
      pushQuad(
        [x0 * lo.sx, lo.y, z0 * lo.sz],
        [x1 * lo.sx, lo.y, z1 * lo.sz],
        [x1 * hi.sx, hi.y, z1 * hi.sz],
        [x0 * hi.sx, hi.y, z0 * hi.sz],
      );
    }
  }
  const top = layers[layers.length - 1];
  const bot = layers[0];
  for (let i = 0; i < n; i++) {
    const [x0, z0] = ringXZ[i];
    const [x1, z1] = ringXZ[(i + 1) % n];
    pushTri([0, top.y, 0], [x0 * top.sx, top.y, z0 * top.sz], [x1 * top.sx, top.y, z1 * top.sz]);
    pushTri([0, bot.y, 0], [x1 * bot.sx, bot.y, z1 * bot.sz], [x0 * bot.sx, bot.y, z0 * bot.sz]);
  }
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  const normals = new Float32Array(positions.length);
  VertexData.ComputeNormals(positions, indices, normals);
  vd.normals = normals;
  vd.uvs = new Float32Array((positions.length / 3) * 2);
  return vd;
}

/** Stadium ring & backing panel wrapping the road wheels. Geometry is in
 *  tank space: shape plane = ZY (x of the stadium = tank Z, y = tank Y),
 *  extruded along tank X by `thickness`, centred on all axes. When
 *  `bandWidth >= outerRadius` the inner hole vanishes (solid panel). */
export function createTrackLoopVertexData(
  halfStraight: number,
  outerRadius: number,
  bandWidth: number,
  thickness: number,
  curveSegments: number,
  straightSegments = 1,
): VertexData {
  const a = halfStraight > 0 ? halfStraight : 0;
  const rOut = outerRadius > 0 ? outerRadius : 0.01;
  const thick = thickness > 0 ? thickness : 0.01;
  const rIn = rOut - bandWidth;
  const seg = Math.max(3, Math.round(curveSegments));
  // Stadium outline points (z, y), CCW seen from +X.
  const outline = (r: number): [number, number][] => {
    const pts: [number, number][] = [];
    for (let i = 0; i <= seg; i++) {
      const t = -Math.PI / 2 + (i / seg) * Math.PI;
      pts.push([a + r * Math.cos(t), r * Math.sin(t)]);
    }
    for (let i = 1; i < straightSegments; i++) pts.push([a * (1 - 2 * i / straightSegments), r]);
    for (let i = 0; i <= seg; i++) {
      const t = Math.PI / 2 + (i / seg) * Math.PI;
      pts.push([-a + r * Math.cos(t), r * Math.sin(t)]);
    }
    for (let i = 1; i < straightSegments; i++) pts.push([a * (2 * i / straightSegments - 1), -r]);
    return pts;
  };
  const outer = outline(rOut);
  const inner = rIn > 0.001 ? outline(rIn) : null;
  const positions: number[] = [];
  const indices: number[] = [];
  const pushV = (x: number, y: number, z: number): number => {
    positions.push(x, y, z);
    return positions.length / 3 - 1;
  };
  const hx = thick / 2;
  // Outer wall, inner wall, two side caps (annulus) or one end cap (solid).
  const quad = (p: number, q: number, r: number, s: number) => { indices.push(p, q, r, p, r, s); };
  const n = outer.length;
  const outerL: number[] = []; const outerR: number[] = [];
  for (const [z, y] of outer) { outerL.push(pushV(-hx, y, z)); outerR.push(pushV(hx, y, z)); }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    quad(outerL[i], outerL[j], outerR[j], outerR[i]);
  }
  if (inner) {
    const innerL: number[] = []; const innerR: number[] = [];
    for (const [z, y] of inner) { innerL.push(pushV(-hx, y, z)); innerR.push(pushV(hx, y, z)); }
    const m = inner.length;
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      quad(innerL[j], innerL[i], innerR[i], innerR[j]);
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      quad(outerL[j], outerL[i], innerL[i], innerL[j]);
      quad(outerR[i], outerR[j], innerR[j], innerR[i]);
    }
  } else {
    // Solid stadium: end-cap fans around the centre of each straight.
    for (const side of [-1, 1]) {
      const centre = pushV(side * hx, 0, 0);
      const ring = side < 0 ? outerL : outerR;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        if (side < 0) indices.push(centre, ring[j], ring[i]);
        else indices.push(centre, ring[i], ring[j]);
      }
    }
  }
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  const normals = new Float32Array(positions.length);
  VertexData.ComputeNormals(positions, indices, normals);
  vd.normals = normals;
  vd.uvs = new Float32Array((positions.length / 3) * 2);
  return vd;
}

// ---------------------------------------------------------------------------
// Shared geometry kit (built once per Scene)
// ---------------------------------------------------------------------------

export interface TankGeometryKit {
  scene: Scene;
  hull: Mesh;
  deck: Mesh;
  hullAssembly: Mesh;
  trackBand: Mesh;
  trackPanel: Mesh;
  trackAssembly: Mesh;
  turretBox: Mesh;
  dome: Mesh;
  turretAssembly: Mesh;
  barrelTube: Mesh;
  rim: Mesh;
  hatch: Mesh;
  barrelAssembly: Mesh;
  bore: Mesh;
  mantlet: Mesh;
  wheelMiddle: Mesh;
  wheelCorner: Mesh;
  hubMiddle: Mesh;
  hubCorner: Mesh;
  staticWheels: Mesh;
  staticHubs: Mesh;
  hpBarTrack: Mesh;
  hpBarFill: Mesh;
  trackShoe: Mesh;
  materials: {
    tread: StandardMaterial;
    wheel: StandardMaterial;
    hub: StandardMaterial;
    bore: StandardMaterial;
    shoe: StandardMaterial;
    hpTrack: StandardMaterial;
  };
  dispose(): void;
}

// The HUD palette is intentionally darker than the lit blue enamel.
function tankPaint(hex: string): string {
  return hex === PLAYER_COLORS[0] ? '#368ce0' : hex;
}

function paintMaterial(name: string, scene: Scene, colorHex: string, metalness: number, roughness: number, envMapIntensity?: number): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  mat.diffuseColor.fromHexString(tankPaint(colorHex));
  mat.specularColor.setAll(metalness > 0 ? 0.18 : 0.12);
  mat.roughness = roughness;
  if (envMapIntensity !== undefined && envMapIntensity > 0.2) {
    mat.specularColor.setAll(0.16);
  }
  return mat;
}

function cylinderVertexData(radiusTop: number, radiusBottom: number, height: number, tessellation: number): VertexData {
  return CreateCylinderVertexData({
    height, diameterTop: radiusTop * 2, diameterBottom: radiusBottom * 2,
    tessellation, cap: Mesh.CAP_ALL,
  });
}

function meshFromVertexData(name: string, scene: Scene, vd: VertexData): Mesh {
  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh);
  mesh.isVisible = false;
  return mesh;
}

/** Build a transformed clone of a template's VertexData (merge helper). */
function transformedData(template: Mesh, matrix: Matrix): VertexData {
  const vd = VertexData.ExtractFromMesh(template, true, true);
  vd.transform(matrix);
  return vd;
}

function mergedMesh(name: string, scene: Scene, parts: { data: VertexData }[]): Mesh {
  let acc: VertexData | null = null;
  for (const p of parts) {
    if (!acc) acc = p.data;
    else acc.merge(p.data, false, true, false, true);
  }
  if (!acc) throw new Error(`mergedMesh(${name}): no parts`);
  const mesh = new Mesh(name, scene);
  acc.applyToMesh(mesh);
  mesh.isVisible = false;
  return mesh;
}

/** Bake the same local alignment and parent squash as the spinning wheels.
 * Babylon composes local matrices before their parents. */
function staticWheelParts(
  middle: Mesh, corner: Mesh,
): { data: VertexData }[] {
  const parts: { data: VertexData }[] = [];
  for (const side of [-1, 1]) {
    WHEEL_ZS.forEach((z, wheelIndex) => {
      const isCorner = wheelIndex === 0 || wheelIndex === WHEEL_ZS.length - 1;
      const x = side * (WHEEL_X_OFFSET + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET);
      const yRaw = WHEEL_Y_OFFSET - (isCorner ? 0 : WHEEL_CORNER_RADIUS - MIDDLE_RADIUS);
      const y = yRaw * TRACK_SQUASH_Y + TRACK_GROUP_Y;
      Matrix.RotationZToRef(Math.PI / 2, _m);
      Matrix.ScalingToRef(1, TRACK_SQUASH_Y, TRACK_SQUASH_Z, _m2);
      _m.multiplyToRef(_m2, _m);
      _m.setTranslationFromFloats(x, y, z * TRACK_SQUASH_Z);
      parts.push({ data: transformedData(isCorner ? corner : middle, _m) });
    });
  }
  return parts;
}

/** Keep the low-poly kit for instancing. Only the player needs intermediate
 * samples along both straights. Merge both sides into a single draw. */
function buildTracks(scene: Scene, band?: Mesh, panel?: Mesh): Mesh {
  const parts: { data: VertexData }[] = [];
  for (const side of [-1, 1]) {
    for (const isPanel of [false, true]) {
      const template = isPanel ? panel : band;
      const thickness = isPanel ? TRACK_PANEL_THICKNESS : TRACK_BAND_THICKNESS;
      const data = template ? VertexData.ExtractFromMesh(template, true, true)
        : createTrackLoopVertexData(TRACK_HALF, isPanel ? TRACK_PANEL_RADIUS : TRACK_RADIUS,
          isPanel ? TRACK_PANEL_RADIUS : TRACK_BAND_WIDTH, thickness, TRACK_CURVE_SEGMENTS, 16);
      Matrix.ScalingToRef(1, TRACK_SQUASH_Y, TRACK_SQUASH_Z, _m);
      _m.setTranslationFromFloats(side * (TRACK_X - (TRACK_BAND_THICKNESS - thickness) / 2), TRACK_CENTER_Y, 0);
      data.transform(_m);
      parts.push({ data });
    }
  }
  return mergedMesh('tank-tracks-assembly', scene, parts);
}

export function createTankGeometryKit(scene: Scene): TankGeometryKit {
  const halfStraight = WHEEL_ZS[WHEEL_ZS.length - 1];
  const hull = meshFromVertexData('tank-hull', scene,
    createSlopedHullVertexData(BODY_WIDTH * 1.06, BODY_HEIGHT * 1.04, BODY_DEPTH * 1.38));
  // Wide overhanging fender deck sits cleanly ABOVE the continuous track shoes (zero upper clipping).
  const deck = meshFromVertexData('tank-deck', scene,
    createRoundedBoxVertexData(BODY_WIDTH * 1.66, 0.11, BODY_DEPTH * 1.46, 0.035, 2));
  const fenderLip = meshFromVertexData('tank-fender-lip', scene,
    createRoundedBoxVertexData(TRACK_BAND_THICKNESS + 0.14, 0.085, 0.28, 0.025, 2));
  const rearStowage = meshFromVertexData('tank-rear-stowage', scene,
    createRoundedBoxVertexData(0.32, 0.18, 0.22, 0.04, 2));
  const trackBand = meshFromVertexData('tank-track-band', scene,
    createTrackLoopVertexData(halfStraight, WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH, TRACK_BAND_WIDTH, TRACK_BAND_THICKNESS, TRACK_CURVE_SEGMENTS));
  const trackPanel = meshFromVertexData('tank-track-panel', scene,
    createTrackLoopVertexData(halfStraight, TRACK_PANEL_RADIUS, TRACK_PANEL_RADIUS, TRACK_PANEL_THICKNESS, TRACK_CURVE_SEGMENTS));
  const turretBox = meshFromVertexData('tank-turret-box', scene,
    createFacetedTurretVertexData(TURRET_RADIUS * TURRET_WIDTH_FACTOR * 1.62, TURRET_HEIGHT * 1.24, TURRET_RADIUS * TURRET_DEPTH_FACTOR * 1.66));
  // Dome: retained in kit for interface compatibility (merged into faceted turret collar).
  const dome = meshFromVertexData('tank-dome', scene,
    CreateSphereVertexData({
      segments: TURRET_SMOOTHNESS * 6,
      diameter: TURRET_RADIUS * TURRET_DOME_FACTOR * 1.5,
      slice: Math.min(1, TURRET_DOME_THETA_FACTOR),
    }));
  const barrelTube = meshFromVertexData('tank-barrel', scene,
    cylinderVertexData(BARREL_RADIUS, BARREL_RADIUS * BARREL_END_RADIUS_FACTOR, BARREL_LENGTH + BARREL_EXTENSION - LIP_DEPTH, BARREL_SEGMENTS));
  const rim = meshFromVertexData('tank-rim', scene,
    CreateTorusVertexData({
      diameter: LIP_RADIUS + BORE_RADIUS, thickness: LIP_RADIUS - BORE_RADIUS, tessellation: MUZZLE_RIM_SEGMENTS,
    }));
  const hatch = meshFromVertexData('tank-hatch', scene,
    cylinderVertexData(TURRET_HATCH_RADIUS, TURRET_HATCH_RADIUS, TURRET_HATCH_THICKNESS, TURRET_HATCH_SEGMENTS));
  const bore = meshFromVertexData('tank-bore', scene,
    cylinderVertexData(BORE_RADIUS, BORE_RADIUS, MUZZLE_BORE_THICKNESS, MUZZLE_BORE_SEGMENTS));
  const mantlet = meshFromVertexData('tank-mantlet', scene,
    cylinderVertexData(MANTLET_RADIUS, MANTLET_RADIUS, MANTLET_LENGTH, MANTLET_SEGMENTS));
  const wheelMiddle = meshFromVertexData('tank-wheel', scene,
    cylinderVertexData(MIDDLE_RADIUS, MIDDLE_RADIUS, WHEEL_THICKNESS * 0.8, WHEEL_SEGMENTS));
  const wheelCorner = meshFromVertexData('tank-wheel-corner', scene,
    cylinderVertexData(WHEEL_CORNER_RADIUS, WHEEL_CORNER_RADIUS, WHEEL_THICKNESS * 0.8, WHEEL_SEGMENTS));
  const hubMiddle = meshFromVertexData('tank-hub', scene,
    cylinderVertexData(WHEEL_HUB_RADIUS * 1.36, WHEEL_HUB_RADIUS * 1.36, WHEEL_HUB_THICKNESS * 0.78, WHEEL_HUB_SEGMENTS));
  const hubCorner = meshFromVertexData('tank-hub-corner', scene,
    cylinderVertexData(WHEEL_CORNER_HUB_RADIUS, WHEEL_CORNER_HUB_RADIUS, WHEEL_HUB_THICKNESS * 0.78, WHEEL_HUB_SEGMENTS));
  const hpBarTrack = meshFromVertexData('tank-hp-track', scene,
    CreatePlaneVertexData({ width: 1, height: 1 }));
  const hpBarFill = meshFromVertexData('tank-hp-fill', scene,
    CreatePlaneVertexData({ width: 1, height: 1 }));
  const trackShoe = meshFromVertexData('tank-shoe', scene,
    CreateBoxVertexData({ width: TRACK_BAND_THICKNESS + 0.035, height: SHOE_HEIGHT, depth: SHOE_DEPTH }));

  // Local -Z is forward. Rotate the cylinder and lip from +Y onto -Z.
  const barrelPart = (tpl: Mesh, x: number, y: number, z: number, axialScale = 1): { data: VertexData } => {
    Matrix.ComposeToRef(
      new Vector3(BARREL_SCALE_XZ, axialScale, BARREL_SCALE_XZ),
      Quaternion.RotationAxis(new Vector3(1, 0, 0), -Math.PI / 2),
      new Vector3(x, y, z),
      _m,
    );
    return { data: transformedData(tpl, _m) };
  };

  const hullParts: { data: VertexData }[] = [
    { data: transformedData(hull, Matrix.Translation(0, 0.11, 0)) },
    { data: transformedData(deck, Matrix.Translation(0, 0.39, 0.0)) },
  ];
  const fenderX = TRACK_X + 0.01;
  const fenderHalfZ = (BODY_DEPTH * 1.46) / 2;
  for (const side of [-1, 1]) {
    // Front downward-angled mudguard lip (negative X rotation tips -Z end DOWNWARD over the track).
    Matrix.ComposeToRef(
      new Vector3(1, 1, 1),
      Quaternion.RotationAxis(_AXIS_X, -0.58),
      new Vector3(side * fenderX, 0.34, -fenderHalfZ - 0.09),
      _m,
    );
    hullParts.push({ data: transformedData(fenderLip, _m) });
    // Rear downward-angled mudguard lip (positive X rotation tips +Z end DOWNWARD over the track).
    Matrix.ComposeToRef(
      new Vector3(1, 1, 1),
      Quaternion.RotationAxis(_AXIS_X, 0.58),
      new Vector3(side * fenderX, 0.34, fenderHalfZ + 0.09),
      _m,
    );
    hullParts.push({ data: transformedData(fenderLip, _m) });
    // Twin rear stowage/exhaust blocks sitting cleanly on the rear upper deck.
    hullParts.push({
      data: transformedData(rearStowage, Matrix.Translation(side * (BODY_WIDTH * 0.34), 0.50, BODY_DEPTH * 0.62)),
    });
  }
  fenderLip.dispose(false, false);
  rearStowage.dispose(false, false);
  const hullAssembly = mergedMesh('tank-hull-assembly', scene, hullParts);
  const trackAssembly = buildTracks(scene, trackBand, trackPanel);

  const turretAssembly = mergedMesh('tank-turret-assembly', scene, [
    { data: transformedData(turretBox, Matrix.Translation(0, TURRET_LIFT + 0.18, 0.04)) },
    barrelPart(mantlet, 0, GUN_HEIGHT, MANTLET_Z_OFFSET + 0.06),
    (() => {
      Matrix.ComposeToRef(
        new Vector3(1.85, 2.2, 1.85),
        Quaternion.Identity(),
        new Vector3(0, TURRET_HATCH_Y_OFFSET + 0.20, 0.12),
        _m,
      );
      return { data: transformedData(hatch, _m) };
    })(),
  ]);

  const barrelAssembly = mergedMesh('tank-barrel-assembly', scene, [
    barrelPart(barrelTube, 0, GUN_HEIGHT, BARREL_Z_OFFSET - (BARREL_EXTENSION - LIP_DEPTH) / 2),
    barrelPart(rim, 0, GUN_HEIGHT, MUZZLE_TIP + LIP_DEPTH, BARREL_SCALE_XZ * 0.82),
  ]);

  const staticWheels = mergedMesh('tank-static-wheels', scene, staticWheelParts(wheelMiddle, wheelCorner));
  const staticHubs = mergedMesh('tank-static-hubs', scene, staticWheelParts(hubMiddle, hubCorner));

  const tread = paintMaterial('tank-tread', scene, TREAD_COLOR, TREAD_METALNESS, TREAD_ROUGHNESS);
  const wheel = paintMaterial('tank-wheel', scene, WHEEL_COLOR, 0, 0.85);
  wheel.diffuseColor.fromHexString('#94a0ae');
  wheel.ambientColor.setAll(0.28);
  const hub = paintMaterial('tank-hub', scene, WHEEL_HUB_COLOR, 0, 0.85);
  hub.diffuseColor.fromHexString('#373f4a');
  const boreMat = new StandardMaterial('tank-bore', scene);
  boreMat.diffuseColor.setAll(0);
  boreMat.specularColor.setAll(0);
  boreMat.disableLighting = true;
  const shoe = paintMaterial('tank-shoe', scene, TRACK_SHOE_COLOR, 0.1, 0.85);
  const hpTrack = new StandardMaterial('tank-hp-track', scene);
  hpTrack.emissiveColor.fromHexString(HP_BAR_TRACK_COLOR);
  hpTrack.disableLighting = true;
  hpTrack.alpha = HP_BAR_OPACITY;
  hpTrack.backFaceCulling = false;

  const kit: TankGeometryKit = {
    scene, hull, deck, hullAssembly, trackBand, trackPanel, trackAssembly,
    turretBox, dome, turretAssembly, barrelTube, rim, hatch, barrelAssembly,
    bore, mantlet, wheelMiddle, wheelCorner, hubMiddle, hubCorner,
    staticWheels, staticHubs, hpBarTrack, hpBarFill, trackShoe,
    materials: { tread, wheel, hub, bore: boreMat, shoe, hpTrack },
    dispose() {
      const meshes = [hull, deck, hullAssembly, trackBand, trackPanel, trackAssembly,
        turretBox, dome, turretAssembly, barrelTube, rim, hatch, barrelAssembly,
        bore, mantlet, wheelMiddle, wheelCorner, hubMiddle, hubCorner,
        staticWheels, staticHubs, hpBarTrack, hpBarFill, trackShoe];
      for (const m of meshes) m.dispose(false, false);
      tread.dispose(); wheel.dispose(); hub.dispose(); boreMat.dispose(); shoe.dispose(); hpTrack.dispose();
    },
  };
  return kit;
}

// ---------------------------------------------------------------------------
// Name tags (DynamicTexture)
// ---------------------------------------------------------------------------

export interface NameTagHandle {
  mesh: Mesh;
  material: StandardMaterial;
  texture: DynamicTexture;
  setName(name: string): void;
  setOpacity(opacity: number): void;
  dispose(): void;
}

import type { ICanvasRenderingContext } from '@babylonjs/core/Engines/ICanvas';

function drawNameTag(ctx: ICanvasRenderingContext, name: string): void {
  ctx.clearRect(0, 0, NAME_TAG_CANVAS_WIDTH, NAME_TAG_CANVAS_HEIGHT);
  ctx.font = `${NAME_TAG_FONT_WEIGHT} ${NAME_TAG_FONT_PX}px system-ui, sans-serif`;
  const measured = ctx.measureText(name).width;
  const fontPx = fitNameTagFontPx(measured, NAME_TAG_CANVAS_WIDTH);
  if (fontPx !== NAME_TAG_FONT_PX) ctx.font = `${NAME_TAG_FONT_WEIGHT} ${fontPx}px system-ui, sans-serif`;
  // Babylon's ICanvasRenderingContext omits textAlign/textBaseline; the
  // concrete canvas context (browser + OffscreenCanvas) always has them.
  const full = ctx as unknown as CanvasRenderingContext2D;
  full.textAlign = 'center';
  full.textBaseline = 'middle';
  ctx.lineWidth = NAME_TAG_HALO_LINE_WIDTH_PX;
  ctx.strokeStyle = NAME_TAG_HALO_COLOR;
  ctx.strokeText(name, NAME_TAG_CANVAS_WIDTH / 2, NAME_TAG_CANVAS_HEIGHT / 2);
  ctx.fillStyle = NAME_TAG_TEXT_COLOR;
  ctx.fillText(name, NAME_TAG_CANVAS_WIDTH / 2, NAME_TAG_CANVAS_HEIGHT / 2);
}

export function createNameTag(scene: Scene, name: string, parent?: TransformNode): NameTagHandle {
  const texture = new DynamicTexture('nametag', { width: NAME_TAG_CANVAS_WIDTH, height: NAME_TAG_CANVAS_HEIGHT }, scene, true);
  const ctx = texture.getContext();
  drawNameTag(ctx, name);
  texture.update();
  texture.hasAlpha = true;
  const mat = new StandardMaterial('nametag', scene);
  mat.diffuseTexture = texture;
  mat.useAlphaFromDiffuseTexture = true;
  mat.emissiveColor.setAll(1);
  mat.disableLighting = true;
  mat.backFaceCulling = false;
  mat.alpha = NAME_TAG_MAX_OPACITY;
  const mesh = new Mesh('nametag', scene);
  CreatePlaneVertexData({ width: NAME_TAG_WIDTH, height: NAME_TAG_HEIGHT }).applyToMesh(mesh);
  mesh.material = mat;
  mesh.position.set(0, NAME_TAG_Y_OFFSET, 0);
  mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
  mesh.isPickable = false;
  mesh.renderingGroupId = 2;
  if (parent) mesh.parent = parent;
  let currentName = name;
  return {
    mesh, material: mat, texture,
    setName(next: string) {
      if (next === currentName) return;
      currentName = next;
      drawNameTag(ctx, next);
      texture.update();
    },
    setOpacity(o: number) { mat.alpha = o; mesh.isVisible = o > 0.001; },
    dispose() { mesh.dispose(false, false); mat.dispose(); texture.dispose(); },
  };
}

// ---------------------------------------------------------------------------
// TankRig — full articulated tank (local player + dummies)
// ---------------------------------------------------------------------------

// The shared hpBarView helper returns a fresh object. Retain its result
// across render frames until the underlying health or visibility changes.
export class HealthBarCache {
  private hp = NaN;
  private maxHp = NaN;
  private always = false;
  private view = hpBarView(0);

  read(hp: number, maxHp: number, always: boolean) {
    if (hp !== this.hp || maxHp !== this.maxHp || always !== this.always) {
      this.hp = hp;
      this.maxHp = maxHp;
      this.always = always;
      this.view = hpBarView(hp, maxHp, always);
    }
    return this.view;
  }
}

export interface TankRigOptions {
  color: string;
  name?: string;
  /** Track-shoe belt (local tank only, mirrors TrackShoes.tsx). */
  animatedShoes?: boolean;
  /** Spinning road wheels (vs merged static wheels). */
  spinningWheels?: boolean;
  showNameTag?: boolean;
  showHpBarAlways?: boolean;
  onShadowMesh?: (mesh: Mesh) => void;
}

export class TankRig {
  readonly root: TransformNode;
  readonly scaleNode: TransformNode;
  readonly undercarriageNode: TransformNode;
  readonly juiceNode: TransformNode;
  readonly turretNode: TransformNode;
  readonly barrelNode: TransformNode;
  readonly muzzleNode: TransformNode;
  readonly muzzleTipNode: TransformNode;
  readonly hullMesh: Mesh;
  readonly trackMesh: Mesh;
  readonly turretMesh: Mesh;
  readonly barrelMesh: Mesh;
  readonly boreMesh: Mesh;
  readonly hpBarTrackMesh: Mesh;
  readonly hpBarFillMesh: Mesh;
  readonly nameTag: NameTagHandle | null;
  readonly muzzleLocal = new Vector3(0, GUN_HEIGHT * TURRET_VISUAL_SCALE_Y + TURRET_GROUP_Y_OFFSET, MUZZLE_TIP + TURRET_GROUP_Z_OFFSET);
  shoeMesh: Mesh | null = null;
  onColorChange: ((hex: string) => void) | null = null;

  private readonly kit: TankGeometryKit;
  private readonly scene: Scene;
  private readonly hullMat: StandardMaterial;
  private readonly turretMat: StandardMaterial;
  private readonly barrelMat: StandardMaterial;
  private readonly hpFillMat: StandardMaterial;
  private readonly spinningWheels: boolean;
  private readonly showHpBarAlways: boolean;
  private readonly wheelNodes: TransformNode[] = [];
  private readonly wheelBaseY: number[] = [];
  private readonly travel = [new Float64Array(WHEEL_ZS.length), new Float64Array(WHEEL_ZS.length)];
  private readonly trackRest: Float32Array | null = null;
  private readonly trackPositions: Float32Array | null = null;
  private lastHpColor = '';
  private readonly health = new HealthBarCache();
  private nameTagVisible = true;
  private nameTagChangedAt: number | null = null;
  private lastShoesPhaseL = NaN;
  private lastShoesPhaseR = NaN;
  private disposed = false;
  private shoeMatrixBuffer: Float32Array | null = null;

  constructor(scene: Scene, kit: TankGeometryKit, options: TankRigOptions) {
    this.scene = scene;
    this.kit = kit;
    this.spinningWheels = options.spinningWheels ?? false;
    this.showHpBarAlways = options.showHpBarAlways ?? false;

    this.root = new TransformNode('tank-root', scene);
    this.scaleNode = new TransformNode('tank-scale', scene);
    this.scaleNode.parent = this.root;
    this.undercarriageNode = new TransformNode('tank-undercarriage', scene);
    this.undercarriageNode.parent = this.scaleNode;
    this.juiceNode = new TransformNode('tank-juice', scene);
    this.juiceNode.parent = this.scaleNode;

    this.hullMat = paintMaterial('tank-hull-paint', scene, options.color, HULL_METALNESS, HULL_ROUGHNESS, HULL_ENVMAP_INTENSITY);
    this.turretMat = paintMaterial('tank-turret-paint', scene, options.color, TURRET_METALNESS, TURRET_ROUGHNESS);
    this.turretMat.specularColor.setAll(0.42);
    this.turretMat.specularPower = 24;
    this.barrelMat = paintMaterial('tank-barrel-paint', scene, options.color, 0, 0.6);
    this.barrelMat.specularColor.setAll(0.65);
    this.barrelMat.specularPower = 16;
    this.hpFillMat = new StandardMaterial('tank-hp-fill', scene);
    this.hpFillMat.disableLighting = true;
    this.hpFillMat.alpha = HP_BAR_OPACITY;
    this.hpFillMat.backFaceCulling = false;

    const clone = (template: Mesh, name: string, parent: TransformNode, mat: StandardMaterial): Mesh => {
      const m = template.clone(name, parent) as Mesh;
      m.isVisible = true;
      m.material = mat;
      m.receiveShadows = true;
      return m;
    };

    this.hullMesh = clone(kit.hullAssembly, 'tank-hull', this.juiceNode, this.hullMat);
    if (this.spinningWheels) {
      this.trackMesh = buildTracks(scene);
      this.trackMesh.parent = this.undercarriageNode;
      this.trackMesh.material = kit.materials.tread;
      this.trackMesh.isVisible = this.trackMesh.receiveShadows = true;
      this.trackRest = new Float32Array(this.trackMesh.getVerticesData(VertexBuffer.PositionKind)!);
      this.trackPositions = this.trackRest.slice();
      this.trackMesh.setVerticesData(VertexBuffer.PositionKind, this.trackPositions, true);
      for (const side of [-1, 1]) {
        const group = new TransformNode('tank-wheel-group', scene);
        group.parent = this.undercarriageNode;
        group.scaling.set(1, TRACK_SQUASH_Y, TRACK_SQUASH_Z);
        group.position.set(0, TRACK_GROUP_Y, 0);
        WHEEL_ZS.forEach((z, wheelIndex) => {
          const isCorner = wheelIndex === 0 || wheelIndex === WHEEL_ZS.length - 1;
          const node = new TransformNode('tank-wheel', scene);
          node.parent = group;
          node.position.set(
            side * (WHEEL_X_OFFSET + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET),
            WHEEL_Y_OFFSET - (isCorner ? 0 : WHEEL_CORNER_RADIUS - MIDDLE_RADIUS),
            z,
          );
          const disc = clone(isCorner ? kit.wheelCorner : kit.wheelMiddle, 'tank-wheel-disc', node, kit.materials.wheel);
          disc.receiveShadows = false;
          disc.rotation.z = Math.PI / 2;
          const hub = clone(isCorner ? kit.hubCorner : kit.hubMiddle, 'tank-wheel-hub', node, kit.materials.hub);
          hub.receiveShadows = false;
          hub.rotation.z = Math.PI / 2;
          this.wheelNodes.push(node);
          this.wheelBaseY.push(node.position.y);
        });
      }
    } else {
      this.trackMesh = clone(kit.trackAssembly, 'tank-tracks', this.undercarriageNode, kit.materials.tread);
      clone(kit.staticWheels, 'tank-static-wheels', this.undercarriageNode, kit.materials.wheel);
      clone(kit.staticHubs, 'tank-static-hubs', this.undercarriageNode, kit.materials.hub);
    }

    if (options.animatedShoes) this.buildTrackShoes();

    this.turretNode = new TransformNode('tank-turret', scene);
    this.turretNode.parent = this.juiceNode;
    this.turretNode.position.set(0, TURRET_GROUP_Y_OFFSET, TURRET_GROUP_Z_OFFSET);
    const squashNode = new TransformNode('tank-turret-squash', scene);
    squashNode.parent = this.turretNode;
    squashNode.scaling.set(1, TURRET_VISUAL_SCALE_Y, 1);

    this.barrelNode = new TransformNode('tank-barrel', scene);
    this.barrelNode.parent = squashNode;
    this.turretMesh = clone(kit.turretAssembly, 'tank-turret-mesh', squashNode, this.turretMat);
    this.barrelMesh = clone(kit.barrelAssembly, 'tank-barrel-mesh', this.barrelNode, this.barrelMat);
    this.boreMesh = clone(kit.bore, 'tank-bore', this.barrelNode, kit.materials.bore);
    this.boreMesh.position.set(0, GUN_HEIGHT, BORE_Z);
    this.boreMesh.rotation.x = -Math.PI / 2;
    this.boreMesh.scaling.set(BARREL_SCALE_XZ, BARREL_SCALE_XZ, BARREL_SCALE_XZ);
    this.boreMesh.receiveShadows = false;
    this.barrelMesh.receiveShadows = false;
    this.turretMesh.receiveShadows = false;

    this.muzzleNode = new TransformNode('tank-muzzle', scene);
    this.muzzleNode.parent = this.barrelNode;
    this.muzzleNode.position.set(0, GUN_HEIGHT, MUZZLE_TIP);
    this.muzzleTipNode = this.muzzleNode;

    // Floating HP bar: billboarded track + left-anchored fill, mounted on
    // the scale node (outside juice squash) like the THREE original.
    const hpBarGroup = new TransformNode('tank-hpbar', scene);
    hpBarGroup.parent = this.scaleNode;
    hpBarGroup.position.set(0, HP_BAR_Y_OFFSET + 0.45, 0);
    hpBarGroup.billboardMode = Mesh.BILLBOARDMODE_ALL;
    this.hpBarTrackMesh = clone(kit.hpBarTrack, 'tank-hp-track', hpBarGroup, kit.materials.hpTrack);
    this.hpBarTrackMesh.scaling.set(HP_BAR_WIDTH, HP_BAR_TRACK_HEIGHT, 1);
    this.hpBarTrackMesh.isPickable = false;
    this.hpBarTrackMesh.renderingGroupId = 3;
    this.hpBarTrackMesh.alphaIndex = 0;
    this.hpBarFillMesh = clone(kit.hpBarFill, 'tank-hp-fill', hpBarGroup, this.hpFillMat);
    this.hpBarFillMesh.scaling.set(HP_BAR_WIDTH, HP_BAR_FILL_HEIGHT, 1);
    this.hpBarFillMesh.isPickable = false;
    this.hpBarFillMesh.renderingGroupId = 3;
    this.hpBarFillMesh.alphaIndex = 1;

    this.nameTag = (options.showNameTag ?? true) && options.name
      ? createNameTag(scene, options.name, this.scaleNode)
      : null;

    if (options.onShadowMesh) {
      options.onShadowMesh(this.hullMesh);
      options.onShadowMesh(this.trackMesh);
      options.onShadowMesh(this.turretMesh);
      options.onShadowMesh(this.barrelMesh);
    }
  }

  private buildTrackShoes(): void {
    const shoe = this.kit.trackShoe.clone('tank-shoes', this.undercarriageNode) as Mesh;
    shoe.makeGeometryUnique();
    shoe.isVisible = true;
    shoe.material = this.kit.materials.shoe;
    shoe.isPickable = false;
    shoe.receiveShadows = false;
    // Share the same flattened stadium as the road wheels and band.
    const squash = new TransformNode('tank-shoe-squash', this.scene);
    squash.parent = this.undercarriageNode;
    squash.scaling.set(1, TRACK_SQUASH_Y, TRACK_SQUASH_Z);
    squash.position.set(0, TRACK_GROUP_Y, 0);
    shoe.parent = squash;
    const count = TRACK_SHOE_COUNT * 2;
    this.shoeMatrixBuffer = new Float32Array(count * 16);
    shoe.thinInstanceSetBuffer('matrix', this.shoeMatrixBuffer, 16, false);
    shoe.thinInstanceCount = count;
    shoe.alwaysSelectAsActiveMesh = true;
    this.shoeMesh = shoe;
  }

  private syncTrackShoes(left: number, right: number, wheelOffsets?: readonly number[]): void {
    const mesh = this.shoeMesh;
    const buf = this.shoeMatrixBuffer;
    const loopLen = 2 * SHOE_HALF_LOOP;
    let flexed = false;
    let moved = false;
    for (let side = 0; side < 2; side++) {
      const offsets = this.travel[side];
      let changed = false;
      for (let j = 0; j < WHEEL_ZS.length; j++) {
        const i = side * WHEEL_ZS.length + j;
        const dy = suspensionTravel(wheelOffsets?.[i] ?? 0);
        if (dy === offsets[j]) continue;
        offsets[j] = dy;
        changed = true;
        // All wheels share the inner tangent, one full band width above
        // the floor. Even maximum compression leaves 0.16 units of rubber.
        if (this.wheelNodes[i]) this.wheelNodes[i].position.y = this.wheelBaseY[i] + dy;
      }
      flexed ||= changed;
      if (!mesh || !buf) continue;
      const phase = (side ? right : left) * WHEEL_RADIUS / TRACK_SQUASH_Z;
      if (!changed && phase === (side ? this.lastShoesPhaseR : this.lastShoesPhaseL)) continue;
      if (side === 0) this.lastShoesPhaseL = phase; else this.lastShoesPhaseR = phase;
      moved = true;
      const wrapped = ((phase % loopLen) + loopLen) % loopLen;
      for (let i = 0; i < TRACK_SHOE_COUNT; i++) {
        const d = i * loopLen / TRACK_SHOE_COUNT + wrapped;
        sampleShoe(d, offsets, _v);
        sampleShoe(d - 0.002, offsets, _shoeBefore);
        sampleShoe(d + 0.002, offsets, _shoeAfter);
        const pitch = -Math.atan2(_shoeAfter.y - _shoeBefore.y, _shoeAfter.z - _shoeBefore.z);
        // Clamp the lowest rotated corner, not just the shoe centre.
        const support = (SHOE_HEIGHT * Math.abs(Math.cos(pitch)) + SHOE_DEPTH * Math.abs(Math.sin(pitch))) / 2;
        _v.x = (side ? 1 : -1) * TRACK_X;
        _v.y = Math.max(_v.y, WHEEL_Y_OFFSET - TRACK_RADIUS + support);
        Quaternion.RotationAxisToRef(_AXIS_X, pitch, _q);
        Matrix.ComposeToRef(_v2.setAll(1), _q, _v, _m);
        _m.copyToArray(buf, (side * TRACK_SHOE_COUNT + i) * 16);
      }
    }
    if (moved && mesh) mesh.thinInstanceBufferUpdated('matrix');
    const rest = this.trackRest;
    const pos = this.trackPositions;
    if (!flexed || !rest || !pos) return;
    for (let i = 0; i < rest.length; i += 3) {
      const z = rest[i + 2] / TRACK_SQUASH_Z;
      const dy = beltTravel(z, (rest[i + 1] - TRACK_CENTER_Y) / TRACK_SQUASH_Y, this.travel[rest[i] < 0 ? 0 : 1]);
      pos[i + 1] = Math.max(-TANK_GROUND_Y, rest[i + 1] + dy * TRACK_SQUASH_Y);
    }
    this.trackMesh.updateVerticesData(VertexBuffer.PositionKind, pos, false);
  }

  sync(state: LocalTankRenderState | DummyRenderState, elapsedTime: number): void {
    if (this.disposed) return;
    const isLocal = 'juice' in state;
    const juice = isLocal ? (state as LocalTankRenderState).juice : null;
    const name = state.name;
    if (this.nameTag && name) this.nameTag.setName(name);

    this.root.position.set(state.x, state.y, state.z);
    this.root.rotation.y = state.hullYaw - Math.PI;

    const destroyed = state.aliveChangedAt !== null
      ? destroyedScaleAt(state.aliveChangedAt, elapsedTime, state.alive)
      : (state.alive ? 1 : 0);
    const baseScale = isLocal ? (state as LocalTankRenderState).scale : 1;
    const squash = juice ? 1 - Math.min(IMPACT_SQUASH_MAX, Math.max(0, juice.squash)) : 1;
    const s = Math.max(0, destroyed) * squash * (Number.isFinite(baseScale) && baseScale > 0 ? baseScale : 1);
    // Scale around the contact plane, even when growing or shrinking.
    const airY = Math.max(0, juice?.airY ?? 0);
    this.scaleNode.position.y = TANK_GROUND_Y * s - Math.min(state.y, TANK_GROUND_Y) + FLOOR_GAP;
    this.scaleNode.scaling.setAll(s);
    const lift = s > 0 ? airY / s : 0;
    this.undercarriageNode.position.y = lift;
    let pitch = 0;
    let roll = 0;
    if (juice && airY > 0.02) {
      pitch = Math.max(-0.14, Math.min(0.14, juice.pitch * 0.35));
      roll = Math.max(-0.14, Math.min(0.14, juice.roll * 0.35));
      // Bound the vertical drop of every corner by its horizontal reach
      // times the rotation (|sin a| <= |a|), including the longest shoe.
      const drop = Math.abs(pitch) * (TRACK_HALF + TRACK_RADIUS + SHOE_DEPTH) * TRACK_SQUASH_Z
        + Math.abs(roll) * (TRACK_X + WHEEL_HUB_THICKNESS / 2);
      const limit = drop > lift ? lift / drop : 1;
      pitch *= limit;
      roll *= limit;
    }
    this.undercarriageNode.rotation.set(pitch, 0, roll);
    this.scaleNode.isVisible = s > 0;
    this.root.isVisible = s > 0;

    if (juice) {
      this.juiceNode.rotation.set(juice.pitch, 0, juice.roll);
      this.juiceNode.position.set(0, lift + juice.bob + Math.min(0, juice.squat ?? 0), 0);
      this.barrelNode.rotation.x = juice.recoil;
      this.barrelNode.position.z = Math.max(0, juice.recoil) * 0.85;
    } else {
      this.juiceNode.rotation.set(0, 0, 0);
      this.juiceNode.position.set(0, 0, 0);
    }

    this.turretNode.rotation.y = angleDelta(state.hullYaw, state.turretYaw);

    if (this.spinningWheels && juice) {
      for (let i = 0; i < this.wheelNodes.length; i++) {
        const a = juice.wheelAngles[i];
        if (a !== undefined) this.wheelNodes[i].rotation.x = -a;
      }
    }
    if (juice && (this.spinningWheels || this.shoeMesh)) {
      this.syncTrackShoes(juice.wheelAngleLeft, juice.wheelAngleRight, juice.wheelOffsets);
    }

    // HP bar (billboard planes handle facing; fill is left-anchored).
    const view = this.health.read(state.hp, state.maxHp, this.showHpBarAlways || !isLocal);
    const hpVisible = view.visible && state.alive && s > 0;
    this.hpBarTrackMesh.isVisible = hpVisible;
    this.hpBarFillMesh.isVisible = hpVisible;
    if (hpVisible) {
      this.hpBarFillMesh.scaling.set(HP_BAR_WIDTH * view.fraction, HP_BAR_FILL_HEIGHT, 1);
      this.hpBarFillMesh.position.x = -(HP_BAR_WIDTH * (1 - view.fraction)) / 2;
      if (this.lastHpColor !== view.color) {
        this.lastHpColor = view.color;
        this.hpFillMat.emissiveColor.fromHexString(view.color);
      }
    }

    // The local name already lives in the HUD.
    if (this.nameTag && isLocal) this.nameTag.mesh.isVisible = false;
    else if (this.nameTag) {
      const visible = state.alive;
      if (visible !== this.nameTagVisible) {
        this.nameTagVisible = visible;
        this.nameTagChangedAt = elapsedTime;
      }
      const changedAt = this.nameTagChangedAt ?? elapsedTime;
      const base = state.alive ? nameTagOpacityAt(changedAt, elapsedTime, visible) : 0;
      const opacity = nameTagSpriteOpacity(base, NAME_TAG_MOVING_OPACITY) * NAME_TAG_MAX_OPACITY;
      this.nameTag.setOpacity(state.alive ? opacity : 0);
    }
  }

  setColor(colorHex: string): void {
    this.hullMat.diffuseColor.fromHexString(tankPaint(colorHex));
    this.turretMat.diffuseColor.fromHexString(tankPaint(colorHex));
    this.barrelMat.diffuseColor.fromHexString(tankPaint(colorHex));
    if (this.onColorChange) this.onColorChange(colorHex);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.nameTag?.dispose();
    this.hullMat.dispose();
    this.turretMat.dispose();
    this.barrelMat.dispose();
    this.hpFillMat.dispose();
    this.root.dispose(false, false);
  }
}

// ---------------------------------------------------------------------------
// RemoteTankPool — ThinInstance tanks for up to ~300 peers
// ---------------------------------------------------------------------------

const REMOTE_MAX = 512;
const TAG_POOL_MAX = 32;
const PAINTED_PARTS = [0, 4, 5];

interface TagSlot {
  handle: NameTagHandle;
  hpTrack: Mesh;
  hpFill: Mesh;
  hpFillMat: StandardMaterial;
  peerId: string;
  lastHpColor: string;
  health: HealthBarCache;
  active: boolean;
}

const _rotQ = new Quaternion(0, 0, 0, 1);
const _scaleV = new Vector3(1, 1, 1);
const _transV = new Vector3(0, 0, 0);
const _ZERO_V = new Vector3(0, 0, 0);

export class RemoteTankPool {
  private readonly scene: Scene;
  private readonly kit: TankGeometryKit;
  private readonly parts: { mesh: Mesh; matrices: Float32Array; colors: Float32Array | null; casts: boolean }[] = [];
  private readonly hullPart: { matrices: Float32Array; colors: Float32Array };
  private readonly tagSlots: TagSlot[] = [];
  private readonly tagByPeer = new Map<string, TagSlot>();
  private readonly turretGroupM = new Matrix();
  private readonly squashM = new Matrix();
  private readonly boreLocalM = new Matrix();
  private readonly chainM = new Matrix();
  private readonly turretChainM = new Matrix();
  private readonly barrelChainM = new Matrix();
  private disposed = false;

  constructor(scene: Scene, kit: TankGeometryKit, onShadowMesh?: (mesh: Mesh) => void) {
    this.scene = scene;
    this.kit = kit;
    Matrix.TranslationToRef(0, TURRET_GROUP_Y_OFFSET, TURRET_GROUP_Z_OFFSET, this.turretGroupM);
    Matrix.ScalingToRef(1, TURRET_VISUAL_SCALE_Y, 1, this.squashM);
    tankBoreTransform(this.boreLocalM);

    const makePart = (
      template: Mesh, name: string, mat: StandardMaterial, casts: boolean, colored: boolean,
    ): { mesh: Mesh; matrices: Float32Array; colors: Float32Array } => {
      // Babylon stores instance attributes on Geometry. Sharing the kit's
      // vertex bindings lets the next pool replace this pool's matrices.
      const mesh = template.clone(name, null) as Mesh;
      mesh.makeGeometryUnique();
      mesh.isVisible = false;
      mesh.material = mat;
      mesh.receiveShadows = true;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      const matrices = new Float32Array(REMOTE_MAX * 16);
      mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
      mesh.thinInstanceCount = 0;
      let colors: Float32Array = new Float32Array(0);
      if (colored) {
        colors = new Float32Array(REMOTE_MAX * 4);
        mesh.thinInstanceRegisterAttribute('color', 4);
        mesh.thinInstanceSetBuffer('color', colors, 4, false);
      }
      if (casts && onShadowMesh) onShadowMesh(mesh);
      this.parts.push({ mesh, matrices, colors: colored ? colors : null, casts });
      return { mesh, matrices, colors };
    };

    const hullMat = paintMaterial('remote-hull', scene, '#ffffff', HULL_METALNESS, HULL_ROUGHNESS);
    const turretMat = paintMaterial('remote-turret', scene, '#ffffff', TURRET_METALNESS, TURRET_ROUGHNESS);
    const barrelMat = paintMaterial('remote-barrel', scene, '#ffffff', 0, 0.6);

    const hull = makePart(kit.hullAssembly, 'remote-hull', hullMat, true, true);
    this.hullPart = hull;
    makePart(kit.trackAssembly, 'remote-tracks', kit.materials.tread, true, false);
    makePart(kit.staticWheels, 'remote-wheels', kit.materials.wheel, false, false);
    makePart(kit.staticHubs, 'remote-hubs', kit.materials.hub, false, false);
    makePart(kit.turretAssembly, 'remote-turret', turretMat, true, true);
    makePart(kit.barrelAssembly, 'remote-barrel', barrelMat, true, true);
    makePart(kit.bore, 'remote-bore', kit.materials.bore, false, false);

    void this.hullPart;
  }

  private acquireTag(peerId: string, name: string): TagSlot | null {
    const existing = this.tagByPeer.get(peerId);
    if (existing) { existing.handle.setName(name); return existing; }
    if (this.tagSlots.length >= TAG_POOL_MAX) return null;
    const parent = new TransformNode('remote-tag-root', this.scene);
    const handle = createNameTag(this.scene, name, parent);
    handle.mesh.billboardMode = Mesh.BILLBOARDMODE_NONE;
    handle.mesh.renderingGroupId = 2;
    const hpTrack = this.kit.hpBarTrack.clone('remote-hp-track', parent) as Mesh;
    hpTrack.material = this.kit.materials.hpTrack;
    hpTrack.scaling.set(HP_BAR_WIDTH, HP_BAR_TRACK_HEIGHT, 1);
    hpTrack.position.set(0, HP_BAR_Y_OFFSET, 0);
    parent.billboardMode = Mesh.BILLBOARDMODE_ALL;
    hpTrack.isPickable = false;
    hpTrack.renderingGroupId = 3;
    hpTrack.alphaIndex = 0;
    const hpFillMat = new StandardMaterial('remote-hp-fill', this.scene);
    hpFillMat.disableLighting = true;
    hpFillMat.alpha = HP_BAR_OPACITY;
    hpFillMat.backFaceCulling = false;
    const hpFill = this.kit.hpBarFill.clone('remote-hp-fill', parent) as Mesh;
    hpFill.material = hpFillMat;
    hpFill.scaling.set(HP_BAR_WIDTH, HP_BAR_FILL_HEIGHT, 1);
    hpFill.position.set(0, HP_BAR_Y_OFFSET, 0);
    hpFill.alphaIndex = 1;
    hpFill.isPickable = false;
    hpFill.renderingGroupId = 3;
    const slot: TagSlot = { handle, hpTrack, hpFill, hpFillMat, peerId, lastHpColor: '', health: new HealthBarCache(), active: true };
    this.tagSlots.push(slot);
    this.tagByPeer.set(peerId, slot);
    return slot;
  }

  private releaseInactiveTags(): void {
    for (let i = this.tagSlots.length - 1; i >= 0; i--) {
      const slot = this.tagSlots[i];
      if (!slot.active) {
        slot.handle.dispose();
        slot.hpFillMat.dispose();
        slot.hpTrack.dispose(false, false);
        slot.hpFill.dispose(false, false);
        this.tagByPeer.delete(slot.peerId);
        this.tagSlots.splice(i, 1);
      }
    }
  }

  /**
   * Write all visible remote instances. cameraPos is the raw camera XZ;
   * LOD focus applies the shipped CAMERA offsets (same as renderLod).
   * Returns true when any tank moved or juice is oscillating (the
   * caller uses it to refresh shadow maps).
   */
  sync(
    remotes: readonly RemoteTankRenderState[],
    cameraPos: { x: number; z: number },
    elapsedTime: number,
  ): boolean {
    if (this.disposed) return false;
    let anyActive = false;
    let count = 0;
    for (const slot of this.tagSlots) slot.active = false;
    const turretGroupM = this.turretGroupM;
    const squashM = this.squashM;
    const boreLocalM = this.boreLocalM;
    const chain = this.chainM;
    const turretChain = this.turretChainM;
    const barrelChain = this.barrelChainM;

    for (const r of remotes) {
      if (count >= REMOTE_MAX) break;
      const distSq = distSqToCameraFocus(r.x, r.z, cameraPos.x, cameraPos.z, CAMERA_X_OFFSET, CAMERA_Z_OFFSET);
      const lod = classifyRenderLod(distSq, r.alive);
      if (lod === 'culled') continue;

      const destroyed = r.aliveChangedAt !== null
        ? destroyedScaleAt(r.aliveChangedAt, elapsedTime, r.alive)
        : (r.alive ? 1 : 0);
      const scale = Math.max(0, destroyed);
      if (scale <= 0.001 && !r.alive) continue;

      const hullYawLocal = r.hullYaw - Math.PI;
      const turretYawLocal = angleDelta(r.hullYaw, r.turretYaw);
      const y = Math.max(0, r.y - TANK_GROUND_Y) + TANK_GROUND_Y * scale + FLOOR_GAP + Math.max(0, r.juice?.airY ?? 0);

      // Hull-space base matrix.
      Quaternion.RotationAxisToRef(_AXIS_Y, hullYawLocal, _rotQ);
      _scaleV.setAll(scale);
      _transV.set(r.x, y, r.z);
      Matrix.ComposeToRef(_scaleV, _rotQ, _transV, _m);

      const juice = r.juice;
      if (juice && (Math.abs(juice.pitch) > 0.002 || Math.abs(juice.roll) > 0.002 || Math.abs(juice.bob) > 0.002)) anyActive = true;
      if (r.moving || Math.abs(r.speed) > 0.01) anyActive = true;

      // Hull, tracks, wheels and hubs share the grounded chassis transform.
      for (let part = 0; part < 4; part++) _m.copyToArray(this.parts[part].matrices, count * 16);

      // Turret chain: T(group) * Ry(turretYaw) * S(1,SY,1), then the
      // barrel node on top (Rx recoil + Z kick), then the bore offset.
      Quaternion.RotationAxisToRef(_AXIS_Y, turretYawLocal, _q2);
      Matrix.ComposeToRef(_v2.set(1, 1, 1), _q2, _ZERO_V, turretChain);
      turretChain.multiplyToRef(turretGroupM, turretChain);
      squashM.multiplyToRef(turretChain, turretChain);
      turretChain.multiplyToRef(_m, turretChain);
      turretChain.copyToArray(this.parts[4].matrices, count * 16);

      const recoil = juice ? juice.recoil : 0;
      Quaternion.RotationAxisToRef(_AXIS_X, recoil, _q2);
      _v.set(0, 0, Math.max(0, recoil) * 0.85);
      Matrix.ComposeToRef(_v2.set(1, 1, 1), _q2, _v, _m2);
      _m2.multiplyToRef(turretChain, barrelChain);
      barrelChain.copyToArray(this.parts[5].matrices, count * 16);
      boreLocalM.multiplyToRef(barrelChain, chain);
      chain.copyToArray(this.parts[6].matrices, count * 16);

      // Per-instance hull colour (hull/turret/barrel templates).
      _color.fromHexString(tankPaint(r.color));
      for (const pi of PAINTED_PARTS) {
        const part = this.parts[pi];
        if (part.colors) {
          part.colors[count * 4] = _color.r;
          part.colors[count * 4 + 1] = _color.g;
          part.colors[count * 4 + 2] = _color.b;
          part.colors[count * 4 + 3] = 1;
        }
      }

      // Near/detail tags + HP bars only.
      if (lod === 'near' || lod === 'detail') {
        const slot = this.acquireTag(r.peerId, r.name);
        if (slot) {
          slot.active = true;
          const rootNode = slot.handle.mesh.parent as TransformNode;
          rootNode.position.set(r.x, y, r.z);

          const view = slot.health.read(r.hp, r.maxHp, true);
          const showBar = view.visible && r.alive && scale > 0;
          slot.hpTrack.isVisible = showBar;
          slot.hpFill.isVisible = showBar;
          if (showBar) {
            slot.hpFill.scaling.set(HP_BAR_WIDTH * view.fraction, HP_BAR_FILL_HEIGHT, 1);
            slot.hpFill.position.x = -(HP_BAR_WIDTH * (1 - view.fraction)) / 2;
            if (slot.lastHpColor !== view.color) {
              slot.lastHpColor = view.color;
              slot.hpFillMat.emissiveColor.fromHexString(view.color);
            }
          }
          const nameVisible = !r.moving && r.alive;
          const base = nameVisible ? 1 : 0;
          slot.handle.setOpacity(nameTagSpriteOpacity(base, NAME_TAG_MOVING_OPACITY) * NAME_TAG_MAX_OPACITY);
          slot.handle.setName(r.name);
        }
      }

      count++;
    }

    this.releaseInactiveTags();

    for (const part of this.parts) {
      part.mesh.isVisible = count > 0;
      part.mesh.thinInstanceCount = count;
      if (count > 0) {
        part.mesh.thinInstanceBufferUpdated('matrix');
        if (part.colors) part.mesh.thinInstanceBufferUpdated('color');
      }
    }
    return anyActive;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const slot of this.tagSlots) {
      slot.handle.dispose();
      slot.hpFillMat.dispose();
      slot.hpTrack.dispose(false, false);
      slot.hpFill.dispose(false, false);
    }
    this.tagSlots.length = 0;
    this.tagByPeer.clear();
    for (const part of this.parts) {
      part.mesh.dispose(false, false);
    }
    this.parts.length = 0;
  }
}

export { TANK_GROUND_Y as REMOTE_TANK_GROUND_Y };
