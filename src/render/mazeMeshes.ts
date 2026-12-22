// mazeMeshes.ts — Babylon.js 8 maze/sandbox/stash wall rendering (Phase 3b).
//
// Mirrors WallInstances/RoundedWall/SandboxPen/WorldEvents/Fractures:
//  - buckets keyed by wallGeometryBucketKey(segSize) (segment size, so
//    equal blocks from different runs share one ThinInstance mesh);
//  - floor-based rounded-rect slabs spanning y in [0, height] with the
//    exact cool-foot -> bright-bevel vertex gradient baked per vertex;
//  - one ThinInstance contact-shadow plane per wall under a custom
//    ShaderMaterial (soft rounded-box AO, same falloff as RoundedWall);
//  - sandbox pen walls + stash rooms (plain slabs, warmer WEAK west
//    wall, gold loot crate) + fracture crack overlays.
// ThinInstance matrix buffers are rewritten ONLY when a version stamp
// changes (wallsVersion / sandboxVersion / stashesVersion / scarsVersion).

import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import '@babylonjs/core/Shaders/default.vertex';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import type { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import {
  SANDBOX_WALL_THICKNESS, WALL_BEVEL_SEGMENTS, WALL_BEVEL_SIZE, WALL_CAP_CURVE_SEGMENTS,
  WALL_COLOR, WALL_ENVMAP_INTENSITY, WALL_METALNESS, WALL_PRESENTATION_HEIGHT,
  WALL_PRESENTATION_SEGMENT_GAP, WALL_PRESENTATION_THICKNESS, WALL_ROUGHNESS,
  sandboxCrackLevel, wallCornerRadius, wallGeometryBucketKey, wallPresentationSize,
  wallPresentationSegmentLengths,
} from '../constants';
import { STASH_CELLS, STASH_SIDE_WALL_HP, STASH_WALL_THICKNESS } from '../lib/worldEvents';
import { CELL, WALL_HEIGHT } from '../lib/maze';
import type { RenderFrameState, SimScar } from '../engine/types';

// ---------------------------------------------------------------------------
// Scratch
// ---------------------------------------------------------------------------

const _m = new Matrix();
const _one = new Vector3(1, 1, 1);
const _pos = new Vector3(0, 0, 0);
const _identityQ = Quaternion.Identity();

function srgbToLinear(hex: string, out: Color3): Color3 {
  Color3.FromHexString(hex).toLinearSpaceToRef(out);
  return out;
}

function wallMaterial(name: string, scene: Scene, colorHex: string): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  srgbToLinear(colorHex, mat.diffuseColor);
  mat.specularColor.setAll(0.06 + WALL_ENVMAP_INTENSITY * 0.3 + WALL_METALNESS);
  mat.roughness = WALL_ROUGHNESS;
  return mat;
}

// ---------------------------------------------------------------------------
// Floor-based rounded-rect slab (port of pooledWallSlabGeometry)
// ---------------------------------------------------------------------------

/** Rounded-rect footprint outline points (x, z), CCW from above. */
function roundedRectOutline(w: number, d: number, r: number, curveSegments: number): [number, number][] {
  const hw = w / 2; const hd = d / 2;
  const pts: [number, number][] = [];
  const corner = (cx: number, cz: number, a0: number) => {
    for (let i = 0; i <= curveSegments; i++) {
      const a = a0 + (i / curveSegments) * (Math.PI / 2);
      pts.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]);
    }
  };
  pts.push([-hw + r, -hd], [hw - r, -hd]);
  corner(hw - r, -hd + r, -Math.PI / 2);
  pts.push([hw, hd - r]);
  corner(hw - r, hd - r, 0);
  pts.push([-hw + r, hd]);
  corner(-hw + r, hd - r, Math.PI / 2);
  pts.push([-hw, -hd + r]);
  corner(-hw + r, -hd + r, Math.PI);
  return pts;
}

/**
 * Floor-based extruded rounded-rect wall slab spanning y in [0, height],
 * with a top/bottom bevel of WALL_BEVEL_SIZE (footprint-compensated so
 * the rendered wall keeps the exact requested size) and the exact
 * cool-foot -> bright-bevel vertex gradient
 * (r=0.62+0.54t, g=0.73+0.44t, b=0.87+0.35t, t = y/height).
 */
