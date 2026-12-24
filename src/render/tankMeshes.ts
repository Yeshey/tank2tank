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
  HULL_METALNESS, HULL_ROUGHNESS, MANTLET_LENGTH, MANTLET_RADIUS,
  MANTLET_SEGMENTS, MANTLET_Z_OFFSET, MUZZLE_BORE_INSET,
  MUZZLE_BORE_RADIUS_FACTOR, MUZZLE_BORE_SEGMENTS, MUZZLE_BORE_THICKNESS,
  MUZZLE_RIM_SEGMENTS, NAME_TAG_CANVAS_HEIGHT, NAME_TAG_CANVAS_WIDTH,
  NAME_TAG_FONT_PX, NAME_TAG_FONT_WEIGHT, NAME_TAG_HALO_COLOR, NAME_TAG_HALO_LINE_WIDTH_PX,
  NAME_TAG_MAX_OPACITY, NAME_TAG_MOVING_OPACITY, NAME_TAG_TEXT_COLOR,
  NAME_TAG_WIDTH, TRACK_CURVE_SEGMENTS,
  TREAD_COLOR,
  TREAD_METALNESS, TREAD_ROUGHNESS, TURRET_DEPTH_FACTOR, TURRET_DOME_FACTOR,
  TURRET_DOME_THETA_FACTOR,
  TURRET_GROUP_Y_OFFSET, TURRET_GROUP_Z_OFFSET, TURRET_HATCH_RADIUS, TURRET_HATCH_SEGMENTS,
  TURRET_HATCH_THICKNESS,
  TURRET_HEIGHT, TURRET_METALNESS, TURRET_RADIUS, TURRET_ROUGHNESS, TURRET_SMOOTHNESS,
  TURRET_VISUAL_SCALE_Y, TURRET_WIDTH_FACTOR, WHEEL_COLOR,
  WHEEL_HUB_COLOR, WHEEL_HUB_SEGMENTS,
  WHEEL_HUB_THICKNESS, WHEEL_RADIUS, WHEEL_SEGMENTS,
  WHEEL_ZS, destroyedScaleAt, fitNameTagFontPx, hpBarView, nameTagOpacityAt,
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
const BARREL_EXTENSION = 0.50;
const BARREL_SCALE_XZ = 0.64;
const TURRET_LIFT = 0.22;
const GUN_HEIGHT = BARREL_Y_OFFSET + TURRET_LIFT;
const MUZZLE_TIP = BARREL_Z_OFFSET - BARREL_LENGTH / 2 - BARREL_EXTENSION;
const BORE_RADIUS = BARREL_RADIUS * MUZZLE_BORE_RADIUS_FACTOR;
const LIP_RADIUS = BARREL_RADIUS * 1.04;
const LIP_DEPTH = (LIP_RADIUS - BORE_RADIUS) * BARREL_SCALE_XZ / 2;
const BORE_Z = MUZZLE_TIP + LIP_DEPTH - MUZZLE_BORE_INSET;

export function tankBoreTransform(out: Matrix): void {
  Matrix.ComposeToRef(
    _v2.setAll(BARREL_SCALE_XZ),
    Quaternion.RotationAxisToRef(_AXIS_X, -Math.PI / 2, _q),
    _v.set(0, GUN_HEIGHT, BORE_Z), out,
  );
}

