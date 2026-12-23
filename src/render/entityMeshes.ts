// entityMeshes.ts — Babylon.js 8 AI/boss/polygon/wreck rendering (Phase 3b).
//
// Mirrors Entities.tsx / Wrecks.tsx:
//  - polygons: one shared ThinInstance mesh per tier (Triangle, Rounded
//    Square, Pentagon, Hexagon crystal), gently spinning;
//  - AI tanks & bosses: ThinInstance part pools with hostile tints,
//    boss side-armor pods for boss / boss-siege, and the telegraph
//    volley warning beam while the authority holds still to aim;
//  - wrecks: tumbling destroyed hulls / polygon prisms on the parabolic
//    arc until the airburst at t >= 0.52.
// Billboard HP bars are pooled only for near/detail LOD entities.

import { CreateCylinderVertexData } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreatePlaneVertexData } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { angleDelta } from '../lib/protocol';
import { classifyRenderLod, distSqToCameraFocus } from '../lib/renderLod';
import {
  CAMERA_X_OFFSET, CAMERA_Z_OFFSET,
  HP_BAR_FILL_HEIGHT, HP_BAR_OPACITY, HP_BAR_TRACK_HEIGHT, HP_BAR_WIDTH,
  TURRET_GROUP_Y_OFFSET, TURRET_GROUP_Z_OFFSET,
  TURRET_VISUAL_SCALE_Y, hpBarView,
} from '../constants';
import type { EntityRenderState, SimWreck } from '../engine/types';
import {
  createRoundedBoxVertexData, createTankGeometryKit, tankBoreTransform, type TankGeometryKit,
} from './tankMeshes';

// ---------------------------------------------------------------------------
// Scratch
// ---------------------------------------------------------------------------

const _m = new Matrix();
const _m2 = new Matrix();
const _q = new Quaternion(0, 0, 0, 1);
const _v = new Vector3(0, 0, 0);
const _v2 = new Vector3(0, 0, 0);
const _color = new Color3(0, 0, 0);
const _AXIS_X = new Vector3(1, 0, 0);
const _AXIS_Y = new Vector3(0, 1, 0);
const _AXIS_Z = new Vector3(0, 0, 1);
const _ONE = new Vector3(1, 1, 1);
const _ZERO = new Vector3(0, 0, 0);

function paint(name: string, scene: Scene, hex: string, roughness = 0.7, metallic = 0.05): StandardMaterial {
  const mat = new StandardMaterial(name, scene);
  mat.diffuseColor.fromHexString(hex);
  mat.specularColor.setAll(0.08 + metallic * 0.4);
  mat.roughness = roughness;
  return mat;
}

// ---------------------------------------------------------------------------
// Polygon tiers (POLYGON_VISUALS)
// ---------------------------------------------------------------------------

export const POLYGON_TIER_COLORS = ['#f0c441', '#e87a4a', '#5b7cfa', '#9b5de5'] as const;

function polygonTierVertexData(level: number): VertexData {
  const tier = Math.max(1, Math.min(4, Math.floor(level) || 1));
  switch (tier) {
    case 1:
      return CreateCylinderVertexData({ height: 0.85, diameter: 1.9, tessellation: 3, cap: Mesh.CAP_ALL });
    case 2:
      return createRoundedBoxVertexData(1.3, 0.95, 1.3, 0.14, 3);
    case 3:
      return CreateCylinderVertexData({ height: 1.0, diameter: 2.2, tessellation: 5, cap: Mesh.CAP_ALL });
    default:
      return CreateCylinderVertexData({ height: 1.25, diameter: 2.4, tessellation: 6, cap: Mesh.CAP_ALL });
  }
}

function polygonTierY(level: number): number {
  const tier = Math.max(1, Math.min(4, Math.floor(level) || 1));
  // EntityPolygon centres its prism at y=0.6 inside the scaled group;
  // the live pose sits at y=0 for polygons, so seat at 0.6*scale.
  void tier;
  return 0.6;
}

// ---------------------------------------------------------------------------
// EntityRenderer
// ---------------------------------------------------------------------------

