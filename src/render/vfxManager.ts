// VfxManager — first-party Babylon.js 8 VFX (Phase 3c of the
// Babylon+Rapier2D migration, see docs/BABYLON_RAPIER2D_PLAN.md §1.3/§3).
//
// Ports the old R3F/Three.js effect surface 1:1 onto Babylon primitives:
//   - CombatLight (shell streaks + spark fans)   -> ThinInstance shells/wakes/sparks
//   - Effects.ImpactBurstPool (ring + core)      -> ThinInstance burst pools
//   - Effects.TreadTrail (pooled instanced fade) -> ThinInstance treads
//   - Shield (Fresnel + crackling arc shader)    -> Babylon ShaderMaterial bubble
//   - + new Babylon ParticleSystem smoke/dust plumes (procedural textures,
//     zero network fetches so the build keeps working from any IPFS CID
//     path / fully offline) and jagged CreateLines electric arcs.
//
// GPU-cost rules (mobile 60 FPS, old-iPhone/Safari<16 safe):
//   - Deep `@babylonjs/core/...` imports ONLY (tree-shaking; never the barrel).
//   - One ThinInstance draw call per effect family (shells, wakes, burst
//     cores, burst rings, sparks, treads) with preallocated matrix +
//     `instanceColor` RGBA buffers rewritten in place every frame —
//     zero allocation on the 60 Hz path (module scratch objects only).
//   - SELECTIVE half-res GlowLayer: `setExcludedByDefault(true)` +
//     `addIncludedOnlyMesh(...)` so ONLY luminous VFX (shells, electric
//     arcs, impact cores) glow — never the white studio
//     floor, walls or tanks.
//   - No Object.fromEntries / Object.hasOwn / String.replaceAll anywhere.
import { GlowLayer } from '@babylonjs/core/Layers/glowLayer';
import { isSiegeBossId } from '../lib/entities';
import { ParticleSystem } from '@babylonjs/core/Particles/particleSystem';
import type { PointParticleEmitter } from '@babylonjs/core/Particles/EmitterTypes/pointParticleEmitter';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Material } from '@babylonjs/core/Materials/material';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
// Side-effect module: augments Mesh.prototype with thinInstance* APIs
// (no runtime export — the bare import is what registers them).
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import { CreateLines } from '@babylonjs/core/Meshes/Builders/linesBuilder';
import type { LinesMesh } from '@babylonjs/core/Meshes/linesMesh';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { CHARGE_COST, CHARGE_SPEED } from '../lib/ramCollision';
import {
  burstVisual,
  treadOpacity,
  treadPairPositions,
  IMPACT_BURST_LIFE_SECONDS,
  IMPACT_BURST_MAX,
  IMPACT_SPHERE_RADIUS,
  IMPACT_SPHERE_MIN_SCALE,
  IMPACT_RING_OUTER_RADIUS,
  TREAD_MARK_COLOR,
  TREAD_MARK_LENGTH,
  TREAD_MARK_Y,
  TREAD_MARK_MAX,
  TREAD_MARK_WIDTH,
  type BurstVisualResult,
} from '../constants';
import type { RenderFrameState, ShellRound, SimBurst } from '../engine/types';

// ---------------------------------------------------------------------------
// Small pure helpers (module-level scratch — never allocated per frame)
// ---------------------------------------------------------------------------

function rand(a: number, b: number): number {
  return a + Math.random() * (b - a);
}

/** '#rrggbb' -> [r,g,b] in 0..1 (sRGB values, matching how the rest of the
 *  renderer feeds Color3.FromHexString components). Invalid -> white. */
