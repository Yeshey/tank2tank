// White-studio arena rig for Babylon.js 8 (Phase 3a): orthographic camera
// with aim-pan (CameraRig.tsx parity), infinite tiled grid floor
// (InfiniteGridHelper shader parity) and the following sun/shadow rig
// (SceneSetup.tsx parity). Deep @babylonjs/core subpath imports only.
import { Camera } from '@babylonjs/core/Cameras/camera';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';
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
  GRID_HELPER_Y,
  GRID_MINOR_SIZE,
  HEMISPHERE_GROUND_COLOR,
  HEMISPHERE_SKY_COLOR,
  LOOK_AT_SMOOTH_RATE,
  ORTHO_FAR_CLIP,
  ORTHO_NEAR_CLIP,
  SUN_INITIAL_POSITION,
  SUN_SNAP,
  SUN_SHADOW_BIAS,
  SUN_SHADOW_FAR,
  SUN_SHADOW_MAP_SIZE,
  aimPan,
  dampingFactor,
  sunRigForTarget,
  sunShadowHalfExtentForAspect,
} from '../constants';
import { touchInput } from '../helpers/touchInput';
import { isFiniteVec3 } from '../lib/physicsGuards';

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
// Keep the tiles and Babylon's filtered sun shadow in the same opaque draw.
// With the hemisphere excluded from this mesh, aggShadow is the sun's PCF
// visibility. Tinting the shadow here keeps the white point independent of
// the lighting used to model the painted objects.
class StudioTiles extends MaterialPluginBase {
  constructor(material: StandardMaterial) {
    super(material, 'StudioTiles', 100, {}, true, true);
  }

  darkMode = 0;

  getUniforms() {
    return {
      ubo: [{ name: 'uDarkMode', size: 1, type: 'float' }],
      fragment: 'uniform float uDarkMode;',
    };
  }

  bindForSubMesh(buffer: UniformBuffer): void {
    buffer.updateFloat('uDarkMode', this.darkMode);
  }

  getClassName(): string { return 'StudioTiles'; }

  getCustomCode(stage: string) {
    if (stage !== 'fragment') return null;
    return {
      CUSTOM_FRAGMENT_BEFORE_FOG: `
        vec2 tile = vPositionW.xz / ${GRID_MINOR_SIZE.toFixed(3)};
        vec2 edge = abs(fract(tile + 0.5) - 0.5) / max(fwidth(tile), vec2(0.00001));
        float line = 1.0 - smoothstep(0.07, 0.87, min(edge.x, edge.y));
        float grain = fract(52.982 * fract(dot(floor(tile), vec2(0.06711, 0.00584))));
        vec3 porcelain = vec3(244., 246., 249.) + (grain - 0.5) * 5.;
        vec3 slate = vec3(22., 26., 34.) + (grain - 0.5) * 2.;
        vec3 grid = mix(vec3(194., 201., 210.), vec3(42., 50., 64.), uDarkMode);
        vec3 tileColor = mix(mix(porcelain, slate, uDarkMode), grid, line);
        vec3 shade = mix(vec3(72., 99., 135.), vec3(7., 10., 16.), uDarkMode);
        color.rgb = mix(tileColor, shade, mix(0.29, 0.68, uDarkMode) * (1. - aggShadow)) / 255.;
      `,
    };
  }
}

/** Combine subtle per-level camera zoom-out (+1.5%/level, capped at +32%)
 *  with shield-overdrive speed pullback (+22%) so higher-level tanks and
 *  charged runs smoothly see further across the arena. */
export function cameraZoomOutFor(level: number, shieldCharge: number): number {
  const cleanLevel = Number.isFinite(level) && level >= 1 ? Math.floor(level) : 1;
  const levelZoom = Math.min(0.32, (cleanLevel - 1) * 0.015);
  const charge = Number.isFinite(shieldCharge) ? Math.max(0, Math.min(1, shieldCharge)) : 0;
  return levelZoom + charge * 0.22;
}