// Reference continuous track loop: 3 lower road wheels along the flat ground
// contact run and 2 elevated corner wheels (front drive sprocket & rear idler),
// wrapped by an angled-end trapezoidal track belt.
const TRACK_SQUASH_Y = 0.66;
const TRACK_SQUASH_Z = 0.74;
const ROAD_WHEEL_RADIUS = 0.255;
const CORNER_WHEEL_RADIUS = 0.260;
const ROAD_HUB_RADIUS = ROAD_WHEEL_RADIUS * 0.48;
const CORNER_HUB_RADIUS = CORNER_WHEEL_RADIUS * 0.48;
const BELT_BAND_WIDTH = 0.115;
const CORNER_WHEEL_LIFT = 0.38;
const TRACK_RADIUS = ROAD_WHEEL_RADIUS + BELT_BAND_WIDTH;
const TRACK_PANEL_OUTER = TRACK_RADIUS - 0.014;
const TRACK_HALF = WHEEL_ZS[WHEEL_ZS.length - 1];
const TRACK_MID_HALF = WHEEL_ZS[WHEEL_ZS.length - 2];
const TRACK_SLOPE_ANGLE = Math.atan2(CORNER_WHEEL_LIFT, TRACK_HALF - TRACK_MID_HALF);
const TRACK_SLOPE_LEN = Math.hypot(TRACK_HALF - TRACK_MID_HALF, CORNER_WHEEL_LIFT);
const TRACK_LO_Y = 0;
const TRACK_HI_Y = TRACK_LO_Y + CORNER_WHEEL_LIFT;
// Seat the flat bottom run of the belt (TRACK_LO_Y - TRACK_RADIUS) cleanly at -TANK_GROUND_Y.
const TRACK_GROUP_Y = TRACK_RADIUS * TRACK_SQUASH_Y - TANK_GROUND_Y;
const TRACK_SHOE_COLOR = '#48515c';
const TRACK_SHOE_COUNT = 34;
const TRACK_CENTER_Y = TRACK_GROUP_Y;
const TRACK_BAND_W_VIS = 0.42;
const TRACK_PANEL_W_VIS = 0.24;
const TRACK_X = BODY_WIDTH * 0.44 + TRACK_BAND_W_VIS * 0.34;
// Place slim wheel discs recessed cleanly INSIDE the outer edge of the charcoal
// track band (embedded into the dark backing panel so no barrel side pokes out).
const WHEEL_DISC_W = 0.11;
const WHEEL_HUB_W = 0.135;
const WHEEL_X = TRACK_X + 0.095;
const SHOE_HEIGHT = 0.048;
const SHOE_DEPTH = 0.125;
const FLOOR_GAP = 0.006;
const TRACK_LOOP_LEN =
  2 * Math.PI * TRACK_RADIUS + 2 * TRACK_SLOPE_LEN + 2 * TRACK_HALF + 2 * TRACK_MID_HALF;
const _shoeBefore = new Vector3();
const _shoeAfter = new Vector3();

function wheelRestY(wheelIndex: number): number {
  const isCorner = wheelIndex === 0 || wheelIndex === WHEEL_ZS.length - 1;
  return isCorner ? TRACK_HI_Y : TRACK_LO_Y;
}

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
  const t = Math.min(1, -relativeY / TRACK_RADIUS);
  return top + (bottom - top) * t * t * (3 - 2 * t);
}

/** Sample a point along the closed angled-end trapezoidal track loop
 *  (unsquashed track space) parameterized by arc length `distance`. */
function sampleTrackLoopPoint(distance: number, r: number, out: Vector3): void {
  const s = TRACK_SLOPE_ANGLE;
  const l1 = r * s;
  const l2 = TRACK_SLOPE_LEN;
  const l3 = r * (Math.PI - s);
  const l4 = 2 * TRACK_HALF;
  const l5 = l3;
  const l6 = l2;
  const l7 = l1;
  const l8 = 2 * TRACK_MID_HALF;
  const total = l1 + l2 + l3 + l4 + l5 + l6 + l7 + l8;
  let d = ((distance % total) + total) % total;
  let z = 0;
  let y = 0;
  if (d < l1) {
    const a = -Math.PI / 2 + d / r;
    z = TRACK_MID_HALF + r * Math.cos(a);
    y = TRACK_LO_Y + r * Math.sin(a);
  } else if ((d -= l1) < l2) {
    const u = d / l2;
    const a = -Math.PI / 2 + s;
    const ox = r * Math.cos(a);
    const oy = r * Math.sin(a);
    z = TRACK_MID_HALF + (TRACK_HALF - TRACK_MID_HALF) * u + ox;
    y = TRACK_LO_Y + CORNER_WHEEL_LIFT * u + oy;
  } else if ((d -= l2) < l3) {
    const a = -Math.PI / 2 + s + d / r;
    z = TRACK_HALF + r * Math.cos(a);
    y = TRACK_HI_Y + r * Math.sin(a);
  } else if ((d -= l3) < l4) {
    const u = d / l4;
    z = TRACK_HALF - 2 * TRACK_HALF * u;
    y = TRACK_HI_Y + r;
  } else if ((d -= l4) < l5) {
    const a = Math.PI / 2 + d / r;
    z = -TRACK_HALF + r * Math.cos(a);
    y = TRACK_HI_Y + r * Math.sin(a);
  } else if ((d -= l5) < l6) {
    const u = d / l6;
    const a = 1.5 * Math.PI - s;
    const ox = r * Math.cos(a);
    const oy = r * Math.sin(a);
    z = -TRACK_HALF + (TRACK_HALF - TRACK_MID_HALF) * u + ox;
    y = TRACK_HI_Y - CORNER_WHEEL_LIFT * u + oy;
  } else if ((d -= l6) < l7) {
    const a = 1.5 * Math.PI - s + d / r;
    z = -TRACK_MID_HALF + r * Math.cos(a);
    y = TRACK_LO_Y + r * Math.sin(a);
  } else {
    d -= l7;
    const u = l8 > 0 ? d / l8 : 0;
    z = -TRACK_MID_HALF + 2 * TRACK_MID_HALF * u;
    y = TRACK_LO_Y - r;
  }
  out.set(0, y, z);
}