const ENTITY_MAX = 256;
const WRECK_MAX = 64;
const BOSS_POD_COLOR = '#572637';
const BOSS_SIEGE_POD_COLOR = '#322841';
const WARNING_BEAM_COLOR = '#ff451a';
const WARNING_MARKER_COLOR = '#ffbb36';
const AI_COLOR = '#c2571b';
const BOSS_COLOR = '#8e2434';
const BOSS_SIEGE_COLOR = '#572b87';
const POLYGON_FALLBACK_COLOR = '#7a6a3a';

export interface EntityRendererOptions {
  onShadowMesh?: (mesh: Mesh) => void;
}

interface HpSlot {
  root: TransformNode;
  track: Mesh;
  fill: Mesh;
  fillMat: StandardMaterial;
  entityId: string;
  lastColor: string;
}

export class EntityRenderer {
  private readonly scene: Scene;
  private readonly kit: TankGeometryKit;
  private readonly ownsKit: boolean;
  private readonly polygonMeshes: Mesh[] = [];
  private readonly polygonMatrices: Float32Array[] = [];
  private readonly polygonMats: StandardMaterial[] = [];
  private readonly tankParts: { mesh: Mesh; matrices: Float32Array; colors: Float32Array | null }[] = [];
  private readonly podMesh: Mesh;
  private readonly podMatrices = new Float32Array(ENTITY_MAX * 2 * 16);
  private readonly podColors = new Float32Array(ENTITY_MAX * 2 * 4);
  private readonly beamMesh: Mesh;
  private readonly beamMatrices = new Float32Array(ENTITY_MAX * 16);
  private readonly markerMesh: Mesh;
  private readonly markerMatrices = new Float32Array(ENTITY_MAX * 16);
  private readonly wreckPolygonMeshes: Mesh[] = [];
  private readonly wreckPolygonMatrices: Float32Array[] = [];
  private readonly hpSlots: HpSlot[] = [];
  private readonly hpByEntity = new Map<string, HpSlot>();
  private readonly turretGroupM = new Matrix();
  private readonly squashM = new Matrix();
  private readonly boreLocalM = new Matrix();
  private readonly turretChainM = new Matrix();
  private readonly chainM = new Matrix();
  private readonly activeHp = new Set<string>();
  private disposed = false;