export class StudioSceneRig {
  readonly camera: FreeCamera;
  readonly sunLight: DirectionalLight;
  readonly hemiLight: HemisphericLight;
  readonly shadowGenerator: ShadowGenerator;
  readonly gridMesh: AbstractMesh;

  /** Last pointer position in NDC, x right / y up, each in [-1, 1]. */
  pointerX = 0;
  pointerY = 0;

  private readonly scene: Scene;
  private readonly canvas: HTMLCanvasElement;
  private readonly gridMaterial: StandardMaterial;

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

  private readonly tiles: StudioTiles;
  private readonly sunRig = sunRigForTarget(0, 0);
  private readonly shadowHalf = sunShadowHalfExtentForAspect(CAMERA_DESIGN_ASPECT);
  private sunRigKey = NaN;
  private zoomOut = 0;
  private darkMode?: boolean;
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
    const camera = new FreeCamera('studio-camera', new Vector3(CAMERA_X_OFFSET, CAMERA_Y_OFFSET + AIM_PLANE_Y, CAMERA_Z_OFFSET), scene);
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

    this.gridMaterial = new StandardMaterial('studio-tiles', scene);
    this.gridMaterial.specularColor.setAll(0);
    this.tiles = new StudioTiles(this.gridMaterial);
    const grid = CreateGround('studio-grid-floor', { width: FLOOR_SIZE, height: FLOOR_SIZE }, scene);
    grid.material = this.gridMaterial;
    grid.position.y = GRID_HELPER_Y;
    grid.isPickable = false;
    grid.receiveShadows = true;
    this.gridMesh = grid;

    // --- Studio lighting: hemisphere bounce + following sun ---
    this.hemiLight = new HemisphericLight('studio-hemi', new Vector3(0, 1, 0), scene);
    this.hemiLight.diffuse = Color3.FromHexString(HEMISPHERE_SKY_COLOR);
    this.hemiLight.groundColor = Color3.FromHexString(HEMISPHERE_GROUND_COLOR);
    this.hemiLight.intensity = 0.82;
    this.hemiLight.specular.setAll(0.25);
    this.hemiLight.excludedMeshes.push(grid);

    const sunDir = new Vector3(SUN_INITIAL_POSITION[0], SUN_INITIAL_POSITION[1], SUN_INITIAL_POSITION[2]);
    const sun = new DirectionalLight('studio-sun', sunDir.scale(-1).normalize(), scene);
    sun.position = sunDir.clone();
    sun.diffuse = new Color3(1, 1, 1);
    sun.specular.setAll(0.8);
    sun.intensity = 0.23;
    this.sunLight = sun;

    this.shadowGenerator = new ShadowGenerator(SUN_SHADOW_MAP_SIZE, sun, true, camera);
    const sg = this.shadowGenerator;
    sg.usePercentageCloserFiltering = true;
    sg.filteringQuality = ShadowGenerator.QUALITY_HIGH;
    sg.bias = 2.5 * Math.abs(SUN_SHADOW_BIAS);
    sg.normalBias = 0.03;
    sg.setDarkness(0);
    sun.shadowOrthoScale = 0;
    // Explicit fixed shadow box. autoUpdateExtends=false is REQUIRED:
    // Babylon recomputes ortho bounds from renderList casters otherwise
    // and would ignore the values below (directionalLight.js).
    sun.autoUpdateExtends = false;
    const half = this.shadowHalf;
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

  setDarkMode(dark: boolean): void {
    if (this.darkMode === dark) return;
    this.darkMode = dark;
    this.tiles.darkMode = dark ? 1 : 0;
    this.scene.clearColor.set(dark ? 20 / 255 : 244 / 255, dark ? 24 / 255 : 246 / 255, dark ? 33 / 255 : 249 / 255, 1);
    this.hemiLight.diffuse.fromHexString(dark ? '#d9e7ff' : HEMISPHERE_SKY_COLOR);
    this.hemiLight.groundColor.fromHexString(dark ? '#818fab' : HEMISPHERE_GROUND_COLOR);
    this.hemiLight.intensity = dark ? 0.68 : 0.82;
    this.sunLight.intensity = dark ? 0.42 : 0.23;
  }