function sampleShoe(distance: number, offsets: Float64Array, out: Vector3): void {
  sampleTrackLoopPoint(distance, TRACK_RADIUS, out);
  const relY = out.y - (TRACK_LO_Y + CORNER_WHEEL_LIFT * 0.5);
  out.y += beltTravel(out.z, relY, offsets);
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
  // Prominent sloped front glacis rising into a crisp horizontal turret deck.
  const profile: [number, number][] = [
    [-hz * 0.86, -h * 0.34], // lower front chin
    [hz * 0.86, -h * 0.34],  // lower rear belly
    [hz * 1.0, h * 0.42],    // rear upper transom
    [hz * 0.84, h * 0.62],   // rear upper deck bevel
    [-hz * 0.24, h * 0.62],  // top of sloped glacis (raised deck step)
    [-hz * 1.02, h * 0.04],  // front glacis nose (cleanly visible between fenders)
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
  const yBot = -h * 0.46;
  const yMid = h * 0.38;
  const yTop = h * 0.54;
  const layers: { y: number; sx: number; sz: number }[] = [
    { y: yBot, sx: 1.0, sz: 1.0 },
    { y: yMid, sx: 0.92, sz: 0.93 },
    { y: yTop, sx: 0.80, sz: 0.83 },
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

/** Angled-end trapezoidal ring & backing panel wrapping the lower road wheels
 *  and elevated front/rear corner wheels. Geometry is in tank space: shape
 *  plane = ZY (x of the loop = tank Z, y = tank Y), extruded along tank X by
 *  `thickness`. When `bandWidth >= outerRadius` the inner hole vanishes (solid
 *  recessed backing panel). When `cornerLift === 0` this degenerates to a flat
 *  stadium. */
export function createTrackLoopVertexData(
  halfStraight: number,
  outerRadius: number,
  bandWidth: number,
  thickness: number,
  curveSegments: number,
  straightSegments = 1,
  innerHalf = TRACK_MID_HALF,
  cornerLift = CORNER_WHEEL_LIFT,
): VertexData {
  const zEnd = halfStraight > 0 ? halfStraight : 0;
  const zMid = Math.max(0, Math.min(zEnd, innerHalf));
  const lift = Math.max(0, cornerLift);
  const rOut = outerRadius > 0 ? outerRadius : 0.01;
  const thick = thickness > 0 ? thickness : 0.01;
  const rIn = rOut - bandWidth;
  const seg = Math.max(3, Math.round(curveSegments));
  const knuckleSeg = Math.max(2, Math.round(seg / 3));
  const slope = lift > 1e-6 && zEnd > zMid ? Math.atan2(lift, zEnd - zMid) : 0;
  // Convex-hull outline points (z, y), CCW seen from +X.
  const outline = (r: number): [number, number][] => {
    const pts: [number, number][] = [];
    if (slope <= 1e-6) {
      for (let i = 0; i <= seg; i++) {
        const t = -Math.PI / 2 + (i / seg) * Math.PI;
        pts.push([zEnd + r * Math.cos(t), r * Math.sin(t)]);
      }
      for (let i = 1; i < straightSegments; i++) pts.push([zEnd * (1 - 2 * i / straightSegments), r]);
      for (let i = 0; i <= seg; i++) {
        const t = Math.PI / 2 + (i / seg) * Math.PI;
        pts.push([-zEnd + r * Math.cos(t), r * Math.sin(t)]);
      }
      for (let i = 1; i < straightSegments; i++) pts.push([zEnd * (2 * i / straightSegments - 1), -r]);
      return pts;
    }
    const rearTangent = -Math.PI / 2 + slope;
    const frontTangent = 1.5 * Math.PI - slope;
    // 1. Rear lower knuckle arc around (+zMid, 0)
    for (let i = 0; i <= knuckleSeg; i++) {
      const t = -Math.PI / 2 + (i / knuckleSeg) * slope;
      pts.push([zMid + r * Math.cos(t), r * Math.sin(t)]);
    }
    // 2. Rear elevated sprocket arc around (+zEnd, lift)
    for (let i = 0; i <= seg; i++) {
      const t = rearTangent + (i / seg) * (Math.PI / 2 - rearTangent);
      pts.push([zEnd + r * Math.cos(t), lift + r * Math.sin(t)]);
    }
    // 3. Top straight from +zEnd to -zEnd at y = lift + r
    for (let i = 1; i < straightSegments; i++) {
      pts.push([zEnd * (1 - 2 * i / straightSegments), lift + r]);
    }
    // 4. Front elevated sprocket arc around (-zEnd, lift)
    for (let i = 0; i <= seg; i++) {
      const t = Math.PI / 2 + (i / seg) * (frontTangent - Math.PI / 2);
      pts.push([-zEnd + r * Math.cos(t), lift + r * Math.sin(t)]);
    }
    // 5. Front lower knuckle arc around (-zMid, 0)
    for (let i = 0; i <= knuckleSeg; i++) {
      const t = frontTangent + (i / knuckleSeg) * slope;
      pts.push([-zMid + r * Math.cos(t), r * Math.sin(t)]);
    }
    // 6. Bottom ground straight from -zMid to +zMid at y = -r
    for (let i = 1; i < straightSegments; i++) {
      pts.push([zMid * (2 * i / straightSegments - 1), -r]);
    }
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
    // Solid backing panel: end-cap fans around the convex centre.
    const centreY = lift * 0.5;
    for (const side of [-1, 1]) {
      const centre = pushV(side * hx, centreY, 0);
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
      const x = side * WHEEL_X;
      const yRaw = wheelRestY(wheelIndex);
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
      const thickness = isPanel ? TRACK_PANEL_W_VIS : TRACK_BAND_W_VIS;
      const data = template ? VertexData.ExtractFromMesh(template, true, true)
        : createTrackLoopVertexData(TRACK_HALF, isPanel ? TRACK_PANEL_OUTER : TRACK_RADIUS,
          isPanel ? TRACK_PANEL_OUTER : BELT_BAND_WIDTH, thickness, TRACK_CURVE_SEGMENTS, 16);
      Matrix.ScalingToRef(1, TRACK_SQUASH_Y, TRACK_SQUASH_Z, _m);
      _m.setTranslationFromFloats(side * (TRACK_X - (TRACK_BAND_W_VIS - thickness) / 2), TRACK_CENTER_Y, 0);
      data.transform(_m);
      parts.push({ data });
    }
  }
  return mergedMesh('tank-tracks-assembly', scene, parts);
}

export function createTankGeometryKit(scene: Scene): TankGeometryKit {
  const halfStraight = WHEEL_ZS[WHEEL_ZS.length - 1];
  const hull = meshFromVertexData('tank-hull', scene,
    createSlopedHullVertexData(BODY_WIDTH * 0.90, BODY_HEIGHT * 1.12, BODY_DEPTH * 1.32));
  // Left & right side fenders sit cleanly ABOVE the continuous tracks while
  // leaving the center sloped front glacis clearly visible between them.
  const fenderLength = BODY_DEPTH * 1.36;
  const deck = meshFromVertexData('tank-deck', scene,
    createRoundedBoxVertexData(TRACK_BAND_W_VIS + 0.14, 0.095, fenderLength, 0.03, 2));
  const fenderLip = meshFromVertexData('tank-fender-lip', scene,
    createRoundedBoxVertexData(TRACK_BAND_W_VIS + 0.14, 0.08, 0.25, 0.025, 2));
  const rearStowage = meshFromVertexData('tank-rear-stowage', scene,
    createRoundedBoxVertexData(0.24, 0.18, 0.20, 0.035, 2));
  const trackBand = meshFromVertexData('tank-track-band', scene,
    createTrackLoopVertexData(halfStraight, TRACK_RADIUS, BELT_BAND_WIDTH, TRACK_BAND_W_VIS, TRACK_CURVE_SEGMENTS));
  const trackPanel = meshFromVertexData('tank-track-panel', scene,
    createTrackLoopVertexData(halfStraight, TRACK_PANEL_OUTER, TRACK_PANEL_OUTER, TRACK_PANEL_W_VIS, TRACK_CURVE_SEGMENTS));
  const turretBox = meshFromVertexData('tank-turret-box', scene,
    createFacetedTurretVertexData(TURRET_RADIUS * TURRET_WIDTH_FACTOR * 1.48, TURRET_HEIGHT * 1.54, TURRET_RADIUS * TURRET_DEPTH_FACTOR * 1.56));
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
      diameter: LIP_RADIUS + BORE_RADIUS, thickness: Math.max(0.02, LIP_RADIUS - BORE_RADIUS), tessellation: MUZZLE_RIM_SEGMENTS,
    }));
  const hatch = meshFromVertexData('tank-hatch', scene,
    cylinderVertexData(TURRET_HATCH_RADIUS, TURRET_HATCH_RADIUS, TURRET_HATCH_THICKNESS, TURRET_HATCH_SEGMENTS));
  const bore = meshFromVertexData('tank-bore', scene,
    cylinderVertexData(BORE_RADIUS, BORE_RADIUS, MUZZLE_BORE_THICKNESS, MUZZLE_BORE_SEGMENTS));
  const mantlet = meshFromVertexData('tank-mantlet', scene,
    cylinderVertexData(MANTLET_RADIUS * 0.90, MANTLET_RADIUS * 0.90, MANTLET_LENGTH, MANTLET_SEGMENTS));
  const wheelMiddle = meshFromVertexData('tank-wheel', scene,
    cylinderVertexData(ROAD_WHEEL_RADIUS, ROAD_WHEEL_RADIUS, WHEEL_DISC_W, WHEEL_SEGMENTS));
  const wheelCorner = meshFromVertexData('tank-wheel-corner', scene,
    cylinderVertexData(CORNER_WHEEL_RADIUS, CORNER_WHEEL_RADIUS, WHEEL_DISC_W, WHEEL_SEGMENTS));
  const hubMiddle = meshFromVertexData('tank-hub', scene,
    cylinderVertexData(ROAD_HUB_RADIUS, ROAD_HUB_RADIUS, WHEEL_HUB_W, WHEEL_HUB_SEGMENTS));
  const hubCorner = meshFromVertexData('tank-hub-corner', scene,
    cylinderVertexData(CORNER_HUB_RADIUS, CORNER_HUB_RADIUS, WHEEL_HUB_W, WHEEL_HUB_SEGMENTS));
  const hpBarTrack = meshFromVertexData('tank-hp-track', scene,
    CreatePlaneVertexData({ width: 1, height: 1 }));
  const hpBarFill = meshFromVertexData('tank-hp-fill', scene,
    CreatePlaneVertexData({ width: 1, height: 1 }));
  const trackShoe = meshFromVertexData('tank-shoe', scene,
    CreateBoxVertexData({ width: TRACK_BAND_W_VIS + 0.03, height: SHOE_HEIGHT, depth: SHOE_DEPTH }));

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
    { data: transformedData(hull, Matrix.Translation(0, 0.11, 0.02)) },
  ];
  const fenderX = TRACK_X + 0.01;
  const fenderY = 0.365;
  const fenderHalfZ = fenderLength / 2;
  for (const side of [-1, 1]) {
    // Left and right side fender strips over the tracks (leaving front glacis open).
    hullParts.push({ data: transformedData(deck, Matrix.Translation(side * fenderX, fenderY, 0.02)) });
    // Front downward-angled mudguard lip (negative X rotation tips -Z end DOWNWARD over the track).
    Matrix.ComposeToRef(
      new Vector3(1, 1, 1),
      Quaternion.RotationAxis(_AXIS_X, -0.48),
      new Vector3(side * fenderX, fenderY - 0.035, -fenderHalfZ - 0.05),
      _m,
    );
    hullParts.push({ data: transformedData(fenderLip, _m) });
    // Rear downward-angled mudguard lip (positive X rotation tips +Z end DOWNWARD over the track).
    Matrix.ComposeToRef(
      new Vector3(1, 1, 1),
      Quaternion.RotationAxis(_AXIS_X, 0.48),
      new Vector3(side * fenderX, fenderY - 0.035, fenderHalfZ + 0.09),
      _m,
    );
    hullParts.push({ data: transformedData(fenderLip, _m) });
    // Twin rear stowage/exhaust blocks sitting cleanly on the rear upper deck.
    hullParts.push({
      data: transformedData(rearStowage, Matrix.Translation(side * (BODY_WIDTH * 0.32), 0.57, BODY_DEPTH * 0.56)),
    });
  }
  fenderLip.dispose(false, false);
  rearStowage.dispose(false, false);
  const hullAssembly = mergedMesh('tank-hull-assembly', scene, hullParts);
  const trackAssembly = buildTracks(scene, trackBand, trackPanel);

  const turretAssembly = mergedMesh('tank-turret-assembly', scene, [
    { data: transformedData(turretBox, Matrix.Translation(0, TURRET_LIFT + 0.25, 0.04)) },
    barrelPart(mantlet, 0, GUN_HEIGHT, MANTLET_Z_OFFSET + 0.10),
    (() => {
      // Distinct raised cylindrical commander's cupola sitting cleanly ON TOP of the turret roof.
      Matrix.ComposeToRef(
        new Vector3(2.15, 3.6, 2.15),
        Quaternion.Identity(),
        new Vector3(0, TURRET_LIFT + 0.25 + (TURRET_HEIGHT * 1.54) * 0.54 + 0.04, 0.06),
        _m,
      );
      return { data: transformedData(hatch, _m) };
    })(),
  ]);

  const barrelAssembly = mergedMesh('tank-barrel-assembly', scene, [
    barrelPart(barrelTube, 0, GUN_HEIGHT, BARREL_Z_OFFSET - (BARREL_EXTENSION - LIP_DEPTH) / 2),
    barrelPart(rim, 0, GUN_HEIGHT, MUZZLE_TIP + LIP_DEPTH, BARREL_SCALE_XZ * 0.45),
  ]);

  const staticWheels = mergedMesh('tank-static-wheels', scene, staticWheelParts(wheelMiddle, wheelCorner));
  const staticHubs = mergedMesh('tank-static-hubs', scene, staticWheelParts(hubMiddle, hubCorner));

  const tread = paintMaterial('tank-tread', scene, TREAD_COLOR, TREAD_METALNESS, TREAD_ROUGHNESS);
  const wheel = paintMaterial('tank-wheel', scene, WHEEL_COLOR, 0, 0.85);
  wheel.diffuseColor.fromHexString('#838c96');
  wheel.ambientColor.setAll(0.16);
  const hub = paintMaterial('tank-hub', scene, WHEEL_HUB_COLOR, 0, 0.85);
  hub.diffuseColor.fromHexString('#363d46');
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
  setDarkMode(dark: boolean): void;
  setOpacity(opacity: number): void;
  dispose(): void;
}