function hexToRgb(hex: string): [number, number, number] {
  if (typeof hex !== 'string' || hex.charAt(0) !== '#' || hex.length !== 7) return [1, 1, 1];
  const n = parseInt(hex.slice(1), 16);
  if (!Number.isFinite(n)) return [1, 1, 1];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Shell tint per round — byte-identical to CombatLight.tsx. */
const ROUND_RGB: Record<ShellRound, [number, number, number]> = {
  standard: hexToRgb('#ff950c'),
  piercing: hexToRgb('#00a2ff'),
  heavy: hexToRgb('#ff4b11'),
  hostile: hexToRgb('#ef2641'),
  siege: hexToRgb('#b436f5'),
};

/** Per-round visual size from CombatLight: [quadWidth, maxStreakLength]. */
const ROUND_SIZE: Record<ShellRound, [number, number]> = {
  standard: [0.76, 2.25],
  piercing: [0.52, 4.2],
  heavy: [1.15, 3.1],
  hostile: [0.76, 2.25],
  siege: [0.9, 2.6],
};

const burstColorCache = new Map<string, [number, number, number]>();
function burstRgb(color: string): [number, number, number] {
  let rgb = burstColorCache.get(color);
  if (!rgb) {
    rgb = hexToRgb(color);
    // Bounded cache: burst colours are a tiny fixed palette in practice.
    if (burstColorCache.size < 32) burstColorCache.set(color, rgb);
  }
  return rgb;
}

const MAX_SHELLS = 256;
const MAX_SPARKS = 224;
const ARC_POOL = 16;
const FLASH_POOL = 4;
const MAX_BURSTS = IMPACT_BURST_MAX + FLASH_POOL;
const ELECTRIC_RGB = hexToRgb('#98faff');
const ARC_POINTS = 9;
// Resolve the canonical lateral offset once. Rotate it in place instead
// of rebuilding three arrays per mark with treadPairPositions(t.x, t.z, t.yaw).
const TREAD_OFFSET = treadPairPositions(0, 0, 0)[1][0];

const _v = new Vector3();
const _v2 = new Vector3();
const _scale = new Vector3();
const _quat = new Quaternion();
const _quat2 = new Quaternion();
const _mat = new Matrix();
const _burstVis: BurstVisualResult = { t: 0, opacity: 0, ringScale: 0, sphereScale: 0 };
const X_AXIS = new Vector3(1, 0, 0);

interface SparkRecord {
  ox: number; oy: number; oz: number;
  vx: number; vy: number; vz: number;
  bornAt: number; life: number;
  r: number; g: number; b: number; size: number;
  active: boolean;
}

type ArcMode = 'line' | 'burst';
interface ArcRecord {
  mesh: LinesMesh;
  positions: Float32Array;
  mode: ArcMode;
  active: boolean;
  age: number;
  life: number;
  // 'line': A -> B jagged bolt. 'burst': jagged bolt wandering around C
  // along tangent (tx, tz) in the XZ plane.
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
  tx: number; tz: number;
  spread: number;
}

// ---------------------------------------------------------------------------
// Shield bubble shader — Babylon port of Shield.tsx (Fresnel rim + two
// narrow crackling discharge bands + spawn-protection shimmer uniforms).
// The Three.js version used view-space normalMatrix; here rim is computed
// in world space (normal transformed by `world`, view dir from the
// `cameraPosition` uniform Babylon binds automatically) — equivalent read.
// ---------------------------------------------------------------------------
const SHIELD_VERTEX = `
attribute vec3 position;
attribute vec3 normal;
uniform mat4 worldViewProjection;
uniform mat4 world;
uniform vec3 cameraPosition;
varying vec3 vLocal;
varying float vRim;
void main(void) {
  vLocal = position;
  vec4 worldPos = world * vec4(position, 1.0);
  // Inverse-transpose for the nonuniformly scaled shield ellipsoid.
  mat3 basis = mat3(world);
  vec3 norm2 = vec3(dot(basis[0], basis[0]), dot(basis[1], basis[1]), dot(basis[2], basis[2]));
  vec3 normalW = normalize(basis * (normal / norm2));
  vec3 viewDir = normalize(cameraPosition - worldPos.xyz);
  vRim = 1.0 - abs(dot(normalW, viewDir));
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;
const SHIELD_FRAGMENT = `
precision highp float;
uniform float uSeconds;
uniform float uCharge;
uniform float uStrength;
varying vec3 vLocal;
varying float vRim;
float noise1(float x) {
  float a = floor(x);
  return mix(fract(sin(a * 78.17) * 4375.3), fract(sin((a + 1.0) * 78.17) * 4375.3), fract(x)) - 0.5;
}
void main(void) {
  float x = atan(vLocal.x, vLocal.z) + 13.0 * floor(uSeconds * 19.0);
  float y = vLocal.y - 0.24 * sin(3.0 * x) - 0.32 * noise1(x * 8.0) - 0.17 * noise1(x * 29.0);
  float bolt = min(abs(y), abs(y + 0.28 * sin(x * 4.0) + 0.09 * noise1(x * 42.0)) + 0.014);
  float rim = clamp(vRim, 0.0, 1.0);
  float arc = uCharge * (exp(-bolt * 43.0) + 0.28 * exp(-bolt * 10.0));
  float glint = 0.5 + 0.5 * sin(6.0 * vLocal.x + 4.0 * vLocal.z + uSeconds * 3.0);
  vec3 cyan = mix(vec3(0.01, 0.63, 0.96), vec3(0.74, 1.0, 1.0), min(1.0, arc + glint * rim * 0.5));
  float alpha = uStrength * (0.012 + 0.22 * rim + 0.86 * rim * rim) + arc * (0.17 + rim);
  gl_FragColor = vec4(cyan, min(0.9, alpha));
}
`;

// ---------------------------------------------------------------------------
// VfxManager
// ---------------------------------------------------------------------------
export class VfxManager {
  private readonly _scene: Scene;
  private _disposed = false;

  // Selective glow (half-res, included-only meshes).
  private readonly _glow: GlowLayer;

  // Procedural particle textures (in-memory DynamicTexture, zero fetches).
  private readonly _softTex: DynamicTexture;
  private readonly _coreTex: DynamicTexture;

  // Particle pools.
  private readonly _muzzleSmoke: ParticleSystem;
  private readonly _damageSmoke: ParticleSystem;
  private readonly _damageSmokePos = new Vector3();
  private readonly _explosionSmoke: ParticleSystem;
  private readonly _explosionFire: ParticleSystem;
  private readonly _dust: ParticleSystem;
  private readonly _particleSystems: ParticleSystem[] = [];

  // Shells + tracer wakes (ThinInstance, 1 draw call each).
  private readonly _shellMesh: Mesh;
  private readonly _shellMatrices = new Float32Array(MAX_SHELLS * 16);
  private readonly _shellColors = new Float32Array(MAX_SHELLS * 4);
  private readonly _wakeMesh: Mesh;
  private readonly _wakeMatrices = new Float32Array(MAX_SHELLS * 16);
  private readonly _wakeColors = new Float32Array(MAX_SHELLS * 4);

  // Impact bursts: shrinking flash core + expanding shockwave ring.
  private readonly _burstCoreMesh: Mesh;
  private readonly _burstCoreMatrices = new Float32Array(MAX_BURSTS * 16);
  private readonly _burstCoreColors = new Float32Array(MAX_BURSTS * 4);
  private readonly _burstRingMesh: Mesh;
  private readonly _burstRingMatrices = new Float32Array(MAX_BURSTS * 16);
  private readonly _burstRingColors = new Float32Array(MAX_BURSTS * 4);
  private readonly _flashes = Array.from({ length: FLASH_POOL }, () => ({
    x: 0, y: 0, z: 0, bornAt: -Infinity, energy: 0,
  }));
  private _flashCursor = 0;
  private _crackleTimer = 0;
  private _crackleIndex = 0;

  // Ballistic spark streaks (ThinInstance planes oriented along velocity).
  private readonly _sparkMesh: Mesh;
  private readonly _sparkMatrices = new Float32Array(MAX_SPARKS * 16);
  private readonly _sparkColors = new Float32Array(MAX_SPARKS * 4);
  private readonly _sparks: SparkRecord[] = [];
  private _sparkCursor = 0;

  // Fading tread marks (ThinInstance planes, 2 * TREAD_MARK_MAX).
  private readonly _treadMesh: Mesh;
  private readonly _treadMatrices = new Float32Array(TREAD_MARK_MAX * 2 * 16);
  private readonly _treadColors = new Float32Array(TREAD_MARK_MAX * 2 * 4);
  private readonly _treadRgb: [number, number, number];
  private _treadMatricesVersion = -1;
  private readonly _treadCount = () => this._treadMesh.thinInstanceCount;

  // Local shield / spawn-protection bubble.
  private readonly _shieldMesh: Mesh;
  private readonly _shieldMat: ShaderMaterial;

  // Crackling electric arcs.
  private readonly _arcs: ArcRecord[] = [];
  private _arcCursor = 0;

  // Materials to dispose explicitly (meshes never dispose materials).
  private readonly _materials: StandardMaterial[] = [];

  constructor(scene: Scene) {
    this._scene = scene;
    scene.useRightHandedSystem = true;

    // --- Selective half-res glow: ONLY luminous VFX meshes glow. ---------
    this._glow = new GlowLayer('tank2tank-glow', scene, {
      mainTextureRatio: 0.5,
      blurKernelSize: 14,
      mainTextureSamples: 1,
    });
    this._glow.intensity = 0.16;
    this._glow.setExcludedByDefault(true);
    this._glow.isEnabled = false;

    // --- Procedural soft particle textures (zero network fetches). -------
    this._softTex = makeSoftTexture(scene, 'tank2tank-smoke-soft', false);
    this._coreTex = makeSoftTexture(scene, 'tank2tank-spark-core', true);

    // --- Particle systems (all start stopped with emitRate 0; sync drives
    //     them via emitRate for continuous effects and manualEmitCount
    //     for one-shot bursts).
    this._muzzleSmoke = this._makeParticles('tank2tank-muzzle-smoke', 48, this._softTex, 0);
    this._damageSmoke = this._makeParticles('tank2tank-damage-smoke', 120, this._softTex, 0);
    this._explosionSmoke = this._makeParticles('tank2tank-explosion-smoke', 90, this._softTex, 0);
    this._explosionFire = this._makeParticles('tank2tank-explosion-fire', 60, this._coreTex, 0);
    this._dust = this._makeParticles('tank2tank-wall-dust', 160, this._softTex, 0);

    configureSmoke(this._muzzleSmoke, {
      blend: ParticleSystem.BLENDMODE_STANDARD,
      dir1: [-0.35, 0.0, -0.35], dir2: [0.35, 0.5, 0.35],
      power: [0.8, 1.6], life: [0.35, 0.65], size: [0.5, 0.95],
      color1: [0.71, 0.76, 0.82, 0.62], color2: [0.86, 0.89, 0.92, 0.52],
    });
    configureSmoke(this._damageSmoke, {
      blend: ParticleSystem.BLENDMODE_STANDARD,
      dir1: [-0.18, 0.75, -0.18], dir2: [0.18, 1.25, 0.18],
      power: [0.5, 1.0], life: [0.9, 1.6], size: [0.5, 1.15],
      color1: [0.56, 0.61, 0.68, 0.43], color2: [0.78, 0.82, 0.86, 0.32],
      gravityY: 0.45,
    });
    configureSmoke(this._explosionSmoke, {
      blend: ParticleSystem.BLENDMODE_STANDARD,
      dir1: [-1.1, -0.1, -1.1], dir2: [1.1, 1.3, 1.1],
      power: [1.2, 3.0], life: [0.8, 1.5], size: [0.9, 1.9],
      color1: [0.65, 0.69, 0.73, 0.5], color2: [0.88, 0.9, 0.92, 0.45],
      gravityY: 0.8,
    });
    configureSmoke(this._explosionFire, {
      blend: ParticleSystem.BLENDMODE_STANDARD,
      dir1: [-1.0, -0.2, -1.0], dir2: [1.0, 1.4, 1.0],
      power: [1.6, 3.6], life: [0.25, 0.5], size: [0.7, 1.5],
      color1: [1.0, 0.72, 0.3, 0.85], color2: [1.0, 0.42, 0.12, 0.55],
    });
    configureSmoke(this._dust, {
      blend: ParticleSystem.BLENDMODE_STANDARD,
      dir1: [-0.85, 0.05, -0.85], dir2: [0.85, 1.15, 0.85],
      power: [0.8, 2.0], life: [0.45, 0.85], size: [0.45, 1.05],
      color1: [0.69, 0.74, 0.8, 0.58], color2: [0.87, 0.89, 0.91, 0.28],
      gravityY: -2.2,
    });
    for (const ps of this._particleSystems) ps.start();

    // --- Shells (elongated sphere, per-instance round colour). ----------
    const shellMat = this._makeUnlitMaterial('tank2tank-shells', false);
    shellMat.transparencyMode = Material.MATERIAL_OPAQUE;
    this._shellMesh = CreateSphere('tank2tank-shells', { segments: 10, diameter: 2 }, scene);
    this._shellMesh.material = shellMat;
    this._initPool(this._shellMesh, this._shellMatrices, this._shellColors, MAX_SHELLS);
    this._glow.addIncludedOnlyMesh(this._shellMesh);

    // --- Tracer wakes (tapered translucent quad trailing each shell). ---------
    const wakeMat = this._makeUnlitMaterial('tank2tank-wakes', false);
    wakeMat.backFaceCulling = false;
    wakeMat.transparencyMode = Material.MATERIAL_ALPHABLEND;
    this._wakeMesh = CreatePlane('tank2tank-wakes', {
      width: 1, height: 1,
    }, scene);
    // PlaneBuilder orders corners left-bottom through right-top. Use a
    // vertex alpha ramp so the wake disappears at its trailing end.
    const corners = this._wakeMesh.getVerticesData(VertexBuffer.PositionKind)!;
    const wakeTint: number[] = [];
    for (let i = 0; i < corners.length; i += 3) {
      const head = corners[i] > 0;
      if (!head) corners[i + 1] *= 0.16;
      wakeTint.push(1, 1, 1, head ? 1 : 0);
    }
    this._wakeMesh.setVerticesData(VertexBuffer.PositionKind, corners);
    this._wakeMesh.setVerticesData(VertexBuffer.ColorKind, wakeTint);
    this._wakeMesh.hasVertexAlpha = true;
    this._wakeMesh.material = wakeMat;
    this._initPool(this._wakeMesh, this._wakeMatrices, this._wakeColors, MAX_SHELLS);

    // --- Burst cores (shrinking flash sphere, glows). --------------------
    const coreMat = this._makeUnlitMaterial('tank2tank-burst-cores', false);
    coreMat.transparencyMode = Material.MATERIAL_ALPHABLEND;
    this._burstCoreMesh = CreateSphere('tank2tank-burst-cores', {
      segments: 12, diameter: IMPACT_SPHERE_RADIUS * 2,
    }, scene);
    this._burstCoreMesh.material = coreMat;
    this._initPool(this._burstCoreMesh, this._burstCoreMatrices, this._burstCoreColors, MAX_BURSTS);
    this._glow.addIncludedOnlyMesh(this._burstCoreMesh);

    // --- Burst rings (expanding shockwave torus, flat on the ground). ---
    const ringMat = this._makeUnlitMaterial('tank2tank-burst-rings', false);
    ringMat.transparencyMode = Material.MATERIAL_ALPHABLEND;
    this._burstRingMesh = CreateTorus('tank2tank-burst-rings', {
      diameter: IMPACT_RING_OUTER_RADIUS * 2, thickness: 0.14, tessellation: 24,
    }, scene);
    this._burstRingMesh.material = ringMat;
    this._initPool(this._burstRingMesh, this._burstRingMatrices, this._burstRingColors, MAX_BURSTS);

    // --- Spark streaks (oriented planes, ballistic records). ------------
    const sparkMat = this._makeUnlitMaterial('tank2tank-sparks', false);
    sparkMat.backFaceCulling = false;
    sparkMat.transparencyMode = Material.MATERIAL_ALPHABLEND;
    this._sparkMesh = CreatePlane('tank2tank-sparks', {
      width: 1, height: 1,
    }, scene);
    this._sparkMesh.material = sparkMat;
    this._initPool(this._sparkMesh, this._sparkMatrices, this._sparkColors, MAX_SPARKS);
    for (let i = 0; i < MAX_SPARKS; i++) {
      this._sparks.push({
        ox: 0, oy: 0, oz: 0, vx: 0, vy: 0, vz: 0,
        bornAt: 0, life: 0, r: 1, g: 1, b: 1, size: 1, active: false,
      });
    }

    // --- Tread marks (paired strips, matrices rebuilt only on version
    //     change; per-instance alpha written every frame). ----------------
    const treadMat = this._makeUnlitMaterial('tank2tank-treads', true);
    treadMat.backFaceCulling = false;
    treadMat.transparencyMode = Material.MATERIAL_ALPHABLEND;
    this._treadRgb = hexToRgb(TREAD_MARK_COLOR);
    this._treadMesh = CreatePlane('tank2tank-treads', {
      width: TREAD_MARK_WIDTH, height: TREAD_MARK_LENGTH,
    }, scene);
    this._treadMesh.material = treadMat;
    this._initPool(this._treadMesh, this._treadMatrices, this._treadColors, TREAD_MARK_MAX * 2);

    // --- Shield / spawn-protection bubble (ShaderMaterial port). ---------
    this._shieldMat = new ShaderMaterial('tank2tank-shield', scene, {
      vertexSource: SHIELD_VERTEX,
      fragmentSource: SHIELD_FRAGMENT,
    }, {
      needAlphaBlending: true,
      needAlphaTesting: false,
      attributes: ['position', 'normal', 'uv'],
      uniforms: ['worldViewProjection', 'world', 'cameraPosition', 'uSeconds', 'uCharge', 'uStrength'],
      samplers: [],
    });
    this._shieldMat.backFaceCulling = true;
    this._shieldMat.disableDepthWrite = true;
    this._shieldMesh = CreateSphere('tank2tank-shield', { segments: 32, diameter: 2 }, scene);
    this._shieldMesh.material = this._shieldMat;
    this._shieldMesh.isPickable = false;
    this._shieldMesh.alwaysSelectAsActiveMesh = true;
    this._shieldMesh.renderingGroupId = 0;
    this._shieldMesh.alphaIndex = 2;
    this._shieldMesh.setEnabled(false);
    this._glow.addIncludedOnlyMesh(this._shieldMesh);
    this._glow.referenceMeshToUseItsOwnMaterial(this._shieldMesh);

    // --- Electric arc pool (updatable jagged line meshes). --------------
    const seedPoints: Vector3[] = [];
    for (let i = 0; i < ARC_POINTS; i++) seedPoints.push(new Vector3(0, -100, 0));
    for (let i = 0; i < ARC_POOL; i++) {
      const mesh = CreateLines(`tank2tank-arc-${i}`, {
        points: seedPoints, updatable: true, useVertexAlpha: true,
      }, scene);
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.renderingGroupId = 2;
      mesh.setEnabled(false);
      this._glow.addIncludedOnlyMesh(mesh);
      this._glow.referenceMeshToUseItsOwnMaterial(mesh);
      this._arcs.push({
        mesh, positions: new Float32Array(ARC_POINTS * 3), mode: 'line', active: false, age: 0, life: 0.25,
        ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0,
        cx: 0, cy: 0, cz: 0, tx: 1, tz: 0, spread: 0.3,
      });
    }
  }

  // -------------------------------------------------------------------------
  // Per-frame sync. Called from the renderer's onBeforeRenderObservable;
  // drains this frame's VFX events, writes every ThinInstance buffer in
  // place, drives particle emit rates / one-shot manual bursts, the shield
  // uniforms and the arc pool. Zero allocation on the hot path (the
  // events array + burst/tread identity sets are owned by the engine).
  // -------------------------------------------------------------------------
  sync(frame: RenderFrameState, dt: number): void {
    if (this._disposed) return;
    const dtSec = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 1 / 60;
    const now = Number.isFinite(frame.elapsedTime) ? frame.elapsedTime : 0;
    const tank = frame.localTank;

    // manualEmitCount >= 0 would starve the emit-rate drive (Babylon
    // resets it to 0 after a manual burst), so restore -1 every frame
    // BEFORE event handling — one-shots set it >= 0 right before animate.
    for (const ps of this._particleSystems) {
      if (ps.manualEmitCount === 0) ps.manualEmitCount = -1;
    }

    // --- Discrete VFX events ---------------------------------------------
    const events = frame.drainVfxEvents();
    for (const ev of events) {
      switch (ev.type) {
        case 'muzzleFlash': {
          this._emitAt(this._muzzleSmoke, ev.x, ev.y, ev.z);
          // Bias the (shared) emitter cone along the shot direction.
          _v.copyFromFloats(ev.dirX * 1.4, 0.3, ev.dirZ * 1.4);
          const dir1 = _v2.copyFromFloats(_v.x - 0.35, _v.y - 0.15, _v.z - 0.35);
          const muzzleEmitter = this._muzzleSmoke.particleEmitterType as PointParticleEmitter;
          muzzleEmitter.direction1.copyFrom(dir1);
          muzzleEmitter.direction2.copyFromFloats(
            _v.x + 0.35, _v.y + 0.35, _v.z + 0.35,
          );
          this._muzzleSmoke.manualEmitCount = 7;
          // Brief bright spark fan at the muzzle (CombatLight age<0.13 quad).
          for (let i = 0; i < 4; i++) {
            const sp = rand(2.5, 5);
            this._spawnSpark(
              ev.x, ev.y, ev.z,
              ev.dirX * sp + rand(-0.8, 0.8), rand(0.2, 1.2), ev.dirZ * sp + rand(-0.8, 0.8),
              now, 0.14, 1.0, 0.72, 0.25, 0.9,
            );
          }
          break;
        }
        case 'impact': {
          this._emitAt(this._dust, ev.x, ev.y, ev.z);
          this._dust.manualEmitCount += ev.isWall ? 9 : 4;
          const rgb = burstRgb(ev.color);
          const n = ev.energy > 1.4 ? 7 : 5;
          for (let i = 0; i < n; i++) {
            const a = rand(0, Math.PI * 2);
            const sp = rand(2.5, 6.5) * (ev.energy || 1);
            this._spawnSpark(
              ev.x, ev.y, ev.z,
              Math.cos(a) * sp + (ev.dx ?? 0) * -2, rand(0.6, 3.4), Math.sin(a) * sp + (ev.dz ?? 0) * -2,
              now, rand(0.22, 0.4), rgb[0], rgb[1], rgb[2], 0.8,
            );
          }
          break;
        }
        case 'ricochet': {
          // GameEngine already supplied the reflected direction.
          const rl = Math.hypot(ev.dirX, ev.dirZ) || 1;
          const ux = ev.dirX / rl;
          const uz = ev.dirZ / rl;
          for (let i = 0; i < 10; i++) {
            const spreadA = rand(-0.6, 0.6);
            const ca = Math.cos(spreadA);
            const sa = Math.sin(spreadA);
            const sp = rand(5, 11);
            this._spawnSpark(
              ev.x, ev.y, ev.z,
              (ux * ca - uz * sa) * sp, rand(0.8, 4.2), (ux * sa + uz * ca) * sp,
              now, rand(0.25, 0.42), 1.0, 0.88, 0.55, 1.1,
            );
          }
          this._emitAt(this._dust, ev.x, ev.y, ev.z);
          this._dust.manualEmitCount += 2;
          break;
        }
        case 'shieldHit': {
          // Jagged arc hugging the shield surface at the hit point; the
          // tangent runs perpendicular to (hit - tankCentre) in XZ.
          let tx = -(ev.z - tank.z);
          let tz = ev.x - tank.x;
          const tl = Math.hypot(tx, tz) || 1;
          tx /= tl; tz /= tl;
          this._spawnArc('burst', rand(0.22, 0.3), 0.35, 1.0, 0.9,
            ev.x, ev.y, ev.z, ev.x, ev.y, ev.z, tx, tz, 0.75);
          for (let i = 0; i < 5; i++) {
            this._spawnSpark(
              ev.x, ev.y, ev.z,
              rand(-3, 3), rand(0.5, 3), rand(-3, 3),
              now, rand(0.15, 0.3), 0.35, 0.85, 1, 0.8,
            );
          }
          break;
        }
        case 'shieldShatter': {
          const y = ev.y + 0.5;
          const radius = ev.radius * 0.65 * (1 + Math.min(5, Math.max(0, ev.level)) * 0.035);
          const phase = rand(0, Math.PI / 4);
          for (let i = 0; i < 8; i++) {
            const a = phase + i * Math.PI / 4 + rand(-0.15, 0.15);
            this._spawnArc('line', rand(0.24, 0.4), i % 2 ? 0.75 : 0.25, 0.96, 1,
              ev.x, y, ev.z, ev.x + Math.cos(a) * radius, y + rand(-0.35, 1.2),
              ev.z + Math.sin(a) * radius, 0, 0, radius * 0.21);
          }
          for (let i = 0; i < 32; i++) {
            const a = i * 2.4;
            const speed = rand(4, 12);
            this._spawnSpark(ev.x, y, ev.z, Math.cos(a) * speed, rand(-1.5, 6), Math.sin(a) * speed,
              now, rand(0.24, 0.54), i % 3 ? 0.23 : 0.94, 0.96, 1, 1.3);
          }
          // Reserve slots alongside normal impacts so a full burst pool
          // cannot suppress the shield's expanding shockwave.
          const flash = this._flashes[this._flashCursor];
          this._flashCursor = (this._flashCursor + 1) % FLASH_POOL;
          flash.x = ev.x; flash.y = y; flash.z = ev.z; flash.bornAt = now;
          flash.energy = Math.max(2.6, radius / IMPACT_RING_OUTER_RADIUS / 2.8);
          break;
        }
        case 'shieldChargeFlash': {
          const phase = rand(0, Math.PI / 2);
          for (let i = 0; i < 4; i++) {
            this._shieldArc(ev.x, ev.y + 0.35, ev.z, ev.scale, tank.hullYaw, phase + i * Math.PI / 2, 0.3);
          }
          const backX = -Math.sin(tank.hullYaw);
          const backZ = -Math.cos(tank.hullYaw);
          for (let i = 0; i < 14; i++) {
            const a = i * 2.4;
            const dx = Math.cos(a); const dz = Math.sin(a);
            const speed = rand(3, 7);
            this._spawnSpark(ev.x + dx * ev.scale, ev.y + 0.4, ev.z + dz * ev.scale,
              dx * speed + backX * 5, rand(0.4, 3.8), dz * speed + backZ * 5,
              now, rand(0.18, 0.34), i % 2 ? 0.3 : 0.9, 0.95, 1, 1.1);
          }
          break;
        }
        case 'wallSlam': {
          const force = Math.min(1.5, Math.max(0.25, ev.intensity));
          this._emitAt(this._dust, ev.x, ev.y, ev.z);
          this._dust.manualEmitCount += Math.round(14 + 14 * force);
          const length = Math.hypot(ev.nx, ev.nz) || 1;
          const nx = ev.nx / length; const nz = ev.nz / length;
          for (let i = 0; i < (ev.shielded ? 22 : 14); i++) {
            const speed = rand(3, 9) * force;
            const side = rand(-4, 4);
            const cyan = ev.shielded && i >= 14;
            this._spawnSpark(ev.x, ev.y, ev.z, nx * speed - nz * side, rand(1, 5), nz * speed + nx * side,
              now, rand(0.2, 0.44), cyan ? 0.24 : 1, cyan ? 0.94 : 0.76, cyan ? 1 : 0.42, 1.1);
          }
          if (ev.shielded) {
            for (let i = -1; i <= 1; i++) {
              this._spawnArc('line', 0.26, 0.45, 0.94, 1, ev.x, ev.y, ev.z,
                ev.x + nx * force - nz * i, ev.y + rand(0.25, 1.3), ev.z + nz * force + nx * i, 0, 0, 0.32);
            }
          }
          break;
        }
        case 'shieldRam': {
          const life = ev.charged ? 0.38 : 0.3;
          const bright = ev.charged ? 1.0 : 0.75;
          this._spawnArc('line', life, 0.4, 0.9, 1.0,
            ev.x, ev.y, ev.z, ev.targetX, ev.y, ev.targetZ, 0, 0, 0.35);
          const n = ev.charged ? 9 : 5;
          for (let i = 0; i < n; i++) {
            this._spawnSpark(
              ev.x, ev.y, ev.z,
              rand(-4, 4), rand(0.5, 4), rand(-4, 4),
              now, rand(0.18, 0.35), bright, bright, 1.0, 0.9,
            );
          }
          break;
        }
        case 'explosion': {
          const s = Number.isFinite(ev.scale) && ev.scale > 0 ? Math.min(ev.scale, 3) : 1;
          this._emitAt(this._explosionSmoke, ev.x, ev.y, ev.z);
          this._explosionSmoke.manualEmitCount += Math.round(9 * s);
          this._emitAt(this._explosionFire, ev.x, ev.y, ev.z);
          this._explosionFire.manualEmitCount += Math.round(12 * s);
          const rgb = burstRgb(ev.color);
          for (let i = 0; i < 10; i++) {
            const a = rand(0, Math.PI * 2);
            const sp = rand(3, 8) * s;
            this._spawnSpark(
              ev.x, ev.y, ev.z,
              Math.cos(a) * sp, rand(1, 5), Math.sin(a) * sp,
              now, rand(0.3, 0.55), rgb[0], rgb[1], rgb[2], 1.1,
            );
          }
          break;
        }
        case 'wallBreak': {
          this._emitAt(this._dust, ev.x, ev.y, ev.z);
          const area = Number.isFinite(ev.width) && Number.isFinite(ev.depth)
            ? ev.width * ev.depth : 4;
          this._dust.manualEmitCount += Math.round(Math.min(22, 8 + area * 1.5));
          for (let i = 0; i < 8; i++) {
            this._spawnSpark(
              ev.x, ev.y, ev.z,
              rand(-4.5, 4.5), rand(0.5, 4.5), rand(-4.5, 4.5),
              now, rand(0.3, 0.5), 0.75, 0.78, 0.82, 0.9,
            );
          }
          break;
        }
        case 'bossCharge': {
          // The event origin is the chassis center. Carry the discharge
          // forward to the muzzle, including the boss scale.
          const hx = Math.sin(ev.turretYaw);
          const hz = Math.cos(ev.turretYaw);
          let reach = 2.35;
          for (const entity of frame.entities) {
            if (entity.entityId === ev.entityId) { reach *= entity.scale; break; }
          }
          const x = ev.x + hx * reach; const z = ev.z + hz * reach;
          const siege = isSiegeBossId(ev.entityId);
          this._spawnArc('burst', 0.35, siege ? 0.62 : 1, siege ? 0.34 : 0.14, siege ? 1 : 0.32,
            x, ev.y, z, x, ev.y, z, -hz, hx, 0.55);
          for (let i = 0; i < 6; i++) {
            this._spawnSpark(
              x, ev.y, z,
              rand(-2.5, 2.5), rand(0.2, 2.5), rand(-2.5, 2.5),
              now, rand(0.15, 0.3), siege ? 0.72 : 1, 0.4, siege ? 1 : 0.32, 0.9,
            );
          }
          break;
        }
      }
    }

    // --- Damaged-tank smoke trail (continuous while alive & hurt). -------
    // NOTE: one-shot bursts queued in the event pass above (manualEmit-
    // Count) fire on this frame's animate() — driven by the scene's
    // particle update, which runs after this sync() returns and before
    // rendering. Restoring manualEmitCount=-1 at the top of the NEXT
    // frame re-arms the emit-rate drive without a dead frame.
    const hpFrac = tank.maxHp > 0 ? tank.hp / tank.maxHp : 1;
    if (tank.alive && hpFrac < 0.45) {
      const hurt = (0.45 - hpFrac) / 0.45; // 0 fresh-wounded .. 1 near death
      this._damageSmoke.emitRate = 6 + hurt * 22;
    } else {
      this._damageSmoke.emitRate = 0;
    }
    this._damageSmokePos.copyFromFloats(
      tank.x - Math.sin(tank.hullYaw) * tank.scale, tank.y + 0.55, tank.z - Math.cos(tank.hullYaw) * tank.scale,
    );
    this._damageSmoke.emitter = this._damageSmokePos;

    // --- Shells + tracer wakes --------------------------------------------
    const shells = frame.shells;
    const shellCount = Math.min(shells.length, MAX_SHELLS);
    for (let i = 0; i < shellCount; i++) {
      const sh = shells[i];
      const size = ROUND_SIZE[sh.round];
      const rgb = ROUND_RGB[sh.round];
      const age = Math.max(0, sh.maxLife - sh.life);
      const grown = Math.min(age * sh.speed, size[1]);
      const len = size[0] * 0.95 + grown * 0.13;
      const yaw = Math.atan2(-sh.dirZ, sh.dirX);
      Quaternion.RotationYawPitchRollToRef(yaw, 0, 0, _quat);
      _scale.copyFromFloats(len * 0.5, size[0] * 0.21, size[0] * 0.21);
      _v.copyFromFloats(sh.x, sh.y, sh.z);
      Matrix.ComposeToRef(_scale, _quat, _v, _mat);
      _mat.copyToArray(this._shellMatrices, i * 16);
      const ci = i * 4;
      this._shellColors[ci] = rgb[0];
      this._shellColors[ci + 1] = rgb[1];
      this._shellColors[ci + 2] = rgb[2];
      this._shellColors[ci + 3] = 1;

      // Tracer wake: flat quad trailing behind the shell head.
      const wakeLen = Math.min(grown * 1.1 + 0.6, size[1] * 1.7);
      const back = wakeLen * 0.5;
      Quaternion.RotationYawPitchRollToRef(yaw, -Math.PI / 2, 0, _quat2);
      _scale.copyFromFloats(wakeLen, size[0] * 0.45, 1);
      _v.copyFromFloats(
        sh.x - sh.dirX * back,
        sh.y,
        sh.z - sh.dirZ * back,
      );
      Matrix.ComposeToRef(_scale, _quat2, _v, _mat);
      _mat.copyToArray(this._wakeMatrices, i * 16);
      const lifeFade = sh.life < 0.3 ? Math.max(0, sh.life / 0.3) : 1;
      this._wakeColors[ci] = rgb[0];
      this._wakeColors[ci + 1] = rgb[1];
      this._wakeColors[ci + 2] = rgb[2];
      this._wakeColors[ci + 3] = 0.78 * lifeFade;
    }
    this._shellMesh.isVisible = shellCount > 0;
    this._shellMesh.thinInstanceCount = shellCount;
    this._wakeMesh.isVisible = shellCount > 0;
    this._wakeMesh.thinInstanceCount = shellCount;
    if (shellCount > 0) {
      this._shellMesh.thinInstanceBufferUpdated('matrix');
      this._shellMesh.thinInstanceBufferUpdated(VertexBuffer.ColorInstanceKind);
      this._wakeMesh.thinInstanceBufferUpdated('matrix');
      this._wakeMesh.thinInstanceBufferUpdated(VertexBuffer.ColorInstanceKind);
    }

    // --- Impact bursts (core + ring) + ballistic spark spawns ------------
    const bursts = frame.bursts;
    const impactCount = Math.min(bursts.length, IMPACT_BURST_MAX);
    let burstCount = 0;
    for (let j = 0; j < impactCount + FLASH_POOL; j++) {
      const b = j < impactCount ? bursts[j] : this._flashes[j - impactCount];
      const age = now - b.bornAt;
      if (age < 0 || age >= IMPACT_BURST_LIFE_SECONDS) continue;
      const i = burstCount++;
      if ('id' in b && !this._isBurstSpawned(b.id)) {
        this._markBurstSpawned(b.id);
        this._spawnBurstSparks(b, now);
      }
      const vis = burstVisual(age, IMPACT_BURST_LIFE_SECONDS, _burstVis);
      const energy = b.energy ?? 1;
      const rgb = 'color' in b ? burstRgb(b.color) : ELECTRIC_RGB;
      _quat.set(0, 0, 0, 1);
      // Flash core: shrinks + fades (IMPACT_SPHERE_BASE_OPACITY curve).
      const coreScale = Math.max(IMPACT_SPHERE_MIN_SCALE, vis.sphereScale * energy);
      _scale.copyFromFloats(coreScale, coreScale, coreScale);
      _v.copyFromFloats(b.x, b.y, b.z);
      Matrix.ComposeToRef(_scale, _quat, _v, _mat);
      _mat.copyToArray(this._burstCoreMatrices, i * 16);
      const ci = i * 4;
      this._burstCoreColors[ci] = rgb[0];
      this._burstCoreColors[ci + 1] = rgb[1];
      this._burstCoreColors[ci + 2] = rgb[2];
      this._burstCoreColors[ci + 3] = 0.85 * vis.opacity;
      // Babylon toruses already lie in XZ.
      _v.y = 0.055;
      const ringScale = vis.ringScale * energy;
      _scale.copyFromFloats(ringScale, ringScale, ringScale);
      Matrix.ComposeToRef(_scale, _quat, _v, _mat);
      _mat.copyToArray(this._burstRingMatrices, i * 16);
      this._burstRingColors[ci] = rgb[0];
      this._burstRingColors[ci + 1] = rgb[1];
      this._burstRingColors[ci + 2] = rgb[2];
      this._burstRingColors[ci + 3] = 0.65 * vis.opacity;
    }
    this._burstCoreMesh.isVisible = burstCount > 0;
    this._burstCoreMesh.thinInstanceCount = burstCount;
    this._burstRingMesh.isVisible = burstCount > 0;
    this._burstRingMesh.thinInstanceCount = burstCount;
    if (burstCount > 0) {
      this._burstCoreMesh.thinInstanceBufferUpdated('matrix');
      this._burstCoreMesh.thinInstanceBufferUpdated(VertexBuffer.ColorInstanceKind);
      this._burstRingMesh.thinInstanceBufferUpdated('matrix');
      this._burstRingMesh.thinInstanceBufferUpdated(VertexBuffer.ColorInstanceKind);
    }
    if (typeof window !== 'undefined') {
      const w = window as unknown as { __tank2tankBurstInstances?: number };
      w.__tank2tankBurstInstances = burstCount;
    }

    // --- Shield bubble -------------------------------------------------------
    const spawnProt = tank.spawnProtected || now < tank.spawnProtectedUntil;
    const shieldVisible = tank.alive && (tank.shield > 0 || spawnProt);
    const overdrive = Math.max(0, Math.min(1, tank.shieldCharge ?? 0));
    const charging = shieldVisible && tank.shield > 0 && overdrive > 0.02;
    if (!charging) this._crackleTimer = 0;
    this._shieldMesh.setEnabled(shieldVisible);
    if (shieldVisible) {
      this._shieldMesh.position.copyFromFloats(tank.x, tank.y + 0.15 + (tank.juice.airY ?? 0), tank.z);
      this._shieldMesh.scaling.copyFromFloats(1.75 * tank.scale, 1.48 * tank.scale, 2.15 * tank.scale);
      this._shieldMesh.rotation.set(0, tank.hullYaw, 0);
      if (spawnProt && tank.shield <= 0) {
        // Spawn protection with no shield pool: gentle pulsing shimmer.
        this._shieldMat.setFloat('uStrength', 0.72 + 0.14 * Math.sin(now * 4));
        this._shieldMat.setFloat('uCharge', 0.42);
      } else {
        let strength = Math.min(1, 0.38 + tank.shield / 40);
        // Ram-charge intensification (Shield.tsx): crackle scales with
        // speed once the pool covers CHARGE_COST.
        let charge = tank.shield >= CHARGE_COST
          ? Math.min(1, Math.max(0, (tank.speed - 10) / (CHARGE_SPEED - 10)))
          : 0;
        if (charging) {
          charge = Math.min(1.35, Math.max(charge, 0.55 + overdrive * 0.8));
          strength += (0.22 + 0.05 * Math.sin(now * 16)) * overdrive;
          this._crackleTimer -= dtSec;
          if (this._crackleTimer <= 0) {
            this._crackleTimer = 0.17 - 0.10 * overdrive;
            const angle = rand(0, Math.PI * 2);
            const y = this._shieldMesh.position.y + rand(0, 0.6) * tank.scale;
            const dx = Math.cos(angle); const dz = Math.sin(angle);
            this._spawnSpark(tank.x + dx * 1.7 * tank.scale, y, tank.z + dz * 1.7 * tank.scale,
              2 * dx - tank.vx * 0.3, rand(0.5, 2.3), 2 * dz - tank.vz * 0.3, now, 0.18, 0.45, 0.97, 1, 0.9);
            if (++this._crackleIndex % 3 === 0) {
              this._shieldArc(tank.x, y, tank.z, tank.scale, tank.hullYaw, angle, 0.15);
            }
          }
        }
        this._shieldMat.setFloat('uStrength', strength);
        this._shieldMat.setFloat('uCharge', charge);
      }
      this._shieldMat.setFloat('uSeconds', now);
    }

    // --- Ballistic spark streaks ------------------------------------------
    let sparkCount = 0;
    for (let i = 0; i < this._sparks.length; i++) {
      const s = this._sparks[i];
      if (!s.active) continue;
      const age = now - s.bornAt;
      if (age < 0 || age > s.life) {
        s.active = false;
        continue;
      }
      // Analytic ballistic flight (CombatLight curve): vy -= 12*t.
      const vx = s.vx;
      const vy = s.vy - 12 * age;
      const vz = s.vz;
      const x = s.ox + vx * age;
      const y = s.oy + s.vy * age - 6 * age * age;
      const z = s.oz + vz * age;
      if (y < 0.04 && age > 0.02) {
        s.active = false;
        continue;
      }
      const fade = 1 - age / s.life;
      const speed = Math.hypot(vx, vy, vz);
      if (speed < 0.01 || sparkCount >= MAX_SPARKS) continue;
      _v.copyFromFloats(vx / speed, vy / speed, vz / speed);
      Quaternion.FromUnitVectorsToRef(X_AXIS, _v, _quat);
      const len = Math.min(0.55, Math.max(0.08, speed * 0.05)) * (0.4 + 0.6 * fade);
      _scale.copyFromFloats(len, 0.07 * s.size, 1);
      _v2.copyFromFloats(x, y, z);
      Matrix.ComposeToRef(_scale, _quat, _v2, _mat);
      _mat.copyToArray(this._sparkMatrices, sparkCount * 16);
      const ci = sparkCount * 4;
      this._sparkColors[ci] = s.r;
      this._sparkColors[ci + 1] = s.g;
      this._sparkColors[ci + 2] = s.b;
      this._sparkColors[ci + 3] = fade;
      sparkCount++;
    }
    this._sparkMesh.isVisible = sparkCount > 0;
    this._sparkMesh.thinInstanceCount = sparkCount;
    if (sparkCount > 0) {
      this._sparkMesh.thinInstanceBufferUpdated('matrix');
      this._sparkMesh.thinInstanceBufferUpdated(VertexBuffer.ColorInstanceKind);
    }

    // --- Tread marks -------------------------------------------------------
    const treads = frame.treads;
    const pairCount = Math.min(treads.length, TREAD_MARK_MAX);
    if (frame.treadsVersion !== this._treadMatricesVersion) {
      this._treadMatricesVersion = frame.treadsVersion;
      for (let i = 0; i < pairCount; i++) {
        const t = treads[i];
        const s = typeof t.scale === 'number' && Number.isFinite(t.scale) && t.scale > 0 ? t.scale : 1;
        const dx = Math.cos(t.yaw) * TREAD_OFFSET * s;
        const dz = -Math.sin(t.yaw) * TREAD_OFFSET * s;
        // Basis (lateral, -heading, up) — see constants.treadStripQuaternion.
        Quaternion.RotationYawPitchRollToRef(t.yaw, -Math.PI / 2, 0, _quat);
        _scale.copyFromFloats(s, s, 1);
        _v.copyFromFloats(t.x - dx, TREAD_MARK_Y, t.z - dz);
        Matrix.ComposeToRef(_scale, _quat, _v, _mat);
        _mat.copyToArray(this._treadMatrices, i * 32);
        _v.copyFromFloats(t.x + dx, TREAD_MARK_Y, t.z + dz);
        Matrix.ComposeToRef(_scale, _quat, _v, _mat);
        _mat.copyToArray(this._treadMatrices, i * 32 + 16);
      }
      this._treadMesh.isVisible = pairCount > 0;
      this._treadMesh.thinInstanceCount = pairCount * 2;
      if (pairCount > 0) this._treadMesh.thinInstanceBufferUpdated('matrix');
    }
    // Per-instance alpha every frame from the shared treadOpacity curve.
    for (let i = 0; i < pairCount; i++) {
      const a = treadOpacity(now - treads[i].bornAt);
      const ci = i * 8;
      this._treadColors[ci] = this._treadRgb[0];
      this._treadColors[ci + 1] = this._treadRgb[1];
      this._treadColors[ci + 2] = this._treadRgb[2];
      this._treadColors[ci + 3] = a;
      this._treadColors[ci + 4] = this._treadRgb[0];
      this._treadColors[ci + 5] = this._treadRgb[1];
      this._treadColors[ci + 6] = this._treadRgb[2];
      this._treadColors[ci + 7] = a;
    }
    if (pairCount > 0) {
      this._treadMesh.thinInstanceBufferUpdated(VertexBuffer.ColorInstanceKind);
    }
    if (typeof window !== 'undefined') {
      const w = window as unknown as { __tank2tankTreadInstances?: () => number };
      w.__tank2tankTreadInstances = this._treadCount;
    }

    // Avoid two full-screen blurs when there is no luminous geometry.
    let glowActive = shellCount > 0 || burstCount > 0 || (charging && overdrive > 0.05);
    for (const arc of this._arcs) {
      if (!arc.active) continue;
      arc.age += dtSec;
      if (arc.age >= arc.life) {
        arc.active = false;
        arc.mesh.setEnabled(false);
        continue;
      }
      glowActive = true;
      this._updateArcPoints(arc);
      const fade = 1 - arc.age / arc.life;
      arc.mesh.alpha = Math.min(1, fade * 1.6);
    }
    this._glow.isEnabled = glowActive;
  }

  /** Dispose every particle system, the glow layer, textures, shader,
   *  materials and meshes owned by this manager. Idempotent. */
  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    for (const ps of this._particleSystems) {
      ps.stop();
      ps.dispose(false); // shared procedural textures disposed below, once
    }
    this._glow.dispose();
    const meshes: Mesh[] = [
      this._shellMesh, this._wakeMesh, this._burstCoreMesh, this._burstRingMesh,
      this._sparkMesh, this._treadMesh, this._shieldMesh,
    ];
    for (const arc of this._arcs) meshes.push(arc.mesh);
    for (const m of meshes) m.dispose();
    this._shieldMat.dispose();
    for (const mat of this._materials) mat.dispose();
    this._softTex.dispose();
    this._coreTex.dispose();
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private _makeParticles(
    name: string,
    capacity: number,
    texture: DynamicTexture,
    emitRate: number,
  ): ParticleSystem {
    const ps = new ParticleSystem(name, capacity, this._scene);
    ps.particleTexture = texture;
    ps.isBillboardBased = true;
    ps.billboardMode = ParticleSystem.BILLBOARDMODE_ALL;
    // Babylon multiplies updateSpeed by its frame ratio (dt * 60).
    ps.updateSpeed = 1 / 60;
    ps.emitRate = emitRate;
    ps.manualEmitCount = -1; // -1 = drive from emitRate; >=0 = one-shot burst
    ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    ps.preventAutoStart = true;
    this._particleSystems.push(ps);
    return ps;
  }

  private _makeUnlitMaterial(name: string,depthWrite: boolean): StandardMaterial {
    const mat = new StandardMaterial(name, this._scene);
    mat.disableLighting = true;
    mat.diffuseColor.copyFromFloats(1, 1, 1);
    mat.specularColor.copyFromFloats(0, 0, 0);
    mat.emissiveColor.setAll(1);
    mat.disableDepthWrite = !depthWrite;
    mat.backFaceCulling = true;
    this._materials.push(mat);
    return mat;
  }

  /** Bind preallocated ThinInstance buffers (dynamic, count starts at 0;
   *  sync() fills the live prefix each frame). */
  private _initPool(mesh: Mesh, matrices: Float32Array, colors: Float32Array, max: number): void {
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.doNotSyncBoundingInfo = true;
    mesh.renderingGroupId = 0;
    mesh.isVisible = false;
    mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
    mesh.thinInstanceSetBuffer(VertexBuffer.ColorInstanceKind, colors, 4, false);
    mesh.thinInstanceCount = 0;
    void max;
  }

  private _emitAt(ps: ParticleSystem, x: number, y: number, z: number): void {
    if (ps.manualEmitCount < 0) ps.manualEmitCount = 0;
    const e = ps.emitter;
    if (e instanceof Vector3) {
      e.copyFromFloats(x, y, z);
    } else {
      ps.emitter = new Vector3(x, y, z);
    }
  }

  private _spawnSpark(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    bornAt: number, life: number,
    r: number, g: number, b: number, size: number,
  ): void {
    // Ring-buffer recycle: oldest slot overwritten first (cursor sweep).
    for (let n = 0; n < MAX_SPARKS; n++) {
      const idx = (this._sparkCursor + n) % MAX_SPARKS;
      const s = this._sparks[idx];
      if (!s.active) {
        this._sparkCursor = idx + 1 >= MAX_SPARKS ? 0 : idx + 1;
        s.active = true;
        s.ox = x; s.oy = y; s.oz = z;
        s.vx = vx; s.vy = vy; s.vz = vz;
        s.bornAt = bornAt; s.life = life;
        s.r = r; s.g = g; s.b = b; s.size = size;
        return;
      }
    }
    // Pool saturated: recycle the cursor slot (oldest production order).
    const s = this._sparks[this._sparkCursor];
    this._sparkCursor = this._sparkCursor + 1 >= MAX_SPARKS ? 0 : this._sparkCursor + 1;
    s.active = true;
    s.ox = x; s.oy = y; s.oz = z;
    s.vx = vx; s.vy = vy; s.vz = vz;
    s.bornAt = bornAt; s.life = life;
    s.r = r; s.g = g; s.b = b; s.size = size;
  }

  private _spawnBurstSparks(b: SimBurst, now: number): void {
    // Mirrors CombatLight's per-burst ballistic spark fan (13 streaks,
    // wall chips in cool grey, directional bias from dx/dz).
    const energy = b.energy ?? 1;
    const isWall = b.kind === 'wall' || b.color === '#f5a623';
    for (let i = 0; i < 13; i++) {
      const angle = i * 2.4 + b.id;
      const speed = (2.8 + (i % 5) * 1.3) * energy;
      const vx = Math.cos(angle) * speed - (b.dx ?? 0) * 3;
      const vz = Math.sin(angle) * speed - (b.dz ?? 0) * 3;
      const vy = (i % 4) * 1.7 + 0.6;
      const chip = isWall && i % 3 === 0;
      let r = 1.0; let g = 0.72; let bl = 0.12;
      if (chip) { r = 0.39; g = 0.44; bl = 0.5; }
      else if (i % 2) { r = 1.0; g = 0.4; bl = 0.05; }
      this._spawnSpark(
        b.x, b.y, b.z, vx, vy, vz,
        now, IMPACT_BURST_LIFE_SECONDS,
        r, g, bl, (chip ? 1.6 : 0.8) * energy,
      );
    }
  }

  private _isBurstSpawned(id: number): boolean {
    return this._spawnedBurstIds.includes(id);
  }

  private _markBurstSpawned(id: number): void {
    this._spawnedBurstIds[this._burstCursor] = id;
    this._burstCursor = (this._burstCursor + 1) % this._spawnedBurstIds.length;
  }

  private readonly _spawnedBurstIds = new Float64Array(256).fill(NaN);
  private _burstCursor = 0;

  private _shieldArc(x: number, y: number, z: number, scale: number, yaw: number, angle: number, life: number): void {
    // Surface point and tangent of the yawed XZ shield ellipse.
    const c = Math.cos(yaw); const s = Math.sin(yaw);
    const u = Math.cos(angle); const v = Math.sin(angle);
    const ax = x + (1.75 * u * c + 2.15 * v * s) * scale;
    const az = z + (2.15 * v * c - 1.75 * u * s) * scale;
    const tx = -1.75 * v * c + 2.15 * u * s;
    const tz = 2.15 * u * c + 1.75 * v * s;
    this._spawnArc('burst', life, 0.54, 0.96, 1, ax, y, az, ax, y, az, tx, tz, 0.38 * scale);
  }

  private _spawnArc(
    mode: ArcMode,
    life: number,
    r: number, g: number, b: number,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    tx: number, tz: number,
    spread: number,
  ): void {
    // Round-robin steal the oldest slot in the pool.
    const arc = this._arcs[this._arcCursor];
    this._arcCursor = this._arcCursor + 1 >= ARC_POOL ? 0 : this._arcCursor + 1;
    arc.mode = mode;
    arc.active = true;
    arc.age = 0;
    arc.life = life;
    arc.ax = ax; arc.ay = ay; arc.az = az;
    arc.bx = bx; arc.by = by; arc.bz = bz;
    if (mode === 'burst') {
      arc.cx = ax; arc.cy = ay; arc.cz = az;
    }
    arc.tx = tx; arc.tz = tz;
    arc.spread = spread;
    arc.mesh.color.copyFromFloats(r, g, b);
    arc.mesh.alpha = 1;
    arc.mesh.setEnabled(true);
  }

  private _updateArcPoints(arc: ArcRecord): void {
    const points = arc.positions;
    if (arc.mode === 'line') {
      // Jagged bolt A->B with perpendicular jitter, ends pinned.
      let px = -(arc.bz - arc.az);
      let pz = arc.bx - arc.ax;
      const pl = Math.hypot(px, pz) || 1;
      px /= pl; pz /= pl;
      for (let i = 0; i < ARC_POINTS; i++) {
        const t = i / (ARC_POINTS - 1);
        const j = (i === 0 || i === ARC_POINTS - 1)
          ? 0
          : rand(-arc.spread, arc.spread) * Math.sin(t * Math.PI);
        points[i * 3] = arc.ax + (arc.bx - arc.ax) * t + px * j;
        points[i * 3 + 1] = arc.ay + (arc.by - arc.ay) * t + rand(-0.12, 0.12) * Math.sin(t * Math.PI);
        points[i * 3 + 2] = arc.az + (arc.bz - arc.az) * t + pz * j;
      }
    } else {
      // Short wandering bolt around a centre (shield surface / muzzle).
      for (let i = 0; i < ARC_POINTS; i++) {
        const t = (i / (ARC_POINTS - 1) - 0.5) * 2; // -1..1 along tangent
        points[i * 3] = arc.cx + arc.tx * t * arc.spread + rand(-0.09, 0.09);
        points[i * 3 + 1] = arc.cy + rand(-0.16, 0.16) * (1 - Math.abs(t) * 0.4);
        points[i * 3 + 2] = arc.cz + arc.tz * t * arc.spread + rand(-0.09, 0.09);
      }
    }
    arc.mesh.updateVerticesData(VertexBuffer.PositionKind, points, false);
  }
}

// ---------------------------------------------------------------------------
// Module helpers
// ---------------------------------------------------------------------------

interface SmokeConfig {
  blend: number;
  dir1: [number, number, number];
  dir2: [number, number, number];
  power: [number, number];
  life: [number, number];
  size: [number, number];
  color1: [number, number, number, number];
  color2: [number, number, number, number];
  gravityY?: number;
}

function configureSmoke(ps: ParticleSystem, cfg: SmokeConfig): void {
  ps.blendMode = cfg.blend;
  ps.createPointEmitter(
    new Vector3(cfg.dir1[0], cfg.dir1[1], cfg.dir1[2]),
    new Vector3(cfg.dir2[0], cfg.dir2[1], cfg.dir2[2]),
  );
  ps.minEmitPower = cfg.power[0];
  ps.maxEmitPower = cfg.power[1];
  ps.minLifeTime = cfg.life[0];
  ps.maxLifeTime = cfg.life[1];
  ps.minSize = cfg.size[0];
  ps.maxSize = cfg.size[1];
  ps.color1.copyFromFloats(cfg.color1[0], cfg.color1[1], cfg.color1[2], cfg.color1[3]);
  ps.color2.copyFromFloats(cfg.color2[0], cfg.color2[1], cfg.color2[2], cfg.color2[3]);
  ps.colorDead.copyFromFloats(cfg.color2[0], cfg.color2[1], cfg.color2[2], 0);
  if (cfg.gravityY !== undefined) {
    ps.gravity.copyFromFloats(0, cfg.gravityY, 0);
  }
  ps.minInitialRotation = 0;
  ps.maxInitialRotation = Math.PI * 2;
  ps.minAngularSpeed = -0.6;
  ps.maxAngularSpeed = 0.6;
}

/** In-memory radial-gradient particle texture (zero external fetches —
 *  IPFS/offline safe). `crisp` draws a tight bright core for sparks/fire;
 *  the soft variant draws a diffuse cloud puff for smoke/dust. */
function makeSoftTexture(scene: Scene, name: string, crisp: boolean): DynamicTexture {
  const size = 64;
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, true);
  const ctx = tex.getContext();
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  if (crisp) {
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.25, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.25)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
  } else {
    grad.addColorStop(0, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.45)');
    grad.addColorStop(0.8, 'rgba(255,255,255,0.12)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
  }
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  tex.update();
  return tex;
}
