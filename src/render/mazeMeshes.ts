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

import { CreatePlaneVertexData } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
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
  HP_BAR_FILL_HEIGHT, HP_BAR_OPACITY, HP_BAR_TRACK_COLOR, HP_BAR_TRACK_HEIGHT, HP_BAR_WIDTH,
  SANDBOX_WALL_THICKNESS, WALL_BEVEL_SEGMENTS, WALL_BEVEL_SIZE, WALL_CAP_CURVE_SEGMENTS,
  WALL_PRESENTATION_HEIGHT,
  WALL_PRESENTATION_SEGMENT_GAP, WALL_PRESENTATION_SEGMENT_LENGTH, WALL_PRESENTATION_THICKNESS, WALL_ROUGHNESS,
  hpBarView, sandboxCrackLevel, wallCornerRadius, wallGeometryBucketKey, wallPresentationSize,
  wallPresentationSegmentLengths,
} from '../constants';
import { stashAllWallBoxes } from '../lib/worldEvents';
import { WALL_HEIGHT } from '../lib/maze';
import type { RenderFrameState, SimScar } from '../engine/types';

// ---------------------------------------------------------------------------
// Scratch
// ---------------------------------------------------------------------------

const _m = new Matrix();
const _one = new Vector3(1, 1, 1);
const _pos = new Vector3(0, 0, 0);
const _identityQ = Quaternion.Identity();

function wallMaterial(name: string, scene: Scene, color: Color3): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  mat.diffuseColor.copyFrom(color);
  mat.ambientColor.set(0.31, 0.31, 0.31);
  mat.specularColor.setAll(0.24);
  mat.specularPower = 36;
  mat.roughness = WALL_ROUGHNESS;
  return mat;
}

/** Quarter-circle bevels follow the actual footprint, including on long
 * slabs. Each corner has its own tangent endpoints so the straight runs
 * stay perfectly flat. Wind like Babylon's built-in geometry, which uses
 * clockwise front faces in a right-handed scene. */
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
  const w = Number.isFinite(width) ? Math.max(0.01, width) : 0.01;
  const d = Number.isFinite(depth) ? Math.max(0.01, depth) : 0.01;
  const h = Number.isFinite(height) ? Math.max(0.01, height) : 0.01;
  const r = Math.min(Number.isFinite(radius) ? Math.max(0, radius) : 0, w / 2, d / 2);
  const bevel = Math.min(WALL_BEVEL_SIZE, r, h / 2);
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];
  const n = 4 * (WALL_CAP_CURVE_SEGMENTS + 1);
  const vertex = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => {
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    // A little cool bounce near the floor and a cleaner, brighter lip.
    const t = y / h;
    // Reserve headroom on upward-facing caps for specular highlights.
    const bounce = 0.105 * Math.max(0, nz) - 0.072 * Math.max(0, ny) ** 4;
    colors.push(0.955 + 0.065 * t + bounce, 0.966 + 0.05 * t + bounce, 0.98 + 0.03 * t + bounce, 1);
  };
  for (const side of [-1, 1]) {
    for (let step = 0; step <= WALL_BEVEL_SEGMENTS; step++) {
      const tilt = (step / WALL_BEVEL_SEGMENTS + (side < 0 ? -1 : 0)) * Math.PI / 2;
      const radial = Math.cos(tilt);
      const ny = Math.sin(tilt);
      const y = (side < 0 ? bevel : h - bevel) + bevel * ny;
      const ringRadius = r - bevel + bevel * radial;
      for (let corner = 0; corner < 4; corner++) {
        const cx = (corner === 0 || corner === 3 ? 1 : -1) * (w / 2 - r);
        const cz = (corner < 2 ? 1 : -1) * (d / 2 - r);
        for (let i = 0; i <= WALL_CAP_CURVE_SEGMENTS; i++) {
          const a = (corner + i / WALL_CAP_CURVE_SEGMENTS) * Math.PI / 2;
          const x = Math.cos(a); const z = Math.sin(a);
          vertex(cx + ringRadius * x, y, cz + ringRadius * z, radial * x, ny, radial * z);
        }
      }
    }
  }
  const top = positions.length / 3 - n;
  for (let ring = 0; ring < top; ring += n) {
    for (let i = 0; i < n; i++) {
      const a = ring + i; const b = ring + (i + 1) % n;
      indices.push(a, b, a + n, b, b + n, a + n);
    }
  }
  const center = top + n;
  vertex(0, h, 0, 0, 1, 0);
  vertex(0, 0, 0, 0, -1, 0);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    indices.push(center, top + i, top + j, center + 1, j, i);
  }
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.colors = colors;
  vd.applyToMesh(mesh);
  return mesh;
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
uniform mat4 viewProjection;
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
  gl_Position = viewProjection * finalWorld * vec4(position.x, 0.0, position.z, 1.0);
}`;
    ShaderStore.ShadersStore[`${CONTACT_SHADOW_NAME}FragmentShader`] = `