import type { ICanvasRenderingContext } from '@babylonjs/core/Engines/ICanvas';

const REMOTE_NAME_PLANE_WIDTH = 2.45;
const REMOTE_NAME_PLANE_HEIGHT = REMOTE_NAME_PLANE_WIDTH * (NAME_TAG_CANVAS_HEIGHT / NAME_TAG_CANVAS_WIDTH);
const REMOTE_NAME_FONT_PX = 76;

function drawNameTag(ctx: ICanvasRenderingContext, name: string, dark = false): void {
  ctx.clearRect(0, 0, NAME_TAG_CANVAS_WIDTH, NAME_TAG_CANVAS_HEIGHT);
  const weight = Math.max(700, NAME_TAG_FONT_WEIGHT);
  ctx.font = `${weight} ${REMOTE_NAME_FONT_PX}px system-ui, sans-serif`;
  const measured = ctx.measureText(name).width;
  const fontPx = fitNameTagFontPx(measured, NAME_TAG_CANVAS_WIDTH, REMOTE_NAME_FONT_PX);
  if (fontPx !== REMOTE_NAME_FONT_PX) ctx.font = `${weight} ${fontPx}px system-ui, sans-serif`;
  // Babylon's ICanvasRenderingContext omits textAlign/textBaseline; the
  // concrete canvas context (browser + OffscreenCanvas) always has them.
  const full = ctx as unknown as CanvasRenderingContext2D;
  full.textAlign = 'center';
  full.textBaseline = 'middle';
  ctx.lineWidth = Math.max(10, NAME_TAG_HALO_LINE_WIDTH_PX * 2);
  ctx.strokeStyle = dark ? 'rgba(11,16,24,0.92)' : 'rgba(255,255,255,0.92)';
  ctx.strokeText(name, NAME_TAG_CANVAS_WIDTH / 2, NAME_TAG_CANVAS_HEIGHT / 2);
  ctx.fillStyle = dark ? '#f1f5f9' : '#1e293b';
  ctx.fillText(name, NAME_TAG_CANVAS_WIDTH / 2, NAME_TAG_CANVAS_HEIGHT / 2);
  void NAME_TAG_FONT_PX;
  void NAME_TAG_HALO_COLOR;
  void NAME_TAG_TEXT_COLOR;
}

