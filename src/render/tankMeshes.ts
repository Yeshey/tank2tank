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
import { CreateSphereVertexData } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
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
  BARREL_Z_OFFSET, BODY_DEPTH, BODY_EDGE_RADIUS, BODY_HEIGHT, BODY_SMOOTHNESS, BODY_WIDTH,
  CAMERA_X_OFFSET, CAMERA_Z_OFFSET, HP_BAR_FILL_HEIGHT, HP_BAR_OPACITY,
  HP_BAR_TRACK_COLOR, HP_BAR_TRACK_HEIGHT, HP_BAR_WIDTH, HP_BAR_Y_OFFSET, HULL_ENVMAP_INTENSITY,
  HULL_METALNESS, HULL_ROUGHNESS, IMPACT_SQUASH_MAX, MANTLET_LENGTH, MANTLET_RADIUS,
  MANTLET_SEGMENTS, MANTLET_Z_OFFSET, MUZZLE_BORE_INSET,
  MUZZLE_BORE_RADIUS_FACTOR, MUZZLE_BORE_SEGMENTS, MUZZLE_BORE_THICKNESS, MUZZLE_RIM_RADIUS_FACTOR,
  MUZZLE_RIM_SEGMENTS, MUZZLE_RIM_THICKNESS, NAME_TAG_CANVAS_HEIGHT, NAME_TAG_CANVAS_WIDTH,
  NAME_TAG_FONT_PX, NAME_TAG_FONT_WEIGHT, NAME_TAG_HALO_COLOR, NAME_TAG_HALO_LINE_WIDTH_PX,
  NAME_TAG_HEIGHT, NAME_TAG_MAX_OPACITY, NAME_TAG_MOVING_OPACITY, NAME_TAG_TEXT_COLOR,
  NAME_TAG_WIDTH, NAME_TAG_Y_OFFSET, TRACK_BAND_THICKNESS, TRACK_BAND_WIDTH, TRACK_CURVE_SEGMENTS,
  TRACK_PANEL_RADIUS, TRACK_PANEL_THICKNESS, TREAD_CENTER_INSET, TREAD_COLOR,
  TREAD_METALNESS, TREAD_ROUGHNESS, TREAD_Y_DROP, TURRET_DEPTH_FACTOR, TURRET_DOME_FACTOR,
  TURRET_DOME_SQUASH, TURRET_DOME_THETA_FACTOR, TURRET_DOME_Y_OFFSET, TURRET_EDGE_RADIUS,
  TURRET_GROUP_Y_OFFSET, TURRET_GROUP_Z_OFFSET, TURRET_HATCH_RADIUS, TURRET_HATCH_SEGMENTS,
  TURRET_HATCH_THICKNESS, TURRET_HATCH_X_OFFSET, TURRET_HATCH_Y_OFFSET, TURRET_HATCH_Z_OFFSET,
  TURRET_HEIGHT, TURRET_METALNESS, TURRET_RADIUS, TURRET_ROUGHNESS, TURRET_SMOOTHNESS,
  TURRET_VISUAL_SCALE_Y, TURRET_WIDTH_FACTOR, WHEEL_COLOR, WHEEL_CORNER_HUB_RADIUS,
  WHEEL_CORNER_RADIUS, WHEEL_HUB_COLOR, WHEEL_HUB_RADIUS, WHEEL_HUB_SEGMENTS,
  WHEEL_HUB_THICKNESS, WHEEL_RADIUS, WHEEL_SEGMENTS, WHEEL_THICKNESS, WHEEL_X_OFFSET,
  WHEEL_Y_OFFSET, WHEEL_ZS, destroyedScaleAt, fitNameTagFontPx, hpBarView, nameTagOpacityAt,
  nameTagSpriteOpacity, TANK_GROUND_Y,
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