export function createWallSlabMesh(
  name: string,
  width: number,
  height: number,
  depth: number,
  radius: number,
  scene: Scene,
): Mesh {
  const mesh = new Mesh(name, scene);
  mesh.isVisible = false;
  const w = Number.isFinite(width) && width > 0 ? width : 0;
  const d = Number.isFinite(depth) && depth > 0 ? depth : 0;
  const h = Number.isFinite(height) && height > 0 ? height : 0;
  if (w === 0 || d === 0 || h === 0) {
    const bw = Math.max(w, 0.01); const bh = Math.max(h, 0.01); const bd = Math.max(d, 0.01);
    const verts = [
      -bw / 2, 0, -bd / 2, bw / 2, 0, -bd / 2, bw / 2, 0, bd / 2, -bw / 2, 0, bd / 2,
      -bw / 2, bh, -bd / 2, bw / 2, bh, -bd / 2, bw / 2, bh, bd / 2, -bw / 2, bh, bd / 2,
    ];
    const idx = [
      0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6,
      0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2,
      2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0,
      3, 4, 0, 7, 4, 5, 7, 5, 6,
    ];
    const vd = new VertexData();
    vd.positions = verts; vd.indices = idx;
    const normals = new Float32Array(verts.length);
    VertexData.ComputeNormals(verts, idx, normals);
    vd.normals = normals;
    vd.uvs = new Float32Array((verts.length / 3) * 2);
    vd.colors = shadeColors(verts, Math.max(h, 0.01));
    vd.applyToMesh(mesh);
    return mesh;
  }
  const bevRaw = WALL_BEVEL_SIZE;
  const bev = Math.min(bevRaw, Math.min(w, d, h) / 4);
  const core = bev > 0 && h - 2 * bev > 0 ? bev : 0;
  const rOuter = Math.min(Math.max(radius, 0), w / 2, d / 2);
  const rCore = Math.max(0, rOuter - core);
  const cw = w - 2 * core;
  const cd = d - 2 * core;

  const outline = roundedRectOutline(cw, cd, rCore, WALL_CAP_CURVE_SEGMENTS);
  const n = outline.length;
  const positions: number[] = [];
  const indices: number[] = [];
  const pushV = (x: number, y: number, z: number): number => {
    positions.push(x, y, z);
    return positions.length / 3 - 1;
  };
  // Rings: bottom bevel steps from the footprint up to the core, top steps.
  const rings: { y: number; inset: number }[] = [];
  if (core > 0) {
    const steps = WALL_BEVEL_SEGMENTS;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      rings.push({ y: core * t, inset: core * (1 - t) * 0 + core * (1 - t) });
    }
    rings.push({ y: h - core, inset: 0 });
    for (let s = steps - 1; s >= 0; s--) {
      const t = s / steps;
      rings.push({ y: h - core + core * (1 - t), inset: core * t });
    }
  } else {
    rings.push({ y: 0, inset: 0 }, { y: h, inset: 0 });
  }
  const ringIdx: number[][] = [];
  for (const ring of rings) {
    const ids: number[] = [];
    const inset = ring.inset;
    for (const [x, z] of outline) {
      // Inset toward the centre by `inset` along the radial direction —
      // exact for the straight runs, close enough on the corner arcs
      // (the bevel is sub-decimetre; the silhouette is preserved by the
      // footprint compensation in the outline itself).
      const len = Math.hypot(x, z);
      const shrink = len > 1e-9 ? Math.max(0, len - inset) / len : 1;
      ids.push(pushV(x * shrink, ring.y, z * shrink));
    }
    ringIdx.push(ids);
  }
  const topCentre = pushV(0, h, 0);
  const botCentre = pushV(0, 0, 0);
  for (let r = 0; r < ringIdx.length - 1; r++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      indices.push(ringIdx[r][i], ringIdx[r][j], ringIdx[r + 1][i],
        ringIdx[r][j], ringIdx[r + 1][j], ringIdx[r + 1][i]);
    }
  }
  const top = ringIdx[ringIdx.length - 1];
  const bot = ringIdx[0];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    indices.push(topCentre, top[j], top[i]);
    indices.push(botCentre, bot[i], bot[j]);
  }
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  const normals = new Float32Array(positions.length);
  VertexData.ComputeNormals(positions, indices, normals);
  vd.normals = normals;
  vd.uvs = new Float32Array((positions.length / 3) * 2);
  vd.colors = shadeColors(positions, h);
  vd.applyToMesh(mesh);
  return mesh;
}