  addShadowCaster(mesh: AbstractMesh, includeDescendants = true): void {
    this.shadowGenerator.addShadowCaster(mesh, includeDescendants);
  }

  removeShadowCaster(mesh: AbstractMesh, includeDescendants = true): void {
    this.shadowGenerator.removeShadowCaster(mesh, includeDescendants);
  }

  /** Snap-move the sun rig + floor to the tank cell; bump the
   *  shadow-refresh counter only when the 1u snap cell actually changes
   *  (SceneSetup parity). Also stamps __tank2tankSunRig. */
  updateSun(tankX: number, tankZ: number): void {
    if (this.disposed) return;
    const rig = this.sunRig;
    const x = Math.round((Number.isFinite(tankX) ? tankX : 0) / SUN_SNAP) * SUN_SNAP;
    const key = Math.round((Number.isFinite(tankZ) ? tankZ : 0) / SUN_SNAP) * SUN_SNAP;
    if (x === rig.targetPosition[0]) {
      if (key === this.sunRigKey) return;
    }
    this.sunRigKey = key;
    this.gridMesh.position.x = rig.targetPosition[0] = x;
    this.gridMesh.position.z = rig.targetPosition[2] = key;
    rig.lightPosition[0] = x + SUN_INITIAL_POSITION[0];
    rig.lightPosition[2] = key + SUN_INITIAL_POSITION[2];
    // Both endpoints translate together, so the sun direction is constant.
    this.sunLight.position.set(rig.lightPosition[0], rig.lightPosition[1], rig.lightPosition[2]);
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

  updateCamera(targetPos: { x: number; y: number; z: number } | null, dt: number, zoomOutFactor = 0): void {
    if (this.disposed) return;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    const target = Number.isFinite(zoomOutFactor) ? Math.min(0.6, Math.max(0, zoomOutFactor)) : 0;
    if (target !== this.zoomOut && safeDt > 0) {
      this.zoomOut += (target - this.zoomOut) * dampingFactor(target > this.zoomOut ? 3.2 : 2.2, safeDt);
      if (Math.abs(target - this.zoomOut) < 1e-6) this.zoomOut = target;
      const scale = 1 + this.zoomOut;
      this.diag.pullback = scale;
      this.camera.orthoLeft = -ARENA_VIEW_WIDTH / 2 * scale;
      this.camera.orthoRight = ARENA_VIEW_WIDTH / 2 * scale;
      this.camera.orthoTop = ARENA_VIEW_HEIGHT / 2 * scale;
      this.camera.orthoBottom = -ARENA_VIEW_HEIGHT / 2 * scale;
      const half = this.shadowHalf * scale;
      this.sunLight.orthoLeft = this.sunLight.orthoBottom = -half;
      this.sunLight.orthoRight = this.sunLight.orthoTop = half;
      this.sunLight.forceProjectionMatrixCompute();
    }
    // Same guard as sanitizedCameraCenter with a single input, without
    // copying the target. A parked camera can still ease back to 1x.
    const center = targetPos;
    if (!center || !isFiniteVec3(center) || center.y < -10) return;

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
    // The eye and target translate in lockstep. Keep the initial rotation.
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
    this.gridMaterial.dispose();
    if (this.scene.activeCamera === this.camera) this.scene.activeCamera = null;
    this.camera.dispose();
  }
}

export function createStudioScene(scene: Scene, engine: Engine, canvas: HTMLCanvasElement): StudioSceneRig {
  return new StudioSceneRig(scene, engine, canvas);
}
