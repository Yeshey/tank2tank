// White-studio arena rig for Babylon.js 8 (Phase 3a): orthographic camera
// with aim-pan (CameraRig.tsx parity), infinite tiled grid floor
// (InfiniteGridHelper shader parity) and the following sun/shadow rig
// (SceneSetup.tsx parity). Deep @babylonjs/core subpath imports only.
import { Camera } from '@babylonjs/core/Cameras/camera';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Viewport } from '@babylonjs/core/Maths/math.viewport';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Engine } from '@babylonjs/core/Engines/engine';
import type { Scene } from '@babylonjs/core/scene';
import {
  ARENA_VIEW_HEIGHT,
  ARENA_VIEW_WIDTH,
  BASE_CAMERA_OFFSET,
  CAMERA_DESIGN_ASPECT,
  CAMERA_X_OFFSET,
  CAMERA_Y_OFFSET,
  CAMERA_Z_OFFSET,
  GRID_COLOR,
  GRID_FADE_DISTANCE,
  GRID_HELPER_Y,
  GRID_MAJOR_SIZE,
  GRID_MINOR_SIZE,
  HEMISPHERE_GROUND_COLOR,
  HEMISPHERE_LIGHT_INTENSITY,
  HEMISPHERE_SKY_COLOR,
  LOOK_AT_SMOOTH_RATE,
  ORTHO_FAR_CLIP,
  ORTHO_NEAR_CLIP,
  SCENE_CLEAR_COLOR,
  SUN_INITIAL_POSITION,
  SUN_LIGHT_INTENSITY,
  SUN_SHADOW_BIAS,
  SUN_SHADOW_FAR,
  SUN_SHADOW_MAP_SIZE,
  aimPan,
  dampingFactor,
  sunRigForTarget,
  sunShadowHalfExtentForAspect,
} from '../constants';
import { touchInput } from '../helpers/touchInput';
import { isFiniteVec3, sanitizedCameraCenter } from '../lib/physicsGuards';

export interface Tank2TankCameraDiag {
  aspect: number;
  pullback: number;
  offset: [number, number, number];
  pan: [number, number, number];
}

type SunRig = ReturnType<typeof sunRigForTarget>;

type StudioWindow = Window & {
  __tank2tankCamera?: Tank2TankCameraDiag;
  __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number; z: number };
  __tank2tankSunRig?: SunRig;
  __tank2tankShadowRefreshes?: number;
};

const AIM_PLANE_Y = 0.55;

/** `aimPan` writes into a THREE.Vector3 out-param; this adapter is the
 *  duck-typed seam (x/y/z + set) so the Babylon rig reuses the exact
 *  CameraRig pan math without a three.js dependency. */
interface AimPanOut {
  x: number;
  y: number;
  z: number;
  set: (x: number, y: number, z: number) => AimPanOut;
}
const FLOOR_SIZE = 320;
const SHADOW_COLOR_HEX = '#486387';
const SHADOW_OPACITY = 0.29;

// Port of InfiniteGridHelper's fragment math (fwidth anti-aliased minor +
// major lines, per-tile grain 0.036). The three.js helper snapped its quad
// to the camera; here worldPosition comes from the `world` matrix, so the
// grid is world-anchored and the ground mesh simply follows the focus.
const GRID_VERTEX = [
  'attribute vec3 position;',
  'uniform mat4 world;',
  'uniform mat4 worldViewProjection;',
  'varying vec3 vWorldPosition;',
  'void main(void) {',
  '  vec4 worldPos = world * vec4(position, 1.0);',
  '  vWorldPosition = worldPos.xyz;',
  '  gl_Position = worldViewProjection * vec4(position, 1.0);',
  '}',
].join('\n');