/** Cool foot -> bright bevel gradient (exact pooledWallSlabGeometry). */
function shadeColors(positions: readonly number[], height: number): Float32Array {
  const count = positions.length / 3;
  const colors = new Float32Array(count * 4);
  const h = height > 0 ? height : 1;
  for (let i = 0; i < count; i++) {
    const t = Math.max(0, Math.min(1, positions[i * 3 + 1] / h));
    colors[i * 4] = 0.62 + 0.54 * t;
    colors[i * 4 + 1] = 0.73 + 0.44 * t;
    colors[i * 4 + 2] = 0.87 + 0.35 * t;
    colors[i * 4 + 3] = 1;
  }
  return colors;
}

// ---------------------------------------------------------------------------
// Contact-shadow shader (port of RoundedWall's ShaderMaterial)
// ---------------------------------------------------------------------------

const CONTACT_SHADOW_NAME = 'tank2tank-contact-shadow';

function registerContactShadowShader(): void {
  if (!ShaderStore.ShadersStore[`${CONTACT_SHADOW_NAME}VertexShader`]) {
    ShaderStore.ShadersStore[`${CONTACT_SHADOW_NAME}VertexShader`] = `
attribute vec3 position;
uniform mat4 world;
uniform mat4 mvp;
#ifdef INSTANCES
attribute vec4 world0;
attribute vec4 world1;
attribute vec4 world2;
attribute vec4 world3;
#endif
varying vec2 vOffset;
varying vec2 vHalfSize;
void main() {
#ifdef INSTANCES
  mat4 inst = mat4(world0, world1, world2, world3);
  vec2 size = vec2(length(inst[0].xyz), length(inst[2].xyz));
  vOffset = position.xz * size;
  vHalfSize = size * 0.5 - 1.0;
  mat4 finalWorld = world * inst;
#else
  vOffset = position.xz;
  vHalfSize = vec2(0.0);
  mat4 finalWorld = world;
#endif
  gl_Position = mvp * finalWorld * vec4(position.x, 0.0, position.z, 1.0);
}`;
    ShaderStore.ShadersStore[`${CONTACT_SHADOW_NAME}FragmentShader`] = `
precision highp float;
varying vec2 vOffset;
varying vec2 vHalfSize;
void main() {
  vec2 d = abs(vOffset) - vHalfSize + 0.16;
  float r = max(0.0, length(max(d, vec2(0.0))) - 0.16);
  float a = 0.28 * exp(-4.6 * r);
  gl_FragColor = vec4(0.17, 0.24, 0.33, a);
}`;
  }
}

function contactShadowMaterial(scene: Scene): ShaderMaterial {
  registerContactShadowShader();
  const mat = new ShaderMaterial(CONTACT_SHADOW_NAME, scene, CONTACT_SHADOW_NAME, {
    attributes: ['position'],
    uniforms: ['world', 'mvp'],
    needAlphaBlending: true,
    needAlphaTesting: false,
  });
  mat.backFaceCulling = false;
  mat.alphaMode = 2; // ALPHA_COMBINE
  return mat;
}

// ---------------------------------------------------------------------------
// Fracture crack overlays (port of Fractures.tsx)
// ---------------------------------------------------------------------------

interface FractureMesh {
  mesh: Mesh;
  key: string;
}

function buildFractureVertexData(
  x: number, z: number, width: number, depth: number,
  severity: number, hit?: { x: number; y: number; z: number },
): VertexData {
  const height = WALL_PRESENTATION_HEIGHT;
  const vertices: number[] = [];
  const colors: number[] = [];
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
  const point = (a: number, b: number, shade: number, back: boolean) => {
    const normal = (face + 0.008) * side * (back ? -1 : 1);
    const hh = Math.max(0.1, Math.min(height - 0.1, b));
    const t = clamp(a, half - 0.15);
    vertices.push(alongX ? t : normal, hh, alongX ? normal : t);
    colors.push(shade, shade * 1.09, shade * 1.22, 1);
  };
  const fissure = (a0: number, b0: number, angle: number, steps: number, size: number, back: boolean): void => {
    let a = a0; let b = b0;
    for (let i = 0; i < steps; i++) {
      const heading = angle + (random() - 0.5) * 1.15;
      const length = (0.11 + 0.15 * random()) * (0.65 + severity);
      const da = Math.cos(heading); const db = Math.sin(heading);
      const endA = a + da * length; const endB = b + db * length;
      const r = size * (1 - i / steps);
      point(a - db * r, b + da * r, 0.09, back);
      point(a + db * r, b - da * r, 0.035, back);
      point(endA - db * r * 0.65, endB + da * r * 0.65, 0.14, back);
      point(a + db * r, b - da * r, 0.035, back);
      point(endA + db * r * 0.65, endB - da * r * 0.65, 0.055, back);
      point(endA - db * r * 0.65, endB + da * r * 0.65, 0.14, back);
      if (i === 2 && steps > 4) fissure(endA, endB, heading + (random() < 0.5 ? -0.8 : 0.8), 3, size * 0.55, back);
      a = endA; b = endB;
    }
  };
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
  const vd = new VertexData();
  vd.positions = vertices;
  vd.colors = colors;
  const idx: number[] = [];
  for (let i = 0; i < vertices.length / 3; i++) idx.push(i);
  vd.indices = idx;
  vd.normals = new Float32Array(vertices.length);
  return vd;
}