// Three.js TankModel baked constants (kept identical on purpose).
const BARREL_EXTENSION = 0.6;
const BARREL_SCALE_XZ = 0.55;
const TURRET_LIFT = 0.18;
const GUN_HEIGHT = BARREL_Y_OFFSET + TURRET_LIFT;
const MUZZLE_TIP = BARREL_Z_OFFSET - BARREL_LENGTH / 2 - BARREL_EXTENSION;
const TRACK_SQUASH_Y = 0.63;
const TRACK_SQUASH_Z = 0.76;
const TRACK_GROUP_Y = -0.12;
const TRACK_SHOE_COUNT = 32;
const TRACK_SHOE_COLOR = '#48515c';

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
  const segments = Math.max(2, Math.round(smoothness) * 2);
  const r = Math.max(0, Math.min(radius, w / 2, h / 2, d / 2));
  const ix = Math.max(0, w / 2 - r);
  const iy = Math.max(0, h / 2 - r);
  const iz = Math.max(0, d / 2 - r);
  const verts: number[] = [];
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
    verts.push(cx + dx, cy + dy, cz + dz);
    return verts.length / 3 - 1;
  };
  const face = (fixed: 'x' | 'y' | 'z', sign: number) => {
    const grid: number[][] = [];
    for (let j = 0; j <= segments; j++) {
      grid.push([]);
      for (let i = 0; i <= segments; i++) {
        const u = (i / segments) * 2 - 1;
        const v = (j / segments) * 2 - 1;
        let x = 0; let y = 0; let z = 0;
        if (fixed === 'x') { x = sign * w / 2; y = v * h / 2; z = u * d / 2; }
        else if (fixed === 'y') { y = sign * h / 2; x = u * w / 2; z = v * d / 2; }
        else { z = sign * d / 2; x = u * w / 2; y = v * h / 2; }
        grid[j].push(push(x, y, z));
      }
    }
    for (let j = 0; j < segments; j++) {
      for (let i = 0; i < segments; i++) {
        const a = grid[j][i]; const b = grid[j][i + 1];
        const c = grid[j + 1][i]; const e = grid[j + 1][i + 1];
        if (fixed === 'x') { if (sign > 0) idx.push(a, c, b, b, c, e); else idx.push(a, b, c, b, e, c); }
        else if (fixed === 'y') { if (sign > 0) idx.push(a, b, c, b, e, c); else idx.push(a, c, b, b, c, e); }
        else { if (sign > 0) idx.push(a, c, b, b, c, e); else idx.push(a, b, c, b, e, c); }
      }
    }
  };
  face('x', 1); face('x', -1); face('y', 1); face('y', -1); face('z', 1); face('z', -1);
  const out = new VertexData();
  out.positions = verts;
  out.indices = idx;
  const normals = new Float32Array(verts.length);
  VertexData.ComputeNormals(verts, idx, normals);
  out.normals = normals;
  out.uvs = new Float32Array((verts.length / 3) * 2);
  return out;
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
    for (let i = 1; i <= seg; i++) {
      const t = Math.PI / 2 + (i / seg) * Math.PI;
      pts.push([-a + r * Math.cos(t), r * Math.sin(t)]);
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
    quad(outerL[i], outerR[i], outerL[j], outerR[j]);
  }
  if (inner) {
    const innerL: number[] = []; const innerR: number[] = [];
    for (const [z, y] of inner) { innerL.push(pushV(-hx, y, z)); innerR.push(pushV(hx, y, z)); }
    const m = inner.length;
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      quad(innerL[j], innerR[j], innerL[i], innerR[i]);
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

function srgbToLinear(hex: string, out: Color3): Color3 {
  Color3.FromHexString(hex).toLinearSpaceToRef(out);
  return out;
}

function paintMaterial(name: string, scene: Scene, colorHex: string, metalness: number, roughness: number, envMapIntensity?: number): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  srgbToLinear(colorHex, mat.diffuseColor);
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

/** Static (non-spinning) wheel parts baked to tank-root space — identical
 *  math to TankModel.mergedWheelParts: parent scale (1, 0.63, 0.76) at
 *  (0,-0.12,0) composed with the inner rotZ(90deg) wheel frame, middle
 *  wheels staggered lower by (cornerR - R). */
function staticWheelParts(
  middle: Mesh, corner: Mesh,
): { data: VertexData }[] {
  const parts: { data: VertexData }[] = [];
  for (const side of [-1, 1]) {
    WHEEL_ZS.forEach((z, wheelIndex) => {
      const isCorner = wheelIndex === 0 || wheelIndex === WHEEL_ZS.length - 1;
      const x = side * (WHEEL_X_OFFSET + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET);
      const yRaw = WHEEL_Y_OFFSET - (isCorner ? 0 : WHEEL_CORNER_RADIUS - WHEEL_RADIUS);
      const y = yRaw * TRACK_SQUASH_Y + TRACK_GROUP_Y;
      // M = T(x, y, z*0.76) * Sparent * Rz(90deg) * Spart — the exact
      // THREE compose (parent group scale/offset over the wheel spin
      // frame's static cylinder alignment), baked once.
      Matrix.ComposeToRef(
        new Vector3(0.63, 1, 0.76),
        Quaternion.RotationAxis(new Vector3(0, 0, 1), Math.PI / 2),
        new Vector3(0, 0, 0),
        _m,
      );
      Matrix.ScalingToRef(1, TRACK_SQUASH_Y, TRACK_SQUASH_Z, _m2);
      _m2.multiplyToRef(_m, _m);
      Matrix.TranslationToRef(x, y, z * TRACK_SQUASH_Z, _m2);
      _m2.multiplyToRef(_m, _m);
      void yRaw;
      parts.push({ data: transformedData(isCorner ? corner : middle, _m) });
    });
  }
  return parts;
}

export function createTankGeometryKit(scene: Scene): TankGeometryKit {
  const halfStraight = WHEEL_ZS[WHEEL_ZS.length - 1];
  const hull = meshFromVertexData('tank-hull', scene,
    createRoundedBoxVertexData(BODY_WIDTH, BODY_HEIGHT, BODY_DEPTH * 1.38, BODY_EDGE_RADIUS * 0.6, BODY_SMOOTHNESS));
  const deck = meshFromVertexData('tank-deck', scene,
    createRoundedBoxVertexData(BODY_WIDTH * 1.43, 0.16, BODY_DEPTH * 1.45, 0.07, 2));
  const trackBand = meshFromVertexData('tank-track-band', scene,
    createTrackLoopVertexData(halfStraight, WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH, TRACK_BAND_WIDTH, TRACK_BAND_THICKNESS, TRACK_CURVE_SEGMENTS));
  const trackPanel = meshFromVertexData('tank-track-panel', scene,
    createTrackLoopVertexData(halfStraight, TRACK_PANEL_RADIUS, TRACK_PANEL_RADIUS, TRACK_PANEL_THICKNESS, TRACK_CURVE_SEGMENTS));
  const turretBox = meshFromVertexData('tank-turret-box', scene,
    createRoundedBoxVertexData(TURRET_RADIUS * TURRET_WIDTH_FACTOR * 1.62, TURRET_HEIGHT, TURRET_RADIUS * TURRET_DEPTH_FACTOR * 1.65, TURRET_EDGE_RADIUS * 0.72, TURRET_SMOOTHNESS));
  // Dome: sphere sliced just past the equator (slice = thetaLength/PI).
  const dome = meshFromVertexData('tank-dome', scene,
    CreateSphereVertexData({
      segments: TURRET_SMOOTHNESS * 6,
      diameter: TURRET_RADIUS * TURRET_DOME_FACTOR * 2,
      slice: Math.min(1, TURRET_DOME_THETA_FACTOR),
    }));
  const barrelTube = meshFromVertexData('tank-barrel', scene,
    cylinderVertexData(BARREL_RADIUS, BARREL_RADIUS * BARREL_END_RADIUS_FACTOR, BARREL_LENGTH + BARREL_EXTENSION, BARREL_SEGMENTS));
  const rim = meshFromVertexData('tank-rim', scene,
    cylinderVertexData(BARREL_RADIUS * MUZZLE_RIM_RADIUS_FACTOR, BARREL_RADIUS * MUZZLE_RIM_RADIUS_FACTOR, MUZZLE_RIM_THICKNESS, MUZZLE_RIM_SEGMENTS));
  const hatch = meshFromVertexData('tank-hatch', scene,
    cylinderVertexData(TURRET_HATCH_RADIUS, TURRET_HATCH_RADIUS, TURRET_HATCH_THICKNESS, TURRET_HATCH_SEGMENTS));
  const bore = meshFromVertexData('tank-bore', scene,
    cylinderVertexData(BARREL_RADIUS * MUZZLE_BORE_RADIUS_FACTOR, BARREL_RADIUS * MUZZLE_BORE_RADIUS_FACTOR, MUZZLE_BORE_THICKNESS, MUZZLE_BORE_SEGMENTS));
  const mantlet = meshFromVertexData('tank-mantlet', scene,
    cylinderVertexData(MANTLET_RADIUS, MANTLET_RADIUS, MANTLET_LENGTH, MANTLET_SEGMENTS));
  const wheelMiddle = meshFromVertexData('tank-wheel', scene,
    cylinderVertexData(WHEEL_RADIUS, WHEEL_RADIUS, WHEEL_THICKNESS, WHEEL_SEGMENTS));
  const wheelCorner = meshFromVertexData('tank-wheel-corner', scene,
    cylinderVertexData(WHEEL_CORNER_RADIUS, WHEEL_CORNER_RADIUS, WHEEL_THICKNESS, WHEEL_SEGMENTS));
  const hubMiddle = meshFromVertexData('tank-hub', scene,
    cylinderVertexData(WHEEL_HUB_RADIUS, WHEEL_HUB_RADIUS, WHEEL_HUB_THICKNESS, WHEEL_HUB_SEGMENTS));
  const hubCorner = meshFromVertexData('tank-hub-corner', scene,
    cylinderVertexData(WHEEL_CORNER_HUB_RADIUS, WHEEL_CORNER_HUB_RADIUS, WHEEL_HUB_THICKNESS, WHEEL_HUB_SEGMENTS));
  const hpBarTrack = meshFromVertexData('tank-hp-track', scene,
    CreatePlaneVertexData({ width: 1, height: 1 }));
  const hpBarFill = meshFromVertexData('tank-hp-fill', scene,
    CreatePlaneVertexData({ width: 1, height: 1 }));
  const trackShoe = meshFromVertexData('tank-shoe', scene,
    CreateBoxVertexData({ width: TRACK_BAND_THICKNESS + 0.035, height: 0.065, depth: 0.135 }));

  // Merged assemblies (tank-root / turret / barrel-local space), cloned
  // instances of the templates above — templates stay hidden, never
  // rendered. Rotation X +90deg lays a cylinder's Y axis along -Z... in
  // RHCS a +90deg X rotation maps +Y to +Z; the barrel points along -Z so
  // use Rx(-90deg) to map +Y onto -Z (three.js used +PI/2 in LHCS).
  const barrelPart = (tpl: Mesh, x: number, y: number, z: number, squash: boolean): { data: VertexData } => {
    Matrix.ComposeToRef(
      new Vector3(squash ? BARREL_SCALE_XZ : 1, 1, squash ? BARREL_SCALE_XZ : 1),
      Quaternion.RotationAxis(new Vector3(1, 0, 0), -Math.PI / 2),
      new Vector3(x, y, z),
      _m,
    );
    return { data: transformedData(tpl, _m) };
  };

  const hullAssembly = mergedMesh('tank-hull-assembly', scene, [
    { data: transformedData(hull, Matrix.Identity()) },
    { data: transformedData(deck, Matrix.Translation(0, 0.27, 0)) },
  ]);
  const trackParts: { data: VertexData }[] = [];
  for (const side of [-1, 1]) {
    const xBand = side * (BODY_WIDTH / 2 + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET);
    const yBand = (WHEEL_Y_OFFSET - TREAD_Y_DROP) * TRACK_SQUASH_Y + TRACK_GROUP_Y;
    Matrix.ComposeToRef(
      new Vector3(1, TRACK_SQUASH_Y, TRACK_SQUASH_Z),
      Quaternion.Identity(),
      new Vector3(xBand, yBand, 0),
      _m,
    );
    trackParts.push({ data: transformedData(trackBand, _m) });
    const xPanel = side * (BODY_WIDTH / 2 + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET - (TRACK_BAND_THICKNESS - TRACK_PANEL_THICKNESS) / 2);
    Matrix.ComposeToRef(
      new Vector3(1, TRACK_SQUASH_Y, TRACK_SQUASH_Z),
      Quaternion.Identity(),
      new Vector3(xPanel, yBand, 0),
      _m,
    );
    trackParts.push({ data: transformedData(trackPanel, _m) });
  }
  const trackAssembly = mergedMesh('tank-tracks-assembly', scene, trackParts);

  const turretAssembly = mergedMesh('tank-turret-assembly', scene, [
    (() => {
      Matrix.ComposeToRef(
        new Vector3(1, TURRET_DOME_SQUASH, 1),
        Quaternion.Identity(),
        new Vector3(0, TURRET_DOME_Y_OFFSET, 0),
        _m,
      );
      return { data: transformedData(dome, _m) };
    })(),
    { data: transformedData(turretBox, Matrix.Translation(0, TURRET_LIFT, 0)) },
    barrelPart(mantlet, 0, GUN_HEIGHT, MANTLET_Z_OFFSET, true),
  ]);
  const barrelAssembly = mergedMesh('tank-barrel-assembly', scene, [
    barrelPart(barrelTube, 0, GUN_HEIGHT, BARREL_Z_OFFSET - BARREL_EXTENSION / 2, true),
    barrelPart(rim, 0, GUN_HEIGHT, MUZZLE_TIP + MUZZLE_RIM_THICKNESS / 2, true),
    (() => {
      Matrix.ComposeToRef(
        new Vector3(1.6, 2, 1.6),
        Quaternion.Identity(),
        new Vector3(TURRET_HATCH_X_OFFSET, TURRET_HATCH_Y_OFFSET, TURRET_HATCH_Z_OFFSET),
        _m,
      );
      return { data: transformedData(hatch, _m) };
    })(),
  ]);

  const staticWheels = mergedMesh('tank-static-wheels', scene, staticWheelParts(wheelMiddle, wheelCorner));
  const staticHubs = mergedMesh('tank-static-hubs', scene, staticWheelParts(hubMiddle, hubCorner));

  const tread = paintMaterial('tank-tread', scene, TREAD_COLOR, TREAD_METALNESS, TREAD_ROUGHNESS);
  const wheel = paintMaterial('tank-wheel', scene, WHEEL_COLOR, 0, 0.85);
  const hub = paintMaterial('tank-hub', scene, WHEEL_HUB_COLOR, 0, 0.85);
  const boreMat = new StandardMaterial('tank-bore', scene);
  boreMat.diffuseColor.setAll(0);
  boreMat.specularColor.setAll(0);
  boreMat.disableLighting = true;
  const shoe = paintMaterial('tank-shoe', scene, TRACK_SHOE_COLOR, 0.1, 0.85);
  const hpTrack = new StandardMaterial('tank-hp-track', scene);
  srgbToLinear(HP_BAR_TRACK_COLOR, hpTrack.diffuseColor);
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
  if (parent) mesh.setParent(parent);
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
  private wheelNodes: TransformNode[] = [];
  private lastHpColor = '';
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
    this.scaleNode.setParent(this.root);
    this.juiceNode = new TransformNode('tank-juice', scene);
    this.juiceNode.setParent(this.scaleNode);

    this.hullMat = paintMaterial('tank-hull-paint', scene, options.color, HULL_METALNESS, HULL_ROUGHNESS, HULL_ENVMAP_INTENSITY);
    this.turretMat = paintMaterial('tank-turret-paint', scene, options.color, TURRET_METALNESS, TURRET_ROUGHNESS);
    this.barrelMat = paintMaterial('tank-barrel-paint', scene, options.color, 0, 0.6);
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
    this.trackMesh = clone(kit.trackAssembly, 'tank-tracks', this.juiceNode, kit.materials.tread);

    if (this.spinningWheels) {
      for (const side of [-1, 1]) {
        const group = new TransformNode('tank-wheel-group', scene);
        group.setParent(this.juiceNode);
        group.scaling.setAll(1);
        group.scaling.set(1, TRACK_SQUASH_Y, TRACK_SQUASH_Z);
        group.position.set(0, TRACK_GROUP_Y, 0);
        WHEEL_ZS.forEach((z, wheelIndex) => {
          const isCorner = wheelIndex === 0 || wheelIndex === WHEEL_ZS.length - 1;
          const node = new TransformNode('tank-wheel', scene);
          node.setParent(group);
          node.position.set(
            side * (WHEEL_X_OFFSET + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET),
            WHEEL_Y_OFFSET - (isCorner ? 0 : WHEEL_CORNER_RADIUS - WHEEL_RADIUS),
            z,
          );
          const disc = clone(isCorner ? kit.wheelCorner : kit.wheelMiddle, 'tank-wheel-disc', node, kit.materials.wheel);
          disc.receiveShadows = false;
          disc.rotation.z = Math.PI / 2;
          const hub = clone(isCorner ? kit.hubCorner : kit.hubMiddle, 'tank-wheel-hub', node, kit.materials.hub);
          hub.receiveShadows = false;
          hub.rotation.z = Math.PI / 2;
          this.wheelNodes.push(node);
        });
      }
    } else {
      clone(kit.staticWheels, 'tank-static-wheels', this.juiceNode, kit.materials.wheel);
      clone(kit.staticHubs, 'tank-static-hubs', this.juiceNode, kit.materials.hub);
    }

    if (options.animatedShoes) this.buildTrackShoes();

    this.turretNode = new TransformNode('tank-turret', scene);
    this.turretNode.setParent(this.juiceNode);
    this.turretNode.position.set(0, TURRET_GROUP_Y_OFFSET, TURRET_GROUP_Z_OFFSET);
    const squashNode = new TransformNode('tank-turret-squash', scene);
    squashNode.setParent(this.turretNode);
    squashNode.scaling.set(1, TURRET_VISUAL_SCALE_Y, 1);

    this.barrelNode = new TransformNode('tank-barrel', scene);
    this.barrelNode.setParent(squashNode);
    this.turretMesh = clone(kit.turretAssembly, 'tank-turret-mesh', this.barrelNode, this.turretMat);
    this.barrelMesh = clone(kit.barrelAssembly, 'tank-barrel-mesh', this.barrelNode, this.barrelMat);
    this.boreMesh = clone(kit.bore, 'tank-bore', this.barrelNode, kit.materials.bore);
    this.boreMesh.position.set(0, GUN_HEIGHT, MUZZLE_TIP - MUZZLE_BORE_INSET);
    this.boreMesh.rotation.x = -Math.PI / 2;
    this.boreMesh.scaling.set(BARREL_SCALE_XZ, BARREL_SCALE_XZ, BARREL_SCALE_XZ);
    this.boreMesh.receiveShadows = false;

    this.muzzleNode = new TransformNode('tank-muzzle', scene);
    this.muzzleNode.setParent(this.barrelNode);
    this.muzzleNode.position.set(0, GUN_HEIGHT, MUZZLE_TIP);
    this.muzzleTipNode = this.muzzleNode;

    // Floating HP bar: billboarded track + left-anchored fill, mounted on
    // the scale node (outside juice squash) like the THREE original.
    const hpBarGroup = new TransformNode('tank-hpbar', scene);
    hpBarGroup.setParent(this.scaleNode);
    hpBarGroup.position.set(0, HP_BAR_Y_OFFSET, 0);
    this.hpBarTrackMesh = clone(kit.hpBarTrack, 'tank-hp-track', hpBarGroup, kit.materials.hpTrack);
    this.hpBarTrackMesh.scaling.set(HP_BAR_WIDTH, HP_BAR_TRACK_HEIGHT, 1);
    this.hpBarTrackMesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
    this.hpBarTrackMesh.isPickable = false;
    this.hpBarTrackMesh.renderingGroupId = 3;
    this.hpBarFillMesh = clone(kit.hpBarFill, 'tank-hp-fill', hpBarGroup, this.hpFillMat);
    this.hpBarFillMesh.scaling.set(HP_BAR_WIDTH, HP_BAR_FILL_HEIGHT, 1);
    this.hpBarFillMesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
    this.hpBarFillMesh.isPickable = false;
    this.hpBarFillMesh.renderingGroupId = 4;
    this.hpBarFillMesh.position.z = 0.01;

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
    const shoe = this.kit.trackShoe.clone('tank-shoes', this.juiceNode) as Mesh;
    shoe.material = this.kit.materials.shoe;
    shoe.isPickable = false;
    shoe.receiveShadows = false;
    // Parent squash mirrors TrackShoes.tsx: the belt lives under a
    // (1, 0.63, 0.76) group at y=-0.12 inside the juice node. We bake the
    // same squash into the instance matrices instead (no extra node per
    // shoe), using a dedicated squash node for clarity.
    const squash = new TransformNode('tank-shoe-squash', this.scene);
    squash.setParent(this.juiceNode);
    squash.scaling.set(1, TRACK_SQUASH_Y, TRACK_SQUASH_Z);
    squash.position.set(0, TRACK_GROUP_Y, 0);
    shoe.setParent(squash);
    const count = TRACK_SHOE_COUNT * 2;
    this.shoeMatrixBuffer = new Float32Array(count * 16);
    shoe.thinInstanceSetBuffer('matrix', this.shoeMatrixBuffer, 16, false);
    shoe.thinInstanceCount = count;
    shoe.alwaysSelectAsActiveMesh = true;
    this.shoeMesh = shoe;
  }

  /** Animated track-shoe belt (local tank). Mirrors TrackShoes.tsx:
   *  phase from the differential wheel angles, shoes walk the stadium. */
  private syncTrackShoes(wheelAngleLeft: number, wheelAngleRight: number): void {
    const mesh = this.shoeMesh;
    const buf = this.shoeMatrixBuffer;
    if (!mesh || !buf) return;
    const half = WHEEL_ZS[WHEEL_ZS.length - 1];
    const radius = WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH;
    const halfLoop = 2 * half + Math.PI * radius;
    const loopLen = 2 * halfLoop;
    for (let side = 0; side < 2; side++) {
      const phase = (side ? wheelAngleRight : wheelAngleLeft) * WHEEL_RADIUS / TRACK_SQUASH_Z;
      if (side === 0 ? phase === this.lastShoesPhaseL : phase === this.lastShoesPhaseR) continue;
      if (side === 0) this.lastShoesPhaseL = phase; else this.lastShoesPhaseR = phase;
      const x = (side ? 1 : -1) * (BODY_WIDTH / 2 + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET);
      const wrapped = ((phase % loopLen) + loopLen) % loopLen;
      for (let i = 0; i < TRACK_SHOE_COUNT; i++) {
        const d = (i * loopLen / TRACK_SHOE_COUNT + wrapped) % loopLen;
        const sign = d < halfLoop ? 1 : -1;
        const u = d % halfLoop;
        const angle = Math.max(0, u - 2 * half) / radius;
        const z = u < 2 * half ? u - half : half + radius * Math.sin(angle);
        Quaternion.RotationAxisToRef(_AXIS_X, -angle, _q);
        _v.set(x, WHEEL_Y_OFFSET - sign * radius * Math.cos(angle), sign * z);
        _v2.set(1, 1, 1);
        Matrix.ComposeToRef(_v2, _q, _v, _m);
        _m.copyToArray(buf, (side * TRACK_SHOE_COUNT + i) * 16);
      }
    }
    mesh.thinInstanceBufferUpdated('matrix');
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
    this.scaleNode.scaling.setAll(s);
    this.scaleNode.isVisible = s > 0;
    this.root.isVisible = s > 0;

    if (juice) {
      this.juiceNode.rotation.set(juice.pitch, 0, juice.roll);
      this.juiceNode.position.set(0, juice.bob, 0);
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
      if (this.shoeMesh) this.syncTrackShoes(juice.wheelAngleLeft, juice.wheelAngleRight);
    } else if (this.shoeMesh && juice) {
      this.syncTrackShoes(juice.wheelAngleLeft, juice.wheelAngleRight);
    }

    // HP bar (billboard planes handle facing; fill is left-anchored).
    const view = hpBarView(state.hp, state.maxHp, this.showHpBarAlways || !isLocal);
    const hpVisible = view.visible && state.alive && s > 0;
    this.hpBarTrackMesh.isVisible = hpVisible;
    this.hpBarFillMesh.isVisible = hpVisible;
    if (hpVisible) {
      this.hpBarFillMesh.scaling.set(HP_BAR_WIDTH * view.fraction, HP_BAR_FILL_HEIGHT, 1);
      this.hpBarFillMesh.position.x = -(HP_BAR_WIDTH * (1 - view.fraction)) / 2;
      if (this.lastHpColor !== view.color) {
        this.lastHpColor = view.color;
        srgbToLinear(view.color, this.hpFillMat.diffuseColor);
      }
    }

    // Name tag fade (parked = full, driving = dim ghost).
    if (this.nameTag) {
      const moving = isLocal ? (state as LocalTankRenderState).moving : false;
      const visible = !moving && state.alive;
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
    srgbToLinear(colorHex, this.hullMat.diffuseColor);
    srgbToLinear(colorHex, this.turretMat.diffuseColor);
    srgbToLinear(colorHex, this.barrelMat.diffuseColor);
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

interface TagSlot {
  handle: NameTagHandle;
  hpTrack: Mesh;
  hpFill: Mesh;
  hpFillMat: StandardMaterial;
  peerId: string;
  lastHpColor: string;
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
  private readonly activeTags = new Set<string>();
  private disposed = false;

  constructor(scene: Scene, kit: TankGeometryKit, onShadowMesh?: (mesh: Mesh) => void) {
    this.scene = scene;
    this.kit = kit;
    Matrix.TranslationToRef(0, TURRET_GROUP_Y_OFFSET, TURRET_GROUP_Z_OFFSET, this.turretGroupM);
    Matrix.ScalingToRef(1, TURRET_VISUAL_SCALE_Y, 1, this.squashM);
    Matrix.ComposeToRef(
      new Vector3(BARREL_SCALE_XZ, BARREL_SCALE_XZ, BARREL_SCALE_XZ),
      Quaternion.RotationAxis(_AXIS_X, -Math.PI / 2),
      new Vector3(0, GUN_HEIGHT, MUZZLE_TIP - MUZZLE_BORE_INSET),
      this.boreLocalM,
    );

    const makePart = (
      template: Mesh, name: string, mat: StandardMaterial, casts: boolean, colored: boolean,
    ): { mesh: Mesh; matrices: Float32Array; colors: Float32Array } => {
      const mesh = template.clone(name, null) as Mesh;
      mesh.isVisible = true;
      mesh.material = mat;
      mesh.receiveShadows = true;
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = false;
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
    handle.mesh.renderingGroupId = 2;
    const hpTrack = this.kit.hpBarTrack.clone('remote-hp-track', parent) as Mesh;
    hpTrack.material = this.kit.materials.hpTrack;
    hpTrack.scaling.set(HP_BAR_WIDTH, HP_BAR_TRACK_HEIGHT, 1);
    hpTrack.position.set(0, HP_BAR_Y_OFFSET, 0);
    hpTrack.billboardMode = Mesh.BILLBOARDMODE_ALL;
    hpTrack.isPickable = false;
    hpTrack.renderingGroupId = 3;
    const hpFillMat = new StandardMaterial('remote-hp-fill', this.scene);
    hpFillMat.disableLighting = true;
    hpFillMat.alpha = HP_BAR_OPACITY;
    hpFillMat.backFaceCulling = false;
    const hpFill = this.kit.hpBarFill.clone('remote-hp-fill', parent) as Mesh;
    hpFill.material = hpFillMat;
    hpFill.scaling.set(HP_BAR_WIDTH, HP_BAR_FILL_HEIGHT, 1);
    hpFill.position.set(0, HP_BAR_Y_OFFSET, 0.01);
    hpFill.billboardMode = Mesh.BILLBOARDMODE_ALL;
    hpFill.isPickable = false;
    hpFill.renderingGroupId = 4;
    const slot: TagSlot = { handle, hpTrack, hpFill, hpFillMat, peerId, lastHpColor: '' };
    this.tagSlots.push(slot);
    this.tagByPeer.set(peerId, slot);
    return slot;
  }

  private releaseTagsNotIn(active: Set<string>): void {
    for (let i = this.tagSlots.length - 1; i >= 0; i--) {
      const slot = this.tagSlots[i];
      if (!active.has(slot.peerId)) {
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
    const activeTags = this.activeTags;
    activeTags.clear();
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
      const y = r.y;

      // Hull-space base matrix.
      Quaternion.RotationAxisToRef(_AXIS_Y, hullYawLocal, _rotQ);
      _scaleV.setAll(scale);
      _transV.set(r.x, y, r.z);
      Matrix.ComposeToRef(_scaleV, _rotQ, _transV, _m);

      const juice = r.juice;
      if (juice && (Math.abs(juice.pitch) > 0.002 || Math.abs(juice.roll) > 0.002 || Math.abs(juice.bob) > 0.002)) anyActive = true;
      if (r.moving || Math.abs(r.speed) > 0.01) anyActive = true;

      const writePart = (partIdx: number, local: Matrix | null) => {
        const part = this.parts[partIdx];
        if (local) {
          _m.multiplyToRef(local, _m2);
          _m2.copyToArray(part.matrices, count * 16);
        } else {
          _m.copyToArray(part.matrices, count * 16);
        }
      };

      writePart(0, null); // hull
      writePart(1, null); // tracks
      writePart(2, null); // wheels
      writePart(3, null); // hubs

      // Turret chain: T(group) * Ry(turretYaw) * S(1,SY,1), then the
      // barrel node on top (Rx recoil + Z kick), then the bore offset.
      Quaternion.RotationAxisToRef(_AXIS_Y, turretYawLocal, _q2);
      Matrix.ComposeToRef(_v2.set(1, 1, 1), _q2, _ZERO_V, turretChain);
      turretGroupM.multiplyToRef(turretChain, turretChain);
      turretChain.multiplyToRef(squashM, turretChain);
      writePart(4, turretChain); // turret

      const recoil = juice ? juice.recoil : 0;
      Quaternion.RotationAxisToRef(_AXIS_X, recoil, _q2);
      _v.set(0, 0, Math.max(0, recoil) * 0.85);
      Matrix.ComposeToRef(_v2.set(1, 1, 1), _q2, _v, _m2);
      turretChain.multiplyToRef(_m2, barrelChain);
      writePart(5, barrelChain); // barrel
      barrelChain.multiplyToRef(boreLocalM, chain);
      writePart(6, chain); // bore

      // Per-instance hull colour (hull/turret/barrel templates).
      srgbToLinear(r.color, _color);
      for (const pi of [0, 4, 5]) {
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
          activeTags.add(r.peerId);
          const rootNode = slot.handle.mesh.parent as TransformNode;
          rootNode.position.set(r.x, y, r.z);
          rootNode.rotation.y = hullYawLocal;
          const view = hpBarView(r.hp, r.maxHp, true);
          const showBar = view.visible && r.alive && scale > 0;
          slot.hpTrack.isVisible = showBar;
          slot.hpFill.isVisible = showBar;
          if (showBar) {
            slot.hpFill.scaling.set(HP_BAR_WIDTH * view.fraction, HP_BAR_FILL_HEIGHT, 1);
            slot.hpFill.position.x = -(HP_BAR_WIDTH * (1 - view.fraction)) / 2;
            if (slot.lastHpColor !== view.color) {
              slot.lastHpColor = view.color;
              srgbToLinear(view.color, slot.hpFillMat.diffuseColor);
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

    this.releaseTagsNotIn(activeTags);

    for (const part of this.parts) {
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
