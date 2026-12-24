// Imperative Babylon.js 8 arena renderer bound to headless GameEngine.
// Owns the render loop, StudioSceneRig, TankRig(s), RemoteTankPool,
// MazeRenderer, EntityRenderer, VfxManager, and adaptive DPR monitor.
import type { Scene } from '@babylonjs/core/scene';
import {
  ADAPTIVE_DPR_FLIPFLOPS,
  CANVAS_DPR_MAX,
  PLAYER_COLORS,
  adaptiveDprBounds,
  steppedAdaptiveDpr,
} from '../constants';
import type { DummyRenderState, RenderFrameState } from '../engine/types';
import { createArenaScene, createBabylonEngine, type BabylonEngineHandle } from './babylonSetup';
import { cameraZoomOutFor, createStudioScene, type StudioSceneRig } from './studioScene';
import {
  createTankGeometryKit,
  RemoteTankPool,
  TankRig,
  type TankGeometryKit,
} from './tankMeshes';
import { MazeRenderer } from './mazeMeshes';
import { EntityRenderer } from './entityMeshes';
import { VfxManager } from './vfxManager';

export interface ArenaRendererOptions {
  canvas: HTMLCanvasElement;
  playerName: string;
  playerColor?: string;
  /** Called once per visible render frame before drawing. Returns the latest
   *  simulation state to sync into Babylon meshes & VFX. */
  onFrame: (dt: number, aimGroundPoint: { x: number; z: number } | null) => RenderFrameState;
}

export class ArenaRenderer {
  readonly engineHandle: BabylonEngineHandle;
  readonly scene: Scene;
  readonly studio: StudioSceneRig;
  readonly kit: TankGeometryKit;
  readonly localTankRig: TankRig;
  readonly remotePool: RemoteTankPool;
  readonly mazeRenderer: MazeRenderer;
  readonly entityRenderer: EntityRenderer;
  readonly vfx: VfxManager;

  private readonly dummyRigs = new Map<string, TankRig>();
  private readonly activeDummyKeys = new Set<string>();
  private readonly onFrame: ArenaRendererOptions['onFrame'];
  private readonly camPosScratch = { x: 0, z: 0 };
  private readonly targetPosScratch = { x: 0, y: 0, z: 0 };

  // Adaptive DPR tracking (mirrors PerformanceMonitor without React churn).
  private fpsWindowMs = 0;
  private fpsFrames = 0;
  private dprFlipflops = 0;
  private lastDprDir: 'incline' | 'decline' | null = null;
  private lastFrameAtMs = 0;
  private disposed = false;

  constructor(options: ArenaRendererOptions) {
    this.onFrame = options.onFrame;
    this.engineHandle = createBabylonEngine(options.canvas, CANVAS_DPR_MAX);
    this.scene = createArenaScene(this.engineHandle.engine);
    this.studio = createStudioScene(this.scene, this.engineHandle.engine, options.canvas);
    this.kit = createTankGeometryKit(this.scene);

    const addShadow = (mesh: Parameters<StudioSceneRig['addShadowCaster']>[0]): void => {
      this.studio.addShadowCaster(mesh, false);
    };

    this.localTankRig = new TankRig(this.scene, this.kit, {
      color: options.playerColor ?? PLAYER_COLORS[0],
      name: options.playerName || 'Player',
      animatedShoes: true,
      spinningWheels: true,
      showNameTag: true,
      showHpBarAlways: false,
      onShadowMesh: addShadow,
    });

    this.remotePool = new RemoteTankPool(this.scene, this.kit, addShadow);
    this.mazeRenderer = new MazeRenderer(this.scene, {
      shadowGenerator: this.studio.shadowGenerator,
    });
    this.entityRenderer = new EntityRenderer(this.scene, this.kit, {
      onShadowMesh: addShadow,
    });
    this.vfx = new VfxManager(this.scene);

    this.lastFrameAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.engineHandle.engine.runRenderLoop(this.renderLoop);
  }