// ---------------------------------------------------------------------------
// MazeRenderer
// ---------------------------------------------------------------------------

const WEAK_WALL_COLOR = '#8f8a80';
const LOOT_CRATE_COLOR = '#c9973f';

interface Bucket {
  key: string;
  size: [number, number, number];
  mesh: Mesh;
  matrices: Float32Array;
  capacity: number;
}

interface SlabPlacement {
  x: number; z: number; width: number; depth: number;
  matKind: 'wall' | 'weak';
  crack: number; // 0..3, severity = crack/3
  hit?: { x: number; y: number; z: number };
  contactW: number; contactD: number;
}

export interface MazeRendererOptions {
  shadowGenerator?: ShadowGenerator | null;
  addShadowCaster?: (mesh: Mesh) => void;
}

export class MazeRenderer {
  private readonly scene: Scene;
  private readonly addShadowCaster: ((mesh: Mesh) => void) | null;
  private readonly wallMat: StandardMaterial;
  private readonly weakMat: StandardMaterial;
  private readonly crateMat: StandardMaterial;
  private readonly fractureMat: StandardMaterial;
  private readonly buckets = new Map<string, Bucket>();
  private readonly bucketsByMat = new Map<string, Bucket>();
  private contactMesh: Mesh | null = null;
  private contactMatrices: Float32Array = new Float32Array(0);
  private crateMesh: Mesh | null = null;
  private crateMatrices: Float32Array = new Float32Array(0);
  private fractures: FractureMesh[] = [];
  private lastWallsVersion = NaN;
  private lastSandboxVersion = NaN;
  private lastStashesVersion = NaN;
  private lastScarsVersion = NaN;
  private disposed = false;

  constructor(scene: Scene, options: MazeRendererOptions = {}) {
    this.scene = scene;
    this.addShadowCaster = options.addShadowCaster ?? null;
    this.wallMat = wallMaterial('maze-wall', scene, WALL_COLOR);
    this.weakMat = wallMaterial('maze-weak-wall', scene, WEAK_WALL_COLOR);
    this.crateMat = new StandardMaterial('loot-crate', scene);
    srgbToLinear(LOOT_CRATE_COLOR, this.crateMat.diffuseColor);
    this.crateMat.specularColor.setAll(0.18);
    this.crateMat.roughness = 0.7;
    this.fractureMat = new StandardMaterial('wall-fractures', scene);
    this.fractureMat.disableLighting = true;
    this.fractureMat.backFaceCulling = false;
    if (options.shadowGenerator) {
      this.addShadowCaster = (m) => { options.shadowGenerator!.addShadowCaster(m); };
    }
    void WALL_PRESENTATION_THICKNESS;
  }

  private getBucket(key: string, segSize: [number, number, number], matKind: 'wall' | 'weak'): Bucket {
    const mk = `${matKind}:${key}`;
    let bucket = this.bucketsByMat.get(mk);
    if (bucket) return bucket;
    const p = wallPresentationSize(segSize);
    const radius = wallCornerRadius(p);
    const mesh = createWallSlabMesh(`wall-${mk}`, p[0], p[1], p[2], radius, this.scene);
    mesh.material = matKind === 'weak' ? this.weakMat : this.wallMat;
    mesh.useVertexColors = true;
    mesh.isVisible = true;
    mesh.receiveShadows = true;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    const capacity = 1024;
    const matrices = new Float32Array(capacity * 16);
    mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
    mesh.thinInstanceCount = 0;
    bucket = { key: mk, size: p, mesh, matrices, capacity };
    this.bucketsByMat.set(mk, bucket);
    this.buckets.set(mk, bucket);
    if (this.addShadowCaster) this.addShadowCaster(mesh);
    return bucket;
  }

