// Tree-shaken Babylon.js 8 engine/scene factory (Phase 3a).
//
// Deep subpath imports ONLY — never the `@babylonjs/core` barrel — so the
// bundler can drop everything Tank2Tank does not use. Every path below was
// verified against the installed @babylonjs/core@8.56.2 tree.
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import '@babylonjs/core/Particles/particleSystemComponent';
import '@babylonjs/core/Layers/effectLayerSceneComponent';
import '@babylonjs/core/Culling/ray';

import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { ADAPTIVE_DPR_FLOOR, CANVAS_DPR_MAX, SCENE_CLEAR_COLOR } from '../constants';

export interface BabylonEngineHandle {
  engine: Engine;
  /** Clamp to [ADAPTIVE_DPR_FLOOR, CANVAS_DPR_MAX] and re-apply hardware scaling. */
  setTargetDpr: (dpr: number) => void;
  getTargetDpr: () => number;
  /** True while the document is hidden (last visibilitychange state). */
  isPaused: () => boolean;
  dispose: () => void;
}

type DprWindow = Window & { __tank2tankDpr?: () => number };

function clampTargetDpr(dpr: number): number {
  const safe = Number.isFinite(dpr) && dpr > 0 ? dpr : ADAPTIVE_DPR_FLOOR;
  return Math.max(ADAPTIVE_DPR_FLOOR, Math.min(CANVAS_DPR_MAX, safe));
}

export function createBabylonEngine(canvas: HTMLCanvasElement, initialDpr?: number): BabylonEngineHandle {
  const engine = new Engine(
    canvas,
    true,
    {
      preserveDrawingBuffer: false,
      stencil: true,
      antialias: true,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: false,
    },
    true,
  );

  let targetDpr = clampTargetDpr(initialDpr ?? CANVAS_DPR_MAX);
  let paused = typeof document !== 'undefined' ? document.hidden : false;

  const applyDpr = (): void => {
    const deviceDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const clamped = Math.min(deviceDpr, targetDpr);
    engine.setHardwareScalingLevel(1 / clamped);
  };
  applyDpr();

  const w = window as DprWindow;
  w.__tank2tankDpr = () => targetDpr;

  const onResize = (): void => {
    applyDpr();
    engine.resize();
  };
  const onVisibility = (): void => {
    paused = document.hidden;
    if (!paused) engine.resize();
  };
  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onVisibility);

  return {
    engine,
    setTargetDpr: (dpr: number): void => {
      targetDpr = clampTargetDpr(dpr);
      applyDpr();
    },
    getTargetDpr: (): number => targetDpr,
    isPaused: (): boolean => paused,
    dispose: (): void => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      if (w.__tank2tankDpr && w.__tank2tankDpr() === targetDpr) delete w.__tank2tankDpr;
      engine.dispose();
    },
  };
}

export function createArenaScene(engine: Engine): Scene {
  const scene = new Scene(engine);
  // CRITICAL: Babylon defaults to left-handed; Tank2Tank is right-handed
  // Y-up (hullYaw forward = (sin yaw, cos yaw) in XZ). Every camera/light
  // matrix in the Babylon renderer assumes this.
  scene.useRightHandedSystem = true;
  const clear = Color4.FromHexString(SCENE_CLEAR_COLOR);
  scene.clearColor = new Color4(clear.r, clear.g, clear.b, 1);
  scene.ambientColor = new Color3(0.42, 0.45, 0.5);
  scene.autoClear = true;
  // Turret aiming is analytic ray-plane math (studioScene.getAimGroundPoint);
  // per-frame mesh picking would burn the mobile budget for nothing.
  scene.skipPointerMovePicking = true;
  return scene;
}