precision highp float;
uniform float uDarkMode;
varying vec2 vOffset;
varying vec2 vHalfSize;
void main() {
  vec2 d = abs(vOffset) - vHalfSize + 0.16;
  float r = max(0.0, length(max(d, vec2(0.0))) - 0.16);
  float a = 0.19 * exp(-5.4 * r);
  vec3 tint = mix(vec3(0.17, 0.24, 0.33), vec3(0.01, 0.02, 0.04), uDarkMode);
  gl_FragColor = vec4(tint, a * (1.0 + uDarkMode));
}`;
  }
}

function contactShadowMaterial(scene: Scene): ShaderMaterial {
  registerContactShadowShader();
  const mat = new ShaderMaterial(CONTACT_SHADOW_NAME, scene, CONTACT_SHADOW_NAME, {
    attributes: ['position'],
    uniforms: ['world', 'viewProjection', 'uDarkMode'],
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
  /** Null for whole-wall (sandbox/stash) cracks keyed by placement. */
  scarId: string | null;
  /** Growth stage (1..6 for scars) the mesh was built at; a scar mesh
   *  is rebuilt only when its stage changes, around the same anchor
   *  and seed. */
  stage: number;
  /** Placement the mesh was built from, retained so existing cracks can
   *  be rebuilt in place when the dark-mode palette flips. */
  placement: SlabPlacement;
  /** Palette the baked vertex colours were built for. */
  builtDark: boolean;
}

/** Vertex colour for one fracture vertex at bake shade `shade`
 *  (0.025 = darkest core .. ~0.45 = faintest edge). Light mode keeps
 *  the original dark-charcoal fissures (slightly cool-tinted).
 *  Dark mode lifts every shade into a crisp high-luminance cool
 *  chalk/ice-slate so cracks pop unmistakably on dark slate walls
 *  instead of vanishing into them (the old bake was near-black on
 *  near-black). Pure: the same shade always maps to the same colour. */
export function fractureShadeColor(shade: number, dark: boolean): [number, number, number] {
  const s = Number.isFinite(shade) ? shade : 0;
  if (dark) {
    const lift = Math.max(0, 1 - s);
    return [
      Math.min(1, 0.70 + lift * 0.24),
      Math.min(1, 0.78 + lift * 0.18),
      Math.min(1, 0.88 + lift * 0.12),
    ];
  }
  return [s, s * 1.09, s * 1.22];
}

function buildFractureVertexData(
  x: number, z: number, width: number, depth: number,
  severity: number, hit?: { x: number; y: number; z: number },
  seedOverride?: number, dark = false,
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
  let seed = seedOverride !== undefined && Number.isFinite(seedOverride)
    ? (seedOverride >>> 0)
    : (Math.imul(Math.round(x * 13), 1973) ^ Math.imul(Math.round(z * 13), 9277)) >>> 0;
  if (seed === 0) seed = 1;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const point = (a: number, b: number, shade: number, back: boolean) => {
    const normal = (face + 0.008) * side * (back ? -1 : 1);
    const hh = Math.max(0.1, Math.min(height - 0.1, b));
    const t = clamp(a, half - 0.15);
    vertices.push(alongX ? t : normal, hh, alongX ? normal : t);
    const [cr, cg, cb] = fractureShadeColor(shade, dark);
    colors.push(cr, cg, cb, 1);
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
  matKind: 'wall' | 'thick' | 'weak';
  crack: number; // 0..3, severity = crack/3
  hit?: { x: number; y: number; z: number };
  contactW: number; contactD: number;
  /** Set for anchored per-scar cracks (null = whole-wall crack). */
  scarId?: string | null;
  scarSeed?: number;
  /** Growth stage 1..6 for scar cracks. */
  stage?: number;
  opacity?: number;
}

export interface MazeRendererOptions {
  shadowGenerator?: ShadowGenerator | null;
  addShadowCaster?: (mesh: Mesh) => void;
}

interface CrateHpSlot {
  id: string;
  root: TransformNode;
  track: Mesh;
  fill: Mesh;
  fillMat: StandardMaterial;
  lastColor: string;
}

const WALL_LIGHT = Color3.FromHexString('#d1d4d8');
const THICK_LIGHT = Color3.FromHexString('#bfc5cc');
const WALL_DARK = Color3.FromHexString('#2e3746');
const THICK_DARK = Color3.FromHexString('#232b38');

export class MazeRenderer {
  private readonly contactMat: ShaderMaterial;
  private dark = false;
  private palette = 0;
  private lastFrameTime = NaN;
  private readonly scene: Scene;
  private readonly addShadowCaster: ((mesh: Mesh) => void) | null;
  private readonly wallMat: StandardMaterial;
  private readonly thickMat: StandardMaterial;
  private readonly weakMat: StandardMaterial;
  private readonly crateMat: StandardMaterial;
  private readonly crateHpTrackMat: StandardMaterial;
  private readonly fractureMat: StandardMaterial;
  private readonly buckets = new Map<string, Bucket>();
  private readonly bucketsByMat = new Map<string, Bucket>();
  private contactMesh: Mesh | null = null;
  private contactMatrices: Float32Array = new Float32Array(0);
  private crateMesh: Mesh | null = null;
  private crateMatrices: Float32Array = new Float32Array(0);
  private readonly crateHpSlots = new Map<string, CrateHpSlot>();
  private fractures: FractureMesh[] = [];
  private lastWallsVersion = NaN;
  private lastSandboxVersion = NaN;
  private lastStashesVersion = NaN;
  private lastScarsVersion = NaN;
  private disposed = false;

  constructor(scene: Scene, options: MazeRendererOptions = {}) {
    this.scene = scene;
    this.addShadowCaster = options.addShadowCaster ?? null;
    this.contactMat = contactShadowMaterial(scene);
    this.contactMat.setFloat('uDarkMode', 0);
    this.wallMat = wallMaterial('maze-wall', scene, WALL_LIGHT);
    // Grand-maze thick walls: slightly heavier architectural studio grey.
    this.thickMat = wallMaterial('maze-thick-wall', scene, THICK_LIGHT);
    this.weakMat = wallMaterial('maze-weak-wall', scene, Color3.FromHexString(WEAK_WALL_COLOR));
    this.crateMat = new StandardMaterial('loot-crate', scene);
    this.crateMat.diffuseColor = Color3.FromHexString(LOOT_CRATE_COLOR);
    this.crateMat.specularColor.setAll(0.18);
    this.crateMat.roughness = 0.7;
    this.crateHpTrackMat = new StandardMaterial('stash-crate-hp-track', scene);
    this.crateHpTrackMat.emissiveColor = Color3.FromHexString(HP_BAR_TRACK_COLOR);
    this.crateHpTrackMat.disableLighting = true;
    this.crateHpTrackMat.alpha = HP_BAR_OPACITY;
    this.crateHpTrackMat.backFaceCulling = false;
    this.fractureMat = new StandardMaterial('wall-fractures', scene);
    this.fractureMat.disableLighting = true;
    // Vertex colours carry the crack read; emissive starts black and
    // applyPalette lifts a subtle cool glow as dark mode fades in.
    this.fractureMat.emissiveColor.setAll(0);
    this.fractureMat.backFaceCulling = false;
    if (options.shadowGenerator) {
      this.addShadowCaster = (m) => { options.shadowGenerator!.addShadowCaster(m); };
    }
    void WALL_PRESENTATION_THICKNESS;
  }

  private getBucket(key: string, segSize: [number, number, number], matKind: 'wall' | 'thick' | 'weak'): Bucket {
    const mk = `${matKind}:${key}`;
    let bucket = this.bucketsByMat.get(mk);
    if (bucket) return bucket;
    const p = wallPresentationSize(segSize);
    const radius = wallCornerRadius(p);
    const mesh = createWallSlabMesh(`wall-${mk}`, p[0], p[1], p[2], radius, this.scene);
    mesh.material = matKind === 'weak' ? this.weakMat : matKind === 'thick' ? this.thickMat : this.wallMat;
    mesh.useVertexColors = true;
    mesh.isVisible = true;
    // The highest surfaces in the arena only cast. Skipping self-shadow
    // sampling keeps the long, flat tops free of PCF stippling.
    mesh.receiveShadows = false;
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
    mesh.material = this.contactMat;
    mesh.isVisible = true;
    mesh.isPickable = false;
    mesh.renderingGroupId = 0;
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
    crates: { id: string; x: number; z: number; hp: number; maxHp: number }[];
    cracks: SlabPlacement[];
    totalInstances: number;
  } {
    const byBucket = new Map<string, { bucket: Bucket; mats: Matrix[] }>();
    const contacts: { x: number; z: number; w: number; d: number }[] = [];
    const crates: { id: string; x: number; z: number; hp: number; maxHp: number }[] = [];
    const cracks: SlabPlacement[] = [];
    let totalInstances = 0;

    const pushSlab = (
      x: number, z: number, segSize: [number, number, number],
      matKind: 'wall' | 'thick' | 'weak', crack: number,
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

    // Maze walls: one WallBox per 6u SECTION (section damage). Thick
    // (grandMaze) sections render on the thick material at their true
    // 4.2u footprint; a section at/below one presentation segment
    // (+0.5 slack, so an 8.1u thick end-section stays one solid slab)
    // emits unsplit, longer sections sub-segment as before.
    for (const w of frame.walls) {
      const matKind: 'wall' | 'thick' = w.wallType === 'thick' ? 'thick' : 'wall';
      const p = wallPresentationSize(w.size);
      const horizontal = p[0] >= p[2];
      const runLen = horizontal ? p[0] : p[2];
      if (runLen <= WALL_PRESENTATION_SEGMENT_LENGTH + 0.5) {
        pushSlab(w.position[0], w.position[2], w.size, matKind, 0, undefined, p[0], p[2]);
        continue;
      }
      const segs = wallPresentationSegmentLengths(runLen);
      let cursor = -runLen / 2;
      for (const len of segs) {
        const off = cursor + len / 2;
        cursor += len + WALL_PRESENTATION_SEGMENT_GAP;
        const segSize: [number, number, number] = horizontal ? [len, p[1], p[2]] : [p[0], p[1], len];
        pushSlab(
          horizontal ? w.position[0] + off : w.position[0],
          horizontal ? w.position[2] : w.position[2] + off,
          segSize, matKind, 0,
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

    // Stash rooms: render directly from stashAllWallBoxes (the exact same
    // 6u per-section geometry used by physics/shells — normal arena walls,
    // damaged/scarred/breached one 6u section at a time via frame.scars).
    for (const stash of frame.stashes) {
      const room = stash.room;
      for (const box of stashAllWallBoxes(room, stash.wallHp)) {
        const w = box.maxX - box.minX;
        const d = box.maxZ - box.minZ;
        const bx = (box.minX + box.maxX) / 2;
        const bz = (box.minZ + box.maxZ) / 2;
        pushSlab(bx, bz, [w, WALL_HEIGHT, d], 'wall', 0);
      }
      if (!stash.looted && stash.crateHp > 0) {
        crates.push({ id: room.id, x: room.center.x, z: room.center.z, hp: stash.crateHp, maxHp: stash.crateMaxHp });
      }
    }

    // Anchored scar cracks on maze walls: each scar is an independent
    // crack with its own anchor + seed. Severity combines LOCAL scar
    // damage (60% of wall HP reads as a fully-grown crack) clamped to
    // [0.18, 1]; the growth stage quantises it to 6 rebuild steps so
    // repeated hits visibly grow branches from the same anchor point.
    for (const scar of frame.scars) {
      if (!(scar.opacity > 0)) continue;
      const local = scar.maxHp > 0 ? scar.damage / (scar.maxHp * 0.6) : 0;
      const severity = Math.max(0.18, Math.min(1, local));
      const stage = Math.max(1, Math.min(6, Math.round(severity * 6)));
      cracks.push({
        x: scar.wallX, z: scar.wallZ, width: scar.width, depth: scar.depth,
        matKind: 'wall', crack: stage,
        hit: { x: scar.x, y: scar.y, z: scar.z },
        contactW: scar.width, contactD: scar.depth,
        scarId: scar.id, scarSeed: scar.seed, stage,
        opacity: scar.opacity,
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
      entry.bucket.mesh.isVisible = entry.mats.length > 0;
      entry.bucket.mesh.thinInstanceCount = entry.mats.length;
      if (entry.mats.length > 0) entry.bucket.mesh.thinInstanceBufferUpdated('matrix');
    }
    for (const bucket of this.buckets.values()) {
      if (!active.has(bucket.key)) {
        bucket.mesh.isVisible = false;
        bucket.mesh.thinInstanceCount = 0;
      }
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
    mesh.isVisible = n > 0;
    mesh.thinInstanceCount = n;
    if (n > 0) mesh.thinInstanceBufferUpdated('matrix');
  }

  private acquireCrateHpSlot(id: string): CrateHpSlot {
    const existing = this.crateHpSlots.get(id);
    if (existing) return existing;
    const root = new TransformNode(`stash-hp-root-${id}`, this.scene);
    root.billboardMode = Mesh.BILLBOARDMODE_ALL;
    const track = new Mesh(`stash-hp-track-${id}`, this.scene);
    CreatePlaneVertexData({ width: 1, height: 1 }).applyToMesh(track);
    track.parent = root;
    track.material = this.crateHpTrackMat;
    track.scaling.set(HP_BAR_WIDTH, HP_BAR_TRACK_HEIGHT, 1);
    track.alphaIndex = 0;
    track.isPickable = false;
    track.renderingGroupId = 3;
    const fillMat = new StandardMaterial(`stash-hp-fill-${id}`, this.scene);
    fillMat.disableLighting = true;
    fillMat.alpha = HP_BAR_OPACITY;
    fillMat.backFaceCulling = false;
    const fill = new Mesh(`stash-hp-fill-${id}`, this.scene);
    CreatePlaneVertexData({ width: 1, height: 1 }).applyToMesh(fill);
    fill.parent = root;
    fill.material = fillMat;
    fill.scaling.set(HP_BAR_WIDTH, HP_BAR_FILL_HEIGHT, 1);
    fill.alphaIndex = 1;
    fill.isPickable = false;
    fill.renderingGroupId = 3;
    const slot: CrateHpSlot = { id, root, track, fill, fillMat, lastColor: '' };
    this.crateHpSlots.set(id, slot);
    return slot;
  }

  private writeCrates(crates: { id: string; x: number; z: number; hp: number; maxHp: number }[]): void {
    this.ensureCrateMesh();
    const mesh = this.crateMesh!;
    const n = Math.min(crates.length, this.crateMatrices.length / 16);
    const activeIds = new Set<string>();
    for (let i = 0; i < n; i++) {
      const c = crates[i];
      Matrix.ComposeToRef(_one, _identityQ, _pos.set(c.x, 0, c.z), _m);
      _m.copyToArray(this.crateMatrices, i * 16);
      activeIds.add(c.id);
      const slot = this.acquireCrateHpSlot(c.id);
      slot.root.position.set(c.x, 2.05, c.z);
      const view = hpBarView(c.hp, c.maxHp, false);
      const show = view.visible && c.hp > 0;
      slot.track.isVisible = show;
      slot.fill.isVisible = show;
      if (show) {
        slot.track.scaling.set(HP_BAR_WIDTH, HP_BAR_TRACK_HEIGHT, 1);
        slot.fill.scaling.set(HP_BAR_WIDTH * view.fraction, HP_BAR_FILL_HEIGHT, 1);
        slot.fill.position.x = -(HP_BAR_WIDTH * (1 - view.fraction)) / 2;
        if (slot.lastColor !== view.color) {
          slot.lastColor = view.color;
          slot.fillMat.emissiveColor = Color3.FromHexString(view.color);
        }
      }
    }
    for (const [id, slot] of this.crateHpSlots) {
      if (!activeIds.has(id)) {
        slot.fillMat.dispose();
        slot.track.dispose(false, false);
        slot.fill.dispose(false, false);
        slot.root.dispose();
        this.crateHpSlots.delete(id);
      }
    }
    mesh.isVisible = n > 0;
    mesh.thinInstanceCount = n;
    if (n > 0) mesh.thinInstanceBufferUpdated('matrix');
  }

  /** Scar cracks are keyed by scar.id: an existing mesh at the same
   *  growth stage is reused untouched; a stage increase rebuilds ONLY
   *  that mesh, around the SAME anchor point and scar.seed (never a
   *  jump). Whole-wall cracks (sandbox/stash) keep placement keys. */
  private syncFractures(cracks: SlabPlacement[]): void {
    const wanted = new Set<string>();
    for (const c of cracks) {
      const scarId = c.scarId ?? null;
      const stage = c.stage ?? c.crack;
      const key = scarId
        ? `scar:${scarId}`
        : `${c.x.toFixed(2)},${c.z.toFixed(2)},${c.crack},${c.hit ? c.hit.x.toFixed(2) : ''}`;
      wanted.add(key);
      const existing = this.fractures.find((f) => f.key === key);
      if (existing && existing.stage === stage && existing.builtDark === this.dark) {
        existing.placement = c;
        existing.mesh.visibility = c.opacity ?? 1;
        continue;
      }
      if (existing && scarId) {
        const vd = buildFractureVertexData(c.x, c.z, c.width, c.depth, stage / 6, c.hit, c.scarSeed, this.dark);
        vd.applyToMesh(existing.mesh);
        existing.stage = stage;
        existing.placement = c;
        existing.builtDark = this.dark;
        existing.mesh.visibility = c.opacity ?? 1;
        continue;
      }
      if (existing && existing.builtDark !== this.dark) {
        // Live palette flip: rebake this crack's vertex colours in the
        // new mode around the same anchor/seed (scar and whole-wall
        // placements alike) so toggling dark mode updates instantly.
        const p = c;
        const vd = p.scarId
          ? buildFractureVertexData(p.x, p.z, p.width, p.depth, stage / 6, p.hit, p.scarSeed, this.dark)
          : buildFractureVertexData(p.x, p.z, p.width, p.depth, p.crack / 3, p.hit, undefined, this.dark);
        vd.applyToMesh(existing.mesh);
        existing.stage = stage;
        existing.placement = p;
        existing.builtDark = this.dark;
        existing.mesh.visibility = p.opacity ?? 1;
        continue;
      }
      if (existing) {
        existing.placement = c;
        continue;
      }
      const vd = scarId
        ? buildFractureVertexData(c.x, c.z, c.width, c.depth, stage / 6, c.hit, c.scarSeed, this.dark)
        : buildFractureVertexData(c.x, c.z, c.width, c.depth, c.crack / 3, c.hit, undefined, this.dark);
      const mesh = new Mesh(`fracture-${key}`, this.scene);
      vd.applyToMesh(mesh);
      mesh.material = this.fractureMat;
      mesh.useVertexColors = true;
      mesh.position.set(c.x, 0, c.z);
      mesh.isPickable = false;
      mesh.isVisible = true;
      mesh.visibility = c.opacity ?? 1;
      this.fractures.push({ mesh, key, scarId, stage, placement: c, builtDark: this.dark });
    }
    for (let i = this.fractures.length - 1; i >= 0; i--) {
      if (!wanted.has(this.fractures[i].key)) {
        this.fractures[i].mesh.dispose(false, false);
        this.fractures.splice(i, 1);
      }
    }
  }

  /** Every-frame scar fade: O(active scars), zero allocations. Babylon
   *  8's default shader multiplies alpha by per-mesh `visibility` and
   *  enables blending when it drops below 1, so the shared fracture
   *  material fades each crack independently and cleanly. */
  private applyScarFade(frame: RenderFrameState): void {
    if (this.fractures.length === 0 || frame.scars.length === 0) return;
    for (let i = 0; i < frame.scars.length; i++) {
      const scar = frame.scars[i];
      for (let j = 0; j < this.fractures.length; j++) {
        const f = this.fractures[j];
        if (f.scarId === scar.id) f.mesh.visibility = scar.opacity;
      }
    }
  }

  setDarkMode(dark: boolean): void {
    if (dark === this.dark) return;
    this.dark = dark;
    // Rebake every live crack for the new palette right away (same
    // anchors/seeds/stages) — no waiting for the next scars rebuild.
    for (const f of this.fractures) {
      if (f.builtDark === dark) continue;
      const p = f.placement;
      const vd = f.scarId
        ? buildFractureVertexData(p.x, p.z, p.width, p.depth, f.stage / 6, p.hit, p.scarSeed, dark)
        : buildFractureVertexData(p.x, p.z, p.width, p.depth, p.crack / 3, p.hit, undefined, dark);
      vd.applyToMesh(f.mesh);
      f.builtDark = dark;
    }
    if (!Number.isFinite(this.lastFrameTime)) this.applyPalette(dark ? 1 : 0);
  }

  // Body, bevel and cap share the same vertex-tinted material. Leave the
  // contrasting weak-wall paint intact as a gameplay cue.
  private applyPalette(t: number): void {
    if (t === this.palette) return;
    this.palette = t;
    // Fracture glow eases in with the palette (black in light mode,
    // subtle cool ice-glow in dark mode) so the brightened dark-mode
    // vertex colours gain a gentle bloom-free lift on slate walls.
    this.fractureMat.emissiveColor.set(0.38 * t, 0.46 * t, 0.58 * t);
    Color3.LerpToRef(WALL_LIGHT, WALL_DARK, t, this.wallMat.diffuseColor);
    Color3.LerpToRef(THICK_LIGHT, THICK_DARK, t, this.thickMat.diffuseColor);
    this.wallMat.ambientColor.setAll(0.31 - 0.275 * t);
    this.thickMat.ambientColor.copyFrom(this.wallMat.ambientColor);
    this.wallMat.specularColor.setAll(0.24 - 0.16 * t);
    this.thickMat.specularColor.copyFrom(this.wallMat.specularColor);
    this.contactMat.setFloat('uDarkMode', t);
  }

  sync(frame: RenderFrameState): void {
    if (this.disposed) return;
    const dt = frame.elapsedTime - this.lastFrameTime;
    this.lastFrameTime = frame.elapsedTime;
    if (this.palette !== (this.dark ? 1 : 0)) {
      const step = dt >= 0 ? dt / 0.18 : 1;
      this.applyPalette(this.dark ? Math.min(1, this.palette + step) : Math.max(0, this.palette - step));
    }
    // Decoupled: wall/contact/crate ThinInstance buffers rebuild ONLY
    // on walls/sandbox/stash changes; scar fracture meshes rebuild on
    // scarsVersion (or walls changed, which drops scars wholesale);
    // scar fade is applied every frame below at O(active scars).
    const wallsDirty =
      frame.wallsVersion !== this.lastWallsVersion ||
      frame.sandboxVersion !== this.lastSandboxVersion ||
      frame.sandboxActive !== this.lastSandboxActive ||
      frame.stashesVersion !== this.lastStashesVersion;
    const scarsDirty = wallsDirty || frame.scarsVersion !== this.lastScarsVersion;
    if (wallsDirty || scarsDirty) {
      const collected = this.collectPlacements(frame);
      if (wallsDirty) {
        this.writeBuckets(collected);
        this.writeContacts(collected.contacts);
        this.writeCrates(collected.crates);
      }
      this.syncFractures(collected.cracks);
      this.lastWallsVersion = frame.wallsVersion;
      this.lastSandboxVersion = frame.sandboxVersion;
      this.lastStashesVersion = frame.stashesVersion;
      this.lastScarsVersion = frame.scarsVersion;
      this.lastSandboxActive = frame.sandboxActive;
      if (wallsDirty && typeof window !== 'undefined') {
        (window as unknown as { __tank2tankWallInstances?: number }).__tank2tankWallInstances = collected.totalInstances;
      }
    }
    this.applyScarFade(frame);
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
    for (const slot of this.crateHpSlots.values()) {
      slot.fillMat.dispose();
      slot.track.dispose(false, false);
      slot.fill.dispose(false, false);
      slot.root.dispose();
    }
    this.crateHpSlots.clear();
    for (const f of this.fractures) f.mesh.dispose(false, false);
    this.fractures.length = 0;
    this.wallMat.dispose();
    this.thickMat.dispose();
    this.weakMat.dispose();
    this.crateMat.dispose();
    this.crateHpTrackMat.dispose();
    this.fractureMat.dispose();
    this.contactMat.dispose();
  }
}

export type { SimScar };