  private ensureContactMesh(capacity: number): void {
    if (this.contactMesh && this.contactMatrices.length >= capacity * 16) return;
    if (this.contactMesh) { this.contactMesh.dispose(false, false); this.contactMesh = null; }
    const cap = Math.max(256, capacity);
    const mesh = new Mesh('wall-contact-shadows', this.scene);
    // Unit XZ plane (1x1) seated at y=0; matrices carry the footprint.
    const verts = [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5];
    const vd = new VertexData();
    vd.positions = verts;
    vd.indices = [0, 2, 1, 0, 3, 2];
    vd.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0];
    vd.uvs = [0, 1, 1, 1, 1, 0, 0, 0];
    vd.applyToMesh(mesh);
    mesh.material = contactShadowMaterial(this.scene);
    mesh.isVisible = true;
    mesh.isPickable = false;
    mesh.renderingGroupId = 1;
    mesh.alwaysSelectAsActiveMesh = true;
    this.contactMatrices = new Float32Array(cap * 16);
    mesh.thinInstanceSetBuffer('matrix', this.contactMatrices, 16, false);
    mesh.thinInstanceCount = 0;
    this.contactMesh = mesh;
  }

  private ensureCrateMesh(): void {
    if (this.crateMesh) return;
    const mesh = createWallSlabMesh('loot-crate', 1.6, 1.1, 1.6, 0.08, this.scene);
    mesh.material = this.crateMat;
    mesh.useVertexColors = false;
    mesh.isVisible = true;
    mesh.receiveShadows = true;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    this.crateMatrices = new Float32Array(64 * 16);
    mesh.thinInstanceSetBuffer('matrix', this.crateMatrices, 16, false);
    mesh.thinInstanceCount = 0;
    // Crate template spans y in [0, 1.1]; loot sits on the floor (the
    // THREE crate centred at y=0.55 — same visual seat).
    if (this.addShadowCaster) this.addShadowCaster(mesh);
    this.crateMesh = mesh;
  }

  /** Collect all slab placements for buckets, contacts, crates, cracks. */
  private collectPlacements(frame: RenderFrameState): {
    byBucket: Map<string, { bucket: Bucket; mats: Matrix[] }>;
    contacts: { x: number; z: number; w: number; d: number }[];
    crates: { x: number; z: number }[];
    cracks: SlabPlacement[];
    totalInstances: number;
  } {
    const byBucket = new Map<string, { bucket: Bucket; mats: Matrix[] }>();
    const contacts: { x: number; z: number; w: number; d: number }[] = [];
    const crates: { x: number; z: number }[] = [];
    const cracks: SlabPlacement[] = [];
    let totalInstances = 0;

    const pushSlab = (
      x: number, z: number, segSize: [number, number, number],
      matKind: 'wall' | 'weak', crack: number,
      hit?: { x: number; y: number; z: number },
      contactW?: number, contactD?: number,
    ) => {
      const p = wallPresentationSize(segSize);
      const key = wallGeometryBucketKey(segSize);
      const bucket = this.getBucket(key, segSize, matKind);
      let entry = byBucket.get(bucket.key);
      if (!entry) { entry = { bucket, mats: [] }; byBucket.set(bucket.key, entry); }
      const m = new Matrix();
      Matrix.ComposeToRef(_one, _identityQ, _pos.set(x, 0, z), m);
      entry.mats.push(m);
      totalInstances++;
      contacts.push({ x, z, w: contactW ?? p[0], d: contactD ?? p[2] });
      if (crack > 0) cracks.push({ x, z, width: p[0], depth: p[2], matKind, crack, hit, contactW: p[0], contactD: p[2] });
    };

    // Maze walls (segmented presentation blocks).
    for (const w of frame.walls) {
      const p = wallPresentationSize(w.size);
      const horizontal = p[0] >= p[2];
      const runLen = horizontal ? p[0] : p[2];
      const segs = wallPresentationSegmentLengths(runLen);
      let cursor = -runLen / 2;
      for (const len of segs) {
        const off = cursor + len / 2;
        cursor += len + WALL_PRESENTATION_SEGMENT_GAP;
        const segSize: [number, number, number] = horizontal ? [len, p[1], p[2]] : [p[0], p[1], len];
        pushSlab(
          horizontal ? w.position[0] + off : w.position[0],
          horizontal ? w.position[2] : w.position[2] + off,
          segSize, 'wall', 0,
        );
      }
    }

    // Sandbox pen (only while active).
    if (frame.sandboxActive) {
      for (const sw of frame.sandboxWalls) {
        if (sw.hpLeft <= 0) continue;
        const size: [number, number, number] = sw.axis === 'x'
          ? [sw.len, WALL_HEIGHT, SANDBOX_WALL_THICKNESS]
          : [SANDBOX_WALL_THICKNESS, WALL_HEIGHT, sw.len];
        const p = wallPresentationSize(size);
        const crack = sandboxCrackLevel(sw.hpLeft, sw.hpMax);
        pushSlab(sw.x, sw.z, size, 'wall', crack, undefined, p[0], p[2]);
      }
    }

    // Stash rooms.
    for (const stash of frame.stashes) {
      const room = stash.room;
      const t = STASH_WALL_THICKNESS;
      const span = STASH_CELLS * CELL;
      const len = span + t;
      const cx = room.center.x; const cz = room.center.z;
      const [chunkX, chunkZ] = room.chunk;
      const hpFor = (id: string, fallback: number) => {
        const v = stash.wallHp[id];
        return v === undefined ? fallback : v;
      };
      const slab = (x: number, z: number, axis: 'x' | 'z', id: string) => {
        const hpLeft = hpFor(id, STASH_SIDE_WALL_HP);
        if (hpLeft <= 0) return;
        const size: [number, number, number] = axis === 'x'
          ? [len, WALL_HEIGHT, t]
          : [t, WALL_HEIGHT, len];
        const crack = sandboxCrackLevel(hpLeft, STASH_SIDE_WALL_HP);
        pushSlab(x, z, size, 'wall', crack);
      };
      slab(cx, room.aabb.minZ, 'x', `stash-n:${chunkX},${chunkZ}`);
      slab(cx, room.aabb.maxZ, 'x', `stash-s:${chunkX},${chunkZ}`);
      slab(room.aabb.maxX, cz, 'z', `stash-e:${chunkX},${chunkZ}`);
      const weakHp = hpFor(room.weakWall.id, room.weakWallHp);
      if (weakHp > 0) {
        const weakLen = room.aabb.maxZ - room.aabb.minZ + t;
        const size: [number, number, number] = [t, WALL_HEIGHT, weakLen];
        const crack = sandboxCrackLevel(weakHp, room.weakWallHp);
        pushSlab(room.weakWall.x, room.weakWall.z, size, 'weak', crack);
      }
      if (!stash.looted) crates.push({ x: cx, z: cz });
    }

    // Scar cracks on maze walls (damage fraction -> severity 0..1).
    for (const scar of frame.scars) {
      const severity = scar.maxHp > 0 ? Math.max(0, Math.min(1, scar.damage / scar.maxHp)) : 0;
      if (severity <= 0) continue;
      cracks.push({
        x: scar.wallX, z: scar.wallZ, width: scar.width, depth: scar.depth,
        matKind: 'wall', crack: Math.max(1, Math.round(severity * 3)),
        hit: { x: scar.x, y: scar.y, z: scar.z },
        contactW: scar.width, contactD: scar.depth,
      });
    }

    return { byBucket, contacts, crates, cracks, totalInstances };
  }

  private writeBuckets(collected: ReturnType<MazeRenderer['collectPlacements']>): void {
    const active = new Set<string>();
    for (const entry of collected.byBucket.values()) {
      active.add(entry.bucket.key);
      let { matrices } = entry.bucket;
      if (entry.mats.length * 16 > matrices.length) {
        const cap = Math.max(1024, entry.mats.length * 2);
        matrices = new Float32Array(cap * 16);
        entry.bucket.matrices = matrices;
        entry.bucket.capacity = cap;
        entry.bucket.mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
      }
      for (let i = 0; i < entry.mats.length; i++) {
        entry.mats[i].copyToArray(matrices, i * 16);
      }
      entry.bucket.mesh.thinInstanceCount = entry.mats.length;
      if (entry.mats.length > 0) entry.bucket.mesh.thinInstanceBufferUpdated('matrix');
    }
    for (const bucket of this.buckets.values()) {
      if (!active.has(bucket.key)) bucket.mesh.thinInstanceCount = 0;
    }
  }

  private writeContacts(contacts: { x: number; z: number; w: number; d: number }[]): void {
    this.ensureContactMesh(Math.max(256, contacts.length));
    const mesh = this.contactMesh!;
    const buf = this.contactMatrices;
    const n = Math.min(contacts.length, buf.length / 16);
    for (let i = 0; i < n; i++) {
      const c = contacts[i];
      Matrix.ComposeToRef(
        new Vector3(c.w + 2, 1, c.d + 2),
        _identityQ,
        _pos.set(c.x, 0.008, c.z),
        _m,
      );
      _m.copyToArray(buf, i * 16);
    }
    mesh.thinInstanceCount = n;
    if (n > 0) mesh.thinInstanceBufferUpdated('matrix');
  }

  private writeCrates(crates: { x: number; z: number }[]): void {
    this.ensureCrateMesh();
    const mesh = this.crateMesh!;
    const n = Math.min(crates.length, this.crateMatrices.length / 16);
    for (let i = 0; i < n; i++) {
      Matrix.ComposeToRef(_one, _identityQ, _pos.set(crates[i].x, 0, crates[i].z), _m);
      _m.copyToArray(this.crateMatrices, i * 16);
    }
    mesh.thinInstanceCount = n;
    if (n > 0) mesh.thinInstanceBufferUpdated('matrix');
  }

  private syncFractures(cracks: SlabPlacement[]): void {
    const wanted = new Set<string>();
    for (const c of cracks) {
      const key = `${c.x.toFixed(2)},${c.z.toFixed(2)},${c.crack},${c.hit ? c.hit.x.toFixed(2) : ''}`;
      wanted.add(key);
      if (this.fractures.some((f) => f.key === key)) continue;
      const vd = buildFractureVertexData(c.x, c.z, c.width, c.depth, c.crack / 3, c.hit);
      const mesh = new Mesh(`fracture-${key}`, this.scene);
      vd.applyToMesh(mesh);
      mesh.material = this.fractureMat;
      mesh.useVertexColors = true;
      mesh.position.set(c.x, 0, c.z);
      mesh.isPickable = false;
      mesh.isVisible = true;
      this.fractures.push({ mesh, key });
    }
    for (let i = this.fractures.length - 1; i >= 0; i--) {
      if (!wanted.has(this.fractures[i].key)) {
        this.fractures[i].mesh.dispose(false, false);
        this.fractures.splice(i, 1);
      }
    }
  }

  sync(frame: RenderFrameState): void {
    if (this.disposed) return;
    const dirty =
      frame.wallsVersion !== this.lastWallsVersion ||
      frame.sandboxVersion !== this.lastSandboxVersion ||
      frame.sandboxActive !== this.lastSandboxActive ||
      frame.stashesVersion !== this.lastStashesVersion ||
      frame.scarsVersion !== this.lastScarsVersion;
    if (!dirty) return;
    const collected = this.collectPlacements(frame);
    this.writeBuckets(collected);
    this.writeContacts(collected.contacts);
    this.writeCrates(collected.crates);
    this.syncFractures(collected.cracks);
    this.lastWallsVersion = frame.wallsVersion;
    this.lastSandboxVersion = frame.sandboxVersion;
    this.lastStashesVersion = frame.stashesVersion;
    this.lastScarsVersion = frame.scarsVersion;
    this.lastSandboxActive = frame.sandboxActive;
    if (typeof window !== 'undefined') {
      (window as unknown as { __tank2tankWallInstances?: number }).__tank2tankWallInstances = collected.totalInstances;
    }
  }

  private lastSandboxActive = false;

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const bucket of this.buckets.values()) bucket.mesh.dispose(false, false);
    this.buckets.clear();
    this.bucketsByMat.clear();
    this.contactMesh?.dispose(false, false);
    this.crateMesh?.dispose(false, false);
    for (const f of this.fractures) f.mesh.dispose(false, false);
    this.fractures.length = 0;
    this.wallMat.dispose();
    this.weakMat.dispose();
    this.crateMat.dispose();
    this.fractureMat.dispose();
    this.contactMesh?.material?.dispose();
  }
}

export type { SimScar };