const GRID_FRAGMENT = [
  'precision highp float;',
  'varying vec3 vWorldPosition;',
  'uniform float uSize1;',
  'uniform float uSize2;',
  'uniform vec3 uColor;',
  'uniform vec3 uBaseColor;',
  'uniform float uDistance;',
  'uniform vec3 cameraPosition;',
  'float getGrid(float size) {',
  '  vec2 r = vWorldPosition.xz / size;',
  '  vec2 grid = abs(fract(r - 0.5) - 0.5) / fwidth(r);',
  '  float line = min(grid.x, grid.y);',
  '  return 1.0 - min(line, 1.0);',
  '}',
  'void main(void) {',
  '  float line = max(getGrid(uSize1), getGrid(uSize2));',
  '  vec2 tile = floor(vWorldPosition.xz / uSize1);',
  '  float grain = fract(52.982 * fract(dot(tile, vec2(0.06711, 0.00584))));',
  '  float shade = grain * 0.036;',
  '  vec3 col = mix(uBaseColor, uColor, line * 0.32);',
  '  col = mix(col, uBaseColor, shade);',
  '  float dist = length(vWorldPosition - cameraPosition);',
  '  float fade = clamp(1.0 - dist / max(uDistance, 0.001), 0.0, 1.0);',
  '  gl_FragColor = vec4(col, fade);',
  '}',
].join('\n');

export class StudioSceneRig {
  readonly camera: FreeCamera;
  readonly sunLight: DirectionalLight;
  readonly hemiLight: HemisphericLight;
  readonly shadowGenerator: ShadowGenerator;
  readonly gridMesh: AbstractMesh;
  readonly shadowMesh: AbstractMesh;

  /** Last pointer position in NDC, x right / y up, each in [-1, 1]. */
  pointerX = 0;
  pointerY = 0;

  private readonly scene: Scene;
  private readonly canvas: HTMLCanvasElement;
  private readonly gridMaterial: ShaderMaterial;

  private readonly center = new Vector3(0, 0, 0);
  private readonly pan = new Vector3(0, 0, 0);
  private readonly panTarget = new Vector3(0, 0, 0);
  private readonly diag: Tank2TankCameraDiag = {
    aspect: CAMERA_DESIGN_ASPECT,
    pullback: 1,
    offset: [BASE_CAMERA_OFFSET.x, BASE_CAMERA_OFFSET.y, BASE_CAMERA_OFFSET.z],
    pan: [0, 0, 0],
  };
  private readonly scratchA = new Vector3(0, 0, 0);
  private readonly scratchB = new Vector3(0, 0, 0);
  private readonly identWorld = Matrix.Identity();
  private readonly viewport = new Viewport(0, 0, 1, 1);
  private readonly invViewProj = Matrix.Identity();