  private readonly renderLoop = (): void => {
    if (this.disposed) return;
    if (this.engineHandle.isPaused()) {
      this.lastFrameAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return;
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const rawDtMs = nowMs - this.lastFrameAtMs;
    this.lastFrameAtMs = nowMs;
    const dt = rawDtMs > 0 && Number.isFinite(rawDtMs) ? Math.min(rawDtMs / 1000, 0.1) : 1 / 60;

    // 1. Sample analytic mouse aim point from current camera before stepping sim.
    const aimPoint = this.studio.getAimGroundPoint();

    // 2. Step simulation and retrieve frame render state.
    const frame = this.onFrame(dt, aimPoint);

    // 3. Camera & following studio sun rig.
    if (frame.localTank.alive) {
      this.targetPosScratch.x = frame.localTank.x;
      this.targetPosScratch.y = frame.localTank.y;
      this.targetPosScratch.z = frame.localTank.z;
      const zoomOut = cameraZoomOutFor(frame.localTank.level ?? 1, frame.localTank.shieldCharge ?? 0);
      this.studio.updateCamera(this.targetPosScratch, dt, zoomOut);
    } else {
      this.studio.updateCamera(null, dt, 0);
    }

    const camPos = this.studio.camera.position;
    this.camPosScratch.x = camPos.x;
    this.camPosScratch.z = camPos.z;

    // 4. Sync local tank, dummies, remote pool, maze/sandbox/stashes, entities/wrecks, and VFX.
    this.localTankRig.sync(frame.localTank, frame.elapsedTime);
    this.syncDummies(frame.dummies, frame.sandboxActive, frame.elapsedTime);
    this.remotePool.sync(frame.remotes, this.camPosScratch, frame.elapsedTime);
    this.mazeRenderer.sync(frame);
    this.entityRenderer.sync(frame.entities, frame.wrecks, this.camPosScratch, frame.elapsedTime);
    this.vfx.sync(frame, dt);

    // 5. Render frame.
    this.scene.render();

    // 6. Adaptive DPR check over 2.5s windows.
    this.stepAdaptiveDpr(rawDtMs);
  };

  private syncDummies(
    dummies: readonly DummyRenderState[],
    sandboxActive: boolean,
    elapsedTime: number,
  ): void {
    this.activeDummyKeys.clear();
    for (const d of dummies) {
      if (d.sandboxOnly && !sandboxActive) continue;
      this.activeDummyKeys.add(d.key);
      let rig = this.dummyRigs.get(d.key);
      if (!rig) {
        rig = new TankRig(this.scene, this.kit, {
          color: d.color,
          name: d.name,
          animatedShoes: false,
          spinningWheels: false,
          showNameTag: true,
          showHpBarAlways: true,
          onShadowMesh: (mesh) => this.studio.addShadowCaster(mesh, false),
        });
        this.dummyRigs.set(d.key, rig);
      }
      rig.sync(d, elapsedTime);
    }
    for (const [key, rig] of this.dummyRigs) {
      if (!this.activeDummyKeys.has(key)) {
        rig.dispose();
        this.dummyRigs.delete(key);
      }
    }
  }

  private stepAdaptiveDpr(rawDtMs: number): void {
    if (!(rawDtMs > 0) || rawDtMs > 250) return;
    this.fpsWindowMs += rawDtMs;
    this.fpsFrames += 1;
    if (this.fpsWindowMs < 2500 || this.fpsFrames < 15) return;

    const avgFps = (this.fpsFrames * 1000) / this.fpsWindowMs;
    this.fpsWindowMs = 0;
    this.fpsFrames = 0;

    const [lowFps, highFps] = adaptiveDprBounds(60);
    const curDpr = this.engineHandle.getTargetDpr();
    let dir: 'incline' | 'decline' | null = null;
    if (avgFps < lowFps) dir = 'decline';
    else if (avgFps > highFps) dir = 'incline';
    if (!dir) return;

    if (this.lastDprDir && this.lastDprDir !== dir) {
      this.dprFlipflops += 1;
    }
    this.lastDprDir = dir;

    const next = this.dprFlipflops >= ADAPTIVE_DPR_FLIPFLOPS
      ? steppedAdaptiveDpr(curDpr, 'fallback')
      : steppedAdaptiveDpr(curDpr, dir);
    if (next !== curDpr) {
      this.engineHandle.setTargetDpr(next);
    }
  }

  setDarkMode(dark: boolean): void {
    if (this.disposed) return;
    this.studio.setDarkMode(dark);
    this.mazeRenderer.setDarkMode(dark);
    this.remotePool.setDarkMode(dark);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.engineHandle.engine.stopRenderLoop(this.renderLoop);
    for (const rig of this.dummyRigs.values()) rig.dispose();
    this.dummyRigs.clear();
    this.localTankRig.dispose();
    this.remotePool.dispose();
    this.mazeRenderer.dispose();
    this.entityRenderer.dispose();
    this.vfx.dispose();
    this.kit.dispose();
    this.studio.dispose();
    this.scene.dispose();
    this.engineHandle.dispose();
  }
}