export function createNameTag(scene: Scene, name: string, parent?: TransformNode, dark = false): NameTagHandle {
  const texture = new DynamicTexture('nametag', { width: NAME_TAG_CANVAS_WIDTH, height: NAME_TAG_CANVAS_HEIGHT }, scene, true);
  const ctx = texture.getContext();
  drawNameTag(ctx, name, dark);
  texture.update();
  texture.hasAlpha = true;
  const mat = new StandardMaterial('nametag', scene);
  // With disableLighting=true in Babylon StandardMaterial, diffuseTexture is
  // NOT shaded — emissiveTexture is what paints the canvas RGB verbatim!
  mat.diffuseTexture = texture;
  mat.emissiveTexture = texture;
  mat.useAlphaFromDiffuseTexture = true;
  mat.diffuseColor.setAll(0);
  mat.specularColor.setAll(0);
  mat.emissiveColor.setAll(1);
  mat.disableLighting = true;
  mat.backFaceCulling = false;
  mat.alpha = 0.96;
  const mesh = new Mesh('nametag', scene);
  CreatePlaneVertexData({ width: REMOTE_NAME_PLANE_WIDTH, height: REMOTE_NAME_PLANE_HEIGHT }).applyToMesh(mesh);
  void NAME_TAG_WIDTH;
  mesh.material = mat;
  mesh.position.set(0, HP_BAR_Y_OFFSET + HP_BAR_TRACK_HEIGHT / 2 + REMOTE_NAME_PLANE_HEIGHT * 0.58, 0);
  mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
  mesh.isPickable = false;
  mesh.renderingGroupId = 3;
  if (parent) mesh.parent = parent;
  let currentName = name;
  let currentDark = dark;
  return {
    mesh, material: mat, texture,
    setName(next: string) {
      if (next === currentName) return;
      currentName = next;
      drawNameTag(ctx, next, currentDark);
      texture.update();
    },
    setDarkMode(nextDark: boolean) {
      if (nextDark === currentDark) return;
      currentDark = nextDark;
      drawNameTag(ctx, currentName, currentDark);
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
            side * WHEEL_X,
            wheelRestY(wheelIndex),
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
    const loopLen = TRACK_LOOP_LEN;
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
        _v.y = Math.max(_v.y, TRACK_LO_Y - TRACK_RADIUS + support);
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
      const relY = (rest[i + 1] - TRACK_CENTER_Y) / TRACK_SQUASH_Y - CORNER_WHEEL_LIFT * 0.5;
      const dy = beltTravel(z, relY, this.travel[rest[i] < 0 ? 0 : 1]);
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
    // No goofy uniform size shrink on ram/hit — hits express punch through
    // suspension pitch/roll/bob, VFX, and impact audio instead.
    const s = Math.max(0, destroyed) * (Number.isFinite(baseScale) && baseScale > 0 ? baseScale : 1);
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

/** Effective visual scale for a remote tank: the destroyed/respawn
 *  ease (`destroyed`, 0..1) folded with the synced `syncedScale`
 *  (parent adds `scale?: number` to RemoteTankRenderState for bigger
 *  upgraded/AI tanks; missing/invalid reads as 1). Pure. */
export function remoteTankVisualScale(destroyed: number, syncedScale?: number): number {
  const baseScale = typeof syncedScale === 'number' && Number.isFinite(syncedScale) && syncedScale > 0
    ? syncedScale
    : 1;
  const d = Number.isFinite(destroyed) ? destroyed : 0;
  return Math.max(0, d) * baseScale;
}

/** Label heights (unscaled tank space) for a remote tank of the given
 *  visual scale: HP bar centred at `hpY = HP_BAR_Y_OFFSET`, name tag
 *  centred strictly ABOVE the bar's top edge (`nameY > hpY +
 *  HP_BAR_TRACK_HEIGHT`) at every scale, lifting with the taller
 *  turret of bigger tanks (`(scale - 1) * 1.15` mirrors the root Y
 *  adjustment in RemoteTankPool.sync). Pure. */
export function remoteLabelHeights(scale: number): { hpY: number; nameY: number } {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const hpY = HP_BAR_Y_OFFSET;
  return { hpY, nameY: hpY + HP_BAR_TRACK_HEIGHT / 2 + REMOTE_NAME_PLANE_HEIGHT * 0.58 + (s - 1) * 1.15 };
}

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
  private dark = false;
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
    const handle = createNameTag(this.scene, name, parent, this.dark);
    handle.mesh.billboardMode = Mesh.BILLBOARDMODE_NONE;
    handle.mesh.renderingGroupId = 3;
    const { hpY, nameY } = remoteLabelHeights(1);
    const hpTrack = this.kit.hpBarTrack.clone('remote-hp-track', parent) as Mesh;
    hpTrack.material = this.kit.materials.hpTrack;
    hpTrack.scaling.set(HP_BAR_WIDTH, HP_BAR_TRACK_HEIGHT, 1);
    hpTrack.position.set(0, hpY, 0);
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
    hpFill.position.set(0, hpY, 0);
    // Name tag ABOVE the HP bar (it used to sit at NAME_TAG_Y_OFFSET,
    // which is BELOW HP_BAR_Y_OFFSET, so names rendered under the bar).
    handle.mesh.position.set(0, nameY, 0);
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
      const remoteScale = (r as { scale?: number }).scale;
      const baseScale = typeof remoteScale === 'number' && Number.isFinite(remoteScale) && remoteScale > 0 ? remoteScale : 1;
      const scale = Math.max(0, destroyed) * baseScale;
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
          // Lift the whole tag/HP root with the tank's synced size so
          // bigger tanks' labels clear the taller turret cleanly.
          rootNode.position.set(r.x, y + (baseScale - 1) * 1.15, r.z);
          const labelHeights = remoteLabelHeights(baseScale);
          slot.hpTrack.position.y = labelHeights.hpY;
          slot.hpFill.position.y = labelHeights.hpY;
          slot.handle.mesh.position.y = labelHeights.nameY;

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
          // Enemy names stay fully legible above the HP bar even while
          // moving (no moving fade-out for remote players).
          slot.handle.setOpacity(r.alive ? 0.96 : 0);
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

  setDarkMode(dark: boolean): void {
    const next = dark === true;
    if (this.dark === next) return;
    this.dark = next;
    for (const slot of this.tagSlots) {
      slot.handle.setDarkMode(next);
    }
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