  private sunRigKey = '';
  private shadowRefreshCount = 0;
  private disposed = false;

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') touchInput.mouseMovedSinceTouch = true;
    const rect = this.canvas.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    // Y-up NDC (R3F `pointer` / Babylon convention): top of screen = +1.
    // CameraRig feeds aimPan(pointer.x, -pointer.y) and
    // getAimGroundPoint unprojects y-up NDC — both assume this sign.
    const ny = 1 - ((e.clientY - rect.top) / rect.height) * 2;
    this.pointerX = Number.isFinite(nx) ? Math.max(-1, Math.min(1, nx)) : 0;
    this.pointerY = Number.isFinite(ny) ? Math.max(-1, Math.min(1, ny)) : 0;
  };

  constructor(scene: Scene, _engine: Engine, canvas: HTMLCanvasElement) {
    this.scene = scene;
    this.canvas = canvas;

    // --- Orthographic camera (fixed design-rectangle framing) ---
    const camera = new FreeCamera('studio-camera', new Vector3(CAMERA_X_OFFSET, CAMERA_Y_OFFSET, CAMERA_Z_OFFSET), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = -ARENA_VIEW_WIDTH / 2;
    camera.orthoRight = ARENA_VIEW_WIDTH / 2;
    camera.orthoTop = ARENA_VIEW_HEIGHT / 2;
    camera.orthoBottom = -ARENA_VIEW_HEIGHT / 2;
    camera.minZ = ORTHO_NEAR_CLIP;
    camera.maxZ = ORTHO_FAR_CLIP;
    camera.setTarget(new Vector3(0, AIM_PLANE_Y, 0));
    scene.activeCamera = camera;
    this.camera = camera;

    // --- Infinite studio grid floor (custom shader, world anchored) ---
    const gridColorInt = GRID_COLOR;
    const gridColor = new Color3(
      ((gridColorInt >> 16) & 0xff) / 255,
      ((gridColorInt >> 8) & 0xff) / 255,
      (gridColorInt & 0xff) / 255,
    );
    const baseColor = Color3.FromHexString(SCENE_CLEAR_COLOR);
    this.gridMaterial = new ShaderMaterial(
      'studio-grid',
      scene,
      { vertexSource: GRID_VERTEX, fragmentSource: GRID_FRAGMENT },
      {
        needAlphaBlending: true,
        needAlphaTesting: false,
        attributes: ['position'],
        uniforms: ['world', 'worldViewProjection', 'cameraPosition', 'uSize1', 'uSize2', 'uColor', 'uBaseColor', 'uDistance'],
        samplers: [],
      },
    );
    this.gridMaterial.setFloat('uSize1', GRID_MINOR_SIZE);
    this.gridMaterial.setFloat('uSize2', GRID_MAJOR_SIZE);
    this.gridMaterial.setFloat('uDistance', GRID_FADE_DISTANCE);
    this.gridMaterial.setColor3('uColor', gridColor);
    this.gridMaterial.setColor3('uBaseColor', baseColor);
    this.gridMaterial.disableDepthWrite = true;
    this.gridMaterial.backFaceCulling = false;

    const grid = CreateGround('studio-grid-floor', { width: FLOOR_SIZE, height: FLOOR_SIZE, subdivisions: 1 }, scene);
    grid.material = this.gridMaterial;
    grid.position.y = GRID_HELPER_Y;
    grid.isPickable = false;
    grid.renderingGroupId = 0;
    this.gridMesh = grid;

    // --- Shadow receiver: the three.js build composited a ShadowMaterial
    // (#486387 @ 0.29) over the tiles; Babylon's ShadowGenerator darkens
    // receiving materials instead, so this twin plane carries the shadow
    // read over the grid. StandardMaterial alpha tests it against the
    // tiles beneath; shadow darkness 0.72 ≈ the 0.29-opacity composite.
    const shadowMat = new StandardMaterial('studio-shadow-receiver', scene);
    // Inverted composite vs three's ShadowMaterial: constant alpha means
    // the plane is visible everywhere, so make the LIT read pure white
    // (invisible over the white tiles) and let shadowed areas fall back
    // to fill+ambient — the #486387 ambient term tints them cool blue.
    shadowMat.diffuseColor = new Color3(1, 1, 1);
    shadowMat.specularColor = new Color3(0, 0, 0);
    shadowMat.ambientColor = Color3.FromHexString(SHADOW_COLOR_HEX);
    shadowMat.alpha = SHADOW_OPACITY;
    shadowMat.disableLighting = false;
    shadowMat.disableDepthWrite = true;
    const shadowPlane = CreateGround('studio-shadow-floor', { width: FLOOR_SIZE, height: FLOOR_SIZE, subdivisions: 1 }, scene);
    shadowPlane.material = shadowMat;
    shadowPlane.position.y = 0.004;
    shadowPlane.isPickable = false;
    shadowPlane.receiveShadows = true;
    shadowPlane.renderingGroupId = 0;
    this.shadowMesh = shadowPlane;

    // --- Studio lighting: hemisphere bounce + following sun ---
    this.hemiLight = new HemisphericLight('studio-hemi', new Vector3(0, 1, 0), scene);
    this.hemiLight.diffuse = Color3.FromHexString(HEMISPHERE_SKY_COLOR);
    this.hemiLight.groundColor = Color3.FromHexString(HEMISPHERE_GROUND_COLOR);
    this.hemiLight.intensity = HEMISPHERE_LIGHT_INTENSITY;

    const sunDir = new Vector3(SUN_INITIAL_POSITION[0], SUN_INITIAL_POSITION[1], SUN_INITIAL_POSITION[2]);
    const sun = new DirectionalLight('studio-sun', sunDir.scale(-1).normalize(), scene);
    sun.position = sunDir.clone();
    sun.diffuse = new Color3(1, 1, 1);
    sun.specular = new Color3(0, 0, 0);
    sun.intensity = SUN_LIGHT_INTENSITY;
    this.sunLight = sun;

    this.shadowGenerator = new ShadowGenerator(SUN_SHADOW_MAP_SIZE, sun, true, camera);
    const sg = this.shadowGenerator;
    sg.usePercentageCloserFiltering = true;
    sg.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
    sg.bias = Math.abs(SUN_SHADOW_BIAS);
    sg.normalBias = 0.03;
    sg.setDarkness(0.72);
    sun.shadowOrthoScale = 0;
    // Explicit fixed shadow box. autoUpdateExtends=false is REQUIRED:
    // Babylon recomputes ortho bounds from renderList casters otherwise
    // and would ignore the values below (directionalLight.js).
    sun.autoUpdateExtends = false;
    const half = sunShadowHalfExtentForAspect(CAMERA_DESIGN_ASPECT);
    sun.orthoLeft = -half;
    sun.orthoRight = half;
    sun.orthoTop = half;
    sun.orthoBottom = -half;
    sun.shadowMinZ = 1;
    sun.shadowMaxZ = SUN_SHADOW_FAR;
    sun.autoCalcShadowZBounds = false;

    window.addEventListener('pointermove', this.onPointerMove);
    const w = window as StudioWindow;
    w.__tank2tankProject = (x: number, y: number, z: number): { x: number; y: number; z: number } =>
      this.projectWorldToScreen(x, y, z);
  }

  addShadowCaster(mesh: AbstractMesh, includeDescendants = true): void {
    this.shadowGenerator.addShadowCaster(mesh, includeDescendants);
  }

  removeShadowCaster(mesh: AbstractMesh, includeDescendants = true): void {
    this.shadowGenerator.removeShadowCaster(mesh, includeDescendants);
  }

  /** Snap-move the sun rig + floor planes to the tank cell; bump the
   *  shadow-refresh counter only when the 1u snap cell actually changes
   *  (SceneSetup parity). Also stamps __tank2tankSunRig. */
  updateSun(tankX: number, tankZ: number): void {
    if (this.disposed) return;
    const rig = sunRigForTarget(tankX, tankZ);
    const key = `${Math.round(rig.targetPosition[0])}:${Math.round(rig.targetPosition[2])}`;
    if (this.gridMesh) {
      this.gridMesh.position.x = rig.targetPosition[0];
      this.gridMesh.position.z = rig.targetPosition[2];
    }
    if (this.shadowMesh) {
      this.shadowMesh.position.x = rig.targetPosition[0];
      this.shadowMesh.position.z = rig.targetPosition[2];
    }
    if (key === this.sunRigKey) return;
    this.sunRigKey = key;
    this.sunLight.position.set(rig.lightPosition[0], rig.lightPosition[1], rig.lightPosition[2]);
    this.sunLight.setDirectionToTarget(new Vector3(rig.targetPosition[0], rig.targetPosition[1], rig.targetPosition[2]));
    this.shadowRefreshCount += 1;
    const w = window as StudioWindow;
    w.__tank2tankSunRig = rig;
    w.__tank2tankShadowRefreshes = this.shadowRefreshCount;
  }

  private applyAimPan(x: number, y: number): void {
    const out = aimPan(x, y, this.scratchA as unknown as Parameters<typeof aimPan>[2]);
    const v = out as unknown as AimPanOut;
    this.panTarget.set(v.x, v.y, v.z);
  }

  updateCamera(targetPos: { x: number; y: number; z: number } | null, dt: number): void {
    if (this.disposed) return;
    const center = sanitizedCameraCenter(targetPos, targetPos);
    if (!center) return; // Stay at the wreck while dead/parked.
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;

    const aim = touchInput.aim;
    const aimTouched = touchInput.aimTouched === true;
    const mouseMoved = touchInput.mouseMovedSinceTouch === true;
    if (aim.active) {
      const x = aim.x / CAMERA_DESIGN_ASPECT;
      const y = aim.y;
      const scale = Math.hypot(aim.x, aim.y) / (Math.hypot(x, y) || 1);
      this.applyAimPan(x * scale, y * scale);
    } else if (aimTouched && !mouseMoved) {
      this.panTarget.set(0, 0, 0);
    } else if (mouseMoved) {
      this.applyAimPan(this.pointerX, -this.pointerY);
    } else {
      this.panTarget.set(0, 0, 0);
    }
    // Lerp-ing a NaN vector stays NaN forever: reset poisoned vectors
    // before and after the lerp so the camera ALWAYS recovers.
    if (!isFiniteVec3(this.panTarget)) this.panTarget.set(0, 0, 0);
    if (!isFiniteVec3(this.pan)) this.pan.set(0, 0, 0);
    Vector3.LerpToRef(this.pan, this.panTarget, dampingFactor(LOOK_AT_SMOOTH_RATE, safeDt), this.pan);
    if (!isFiniteVec3(this.panTarget)) this.panTarget.set(0, 0, 0);
    if (!isFiniteVec3(this.pan)) this.pan.set(0, 0, 0);

    this.center.set(center.x + this.pan.x, AIM_PLANE_Y, center.z + this.pan.z);
    this.camera.position.set(
      this.center.x + BASE_CAMERA_OFFSET.x,
      this.center.y + BASE_CAMERA_OFFSET.y,
      this.center.z + BASE_CAMERA_OFFSET.z,
    );
    this.camera.setTarget(this.center);
    this.diag.pan[0] = this.pan.x;
    this.diag.pan[1] = this.pan.y;
    this.diag.pan[2] = this.pan.z;
    (window as StudioWindow).__tank2tankCamera = this.diag;
    this.updateSun(center.x, center.z);
  }

  projectWorldToScreen(x: number, y: number, z: number): { x: number; y: number; z: number } {
    const rect = this.canvas.getBoundingClientRect();
    this.scratchB.set(x, y, z);
    this.viewport.x = 0;
    this.viewport.y = 0;
    this.viewport.width = rect.width;
    this.viewport.height = rect.height;
    const transform = this.camera.getViewMatrix(true).multiply(this.camera.getProjectionMatrix(true));
    Vector3.ProjectToRef(this.scratchB, this.identWorld, transform, this.viewport, this.scratchB);
    return { x: rect.left + this.scratchB.x, y: rect.top + this.scratchB.y, z: this.scratchB.z };
  }

  /** Analytical ortho mouse ray ∩ plane y=0.55 (useTurretAiming parity,
   *  zero mesh picking). Null when the ray is parallel to the plane or
   *  the pointer has never genuinely moved (fresh-canvas centre). */
  getAimGroundPoint(): { x: number; z: number } | null {
    if (!touchInput.mouseMovedSinceTouch) return null;
    if (this.pointerX === 0 && this.pointerY === 0) return null;
    const transform = this.camera.getViewMatrix(true).multiply(this.camera.getProjectionMatrix(true));
    transform.invertToRef(this.invViewProj);
    const near = Vector3.TransformCoordinates(
      new Vector3(this.pointerX, this.pointerY, 0),
      this.invViewProj,
    );
    const far = Vector3.TransformCoordinates(
      new Vector3(this.pointerX, this.pointerY, 1),
      this.invViewProj,
    );
    const dx = far.x - near.x;
    const dy = far.y - near.y;
    const dz = far.z - near.z;
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) return null;
    if (Math.abs(dy) < 1e-9) return null;
    const t = (AIM_PLANE_Y - near.y) / dy;
    if (!Number.isFinite(t)) return null;
    const px = near.x + dx * t;
    const pz = near.z + dz * t;
    if (!Number.isFinite(px) || !Number.isFinite(pz)) return null;
    return { x: px, z: pz };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('pointermove', this.onPointerMove);
    const w = window as StudioWindow;
    delete w.__tank2tankProject;
    delete w.__tank2tankCamera;
    delete w.__tank2tankSunRig;
    delete w.__tank2tankShadowRefreshes;
    this.shadowGenerator.dispose();
    this.sunLight.dispose();
    this.hemiLight.dispose();
    this.gridMesh.dispose();
    this.shadowMesh.dispose();
    this.gridMaterial.dispose();
    if (this.scene.activeCamera === this.camera) this.scene.activeCamera = null;
    this.camera.dispose();
  }
}

export function createStudioScene(scene: Scene, engine: Engine, canvas: HTMLCanvasElement): StudioSceneRig {
  return new StudioSceneRig(scene, engine, canvas);
}