  constructor(scene: Scene, kit?: TankGeometryKit, options: EntityRendererOptions = {}) {
    this.scene = scene;
    this.kit = kit ?? createTankGeometryKit(scene);
    this.ownsKit = !kit;
    Matrix.TranslationToRef(0, TURRET_GROUP_Y_OFFSET, TURRET_GROUP_Z_OFFSET, this.turretGroupM);
    Matrix.ScalingToRef(1, TURRET_VISUAL_SCALE_Y, 1, this.squashM);
    tankBoreTransform(this.boreLocalM);
    const cast = options.onShadowMesh;

    // Polygon tiers.
    for (let tier = 1; tier <= 4; tier++) {
      const mesh = new Mesh(`entity-polygon-${tier}`, scene);
      polygonTierVertexData(tier).applyToMesh(mesh);
      const mat = paint(`entity-polygon-${tier}`, scene, POLYGON_TIER_COLORS[tier - 1], 0.8, 0.1);
      mesh.material = mat;
      mesh.isVisible = true;
      mesh.receiveShadows = true;
      mesh.isPickable = false;
      const matrices = new Float32Array(ENTITY_MAX * 16);
      mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.thinInstanceCount = 0;
      this.polygonMeshes.push(mesh);
      this.polygonMatrices.push(matrices);
      this.polygonMats.push(mat);
      if (cast) cast(mesh);
    }

    // Tank part pools (hull / tracks / wheels / hubs / turret / barrel / bore).
    const hullMat = paint('entity-hull', scene, '#ffffff', 0.6, 0);
    const turretMat = paint('entity-turret', scene, '#ffffff', 0.6, 0);
    const barrelMat = paint('entity-barrel', scene, '#ffffff', 0.6, 0);
    const makePart = (template: Mesh, name: string, mat: StandardMaterial, casts: boolean, colored: boolean) => {
      // Babylon stores instance attributes on Geometry. Sharing the kit's
      // vertex bindings lets the next pool replace this pool's matrices.
      const mesh = template.clone(name, null) as Mesh;
      mesh.makeGeometryUnique();
      mesh.isVisible = false;
      mesh.material = mat;
      mesh.receiveShadows = true;
      mesh.isPickable = false;
      const matrices = new Float32Array(ENTITY_MAX * 16);
      mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.thinInstanceCount = 0;
      let colors: Float32Array | null = null;
      if (colored) {
        colors = new Float32Array(ENTITY_MAX * 4);
        mesh.thinInstanceRegisterAttribute('color', 4);
        mesh.thinInstanceSetBuffer('color', colors, 4, false);
      }
      this.tankParts.push({ mesh, matrices, colors });
      if (casts && cast) cast(mesh);
    };
    makePart(this.kit.hullAssembly, 'entity-hull', hullMat, true, true);
    makePart(this.kit.trackAssembly, 'entity-tracks', this.kit.materials.tread, true, false);
    makePart(this.kit.staticWheels, 'entity-wheels', this.kit.materials.wheel, false, false);
    makePart(this.kit.staticHubs, 'entity-hubs', this.kit.materials.hub, false, false);
    makePart(this.kit.turretAssembly, 'entity-turret', turretMat, true, true);
    makePart(this.kit.barrelAssembly, 'entity-barrel', barrelMat, true, true);
    makePart(this.kit.bore, 'entity-bore', this.kit.materials.bore, false, false);

    // Boss side-armor pods (two per boss, instanced with per-instance tint).
    const pod = new Mesh('entity-boss-pod', scene);
    createRoundedBoxVertexData(0.46, 0.37, 1, 0.08, 2).applyToMesh(pod);
    const podMat = paint('entity-boss-pod', scene, '#ffffff', 0.55, 0.05);
    pod.material = podMat;
    pod.isVisible = true;
    pod.receiveShadows = true;
    pod.isPickable = false;
    pod.thinInstanceSetBuffer('matrix', this.podMatrices, 16, false);
    pod.thinInstanceRegisterAttribute('color', 4);
    pod.thinInstanceSetBuffer('color', this.podColors, 4, false);
    pod.alwaysSelectAsActiveMesh = true;
    pod.thinInstanceCount = 0;
    this.podMesh = pod;
    if (cast) cast(pod);

    // Volley warning beam (flat plane) + muzzle marker cube.
    const beam = new Mesh('entity-warning-beam', scene);
    CreatePlaneVertexData({ width: 1, height: 1 }).applyToMesh(beam);
    const beamMat = new StandardMaterial('entity-warning-beam', scene);
    beamMat.emissiveColor.fromHexString(WARNING_BEAM_COLOR);
    beamMat.disableLighting = true;
    beamMat.alpha = 0.58;
    beamMat.backFaceCulling = false;
    beam.material = beamMat;
    beam.isVisible = true;
    beam.isPickable = false;
    beam.renderingGroupId = 2;
    beam.thinInstanceSetBuffer('matrix', this.beamMatrices, 16, false);
    beam.alwaysSelectAsActiveMesh = true;
    beam.thinInstanceCount = 0;
    this.beamMesh = beam;

    const marker = new Mesh('entity-warning-marker', scene);
    createRoundedBoxVertexData(0.33, 0.33, 0.33, 0.16, 2).applyToMesh(marker);
    const markerMat = new StandardMaterial('entity-warning-marker', scene);
    markerMat.emissiveColor.fromHexString(WARNING_MARKER_COLOR);
    markerMat.disableLighting = true;
    marker.material = markerMat;
    marker.isVisible = true;
    marker.isPickable = false;
    marker.thinInstanceSetBuffer('matrix', this.markerMatrices, 16, false);
    marker.alwaysSelectAsActiveMesh = true;
    marker.thinInstanceCount = 0;
    this.markerMesh = marker;

    // Wreck polygon pools (per-tier prisms matching live polygons 1:1).
    // Tank & boss wrecks reuse the full 7-part tankParts + podMesh pools
    // directly in sync() so a rammed tank/boss tumbles with its own full
    // model (hull + tracks + wheels + turret + barrel + boss pods).
    for (let tier = 1; tier <= 4; tier++) {
      const m = new Mesh(`wreck-polygon-${tier}`, scene);
      polygonTierVertexData(tier).applyToMesh(m);
      m.material = paint(`wreck-polygon-${tier}`, scene, POLYGON_TIER_COLORS[tier - 1], 0.8, 0.1);
      m.isVisible = true;
      m.receiveShadows = true;
      m.isPickable = false;
      const matrices = new Float32Array(WRECK_MAX * 16);
      m.thinInstanceSetBuffer('matrix', matrices, 16, false);
      m.alwaysSelectAsActiveMesh = true;
      m.thinInstanceCount = 0;
      this.wreckPolygonMeshes.push(m);
      this.wreckPolygonMatrices.push(matrices);
    }
  }

  private acquireHp(entityId: string): HpSlot | null {
    const existing = this.hpByEntity.get(entityId);
    if (existing) return existing;
    if (this.hpSlots.length >= 32) return null;
    const root = new TransformNode('entity-hp-root', this.scene);
    const track = this.kit.hpBarTrack.clone('entity-hp-track', root) as Mesh;
    track.material = this.kit.materials.hpTrack;
    track.scaling.set(HP_BAR_WIDTH, HP_BAR_TRACK_HEIGHT, 1);
    root.billboardMode = Mesh.BILLBOARDMODE_ALL;
    track.alphaIndex = 0;
    track.isPickable = false;
    track.renderingGroupId = 3;
    const fillMat = new StandardMaterial('entity-hp-fill', this.scene);
    fillMat.disableLighting = true;
    fillMat.alpha = HP_BAR_OPACITY;
    fillMat.backFaceCulling = false;
    const fill = this.kit.hpBarFill.clone('entity-hp-fill', root) as Mesh;
    fill.material = fillMat;
    fill.scaling.set(HP_BAR_WIDTH, HP_BAR_FILL_HEIGHT, 1);
    fill.alphaIndex = 1;
    fill.isPickable = false;
    fill.renderingGroupId = 3;
    const slot: HpSlot = { root, track, fill, fillMat, entityId, lastColor: '' };
    this.hpSlots.push(slot);
    this.hpByEntity.set(entityId, slot);
    return slot;
  }

  sync(
    entities: readonly EntityRenderState[],
    wrecks: readonly SimWreck[],
    cameraPos: { x: number; z: number },
    elapsedTime: number,
  ): void {
    if (this.disposed) return;
    const spin = elapsedTime * 0.5;
    const tankCount = { n: 0 };
    const polyCounts = [0, 0, 0, 0, 0];
    let podCount = 0;
    let beamCount = 0;
    const activeHp = this.activeHp;
    activeHp.clear();
    const turretGroupM = this.turretGroupM;
    const squashM = this.squashM;
    const boreLocalM = this.boreLocalM;
    const turretChain = this.turretChainM;
    const chain = this.chainM;

    for (const e of entities) {
      if (!e.alive) continue;
      const distSq = distSqToCameraFocus(e.x, e.z, cameraPos.x, cameraPos.z, CAMERA_X_OFFSET, CAMERA_Z_OFFSET);
      const lod = classifyRenderLod(distSq, e.alive);
      if (lod === 'culled') continue;
      const scale = Math.max(0.2, Number.isFinite(e.scale) ? e.scale : 1);

      if (e.kind === 'polygon') {
        const tier = Math.max(1, Math.min(4, Math.floor(e.level) || 1));
        if (polyCounts[tier] >= ENTITY_MAX) continue;
        const slot = polyCounts[tier]++;
        Quaternion.RotationAxisToRef(_AXIS_Y, spin + e.hullYaw, _q);
        _v2.setAll(scale);
        _v.set(e.x, e.y + polygonTierY(tier) * scale, e.z);
        Matrix.ComposeToRef(_v2, _q, _v, _m);
        _m.copyToArray(this.polygonMatrices[tier - 1], slot * 16);
      } else {
        if (tankCount.n >= ENTITY_MAX) continue;
        const idx = tankCount.n++;
        const colorHex = e.entityId === 'boss-siege' ? BOSS_SIEGE_COLOR
          : e.kind === 'boss' ? BOSS_COLOR
          : e.kind === 'ai' ? AI_COLOR
          : POLYGON_FALLBACK_COLOR;
        const hullYawLocal = e.hullYaw - Math.PI;
        const turretYawLocal = angleDelta(e.hullYaw, e.turretYaw);
        const y = e.y;
        Quaternion.RotationAxisToRef(_AXIS_Y, hullYawLocal, _q);
        _v2.setAll(scale);
        _v.set(e.x, y, e.z);
        Matrix.ComposeToRef(_v2, _q, _v, _m);

        const write = (partIdx: number, local: Matrix | null) => {
          const part = this.tankParts[partIdx];
          if (local) { local.multiplyToRef(_m, _m2); _m2.copyToArray(part.matrices, idx * 16); }
          else _m.copyToArray(part.matrices, idx * 16);
        };
        write(0, null); write(1, null); write(2, null); write(3, null);

        Quaternion.RotationAxisToRef(_AXIS_Y, turretYawLocal, _q);
        Matrix.ComposeToRef(_ONE, _q, _ZERO, turretChain);
        turretChain.multiplyToRef(turretGroupM, turretChain);
        squashM.multiplyToRef(turretChain, turretChain);
        write(4, turretChain);
        write(5, turretChain);
        boreLocalM.multiplyToRef(turretChain, chain);
        write(6, chain);

        _color.fromHexString(colorHex);
        for (const pi of [0, 4, 5]) {
          const part = this.tankParts[pi];
          if (part.colors) {
            part.colors[idx * 4] = _color.r;
            part.colors[idx * 4 + 1] = _color.g;
            part.colors[idx * 4 + 2] = _color.b;
            part.colors[idx * 4 + 3] = 1;
          }
        }

        // Boss side-armor pods (boss + boss-siege only, as in Entities.tsx).
        if (e.kind === 'boss') {
          const podLen = e.entityId === 'boss-siege' ? 2.3 : 1.25;
          const podHex = e.entityId === 'boss-siege' ? BOSS_SIEGE_POD_COLOR : BOSS_POD_COLOR;
          _color.fromHexString(podHex);
          for (const side of [-1, 1]) {
            if (podCount >= ENTITY_MAX * 2) break;
            // Pod local: x offset ±1.07, y 0.48, z 0.15, z-scale = podLen.
            Matrix.ComposeToRef(
              new Vector3(1, 1, podLen),
              Quaternion.Identity(),
              new Vector3(side * 1.07, 0.48, 0.15),
              _m2,
            );
            _m2.multiplyToRef(_m, _m2);
            _m2.copyToArray(this.podMatrices, podCount * 16);
            this.podColors[podCount * 4] = _color.r;
            this.podColors[podCount * 4 + 1] = _color.g;
            this.podColors[podCount * 4 + 2] = _color.b;
            this.podColors[podCount * 4 + 3] = 1;
            podCount++;
          }
        }

        // Telegraph volley warning while locked & stationary (near only).
        if (e.alive && e.speed < 0.05 && lod === 'near' && beamCount < ENTITY_MAX) {
          const pulse = 1 + 0.2 * Math.sin(elapsedTime * 28);
          Quaternion.RotationYawPitchRollToRef(e.turretYaw, -Math.PI / 2, 0, _q);
          _v2.set(0.09 * scale * pulse, 6 * scale, 1);
          _v.set(e.x, 0.07 * scale, e.z);
          // Beam plane lies flat pointing -Z in turret space: offset the
          // centre 5.3*scale ahead along the turret forward.
          const fx = Math.sin(e.turretYaw); const fz = Math.cos(e.turretYaw);
          _v.x = e.x + fx * 5.3 * scale;
          _v.z = e.z + fz * 5.3 * scale;
          Matrix.ComposeToRef(_v2, _q, _v, _m2);
          _m2.copyToArray(this.beamMatrices, beamCount * 16);
          // Muzzle marker cube at 2.35 ahead, y 0.5.
          _v.set(e.x + fx * 2.35 * scale, 0.5 * scale, e.z + fz * 2.35 * scale);
          _v2.setAll(scale);
          Matrix.ComposeToRef(_v2, _q, _v, _m2);
          _m2.copyToArray(this.markerMatrices, beamCount * 16);
          beamCount++;
        }
      }

      // HP bars for near/detail only (pooled slots).
      if (lod === 'near' || lod === 'detail') {
        const slot = this.acquireHp(e.entityId);
        if (slot) {
          activeHp.add(e.entityId);
          if (e.kind === 'polygon') {
            slot.root.position.set(e.x, e.y + (polygonTierY(e.level) + 1.5) * scale, e.z);
          } else {
            // Tank HP bar sits (0.34 + HP_BAR_Y_OFFSET) above the pose:
            // the TankModel bar is at HP_BAR_Y_OFFSET inside the hull.
            slot.root.position.set(e.x, e.y + 0.34 * scale + 1.73 * scale, e.z);
          }
          const viewW = e.kind === 'polygon' ? HP_BAR_WIDTH * 2 * scale : HP_BAR_WIDTH * scale;
          const view = hpBarView(e.hp, e.maxHp, true);
          const show = view.visible && e.alive;
          slot.track.isVisible = show;
          slot.fill.isVisible = show;
          if (show) {
            slot.track.scaling.set(viewW, HP_BAR_TRACK_HEIGHT * Math.max(1, scale), 1);
            slot.fill.scaling.set(viewW * view.fraction, HP_BAR_FILL_HEIGHT * Math.max(1, scale), 1);
            slot.fill.position.x = -(viewW * (1 - view.fraction)) / 2;
            if (slot.lastColor !== view.color) {
              slot.lastColor = view.color;
              slot.fillMat.emissiveColor.fromHexString(view.color);
            }
          }
        }
      }
    }

    for (let i = this.hpSlots.length - 1; i >= 0; i--) {
      const slot = this.hpSlots[i];
      if (!activeHp.has(slot.entityId)) {
        this.hpByEntity.delete(slot.entityId);
        slot.fillMat.dispose();
        slot.track.dispose(false, false);
        slot.fill.dispose(false, false);
        slot.root.dispose();
        this.hpSlots.splice(i, 1);
      }
    }

    // Append tumbling wrecks BEFORE flushing tankParts / podMesh so every
    // rammed tank/boss/polygon tumbles using its own complete 3D model.
    const wreckPolyCounts = [0, 0, 0, 0, 0];
    for (const w of wrecks) {
      const t = Math.min(0.52, Math.max(0, elapsedTime - w.start));
      if (elapsedTime - w.start >= 0.52) continue; // airburst elsewhere
      const x = w.x + t * w.vx;
      const z = w.z + t * w.vz;
      const y = 0.45 + 9.5 * t - 10.5 * t * t;
      const scale = Math.max(0.01, Number.isFinite(w.scale) ? w.scale : 1);
      Quaternion.RotationAxisToRef(_AXIS_X, t * 3.8, _q);
      const qy = Quaternion.RotationAxis(_AXIS_Y, w.yaw + Math.PI + t * 2.1);
      qy.multiplyToRef(_q, _q);
      const qz = Quaternion.RotationAxis(_AXIS_Z, t * 2.8);
      qz.multiplyToRef(_q, _q);
      _v2.setAll(scale);
      _v.set(x, y, z);
      Matrix.ComposeToRef(_v2, _q, _v, _m);

      if (w.kind === 'polygon') {
        const tier = Math.max(1, Math.min(4, Math.floor(w.polygonLevel ?? 1) || 1));
        if (wreckPolyCounts[tier] >= WRECK_MAX) continue;
        const slot = wreckPolyCounts[tier]++;
        _m.copyToArray(this.wreckPolygonMatrices[tier - 1], slot * 16);
      } else {
        if (tankCount.n >= ENTITY_MAX) continue;
        const idx = tankCount.n++;
        const write = (partIdx: number, local: Matrix | null) => {
          const part = this.tankParts[partIdx];
          if (local) { local.multiplyToRef(_m, _m2); _m2.copyToArray(part.matrices, idx * 16); }
          else _m.copyToArray(part.matrices, idx * 16);
        };
        write(0, null); write(1, null); write(2, null); write(3, null);

        const turretYawLocal = angleDelta(w.yaw, w.turretYaw ?? w.yaw);
        Quaternion.RotationAxisToRef(_AXIS_Y, turretYawLocal, _q);
        Matrix.ComposeToRef(_ONE, _q, _ZERO, turretChain);
        turretChain.multiplyToRef(turretGroupM, turretChain);
        squashM.multiplyToRef(turretChain, turretChain);
        write(4, turretChain);
        write(5, turretChain);
        boreLocalM.multiplyToRef(turretChain, chain);
        write(6, chain);

        const hex = typeof w.color === 'string' && w.color.length > 0 ? w.color : '#888888';
        _color.fromHexString(hex);
        for (const pi of [0, 4, 5]) {
          const part = this.tankParts[pi];
          if (part.colors) {
            part.colors[idx * 4] = _color.r;
            part.colors[idx * 4 + 1] = _color.g;
            part.colors[idx * 4 + 2] = _color.b;
            part.colors[idx * 4 + 3] = 1;
          }
        }

        if (w.bossVariant) {
          const podLen = w.bossVariant === 'boss-siege' ? 2.3 : 1.25;
          const podHex = w.bossVariant === 'boss-siege' ? BOSS_SIEGE_POD_COLOR : BOSS_POD_COLOR;
          _color.fromHexString(podHex);
          for (const side of [-1, 1]) {
            if (podCount >= ENTITY_MAX * 2) break;
            Matrix.ComposeToRef(
              new Vector3(1, 1, podLen),
              Quaternion.Identity(),
              new Vector3(side * 1.07, 0.48, 0.15),
              _m2,
            );
            _m2.multiplyToRef(_m, _m2);
            _m2.copyToArray(this.podMatrices, podCount * 16);
            this.podColors[podCount * 4] = _color.r;
            this.podColors[podCount * 4 + 1] = _color.g;
            this.podColors[podCount * 4 + 2] = _color.b;
            this.podColors[podCount * 4 + 3] = 1;
            podCount++;
          }
        }
      }
    }

    for (let tier = 1; tier <= 4; tier++) {
      const mesh = this.polygonMeshes[tier - 1];
      mesh.isVisible = polyCounts[tier] > 0;
      mesh.thinInstanceCount = polyCounts[tier];
      if (polyCounts[tier] > 0) mesh.thinInstanceBufferUpdated('matrix');
    }
    for (let tier = 1; tier <= 4; tier++) {
      const mesh = this.wreckPolygonMeshes[tier - 1];
      mesh.isVisible = wreckPolyCounts[tier] > 0;
      mesh.thinInstanceCount = wreckPolyCounts[tier];
      if (wreckPolyCounts[tier] > 0) mesh.thinInstanceBufferUpdated('matrix');
    }
    for (const part of this.tankParts) {
      part.mesh.isVisible = tankCount.n > 0;
      part.mesh.thinInstanceCount = tankCount.n;
      if (tankCount.n > 0) {
        part.mesh.thinInstanceBufferUpdated('matrix');
        if (part.colors) part.mesh.thinInstanceBufferUpdated('color');
      }
    }
    this.podMesh.isVisible = podCount > 0;
    this.podMesh.thinInstanceCount = podCount;
    if (podCount > 0) {
      this.podMesh.thinInstanceBufferUpdated('matrix');
      this.podMesh.thinInstanceBufferUpdated('color');
    }
    this.beamMesh.isVisible = beamCount > 0;
    this.beamMesh.thinInstanceCount = beamCount;
    this.markerMesh.isVisible = beamCount > 0;
    this.markerMesh.thinInstanceCount = beamCount;
    if (beamCount > 0) {
      this.beamMesh.thinInstanceBufferUpdated('matrix');
      this.markerMesh.thinInstanceBufferUpdated('matrix');
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const m of this.polygonMeshes) m.dispose(false, false);
    for (const mat of this.polygonMats) mat.dispose();
    for (const part of this.tankParts) part.mesh.dispose(false, false);
    this.podMesh.dispose(false, false);
    this.beamMesh.dispose(false, false);
    this.markerMesh.dispose(false, false);
    for (const m of this.wreckPolygonMeshes) m.dispose(false, false);
    for (const slot of this.hpSlots) {
      slot.fillMat.dispose();
      slot.track.dispose(false, false);
      slot.fill.dispose(false, false);
      slot.root.dispose();
    }
    this.hpSlots.length = 0;
    this.hpByEntity.clear();
    if (this.ownsKit) this.kit.dispose();
  }
}
