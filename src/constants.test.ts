import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CELL, getChunksAround, getChunkWalls } from './lib/maze';
import { InfiniteGridHelper } from './helpers/InfiniteGridHelper';
import { pooledRoundedBoxGeometry, pooledCylinderGeometry, pooledSphereGeometry, pooledPlaneGeometry, pooledRingGeometry, pooledStandardMaterial, pooledBasicMaterial, pooledWallSlabGeometry, pooledTrackLoopGeometry } from './helpers/pooledGeometry';
import {
  BURST_DEFAULT_COLOR,
  BURST_TANK_COLOR,
  BURST_WALL_COLOR,
  WALL_COLOR,
  WALL_CORNER_RADIUS,
  TANK_HULL_COLOR,
  AMBER_COLOR,
  STATUS_ERROR_COLOR,
  STATUS_ERROR_TEXT_COLOR,
  STATUS_OK_COLOR,
  SCENE_CLEAR_COLOR,
  HUD_PILL_BACKGROUND_COLOR,
  HUD_PILL_BORDER_COLOR,
  HUD_PILL_BOX_SHADOW,
  HUD_HINT_BACKGROUND_COLOR,
  TOUCH_STICK_BACKGROUND_ACTIVE_COLOR,
  TOUCH_STICK_BACKGROUND_IDLE_COLOR,
  TOUCH_STICK_BORDER_COLOR,
  TOUCH_STICK_BOX_SHADOW,
  TOUCH_STICK_KNOB_BACKGROUND_COLOR,
  TOUCH_STICK_KNOB_BORDER_COLOR,
  TOUCH_STICK_LABEL_TEXT_SHADOW,
  FIRE_BUTTON_BACKGROUND_COLOR,
  FIRE_BUTTON_BORDER_COLOR,
  FIRE_BUTTON_BOX_SHADOW,
  BARREL_EMBED_DEPTH,
  WHEEL_HUB_PROTRUSION,
  TREAD_CENTER_INSET,
  TURRET_WIDTH_FACTOR,
  TURRET_DEPTH_FACTOR,
  TANK_COLLIDER_HALF_WIDTH_PAD,
  TANK_BODY_MASS,
  TANK_LINEAR_DAMPING,
  TANK_ANGULAR_DAMPING,
  DUMMY_TURRET_SWEEP_SPEED,
  DUMMY_TURRET_SWEEP_AMPLITUDE,
  DEAD_TANK_PARK_Y,
  SPAWN_POSITION,
  TREAD_Y_DROP,
  BARREL_Z_OFFSET,
  TURRET_RADIUS,
  BARREL_LENGTH,
  TANK_GROUND_Y,
  BODY_WIDTH,
  TREAD_THICKNESS,
  MINIMAP_BLIP_STROKE_COLOR,
  MINIMAP_BOX_SHADOW,
  HUD_PILL_TEXT_COLOR,
  HUD_HP_TRACK_COLOR,
  HUD_RELOAD_TRACK_COLOR,
  HUD_HINT_TEXT_COLOR,
  TOUCH_STICK_LABEL_COLOR,
  FIRE_BUTTON_TEXT_COLOR,
  ACCENT_COLOR,
  ACCENT_HOVER_COLOR,
  ACCENT_FOCUS_RING_COLOR,
  ENTRY_BACKGROUND_COLOR,
  ENTRY_BOX_SHADOW,
  ENTRY_TITLE_COLOR,
  ENTRY_TEXT_COLOR,
  ENTRY_INPUT_BORDER_COLOR,
  GENERIC_BUTTON_BACKGROUND_COLOR,
  GENERIC_BUTTON_TEXT_COLOR,
  SHELL_COLOR,
  SHELL_EMISSIVE_COLOR,
  BARREL_COLOR,
  MUZZLE_BORE_COLOR,
  TREAD_MARK_COLOR,
  WHEEL_ZS,
  WHEEL_PITCH,
  WALL_CAP_CURVE_SEGMENTS,
  WALL_BEVEL_SIZE,
  WALL_BEVEL_SEGMENTS,
  TURRET_DOME_FACTOR,
  TURRET_DOME_SQUASH,
  TURRET_DOME_Y_OFFSET,
  TURRET_DOME_THETA_FACTOR,
  TURRET_HATCH_RADIUS, TURRET_HATCH_THICKNESS, TURRET_HATCH_COLOR, TURRET_HATCH_X_OFFSET, TURRET_HATCH_Z_OFFSET, TURRET_HATCH_Y_OFFSET,
  MANTLET_RADIUS, MANTLET_LENGTH, MANTLET_Z_OFFSET, MANTLET_SEGMENTS,
  wallCornerRadius,
  wallGeometryBucketKey,
  CAMERA_X_OFFSET,
  CAMERA_Y_OFFSET,
  CAMERA_Z_OFFSET,
  BASE_CAMERA_OFFSET,
  CAMERA_DESIGN_ASPECT,
  CAMERA_MIN_HORIZONTAL_SPAN,
  CAMERA_PORTRAIT_MAX_PULLBACK,
  cameraPullbackForAspect,
  cameraOffsetForAspect,
  TANK_FRAMING_HEIGHT,
  tankFrameFraction,
  cameraViewMetrics,
  cameraViewHalfExtents,
  cameraPanBasis,
  isTouchLayoutEnabled,
  touchLayoutSignature,
  isShortLandscapePhone,
  touchLayoutCss,
  scoreboardVisibleRows,
  TOUCH_FLOAT_ZONE_PX,
  TOUCH_FLOAT_ZONE_LANDSCAPE_PX,
  TOUCH_STICK_BASE_PX,
  TOUCH_STICK_TRAVEL_PX,
  TOUCH_KNOB_PX,
  TOUCH_FIRE_BUTTON_PX,
  TOUCH_STICK_BASE_PX_LANDSCAPE,
  TOUCH_STICK_TRAVEL_PX_LANDSCAPE,
  floatingStickMinOriginY,
  clampFloatingStickOrigin,
  floatingStickDeflectionPx,
  touchAimDirection,
  decideTurretAim,
  screenRelativeDriveAxes,
  TOUCH_TURRET_ROTATE_SPEED,
  TURRET_ROTATE_SPEED,
  SCREEN_RELATIVE_TURN_GAIN,
  touchStickVector,
  touchFireHeld,
  touchFiring,
  keysAreStuck,
  GRID_MINOR_SIZE,
  GRID_MAJOR_SIZE,
  TREAD_COLOR,
  WHEEL_COLOR,
  WHEEL_HUB_COLOR,
  WHEEL_HUB_RADIUS,
  WHEEL_HUB_THICKNESS,
  WHEEL_BOLT_COLOR,
  WHEEL_BOLT_RADIUS,
  WHEEL_BOLT_THICKNESS,
  WHEEL_BOLT_OFFSET,
  WHEEL_RADIUS,
  WHEEL_CORNER_RADIUS, WHEEL_CORNER_RADIUS_FACTOR, WHEEL_CORNER_SPIN_PER_SPEED, TRACK_BAND_WIDTH, TRACK_BAND_THICKNESS, TRACK_PANEL_RADIUS, wheelSpinPerSpeedForIndex, wheelRadiusForIndex, WHEEL_CORNER_HUB_RADIUS, WHEEL_CORNER_BOLT_OFFSET,
  WHEEL_THICKNESS,
  WHEEL_X_OFFSET,
  TREAD_HEIGHT,
  TREAD_LENGTH,
  GRID_COLOR,
  GRID_FADE_DISTANCE,
  SUN_OFFSET,
  SUN_INITIAL_POSITION,
  SUN_LIGHT_INTENSITY,
  AMBIENT_LIGHT_INTENSITY,
  SUN_SHADOW_MAP_SIZE,
  SUN_SHADOW_BIAS,
  SUN_SHADOW_RADIUS,
  SUN_HEIGHT,
  SUN_HORIZONTAL_MAGNITUDE,
  SUN_SHADOW_SCREEN_RIGHT,
  SUN_SHADOW_SCREEN_DOWN,
  sunHorizontalForCamera,
  ENVIRONMENT_BLUR,
  HEMISPHERE_SKY_COLOR, HEMISPHERE_GROUND_COLOR, HEMISPHERE_LIGHT_INTENSITY,
  PHYSICS_GROUND_HALF_THICKNESS,
  PHYSICS_GROUND_Y,
  RAYCAST_PLANE_Y,
  GRID_HELPER_Y,
  SUN_SHADOW_HALF_EXTENT,
  SHADOW_HEARTBEAT_SECONDS, SHADOW_JUICE_AMP, SHADOW_MOTION_EPSILON, SHADOW_MIN_INTERVAL_SECONDS, shadowRefreshDue,
  SUN_SHADOW_MAX_ASPECT,
  sunShadowHalfExtentForAspect,
  SUN_SHADOW_FAR,
  SUN_SNAP,
  sunRigForTarget,
  dampingFactor,
  IMPACT_SPHERE_BASE_OPACITY, IMPACT_RING_BASE_OPACITY, IMPACT_SPHERE_RADIUS,
  IMPACT_SPHERE_WIDTH_SEGMENTS, IMPACT_SPHERE_HEIGHT_SEGMENTS, IMPACT_RING_INNER_RADIUS,
  IMPACT_RING_OUTER_RADIUS, IMPACT_RING_SEGMENTS, IMPACT_SPHERE_MIN_SCALE,
  SHELL_HIT_RADIUS, SHELL_RADIUS, SHELL_SPHERE_WIDTH_SEGMENTS, SHELL_SPHERE_HEIGHT_SEGMENTS,
  SHELL_EMISSIVE_INTENSITY, SHELL_ROUGHNESS, WALL_METALNESS, WALL_ROUGHNESS, WALL_ENVMAP_INTENSITY, WALL_SMOOTHNESS,
  HULL_METALNESS, HULL_ROUGHNESS, HULL_ENVMAP_INTENSITY, TREAD_METALNESS, TREAD_ROUGHNESS, TREAD_EDGE_RADIUS, TREAD_SMOOTHNESS,
  WHEEL_SEGMENTS, WHEEL_METALNESS, WHEEL_ROUGHNESS, WHEEL_HUB_SEGMENTS, WHEEL_HUB_METALNESS, WHEEL_HUB_ROUGHNESS,
  TURRET_EDGE_RADIUS, TURRET_SMOOTHNESS, TURRET_METALNESS, TURRET_ROUGHNESS, TURRET_ENVMAP_INTENSITY, BODY_HEIGHT, BODY_EDGE_RADIUS, TURRET_HEIGHT, BODY_DEPTH, BARREL_RADIUS, WALL_PRESENTATION_HEIGHT, WALL_PRESENTATION_THICKNESS, wallPresentationSize, WALL_PRESENTATION_SEGMENT_LENGTH, WALL_PRESENTATION_SEGMENT_GAP, wallPresentationSegmentLengths, CANVAS_DPR, CANVAS_DPR_MAX, ADAPTIVE_DPR_FLOOR, ADAPTIVE_DPR_LOWER_FPS, ADAPTIVE_DPR_UPPER_FPS, ADAPTIVE_DPR_FLIPFLOPS, adaptiveDprBounds, steppedAdaptiveDpr, WHEEL_OR_HUB_CASTS_SHADOW, TURRET_VISUAL_SCALE_Y,
  BARREL_END_RADIUS_FACTOR, BARREL_SEGMENTS, BARREL_METALNESS, BARREL_ROUGHNESS, BARREL_Y_OFFSET,
  springStep, springStepInto, springKick, springKickInto, hullAccelFromVelocity, hullAccelInto, springTargets, springTargetsInto, SPRING_STIFFNESS, SPRING_DAMPING_ZETA, SPRING_PITCH_PER_ACCEL, RECOIL_STIFFNESS, RECOIL_DAMPING_ZETA, RECOIL_KICK_VELOCITY, IMPACT_SQUASH_STIFFNESS, IMPACT_SQUASH_DAMPING_ZETA, IMPACT_SQUASH_KICK_VELOCITY, IMPACT_SQUASH_MAX, WHEEL_SPIN_PER_SPEED, WHEEL_TRACK_HALF_WIDTH, wheelTrackSpeeds, wheelTrackAngleStep, SPRING_PITCH_MAX, SPRING_ROLL_MAX, SPRING_BOB_MAX, headingBlockedDistance, spawnClearHeading, hullYawQuaternion, hullYawFromQuaternion, SPAWN_HEADING_PREFERRED_YAW, SPAWN_HEADING_CLEARANCE, INITIAL_SPAWN_HULL_YAW,
  MUZZLE_BORE_RADIUS_FACTOR, MUZZLE_BORE_THICKNESS, MUZZLE_BORE_SEGMENTS, MUZZLE_BORE_INSET,
  MUZZLE_RIM_COLOR, MUZZLE_RIM_RADIUS_FACTOR, MUZZLE_RIM_THICKNESS, MUZZLE_RIM_SEGMENTS,
  STATE_PUBLISH_INTERVAL_MS, STATE_IDLE_PUBLISH_INTERVAL_MS,
  REMOTE_PRUNE_INTERVAL_MS,
  RESPAWN_TICK_INTERVAL_MS,
  MAZE_STREAM_CHECK_INTERVAL_MS,
  NAME_TAG_MOVING_SPEED_UPS,
  HP_BAR_WIDTH,
  HP_BAR_FILL_HEIGHT,
  HP_BAR_TRACK_HEIGHT,
  HP_BAR_Y_OFFSET,
  HP_BAR_AMBER_BELOW,
  HP_BAR_RED_BELOW,
  HP_BAR_HEALTHY_COLOR,
  HP_BAR_MID_COLOR,
  HP_BAR_LOW_COLOR,
  HP_BAR_OPACITY,
  HP_BAR_SHIELD_COLOR,
  hpBarView,
  NAME_TAG_SPEED_EMA_RATE,
  nameTagSpeedEmaStep,
  POSITION_SMOOTH_RATE,
  LOOK_AT_SMOOTH_RATE,
  POSITION_LERP_FACTOR_AT_60FPS,
  LOOK_AT_LERP_FACTOR_AT_60FPS,
  IMPACT_BURST_LIFE_SECONDS,
  IMPACT_BURST_MAX,
  pruneBursts,
  burstVisual,
  TREAD_MARK_LIFE_SECONDS,
  TREAD_FADE_START_FRACTION,
  TREAD_MARK_MAX,
  TREAD_MARK_OPACITY,
  TREAD_MARK_SPACING,
  TREAD_MARK_LENGTH,
  pruneTreads,
  treadOpacity,
  treadPairPositions,
  treadStripQuaternion,
  treadAlphaStep,
  burstAlphaStep,
  shouldDropTread,
  MINIMAP_CANVAS_SCALE,
  MINIMAP_SIZE_PX,
  MINIMAP_VIEW_RANGE_RADIUS,
  MINIMAP_PLAYER_DOT_COLOR,
  PLAYER_COLORS,
  MINIMAP_PLAYER_DOT_SIZE_PX,
  MINIMAP_WALL_DOT_COLOR,
  MINIMAP_WALL_DOT_MIN_SIZE_PX,
  MINIMAP_BACKGROUND_COLOR,
  MINIMAP_BORDER_COLOR,
  MINIMAP_RING_COLOR,
  MINIMAP_HEADING_COLOR,
  MINIMAP_DEAD_BLIP_COLOR,
  minimapBackingSizePx,
  minimapPoint,
  HIT_NOTICE_LIFE_SECONDS,
  HIT_NOTICE_FADE_SECONDS,
  RESPAWN_DELAY,
  noticeLifeSeconds,
  noticeOpacity,
  noticeOpacityAt,
  noticeFadeStepMs,
  NOTICE_FADE_STEP_MS,
  KILL_FEED_LIFE_SECONDS,
  KILL_FEED_FADE_SECONDS,
  KILL_FEED_MAX,
  pushKillFeedEntry,
  pruneKillFeed,
  killFeedOpacity,
  killFeedNextWakeMs,
  type KillFeedEntry,
  isNoticeExpired,
  noticeAgeSeconds,
  nowSeconds,
  nowMs,
  NAME_TAG_FADE_SECONDS,
  NAME_TAG_WIDTH,
  NAME_TAG_Y_OFFSET,
  NAME_TAG_HEIGHT,
  NAME_TAG_CANVAS_WIDTH,
  NAME_TAG_CANVAS_HEIGHT,
  NAME_TAG_FONT_PX,
  NAME_TAG_FONT_WEIGHT,
  NAME_TAG_TEXT_COLOR,
  NAME_TAG_HALO_LINE_WIDTH_PX,
  NAME_TAG_MAX_OPACITY,
  NAME_TAG_MAX_TEXT_WIDTH_FRACTION,
  fitNameTagFontPx,
  DESKTOP_P2P_TOP_PX,
  nameTagOpacity,
  nameTagOpacityAt,
  NAME_TAG_MOVING_OPACITY,
  nameTagSpriteOpacity,
  DESTROYED_FADE_SECONDS,
  destroyedScale,
  destroyedScaleAt,
  ipfsHudSummary,
  cooldownLeftAt, cooldownNextWakeMs, reloadFraction, COOLDOWN_UI_STEP_MS,
  FIRE_COOLDOWN,
  joinStageFor, joinDiagnostics, shortPeerId, shouldRefreshJoinDiagnostics,
  JOIN_DEADLINE_MS, JOIN_DIAGNOSTICS_REFRESH_MS, JOIN_STAGE_ORDER, JOIN_PEER_GRACE_MS,
  p2pHudLabel, p2pHudState,
  sandboxWalls, sandboxCrackLevel, sandboxGunDamage, sandboxWallHitsToBreak,
  sandboxDamageWall, sandboxBuyUpgrade, SANDBOX_PEN_HALF, SANDBOX_WALL_HP,
  SANDBOX_TARGETS, SANDBOX_POINTS_PER_TARGET_KILL, sandboxTargetInPen,
  SANDBOX_POINTS_PER_KILL, SANDBOX_POINTS_PER_WALL_HIT, SANDBOX_POINTS_PER_WALL_BREAK,
  SANDBOX_DAMAGE_UPGRADE_COST, SANDBOX_HEAVY_UPGRADE_COST, SANDBOX_WALL_DAMAGE_PER_HIT,
} from './constants';

describe('sunRigForTarget (infinite-world studio shadows)', () => {
  it('keeps the reference sun direction and snaps the rig to the snap grid', () => {
    const rig = sunRigForTarget(3.4, -7.6);
    expect(rig.targetPosition).toEqual([3, 0, -8]);
    expect(rig.lightPosition).toEqual([3 + SUN_OFFSET[0], SUN_OFFSET[1], -8 + SUN_OFFSET[2]]);
  });

  it('moves with the tank instead of staying pinned to the origin', () => {
    const near = sunRigForTarget(0, 0);
    const far = sunRigForTarget(500, -300);
    expect(near.targetPosition).toEqual([0, 0, 0]);
    expect(far.targetPosition).toEqual([500, 0, -300]);
    // (toBeCloseTo: SUN_OFFSET is now a derived float — far.x + offset loses
    // the last ulp at x=500; the rig delta is exact to 12 decimals.)
    expect(far.lightPosition[0] - far.targetPosition[0]).toBeCloseTo(SUN_OFFSET[0], 12);
    expect(far.lightPosition[2] - far.targetPosition[2]).toBeCloseTo(SUN_OFFSET[2], 12);
    // light stays well above the arena so the shadow camera looks down at it
    expect(far.lightPosition[1]).toBeGreaterThan(0);
  });

  it('does not move between frames until the tank crosses a snap cell', () => {
    expect(sunRigForTarget(10.2, 10.2)).toEqual(sunRigForTarget(10.49, 10.49));
    expect(sunRigForTarget(10.2, 10.2)).not.toEqual(sunRigForTarget(10.6, 10.2));
  });

  it('shadow box covers the pulled-back 45° diagonal play view with room for mouse pan', () => {
    // (19,16,19) @ FOV 38 => ~21.6u vertical span at the tank (~31°
    // elevation, #29953721): ground footprint half-extents ~19.2u horizontal /
    // ~21.0u vertical at 16:9. The ±extent box must exceed both plus
    // pan margin (and the old fixed ±15u origin box).
    expect(SUN_SHADOW_HALF_EXTENT).toBeGreaterThan(15);
    expect(SUN_SHADOW_FAR).toBeGreaterThan(
      Math.hypot(SUN_OFFSET[0], SUN_OFFSET[1], SUN_OFFSET[2]) + SUN_SHADOW_HALF_EXTENT,
    );
    expect(SUN_SNAP).toBeGreaterThan(0);
    const { horizontal, groundVertical } = cameraViewHalfExtents();
    expect(SUN_SHADOW_HALF_EXTENT).toBeGreaterThan(horizontal + 5);
    expect(SUN_SHADOW_HALF_EXTENT).toBeGreaterThan(groundVertical + 5);
    // QA @4157c6b residual: the static ±30u box clipped shadows on
    // ultrawide frames (32:9 horizontal half-extent ≈38.7u). The
    // aspect-aware extent must cover every aspect up to the 32:9 cap
    // (+ pan margin), never shrink below the design box, and stop
    // growing past the cap.
    expect(SUN_SHADOW_MAX_ASPECT).toBeCloseTo(32 / 9);
    for (const aspect of [16 / 9, 21 / 9, 32 / 9]) {
      const { horizontal: h, groundVertical: v } = cameraViewHalfExtents(aspect);
      const extent = sunShadowHalfExtentForAspect(aspect);
      expect(extent).toBeGreaterThanOrEqual(Math.max(h, v) + 5);
      expect(extent).toBeGreaterThanOrEqual(SUN_SHADOW_HALF_EXTENT);
    }
    expect(sunShadowHalfExtentForAspect(32 / 9)).toBeGreaterThan(SUN_SHADOW_HALF_EXTENT);
    expect(sunShadowHalfExtentForAspect(64 / 9)).toBe(sunShadowHalfExtentForAspect(32 / 9));
    expect(sunShadowHalfExtentForAspect(4 / 3)).toBe(SUN_SHADOW_HALF_EXTENT);
    for (const bad of [0, -1, NaN, Infinity, -Infinity]) {
      expect(sunShadowHalfExtentForAspect(bad)).toBe(sunShadowHalfExtentForAspect(16 / 9));
    }
  });

  it('camera is a spacious 45° diagonal isometric overview (reference framing)', () => {
    expect(CAMERA_X_OFFSET).toBe(23); // #29953738: 26->23 along-ray, tank legible at spawn zoom (QA BUG-QA-BCA-2)
    expect(CAMERA_Y_OFFSET).toBe(19.5); // #29953738: 22->19.5 (same 45°/31° ray, 0.88x)
    expect(CAMERA_Z_OFFSET).toBe(23); // #29953738: 26->23
    const m = cameraViewMetrics();
    expect(Math.abs(m.azimuthDegrees - 45)).toBeLessThan(1);
    // #29953721: reference tile lattices measure elevation ≈30°
    // (diamond diagonals 76×44px, V/H≈0.58); at the old ~44° the slab
    // faces flattened to planks and wheels squashed to ellipses.
    expect(m.elevationDegrees).toBeGreaterThan(28);
    expect(m.elevationDegrees).toBeLessThan(34);
    expect(m.distance).toBeGreaterThan(36); // #29953738: ~38u at (23,19.5,23) (was >40 at (26,22,26))
    // Tank (~2.2u hull + ~1.1u turret) reads ~8-10% of frame height at
    // the ~21.8u span instead of filling the frame at the old framing.
    expect(m.verticalSpanAtTank).toBeGreaterThan(23);
    expect(m.verticalSpanAtTank).toBeLessThan(30); // #29953738: ~26u span at (23,19.5,23) (was 26-34 at (26,22,26))
    const tankFraction = (2.2 + 1.1) / m.verticalSpanAtTank;
    expect(tankFraction).toBeGreaterThan(0.06);
    expect(tankFraction).toBeLessThan(0.18);
    expect(BASE_CAMERA_OFFSET.toArray()).toEqual([23, 19.5, 23]); // #29953738
  });

  it('portrait pull-back restores a readable horizontal span without touching landscape (#29953605)', () => {
    // Design framing at/above 16:9 is pixel-identical to the shipped rig:
    // pullback floors at 1, offset is BASE_CAMERA_OFFSET itself.
    expect(CAMERA_DESIGN_ASPECT).toBeCloseTo(16 / 9);
    for (const aspect of [16 / 9, 21 / 9, 32 / 9, 4 / 3]) {
      expect(cameraPullbackForAspect(aspect)).toBe(1);
      expect(cameraOffsetForAspect(aspect).toArray()).toEqual(BASE_CAMERA_OFFSET.toArray());
    }
    // 390x844 portrait: the fixed offset's horizontal span collapses to
    // ~10u (<2 cells); pull-back (~2.39x along the same 45° ray) restores
    // >= CAMERA_MIN_HORIZONTAL_SPAN (~4 cells) while the tank proxy stays
    // in the reference readability band's reachable range (>=5% of frame).
    const portrait = 390 / 844;
    const fixedSpan = cameraViewHalfExtents(portrait).horizontal * 2;
    expect(fixedSpan).toBeGreaterThan(8);
    expect(fixedSpan).toBeLessThan(14);
    const scale = cameraPullbackForAspect(portrait);
    expect(scale).toBeGreaterThan(1.5); // #29953738: ~1.99x at (23,19.5,23) (was ~1.76x at (26,22,26))
    expect(scale).toBeLessThan(CAMERA_PORTRAIT_MAX_PULLBACK);
    const off = cameraOffsetForAspect(portrait);
    // Same ray: azimuth/elevation unchanged, distance scaled.
    expect(cameraViewMetrics(off).azimuthDegrees).toBeCloseTo(45, 5);
    expect(cameraViewMetrics(off).elevationDegrees).toBeCloseTo(cameraViewMetrics().elevationDegrees, 5);
    expect(cameraViewMetrics(off).distance).toBeCloseTo(cameraViewMetrics().distance * scale, 3);
    const wideSpan = cameraViewHalfExtents(portrait, off).horizontal * 2;
    expect(wideSpan).toBeGreaterThanOrEqual(CAMERA_MIN_HORIZONTAL_SPAN - 1e-6);
    expect(tankFrameFraction(off)).toBeGreaterThan(0.05);
    expect(tankFrameFraction(off)).toBeLessThan(tankFrameFraction());
    // Square-ish viewports pull back only as far as the span rule needs.
    // #29953735: at (26,22,26) the square span already clears the 24u
    // minimum (horizontal span ~28u), so pullback floors at 1 — still
    // <= the portrait scale, which is the actual invariant.
    expect(cameraPullbackForAspect(1)).toBeGreaterThanOrEqual(1);
    expect(cameraPullbackForAspect(1)).toBeLessThanOrEqual(scale);
    // Invalid aspects never poison the rig.
    for (const bad of [0, -1, NaN, Infinity, -Infinity]) {
      expect(cameraPullbackForAspect(bad)).toBe(1);
    }
    expect(TANK_FRAMING_HEIGHT).toBeCloseTo(BODY_DEPTH + BODY_HEIGHT + TURRET_HEIGHT, 12); // remodel (#29953659): 2.05+0.62+0.55
    // Sun box follows the pulled offset so portrait shadows cover the
    // widened footprint (half-extents from the pulled offset, +5 margin).
    const { horizontal: ph, groundVertical: pv } = cameraViewHalfExtents(portrait, off);
    const ext = sunShadowHalfExtentForAspect(portrait, off);
    expect(ext).toBeGreaterThanOrEqual(Math.max(ph, pv) + 5);
    expect(ext).toBeGreaterThan(sunShadowHalfExtentForAspect(portrait));
  });

  it('mouse-pan basis is azimuth-aware (45° diagonal) and preserves the legacy 0° basis', () => {
    const basis = cameraPanBasis();
    const s = Math.SQRT1_2;
    expect(basis.right[0]).toBeCloseTo(s, 5);
    expect(basis.right[1]).toBeCloseTo(-s, 5);
    expect(basis.screenUp[0]).toBeCloseTo(-s, 5);
    expect(basis.screenUp[1]).toBeCloseTo(-s, 5);
    expect(Math.hypot(...basis.right)).toBeCloseTo(1, 5);
    expect(Math.hypot(...basis.screenUp)).toBeCloseTo(1, 5);
    // Legacy straight-behind (0, y, z): right=+x, screen-up=-z.
    const legacy = cameraPanBasis(new THREE.Vector3(0, 10, 8));
    expect(legacy.right[0]).toBeCloseTo(1, 5);
    expect(legacy.right[1]).toBeCloseTo(0, 5);
    expect(legacy.screenUp[0]).toBeCloseTo(0, 5);
    expect(legacy.screenUp[1]).toBeCloseTo(-1, 5);
    // Degenerate top-down (no ground component) never yields a zero basis.
    const topDown = cameraPanBasis(new THREE.Vector3(0, 30, 0));
    expect(Math.hypot(...topDown.right)).toBeCloseTo(1, 5);
    expect(Math.hypot(...topDown.screenUp)).toBeCloseTo(1, 5);
  });

  // QA BUG-14 wiring regression (helper level): SceneSetup must feed the rig
  // WORLD positions (tank group is nested in a Rapier RigidBody that syncs
  // the parent, so local position stays ~origin) and assign the rendered
  // target object to light.target. Helper side: non-finite input never
  // poisons the rig.
  it('non-finite tank positions fall back to the origin cell, never NaN', () => {
    const origin = sunRigForTarget(0, 0);
    for (const [x, z] of [[NaN, 5], [5, NaN], [Infinity, -Infinity], [NaN, NaN]] as const) {
      const rig = sunRigForTarget(x, z);
      expect([...rig.lightPosition, ...rig.targetPosition].every(Number.isFinite)).toBe(true);
    }
    expect(sunRigForTarget(NaN, NaN)).toEqual(origin);
    expect(sunRigForTarget(NaN, 5)).toEqual(sunRigForTarget(0, 5));
  });
});

describe('impact bursts (expanding flash that fades + expires)', () => {
  const at = (bornAt: number) => ({ bornAt });
  it('prunes bursts at/past end-of-life, keeps live ones (same object ids)', () => {
    const bs = [at(0), at(0.2), at(0.44)];
    // at 0.45s the 0s burst is exactly at end-of-life -> gone; others stay
    const kept = pruneBursts(bs, 0.45);
    expect(kept).toEqual([bs[1], bs[2]]);
    expect(pruneBursts(bs, 0.65)).toEqual([at(0.44)]); // 0.2-born expires at 0.65
    expect(pruneBursts(bs, 0.9)).toEqual([]);
    expect(pruneBursts([], 10)).toEqual([]);
    expect(pruneBursts(bs, 0.1)).toEqual(bs);
  });
  it('invalid-input policy: bad life -> default life; NaN now keeps, +Infinity now expires all', () => {
    // Old code: life<=0 returned [] (wiped the arena on a bad constant);
    // life=Infinity meant never-expire (permanent litter); now=NaN wiped
    // everything. Now: invalid life falls back to the default; a NaN/
    // -Infinity `now` (clock-glitch frame) keeps items this frame, while
    // now=+Infinity is genuinely past every end-of-life.
    const bs = [at(0), at(0.2)];
    expect(pruneBursts(bs, 0.7, Number.NaN)).toEqual([]); // default 0.45 life: ages 0.7/0.5 both past it
    expect(pruneBursts(bs, 0.7, Infinity)).toEqual([]);
    expect(pruneBursts(bs, 0.7, 0)).toEqual([]);
    expect(pruneBursts(bs, 0.7, -1)).toEqual([]);
    expect(pruneBursts(bs, Number.NaN)).toEqual(bs);
    expect(pruneBursts(bs, -Infinity)).toEqual(bs);
    expect(pruneBursts(bs, Infinity)).toEqual([]);
    const ts2 = [at(0), at(20)];
    expect(pruneTreads(ts2, 30, Number.NaN)).toEqual([]); // default 8s life (#29953695: was 14 — ages 30/10 both past 8)
    expect(pruneTreads(ts2, 30, Infinity)).toEqual([]); // invalid life -> same default 8s
    expect(pruneTreads(ts2, Number.NaN)).toEqual(ts2);
    expect(pruneTreads(ts2, -Infinity)).toEqual(ts2);
    expect(pruneTreads(ts2, Infinity)).toEqual([]);
  });
  it('wall bursts use the warm amber, not wall-grey-on-wall-grey', () => {
    // QA BUG-14: this test previously asserted only lifetimes while claiming
    // amber — it could not fail if the colour regressed. Assert the REAL
    // renderer colours (now single-sourced in constants) and their contrast.
    expect(BURST_WALL_COLOR).toBe('#f5a623');
    expect(BURST_TANK_COLOR).toBe('#e74c3c');
    expect(BURST_DEFAULT_COLOR).toBe('#ffb347');
    expect(BURST_WALL_COLOR).not.toBe(WALL_COLOR);
    expect(IMPACT_BURST_LIFE_SECONDS).toBeGreaterThan(0);
    expect(IMPACT_BURST_MAX).toBeGreaterThan(0);
  });
  it('burstVisual expands the ring, shrinks the sphere and fades to zero', () => {
    const start = burstVisual(0);
    const mid = burstVisual(IMPACT_BURST_LIFE_SECONDS / 2);
    const end = burstVisual(IMPACT_BURST_LIFE_SECONDS);
    expect(start).toMatchObject({ t: 0, opacity: 1 });
    expect(mid.ringScale).toBeGreaterThan(start.ringScale);
    expect(mid.sphereScale).toBeLessThan(start.sphereScale);
    expect(mid.opacity).toBeLessThan(start.opacity);
    expect(end.t).toBe(1);
    expect(end.opacity).toBe(0);
    expect(end.ringScale).toBeGreaterThan(mid.ringScale);
    // ease-out: most expansion happens in the first half
    expect(mid.ringScale - start.ringScale).toBeGreaterThan((end.ringScale - mid.ringScale) * 2);
  });
  it('burstVisual clamps invalid/over-age input instead of NaN-ing the scene', () => {
    expect(burstVisual(-1).t).toBe(0);
    expect(burstVisual(Number.NaN).t).toBe(0);
    expect(burstVisual(-Infinity).t).toBe(0);
    expect(burstVisual(99).t).toBe(1);
    expect(burstVisual(99).opacity).toBe(0);
    // unified policy: +Infinity age = expired (was wrongly read as fresh t=0)
    expect(burstVisual(Infinity).t).toBe(1);
    expect(burstVisual(Infinity).opacity).toBe(0);
    // invalid life falls back to the default life, never never-expires
    expect(burstVisual(99, Number.NaN).t).toBe(1);
    expect(burstVisual(99, Infinity).t).toBe(1);
    expect(burstVisual(99, 0).t).toBe(1);
  });
});

describe('tread marks (paired fading tracks, reference trail)', () => {
  const at = (bornAt: number) => ({ bornAt });
  it('expire after their life (no permanent planes, unlike the old never-pruned list)', () => {
    const ts = [at(0), at(5), at(13.9)];
    expect(pruneTreads(ts, TREAD_MARK_LIFE_SECONDS)).toEqual([ts[1], ts[2]]); // 0-born exactly at EOL -> gone
    expect(pruneTreads(ts, TREAD_MARK_LIFE_SECONDS + 5 + 0.01)).toEqual([ts[2]]);
    expect(pruneTreads(ts, 1000)).toEqual([]);
    expect(pruneTreads([], 10)).toEqual([]);
    expect(TREAD_MARK_MAX).toBeGreaterThan(0);
    expect(TREAD_MARK_LIFE_SECONDS).toBe(4); // #29953709: 8s at ~7u/s cruise reached ~56u behind the hull; ref dashes die within ~2-3 tank lengths
  });

  it('reference dashed trail (#29953695 Lane 1): short separated faint dashes, not a long solid ribbon', () => {
    // Side-by-side vs arena-view.jpg crops (ref tank + juice-accel tank):
    // the reference tracks are SHORT separated dashes that die within
    // ~2-3 tank lengths behind the hull; ours (0.75u strip > 0.55u pitch,
    // 0.38 opacity plateau for 8.4s of a 14s life) overlapped into one
    // continuous dark ribbon reaching ~5 tank lengths back.
    expect(TREAD_MARK_LENGTH).toBeLessThan(TREAD_MARK_SPACING); // gap between dashes: floor shows through
    expect(TREAD_MARK_SPACING - TREAD_MARK_LENGTH).toBeGreaterThanOrEqual(0.18); // visible gap, not a hairline
    expect(TREAD_MARK_OPACITY).toBeGreaterThan(0); // never invisible...
    expect(TREAD_MARK_OPACITY).toBeLessThanOrEqual(0.26); // ...but faint like the ref (was 0.38)
    expect(TREAD_MARK_LIFE_SECONDS).toBeLessThanOrEqual(10); // dies within a few tank lengths (was 14)
    // trail reach at cruise (~7u/s): life*tread speed caps the ribbon length
    expect(TREAD_MARK_LIFE_SECONDS * 7).toBeLessThan(60); // not a corridor-long stain (was 56u @8s; now 28u hard reach)
    // #29953709 early-fade: full plateau is only the first 30% of life,
    // so the visible (>/=10% opacity) tail ends well before hard-prune.
    expect(TREAD_FADE_START_FRACTION).toBe(0.3);
    const visLife = TREAD_MARK_LIFE_SECONDS * (TREAD_FADE_START_FRACTION + 0.9 * (1 - TREAD_FADE_START_FRACTION));
    expect(visLife * 7).toBeLessThan(30); // >10%-opacity reach at cruise < 30u
  });

  it('treadOpacity is full while fresh (to 30% of life, #29953709), fades, zero at end-of-life', () => {
    expect(treadOpacity(0)).toBe(TREAD_MARK_OPACITY);
    expect(treadOpacity(TREAD_MARK_LIFE_SECONDS * 0.25)).toBe(TREAD_MARK_OPACITY);
    expect(treadOpacity(TREAD_MARK_LIFE_SECONDS * 0.5)).toBeLessThan(TREAD_MARK_OPACITY); // already fading (was still full at 50% under the old 0.6 plateau)
    const late = treadOpacity(TREAD_MARK_LIFE_SECONDS * 0.8);
    expect(late).toBeLessThan(TREAD_MARK_OPACITY);
    expect(late).toBeGreaterThan(0);
    expect(treadOpacity(TREAD_MARK_LIFE_SECONDS)).toBeCloseTo(0);
    expect(treadOpacity(999)).toBe(0);
    // monotonic non-increasing across the life
    let prev = Infinity;
    for (let a = 0; a <= TREAD_MARK_LIFE_SECONDS; a += 0.5) {
      const o = treadOpacity(a);
      expect(o).toBeLessThanOrEqual(prev);
      prev = o;
    }
  });

  it('treadOpacity never NaN/negative on invalid ages; +Infinity is EXPIRED (0)', () => {
    // Unified invalid-input policy (see pruneBursts in constants.ts):
    // NaN/negative age = transient glitch -> fresh/full; +Infinity age is
    // unambiguously past end-of-life -> 0. The old test asserted FULL
    // opacity for Infinity (QA P3 residual) while pruneTreads pruned the
    // same mark the same frame — the rendered value contradicted expiry.
    expect(treadOpacity(-1)).toBe(TREAD_MARK_OPACITY);
    expect(treadOpacity(Number.NaN)).toBe(TREAD_MARK_OPACITY);
    expect(treadOpacity(-Infinity)).toBe(TREAD_MARK_OPACITY);
    expect(treadOpacity(Infinity)).toBe(0);
    // invalid life falls back to the default instead of never expiring
    expect(treadOpacity(999, Number.NaN)).toBe(0);
    expect(treadOpacity(999, Infinity)).toBe(0);
    expect(treadOpacity(999, 0)).toBe(0);
    expect(treadOpacity(0, Number.NaN)).toBe(TREAD_MARK_OPACITY);
  });

  it('pair positions straddle the centre laterally, tracking heading (sin,cos)', () => {
    // yaw 0: heading (0,+1) in xz, lateral (1,0) -> strips split along x
    const [l0, r0] = treadPairPositions(10, 20, 0);
    expect(l0[1]).toBeCloseTo(20); expect(r0[1]).toBeCloseTo(20);
    expect(l0[0]).toBeLessThan(10); expect(r0[0]).toBeGreaterThan(10);
    expect(r0[0] - l0[0]).toBeGreaterThan(1); // ~BODY_WIDTH+tread apart
    // yaw 90°: heading (+1,0), lateral (0,-1) -> strips split along z
    const [l1, r1] = treadPairPositions(10, 20, Math.PI / 2);
    expect(l1[0]).toBeCloseTo(10); expect(r1[0]).toBeCloseTo(10);
    expect(Math.abs(r1[1] - l1[1])).toBeCloseTo(r0[0] - l0[0]);
    // midpoint is always the tank centre, at any yaw
    for (const yaw of [0.3, 1.2, 2.9, -2.0]) {
      const [a, b] = treadPairPositions(-4, 7, yaw);
      expect((a[0] + b[0]) / 2).toBeCloseTo(-4);
      expect((a[1] + b[1]) / 2).toBeCloseTo(7);
    }
  });

  it('strip quaternion: length along heading, face up, width lateral — at EVERY yaw', () => {
    // Regression: the old Euler [-π/2, 0, -yaw] left the strip PERPENDICULAR
    // to travel at 45° (|dot| = 0 measured) — tracks ran sideways diagonally.
    for (const yaw of [0, Math.PI / 4, Math.PI / 2, Math.PI, 2.4, -1.1]) {
      const q = treadStripQuaternion(yaw);
      const len = new THREE.Vector3(0, 1, 0).applyQuaternion(q); // plane local +Y = length
      const wid = new THREE.Vector3(1, 0, 0).applyQuaternion(q); // plane local +X = width
      const nrm = new THREE.Vector3(0, 0, 1).applyQuaternion(q); // face normal
      const heading = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const lateral = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
      expect(Math.abs(len.dot(heading))).toBeCloseTo(1, 10);
      expect(Math.abs(wid.dot(lateral))).toBeCloseTo(1, 10);
      expect(len.y).toBeCloseTo(0, 10);
      expect(nrm.y).toBeCloseTo(1, 10); // face points UP (visible from elevated camera)
      expect(len.dot(wid)).toBeCloseTo(0, 10);
    }
  });

  it('drop spacing is by DISTANCE travelled, not time (speed-independent density)', () => {
    expect(shouldDropTread(0, 0, 0.3, 0)).toBe(false); // moved, but < spacing
    expect(shouldDropTread(0, 0, TREAD_MARK_SPACING, 0)).toBe(true); // exactly one spacing
    expect(shouldDropTread(0, 0, 0, TREAD_MARK_SPACING * 2)).toBe(true);
    expect(shouldDropTread(5, 5, 5, 5)).toBe(false); // parked
    // diagonal distance counts Euclidean, not per-axis
    expect(shouldDropTread(0, 0, TREAD_MARK_SPACING * 0.8, TREAD_MARK_SPACING * 0.8)).toBe(true);
    expect(shouldDropTread(0, 0, Number.NaN, 0)).toBe(false);
  });
});

describe('dampingFactor (frame-rate-independent camera smoothing)', () => {
  it('reproduces the legacy per-frame factors exactly at 60fps', () => {
    // The old rig closed 5% / 7% of the remaining distance every frame;
    // the converted rates must close exactly that much in one 1/60s frame
    // so the tuned 60fps feel is unchanged.
    expect(dampingFactor(POSITION_SMOOTH_RATE, 1 / 60)).toBeCloseTo(POSITION_LERP_FACTOR_AT_60FPS, 12);
    expect(dampingFactor(LOOK_AT_SMOOTH_RATE, 1 / 60)).toBeCloseTo(LOOK_AT_LERP_FACTOR_AT_60FPS, 12);
  });

  it('composes identically over any frame partitioning (rate, not per-frame)', () => {
    // Closing toward a fixed target for 1s total: 20fps, 60fps and 144fps
    // must all end at the same remaining fraction. The old fixed-factor
    // lerp failed this badly (0.95^20=0.36 left at 20fps vs 0.95^144≈0.0006).
    const remaining = (fps: number) => {
      let r = 1;
      for (let i = 0; i < fps; i++) r *= 1 - dampingFactor(POSITION_SMOOTH_RATE, 1 / fps);
      return r;
    };
    expect(remaining(20)).toBeCloseTo(remaining(60), 12);
    expect(remaining(144)).toBeCloseTo(remaining(60), 12);
    expect(remaining(60)).toBeCloseTo(Math.exp(-POSITION_SMOOTH_RATE), 12);
  });

  it('closes slower per frame at high fps but never overshoots in one frame', () => {
    expect(dampingFactor(POSITION_SMOOTH_RATE, 1 / 144)).toBeLessThan(POSITION_LERP_FACTOR_AT_60FPS);
    expect(dampingFactor(POSITION_SMOOTH_RATE, 1)).toBeLessThan(1);
    expect(dampingFactor(POSITION_SMOOTH_RATE, 5)).toBeLessThan(1);
  });

  it('returns 0 for zero/negative/invalid delta or rate (no jump on first frame)', () => {
    expect(dampingFactor(POSITION_SMOOTH_RATE, 0)).toBe(0);
    expect(dampingFactor(POSITION_SMOOTH_RATE, -1 / 60)).toBe(0);
    expect(dampingFactor(POSITION_SMOOTH_RATE, Number.NaN)).toBe(0);
    expect(dampingFactor(0, 1 / 60)).toBe(0);
    expect(dampingFactor(-3, 1 / 60)).toBe(0);
  });

  it('look-at still settles faster than camera position (legacy 0.07 > 0.05)', () => {
    expect(LOOK_AT_SMOOTH_RATE).toBeGreaterThan(POSITION_SMOOTH_RATE);
  });
});


describe('radar minimap mapping (full-circle, backing-scale aware)', () => {
  it('backing store is CSS size x scale, invalid input falls back safely', () => {
    expect(MINIMAP_CANVAS_SCALE).toBe(2);
    expect(minimapBackingSizePx(MINIMAP_SIZE_PX)).toBe(MINIMAP_SIZE_PX * MINIMAP_CANVAS_SCALE);
    expect(minimapBackingSizePx(100, 3)).toBe(300);
    expect(minimapBackingSizePx(Number.NaN)).toBe(MINIMAP_SIZE_PX * 2);
    expect(minimapBackingSizePx(0, 0)).toBe(MINIMAP_SIZE_PX * 2);
  });

  it('player (zero offset) maps to the centre, NOT the top-left quadrant (40,40) regression', () => {
    // Regression: canvas backing was 2x but drawing never scaled, so the
    // centre dot rendered at CSS (40,40) instead of (80,80) for a 160px radar.
    expect(minimapPoint(0, 0)).toEqual({ x: MINIMAP_SIZE_PX / 2, y: MINIMAP_SIZE_PX / 2 });
  });

  it('range edge maps to the rim and beyond-range points clamp onto the rim (direction kept)', () => {
    const R = MINIMAP_VIEW_RANGE_RADIUS;
    const edge = minimapPoint(R, 0);
    expect(edge.x).toBeCloseTo(MINIMAP_SIZE_PX);
    expect(edge.y).toBeCloseTo(MINIMAP_SIZE_PX / 2);
    const far = minimapPoint(R * 10, 0);
    expect(far.x).toBeLessThan(MINIMAP_SIZE_PX);
    expect(far.x).toBeGreaterThan(edge.x - 4); // just inside rim
    expect(far.y).toBeCloseTo(MINIMAP_SIZE_PX / 2);
    // opposite direction clamps opposite
    expect(minimapPoint(-R * 5, 0).x).toBeLessThan(4);
    // diagonal beyond range keeps 45deg direction on the rim
    const diag = minimapPoint(R * 2, R * 2);
    expect(diag.x - MINIMAP_SIZE_PX / 2).toBeCloseTo(diag.y - MINIMAP_SIZE_PX / 2);
  });

  it('invalid input maps to centre instead of NaN-ing the canvas', () => {
    const c = { x: MINIMAP_SIZE_PX / 2, y: MINIMAP_SIZE_PX / 2 };
    expect(minimapPoint(Number.NaN, 0)).toEqual(c);
    expect(minimapPoint(0, 0, MINIMAP_SIZE_PX, 0)).toEqual(c);
    expect(minimapPoint(0, Infinity)).toEqual(c);
  });
});

describe('centre hit-notice expiry + fade (no permanent pill)', () => {
  it('stays fully opaque, then fades linearly to zero at end-of-life', () => {
    const life = HIT_NOTICE_LIFE_SECONDS;
    const fadeStart = life - HIT_NOTICE_FADE_SECONDS;
    expect(noticeOpacity(0, life)).toBe(1);
    expect(noticeOpacity(fadeStart, life)).toBe(1);
    expect(noticeOpacity(fadeStart + HIT_NOTICE_FADE_SECONDS / 2, life)).toBeCloseTo(0.5);
    expect(noticeOpacity(life, life)).toBe(0);
    expect(noticeOpacity(life * 3, life)).toBe(0);
  });

  it('expires exactly at end-of-life (the old notice had NO expiry at all)', () => {
    const life = HIT_NOTICE_LIFE_SECONDS;
    expect(isNoticeExpired(0, life)).toBe(false);
    expect(isNoticeExpired(life - 0.01, life)).toBe(false);
    expect(isNoticeExpired(life, life)).toBe(true);
    expect(isNoticeExpired(life + 100, life)).toBe(true);
  });

  it('destroyed notice outlives the respawn delay, hit notice is brief', () => {
    expect(noticeLifeSeconds(true)).toBeGreaterThan(RESPAWN_DELAY);
    expect(noticeLifeSeconds(false)).toBe(HIT_NOTICE_LIFE_SECONDS);
    expect(isNoticeExpired(RESPAWN_DELAY, noticeLifeSeconds(true))).toBe(false);
    expect(isNoticeExpired(RESPAWN_DELAY + 1, noticeLifeSeconds(true))).toBe(true);
  });

  it('noticeAgeSeconds: single-clock regression — notice expires on the stamp clock, not THREE elapsedTime', () => {
    // showNotice stamped performance.now()/1000 (e.g. 30s after navigation:
    // home screen + load), but FrameDriver subtracted THREE's
    // clock.elapsedTime (e.g. 3s since Canvas mount) -> age -27 -> the
    // invalid-age guard made isNoticeExpired false FOREVER (pill stuck).
    // The fix routes BOTH sites through one clock (nowSeconds +
    // noticeAgeSeconds); asserting the old mixed-clock pair still yields a
    // clamped 0 age documents why mixing clocks can never be reintroduced.
    const raisedAt = 30; // performance timeline: wall-clock-ish
    expect(noticeAgeSeconds(raisedAt, 30)).toBe(0);
    expect(noticeAgeSeconds(raisedAt, 30 + HIT_NOTICE_LIFE_SECONDS)).toBeCloseTo(HIT_NOTICE_LIFE_SECONDS);
    expect(isNoticeExpired(noticeAgeSeconds(raisedAt, raisedAt + HIT_NOTICE_LIFE_SECONDS + 0.1))).toBe(true);
    // Mixed-clock subtraction (THREE elapsed 3 < performance stamp 30) -> 0, never negative/NaN.
    expect(noticeAgeSeconds(raisedAt, 3)).toBe(0);
    expect(noticeAgeSeconds(Number.NaN, 10)).toBe(0);
    expect(noticeAgeSeconds(10, Number.POSITIVE_INFINITY)).toBe(0);
    expect(nowSeconds()).toBeGreaterThan(0);
  });

  it('never NaN/negative; invalid age reads as a fresh notice; +Infinity is expired', () => {
    expect(noticeOpacity(Number.NaN)).toBe(1);
    expect(noticeOpacity(-5)).toBe(1);
    expect(noticeOpacity(-Infinity)).toBe(1);
    expect(isNoticeExpired(Number.NaN)).toBe(false);
    expect(isNoticeExpired(-5)).toBe(false);
    expect(isNoticeExpired(-Infinity)).toBe(false);
    // unified policy: a +Infinity age is past every end-of-life, not fresh
    expect(noticeOpacity(Infinity)).toBe(0);
    expect(isNoticeExpired(Infinity)).toBe(true);
    expect(noticeOpacity(0.1, 0)).toBeGreaterThanOrEqual(0);
    expect(isNoticeExpired(999, 0)).toBe(true); // invalid life -> default, still expires
    expect(isNoticeExpired(999, Number.NaN)).toBe(true);
    expect(isNoticeExpired(999, Infinity)).toBe(true);
    expect(noticeOpacity(999, Infinity)).toBe(0);
  });

  it('noticeOpacityAt + fade-step schedule actually drive the DOM pill fade (snap-off regression)', () => {
    // Regression: the pill sampled opacity from a render-time age
    // snapshot, and in steady state nothing re-rendered during the fade
    // window, so it snapped off. Hud now ticks noticeOpacityAt on the
    // noticeFadeStepMs grid. Simulate that loop: opacity must be 1
    // before the window, strictly between 0 and 1 inside it, 0 at/past
    // end-of-life, and the schedule must sleep to the fade window then
    // step ~50ms at a time until expiry.
    const raised = 100;
    const life = HIT_NOTICE_LIFE_SECONDS; // 2.2; fade window = last 0.6s
    expect(noticeOpacityAt(raised, raised)).toBe(1);
    expect(noticeOpacityAt(raised, raised + life - 0.6 - 0.01)).toBe(1);
    const mid = noticeOpacityAt(raised, raised + life - 0.3);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(mid).toBeCloseTo(0.5); // linear fade midpoint
    expect(noticeOpacityAt(raised, raised + life)).toBe(0);
    expect(noticeOpacityAt(raised, raised + life + 5)).toBe(0);
    // no raise stamp recorded -> legacy fully-opaque read (age 0)
    expect(noticeOpacityAt(null, raised + life + 5)).toBe(1);
    expect(noticeOpacityAt(undefined, raised)).toBe(1);
    // mixed-clock now (THREE elapsed < performance stamp) clamps to fresh
    expect(noticeOpacityAt(raised, 3)).toBe(1);
    // schedule: wake exactly at the fade window, then grid steps, then stop
    expect(noticeFadeStepMs(0, life)).toBeCloseTo((life - 0.6) * 1000, 6); // sleep to fade start
    const inFade = noticeFadeStepMs(life - 0.31, life);
    expect(inFade).toBeGreaterThan(0);
    expect(inFade).toBeLessThanOrEqual(NOTICE_FADE_STEP_MS);
    expect(noticeFadeStepMs(life, life)).toBe(0);
    expect(noticeFadeStepMs(Infinity, life)).toBe(0);
    // transient invalid ages poll one step; invalid life/step use defaults
    expect(noticeFadeStepMs(Number.NaN, life)).toBe(NOTICE_FADE_STEP_MS);
    expect(noticeFadeStepMs(-1, life)).toBe(NOTICE_FADE_STEP_MS);
    expect(noticeFadeStepMs(0, Number.NaN)).toBeCloseTo((HIT_NOTICE_LIFE_SECONDS - 0.6) * 1000, 6);
    expect(noticeFadeStepMs(life - 0.0001, life)).toBeGreaterThan(0);
  });
});

describe('kill feed (id-stamped lines expire on their own stamp)', () => {
  const entry = (id: number, text: string, bornAt: number): KillFeedEntry => ({ id, text, bornAt });

  it('prepends newest-first and caps at KILL_FEED_MAX', () => {
    let feed: KillFeedEntry[] = [];
    for (let i = 1; i <= KILL_FEED_MAX + 2; i++) feed = pushKillFeedEntry(feed, entry(i, `kill ${i}`, i));
    expect(feed).toHaveLength(KILL_FEED_MAX);
    expect(feed.map((f) => f.id)).toEqual([6, 5, 4, 3]);
  });

  it('a repeated identical line lives a full life of its own (text-filter regression)', () => {
    // Old bug: setTimeout(() => filter(x => x !== msg)) wiped BOTH copies
    // of a repeated message when the first timer fired. Now each copy
    // expires only on its own bornAt stamp.
    const first = entry(1, '🎯 You destroyed Dummy', 0);
    const second = entry(2, '🎯 You destroyed Dummy', 4);
    const feed = [second, first];
    // just before the first copy's 5s life ends, both are still up
    expect(pruneKillFeed(feed, 4.99)).toHaveLength(2);
    // at 5s the first copy expires; the identical repeat survives to 9s
    expect(pruneKillFeed(feed, 5)).toEqual([second]);
    expect(pruneKillFeed(feed, 8.99)).toEqual([second]);
    expect(pruneKillFeed(feed, 9)).toEqual([]);
  });

  it('unified invalid-input policy matches pruneBursts/pruneTreads', () => {
    const feed = [entry(1, 'a', 0)];
    expect(pruneKillFeed(feed, Number.NaN)).toEqual(feed); // glitch frame keeps all
    expect(pruneKillFeed(feed, -Infinity)).toEqual(feed);
    expect(pruneKillFeed(feed, Infinity)).toEqual([]); // +Infinity now expires all
    expect(pruneKillFeed(feed, 999, 0)).toEqual([]); // invalid life -> default 5s, not never-expire
    expect(pruneKillFeed(feed, 999, Infinity)).toEqual([]);
    expect(pruneKillFeed(feed, 4.99, Number.NaN)).toEqual(feed);
    // invalid cap falls back to KILL_FEED_MAX instead of slice(0, NaN)=[]
    const grown = pushKillFeedEntry(feed, entry(2, 'b', 1), Number.NaN);
    expect(grown).toHaveLength(2);
    expect(KILL_FEED_LIFE_SECONDS).toBe(5); // the 5s life the old setTimeout hard-coded
  });

  it('lines fade over their last 0.6s instead of snapping off at prune (snap-off regression)', () => {
    // Regression: pruneKillFeed drops a line at age >= life, and Hud rendered
    // every line full-opacity until then - lines snapped off exactly like the
    // centre notice did before #29953569. Opacity must be 1 before the fade
    // window, strictly between inside it, 0 at/past end-of-life, on EACH
    // entry's own stamp (duplicates fade independently).
    const life = KILL_FEED_LIFE_SECONDS; // 5
    const fadeStart = life - KILL_FEED_FADE_SECONDS; // 4.4
    expect(KILL_FEED_FADE_SECONDS).toBe(0.6);
    expect(killFeedOpacity(0)).toBe(1);
    expect(killFeedOpacity(fadeStart - 0.01)).toBe(1);
    expect(killFeedOpacity(fadeStart)).toBe(1);
    expect(killFeedOpacity(fadeStart + KILL_FEED_FADE_SECONDS / 2)).toBeCloseTo(0.5);
    expect(killFeedOpacity(life - 0.01)).toBeLessThan(0.1);
    expect(killFeedOpacity(life)).toBe(0);
    expect(killFeedOpacity(life * 3)).toBe(0);
    // monotone non-increasing across the whole life
    let prev = Infinity;
    for (let a = 0; a <= life; a += 0.25) {
      const o = killFeedOpacity(a);
      expect(o).toBeLessThanOrEqual(prev);
      prev = o;
    }
    // pruning (already covered above) and rendering MUST agree at the seam:
    // the last rendered frame before prune is near-0, never full-opacity.
    expect(pruneKillFeed([entry(1, 'a', 0)], life)).toEqual([]);
    expect(killFeedOpacity(life - 0.05)).toBeLessThan(0.1);
  });

  it('opacity invalid-input policy matches noticeOpacity (fresh on glitch, expired on +Infinity)', () => {
    expect(killFeedOpacity(Number.NaN)).toBe(1);
    expect(killFeedOpacity(-5)).toBe(1);
    expect(killFeedOpacity(-Infinity)).toBe(1);
    expect(killFeedOpacity(Infinity)).toBe(0); // unified policy: +Infinity is expired, not fresh
    // invalid life/fade fall back to the defaults (5s / 0.6s), never never-expire
    expect(killFeedOpacity(999, Number.NaN)).toBe(0);
    expect(killFeedOpacity(999, Infinity)).toBe(0);
    expect(killFeedOpacity(999, 0)).toBe(0);
    expect(killFeedOpacity(0, Number.NaN)).toBe(1);
    expect(killFeedOpacity(4.7, 5, Number.NaN)).toBeCloseTo(0.5); // default fade window
    expect(killFeedOpacity(4.7, 5, -1)).toBe(1); // negative fade clamps to 0 => no fade window, step-off at EOL only
    expect(killFeedOpacity(4.7, 5, Infinity)).toBeCloseTo(0.5);
  });

  it('wake schedule sleeps to the fade window then steps on the grid; 0 when done', () => {
    // Hud drives its tick loop from this: before any fade window opens it
    // must sleep straight there (not spin at 50ms for 4.4s), inside the
    // window it wakes on the NOTICE_FADE_STEP_MS grid, and it stops (0)
    // once everything is pruned/expired - the snap-off driver must never
    // poll forever in steady state.
    const life = KILL_FEED_LIFE_SECONDS;
    const fadeStart = life - KILL_FEED_FADE_SECONDS;
    const fresh = [entry(1, 'a', 100)];
    expect(killFeedNextWakeMs(fresh, 100)).toBeCloseTo(fadeStart * 1000, 6); // sleep to fade start
    expect(killFeedNextWakeMs(fresh, 100 + fadeStart - 0.5)).toBeCloseTo(500, 6);
    const inFade = killFeedNextWakeMs(fresh, 100 + fadeStart + 0.31);
    expect(inFade).toBeGreaterThan(0);
    expect(inFade).toBeLessThanOrEqual(NOTICE_FADE_STEP_MS);
    expect(killFeedNextWakeMs(fresh, 100 + life)).toBe(0); // expired -> prune will drop it, nothing to animate
    expect(killFeedNextWakeMs(fresh, 100 + life + 5)).toBe(0);
    expect(killFeedNextWakeMs(fresh, 100 + 999)).toBe(0);
    expect(killFeedNextWakeMs([], 100)).toBe(0); // empty feed: no loop
    expect(killFeedNextWakeMs(fresh, Infinity)).toBe(0);
    // multi-line: earliest wake wins (older line about to fade beats younger sleep)
    const two = [entry(2, 'b', 104), entry(1, 'a', 100)]; // now=104.5: a fades (fadeStart 4.4), b sleeps ~4.9s
    const w = killFeedNextWakeMs(two, 104.5);
    expect(w).toBeGreaterThan(0);
    expect(w).toBeLessThanOrEqual(NOTICE_FADE_STEP_MS);
    // invalid step falls back to the default grid instead of spinning/NaN
    expect(killFeedNextWakeMs(fresh, 100 + fadeStart + 0.31, life, Number.NaN)).toBeLessThanOrEqual(NOTICE_FADE_STEP_MS);
    expect(killFeedNextWakeMs(fresh, 100 + fadeStart + 0.31, life, 0)).toBeLessThanOrEqual(NOTICE_FADE_STEP_MS);
    // invalid life falls back to the default 5s life
    expect(killFeedNextWakeMs(fresh, 100 + 999, Number.NaN)).toBe(0);
    // NaN now / mixed-clock now clamps to fresh via noticeAgeSeconds (age 0):
    // sleeps to the fade window instead of spinning or dying
    expect(killFeedNextWakeMs(fresh, Number.NaN)).toBeCloseTo(fadeStart * 1000, 6);
    expect(killFeedNextWakeMs(fresh, 3)).toBeCloseTo(fadeStart * 1000, 6);
  });
});

describe('name tag fade (visible flip eases instead of snapping)', () => {
  it('fades OUT over NAME_TAG_FADE_SECONDS when the tank starts moving (was binary visible pop)', () => {
    // Regression: visible={!isMoving} snapped the sprite off in one frame
    // the instant the tank moved (and on in one frame when it parked) —
    // the 3D twin of the notice (#29953569) / kill-feed (#29953571)
    // snap-offs. `visible` is the POST-flip target (PlayerNameTag stamps
    // the flip, then samples with the NEW visible): flipping to driving
    // (visible=false) must start from the pre-flip 1 and ease to 0, and
    // flipping to parked (visible=true) the mirror. #29953572 inverted
    // this (start==target) — every flip faded the wrong way and settled
    // inverted; only no-flip steady states looked right. Now age 0 =
    // pre-flip value, pinned at the target once the window elapses.
    const fade = NAME_TAG_FADE_SECONDS;
    expect(fade).toBeGreaterThan(0);
    expect(nameTagOpacity(0, false)).toBe(1); // was showing (parked)
    expect(nameTagOpacity(fade / 2, false)).toBeCloseTo(0.5);
    expect(nameTagOpacity(fade, false)).toBe(0);
    expect(nameTagOpacity(fade * 3, false)).toBe(0);
    // the reverse direction (parked again -> tag returns) mirrors it
    expect(nameTagOpacity(0, true)).toBe(0);
    expect(nameTagOpacity(fade / 2, true)).toBeCloseTo(0.5);
    expect(nameTagOpacity(fade, true)).toBe(1);
    expect(nameTagOpacity(fade * 3, true)).toBe(1);
    // monotone in both directions
    let prevOut = Infinity;
    let prevIn = -Infinity;
    for (let a = 0; a <= fade * 2; a += fade / 4) {
      const out = nameTagOpacity(a, false);
      const inn = nameTagOpacity(a, true);
      expect(out).toBeLessThanOrEqual(prevOut);
      expect(inn).toBeGreaterThanOrEqual(prevIn);
      prevOut = out;
      prevIn = inn;
    }
  });

  it('invalid-input policy matches noticeOpacity: glitch age holds pre-flip, +Infinity lands on target', () => {
    // NaN/negative/-Infinity age = transient glitch -> PRE-FLIP opacity, so
    // a just-flipped tag never pops to the target end for a frame.
    expect(nameTagOpacity(Number.NaN, false)).toBe(1);
    expect(nameTagOpacity(-5, false)).toBe(1);
    expect(nameTagOpacity(-Infinity, false)).toBe(1);
    expect(nameTagOpacity(Number.NaN, true)).toBe(0);
    expect(nameTagOpacity(-5, true)).toBe(0);
    // +Infinity = fully elapsed -> target opacity (unified policy, #29953568)
    expect(nameTagOpacity(Infinity, false)).toBe(0);
    expect(nameTagOpacity(Infinity, true)).toBe(1);
    // invalid fade (NaN/±Infinity/negative) falls back to the default
    // window, never to never-fade; a deliberate 0 keeps the legacy hard cut
    // (target value immediately)
    expect(nameTagOpacity(NAME_TAG_FADE_SECONDS / 2, false, Number.NaN)).toBeCloseTo(0.5);
    expect(nameTagOpacity(NAME_TAG_FADE_SECONDS / 2, false, Infinity)).toBeCloseTo(0.5);
    expect(nameTagOpacity(NAME_TAG_FADE_SECONDS / 2, false, -1)).toBeCloseTo(0.5);
    expect(nameTagOpacity(0, false, 0)).toBe(0);
    expect(nameTagOpacity(0, true, 0)).toBe(1);
  });

  it('nameTagOpacityAt ages on the performance clock and clamps mixed-clock stamps to fresh', () => {
    // Component wiring: stamp the flip, sample later on the same clock.
    // Target driving (visible=false): pre-flip 1 -> 0 over the window.
    expect(nameTagOpacityAt(100, 100, false)).toBe(1);
    expect(nameTagOpacityAt(100, 100 + NAME_TAG_FADE_SECONDS / 2, false)).toBeCloseTo(0.5);
    expect(nameTagOpacityAt(100, 100 + NAME_TAG_FADE_SECONDS, false)).toBe(0);
    // Target parked (visible=true): pre-flip 0 -> 1.
    expect(nameTagOpacityAt(100, 200, true)).toBe(1);
    // mixed-clock / poisoned stamps clamp to age 0 (pre-flip), never pop to target
    expect(nameTagOpacityAt(100, 3, false)).toBe(1);
    expect(nameTagOpacityAt(Number.NaN, 100, false)).toBe(1);
    expect(nameTagOpacityAt(100, Number.NaN, false)).toBe(1);
    // non-finite `now` clamps to age 0 inside noticeAgeSeconds (the shared
    // age helper treats a poisoned clock as "just flipped" -> pre-flip
    // value, same policy as killFeedNextWakeMs #29953571) — the
    // +Infinity=elapsed rule applies to the AGE input of nameTagOpacity
    // itself, covered above
    expect(nameTagOpacityAt(100, Infinity, false)).toBe(1);
  });
});

describe('destroyed tank scale (death/respawn ease instead of pop/stay-solid)', () => {
  it('eases 1->0 on death and 0->1 on respawn, pinned at the target after the window', () => {
    // Regression: RemoteTanks popped `group.visible = pose.alive` in one
    // frame, and local/dummy Tank components never hid at all on death
    // (a dead dummy stayed solid while shells passed through it).
    // `alive` is the POST-flip target (same contract as nameTagOpacity):
    // age 0 must equal the PRE-flip scale, pinned at the target once
    // the window elapses — test the flip SEQUENCE, not each curve alone
    // (#29953573 lesson, where the inverted helper passed green).
    const fade = DESTROYED_FADE_SECONDS;
    expect(fade).toBeGreaterThan(0);
    // flip to dead (alive=false): was alive at scale 1
    expect(destroyedScale(0, false)).toBe(1);
    expect(destroyedScale(fade / 2, false)).toBeCloseTo(0.5);
    expect(destroyedScale(fade, false)).toBe(0);
    expect(destroyedScale(fade * 3, false)).toBe(0);
    // flip to alive (respawn): was dead at scale 0
    expect(destroyedScale(0, true)).toBe(0);
    expect(destroyedScale(fade / 2, true)).toBeCloseTo(0.5);
    expect(destroyedScale(fade, true)).toBe(1);
    expect(destroyedScale(fade * 3, true)).toBe(1);
    // monotone in both directions
    let prevDown = Infinity;
    let prevUp = -Infinity;
    for (let a = 0; a <= fade * 2; a += fade / 4) {
      const down = destroyedScale(a, false);
      const up = destroyedScale(a, true);
      expect(down).toBeLessThanOrEqual(prevDown);
      expect(up).toBeGreaterThanOrEqual(prevUp);
      prevDown = down;
      prevUp = up;
    }
  });

  it('invalid-input policy matches nameTagOpacity: glitch age holds pre-flip, +Infinity lands on target', () => {
    expect(destroyedScale(Number.NaN, false)).toBe(1);
    expect(destroyedScale(-5, false)).toBe(1);
    expect(destroyedScale(-Infinity, false)).toBe(1);
    expect(destroyedScale(Number.NaN, true)).toBe(0);
    expect(destroyedScale(-5, true)).toBe(0);
    expect(destroyedScale(Infinity, false)).toBe(0);
    expect(destroyedScale(Infinity, true)).toBe(1);
    // invalid fade -> default window; deliberate 0 keeps the hard cut
    expect(destroyedScale(DESTROYED_FADE_SECONDS / 2, false, Number.NaN)).toBeCloseTo(0.5);
    expect(destroyedScale(DESTROYED_FADE_SECONDS / 2, false, Infinity)).toBeCloseTo(0.5);
    expect(destroyedScale(DESTROYED_FADE_SECONDS / 2, false, -1)).toBeCloseTo(0.5);
    expect(destroyedScale(0, false, 0)).toBe(0);
    expect(destroyedScale(0, true, 0)).toBe(1);
  });

  it('destroyedScaleAt ages on the performance clock and clamps mixed-clock stamps to fresh', () => {
    // Component wiring: stamp the flip, sample later on the same clock.
    expect(destroyedScaleAt(100, 100, false)).toBe(1);
    expect(destroyedScaleAt(100, 100 + DESTROYED_FADE_SECONDS / 2, false)).toBeCloseTo(0.5);
    // exact end-of-life via timestamp subtraction carries fp residue
    // (0.34999…/0.35): assert ~0; components hide at scale<=0 via the
    // >= fade pin one frame later (destroyedScale(age>=fade) is exact 0)
    expect(destroyedScaleAt(100, 100 + DESTROYED_FADE_SECONDS, false)).toBeCloseTo(0, 6);
    expect(destroyedScaleAt(100, 200, true)).toBe(1);
    // mixed-clock / poisoned stamps clamp to age 0 (pre-flip)
    expect(destroyedScaleAt(100, 3, false)).toBe(1);
    expect(destroyedScaleAt(Number.NaN, 100, false)).toBe(1);
    expect(destroyedScaleAt(100, Number.NaN, false)).toBe(1);
    expect(destroyedScaleAt(100, Infinity, false)).toBe(1);
  });
});

// --- Mobile twin-stick touch controls (#29953579 salvaged, verified here) ---
describe('touchStickVector', () => {
  it('dead-zones small deflections and rescales surviving travel to full at the rim', () => {
    expect(touchStickVector(0, 0, 100)).toEqual({ x: 0, y: 0, magnitude: 0 });
    expect(touchStickVector(10, 0, 100)).toEqual({ x: 0, y: 0, magnitude: 0 }); // inside 0.12 deadzone
    expect(touchStickVector(50, 0, 100).x).toBeCloseTo((0.5 - 0.12) / 0.88, 10);
    expect(touchStickVector(100, 0, 100).x).toBeCloseTo(1, 10);
    // over-travel clamps to unit length, never beyond the rim
    const over = touchStickVector(300, 400, 100);
    expect(Math.hypot(over.x, over.y)).toBeCloseTo(1, 10);
    expect(over.magnitude).toBeCloseTo(1, 10);
  });

  it('invalid input reads as centred, never NaN into the physics', () => {
    expect(touchStickVector(NaN, 5, 100)).toEqual({ x: 0, y: 0, magnitude: 0 });
    expect(touchStickVector(5, Infinity, 100)).toEqual({ x: 0, y: 0, magnitude: 0 });
    expect(touchStickVector(5, 5, 0)).toEqual({ x: 0, y: 0, magnitude: 0 });
    expect(touchStickVector(5, 5, -10)).toEqual({ x: 0, y: 0, magnitude: 0 });
  });
});

describe('touchAimDirection', () => {
  it('aim direction is ON-SCREEN at the 45° camera: up aims away (screenUp basis), right aims screen-right', () => {
    const basis = cameraPanBasis(); // live (19,16,19): right=[~.707,-.707], screenUp=[-.707,-.707]
    const up = touchAimDirection({ x: 0, y: -1 }, basis)!;
    expect(up.x).toBeCloseTo(basis.screenUp[0], 6);
    expect(up.z).toBeCloseTo(basis.screenUp[1], 6);
    const right = touchAimDirection({ x: 1, y: 0 }, basis)!;
    expect(right.x).toBeCloseTo(basis.right[0], 6);
    expect(right.z).toBeCloseTo(basis.right[1], 6);
    expect(Math.hypot(up.x, up.z)).toBeCloseTo(1, 10); // unit ground direction
    expect(touchAimDirection({ x: 0, y: 0 }, basis)).toBeNull(); // centred: turret holds heading
    expect(touchAimDirection({ x: scriptNaN(), y: 0 }, basis)).toBeNull();
  });
});

describe('screenRelativeDriveAxes (2026-12-14 mobile fix: stick-up = up-screen)', () => {
  const basis = cameraPanBasis(); // live 45 deg: right=[~.707,-.707], screenUp=[-.707,-.707] (x,z)
  const fwd = (deg: number) => { const r = (deg * Math.PI) / 180; return { x: Math.sin(r) * -1, z: Math.cos(r) * -1 }; }; // hull forward = -Z rotated by yaw deg (three yaw)
  it('stick-up drives up-screen whatever the hull heading: throttle is the projection onto hull forward', () => {
    // Desired ground dir for stick-up = basis.screenUp = [-.707,-.707].
    for (const yaw of [0, 90, 180, -90, 45]) {
      const f = fwd(yaw);
      const a = screenRelativeDriveAxes({ x: 0, y: -1 }, f, basis);
      const expected = basis.screenUp[0] * f.x + basis.screenUp[1] * f.z;
      expect(a.throttle, `yaw=${yaw}`).toBeCloseTo(Math.max(-1, Math.min(1, expected)), 6);
    }
  });
  it('turn = signed crossY(forward, desired) x gain, clamped to [-1,1] with A/D signs', () => {
    // Hull facing -Z (yaw 0, f=[0,-1]); stick-right desired = basis.right=[.707,-.707].
    const right = screenRelativeDriveAxes({ x: 1, y: 0 }, fwd(0), basis);
    const crossRight = -1 * basis.right[0] - 0; // uz*dx - ux*dz = -1*.707 - 0 = -.707 (right = D = -torque)
    expect(right.turn).toBeCloseTo(Math.max(-1, Math.min(1, SCREEN_RELATIVE_TURN_GAIN * crossRight)), 6);
    expect(right.turn).toBeLessThan(0); // D-torque sign
    const left = screenRelativeDriveAxes({ x: -1, y: 0 }, fwd(0), basis);
    expect(left.turn).toBeCloseTo(-right.turn, 6); // symmetric, A-torque + sign
    expect(left.turn).toBeGreaterThan(0);
    // desired exactly along forward: full throttle, zero turn; opposite: full reverse.
    const along = screenRelativeDriveAxes({ x: 0, y: -1 }, { x: basis.screenUp[0], z: basis.screenUp[1] }, basis);
    expect(along.throttle).toBeCloseTo(1, 6);
    expect(along.turn).toBeCloseTo(0, 6);
    expect(screenRelativeDriveAxes({ x: 0, y: -1 }, { x: -basis.screenUp[0], z: -basis.screenUp[1] }, basis).throttle).toBeCloseTo(-1);
  });
  it('centred stick and poisoned input read exactly zero, never NaN', () => {
    expect(screenRelativeDriveAxes({ x: 0, y: 0 }, fwd(30), basis)).toEqual({ throttle: 0, turn: 0 });
    const poisoned = screenRelativeDriveAxes({ x: NaN, y: Infinity }, fwd(0), basis);
    expect(Number.isFinite(poisoned.throttle) && Number.isFinite(poisoned.turn)).toBe(true);
    expect(screenRelativeDriveAxes({ x: 1, y: 0 }, { x: NaN, z: NaN }, basis)).toEqual({ throttle: 0, turn: 0 });
  });
  it('touch turret speed ~300 deg/s, roughly 3x the shared mouse speed (human playtest)', () => {
    expect(TOUCH_TURRET_ROTATE_SPEED).toBeGreaterThan((Math.PI * 270) / 180);
    expect(TOUCH_TURRET_ROTATE_SPEED).toBeLessThanOrEqual((Math.PI * 360) / 180);
    expect(TOUCH_TURRET_ROTATE_SPEED).toBeGreaterThan(TURRET_ROTATE_SPEED * 1.4);
  });
  it('mouse turret slew is 180 deg/s (BUG-33: 90 deg/s made 180deg re-aims take 2s)', () => {
    expect(TURRET_ROTATE_SPEED).toBeCloseTo(Math.PI, 12);
    // Worst-case 180deg swing resolves in ~1s, not 2s.
    expect(Math.PI / TURRET_ROTATE_SPEED).toBeLessThanOrEqual(1.01);
    // Touch stays the fast path; mouse stays calmer than touch.
    expect(TURRET_ROTATE_SPEED).toBeLessThan(TOUCH_TURRET_ROTATE_SPEED);
  });
});

function scriptNaN(): number { return Number.NaN; }

describe('short landscape phone touch layout (844x390)', () => {
  it('detects short landscape only (wide + short), not portrait or tall landscape', () => {
    expect(isShortLandscapePhone({ viewportWidthPx: 844, viewportHeightPx: 390 })).toBe(true);
    expect(isShortLandscapePhone({ viewportWidthPx: 390, viewportHeightPx: 844 })).toBe(false);
    expect(isShortLandscapePhone({ viewportWidthPx: 1280, viewportHeightPx: 800 })).toBe(false);
    expect(isShortLandscapePhone({ viewportWidthPx: 844, viewportHeightPx: 481 })).toBe(false);
    expect(isShortLandscapePhone({ viewportWidthPx: Number.NaN, viewportHeightPx: 390 })).toBe(false);
    expect(isShortLandscapePhone({ viewportWidthPx: 844, viewportHeightPx: Number.POSITIVE_INFINITY })).toBe(false);
  });
  it('landscape geometry clears scoreboard/HP/hint/sticks on a 390px-tall screen', () => {
    const css = touchLayoutCss({ viewportWidthPx: 844, viewportHeightPx: 390 });
    expect(css.landscape).toBe(true);
    expect(css.stickBasePx).toBeLessThan(128); // shrunk to fit height
    expect(css.stickTravelPx).toBeLessThan(css.stickBasePx / 2);
    // radar bottom edge (390 - radarBottom) sits below the scoreboard
    // bottom (~111px at top:14 + content): the old portrait lift put it
    // at 88px, overlapping. Radar top (390-190-80=120) must clear it.
    expect(390 - css.radarBottomPx - css.radarSizePx).toBeGreaterThanOrEqual(115);
    expect(css.radarBottomPx).toBeGreaterThan(css.stickBasePx + 40); // above aim stick top zone
    // HP/hint row sits above FIRE (72px at bottom:28) and clear of the
    // stick tops (390-36-96=258): HP bottom edge (390-hpBottomPx=194)
    // must be above 258, i.e. hpBottomPx > 36+stickBasePx=132.
    expect(css.hpBottomPx).toBeGreaterThan(css.firePx + 28);
    expect(css.hpBottomPx).toBeGreaterThan(36 + css.stickBasePx);
    expect(css.hintBottomPx).toBe(css.hpBottomPx); // hint shares the HP row in landscape
    expect(css.killFeedTopPx).toBeLessThan(390 - css.radarBottomPx - css.radarSizePx); // kill feed above radar, no clash
    expect(css.killFeedOnLeft).toBe(true); // landscape: kill feed hangs under the name pill (right edge full)
  });
  it('floating-stick zones are full-height; origins clamp below the lifted HUD (both orientations) (#29953646)', () => {
    // Human directive 2026-12-14: touch ANYWHERE in the stick's
    // screen half spawns it. The old 176/148px bottom bands silently
    // ignored a high (mid-arena) thumb. Occlusion is now guarded by
    // the origin clamp, not zone shallowness: clampFloatingStickOrigin
    // keeps the base top >= the lowest lifted HUD bottom edge
    // (portrait hint 844-240=604, landscape HP row 390-196=194) at ANY
    // thumb height, and the base on-screen — so a mid-arena thumb
    // spawns just BELOW the HUD row instead of over it (or nowhere).
    expect(TOUCH_FLOAT_ZONE_PX).toBeGreaterThanOrEqual(9999);
    expect(TOUCH_FLOAT_ZONE_LANDSCAPE_PX).toBeGreaterThanOrEqual(9999);
    const p = touchLayoutCss({ viewportWidthPx: 390, viewportHeightPx: 844 });
    const l = touchLayoutCss({ viewportWidthPx: 844, viewportHeightPx: 390 });
    expect(p.floatZonePx).toBe(TOUCH_FLOAT_ZONE_PX);
    expect(l.floatZonePx).toBe(TOUCH_FLOAT_ZONE_LANDSCAPE_PX);
    expect(p.hudClearBottomPx).toBe(p.hintBottomPx); // lowest lifted row portrait
    expect(l.hudClearBottomPx).toBe(l.hpBottomPx); // HP/hint row landscape
    const pMinY = floatingStickMinOriginY({ viewportHeightPx: 844, hudClearBottomPx: p.hudClearBottomPx });
    expect(pMinY).toBe(844 - p.hintBottomPx); // 604
    const lMinY = floatingStickMinOriginY({ viewportHeightPx: 390, hudClearBottomPx: l.hudClearBottomPx });
    expect(lMinY).toBe(390 - l.hpBottomPx); // 194
    // A thumb at EVERY height spawns (or clamps) with base top clearing
    // the HUD bottom edge and the base fully on-screen.
    for (const y of [10, 200, 400, 600, 700, 843]) {
      const o = clampFloatingStickOrigin({ clientX: 90, clientY: y, viewportWidthPx: 390, viewportHeightPx: 844, basePx: p.stickBasePx, minOriginY: pMinY });
      expect(o.y - p.stickBasePx / 2, `portrait origin y=${y}: base top must clear hint row`).toBeGreaterThanOrEqual(844 - p.hintBottomPx - 1);
      expect(o.y + p.stickBasePx / 2, `portrait origin y=${y}: base bottom on-screen`).toBeLessThanOrEqual(844 + 1);
      expect(o.x, `portrait origin y=${y}: base on-screen horizontally`).toBeGreaterThanOrEqual(p.stickBasePx / 2);
    }
    for (const y of [10, 100, 190, 300, 389]) {
      const o = clampFloatingStickOrigin({ clientX: 760, clientY: y, viewportWidthPx: 844, viewportHeightPx: 390, basePx: l.stickBasePx, minOriginY: lMinY });
      expect(o.y - l.stickBasePx / 2, `landscape origin y=${y}: base top must clear HP row`).toBeGreaterThanOrEqual(390 - l.hpBottomPx - 1);
      expect(o.y + l.stickBasePx / 2, `landscape origin y=${y}: base bottom on-screen`).toBeLessThanOrEqual(390 + 1);
    }
    // Mid-arena thumb spawns just below the HUD row (not over it, not nowhere).
    const mid = clampFloatingStickOrigin({ clientX: 90, clientY: 380, viewportWidthPx: 390, viewportHeightPx: 844, basePx: p.stickBasePx, minOriginY: pMinY });
    expect(mid.y - p.stickBasePx / 2).toBeGreaterThanOrEqual(603);
    expect(mid.y).toBeGreaterThan(600); // spawned below the row, above the old 176px band top (668)
    expect(mid.y).toBeLessThanOrEqual(844 - 176 + 4); // just below the old band top (668+4 inset) — was unreachable at all
    // A low thumb (in the old band) keeps its exact spawn point.
    const low = clampFloatingStickOrigin({ clientX: 90, clientY: 760, viewportWidthPx: 390, viewportHeightPx: 844, basePx: p.stickBasePx, minOriginY: pMinY });
    expect(low).toEqual({ x: 90, y: 760 });
    // Invalid input never yields NaN or an over-HUD origin (+inf floor
    // clamps to the screen bottom inset = safe side).
    expect(floatingStickMinOriginY({ viewportHeightPx: Number.NaN, hudClearBottomPx: 240 })).toBe(Number.POSITIVE_INFINITY);
    const bad = clampFloatingStickOrigin({ clientX: Number.NaN, clientY: Number.NaN, viewportWidthPx: 390, viewportHeightPx: 844, basePx: 128, minOriginY: Number.POSITIVE_INFINITY });
    expect(Number.isFinite(bad.x) && Number.isFinite(bad.y)).toBe(true);
    expect(bad.y).toBeGreaterThanOrEqual(844 - 240);
  });
  it('floating deflection is measured from the RAW thumb-down point, not the HUD-clamped visual origin (#29953647)', () => {
    // Mid-arena thumb (90,380) on 390x844: visual origin clamps to
    // y=668 (604+64), a 288px offset. Pushing RIGHT from the thumb
    // must read pure right (52,0) — measuring from the clamped origin
    // read up-right (biased by the clamp offset). Pushing UP reads
    // pure up. The knob offset (thumbOrigin - visualOrigin) is what
    // TouchControls adds so the knob still renders under the thumb.
    const p = touchLayoutCss({ viewportWidthPx: 390, viewportHeightPx: 844 });
    const pMinY = floatingStickMinOriginY({ viewportHeightPx: 844, hudClearBottomPx: p.hudClearBottomPx });
    const vis = clampFloatingStickOrigin({ clientX: 90, clientY: 380, viewportWidthPx: 390, viewportHeightPx: 844, basePx: p.stickBasePx, minOriginY: pMinY });
    expect(vis.y).toBeGreaterThan(600); // clamped spawn (unchanged visual invariant)
    const right = floatingStickDeflectionPx({ thumbX: 142, thumbY: 380, thumbOriginX: 90, thumbOriginY: 380, travelPx: p.stickTravelPx });
    expect(right).toEqual({ dxPx: 52, dyPx: 0 }); // pure right — no up-screen bias
    const up = floatingStickDeflectionPx({ thumbX: 90, thumbY: 328, thumbOriginX: 90, thumbOriginY: 380, travelPx: p.stickTravelPx });
    expect(up).toEqual({ dxPx: 0, dyPx: -52 }); // pure up
    // Over-travel saturates radially at the travel radius.
    const far = floatingStickDeflectionPx({ thumbX: 90 + 300, thumbY: 380 - 400, thumbOriginX: 90, thumbOriginY: 380, travelPx: 52 });
    expect(Math.hypot(far.dxPx, far.dyPx)).toBeCloseTo(52, 9);
    expect(far.dyPx).toBeLessThan(0); // direction preserved (up-right)
    // Unclamped spawn (thumb already below HUD row): deflection from
    // the raw point equals deflection from the visual origin — legacy.
    const lowVis = clampFloatingStickOrigin({ clientX: 90, clientY: 760, viewportWidthPx: 390, viewportHeightPx: 844, basePx: p.stickBasePx, minOriginY: pMinY });
    expect(lowVis).toEqual({ x: 90, y: 760 });
    const lowRight = floatingStickDeflectionPx({ thumbX: 142, thumbY: 760, thumbOriginX: 90, thumbOriginY: 760, travelPx: p.stickTravelPx });
    expect(lowRight).toEqual({ dxPx: 142 - lowVis.x, dyPx: 0 });
    // Invalid input reads centred, never NaN.
    expect(floatingStickDeflectionPx({ thumbX: Number.NaN, thumbY: 0, thumbOriginX: 0, thumbOriginY: 0, travelPx: 52 })).toEqual({ dxPx: 0, dyPx: 0 });
    expect(floatingStickDeflectionPx({ thumbX: 10, thumbY: 10, thumbOriginX: 0, thumbOriginY: 0, travelPx: 0 })).toEqual({ dxPx: 0, dyPx: 0 });
    // Source-read guard: ThumbStick measures deflection from the raw
    // thumb origin and consumes the helper (a future edit reverting
    // to origin-relative deflection reintroduces the bias silently).
    const src = readFileSync(resolve(process.cwd(), 'src/components/ui/TouchControls.tsx'), 'utf8');
    expect(src).toContain('floatingStickDeflectionPx');
    expect(src).toContain('thumbOriginRef');
    expect(src).not.toContain('touchStickVector(clientX - o.x, clientY - o.y, travelPx)');
  });
  it('portrait geometry clears sticks/scoreboard on 390x844 (E2E boxes)', () => {
    const css = touchLayoutCss({ viewportWidthPx: 390, viewportHeightPx: 844 });
    expect(css).toMatchObject({
      landscape: false, stickBasePx: 128, stickTravelPx: 52, firePx: 96,
      radarSizePx: 104, hpBottomPx: 280, hintBottomPx: 240, radarBottomPx: 280, killFeedTopPx: 162,
    });
    // portrait clearance (E2E boxes): hint bottom edge (844-180=664)
    // above the stick-label zone (stick top 680, labels to ~700);
    // radar top (844-218-104=522) clear of the scoreboard; p2p below it.
    expect(844 - css.hintBottomPx).toBeLessThan(844 - 36 - css.stickBasePx - 20);
    expect(844 - css.radarBottomPx - css.radarSizePx).toBeGreaterThan(120);
    expect(css.p2pTopPx).toBeGreaterThan(111); // below scoreboard bottom
    // invalid probe falls back to portrait defaults, never landscape
    expect(touchLayoutCss({ viewportWidthPx: Number.NaN, viewportHeightPx: Number.NaN }).landscape).toBe(false);
  });
  it('390x844 HUD renders at full size, never collapsed/occluded underneath (#29953637 Lane 1)', () => {
    // Human playtest 2026-12-14: radar/HP/scoreboard must never be
    // occluded on a real phone. The E2E containment+overlap checks catch
    // boxes sliding off-screen or over each other, but a 1px/collapsed
    // radar still fits inside the viewport and overlaps nothing — so it
    // would pass every geometry check while being invisible. Pin the
    // RENDERED sizes on 390x844 here (design px minus the E2E's 1px
    // sub-pixel tolerance) plus the scoreboard's minimum width, and
    // pin that Hud/MiniMap actually consume the touch-layout sizes.
    const p = touchLayoutCss({ viewportWidthPx: 390, viewportHeightPx: 844 });
    expect(p.radarSizePx).toBe(104);
    expect(p.stickBasePx).toBe(128);
    expect(p.firePx).toBeGreaterThanOrEqual(96); // thumb target, measured live in E2E
    expect(p.scoreboardMinWidthPx).toBeGreaterThanOrEqual(118);
    const hud = readFileSync(resolve(process.cwd(), 'src/components/ui/Hud.tsx'), 'utf8');
    const mini = readFileSync(resolve(process.cwd(), 'src/components/ui/MiniMap.tsx'), 'utf8');
    const scene = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(hud, 'scoreboard must consume the touch min-width').toContain('css.scoreboardMinWidthPx');
    expect(mini, 'radar must stay a square of radarSizePx').toContain('radarSizePx');
    expect(scene, 'GameScene must feed the touch radar size/position to MiniMap').toContain('touchCss.radarSizePx');
    expect(scene).toContain('touchCss.radarBottomPx');
  });
  it('touch scoreboard row cap rebuilds the shipped box height in BOTH orientations (#29953650)', () => {
    // The scoreboard has no max-height: uncapped, every extra player
    // added a 21px row downward over the P2P pill (portrait) / radar
    // (landscape) — the shipped E2E overlap checks only ever saw 3
    // local rows (the two dummies + me). touchLayoutCss now caps the
    // rendered rows; the arithmetic below pins the capped box to the
    // shipped heights the clearances were designed against
    // (portrait: top 14 + 97 = 111 -> p2pTopPx 118; landscape: same
    // 111 -> radar top 120).
    const p = touchLayoutCss({ viewportWidthPx: 390, viewportHeightPx: 844 });
    const l = touchLayoutCss({ viewportWidthPx: 844, viewportHeightPx: 390 });
    expect(p.scoreboardMaxRows).toBe(3); // header-line overflow, see below
    expect(l.scoreboardMaxRows).toBe(3);
    // Row pitch derived from the SHIPPED geometry, not guessed: the
    // 3-row box bottom is 111px (the clearance constants were built
    // against it: `p2pTopPx > 111`, landscape radar test >= 115).
    // Box bottom = top 14 + padding 10 + header ~19.4 + rows*PITCH =>
    // PITCH = (111-43.4)/3 ≈ 22.5px (conservative 23 below).
    // DESIGN (forced by this arithmetic): cap = 3 in BOTH orientations
    // and the overflow count rides INSIDE the header line — a separate
    // `+N more` row-line would make the capped box 4 lines (bottom
    // ~135), breaching p2pTopPx 118 and the landscape radar top 120.
    // So the capped box rebuilds the EXACT shipped 3-row height at
    // any player count; only the header gains `+N`.
    const ROW_PX = 23;
    const boxBottom = (rows: number) => 14 + 10 + 19.4 + rows * ROW_PX;
    for (const total of [4, 11, 25]) { // all over the cap
      const renderedRows = Math.min(total, 3); // header-line overflow adds NO row
      // <=115 (not <=111): pitch 23 is conservative vs the derived
      // 22.5, so bb(3)=112.4 — still 5.6px clear of p2pTopPx 118 and
      // 7.6px clear of the landscape radar top 120.
      expect(boxBottom(renderedRows), `portrait ${total} players`).toBeLessThanOrEqual(p.p2pTopPx); // clears the p2p pill
      expect(boxBottom(renderedRows), `landscape ${total} players`).toBeLessThanOrEqual(390 - l.radarBottomPx - l.radarSizePx); // clears radar top 120
    }
    // Negative control in arithmetic: uncapped heights breach.
    expect(boxBottom(4)).toBeGreaterThan(118); // portrait 4 players uncapped hits the p2p pill
    expect(boxBottom(4)).toBeGreaterThan(120); // landscape 4 players uncapped hits the radar
    // Source guard: Hud slices by the cap and renders the header-line
    // overflow count; GameScene exposes the injection surface.
    const hud = readFileSync(resolve(process.cwd(), 'src/components/ui/Hud.tsx'), 'utf8');
    expect(hud).toContain('css.scoreboardMaxRows');
    expect(hud).toContain('scoreboard-more');
    const scene = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(scene).toContain('__tank2tankInjectRemotes');
  });

  it('touch kill-feed line cap keeps the downward stack off the HP pill (#29953652)', () => {
    // The feed (top-anchored, gap:5 column) stacks DOWNWARD from
    // killFeedTopPx with no height budget — the same growth class as
    // the scoreboard cap above, but on the KILL-rate axis: a busy
    // fight pushes lines every few seconds up to KILL_FEED_MAX=4.
    // Line pitch derived from the shipped pill geometry (fontSize 12
    // + padding 4px*2 + border ~2 + line-height ~15 ≈ 26px pill +
    // 5px gap = 31px pitch, conservative):
    //  - landscape: top 60, HP pill top = 390-196( bottom)-~56(height)
    //    ≈ 138. Uncapped 4 lines bottom at 60+4*31=184 > 138 (OVER
    //    the HP pill); capped 2 lines bottom at 122 < 138 with margin.
    //  - portrait: top 162, lifted HP/radar tops at 844-280=564.
    //    All 4 lines bottom at 286 << 564 — desktop cap ships as-is.
    // State still holds KILL_FEED_MAX lines (pushKillFeedEntry);
    // only the touch RENDER slices (newest-first) — desktop feed
    // behaviour and the 5s expiry are unchanged.
    const p = touchLayoutCss({ viewportWidthPx: 390, viewportHeightPx: 844 });
    const l = touchLayoutCss({ viewportWidthPx: 844, viewportHeightPx: 390 });
    expect(l.killFeedMaxLines).toBe(2);
    expect(p.killFeedMaxLines).toBe(KILL_FEED_MAX);
    const PITCH = 31;
    const feedBottom = (top: number, lines: number) => top + lines * PITCH - 5; // last line: no trailing gap
    // Landscape HP pill top: height bottom offset 196 + pill height
    // (~56: labels + two bars + padding) => top ≈ 390-196-56=138.
    const hpTopLandscape = 390 - l.hpBottomPx - 56;
    expect(feedBottom(l.killFeedTopPx, l.killFeedMaxLines)).toBeLessThan(hpTopLandscape);
    // Negative control in arithmetic: the uncapped desktop cap breaches.
    expect(feedBottom(l.killFeedTopPx, KILL_FEED_MAX)).toBeGreaterThan(hpTopLandscape);
    // Portrait: full desktop cap clears the lifted HP/radar row.
    expect(feedBottom(p.killFeedTopPx, p.killFeedMaxLines)).toBeLessThan(844 - p.hpBottomPx);
    // Source guards: Hud slices by the cap on touch only; GameScene
    // exposes the burst-injection surface for the E2E proof.
    const hud = readFileSync(resolve(process.cwd(), 'src/components/ui/Hud.tsx'), 'utf8');
    expect(hud).toContain('css.killFeedMaxLines');
    const scene = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(scene).toContain('__tank2tankInjectKillFeed');
  });
});

describe('scoreboardVisibleRows (touch cap: local always visible, identity by fighter id #29953653)', () => {
  const R = (id: string, name: string) => ({ id, name });
  it('caps in list order when local already fits; local past the cap is anchored first', () => {
    const rows = [R('local', 'Me'), R('dummy-orange', 'Range Orange'), R('p2', 'Bravo'), R('p3', 'Charlie')];
    expect(scoreboardVisibleRows(rows, 3).map((r) => r.id)).toEqual(['local', 'dummy-orange', 'p2']);
    // Construction-reorder negative: remotes listed before fighters —
    // the legacy plain slice hid MY row behind the cap.
    const reordered = [R('p2', 'Bravo'), R('p3', 'Charlie'), R('p4', 'Delta'), R('local', 'Me')];
    expect(scoreboardVisibleRows(reordered, 3).map((r) => r.id)).toEqual(['local', 'p2', 'p3']);
    // cap = 1: only me renders (never an empty box, never dummies over me)
    expect(scoreboardVisibleRows(reordered, 1).map((r) => r.id)).toEqual(['local']);
    // under cap: untouched order; missing local: plain slice (no invented row)
    expect(scoreboardVisibleRows(rows, 99).map((r) => r.id)).toEqual(rows.map((r) => r.id));
    expect(scoreboardVisibleRows([R('p2', 'Bravo'), R('p3', 'Charlie')], 1).map((r) => r.id)).toEqual(['p2']);
    // height contract: rendered count never exceeds the cap (box rebuilds
    // the shipped 3-row height at ANY player count)
    for (const total of [1, 4, 11, 25]) {
      const many = Array.from({ length: total }, (_, i) => R(`p${i}`, `P${i}`));
      many.push(R('local', 'Me'));
      // under the cap every row renders; at/over it exactly the cap
      expect(scoreboardVisibleRows(many, 3), `${total + 1} players`).toHaveLength(Math.min(total + 1, 3));
      // past the cap the local row anchors first; under it order is untouched
      if (total + 1 > 3) expect(scoreboardVisibleRows(many, 3)[0].id).toBe('local');
    }
  });
  it('duplicate callsigns stay distinct rows (identity is the fighter id, never the name)', () => {
    // Two phones both entered the callsign "Alex": names collide, ids do
    // not. The shipped `key={s.name}` dropped/mismatched one of them.
    const rows = [R('local', 'Alex'), R('p2', 'Alex'), R('p3', 'Bravo')];
    const vis = scoreboardVisibleRows(rows, 3);
    expect(vis.map((r) => r.id)).toEqual(['local', 'p2', 'p3']);
    expect(new Set(vis.map((r) => r.id)).size).toBe(3);
    // invalid caps -> unlimited (desktop contract); fractional floors;
    // input never mutated; non-array reads as empty, never throws
    expect(scoreboardVisibleRows(rows, Number.NaN)).toHaveLength(3);
    expect(scoreboardVisibleRows(rows, 0)).toHaveLength(3);
    expect(scoreboardVisibleRows(rows, Number.POSITIVE_INFINITY)).toHaveLength(3);
    expect(scoreboardVisibleRows(rows, 2.9).map((r) => r.id)).toEqual(['local', 'p2']);
    const before = rows.map((r) => r.id);
    scoreboardVisibleRows(rows, 1);
    expect(rows.map((r) => r.id)).toEqual(before);
    expect(scoreboardVisibleRows(undefined as never, 3)).toEqual([]);
  });
  it('source guard: Hud keys by fighter id, GameScene stamps local/peer ids (#29953653)', () => {
    const hud = readFileSync(resolve(process.cwd(), 'src/components/ui/Hud.tsx'), 'utf8');
    expect(hud).toContain('scoreboardVisibleRows(scores, css.scoreboardMaxRows)');
    expect(hud).toContain('key={s.id ?? s.name}');
    expect(hud).not.toContain('key={s.name}');
    expect(hud).toContain('data-player-id={s.id ?? \'\'}');
    const scene = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(scene).toContain('id: f.key');
    expect(scene).toContain('id: t.peerId');
  });
  it('source guard: pen-target scoreboard rows ride sandboxActive (BUG-QA-AAB-2)', () => {
    // Pen targets force-spawn as fighters at mount (shell sweep needs
    // them), but their meshes mount only while the sandbox is active.
    // The scoreboard must apply the SAME gate: rows in-pen, gone in
    // the arena — otherwise the touch 3-row baseline shifts to 5 and
    // `scoreboard-more` reads +2 before any injection (QA @aab7d77).
    const scene = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(scene).toContain('sandboxActive || !SANDBOX_TARGET_KEYS.has(f.key)');
    expect(scene).toContain('[fighters, remoteRoster, sandboxActive]');
  });
});

describe('homeScreenScale (entry screen fit on short viewports)', () => {
  it('scale 1 on tall viewports, compacted on short landscape, coarse steps', async () => {
    const { homeScreenScale } = await import('./constants');
    expect(homeScreenScale({ viewportWidthPx: 390, viewportHeightPx: 844 })).toBe(1);
    expect(homeScreenScale({ viewportWidthPx: 1280, viewportHeightPx: 800 })).toBe(1);
    expect(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390 })).toBeLessThan(1);
    // shrunk box (447px natural * scale) must fit a 390px-tall screen with margin
    expect(447 * homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390 })).toBeLessThanOrEqual(390 - 16);
    // 440px-tall screens genuinely need compaction (447px box > 440px)
    expect(homeScreenScale({ viewportWidthPx: 360, viewportHeightPx: 440 })).toBeLessThan(1);
    expect(homeScreenScale({ viewportWidthPx: 360, viewportHeightPx: 440 })).toBeGreaterThan(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390 }));
    // 480px-tall screens already fit the 447px box at scale 1
    expect(homeScreenScale({ viewportWidthPx: 360, viewportHeightPx: 480 })).toBe(1);
    // coarse quantization: jitter within one step never changes the scale
    expect(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 392 })).toBe(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390 }));
    // invalid probes fall back to the shipped scale-1 look, never 0/NaN
    expect(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: Number.NaN })).toBe(1);
    expect(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 0 })).toBe(1);
    expect(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: Number.POSITIVE_INFINITY })).toBe(1);
    // Visual-viewport shrink (#29953656 Lane 1): no layout resize /
    // signature flip needed — a finite-positive visualViewport height
    // always wins (keyboard open at 250px in a 390px landscape frame
    // must rescale to fit 250, not stay at the 390 scale and clip).
    expect(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390, visualViewportHeightPx: 250 })).toBeLessThan(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390 }));
    expect(447 * homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390, visualViewportHeightPx: 250 })).toBeLessThanOrEqual(250 - 16);
    // ...even over a TALL layout viewport (keyboard over a portrait page)
    expect(homeScreenScale({ viewportWidthPx: 390, viewportHeightPx: 844, visualViewportHeightPx: 430 })).toBeLessThan(1);
    // invalid visualViewport heights fall back to the layout height
    expect(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390, visualViewportHeightPx: Number.NaN })).toBe(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390 }));
    expect(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390, visualViewportHeightPx: 0 })).toBe(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390 }));
    expect(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390, visualViewportHeightPx: -50 })).toBe(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390 }));
    expect(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390, visualViewportHeightPx: Number.POSITIVE_INFINITY })).toBe(homeScreenScale({ viewportWidthPx: 844, viewportHeightPx: 390 }));
  });
});

describe('isTouchLayoutEnabled', () => {
  it('coarse pointer or any touch points win; narrow width counts; wide mouse-only desktop does not', () => {
    expect(isTouchLayoutEnabled({ coarsePointer: true, maxTouchPoints: 0, viewportWidthPx: 1280 })).toBe(true);
    expect(isTouchLayoutEnabled({ coarsePointer: false, maxTouchPoints: 5, viewportWidthPx: 1280 })).toBe(true);
    expect(isTouchLayoutEnabled({ coarsePointer: false, maxTouchPoints: 0, viewportWidthPx: 390 })).toBe(true);
    expect(isTouchLayoutEnabled({ coarsePointer: false, maxTouchPoints: 0, viewportWidthPx: 1280 })).toBe(false);
    expect(isTouchLayoutEnabled({ coarsePointer: false, maxTouchPoints: 0, viewportWidthPx: 1280.5 })).toBe(false);
  });

  it('signature flips on rotate (portrait<->short-landscape) and touch<->mouse, stable on plain resize', () => {
    const portrait = { coarsePointer: true, maxTouchPoints: 5, viewportWidthPx: 390, viewportHeightPx: 844 };
    const landscape = { coarsePointer: true, maxTouchPoints: 5, viewportWidthPx: 844, viewportHeightPx: 390 };
    const portraitSlightlyBigger = { ...portrait, viewportWidthPx: 393, viewportHeightPx: 851 };
    const desktop = { coarsePointer: false, maxTouchPoints: 0, viewportWidthPx: 1280, viewportHeightPx: 800 };
    const desktopShort = { ...desktop, viewportHeightPx: 390 };
    expect(touchLayoutSignature(portrait)).toBe('touch:portrait');
    expect(touchLayoutSignature(landscape)).toBe('touch:landscape');
    expect(touchLayoutSignature(portrait)).not.toBe(touchLayoutSignature(landscape));
    expect(touchLayoutSignature(portraitSlightlyBigger)).toBe(touchLayoutSignature(portrait));
    expect(touchLayoutSignature(desktop)).toBe('mouse:portrait');
    expect(touchLayoutSignature(desktopShort)).toBe('mouse:portrait');
  });
});

describe('ipfsHudSummary (visible IPFS diagnostics in the P2P pill)', () => {
  const CID = 'bafybeig54hnymrptjzscadwxop753mroe343g62abqt7eleqgjzz3f2zjy';
  it('seeded peer: full wording with served/fetched + short CID, compact counts', () => {
    const s = ipfsHudSummary({ ipfsCid: CID, ipfsSeeded: true, blocksServed: 12, blocksFetched: 3 });
    expect(s).toMatchObject({ hasCid: true, seeded: true, served: 12, fetched: 3 });
    expect(s.text).toBe(`IPFS seeding · served 12 · fetched 3 · ${CID.slice(0, 10)}…${CID.slice(-4)}`);
    expect(s.compactText).toBe('IPFS 12↑/3↓');
    expect(s.shortCid).toBe(`${CID.slice(0, 10)}…${CID.slice(-4)}`);
  });
  it('fetching peer (CID known, not yet seeded): honest fetching wording', () => {
    const s = ipfsHudSummary({ ipfsCid: CID, ipfsSeeded: false, blocksServed: 0, blocksFetched: 2 });
    expect(s.text).toContain('IPFS fetching · fetched 2 ·');
    expect(s.text).not.toContain('seeding');
    expect(s.compactText).toBe('IPFS 0↑/2↓');
  });
  it('no CID (local relay / dev origin): idle in both wordings, never an invented CID', () => {
    for (const input of [null, undefined, {}, { ipfsCid: null }, { ipfsCid: '   ' }, { ipfsCid: '', ipfsSeeded: true, blocksServed: 9 }]) {
      const s = ipfsHudSummary(input);
      expect(s.text).toBe('IPFS idle');
      expect(s.compactText).toBe('IPFS idle');
      expect(s.hasCid).toBe(false);
      expect(s.shortCid).toBe('');
    }
  });
  it('BUG-20 deadline-cut walk reads partial, never plain seeding', () => {
    const s = ipfsHudSummary({ ipfsCid: CID, ipfsSeeded: true, ipfsWalkIncomplete: true, ipfsBlocksSeeded: 7, blocksServed: 12, blocksFetched: 3 });
    expect(s).toMatchObject({ hasCid: true, seeded: true, partial: true, blocksSeeded: 7, served: 12, fetched: 3 });
    expect(s.text).toBe(`IPFS partial seed (7 blocks) · served 12 · fetched 3 · ${CID.slice(0, 10)}…${CID.slice(-4)}`);
    expect(s.text).not.toContain('IPFS seeding');
    expect(s.compactText).toBe('IPFS partial 12↑/3↓');
    // completed walk (incomplete === false) keeps the plain seeding wording
    const done = ipfsHudSummary({ ipfsCid: CID, ipfsSeeded: true, ipfsWalkIncomplete: false, ipfsBlocksSeeded: 32, blocksServed: 1, blocksFetched: 2 });
    expect(done.partial).toBe(false);
    expect(done.text).toContain('IPFS seeding');
    expect(done.compactText).toBe('IPFS 1↑/2↓');
  });
  it('partial without a known block count omits the parenthetical; invalid count sanitizes to 0', () => {
    const s = ipfsHudSummary({ ipfsCid: CID, ipfsSeeded: true, ipfsWalkIncomplete: true, ipfsBlocksSeeded: Number.NaN, blocksServed: 0, blocksFetched: 2 });
    expect(s.partial).toBe(true);
    expect(s.blocksSeeded).toBe(0);
    expect(s.text).toContain('IPFS partial seed · served 0 · fetched 2 ·');
    expect(s.text).not.toContain('NaN');
  });
  it('incomplete flag alone never upgrades a fetching/idle peer to partial', () => {
    const fetching = ipfsHudSummary({ ipfsCid: CID, ipfsSeeded: false, ipfsWalkIncomplete: true, blocksFetched: 2 });
    expect(fetching.partial).toBe(false);
    expect(fetching.text).toContain('IPFS fetching');
    const idle = ipfsHudSummary({ ipfsWalkIncomplete: true, ipfsSeeded: true });
    expect(idle.partial).toBe(false);
    expect(idle.text).toBe('IPFS idle');
  });
  it('short CID is shown whole; invalid counts sanitize to non-negative integers', () => {
    const s = ipfsHudSummary({ ipfsCid: 'bafyabc', ipfsSeeded: true, blocksServed: Number.NaN, blocksFetched: -4 });
    expect(s.shortCid).toBe('bafyabc');
    expect(s.text).toBe('IPFS seeding · served 0 · fetched 0 · bafyabc');
    const f = ipfsHudSummary({ ipfsCid: CID, ipfsSeeded: true, blocksServed: 7.9, blocksFetched: Number.POSITIVE_INFINITY });
    expect(f.served).toBe(7);
    expect(f.fetched).toBe(0);
    expect(f.text).not.toContain('Infinity');
    expect(f.text).not.toContain('NaN');
  });
});

describe('netErrorDisplayText (P2P pill error render cap #29953664)', () => {
  it('short errors render whole (trimmed); long errors cap at 80 chars with ellipsis; invalid reads empty', async () => {
    const { netErrorDisplayText, NET_ERROR_DISPLAY_MAX_CHARS } = await import('./constants');
    expect(NET_ERROR_DISPLAY_MAX_CHARS).toBe(80);
    expect(netErrorDisplayText('bootstrap dial failed: /dns4/x/tcp/8453/wss')).toBe('bootstrap dial failed: /dns4/x/tcp/8453/wss');
    expect(netErrorDisplayText('  padded  ')).toBe('padded');
    const long = `bootstrap dial failed: ${'/ip4/143.47.53.175/tcp/4001/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ '.repeat(4)}`;
    const capped = netErrorDisplayText(long);
    expect(capped.length).toBe(80);
    expect(capped.endsWith('…')).toBe(true);
    expect(capped.startsWith('bootstrap')).toBe(true); // 18 chars keeps the head word
    // exactly at cap: whole; one over: capped
    expect(netErrorDisplayText('x'.repeat(80))).toHaveLength(80);
    expect(netErrorDisplayText('x'.repeat(80))).not.toContain('…');
    expect(netErrorDisplayText('x'.repeat(81))).toHaveLength(80);
    expect(netErrorDisplayText('x'.repeat(81)).endsWith('…')).toBe(true);
    for (const bad of [undefined, null, '', '   ', 42 as never, {} as never]) {
      expect(netErrorDisplayText(bad)).toBe('');
    }
  });
  it('source guard: Hud renders capped text only, full string stays in title; GameScene e2e surface (#29953664)', () => {
    const hud = readFileSync(resolve(process.cwd(), 'src/components/ui/Hud.tsx'), 'utf8');
    expect(hud).toContain('netErrorDisplayText(netStatus.error)');
    expect(hud).toContain('title={netStatus.error}');
    expect(hud).not.toContain('>{netStatus.error}</span>');
    const scene = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(scene).toContain('__tank2tankInjectNetError');
  });
});

describe('netErrorTouchText (tight touch cap, measured 844x390 overlap at 80 #29953664)', () => {
  it('caps at 18 chars with ellipsis; short/invalid pass through; Hud wires touch branch', async () => {
    const { netErrorTouchText, NET_ERROR_TOUCH_MAX_CHARS } = await import('./constants');
    expect(NET_ERROR_TOUCH_MAX_CHARS).toBe(18);
    expect(netErrorTouchText('dial failed')).toBe('dial failed'); // short errors render whole
    expect(netErrorTouchText('bootstrap dial failed: /dns4/x')).toBe('bootstrap dial fa…'); // >18 still caps
    const long = 'bootstrap dial failed: ' + '/ip4/143.47.53.175/tcp/4001/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ '.repeat(3);
    const capped = netErrorTouchText(long);
    expect(capped.length).toBe(18);
    expect(capped.endsWith('…')).toBe(true);
    expect(capped.startsWith('bootstrap')).toBe(true); // 18 chars keeps the head word
    for (const bad of [undefined, null, '', '   ']) expect(netErrorTouchText(bad)).toBe('');
    expect((await import('./constants')).TOUCH_P2P_PILL_MAX_WIDTH_VW).toBe(42);
    const hud = readFileSync(resolve(process.cwd(), 'src/components/ui/Hud.tsx'), 'utf8');
    expect(hud).toContain('TOUCH_P2P_PILL_MAX_WIDTH_VW');
    expect(hud).toContain('netErrorTouchText(netStatus.error)');
    expect(hud).toContain('touchLayout ? netErrorTouchText');
  });
});

describe('touch HUD pill truncation (QA @82d815a P3: name + P2P pills clipped mid-word at 390x844)', () => {
  it('source guard: identity pill caps/truncates on touch, desktop keeps LVL suffix; P2P pill renders compact touch wording, desktop full wording', () => {
    const hud = readFileSync(resolve(process.cwd(), 'src/components/ui/Hud.tsx'), 'utf8');
    // identity: 38vw cap + ellipsis name with full name in title; LV.1 suffix yields in portrait only
    expect(hud).toContain("maxWidth: '38vw'");
    expect(hud).toContain('data-testid="player-name"');
    expect(hud).toContain('title={playerName}');
    expect(hud).toContain("(!touchLayout || css.landscape)");
    // P2P: touch short state words + compact count, full wording in pill title; desktop branches untouched
    // UX STEER 2026-12-16: wording now comes from the pure p2pHudLabel
    // helper (solo/relayed/direct states); touch short forms still work.
    expect(hud).toContain('p2pHudLabel(netStatus, touchLayout)');
    expect(hud).not.toContain('RELAY ONLY');
    expect(hud).toContain('data-testid="p2p-count"');
    expect(hud).toContain("title={`${netStatus.playerPeers} player");
    expect(hud).not.toContain("{touchLayout ? '' : ` · ${netStatus.relayPeers}");
  });
});

describe('p2pHudLabel/p2pHudState (UX STEER 2026-12-16: honest solo/relayed/direct pill)', () => {
  const ud = undefined;
  it('online + 0 players reads solo (Connected waiting), never RELAY ONLY', () => {
    for (const input of [
      { state: 'online', playerPeers: 0, transports: ['wss'] },
      { state: 'online', playerPeers: ud, transports: ['circuit-relay'] },
      { state: 'online', playerPeers: -2, transports: [] },
      { state: 'online', playerPeers: NaN },
    ] as const) {
      expect(p2pHudState(input)).toBe('solo');
      expect(p2pHudLabel(input)).toBe('Connected (waiting for players)');
      expect(p2pHudLabel(input, true)).toBe('SOLO');
    }
  });
  it('>=1 player without direct WebRTC reads relayed (incl. webrtc-direct to Kubo)', () => {
    for (const input of [
      { state: 'online', playerPeers: 1, transports: ['circuit-relay', 'wss'] },
      { state: 'online', playerPeers: 2, transports: ['webrtc-direct'] },
      { state: 'online', playerPeers: 1, transports: ['webrtc-direct', 'webtransport'] },
      { state: 'online', playerPeers: 1, joinDiag: { directWebrtcPeers: 0 } },
      { state: 'online', playerPeers: 1, connEvidence: [{ directWebrtc: false }] },
    ] as const) {
      expect(p2pHudState(input)).toBe('relayed');
      expect(p2pHudLabel(input)).toBe('P2P (relayed)');
      expect(p2pHudLabel(input, true)).toBe('P2P RELAYED');
    }
  });
  it('>=1 direct WebRTC (any honest signal) reads direct', () => {
    for (const input of [
      { state: 'online', playerPeers: 1, transports: ['webrtc'] },
      { state: 'online', playerPeers: 1, transports: ['circuit-relay', 'webrtc'] },
      { state: 'online', playerPeers: 1, joinDiag: { directWebrtcPeers: 1 } },
      { state: 'online', playerPeers: 1, directWebrtcPeers: 2 },
      { state: 'online', playerPeers: 1, connEvidence: [{ directWebrtc: true }] },
      { state: 'online', playerPeers: 1.9, joinDiag: { directWebrtcPeers: 1 } },
    ] as const) {
      expect(p2pHudState(input)).toBe('direct');
      expect(p2pHudLabel(input)).toBe('P2P (direct)');
      expect(p2pHudLabel(input, true)).toBe('P2P DIRECT');
    }
  });
  it('non-online states keep their labels; garbage never reads direct/solo', () => {
    expect(p2pHudLabel({ state: 'error', playerPeers: 3, transports: ['webrtc'] })).toBe('P2P ERROR');
    expect(p2pHudLabel({ state: 'offline' })).toBe('P2P OFFLINE');
    expect(p2pHudLabel({ state: 'connecting', playerPeers: 1 })).toBe('P2P CONNECTING…');
    expect(p2pHudLabel(null)).toBe('P2P CONNECTING…');
    expect(p2pHudLabel(undefined, true)).toBe('CONNECTING…');
    expect(p2pHudLabel({ state: 'error' }, true)).toBe('ERROR');
    expect(p2pHudLabel({ state: 'offline' }, true)).toBe('OFFLINE');
    expect(p2pHudState({ state: 'online', playerPeers: 1, transports: ['WebRTC'] })).toBe('relayed'); // exact label only
  });
});

describe('joinStageFor sandbox-exit grace (UX STEER 2026-12-16: bounded 3s, never on direct WebRTC)', () => {
  const withPlayers = { peerId: 'x', relayPeers: 1, playerPeers: 1, topicPeers: 2, transports: ['circuit-relay'] };
  const soloTopic = { peerId: 'x', relayPeers: 1, playerPeers: 0, topicPeers: 3, transports: ['wss'] };
  it('grace constant is inside the mandated 2-4s bound', () => {
    expect(JOIN_PEER_GRACE_MS).toBeGreaterThanOrEqual(2_000);
    expect(JOIN_PEER_GRACE_MS).toBeLessThanOrEqual(4_000);
  });
  it('players hold in topic until grace elapses, then ready (relayed-only still enters)', () => {
    const at = (nowMs: number) => joinStageFor({ elapsedMs: 1000, sceneReady: true, status: withPlayers, nowMs, playersFirstSeenAtMs: 10_000 });
    expect(at(10_000)).toMatchObject({ stage: 'topic', unlocked: false });
    expect(at(10_000 + JOIN_PEER_GRACE_MS - 1)).toMatchObject({ stage: 'topic', unlocked: false });
    expect(at(10_000 + JOIN_PEER_GRACE_MS)).toMatchObject({ stage: 'ready', unlocked: true });
    expect(at(10_000 + 60_000)).toMatchObject({ stage: 'ready', unlocked: true });
  });
  it('direct WebRTC fast-tracks the grace (never blocks without it: bounded grace still applies)', () => {
    const direct = { ...withPlayers, transports: ['webrtc'], directWebrtcPeers: 1 };
    // Direct WebRTC already landed inside the window => enter immediately.
    expect(joinStageFor({ elapsedMs: 0, sceneReady: true, status: direct, nowMs: 10_001, playersFirstSeenAtMs: 10_000 })).toMatchObject({ stage: 'ready', unlocked: true });
    expect(joinStageFor({ elapsedMs: 0, sceneReady: true, status: { ...withPlayers, transports: ['circuit-relay', 'webrtc'] }, nowMs: 10_001, playersFirstSeenAtMs: 10_000 })).toMatchObject({ stage: 'ready', unlocked: true });
    // No webrtc yet => bounded grace honored, then ready (never blocks forever).
    expect(joinStageFor({ elapsedMs: 0, sceneReady: true, status: withPlayers, nowMs: 10_001, playersFirstSeenAtMs: 10_000 })).toMatchObject({ stage: 'topic', unlocked: false });
    expect(joinStageFor({ elapsedMs: 0, sceneReady: true, status: withPlayers, nowMs: 10_000 + JOIN_PEER_GRACE_MS + 1, playersFirstSeenAtMs: 10_000 })).toMatchObject({ stage: 'ready', unlocked: true });
  });
  it('solo/topic-only entry is immediate; unstamped callers fail open (no soft-lock)', () => {
    expect(joinStageFor({ elapsedMs: 0, sceneReady: true, status: soloTopic, nowMs: 10_001, playersFirstSeenAtMs: 10_000 })).toMatchObject({ stage: 'ready', unlocked: true });
    expect(joinStageFor({ elapsedMs: 0, sceneReady: true, status: withPlayers })).toMatchObject({ stage: 'ready', unlocked: true });
    expect(joinStageFor({ elapsedMs: 0, sceneReady: true, status: withPlayers, nowMs: NaN, playersFirstSeenAtMs: 10_000 })).toMatchObject({ stage: 'ready', unlocked: true });
    expect(joinStageFor({ elapsedMs: 0, sceneReady: true, status: withPlayers, nowMs: 10_001, playersFirstSeenAtMs: null })).toMatchObject({ stage: 'ready', unlocked: true });
    expect(joinStageFor({ elapsedMs: 0, sceneReady: true, status: withPlayers, nowMs: 10_001, playersFirstSeenAtMs: Infinity })).toMatchObject({ stage: 'ready', unlocked: true });
  });
  it('GameScene stamps first-seen and clears it on retry (source guard)', () => {
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(gs).toContain('playersFirstSeenAtRef');
    expect(gs).toContain('playersFirstSeenAtMs: playersFirstSeenAtRef.current');
    expect(gs).toContain('playersFirstSeenAtRef.current = null');
  });
});

describe('netErrorHintText (BUG-34 node-start capability hint, Lane-1 half)', () => {
  const START_WT =
    'UnsupportedListenAddressesError: Some configured addresses failed to be listened on: [/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiBAbidjW3wXQjK7ih4wZ7bKcl/src/components/ui/Hud.tsx, /ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiBAbidjW3wXQjK7ih4wZ7bKcl/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ/p2p-circuit]';
  const START_RTC =
    'UnsupportedListenAddressesError: Some configured addresses failed to be listened on: [/webrtc]';
  it('names the actually-missing capability only on the node-start listen failure, with the update remedy and no flag recipe', async () => {
    const { netErrorHintText, NET_ERROR_UNSUPPORTED_HINT } = await import('./constants');
    // WT absent + WT listen failure -> the named-capability remedy
    const hint = netErrorHintText(START_WT, { webTransport: false, rtcPeerConnection: true });
    expect(hint).toBe(NET_ERROR_UNSUPPORTED_HINT);
    expect(hint).toContain('WebTransport');
    expect(hint).toContain('Safari');
    expect(hint).toContain('flag');
    expect(hint).not.toContain('brave://');
    expect(hint).not.toContain('chrome://');
    // same error, capability PRESENT (Chromium transient) -> plain capped excerpt, no remedy
    expect(netErrorHintText(START_WT, { webTransport: true, rtcPeerConnection: true })).not.toBe(NET_ERROR_UNSUPPORTED_HINT);
    expect(netErrorHintText(START_WT, { webTransport: true, rtcPeerConnection: true })).toBe(netErrorHintText(START_WT, { webTransport: true, rtcPeerConnection: true }, false));
    // RTC absent + RTC-only listen failure -> WebRTC remedy
    expect(netErrorHintText(START_RTC, { webTransport: true, rtcPeerConnection: false })).toContain('WebRTC');
    expect(netErrorHintText(START_RTC, { webTransport: true, rtcPeerConnection: false })).toContain('RTCPeerConnection');
    // omitted caps read real globals: vitest/Node has no WebTransport global -> Safari-class hint
    expect(netErrorHintText(START_WT)).toBe(NET_ERROR_UNSUPPORTED_HINT);
  });
  it('non-start errors always fall back to the capped excerpt (80 desktop / 18 touch); invalid reads empty', async () => {
    const { netErrorHintText, netErrorDisplayText, netErrorTouchText } = await import('./constants');
    const dial = 'bootstrap dial failed: ' + '/ip4/143.47.53.175/tcp/4001/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ '.repeat(3);
    expect(netErrorHintText(dial, { webTransport: false })).toBe(netErrorDisplayText(dial));
    expect(netErrorHintText(dial, { webTransport: false }).length).toBeLessThanOrEqual(80);
    expect(netErrorHintText(dial, { webTransport: false }, true)).toBe(netErrorTouchText(dial));
    expect(netErrorHintText(dial, { webTransport: false }, true).length).toBeLessThanOrEqual(18);
    // even a WebTransport-mentioning DIAL error is not a start failure
    expect(netErrorHintText('bootstrap dial failed: /webtransport/certhash/x', { webTransport: false })).toContain('bootstrap dial failed');
    for (const bad of [undefined, null, '', '   ']) expect(netErrorHintText(bad, { webTransport: false })).toBe('');
  });
  it('source guard: Hud renders the hint span only when it differs from the excerpt; README carries the browser matrix', async () => {
    const hud = readFileSync(resolve(process.cwd(), 'src/components/ui/Hud.tsx'), 'utf8');
    expect(hud).toContain('netErrorHintText');
    expect(hud).toContain('data-testid="p2p-error-hint"');
    expect(hud).toContain('errorHint !== errorExcerpt');
    const readme = readFileSync(resolve(process.cwd(), 'README.md'), 'utf8');
    expect(readme).toContain('Browser support');
    expect(readme).toContain('Safari');
    expect(readme).toContain('26.4');
    expect(readme).toContain('no flags to flip'); // works-by-default; the only flags mention is the negation
  });
});

describe('touchFireHeld / touchFiring (FIRE button pointer-set discipline)', () => {
  it('hold is on iff at least one pointer is held; releasing one of two keeps firing', () => {
    const held = new Set<number>();
    expect(touchFireHeld(held)).toBe(false);
    held.add(7);
    expect(touchFireHeld(held)).toBe(true);
    held.add(9); // second finger taps the button mid-hold
    held.delete(9); // ...and lifts: must NOT cancel finger 7's hold (QA LOW)
    expect(touchFireHeld(held)).toBe(true);
    held.delete(7);
    expect(touchFireHeld(held)).toBe(false);
  });
  it('firing is the FIRE button ONLY — aim-stick push never fires (2026-12-14)', () => {
    expect(touchFiring(false)).toBe(false);
    expect(touchFiring(true)).toBe(true);
  });
  it('banned remnants stay deleted: no push-to-fire threshold, no tank-relative drive (#29953632)', () => {
    // Fingerprint guard: if a future edit re-adds TOUCH_AIM_FIRE_MAGNITUDE
    // or the legacy tank-relative touchDriveAxes export, this fails and
    // forces a deliberate human-reviewed decision instead of a quiet
    // regression of the 2026-12-14 playtest fixes. Reading the source
    // (not the import surface) also catches a re-add that nothing imports.
    const src = readFileSync(resolve(process.cwd(), 'src/constants.ts'), 'utf8');
    expect(src).not.toContain('export const TOUCH_AIM_FIRE_MAGNITUDE');
    expect(src).not.toContain('export function touchDriveAxes');
    expect(src).not.toContain('_aimPushingToFire');
    // touchFiring is single-argument: an aim input cannot sneak back in
    // as a second parameter without breaking this arity pin.
    expect(touchFiring.length).toBe(1);
  });
});

describe('floor grid sizes (finer tile grid, cell-aligned majors)', () => {
  it('major lines sit on maze cell edges; 4 minor tiles per cell', () => {
    // QA P3 @0c27431: the old (2u, 12u) pairing put majors every TWO
    // cells and the fine grid was near-invisible at gameplay zoom.
    // #29953705 over-corrected to 16/cell (0.375u) on a cross-frame
    // scale premise. #29953710 Lane 1 re-measure (fresh ref-pose @HEAD
    // vs arena-view.jpg floor crops, tank-normalised): the reference
    // NEVER had a micro-grid — its only lines are ~1.7u diamonds
    // (~3.5 tiles per 6u cell, ~2.5px lines @2000px), while 0.375u
    // rendered as a sub-pixel aliasing veil (~4.5x ref line density,
    // grey-hazy floor vs ref near-white (239,240,245)). Hence 4/cell
    // = 1.5u: ~28px tiles at 720p overview, fully-resolved lines.
    expect(GRID_MAJOR_SIZE).toBe(CELL);
    expect(GRID_MINOR_SIZE).toBeCloseTo(CELL / 8); // 0.75u (#29953741 fine ref diamonds; was CELL/4)
    expect(GRID_MAJOR_SIZE / GRID_MINOR_SIZE).toBe(8); // (#29953741 8 minors/cell; was 4)
    expect(GRID_MINOR_SIZE).toBeGreaterThan(CELL / 16); // #29953741 above the retired 0.375u micro-mesh (CELL/16)
  });
  it('InfiniteGridHelper carries the configured sizes/colour/fade', () => {
    const helper = new InfiniteGridHelper(GRID_MINOR_SIZE, GRID_MAJOR_SIZE, GRID_COLOR, GRID_FADE_DISTANCE);
    const u = (helper.material as THREE.ShaderMaterial).uniforms;
    expect(u.uSize1.value).toBe(GRID_MINOR_SIZE);
    expect(u.uSize2.value).toBe(GRID_MAJOR_SIZE);
    expect(u.uDistance.value).toBe(GRID_FADE_DISTANCE);
    expect(u.uColor.value.getHex()).toBe(GRID_COLOR);
    helper.geometry.dispose();
    (helper.material as THREE.ShaderMaterial).dispose();
  });
  it('invalid sizes fall back in the helper instead of vanishing/blowing up', () => {
    // size 0 would divide by zero in the shader's getGrid(); the helper
    // must substitute its defaults (10/100) for any non-positive size.
    const helper = new InfiniteGridHelper(0, -12, GRID_COLOR, GRID_FADE_DISTANCE);
    const u = (helper.material as THREE.ShaderMaterial).uniforms;
    expect(u.uSize1.value).toBe(10);
    expect(u.uSize2.value).toBe(100);
    helper.geometry.dispose();
    (helper.material as THREE.ShaderMaterial).dispose();
  });
});

describe('touchInputEpoch (BUG-QAE230-1: held stick must not survive death gate)', () => {
  it('invalidate centres every stick and advances the epoch monotonically', async () => {
    const { touchInput, touchInputEpoch: e0, invalidateTouchInputEpoch, resetTouchInput } = await import('./helpers/touchInput');
    touchInput.drive.x = 0.8; touchInput.drive.y = -0.6; touchInput.drive.active = true;
    touchInput.aim.x = -0.4; touchInput.firing = true; touchInput.aimTouched = true;
    invalidateTouchInputEpoch();
    expect(touchInput.drive).toEqual({ x: 0, y: 0, active: false });
    expect(touchInput.aim.active).toBe(false);
    expect(touchInput.firing).toBe(false);
    expect(touchInput.aimTouched).toBe(false);
    const { touchInputEpoch: e1 } = await import('./helpers/touchInput');
    expect(e1).toBeGreaterThan(e0);
    // Reset alone must NOT advance the epoch (blur clears sticks but
    // the life did not change — only death/respawn invalidates).
    resetTouchInput();
    const { touchInputEpoch: e2 } = await import('./helpers/touchInput');
    expect(e2).toBe(e1);
  });
  it('GameScene respawn claims fightersRef synchronously + invalidates touch epoch on alive flip', () => {
    const gs = readFileSync(resolve(__dirname, 'components/GameScene.tsx'), 'utf8');
    // Ref-first claim: the 200ms ticker must see alive=true on its
    // NEXT read even before React commits — a setFighters-only claim
    // re-teleported ~200ms later (heading err π/2, phantom 21.9u).
    expect(gs).toContain('fightersRef.current = { ...fightersRef.current, [key]: claimedState }');
    expect(gs).toContain('if (claimed?.alive) return;');
    expect(gs).toContain('invalidateTouchInputEpoch()');
    const tc = readFileSync(resolve(__dirname, 'hooks/useTankControls.ts'), 'utf8');
    expect(tc).toContain('lastEpochRef.current !== touchInputEpoch');
    expect(tc).toContain('resetTouchInput()');
  });
});

describe('keysAreStuck (latched drive keys must not survive the alive gate)', () => {
  it('a latched key with the gate down is stuck; releasing it clears the verdict', () => {
    const keys: Record<string, boolean> = { w: true };
    expect(keysAreStuck(keys, false)).toBe(true); // death window: latch held
    expect(keysAreStuck({ w: false }, false)).toBe(false); // keyup heard -> clean
    expect(keysAreStuck({}, false)).toBe(false);
    expect(keysAreStuck(null, false)).toBe(false);
    expect(keysAreStuck(undefined, false)).toBe(false);
  });
  it('while the gate is up a latch is legitimate input, never stuck', () => {
    expect(keysAreStuck({ w: true }, true)).toBe(false);
    expect(keysAreStuck({ w: true, a: true }, true)).toBe(false);
  });
});

describe('road wheels legible at overview zoom (QA P3 @0c27431)', () => {
  const luminance = (hex: string): number => {
    const c = new THREE.Color(hex);
    return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  };
  it('pale wheel discs contrast strongly against the charcoal tread slab', () => {
    // Reference: pale discs + dark hub on charcoal. The old #454b54 wheel
    // on #2b2f36 tread read as a solid slab — keep a wide luminance gap.
    // #29953755: near-white #e8ecf0 (lum ~0.92) merged into a white strip
    // at spawn zoom (QA @9e8ec89); mid-grey #9aa3ab (lum 0.634) keeps a
    // >0.35 gap to tread/hub AND reads as discrete grey discs like ref.
    expect(WHEEL_COLOR).toBe('#9aa3ab'); // #29953755 mid-grey ref discs (was '#e8ecf0' white-strip merge, QA @9e8ec89)
    expect(WHEEL_BOLT_OFFSET).toBeCloseTo(WHEEL_RADIUS * 0.72, 12); // #29953755 (was 0.68)
    expect(WHEEL_CORNER_BOLT_OFFSET).toBeCloseTo(WHEEL_CORNER_RADIUS * 0.72, 12); // #29953755 (was 0.68)
    expect(luminance(WHEEL_COLOR) - luminance(TREAD_COLOR)).toBeGreaterThan(0.3); // LINEAR lum (THREE.Color): mid-grey 0.360-0.028=0.332 (was >0.4 near-white)
    expect(luminance(WHEEL_COLOR) - luminance(WHEEL_HUB_COLOR)).toBeGreaterThan(0.28); // LINEAR: 0.360-0.050=0.310
  });
  it('hub is a smaller cap protruding past the wheel face', () => {
    expect(WHEEL_HUB_RADIUS).toBeGreaterThan(0);
    expect(WHEEL_HUB_RADIUS).toBeLessThan(WHEEL_RADIUS);
    expect(WHEEL_HUB_THICKNESS).toBeGreaterThan(WHEEL_THICKNESS);
  });
});

describe('maze walls read against the white floor (QA P3 @ca83ceb)', () => {
  const luminance = (hex: string): number => {
    const c = new THREE.Color(hex);
    return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  };
  it('wall grey is clearly darker than the white floor and the grid lines', () => {
    // QA: walls were "very pale vs ref gray" — old #d9dde2 (~0.72) was even
    // LIGHTER than the #d3d8de grid (~0.80) and only ~0.28 below white, so
    // chunky rounded walls washed into the floor at overview zoom. Pin the
    // reference ordering floor(white) > grid > walls with a wide gap.
    const wall = luminance(WALL_COLOR);
    const grid = luminance('#c9d1db');
    // #29953670/#29953677 Lane 1 side-by-side vs arena-view.jpg: the
    // reference walls are PALE slabs (near-white tops, light-grey sides),
    // separated from the floor by soft shadows rather than a dark fill —
    // #8b95a3 read as heavy mid-grey bars and #a9b2bd still rendered
    // distinctly blue-grey in the fps-probe frame. Keep a safe gap below
    // the grid lines (the flat top still reads via sun+shadow) but stop
    // pinning the darker greys.
    expect(1 - wall).toBeGreaterThan(0.2); // vs white clear colour
    expect(grid - wall).toBeGreaterThan(0.05); // walls still below grid lines
    expect(wall).toBeLessThan(luminance('#ccd3df')); // below the washed-out pale (#29953680)
    // #29953697 Lane 1 measured step: at the shipped rig the #bfc7d5 slab's
    // sunlit faces clipped to 254-255 (58-60% of wall-region neutral pixels,
    // juice-idle census) vs the reference tops ~240 / flanks 200-235 — the
    // albedo + WALL_ENVMAP_INTENSITY cut is pins' job now. Still paler than
    // the prior #a9b2bd blue-grey read and still below the grid lines.
    expect(WALL_COLOR).toBe('#a2a8ab'); // #29953710 census grey (HEAD flanks 210/top 247 vs ref 203-210/240)
    expect(wall).toBeGreaterThan(luminance('#8b95a3')); // #29953697: paler than the heavy #8b95a3 bars, darker than the clipped #bfc7d5
    // #29953697 census (juice-idle vs arena-view.jpg, same-frame): ours wall
    // median (220,222,227) B-R=+7 rendered but albedo B-R was +33 (#9fb0c0) —
    // the blue cast is albedo-borne (warm sun washes it back out). NEUTRAL
    // step: #a9b0b4 keeps the SAME 0.68 luminance (tops stay <250 un-clipped)
    // at B-R=+11, in the ref wall band (~+8). NC: #9fb0c0 fails B-R pin.
    const wc = WALL_COLOR.replace('#', '');
    const wbr = parseInt(wc.slice(4, 6), 16) - parseInt(wc.slice(0, 2), 16); // raw sRGB channels (THREE.Color would give linear-space)
    expect(wbr).toBeLessThanOrEqual(14);
    expect(wbr).toBeGreaterThanOrEqual(4); // faint cool, not warm-grey
    // #29953710: ONE census step darker than #29953697's band (HEAD rendered
    // flanks 210 / tops 247 vs ref 203-210 / ~240; albedo lum .652 renders
    // ~ -6). Band widened -0.02 -> -0.05 below #9fb0c0; NC: #a9b0b4 fails both.
    expect(wall).toBeGreaterThanOrEqual(luminance('#9fb0c0') - 0.05);
    expect(wall).toBeLessThanOrEqual(luminance('#9fb0c0') - 0.005); // darker than #29953697 band floor
  });
});

describe('radar palette wired + walls contrast on the white disc (QA P3 @002970d)', () => {
  const luminance = (hex: string): number => {
    const c = new THREE.Color(hex);
    return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  };
  it('wall grey is well below the near-white radar background (was pale #c9ced6, washed out)', () => {
    // MiniMap filled walls #c9ced6 on rgba(255,255,255,0.92) — ~0.18 luminance gap,
    // unreadable at 104-160px. Pin a wide gap so the maze reads on the radar.
    expect(luminance('#ffffff') - luminance(MINIMAP_WALL_DOT_COLOR)).toBeGreaterThan(0.4);
    expect(MINIMAP_WALL_DOT_COLOR).not.toBe('#c9ced6');
    expect(MINIMAP_WALL_DOT_COLOR).toBe('#788597');
  });
  it('player dot + border are the near-black/blue accents, wired sizes positive', () => {
    expect(MINIMAP_PLAYER_DOT_SIZE_PX).toBe(10); // radius 5, as hardcoded before
    expect(MINIMAP_WALL_DOT_MIN_SIZE_PX).toBeGreaterThanOrEqual(2);
    expect(MINIMAP_PLAYER_DOT_COLOR).toBe('#0e62c4'); // #29953737
    expect(MINIMAP_BACKGROUND_COLOR).toContain('255,255,255');
    for (const c of [MINIMAP_BORDER_COLOR, MINIMAP_RING_COLOR, MINIMAP_HEADING_COLOR, MINIMAP_DEAD_BLIP_COLOR]) {
      expect(c).toMatch(/^#|^rgba?\(/);
    }
  });
});

describe('quieter nameplates (QA P3 @ca83ceb)', () => {
  const luminance = (hex: string): number => {
    const c = new THREE.Color(hex);
    return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  };
  it('tag sprite is barely wider than the hull, not the old 2.4u slab', () => {
    // Reference tanks carry no floating labels; the old 2.4u tag was
    // 1.6x the 1.5u hull and dominated the pulled-back overview.
    expect(NAME_TAG_WIDTH).toBeLessThan(2.4);
    expect(NAME_TAG_WIDTH).toBeLessThanOrEqual(1.2 * 1.5); // <=120% of hull width
    expect(NAME_TAG_HEIGHT).toBeCloseTo(NAME_TAG_WIDTH * (NAME_TAG_CANVAS_HEIGHT / NAME_TAG_CANVAS_WIDTH), 6);
    // #29953614 (QA P3 @002970d "nameplates clutter"): narrower than
    // the 1.5u hull now — the reference tanks carry no labels at all.
    expect(NAME_TAG_WIDTH).toBe(1.3);
    expect(NAME_TAG_WIDTH).toBeLessThan(1.5); // BODY_WIDTH: tag no wider than hull
  });
  it('ink is soft slate (not near-black) yet still darker than the white floor', () => {
    expect(luminance(NAME_TAG_TEXT_COLOR)).toBeGreaterThan(luminance('#10151d')); // softened
    expect(1 - luminance(NAME_TAG_TEXT_COLOR)).toBeGreaterThan(0.5); // still clearly legible on white
    // #29953614: one quieter step again (medium weight, softer slate)
    // but NEVER so pale it vanishes on the white floor.
    expect(NAME_TAG_TEXT_COLOR).toBe('#5a6575');
    expect(luminance(NAME_TAG_TEXT_COLOR)).toBeGreaterThan(luminance('#3d4654')); // softer than prior slate
    expect(NAME_TAG_FONT_WEIGHT).toBe(500); // medium (was 700 bold, 600)
    expect(NAME_TAG_FONT_WEIGHT).toBeLessThan(700); // was 700 bold
    expect(NAME_TAG_FONT_PX).toBeLessThan(56); // was 56px
    expect(NAME_TAG_FONT_PX).toBe(40); // #29953614 (was 44)
    expect(NAME_TAG_HALO_LINE_WIDTH_PX).toBeLessThan(10); // was 10px halo
    expect(NAME_TAG_HALO_LINE_WIDTH_PX).toBe(5); // #29953614 (was 6)
    expect(NAME_TAG_MAX_OPACITY).toBeLessThan(1);
    expect(NAME_TAG_MAX_OPACITY).toBe(0.7); // #29953614 (was 0.85)
    expect(NAME_TAG_MAX_OPACITY).toBeGreaterThan(0.5); // quiet, not invisible
  });
  it('fitNameTagFontPx shrinks long names to fit, never below 12px', () => {
    expect(fitNameTagFontPx(100)).toBe(NAME_TAG_FONT_PX); // short name: base size
    expect(fitNameTagFontPx(NAME_TAG_CANVAS_WIDTH * NAME_TAG_MAX_TEXT_WIDTH_FRACTION)).toBe(NAME_TAG_FONT_PX); // exactly at limit fits
    const longPx = NAME_TAG_CANVAS_WIDTH * 2; // twice canvas width at base size
    const shrunk = fitNameTagFontPx(longPx);
    expect(shrunk).toBeLessThan(NAME_TAG_FONT_PX);
    expect(shrunk).toBeGreaterThanOrEqual(12);
    // shrunk size must actually fit the available width (proportional)
    expect(longPx * (shrunk / NAME_TAG_FONT_PX)).toBeLessThanOrEqual(NAME_TAG_CANVAS_WIDTH * NAME_TAG_MAX_TEXT_WIDTH_FRACTION + NAME_TAG_FONT_PX);
    expect(fitNameTagFontPx(NAME_TAG_CANVAS_WIDTH * 100)).toBe(12); // absurd name: floored
  });
  it('moving tags settle at a dim ghost (NAME_TAG_MOVING_OPACITY), parked stays full (#29953614)', () => {
    // QA P3 @002970d "nameplates clutter": the local tag used to vanish
    // while driving and the remote tag never faded at all (hardcoded
    // visible in RemoteTanks). Now both settle at this fraction of
    // peak while moving — identifiable, no longer the loudest thing
    // above the hull; the fade window still eases between the ends.
    expect(NAME_TAG_MOVING_OPACITY).toBeGreaterThan(0); // not vanished
    expect(NAME_TAG_MOVING_OPACITY).toBeLessThan(0.5); // clearly dimmer than parked
    expect(nameTagSpriteOpacity(1)).toBe(1); // parked: full
    expect(nameTagSpriteOpacity(0)).toBe(NAME_TAG_MOVING_OPACITY); // driving: dim ghost
    expect(nameTagSpriteOpacity(0.5)).toBeCloseTo(NAME_TAG_MOVING_OPACITY + (1 - NAME_TAG_MOVING_OPACITY) * 0.5);
    expect(nameTagSpriteOpacity(0.75)).toBeGreaterThan(nameTagSpriteOpacity(0.25));
    expect(nameTagSpriteOpacity(-3)).toBe(NAME_TAG_MOVING_OPACITY); // clamped to 0
    expect(nameTagSpriteOpacity(9)).toBe(1); // clamped to 1
    expect(nameTagSpriteOpacity(Number.NaN)).toBe(1); // invalid base reads parked
    expect(nameTagSpriteOpacity(Infinity)).toBe(1);
    expect(nameTagSpriteOpacity(0, Number.NaN)).toBe(NAME_TAG_MOVING_OPACITY);
    expect(nameTagSpriteOpacity(0, -1)).toBe(0); // explicit 0 dim allowed (hard vanish)
  });
  it('fitNameTagFontPx returns the base size on invalid measurements', () => {
    expect(fitNameTagFontPx(0)).toBe(NAME_TAG_FONT_PX);
    expect(fitNameTagFontPx(-50)).toBe(NAME_TAG_FONT_PX);
    expect(fitNameTagFontPx(Number.NaN)).toBe(NAME_TAG_FONT_PX);
    expect(fitNameTagFontPx(Infinity)).toBe(NAME_TAG_FONT_PX);
    expect(fitNameTagFontPx(9999, 0)).toBe(NAME_TAG_FONT_PX);
    expect(fitNameTagFontPx(9999, Number.NaN)).toBe(NAME_TAG_FONT_PX);
  });
});

describe('rounded maze wall corners (flat slab ends vs arena-view.jpg, #29953711)', () => {
  it('canonical wall gets a small corner radius: flat end faces, not semicircular pills', () => {
    // Same-pose discriminator (#29953711): ref wall ends (top band +
    // foreground slab crops) are flat-faced blocks with a corner arc
    // ~15-20% of the face thickness. The old 0.55 cap clamped to half
    // the slim 0.72u face (0.36) so every end rendered as a half-
    // cylinder capsule — the fat-bar read. 0.18 = 25% of the 0.72u
    // presentation face, 13% of the 1.4u collider thickness.
    expect(WALL_CORNER_RADIUS).toBe(0.15); // #29953741 20% of 0.75u face (was 0.18 #29953725)
    expect(WALL_CORNER_RADIUS).toBeLessThanOrEqual(0.2);
    expect(WALL_CORNER_RADIUS / WALL_PRESENTATION_THICKNESS).toBeLessThanOrEqual(0.3); // never half-face (pill end)
    expect(WALL_CORNER_RADIUS / 1.4).toBeLessThan(0.2);
    expect(wallCornerRadius([6, 2.2, 1.4])).toBe(WALL_CORNER_RADIUS);
    expect(wallCornerRadius([1.4, 2.2, 6])).toBe(WALL_CORNER_RADIUS);
  });
  it('clamps to half the smallest side so thin/short walls stay valid geometry', () => {
    expect(wallCornerRadius([0.4, 2.2, 6])).toBeCloseTo(0.15); // #29953741 cap binds before half-thickness (0.2)
    expect(wallCornerRadius([6, 0.5, 1.4])).toBeCloseTo(0.15); // cap binds before half-height (0.25) (#29953741)
    expect(wallCornerRadius([6, 2.2, 0.8])).toBeCloseTo(0.15); // cap binds before half-thickness (0.4) (#29953741)
    expect(wallCornerRadius([0.15, 2.2, 6])).toBeCloseTo(0.075); // half-thickness binds below the cap
    expect(wallCornerRadius([0.2, 2.2, 6])).toBeCloseTo(0.1); // half-thickness (0.1) binds below the 0.18 cap (#29953725)
  });
  it('degenerate dimensions render sharp (0) instead of propagating NaN', () => {
    expect(wallCornerRadius([0, 2.2, 1.4])).toBe(0);
    expect(wallCornerRadius([-6, 2.2, 1.4])).toBe(0);
    expect(wallCornerRadius([Number.NaN, 2.2, 1.4])).toBe(0);
    expect(wallCornerRadius([6, Infinity, 1.4])).toBe(0);
  });
});

describe('desktop P2P pill anchor (QA P3 @ca83ceb: bottom-centre pills crowded)', () => {
  it('anchors top-centre in the name/scoreboard row, clear of the kill feed', () => {
    // The old desktop anchor stacked the p2p pill at bottom:52 directly
    // above the hint pill at bottom:14 (two centred pills ~38px apart).
    // DESKTOP_P2P_TOP_PX is the shared top inset (14px) of the name and
    // scoreboard pills, so all three share one visual row; the centred
    // pill (~510px at 1280px wide) clears the name pill (~330px right
    // edge) and scoreboard (~1098px left edge) horizontally, and its
    // ~52px bottom edge clears the desktop kill feed (top:86, right).
    expect(DESKTOP_P2P_TOP_PX).toBe(14);
    expect(DESKTOP_P2P_TOP_PX).toBeLessThan(86); // above kill-feed top (Hud desktop)
    expect(DESKTOP_P2P_TOP_PX + 38).toBeLessThan(86); // pill height ~38px clears it fully
  });
});

describe('hull colour + wheel pitch single-source (#29953622 Lane 1)', () => {
  it('TANK_HULL_COLOR is the saturated-blue literal Tank/TankModel/Hud shared', () => {
    expect(TANK_HULL_COLOR).toBe('#0e62c4'); // #29953737 census saturated-step toward ref (64,134,200)
    // Drift guard (same class as the bootstrap.json mirror guards): the
    // three consumers read the constant, never a private literal.
    const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
    for (const rel of ['src/components/game/Tank.tsx', 'src/components/game/TankModel.tsx', 'src/components/ui/Hud.tsx']) {
      const src = read(rel);
      expect(src, `${rel} must consume TANK_HULL_COLOR`).toContain('TANK_HULL_COLOR');
      expect(src, `${rel} must not hardcode the hull literal`).not.toContain("'#0e62c4'");
    }
  });
  it('WHEEL_ZS is the published 5-wheel pitch (dead WHEEL_SPACING removed)', () => {
    expect(WHEEL_ZS).toEqual([-1.44, -0.72, 0, 0.72, 1.44]); // #29953761: 0.72u pitch (QA @cf72ae1 BUG-QA-19-3 corner step at 1.7x; was 0.68 #29953757)
    const pitch = WHEEL_ZS[1] - WHEEL_ZS[0];
    expect(pitch).toBeCloseTo(0.72); // #29953761 (was 0.68 #29953757)
    expect(WHEEL_ZS[4] - WHEEL_ZS[3]).toBeCloseTo(pitch);
  });
  it('deleted dead exports stay deleted (no resurrection)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/constants.ts'), 'utf8');
    for (const dead of ['MINIMAP_ENABLED', 'MINIMAP_UPDATE_INTERVAL', 'MAX_PAN_DISTANCE_HORIZONTAL', 'MAX_PAN_DISTANCE_VERTICAL_FORWARD', 'MAX_PAN_DISTANCE_VERTICAL_BACKWARD', 'REFERENCE_ASPECT_RATIO', 'WHEEL_SPACING ', 'MOUSE_PAN_FACTOR =']) {
      expect(src, `${dead} must stay deleted`).not.toContain(dead);
    }
  });
});

describe('HUD status colours + design aspect single-source (#29953624 Lane 1)', () => {
  it('published status literals are byte-identical to the retired Hud private ones (zero visual change)', () => {
    expect(STATUS_ERROR_COLOR).toBe('#e74c3c');
    expect(STATUS_OK_COLOR).toBe('#2ecc71');
    expect(STATUS_ERROR_TEXT_COLOR).toBe('#c0392b');
    // The HP-low/error red deliberately matches the tank-burst red value
    // (independent constants: either can restyle without the other).
    expect(STATUS_ERROR_COLOR).toBe(BURST_TANK_COLOR);
  });
  it('CAMERA_DESIGN_ASPECT is the single 16/9 source (no private restatements)', () => {
    expect(CAMERA_DESIGN_ASPECT).toBeCloseTo(16 / 9);
    const src = readFileSync(resolve(process.cwd(), 'src/constants.ts'), 'utf8');
    // Exactly one declaration; the half-extents default argument and the
    // sun-shadow invalid-aspect fallback consume it, never restate it.
    expect(src.match(/export const CAMERA_DESIGN_ASPECT = 16 \/ 9;/g)).toHaveLength(1);
    expect(src).toContain('aspectRatio = CAMERA_DESIGN_ASPECT');
    expect(src).toContain(': CAMERA_DESIGN_ASPECT;');
    expect(src).not.toContain('const designAspect = 16 / 9');
  });
});

describe('internal-only helpers de-exported; tested paths wired into Hud (#29953634 Lane 1)', () => {
  it('no-internal-only-exports: single-file helpers stay file-private (drift promise nobody keeps removed)', () => {
    // Continuation of the #29953622 audit: these names had ONE definition
    // and only same-file consumers. Exporting them promised an API no
    // component used, so a re-tune could silently drift from every call
    // site. They stay implemented (generics / rate derivation / return
    // types) but file-private; re-exporting one fails here.
    const src = readFileSync(resolve(process.cwd(), 'src/constants.ts'), 'utf8');
    for (const dead of ['export interface BurstLifetime', 'export interface TreadLifetime', 'export const TREAD_MARK_LATERAL_OFFSET', 'export const CAMERA_REFERENCE_FPS', 'export const TOUCH_STICK_DEADZONE', 'export interface IpfsHudSummary']) {
      expect(src, `${dead} must stay file-private`).not.toContain(dead);
    }
    const touch = readFileSync(resolve(process.cwd(), 'src/helpers/touchInput.ts'), 'utf8');
    for (const dead of ['export interface TouchStickState', 'export interface TouchInputState']) {
      expect(touch, `${dead} must stay file-private`).not.toContain(dead);
    }
    // …and the implementations still exist (de-exported, not deleted).
    expect(src).toContain('interface BurstLifetime');
    expect(src).toContain('interface TreadLifetime');
    expect(src).toContain('const TREAD_MARK_LATERAL_OFFSET');
    expect(src).toContain('const CAMERA_REFERENCE_FPS');
    expect(src).toContain('const TOUCH_STICK_DEADZONE');
    expect(src).toContain('interface IpfsHudSummary');
  });
  it('Hud fade loop consumes the tested noticeOpacityAt/noticeAgeSeconds/nowSeconds path (no hand-rolled clock)', () => {
    const hud = readFileSync(resolve(process.cwd(), 'src/components/ui/Hud.tsx'), 'utf8');
    for (const used of ['noticeOpacityAt(', 'noticeAgeFromStamp(', 'nowSeconds()']) {
      expect(hud, `Hud must consume ${used}`).toContain(used);
    }
    // The bug class this slice closes: an inline `Math.max(0, performance…`
    // reimplementation that silently drifted from noticeAgeSeconds'
    // invalid-input policy (NaN stamp -> 0-age -> full opacity).
    expect(hud).not.toContain('performance.now() / 1000 - stamp');
    expect(hud).not.toContain('Math.max(0, performance.now()');
  });
  it('PlayerNameTag + kill-feed render consume nowSeconds/noticeAgeSeconds (no hand-rolled clocks, #29953635)', () => {
    // Continuation of the sweep above: PlayerNameTag stamped/aged its
    // fade with inline `performance.now() / 1000` and Hud aged kill-feed
    // lines with `Math.max(0, feedNow - f.bornAt)` — both drifted from
    // nowSeconds'/noticeAgeSeconds' invalid-input policy (e.g. a -Infinity
    // bornAt aged to +Infinity = expired/invisible instead of fresh).
    const tag = readFileSync(resolve(process.cwd(), 'src/components/game/PlayerNameTag.tsx'), 'utf8');
    expect(tag).toContain('nowSeconds()');
    expect(tag).not.toContain('performance.now()');
    const hud = readFileSync(resolve(process.cwd(), 'src/components/ui/Hud.tsx'), 'utf8');
    expect(hud).toContain('killFeedOpacity(noticeAgeFromStamp(f.bornAt, feedNow))');
    expect(hud).not.toContain('Math.max(0, feedNow - f.bornAt)');
    // Valid inputs are byte-identical under both age paths.
    expect(noticeAgeSeconds(10, 12.5)).toBe(Math.max(0, 12.5 - 10));
    expect(killFeedOpacity(noticeAgeSeconds(10, 12.5))).toBe(killFeedOpacity(Math.max(0, 12.5 - 10)));
  });
});

describe('amber/barrel/tread colours single-source (#29953623 Lane 1)', () => {
  it('published literals are byte-identical to the retired private ones (zero visual change)', () => {
    expect(AMBER_COLOR).toBe('#f5c542');
    expect(SHELL_COLOR).toBe(AMBER_COLOR);
    expect(SHELL_EMISSIVE_COLOR).toBe('#f39c12');
    expect(BARREL_COLOR).toBe('#22262d'); // RETIRED charcoal hex pin (#29953701: TankModel must NOT consume it — hull-blue barrel, guarded below)
    expect(MUZZLE_BORE_COLOR).toBe('#000000'); // pure-black bore in the hull-blue tip (#29953701; was pale rim #29953686)
    expect(MUZZLE_RIM_COLOR).toBe('#c8cfd8'); // RETIRED pale-steel hex pin (#29953701: rim is hull-painted, guarded below)
    expect(TREAD_MARK_COLOR).toBe('#9aa0a6');
  });
  it('consumers read the constants, never private literals (drift guard)', () => {
    const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
    const guards: [string, string[], string[]][] = [
      ['src/components/game/Shells.tsx', ['SHELL_COLOR', 'SHELL_EMISSIVE_COLOR'], ["'#f5c542'", '"#f5c542"', '"#f39c12"']],
      ['src/components/game/TankModel.tsx', ['MUZZLE_BORE_COLOR'], ["'#22262d'", '"#22262d"', '"#0b0d10"', 'BARREL_COLOR', 'MUZZLE_RIM_COLOR', 'TURRET_HATCH_COLOR']], // #29953701: charcoal/pale barrel paints retired — TankModel must not consume them (hull-blue barrel/rim/hatch)
      ['src/components/game/Effects.tsx', ['TREAD_MARK_COLOR'], ["'#9aa0a6'", '"#9aa0a6"']],
      ['src/components/ui/Hud.tsx', ['AMBER_COLOR', 'STATUS_ERROR_COLOR', 'STATUS_OK_COLOR', 'STATUS_ERROR_TEXT_COLOR'], ["'#f5c542'", '"#f5c542"', "'#e74c3c'", "'#2ecc71'", "'#c0392b'"]],
    ];
    for (const [rel, imports, literals] of guards) {
      const src = read(rel);
      for (const name of imports) expect(src, `${rel} must consume ${name}`).toContain(name);
      for (const lit of literals) expect(src, `${rel} must not hardcode ${lit}`).not.toContain(lit);
    }
  });
});

describe('chrome rgba() colours single-source (#29953638 Lane 1)', () => {
  it('published literals are byte-identical to the retired inline rgba()s (zero visual change)', () => {
    expect(HUD_PILL_BACKGROUND_COLOR).toBe('rgba(255,255,255,0.88)');
    expect(HUD_PILL_BORDER_COLOR).toBe('rgba(180,188,198,0.7)');
    expect(HUD_PILL_BOX_SHADOW).toBe('0 3px 12px rgba(60,70,90,0.14)');
    expect(HUD_HINT_BACKGROUND_COLOR).toBe('rgba(255,255,255,0.65)');
    expect(TOUCH_STICK_BACKGROUND_ACTIVE_COLOR).toBe('rgba(255,255,255,0.45)');
    expect(TOUCH_STICK_BACKGROUND_IDLE_COLOR).toBe('rgba(255,255,255,0.28)');
    expect(TOUCH_STICK_BORDER_COLOR).toBe('rgba(140,150,165,0.55)');
    expect(TOUCH_STICK_BOX_SHADOW).toBe('0 4px 16px rgba(60,70,90,0.18)');
    expect(TOUCH_STICK_KNOB_BACKGROUND_COLOR).toBe('rgba(93,173,226,0.85)');
    expect(TOUCH_STICK_KNOB_BORDER_COLOR).toBe('rgba(70,130,180,0.7)');
    expect(TOUCH_STICK_LABEL_TEXT_SHADOW).toBe('0 1px 0 rgba(255,255,255,0.7)');
    expect(FIRE_BUTTON_BACKGROUND_COLOR).toBe('rgba(231,76,60,0.88)');
    expect(FIRE_BUTTON_BORDER_COLOR).toBe('rgba(255,255,255,0.75)');
    expect(FIRE_BUTTON_BOX_SHADOW).toBe('0 4px 16px rgba(160,40,30,0.35)');
    expect(MINIMAP_BLIP_STROKE_COLOR).toBe('rgba(255,255,255,0.9)');
    expect(MINIMAP_BOX_SHADOW).toBe('0 4px 14px rgba(60,70,90,0.25)');
    // knob fill shares rgb with MINIMAP_HEADING_COLOR at a different
    // alpha — kept independent so either can restyle alone.
    expect(TOUCH_STICK_KNOB_BACKGROUND_COLOR).not.toBe(MINIMAP_HEADING_COLOR);
  });
  it('consumers read the constants, never private rgba() literals (drift guard)', () => {
    const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
    const guards: [string, string[]][] = [
      ['src/components/ui/Hud.tsx', ['HUD_PILL_BACKGROUND_COLOR', 'HUD_PILL_BORDER_COLOR', 'HUD_PILL_BOX_SHADOW', 'HUD_HINT_BACKGROUND_COLOR']],
      ['src/components/ui/TouchControls.tsx', ['TOUCH_STICK_BACKGROUND_ACTIVE_COLOR', 'TOUCH_STICK_BACKGROUND_IDLE_COLOR', 'TOUCH_STICK_BORDER_COLOR', 'TOUCH_STICK_BOX_SHADOW', 'TOUCH_STICK_KNOB_BACKGROUND_COLOR', 'TOUCH_STICK_KNOB_BORDER_COLOR', 'TOUCH_STICK_LABEL_TEXT_SHADOW', 'FIRE_BUTTON_BACKGROUND_COLOR', 'FIRE_BUTTON_BORDER_COLOR', 'FIRE_BUTTON_BOX_SHADOW']],
      ['src/components/ui/MiniMap.tsx', ['MINIMAP_BLIP_STROKE_COLOR', 'MINIMAP_BOX_SHADOW']],
    ];
    for (const [rel, names] of guards) {
      const src = read(rel);
      for (const name of names) expect(src, `${rel} must consume ${name}`).toContain(name);
      expect(src, `${rel} must not hardcode an rgba() literal`).not.toMatch(/rgba\(/);
    }
  });
});

describe('scene-clear/Hud-ink/touch-label colours single-source (#29953636 Lane 1)', () => {
  it('published literals are byte-identical to the retired private ones (zero visual change)', () => {
    expect(SCENE_CLEAR_COLOR).toBe('#eef1f4'); // #29953697: ref fill census median (238,240,245) lum 0.94 — was '#ffffff' clipping 42% of floor pixels at 255 (NC: white fails lum pin below)
    { const h = SCENE_CLEAR_COLOR.replace('#', ''); const r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255; const l = 0.2126 * r + 0.7152 * g + 0.0722 * b; expect(l).toBeGreaterThan(0.90); expect(l).toBeLessThan(0.97); expect((b - r) * 255).toBeLessThanOrEqual(10); } // fill sits in the ref 0.94 band, faintly cool, never clipped white (raw sRGB channels)
    expect(HUD_PILL_TEXT_COLOR).toBe('#2b3440');
    expect(HUD_HP_TRACK_COLOR).toBe('#e4e8ee');
    expect(HUD_RELOAD_TRACK_COLOR).toBe('#eef1f5');
    expect(HUD_HINT_TEXT_COLOR).toBe('#7a8494');
    expect(TOUCH_STICK_LABEL_COLOR).toBe('#5a6575');
    // deliberately same hex as NAME_TAG_TEXT_COLOR, kept independent
    expect(TOUCH_STICK_LABEL_COLOR).toBe(NAME_TAG_TEXT_COLOR);
    expect(FIRE_BUTTON_TEXT_COLOR).toBe('#fff');
  });
  it('consumers read the constants, never private literals (drift guard)', () => {
    const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
    const guards: [string, string[], string[]][] = [
      ['src/components/GameScene.tsx', ['SCENE_CLEAR_COLOR'], ["'#ffffff'", '"#ffffff"']],
      ['src/components/ui/Hud.tsx', ['HUD_PILL_TEXT_COLOR', 'HUD_HP_TRACK_COLOR', 'HUD_RELOAD_TRACK_COLOR', 'HUD_HINT_TEXT_COLOR'], ["'#2b3440'", "'#e4e8ee'", "'#eef1f5'", "'#7a8494'"]],
      ['src/components/ui/TouchControls.tsx', ['TOUCH_STICK_LABEL_COLOR', 'FIRE_BUTTON_TEXT_COLOR'], ["'#5a6575'", "'#fff'"]],
    ];
    // (anchor unique to the final describe block; new CSS guard below appended at EOF)
    for (const [rel, imports, literals] of guards) {
      const src = read(rel);
      for (const name of imports) expect(src, `${rel} must consume ${name}`).toContain(name);
      for (const lit of literals) expect(src, `${rel} must not hardcode ${lit}`).not.toContain(lit);
    }
  });
});

describe('stylesheet colours single-source via :root vars (#29953639 Lane 1)', () => {
  it('published literals are byte-identical to the retired CSS literals (zero visual change)', () => {
    expect(ACCENT_COLOR).toBe('#646cff');
    expect(ACCENT_HOVER_COLOR).toBe('#535bf2');
    expect(ACCENT_FOCUS_RING_COLOR).toBe('rgba(100, 108, 255, 0.3)');
    expect(ENTRY_BACKGROUND_COLOR).toBe('#f0f0f0');
    expect(ENTRY_BOX_SHADOW).toBe('0 4px 15px rgba(0, 0, 0, 0.1)');
    expect(ENTRY_TITLE_COLOR).toBe('#333');
    expect(ENTRY_TEXT_COLOR).toBe('#555');
    expect(ENTRY_INPUT_BORDER_COLOR).toBe('#ccc');
    expect(GENERIC_BUTTON_BACKGROUND_COLOR).toBe('#1a1a1a');
    expect(GENERIC_BUTTON_TEXT_COLOR).toBe('rgba(255, 255, 255, 0.87)');
  });
  it(':root vars in index.css equal the constants; no stylesheet restates a colour literal (drift guard)', () => {
    const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
    const indexCss = read('src/index.css');
    const cssVars: [string, string][] = [
      ['--accent', ACCENT_COLOR],
      ['--accent-hover', ACCENT_HOVER_COLOR],
      ['--accent-focus-ring', ACCENT_FOCUS_RING_COLOR],
      ['--entry-background', ENTRY_BACKGROUND_COLOR],
      ['--entry-box-shadow', ENTRY_BOX_SHADOW],
      ['--entry-title', ENTRY_TITLE_COLOR],
      ['--entry-text', ENTRY_TEXT_COLOR],
      ['--entry-input-border', ENTRY_INPUT_BORDER_COLOR],
      ['--generic-button-background', GENERIC_BUTTON_BACKGROUND_COLOR],
      ['--generic-button-text', GENERIC_BUTTON_TEXT_COLOR],
    ];
    for (const [name, value] of cssVars) {
      expect(indexCss, `index.css must publish ${name}: ${value}`).toContain(`${name}: ${value}`);
    }
    // Outside the :root publication block, no .css file may carry a raw
    // colour literal — consumers use var(--*) only. src/App.css was the
    // dead Vite-template leftover and must stay deleted.
    const afterRoot = indexCss.slice(indexCss.indexOf('font-family:'));
    expect(afterRoot).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    const home = read('src/components/HomeScreen.css');
    expect(home).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    for (const name of ['--accent', '--entry-background']) {
      expect(home, `HomeScreen.css must consume ${name}`).toContain(`var(${name})`);
    }
    expect(() => readFileSync(resolve(process.cwd(), 'src/App.css'), 'utf8')).toThrow();
    expect(read('src/App.tsx')).not.toContain("import './App.css'");
  });
});

describe('ms clock single-source (#29953640 Lane 1)', () => {
  it('nowMs() is the performance-timeline twin of nowSeconds() (same domain, 1000x)', () => {
    const ms = nowMs();
    const sec = nowSeconds();
    expect(Number.isFinite(ms)).toBe(true);
    expect(ms).toBeGreaterThan(0);
    // Sampled back-to-back on the same performance timeline: the ms
    // reading must sit within 1s of 1000x the seconds reading (the
    // two calls are microseconds apart; 1000ms is generous headroom
    // for a loaded host without weakening the domain pin).
    expect(Math.abs(ms - sec * 1000)).toBeLessThan(1000);
  });
  it('GameScene wires every ms site through nowMs() — no raw performance.now() left (#29953640)', () => {
    // Wire stamps (protocol `t` on state/fire) + SnapshotBuffer sampling
    // share the receiver's performance clock; the three raw call sites
    // were the last of the clock sweep (#29953634/35 swept seconds).
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(gs).toContain('nowMs()');
    expect(gs).not.toContain('performance.now()');
    // Pin each of the three former sites by its surrounding shape.
    expect(gs).toContain('publishLocalStateNow');
    expect(gs).toContain('seq: seqRef.current++, t: nowMs(),');
    expect(gs).toContain('seq: shell.id,\n        t: nowMs(),');
    expect(gs).toContain('t.buffer.sample(nowMs())');
    // Seconds-domain sites still route through nowSeconds().
    expect(gs).toContain('nowSeconds()');
  });
});

describe('interval/EMA cadence single-source (#29953641 Lane 1)', () => {
  it('cadence literals are byte-identical to the former inline values', () => {
    expect(STATE_PUBLISH_INTERVAL_MS).toBe(50); // 20Hz active state publish
    expect(STATE_IDLE_PUBLISH_INTERVAL_MS).toBe(250); // 4Hz idle keepalive
    expect(REMOTE_PRUNE_INTERVAL_MS).toBe(1000);
    expect(RESPAWN_TICK_INTERVAL_MS).toBe(200);
    expect(MAZE_STREAM_CHECK_INTERVAL_MS).toBe(150);
    expect(NAME_TAG_MOVING_SPEED_UPS).toBe(0.5);
    expect(NAME_TAG_SPEED_EMA_RATE).toBe(6);
  });
  it('nameTagSpeedEmaStep is the former inline EMA, frame-rate independent', () => {
    // Former inline: ema += (inst - ema) * Math.min(1, delta * 6)
    expect(nameTagSpeedEmaStep(0, 10, 1 / 60)).toBe(0 + (10 - 0) * Math.min(1, (1 / 60) * 6));
    expect(nameTagSpeedEmaStep(2, 2, 1 / 60)).toBe(2); // steady state holds
    // Long hitch clamps to a full step (never overshoots past inst).
    expect(nameTagSpeedEmaStep(0, 10, 5)).toBe(10);
    // The linear clamp makes the step near- but not exactly partition-
    // invariant (unlike exp dampingFactor): 1s of stepping at 20/60/144fps
    // lands within 0.2% of each other near the target — close enough that
    // the moving verdict cannot flicker across frame rates.
    const settle = (fps: number) => {
      let ema = 0;
      for (let i = 0; i < fps; i++) ema = nameTagSpeedEmaStep(ema, 1, 1 / fps);
      return ema;
    };
    expect(Math.abs(settle(20) - settle(60))).toBeLessThan(0.002);
    expect(Math.abs(settle(144) - settle(60))).toBeLessThan(0.002);
    // Invalid input never NaNs the verdict.
    expect(nameTagSpeedEmaStep(1, 5, 0)).toBe(1);
    expect(nameTagSpeedEmaStep(1, 5, -1)).toBe(1);
    expect(nameTagSpeedEmaStep(1, 5, Number.NaN)).toBe(1);
    expect(nameTagSpeedEmaStep(1, Number.NaN, 1 / 60)).toBe(1);
    expect(nameTagSpeedEmaStep(Number.NaN, 5, 1 / 60)).toBe(0);
  });
  it('hpBarView: floating HP bar fractions/colours/visibility (#29953745)', () => {
    // local player: damaged-only (full hides — the HUD pill covers it)
    expect(hpBarView(100, 100, false)).toEqual({ fraction: 1, color: HP_BAR_HEALTHY_COLOR, visible: false, shieldFrac: 0 });
    expect(hpBarView(66, 100, false)).toEqual({ fraction: 0.66, color: HP_BAR_HEALTHY_COLOR, visible: true, shieldFrac: 0 });
    expect(hpBarView(30, 100, false).color).toBe(HP_BAR_MID_COLOR); // amber below 0.35
    expect(hpBarView(10, 100, false).color).toBe(HP_BAR_LOW_COLOR); // red below 0.15
    expect(hpBarView(0, 100, false)).toMatchObject({ fraction: 0, color: HP_BAR_LOW_COLOR, visible: true });
    // enemies/dummies/remotes: always visible, even at full
    expect(hpBarView(100, 100, true).visible).toBe(true);
    expect(hpBarView(100).visible).toBe(false); // maxHp defaults, showAlways=false default param? (required arg — passed undefined->falsey)
    // clamps + invalid never NaN
    expect(hpBarView(250, 100, true).fraction).toBe(1);
    expect(hpBarView(-5, 100, true).fraction).toBe(0);
    expect(hpBarView(Number.NaN, 100, true).fraction).toBe(0);
    expect(hpBarView(Infinity, 100, true).fraction).toBe(0);
    expect(hpBarView(50, 0, true).fraction).toBe(0.5); // maxHp<=0 -> MAX_HP=100
    expect(hpBarView(50, Number.NaN, true).fraction).toBe(0.5);
    // threshold pins (single-sourced, mirror HUD hp>35 rule)
    expect(HP_BAR_AMBER_BELOW).toBe(0.35);
    expect(HP_BAR_RED_BELOW).toBe(0.15);
    expect(HP_BAR_HEALTHY_COLOR).toBe(STATUS_OK_COLOR);
    expect(HP_BAR_LOW_COLOR).toBe(STATUS_ERROR_COLOR);
    expect(HP_BAR_MID_COLOR).toBe(BURST_WALL_COLOR);
    // geometry pins: narrower than hull, above name tag, opaque enough
    expect(HP_BAR_WIDTH).toBeLessThan(BODY_WIDTH);
    expect(HP_BAR_WIDTH).toBeGreaterThan(0.8);
    expect(HP_BAR_FILL_HEIGHT).toBeLessThan(HP_BAR_TRACK_HEIGHT);
    expect(HP_BAR_Y_OFFSET).toBeGreaterThan(NAME_TAG_Y_OFFSET);
    expect(HP_BAR_OPACITY).toBeGreaterThan(0.7);
    expect(HP_BAR_OPACITY).toBeLessThanOrEqual(1);
    // shield plumbing honest zero (no shield pool exists yet)
    expect(hpBarView(100, 100, true).shieldFrac).toBe(0);
    expect(HP_BAR_SHIELD_COLOR).toBe('#5dade2');
  });

  it('GameScene/MazeField/RemoteTanks consume the cadence names — no raw literals left (#29953641)', () => {
    const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
    const gs = read('src/components/GameScene.tsx');
    for (const name of ['STATE_PUBLISH_INTERVAL_MS', 'REMOTE_PRUNE_INTERVAL_MS', 'RESPAWN_TICK_INTERVAL_MS']) {
      expect(gs, `GameScene must consume ${name}`).toContain(name);
    }
    expect(gs).not.toMatch(/\}, 85\);/);
    expect(gs).not.toMatch(/\}, 1000\);/);
    expect(gs).not.toMatch(/\}, 200\);/);
    const mf = read('src/components/game/MazeField.tsx');
    expect(mf).toContain('MAZE_STREAM_CHECK_INTERVAL_MS');
    expect(mf).not.toContain('CHECK_MS');
    const rt = read('src/components/game/RemoteTanks.tsx');
    expect(rt).toContain('nameTagSpeedEmaStep');
    expect(rt).toContain('NAME_TAG_MOVING_SPEED_UPS');
    expect(rt).not.toMatch(/delta \* 6/);
    expect(rt).not.toMatch(/const NAME_TAG_MOVING_SPEED_UPS/);
  });
});

describe('material/geometry/shell-hit single-source (#29953642 Lane 1)', () => {
  it('literals are byte-identical to the former private values', () => {
    expect(IMPACT_SPHERE_BASE_OPACITY).toBe(0.85);
    expect(IMPACT_RING_BASE_OPACITY).toBe(0.65);
    expect(IMPACT_SPHERE_RADIUS).toBe(0.28);
    expect(IMPACT_SPHERE_WIDTH_SEGMENTS).toBe(16);
    expect(IMPACT_SPHERE_HEIGHT_SEGMENTS).toBe(12);
    expect(IMPACT_RING_INNER_RADIUS).toBe(0.3);
    expect(IMPACT_RING_OUTER_RADIUS).toBe(0.55);
    expect(IMPACT_RING_SEGMENTS).toBe(24);
    expect(IMPACT_SPHERE_MIN_SCALE).toBe(0.001);
    expect(SHELL_HIT_RADIUS).toBe(1.35);
    expect(SHELL_RADIUS).toBe(0.16);
    expect(SHELL_SPHERE_WIDTH_SEGMENTS).toBe(14);
    expect(SHELL_SPHERE_HEIGHT_SEGMENTS).toBe(10);
    expect(SHELL_EMISSIVE_INTENSITY).toBe(0.7);
    expect(SHELL_ROUGHNESS).toBe(0.4);
    expect(WALL_METALNESS).toBe(0.05);
    expect(WALL_ROUGHNESS).toBe(0.85);
    expect(WALL_ENVMAP_INTENSITY).toBe(0.12); // #29953697 RoomEnv IBL wash guard (walls missed the #29953688 hull guard; tops clipped 254-255)
    expect(WALL_SMOOTHNESS).toBe(2);
    expect(HULL_METALNESS).toBe(0); // matte toy paint (#29953680)
    expect(HULL_ROUGHNESS).toBe(0.6);
    expect(HULL_ENVMAP_INTENSITY).toBe(0.22); // #29953738 flank-fill step (was 0.12 wash guard #29953688 — fixed the wash by darkening flanks to navy)
    expect(TURRET_ENVMAP_INTENSITY).toBe(0.22); // #29953738 flank-fill with the hull
    expect(TREAD_METALNESS).toBe(0.1);
    expect(TREAD_ROUGHNESS).toBe(0.9);
    expect(TREAD_EDGE_RADIUS).toBe(0.16);
    expect(TREAD_SMOOTHNESS).toBe(3);
    expect(WHEEL_SEGMENTS).toBe(16);
    expect(WHEEL_METALNESS).toBe(0); // matte pale discs (#29953689: 0.3 washed to mid-grey)
    expect(WHEEL_ROUGHNESS).toBe(0.85);
    expect(WHEEL_HUB_SEGMENTS).toBe(12);
    expect(WHEEL_HUB_METALNESS).toBe(0);
    expect(WHEEL_HUB_ROUGHNESS).toBe(0.85);
    expect(TURRET_EDGE_RADIUS).toBe(0.24); // #29953751 rounded slab under dome (was 0.2 #29953692 boxy read)
    expect(TURRET_SMOOTHNESS).toBe(4);
    expect(TURRET_METALNESS).toBe(0); // matte toy paint (#29953680)
    expect(TURRET_ROUGHNESS).toBe(0.6);
    expect(BARREL_END_RADIUS_FACTOR).toBe(1); // #29953692 parallel tube (was 1.25 flared cone)
    expect(BARREL_SEGMENTS).toBe(16);
    expect(BARREL_METALNESS).toBe(0); // matte hull paint (#29953701; was 0.3 charcoal)
    expect(BARREL_ROUGHNESS).toBe(0.6); // = TURRET_ROUGHNESS (#29953701; was 0.45)
    expect(BARREL_Y_OFFSET).toBe(0.03);
    expect(MUZZLE_BORE_RADIUS_FACTOR).toBe(0.62);
    expect(MUZZLE_BORE_THICKNESS).toBe(0.02);
    expect(MUZZLE_BORE_SEGMENTS).toBe(16);
    expect(MUZZLE_BORE_INSET).toBe(0.005);
  });
  it('Effects/Shells/TankModel/RoundedWall consume the names — no raw literals left (#29953642)', () => {
    const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
    const fx = read('src/components/game/Effects.tsx');
    for (const n of ['IMPACT_SPHERE_BASE_OPACITY', 'IMPACT_RING_BASE_OPACITY', 'IMPACT_SPHERE_RADIUS', 'IMPACT_RING_INNER_RADIUS', 'IMPACT_SPHERE_MIN_SCALE']) {
      expect(fx, `Effects must consume ${n}`).toContain(n);
    }
    expect(fx).not.toMatch(/opacity: 0\.85/);
    expect(fx).not.toMatch(/opacity: 0\.65/);
    expect(fx).not.toMatch(/SphereGeometry\(0\.28/);
    expect(fx).not.toMatch(/RingGeometry\(0\.3/);
    expect(fx).not.toMatch(/Math\.max\(0\.001/);
    const sh = read('src/components/game/Shells.tsx');
    expect(sh).toContain('SHELL_HIT_RADIUS');
    expect(sh).not.toMatch(/p\.z, 1\.35\)/);
    expect(sh).not.toMatch(/args=\{\[0\.16, 14, 10\]\}/);
    expect(sh).not.toMatch(/emissiveIntensity=\{0\.7\}/);
    const tm = read('src/components/game/TankModel.tsx');
    for (const n of ['HULL_METALNESS', 'TREAD_METALNESS', 'WHEEL_METALNESS', 'TURRET_METALNESS', 'BARREL_METALNESS', 'BARREL_Y_OFFSET', 'MUZZLE_BORE_INSET', 'MUZZLE_BORE_RADIUS_FACTOR']) {
      expect(tm, `TankModel must consume ${n}`).toContain(n);
    }
    expect(tm).not.toMatch(/metalness=\{[0-9]/);
    expect(tm).not.toMatch(/roughness=\{[0-9]/);
    expect(tm).not.toMatch(/radius=\{(?:0\.12|0\.18)\}/);
    expect(tm).not.toMatch(/\[0, 0\.03,/);
    expect(tm).not.toMatch(/BARREL_RADIUS \* 1\.15/);
    expect(tm).not.toMatch(/BARREL_RADIUS \* 0\.62/);
    const rw = read('src/components/game/RoundedWall.tsx');
    expect(rw).toContain('WALL_METALNESS');
    expect(rw).toContain('WALL_ENVMAP_INTENSITY'); // both material sites (JSX single-wall + pooled instanced) carry the guard
    expect(rw).not.toMatch(/metalness=\{0\.05\}/);
    expect(rw).not.toMatch(/smoothness=\{3\}/);
  });
});

describe('studio-lighting/physics-ground single-source (#29953643 Lane 1)', () => {
  it('literals are byte-identical to the former private values', () => {
    // #29953677 Lane 1: reference high-left sun — SUN_OFFSET is now derived
    // from the 45° camera (was hand-placed [12,20,4], screen-right/down of
    // frame, shadows falling up-left — the reference mirror). Height pinned
    // here; the derivation + screen-direction contract is pinned below.
    expect(SUN_INITIAL_POSITION).toEqual(SUN_OFFSET);
    expect(SUN_OFFSET[1]).toBe(SUN_HEIGHT);
    expect(SUN_HEIGHT).toBe(17); // #29953696: lower sun = longer throw (PCF radius streaked; see constant doc)
    expect(SUN_HORIZONTAL_MAGNITUDE).toBe(12);
    expect(SUN_SHADOW_RADIUS).toBe(4); // #29953696 provenance: PCFSoft ignores radius; the PCF+26 cut streaked (measured) — throw lengthened via SUN_HEIGHT instead
    expect(SUN_LIGHT_INTENSITY).toBe(1.6); // softer studio sun (#29953680)
    expect(AMBIENT_LIGHT_INTENSITY).toBe(0.1); // #29953761 QA @cf72ae1 BUG-QA-19-3: fill trim deepens shadows (was 0.12 #29953696)
    expect(SUN_SHADOW_MAP_SIZE).toBe(1024); // #29953719: quarters refresh texel writes; ~0.06u/texel still sub-pixel at the shipped overview
    expect(SUN_SHADOW_BIAS).toBe(-0.0004);
    expect(ENVIRONMENT_BLUR).toBe(0.04);
    expect(PHYSICS_GROUND_HALF_THICKNESS).toBe(0.1);
    expect(PHYSICS_GROUND_Y).toBe(-0.1);
    expect(RAYCAST_PLANE_Y).toBe(-0.05);
    expect(GRID_HELPER_Y).toBe(-0.01);
    // The initial placement must match the rig at spawn so the first
    // snap inside SceneSetup is a no-op (no first-frame shadow jump).
    expect(SUN_INITIAL_POSITION).toEqual(sunRigForTarget(0, 0).lightPosition);
  });
  it('SceneSetup consumes the names — no raw literals left (#29953643)', () => {
    const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
    const ss = read('src/components/scene/SceneSetup.tsx');
    for (const n of ['SUN_INITIAL_POSITION', 'SUN_LIGHT_INTENSITY', 'AMBIENT_LIGHT_INTENSITY', 'SUN_SHADOW_MAP_SIZE', 'SUN_SHADOW_BIAS', 'SUN_SHADOW_RADIUS', 'ENVIRONMENT_BLUR', 'HEMISPHERE_SKY_COLOR', 'HEMISPHERE_GROUND_COLOR', 'HEMISPHERE_LIGHT_INTENSITY', 'PHYSICS_GROUND_HALF_THICKNESS', 'PHYSICS_GROUND_Y', 'RAYCAST_PLANE_Y', 'GRID_HELPER_Y']) {
      expect(ss, `SceneSetup must consume ${n}`).toContain(n);
    }
    expect(ss).not.toMatch(/position=\{\[10, 18, 6\]\}/);
    expect(ss).not.toMatch(/intensity=\{2\.2\}/);
    expect(ss).not.toMatch(/intensity=\{1\}/);
    expect(ss).not.toMatch(/shadow-mapSize-(?:width|height)=\{2048\}/);
    expect(ss).not.toMatch(/shadow-bias=\{-0\.0004\}/);
    expect(ss).not.toMatch(/RoomEnvironment\(\), 0\.04\)/);
    expect(ss).not.toMatch(/position\.y = -0\.01/);
    expect(ss).not.toMatch(/\[0, -0\.1, 0\]/);
    expect(ss).not.toMatch(/\[0, -0\.05, 0\]/);
    expect(ss).not.toMatch(/^ *0\.1, \/\/ Keep thickness/m);
    expect(ss).toContain('shadow-radius={SUN_SHADOW_RADIUS}');
  });
  it('reference high-left sun: shadows fall screen-right/down-screen at the live camera (#29953677)', () => {
    // The reference sun is high-left of frame: cast shadows land to
    // screen-right and slightly down-screen. Project the sun's ground
    // shadow direction (-SUN_OFFSET horizontal, normalised) onto the
    // camera basis and pin both signs + the right-dominant ratio, plus
    // the magnitude/height contract (throw for a 1.65u wall <1u).
    const basis = cameraPanBasis();
    const [hx, , hz] = SUN_OFFSET;
    const mag = Math.hypot(hx, hz);
    expect(mag).toBeCloseTo(SUN_HORIZONTAL_MAGNITUDE, 9);
    const shadowDir = [-hx / mag, -hz / mag];
    const alongRight = shadowDir[0] * basis.right[0] + shadowDir[1] * basis.right[1];
    const alongUp = shadowDir[0] * basis.screenUp[0] + shadowDir[1] * basis.screenUp[1];
    expect(alongRight).toBeGreaterThan(0.5); // screen-right dominant
    expect(alongUp).toBeLessThan(-0.2); // and down-screen (-screenUp)
    expect(Math.abs(alongRight) / Math.abs(alongUp)).toBeCloseTo(SUN_SHADOW_SCREEN_RIGHT / SUN_SHADOW_SCREEN_DOWN, 6);
    // Throw for a 1.65u wall: 1.65 * 12/17 ≈ 1.16u (#29953696 reference
    // long gradient; was 0.83u at height 24 — short hard block).
    expect((WALL_PRESENTATION_HEIGHT * mag) / SUN_HEIGHT).toBeCloseTo(1.06, 1); // #29953741 1.5u wall (was 1.16 at 1.65u)
    expect((WALL_PRESENTATION_HEIGHT * mag) / SUN_HEIGHT).toBeGreaterThan(1.0);
    expect(SUN_OFFSET[1]).toBeGreaterThan(mag); // elevation steep enough the shadow camera stays sane
    // Pure derivation agrees with the exported offset (no hand drift).
    const derived = sunHorizontalForCamera();
    expect(derived[0]).toBeCloseTo(hx, 12);
    expect(derived[1]).toBeCloseTo(hz, 12);
  });
  it('sun derivation follows the camera azimuth and survives degenerate offsets (#29953677)', () => {
    // Legacy straight-behind camera (0,10,8): right=+x, screenUp=-z, so
    // shadows fall +x/down-screen(+z) and the sun sits at -x/-z.
    const legacy = sunHorizontalForCamera(new THREE.Vector3(0, 10, 8));
    expect(legacy[0]).toBeLessThan(0);
    expect(legacy[1]).toBeLessThan(0);
    expect(Math.hypot(legacy[0], legacy[1])).toBeCloseTo(SUN_HORIZONTAL_MAGNITUDE, 9);
    // Opposite azimuth flips the sun with it (screen-relative, not world-fixed).
    const flipped = sunHorizontalForCamera(new THREE.Vector3(-19, 16, -19));
    const live = sunHorizontalForCamera();
    expect(flipped[0]).toBeCloseTo(-live[0], 9);
    expect(flipped[1]).toBeCloseTo(-live[1], 9);
    // Top-down / NaN offsets fall back to the legacy basis direction —
    // finite, full magnitude, never NaN geometry in the light rig.
    for (const bad of [new THREE.Vector3(0, 30, 0), new THREE.Vector3(Number.NaN, 22, 16)]) {
      const got = sunHorizontalForCamera(bad);
      expect(Number.isFinite(got[0]) && Number.isFinite(got[1])).toBe(true);
      expect(Math.hypot(got[0], got[1])).toBeCloseTo(SUN_HORIZONTAL_MAGNITUDE, 9);
    }
  });
});

describe('tank physics/placement single-source (#29953644 Lane 1)', () => {
  it('literals are byte-identical to the former private values', () => {
    expect(BARREL_EMBED_DEPTH).toBe(0.24); // #29953744 (was 0.1; keeps exposed run with L1.18)
    expect(BARREL_Z_OFFSET).toBeCloseTo(-(TURRET_RADIUS + BARREL_LENGTH / 2 - BARREL_EMBED_DEPTH), 12);
    expect(WHEEL_HUB_PROTRUSION).toBe(0.06); // #29953689 (was 0.04)
    expect(WHEEL_HUB_THICKNESS).toBe(WHEEL_THICKNESS + WHEEL_HUB_PROTRUSION);
    expect(TREAD_CENTER_INSET).toBe(0.04);
    expect(TURRET_WIDTH_FACTOR).toBe(1.55); // #29953747 slim base plinth half 0.39 under r0.65 dome (was 1.9 #29953741 flat-slab read)
    expect(TURRET_DEPTH_FACTOR).toBe(1.7); // #29953747 half 0.425 under r0.65 dome (was 2.0)
    expect(TANK_COLLIDER_HALF_WIDTH_PAD).toBe(0.12);
    expect(TANK_BODY_MASS).toBe(50);
    expect(TANK_LINEAR_DAMPING).toBe(0.5);
    expect(TANK_ANGULAR_DAMPING).toBe(0.8);
    expect(DUMMY_TURRET_SWEEP_SPEED).toBe(0.35);
    expect(DUMMY_TURRET_SWEEP_AMPLITUDE).toBe(0.9);
    expect(DEAD_TANK_PARK_Y).toBe(-100);
    expect(TREAD_Y_DROP).toBe(0); // #29953728: loop seats on the wheel line (was 0.02 pod drop — band bottom IS the ground tangent)
    // spawn aliases the remote-pose ground height — one height, two surfaces
    expect(SPAWN_POSITION).toEqual([0, TANK_GROUND_Y, 0]);
    expect(SPAWN_POSITION[1]).toBe(0.5);
    // tread-mark lateral centre derives from the same inset the tread box uses
    const [l0, r0] = treadPairPositions(10, 20, 0);
    expect(r0[0] - 10).toBeCloseTo(BODY_WIDTH / 2 + TREAD_THICKNESS / 2 - TREAD_CENTER_INSET, 12);
    expect((l0[0] + r0[0]) / 2).toBeCloseTo(10, 12); // strips straddle the hull centreline
  });
  it('Tank/TankModel/GameScene consume the names — no raw literals left (#29953644)', () => {
    const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
    const tk = read('src/components/game/Tank.tsx');
    for (const n of ['TANK_COLLIDER_HALF_WIDTH_PAD', 'TANK_BODY_MASS', 'TANK_LINEAR_DAMPING', 'TANK_ANGULAR_DAMPING', 'DUMMY_TURRET_SWEEP_SPEED', 'DUMMY_TURRET_SWEEP_AMPLITUDE', 'DEAD_TANK_PARK_Y', 'SPAWN_POSITION']) {
      expect(tk, `Tank must consume ${n}`).toContain(n);
    }
    expect(tk).not.toMatch(/mass=\{50\}/);
    expect(tk).not.toMatch(/linearDamping=\{0\.5\}/);
    expect(tk).not.toMatch(/angularDamping=\{0\.8\}/);
    expect(tk).not.toMatch(/turretSpeed = 0\.35/);
    expect(tk).not.toMatch(/\* 0\.9(?![0-9])/);
    expect(tk).not.toMatch(/y: -100/);
    expect(tk).not.toMatch(/BODY_WIDTH \/ 2 \+ 0\.12/);
    expect(tk).not.toMatch(/\[0, 0\.5, 0\]/);
    const tm = read('src/components/game/TankModel.tsx');
    for (const n of ['TURRET_WIDTH_FACTOR', 'TURRET_DEPTH_FACTOR', 'TREAD_CENTER_INSET', 'TREAD_Y_DROP']) {
      expect(tm, `TankModel must consume ${n}`).toContain(n);
    }
    expect(tm).not.toMatch(/TURRET_RADIUS \* 1\.7/);
    expect(tm).not.toMatch(/TURRET_RADIUS \* 2\.1/);
    expect(tm).not.toMatch(/- 0\.04\)/);
    expect(tm).not.toMatch(/WHEEL_Y_OFFSET - 0\.02/);
    const gs = read('src/components/GameScene.tsx');
    expect(gs, 'GameScene must consume SPAWN_POSITION').toContain('SPAWN_POSITION');
    // #29953678: the tread Y seat moved GameScene → Effects.TreadTrail
    // (records carry x/z only; Effects seats at TREAD_MARK_Y). Pin the
    // new owner instead of the retired GameScene consumption.
    const fx2 = read('src/components/game/Effects.tsx');
    expect(fx2, 'Effects must seat tread strips at TREAD_MARK_Y').toContain('TREAD_MARK_Y');
    expect(gs).not.toMatch(/\[18, 0\.5, 3\]/);
    expect(gs).not.toMatch(/\[9, 0\.5, -10\]/);
    expect(gs).not.toMatch(/\[0, 0\.5, 0\]/);
    expect(gs).not.toMatch(/p\.x, 0\.02, p\.z/);
    const c = read('src/constants.ts');
    expect(c).not.toMatch(/WHEEL_THICKNESS \+ 0\.04;/);
    expect(c).not.toMatch(/BARREL_LENGTH \/ 2 - 0\.12\)/);
  });
});

describe('touch-control geometry single-source (#29953645 Lane 1)', () => {
  it('literals are byte-identical to the former private values', () => {
    expect(TOUCH_STICK_BASE_PX).toBe(128);
    expect(TOUCH_STICK_TRAVEL_PX).toBe(52);
    expect(TOUCH_KNOB_PX).toBe(54);
    expect(TOUCH_FIRE_BUTTON_PX).toBe(96);
    expect(TOUCH_STICK_BASE_PX_LANDSCAPE).toBe(96);
    expect(TOUCH_STICK_TRAVEL_PX_LANDSCAPE).toBe(38);
    // both orientations share the one >=96px FIRE thumb target
    const p = touchLayoutCss({ viewportWidthPx: 390, viewportHeightPx: 844 });
    const l = touchLayoutCss({ viewportWidthPx: 844, viewportHeightPx: 390 });
    expect(p.stickBasePx).toBe(TOUCH_STICK_BASE_PX);
    expect(p.stickTravelPx).toBe(TOUCH_STICK_TRAVEL_PX);
    expect(p.firePx).toBe(TOUCH_FIRE_BUTTON_PX);
    expect(l.stickBasePx).toBe(TOUCH_STICK_BASE_PX_LANDSCAPE);
    expect(l.stickTravelPx).toBe(TOUCH_STICK_TRAVEL_PX_LANDSCAPE);
    expect(l.firePx).toBe(TOUCH_FIRE_BUTTON_PX);
  });
  it('touchLayoutCss + TouchControls consume the names — no restated geometry (#29953645)', () => {
    const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
    const tc = read('src/components/ui/TouchControls.tsx');
    for (const n of ['TOUCH_STICK_BASE_PX', 'TOUCH_STICK_TRAVEL_PX', 'TOUCH_KNOB_PX', 'TOUCH_FIRE_BUTTON_PX']) {
      expect(tc, `TouchControls must consume ${n}`).toContain(n);
    }
    expect(tc).not.toMatch(/const STICK_RADIUS_PX = 52;/);
    expect(tc).not.toMatch(/const KNOB_PX = 54;/);
    expect(tc).not.toMatch(/const BASE_PX = 128;/);
    expect(tc).not.toMatch(/firePx = 96/);
    const c = read('src/constants.ts');
    // the layout branches must not restate the raw geometry any more
    expect(c).not.toMatch(/stickBasePx: 128,/);
    expect(c).not.toMatch(/stickTravelPx: 52,/);
    expect(c).not.toMatch(/stickBasePx: 96,/);
    expect(c).not.toMatch(/stickTravelPx: 38,/);
  });
});

describe('README runbook accuracy (#29953654 Lane 1 clean-clone)', () => {
  const readme = () => readFileSync(resolve(process.cwd(), 'README.md'), 'utf8');
  it('bootstrap files carry no CID — README must not claim the latest CID lives there', () => {
    for (const rel of ['docs/deploy/bootstrap.json', 'public/bootstrap.json']) {
      const parsed = JSON.parse(readFileSync(resolve(process.cwd(), rel), 'utf8')) as Record<string, unknown>;
      expect(parsed.cid, `${rel} must not carry a cid field`).toBeUndefined();
      expect(parsed.latestCid, `${rel} must not carry a latestCid field`).toBeUndefined();
    }
    const r = readme();
    expect(r).not.toMatch(/latest CID is in `docs\/deploy\/bootstrap\.json`/);
    // the honest source of the CID: the served dashboard + the pin output
    expect(r).toContain('latestCid');
    expect(r).toContain('scripts/pin.sh');
  });
  it('clean-clone traps stay documented: build-before-E2E, dev port, ?bootstrap=, prod specs not hermetic', () => {
    const r = readme();
    // playwright serves dist/ — a fresh clone must build first
    expect(r).toContain('npm run build');
    expect(r).toContain('vite preview');
    expect(r).toContain('Timed out waiting from config.webServer');
    // dev server port + non-interactive nix form
    expect(r).toContain('localhost:5173');
    expect(r).toContain('nix develop --command');
    // ?bootstrap= replaces defaults (tests / alternate relay)
    expect(r).toContain('?bootstrap=');
    // prod-kubo specs need the live host — not hermetic
    expect(r).toContain('tests/prod-kubo.spec.ts');
    expect(r).toMatch(/not\s+hermetic/);
    // no stale claims back
    expect(r).not.toContain('push rim to fire');
    expect(r).not.toContain('latest CID is in');
  });
});

describe('decideTurretAim (aim-release hold: no stale-raycast fall-through)', () => {
  it('deflected aim stick owns the turret; centred-but-held stick holds', () => {
    expect(decideTurretAim({ aimActive: true, aimMagnitude: 0.8 })).toBe('touch');
    expect(decideTurretAim({ aimActive: true, aimMagnitude: 0 })).toBe('hold');
    expect(decideTurretAim({ aimActive: true, aimMagnitude: 0, touchUsed: false })).toBe('hold');
  });
  it('released after touch-aim holds until a real mouse move reclaims', () => {
    expect(decideTurretAim({ aimActive: false, aimMagnitude: 0, touchUsed: true })).toBe('hold');
    expect(decideTurretAim({ aimActive: false, aimMagnitude: 0, touchUsed: true, mouseMovedSinceTouch: false })).toBe('hold');
    expect(decideTurretAim({ aimActive: false, aimMagnitude: 0, touchUsed: true, mouseMovedSinceTouch: true })).toBe('mouse');
  });
  it('never touch-aimed: mouse owns (desktop default unchanged) + poisoned input is total', () => {
    expect(decideTurretAim({})).toBe('mouse');
    expect(decideTurretAim({ aimActive: false, aimMagnitude: 0 })).toBe('mouse');
    expect(decideTurretAim({ aimActive: false, aimMagnitude: 0, mouseMovedSinceTouch: true })).toBe('mouse');
    expect(decideTurretAim({ aimMagnitude: Number.NaN })).toBe('mouse');
    // +Infinity magnitude sanitizes to 0 -> centred-but-held still holds
    expect(decideTurretAim({ aimActive: true, aimMagnitude: Number.POSITIVE_INFINITY })).toBe('hold');
    expect(decideTurretAim(undefined as never)).toBe('mouse');
    expect(decideTurretAim(null as never)).toBe('mouse');
  });
  it('hook wires the latch + pointerType-filtered reclaim (source guard)', () => {
    const hook = readFileSync(resolve(process.cwd(), 'src/hooks/useTurretAiming.ts'), 'utf8');
    expect(hook).toContain('decideTurretAim(');
    expect(hook).toContain('touchInput.aimTouched = true');
    expect(hook).toContain("e.pointerType === 'mouse'");
    expect(hook).toContain("source === 'hold'");
    // and the hook must not resurrect the fall-through: no direct
    // `if (touchInput.aim.active)` gate ahead of the decision.
    expect(hook).not.toMatch(/if \(touchInput\.aim\.active\) \{/);
  });
});

describe('aim-side radar clearance for floating spawns (#29953658 Lane 1)', () => {
  it('landscape aim clearance derives from the radar bottom edge, portrait from the hint row', () => {
    const l = touchLayoutCss({ viewportWidthPx: 844, viewportHeightPx: 390 });
    const p = touchLayoutCss({ viewportWidthPx: 390, viewportHeightPx: 844 });
    // Landscape: radar bottom edge y = 390-190 = 200 is the LOWEST
    // bottom edge on the right side (HP row 194 is higher on screen).
    // The aim clearance must equal radarBottomPx so the clamped spawn
    // base top (centre - base/2 = H-clear+4) clears the radar bottom.
    expect(l.aimHudClearBottomPx).toBe(l.radarBottomPx);
    expect(l.aimHudClearBottomPx).toBeLessThan(l.hudClearBottomPx); // 190 < 196: the graze
    const lMinY = floatingStickMinOriginY({ viewportHeightPx: 390, hudClearBottomPx: l.aimHudClearBottomPx });
    for (const y of [10, 120, 300]) {
      const o = clampFloatingStickOrigin({ clientX: 760, clientY: y, viewportWidthPx: 844, viewportHeightPx: 390, basePx: l.stickBasePx, minOriginY: lMinY });
      expect(o.y - l.stickBasePx / 2, `landscape aim origin y=${y}: base top must clear radar bottom (200)`).toBeGreaterThanOrEqual(390 - l.radarBottomPx - 1);
    }
    // Portrait: hint row (240) is lowest; radar bottom (280 ->
    // y=564) already sits 40px above the spawn line (604), so the aim
    // clearance equals the shared one and no spawn moves.
    expect(p.aimHudClearBottomPx).toBe(p.hudClearBottomPx);
    expect(p.aimHudClearBottomPx).toBe(p.hintBottomPx);
    expect(844 - p.radarBottomPx).toBeLessThan(floatingStickMinOriginY({ viewportHeightPx: 844, hudClearBottomPx: p.aimHudClearBottomPx }));
  });
  it('TouchControls + GameScene wire the aim clearance to the right stick only (source guard)', () => {
    const controls = readFileSync(resolve(process.cwd(), 'src/components/ui/TouchControls.tsx'), 'utf8');
    expect(controls).toContain('aimHudClearBottomPx');
    expect(controls).toContain("side === 'right'");
    const scene = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(scene).toContain('touchCss.aimHudClearBottomPx');
  });
});

describe('reference remodel + perf DPR (#29953659 Lane 1: look like arena-view.jpg, fix lag)', () => {
  it('CANVAS_DPR caps below the old [1,2] — fill cost cut at the cap', () => {
    expect(CANVAS_DPR_MAX).toBe(1.5);
    expect(CANVAS_DPR).toEqual([1, 1.5]);
    expect(CANVAS_DPR[1]).toBeLessThan(2);
  });
  it('walls are slim slabs ~1.2-1.6x tank height at presentation, not fat bars', () => {
    expect(WALL_PRESENTATION_HEIGHT).toBe(1.5); // #29953741 ~1.22x tank height (1.2-1.6x gate, was 1.65/1.34x towering)
    const tankH = BODY_HEIGHT + TURRET_HEIGHT;
    expect(WALL_PRESENTATION_HEIGHT / tankH).toBeGreaterThanOrEqual(1.2);
    expect(WALL_PRESENTATION_HEIGHT / tankH).toBeLessThanOrEqual(1.8);
    expect(WALL_CORNER_RADIUS).toBeLessThanOrEqual(1.4 / 2);
    // visual-slim split (#29953679 Lane 1): rendered thin axis is the slim
    // presentation thickness (0.60u, #29953720); corner radius is the small
    // 0.09 cap (#29953720 near-square slab ends) — never half the face
    expect(wallPresentationSize([6, 2.2, 1.4])).toEqual([6, WALL_PRESENTATION_HEIGHT, WALL_PRESENTATION_THICKNESS]);
    expect(wallCornerRadius(wallPresentationSize([6, 2.2, 1.4]))).toBeCloseTo(WALL_CORNER_RADIUS); // 0.18 flat-end cap (#29953725)
  });
  it('chunky saturated toy tank: wider/shorter hull, short thick barrel, dome turret', () => {
    expect(TANK_HULL_COLOR).toBe('#0e62c4'); // #29953737 census saturated-step toward ref (64,134,200)
    expect(PLAYER_COLORS[0]).toBe(TANK_HULL_COLOR);
    expect(MINIMAP_PLAYER_DOT_COLOR).toBe(TANK_HULL_COLOR);
    expect(BODY_WIDTH).toBeGreaterThanOrEqual(1.6);
    expect(BODY_DEPTH).toBeLessThanOrEqual(2.1);
    expect(BARREL_RADIUS).toBeGreaterThanOrEqual(0.1);
    expect(BARREL_LENGTH).toBeLessThanOrEqual(1.4); // #29953751 (was <=1.2; L1.32 so the tip clears the hull nose at spawn — BUG-QA-AAB-5)
    expect(TURRET_VISUAL_SCALE_Y).toBeLessThan(1);
    expect(TURRET_VISUAL_SCALE_Y).toBeGreaterThanOrEqual(0.7);
  });
  it('reference tank proportions: SHORT THICK barrel + SMALL wheels inside the pod (#29953673)', () => {
    // Barrel (#29953700 pixel-measured CORRECTION of #29953673-99's
    // 'short thick stub' reading): ref grid crop barrel shaft ~20px
    // vs cupola ~140px wide and hull ~250px long — a LONG THIN tube
    // protruding ~133px (0.95x cupola width) past the dome face.
    // The stub era (r0.2/L0.82) read as a fat cone barely clearing
    // the dome in crop-xhost vs crop-ref side-by-side.
    expect(BARREL_RADIUS).toBe(0.29); // #29953744 chunky ref cannon (was 0.25 #29953741, 0.26 stub before)
    expect(BARREL_LENGTH).toBe(1.32); // #29953751 (was 1.18 #29953744; embed 0.24 holds rear in slab, exposed 1.08)
    expect(BARREL_LENGTH / BARREL_RADIUS).toBeGreaterThan(4.4); expect(BARREL_LENGTH / BARREL_RADIUS).toBeLessThan(4.7); // #29953751 L/r 4.55 (was 4.07) (was 4.2 #29953741)
    expect(BARREL_RADIUS * 2).toBeLessThan((TURRET_RADIUS * TURRET_DOME_FACTOR * 2) * 0.47); expect(BARREL_RADIUS * 2).toBeGreaterThan((TURRET_RADIUS * TURRET_DOME_FACTOR * 2) * 0.42); // #29953747 shaft 0.45x the larger r0.65 dome diam (was 0.50x r0.575 dome)
    // #29953701 same-pose correction: ref shaft median (46,98,166) is
    // shaded hull blue — barrel painted from tank colour, charcoal retired.
    expect(BARREL_COLOR).toBe('#22262d'); // retired hex pin only (TankModel must not consume — source guard above)
    expect(BARREL_METALNESS).toBe(0); // matte toy paint (#29953701; was 0.3 charcoal sheen)
    expect(BARREL_ROUGHNESS).toBe(TURRET_ROUGHNESS); // barrel matches turret paint (#29953701)
    const turretDepth = TURRET_RADIUS * TURRET_DEPTH_FACTOR;
    const exposed = BARREL_LENGTH - BARREL_EMBED_DEPTH;
    expect(exposed).toBeGreaterThanOrEqual(turretDepth * 0.9); // #29953744 exposed 0.94 vs slab 1.0 (was 0.95)
    expect(BARREL_Z_OFFSET).toBeCloseTo(-(TURRET_RADIUS + BARREL_LENGTH / 2 - BARREL_EMBED_DEPTH), 12);
    // Wheels: small pale discs whose rim stays INSIDE the charcoal pod
    // silhouette (pod height TREAD_HEIGHT, centres on WHEEL_Y_OFFSET).
    // #29953728 continuous-loop remodel (human directive 2026-12-15):
    // middles shrink to r0.20 inside the loop; corner wheels grow to
    // 1.6x and fill the stadium corners. All loop dims derive.
    expect(WHEEL_RADIUS).toBe(0.21); // #29953751 middles r0.21 (0.42u = 39% of loop) — corner step restored (was r0.24 equal-disc read, QA @aab7d77)
    expect(WHEEL_CORNER_RADIUS_FACTOR).toBe(1.7); // #29953761 QA @cf72ae1 BUG-QA-19-3: corner step still subtle at 1.6 (Δr 0.126u) — top of human 1.4-1.7 band, Δr 0.147u (was 1.6 #29953759)
    expect(WHEEL_CORNER_RADIUS).toBeCloseTo(WHEEL_RADIUS * WHEEL_CORNER_RADIUS_FACTOR, 12);
    expect(WHEEL_RADIUS * 2).toBeLessThan(TREAD_HEIGHT); // middle disc < loop height
    expect(WHEEL_SPIN_PER_SPEED).toBeCloseTo(1 / WHEEL_RADIUS, 12); // spin derives
    expect(WHEEL_CORNER_SPIN_PER_SPEED).toBeCloseTo(1 / WHEEL_CORNER_RADIUS, 12);
    expect(wheelSpinPerSpeedForIndex(0)).toBe(WHEEL_CORNER_SPIN_PER_SPEED);
    expect(wheelSpinPerSpeedForIndex(WHEEL_ZS.length - 1)).toBe(WHEEL_CORNER_SPIN_PER_SPEED);
    expect(wheelSpinPerSpeedForIndex(2)).toBe(WHEEL_SPIN_PER_SPEED);
    expect(wheelRadiusForIndex(0)).toBe(WHEEL_CORNER_RADIUS);
    expect(wheelRadiusForIndex(99)).toBe(WHEEL_RADIUS); // invalid index -> middle (never NaN)
    expect(Math.abs(wheelTrackAngleStep(0, 3.2, 0.5, 0) - 3.2 * 0.5 / WHEEL_CORNER_RADIUS)).toBeLessThan(1e-12);
    expect(Math.abs(wheelTrackAngleStep(0, 3.2, 0.5, 2) - 3.2 * 0.5 / WHEEL_RADIUS)).toBeLessThan(1e-12);
    expect(wheelTrackAngleStep(1, 3.2, 0)).toBe(1); // zero-dt holds (legacy contract)
    expect(WHEEL_HUB_RADIUS).toBeCloseTo(WHEEL_RADIUS * 0.46, 12); // #29953755 (was 0.38 #29953689)
    expect(WHEEL_CORNER_HUB_RADIUS).toBeCloseTo(WHEEL_CORNER_RADIUS * 0.46, 12); // #29953755 (was 0.38)
    expect(WHEEL_PITCH - WHEEL_RADIUS * 2).toBeGreaterThanOrEqual(0.04); // charcoal gap between middles
    // loop dims derive from corner radius + band (no restated pod literals)
    expect(TREAD_HEIGHT).toBeCloseTo(2 * (WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH), 12);
    expect(TREAD_LENGTH).toBeCloseTo(2 * (2 * WHEEL_PITCH + WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH), 12);
    expect(Math.max(...WHEEL_ZS) + WHEEL_CORNER_RADIUS).toBeLessThan(TREAD_LENGTH / 2); // corner rim inside band end
    // Loop geometry contract (#29953728): pooled stadium ring spans
    // exactly the derived loop dims; the panel fills the interior.
    const band = pooledTrackLoopGeometry(2 * WHEEL_PITCH, WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH, TRACK_BAND_WIDTH, 0.48, 12);
    band.computeBoundingBox();
    const bb = band.boundingBox!;
    expect(bb.max.x - bb.min.x).toBeCloseTo(0.48, 6); // extrusion = band thickness
    expect(bb.max.y - bb.min.y).toBeCloseTo(TREAD_HEIGHT, 6); // 2*(cornerR+band)
    expect(bb.max.z - bb.min.z).toBeCloseTo(TREAD_LENGTH, 6); // 2*(2*pitch+cornerR+band)
    const panel = pooledTrackLoopGeometry(2 * WHEEL_PITCH, TRACK_PANEL_RADIUS, TRACK_PANEL_RADIUS, 0.18, 12);
    panel.computeBoundingBox();
    expect(panel.boundingBox!.max.y - panel.boundingBox!.min.y).toBeCloseTo(2 * TRACK_PANEL_RADIUS, 6);
    expect(TRACK_PANEL_RADIUS).toBeGreaterThan(WHEEL_CORNER_RADIUS); // panel reaches inside the band, not a smaller ledge
    expect(TRACK_PANEL_RADIUS).toBeLessThanOrEqual(WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH);
    // TankModel consumes the loop pool (no pod box, no tread rounded-box)
    const tmLoop = readFileSync(resolve(process.cwd(), 'src/components/game/TankModel.tsx'), 'utf8');
    for (const n of ['pooledTrackLoopGeometry', 'geos.trackBand', 'geos.trackPanel', 'geos.cornerWheel', 'WHEEL_CORNER_RADIUS']) expect(tmLoop, `TankModel must consume ${n}`).toContain(n);
    expect(tmLoop).not.toContain('geos.tread');
  });
  it('road wheels are SEPARATED discs + pale muzzle rim frames the bore (#29953686, QA @e216088 P3)', () => {
    // QA: "5 road wheels/side + hollow muzzle still not discernible at
    // spawn zoom (dark pods read, wheels merge)". Root cause was
    // geometric, not contrast: diameter 0.43 > pitch 0.41 made
    // neighbouring pale discs overlap into one strip. Pin the
    // separation contract: a charcoal gap between every rim pair,
    // the family inside the pod run, and the pale rim proud of the
    // barrel tip flare framing the pure-black bore.
    expect(WHEEL_RADIUS * 2).toBeLessThan(WHEEL_PITCH); // discs never overlap
    expect(WHEEL_PITCH - WHEEL_RADIUS * 2).toBeGreaterThan(0.02); // charcoal gap reads at zoom
    // #29953757 QA @755e6ec BUG-QA-755-1: the CORNER->adjacent-middle gap
    // was only 0.064u at pitch 0.60 (pitch - cornerR - middleR) while
    // middle-to-middle was 0.18u — the tall ends merged with their
    // neighbours into one pale scalloped strip and the corner step
    // vanished at spawn zoom. Pin the corner-side gap >=0.12u so a
    // pitch/radius edit that re-merges the ends fails loudly.
    expect(WHEEL_PITCH - WHEEL_CORNER_RADIUS - WHEEL_RADIUS).toBeGreaterThanOrEqual(0.12);
    // #29953761 QA @cf72ae1 BUG-QA-19-3: corner step must also read in
    // RADIUS (Δr corner-middle >=0.14u at the human 1.7x top) — the
    // 1.6x Δr 0.126u was still 'subtle at 100% zoom' even with gaps held.
    expect(WHEEL_CORNER_RADIUS - WHEEL_RADIUS).toBeGreaterThanOrEqual(0.14);
    expect(WHEEL_CORNER_RADIUS_FACTOR).toBeGreaterThanOrEqual(1.4);
    expect(WHEEL_CORNER_RADIUS_FACTOR).toBeLessThanOrEqual(1.7); // human band 1.4-1.7x
    expect(Math.max(...WHEEL_ZS) + WHEEL_CORNER_RADIUS).toBeLessThan(TREAD_LENGTH / 2); // corner rim inside band end (#29953728)
    expect(MUZZLE_RIM_RADIUS_FACTOR).toBeGreaterThan(BARREL_END_RADIUS_FACTOR); // lip proud of tip flare
    expect(MUZZLE_RIM_THICKNESS).toBeGreaterThan(0);
    expect(MUZZLE_RIM_SEGMENTS).toBeGreaterThanOrEqual(BARREL_SEGMENTS); // round lip matching barrel
    const lum = (hex: string): number => { const c = new THREE.Color(hex); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; };
    expect(lum(BARREL_COLOR)).toBeLessThan(0.1); // retired charcoal stays dark — a revert cannot silently re-read as blue paint
    expect(lum(MUZZLE_BORE_COLOR)).toBeLessThan(lum(TANK_HULL_COLOR)); // black bore reads as the hole in the blue tip (#29953701)
    const tm2 = readFileSync(resolve(process.cwd(), 'src/components/game/TankModel.tsx'), 'utf8');
    for (const n of ['MUZZLE_RIM_RADIUS_FACTOR', 'MUZZLE_RIM_THICKNESS', 'MUZZLE_RIM_SEGMENTS']) expect(tm2, `TankModel must consume ${n}`).toContain(n);
    expect(tm2, 'TankModel must not consume the retired pale rim paint (#29953701)').not.toContain('MUZZLE_RIM_COLOR');
  });
  it('road wheels resolve at overview zoom: proud matte discs + orbiting bolt dot (#29953689, QA @e7a5561 P3)', () => {
    // QA @e7a5561 P3: "5 road wheels/side still do not resolve at spawn
    // zoom (pods read as solid dark blocks)" — even after the #29953686
    // pitch/gap split. Side-by-side vs arena-view.jpg the discs were
    // flush-set into the pod face AND metalness 0.3 washed the pale
    // #e8ecf0 to mid-grey under the studio rig; disc+hub are also
    // rotationally symmetric, so the ground-speed spin (rotation.x in
    // Tank/RemoteTanks) was invisible on a moving tank.
    expect(WHEEL_THICKNESS).toBe(0.64); // #29953741: disc face 0.08u proud of the 0.48 band face (was 0.56/0.04u flush read)
    // Outer disc face vs pod outer face (both centred at
    // WHEEL_X_OFFSET+TREAD_THICKNESS inset on the same centreline):
    // disc face = TREAD_THICKNESS/2 + WHEEL_THICKNESS/2 from centre,
    // pod face = TREAD_THICKNESS/2 — the disc must stand proud of the
    // pod face or it is occluded/set into the charcoal slab.
    const discFaceFromCentre = TREAD_THICKNESS / 2 + WHEEL_THICKNESS / 2;
    const podFaceFromCentre = TREAD_THICKNESS / 2; // tread centre = wheel centre
    expect(discFaceFromCentre).toBeGreaterThan(podFaceFromCentre);
    expect(discFaceFromCentre - podFaceFromCentre).toBeGreaterThanOrEqual(0.1);
    expect(WHEEL_METALNESS).toBe(0); // matte paint keeps the pale read
    expect(WHEEL_ROUGHNESS).toBeGreaterThanOrEqual(0.8);
    // Bolt dot: inside the rim, outside the hub cap, on the disc face —
    // orbits under spin so wheel rotation is visible while driving.
    expect(WHEEL_BOLT_OFFSET).toBeGreaterThan(WHEEL_HUB_RADIUS + WHEEL_BOLT_RADIUS);
    expect(WHEEL_BOLT_OFFSET + WHEEL_BOLT_RADIUS).toBeLessThan(WHEEL_RADIUS);
    // #29953710 (QA Nit-3 carry): bolt 0.035 = 2.6px at 720p spawn zoom —
    // measured it merges into the hub at overview. Pin r>=0.05 (>=3.7px)
    // AND the containment above (0.156+0.055 < 0.23 rim, hub+bolt < offset).
    expect(WHEEL_BOLT_RADIUS).toBe(0.05); // #29953744 scaled for r0.20 middles (hub 0.076+0.05<offset 0.136); was 0.045 #29953741
    expect(WHEEL_BOLT_THICKNESS).toBeGreaterThan(0);
    const lum = (hex: string): number => { const c = new THREE.Color(hex); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; };
    expect(lum(WHEEL_COLOR) - lum(WHEEL_BOLT_COLOR)).toBeGreaterThan(0.28); // #29953755 LINEAR: 0.332 (was >0.4 near-white)
    const tm3 = readFileSync(resolve(process.cwd(), 'src/components/game/TankModel.tsx'), 'utf8');
    for (const n of ['WHEEL_BOLT_COLOR', 'WHEEL_BOLT_RADIUS', 'WHEEL_BOLT_THICKNESS', 'WHEEL_BOLT_OFFSET']) expect(tm3, `TankModel must consume ${n}`).toContain(n);
    expect(tm3).toContain('geos.bolt'); // dot mesh present in the spin group
  });
  it('diamond tiles: 8 minor tiles per 6u maze cell (#29953741 fine ref diamonds)', () => {
    expect(GRID_MAJOR_SIZE / GRID_MINOR_SIZE).toBe(8); // (#29953741 8 minors/cell; was 4)
    // Line colour measured vs reference (arena-view.jpg floor crop): fill lum ~0.947,
    // line pixels ~0.67. Previous #c9d1db (lum 0.816) blended to gap 0.16 vs ref 0.24
    // and read near-white at overview; #a7b4c2 (lum ~0.70) restores the ref gap.
    // #29953697 census: rendered line bucket median (170,179,191) B-R=+21 vs
    // ref (163,171,178) B-R=+15 at the same luminance — albedo B-R was +27.
    // #b9c0c6 keeps lum 0.70 (gap preserved) at B-R=+13. NC: #a7b4c2 fails.
    expect(GRID_COLOR).toBe(0xb9c0c6);
    { const br = ((GRID_COLOR >> 0 & 255) - (GRID_COLOR >> 16 & 255)); expect(br).toBeLessThanOrEqual(16); expect(br).toBeGreaterThanOrEqual(6); } // #29953697: ref line B-R ~+15 (was +27 blue cast)
    const r = (GRID_COLOR >> 16 & 255) / 255, g = (GRID_COLOR >> 8 & 255) / 255, b = (GRID_COLOR & 255) / 255;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b; // sRGB-space, vs ref line 0.67 / fill 0.95
    expect(lum).toBeGreaterThan(0.62);
    expect(lum).toBeLessThan(0.78);
    expect(0.947 - lum).toBeGreaterThan(0.18); // ref-like gap to the reference fill
  });
  it('grid shader gives minor lines FULL weight (QA @e216088 P3 coarse graph-paper)', () => {
    // The old fragment dimmed minors to 0.5x (mix(0.5*a, a, g2)), so only
    // the 6u majors read at overview zoom — coarse graph paper, reference
    // diamond tiles invisible. Uniform max(g1,g2) weight now; pin against
    // reintroducing the dimming (negative control: old shader fails).
    const gh = readFileSync(resolve(process.cwd(), 'src/helpers/InfiniteGridHelper.ts'), 'utf8');
    expect(gh).toContain('max(g1, g2)');
    expect(gh).not.toContain('mix(0.5 * gl_FragColor.a');
  });
  it('GameScene consumes CANVAS_DPR (no private [1,2] restatement)', () => {
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(gs).toContain('CANVAS_DPR');
    expect(gs).not.toContain('dpr={[1, 2]}');
  });
});

describe('cosmetic spring juice (#29953660 Lane 1 — giggly feel, visual only)', () => {
  it('springStep is under-damped: overshoots target then settles (zeta<1 jiggle)', () => {
    let s = { x: 0, v: 0 };
    let peak = 0;
    for (let t = 0; t < 3; t += 1 / 60) {
      s = springStep(s, 1, 1 / 60);
      peak = Math.max(peak, s.x);
    }
    expect(peak).toBeGreaterThan(1.05); // overshoot proves under-damping
    expect(s.x).toBeCloseTo(1, 1); // settled after 3s
    expect(Math.abs(s.v)).toBeLessThan(0.05);
  });

  it('springStep returns a fresh state and holds on invalid delta', () => {
    const s0 = { x: 0.5, v: 1 };
    const s1 = springStep(s0, 0, 0);
    expect(s1).toEqual({ x: 0.5, v: 1 });
    expect(s1).not.toBe(s0);
    expect(springStep(s0, 0, Number.NaN)).toEqual({ x: 0.5, v: 1 });
    expect(springStep(s0, 0, -1)).toEqual({ x: 0.5, v: 1 });
  });

  it('springStep survives poisoned state/target/params (falls back to defaults)', () => {
    const s = springStep({ x: Number.NaN, v: Infinity } as never, Number.NaN, 1 / 60, Number.NaN, -1);
    expect(Number.isFinite(s.x)).toBe(true);
    expect(Number.isFinite(s.v)).toBe(true);
    // invalid stiffness/zeta fall back to defaults: step toward 0 from x=0.1 moves toward 0
    const s2 = springStep({ x: 0.1, v: 0 }, 0, 1 / 60, 0, 0);
    expect(s2.x).toBeLessThan(0.1);
  });

  it('springStep long frames are capped (no explosion on hitch)', () => {
    const s = springStep({ x: 0, v: 0 }, 1, 10);
    expect(Math.abs(s.x)).toBeLessThan(2);
    expect(Number.isFinite(s.x)).toBe(true);
  });

  it('recoil spring: kick then overshoot/settle (barrel droop)', () => {
    let s = springKick({ x: 0, v: 0 }, RECOIL_KICK_VELOCITY);
    expect(s.v).toBe(RECOIL_KICK_VELOCITY);
    let peak = 0;
    for (let t = 0; t < 1.5; t += 1 / 60) {
      s = springStep(s, 0, 1 / 60, RECOIL_STIFFNESS, RECOIL_DAMPING_ZETA);
      peak = Math.max(peak, s.x);
    }
    expect(peak).toBeGreaterThan(0.02);
    expect(Math.abs(s.x)).toBeLessThan(0.01);
  });

  it('squash spring: kick decays toward 0 bounded by IMPACT_SQUASH_MAX', () => {
    let s = springKick({ x: 0, v: 0 }, IMPACT_SQUASH_KICK_VELOCITY);
    let peak = 0;
    for (let t = 0; t < 1.5; t += 1 / 60) {
      s = springStep(s, 0, 1 / 60, IMPACT_SQUASH_STIFFNESS, IMPACT_SQUASH_DAMPING_ZETA);
      peak = Math.max(peak, s.x);
    }
    expect(peak).toBeGreaterThan(0);
    expect(Math.abs(s.x)).toBeLessThan(0.01);
    expect(IMPACT_SQUASH_MAX).toBeLessThan(0.3); // readable but sane
  });

  it('hullAccelFromVelocity: forward accel reads positive along heading (sin,cos)', () => {
    // yaw=pi (forward (0,-1) in XZ... heading (sin pi, cos pi)=(0,-1))
    const a = hullAccelFromVelocity(0, 0, 0, -10, Math.PI, 0.5);
    expect(a.fwdAcc).toBeCloseTo(20, 5);
    expect(a.latAcc).toBeCloseTo(0, 5);
    // yaw=0, velocity change purely +x is lateral (right)
    const b = hullAccelFromVelocity(0, 0, 5, 0, 0, 0.5);
    expect(b.fwdAcc).toBeCloseTo(0, 5);
    expect(b.latAcc).toBeCloseTo(10, 5);
  });

  it('hullAccelFromVelocity: invalid delta/samples yield 0 (jiggle rests)', () => {
    expect(hullAccelFromVelocity(0, 0, 10, 0, 0, 0)).toEqual({ fwdAcc: 0, latAcc: 0 });
    expect(hullAccelFromVelocity(Number.NaN, 0, 0, 0, 0, 0.5)).toEqual({ fwdAcc: 0, latAcc: 0 });
  });

  it('springTargets: pitch under accel, roll into turn, bob at speed — all clamped', () => {
    const t1 = springTargets(10, 0, 0);
    expect(t1.pitch).toBeCloseTo(10 * SPRING_PITCH_PER_ACCEL, 10);
    expect(t1.pitch).toBeLessThanOrEqual(SPRING_PITCH_MAX);
    expect(springTargets(1e6, 0, 0).pitch).toBe(SPRING_PITCH_MAX);
    expect(springTargets(0, 1e6, 0).roll).toBe(SPRING_ROLL_MAX);
    expect(springTargets(-1e6, 0, 0).pitch).toBe(-SPRING_PITCH_MAX);
    const tBob = springTargets(0, 0, 10);
    expect(tBob.bob).toBeLessThan(0); // compressed under drive
    expect(Math.abs(tBob.bob)).toBeLessThanOrEqual(SPRING_BOB_MAX);
    expect(springTargets(Number.NaN, Number.NaN, Number.NaN)).toEqual({ pitch: 0, roll: 0, bob: 0 });
  });

  it('spring constants are the shipped under-damped tuning', () => {
    expect(SPRING_DAMPING_ZETA).toBeLessThan(1);
    expect(SPRING_DAMPING_ZETA).toBeGreaterThan(0);
    expect(RECOIL_DAMPING_ZETA).toBeLessThan(1);
    expect(WHEEL_SPIN_PER_SPEED).toBeCloseTo(1 / WHEEL_RADIUS, 12); // derives (#29953673, was 1/0.24)
    expect(SPRING_STIFFNESS).toBeGreaterThan(0);
  });

  it('Tank/RemoteTanks consume the spring helpers (no private reimplementation)', () => {
    const tank = readFileSync(resolve(process.cwd(), 'src/components/game/Tank.tsx'), 'utf8');
    const rem = readFileSync(resolve(process.cwd(), 'src/components/game/RemoteTanks.tsx'), 'utf8');
    const tm = readFileSync(resolve(process.cwd(), 'src/components/game/TankModel.tsx'), 'utf8');
    for (const n of ['springStepInto', 'springKickInto', 'hullAccelInto', 'springTargetsInto']) {
      expect(tank, `Tank must consume ${n}`).toContain(n);
      expect(rem, `RemoteTanks must consume ${n}`).toContain(n);
    }
    expect(tm).toContain('barrelRef');
    expect(tm).toContain('wheelRefs');
  });

  it('springStepInto/springKickInto/hullAccelInto/springTargetsInto are value-identical to the allocating forms (#29953676 zero-alloc juice)', () => {
    // Matrix over valid + poisoned inputs: the in-place forms must
    // produce byte-identical values (same math, no fresh objects).
    const states = [{ x: 0, v: 0 }, { x: 0.5, v: 1 }, { x: -0.3, v: -2 }, { x: Number.NaN, v: Infinity } as never];
    for (const s of states) {
      for (const [tgt, dt, k, z] of [[1, 1 / 60, SPRING_STIFFNESS, SPRING_DAMPING_ZETA], [0, 0, 90, 0.35], [0.2, 0, 90, 0.35], [Number.NaN, 1 / 60, Number.NaN, -1], [-1, 10, 0, 0]] as const) {
        const out = { x: 99, v: 99 };
        const got = springStepInto(out, s, tgt, dt, k, z);
        expect(got).toBe(out); // truly in-place: same object back
        expect(got).toEqual(springStep(s, tgt, dt, k, z));
      }
      const ko = { x: 99, v: 99 };
      expect(springKickInto(ko, s, 3.5)).toBe(ko);
      expect(ko).toEqual(springKick(s, 3.5));
    }
    const ao = { fwdAcc: 99, latAcc: 99 };
    expect(hullAccelInto(ao, 0, 0, 0, -10, Math.PI, 0.5)).toBe(ao);
    expect(ao).toEqual(hullAccelFromVelocity(0, 0, 0, -10, Math.PI, 0.5));
    expect(hullAccelInto(ao, 0, 0, 1, 2, 0.7, 0)).toEqual({ fwdAcc: 0, latAcc: 0 });
    const to = { pitch: 99, roll: 99, bob: 99 };
    expect(springTargetsInto(to, 10, -4, 8)).toBe(to);
    expect(to).toEqual(springTargets(10, -4, 8));
    expect(springTargetsInto(to, Number.NaN, Number.NaN, Number.NaN)).toEqual({ pitch: 0, roll: 0, bob: 0 });
    // A long in-place chain matches the allocating chain step-for-step.
    let a: { x: number; v: number } = { x: 0, v: 0 };
    const b = { x: 0, v: 0 };
    for (let i = 0; i < 120; i++) { a = springStep(a, 1, 1 / 60); springStepInto(b, b, 1, 1 / 60); expect(b).toEqual(a); }
  });

  it('60Hz juice + shell-target paths allocate nothing per frame (#29953676)', () => {
    const tank = readFileSync(resolve(process.cwd(), 'src/components/game/Tank.tsx'), 'utf8');
    const rem = readFileSync(resolve(process.cwd(), 'src/components/game/RemoteTanks.tsx'), 'utf8');
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    const sh = readFileSync(resolve(process.cwd(), 'src/components/game/Shells.tsx'), 'utf8');
    for (const [name, src] of [['Tank', tank], ['RemoteTanks', rem]] as const) {
      // The allocating wrappers must not appear on the per-frame path
      // (word-boundary: springStepInto must not trip the springStep check).
      expect(src, `${name} must not call allocating springStep`).not.toMatch(/(?<![A-Za-z])springStep\(/);
      expect(src, `${name} must not call allocating springKick`).not.toMatch(/(?<![A-Za-z])springKick\(/);
      expect(src, `${name} must not call allocating hullAccelFromVelocity`).not.toContain('hullAccelFromVelocity(');
      expect(src, `${name} must not call allocating springTargets`).not.toMatch(/(?<![A-Za-z])springTargets\(/);
    }
    // Shell targets: caller-owned temp in, no minted Vector3 in getPos.
    expect(sh).toContain('getPos(_targetPos)');
    expect(gs).not.toContain('getPos: () =>');
    const getPosBlocks = [...gs.matchAll(/getPos: \(out\) => \{[\s\S]*?\n {6}\},/g)].map((m) => m[0]).join('\n');
    expect(getPosBlocks.length).toBeGreaterThan(0);
    expect(getPosBlocks, 'getPos bodies must not mint Vector3s').not.toContain('new THREE.Vector3');
    // State-publish interval reuses the module temps (no mp2/md2 minting).
    expect(gs).not.toContain('const mp2');
    expect(gs).toContain('tank.getMuzzleWorld(_mp, _md)');
  });

  it('differential track spin: signed forward + pivot counter-rotation, never-fed poison reads 0 (#29953712)', () => {
    // Half-track derives from the wheel-centre line the model renders
    // Half-track derives from the wheel-centre line the model renders
    // (TankModel: side*(WHEEL_X_OFFSET + TREAD_THICKNESS/2 - INSET)) —
    // the BAND centreline (#29953746; the old full-thickness form pinned
    // the pre-fix centre-on-band-face bug, so a revert of either side
    // now breaks here).
    expect(WHEEL_TRACK_HALF_WIDTH).toBeCloseTo(WHEEL_X_OFFSET + TREAD_THICKNESS / 2 - TREAD_CENTER_INSET, 12);
    expect(WHEEL_TRACK_HALF_WIDTH).toBeGreaterThan(BODY_WIDTH / 2);
    const out = { left: 0, right: 0 };
    // Straight forward: both tracks equal.
    expect(wheelTrackSpeeds(out, 5, 0)).toEqual({ left: 5, right: 5 });
    // Reverse: NEGATIVE both sides (the old unsigned speed spun fwd).
    expect(wheelTrackSpeeds(out, -5, 0)).toEqual({ left: -5, right: -5 });
    // Pivot in place (φ increasing = heading turns screen-right at φ=0,
    // right track faster): equal-magnitude OPPOSITE signs.
    const p = wheelTrackSpeeds(out, 0, 1);
    expect(p.left).toBeCloseTo(-WHEEL_TRACK_HALF_WIDTH, 12);
    expect(p.right).toBeCloseTo(WHEEL_TRACK_HALF_WIDTH, 12);
    expect(p.left).toBe(-p.right);
    // Counter-turn mirrors; drive+turn adds on the outside track.
    expect(wheelTrackSpeeds(out, 0, -1).right).toBeCloseTo(-WHEEL_TRACK_HALF_WIDTH, 12);
    const arc = wheelTrackSpeeds(out, 4, 2);
    expect(arc.right - arc.left).toBeCloseTo(2 * 2 * WHEEL_TRACK_HALF_WIDTH, 12);
    expect((arc.left + arc.right) / 2).toBe(4);
    // Invalid inputs never poison the spin groups.
    expect(wheelTrackSpeeds(out, Number.NaN, Number.POSITIVE_INFINITY)).toEqual({ left: 0, right: 0 });
    expect(wheelTrackSpeeds(out, 3, 3, -1)).toEqual({ left: 3, right: 3 }); // bad half-track -> straight
    expect(wheelTrackAngleStep(1.5, Number.NaN, 0.016)).toBe(1.5);
    expect(wheelTrackAngleStep(1.5, 5, Number.NaN)).toBe(1.5);
    expect(wheelTrackAngleStep(1.5, 5, -0.1)).toBe(1.5);
    expect(wheelTrackAngleStep(Number.NaN, 0, 0.016)).toBe(0);
    // Angle integrates speed/radius exactly (sign preserved).
    expect(wheelTrackAngleStep(0, -2.3, 0.5)).toBeCloseTo(-2.3 * 0.5 * WHEEL_SPIN_PER_SPEED, 12);
  });

  it('Tank/RemoteTanks consume differential track spin, no unsigned-speed spin left (#29953712)', () => {
    const tank = readFileSync(resolve(process.cwd(), 'src/components/game/Tank.tsx'), 'utf8');
    const rem = readFileSync(resolve(process.cwd(), 'src/components/game/RemoteTanks.tsx'), 'utf8');
    for (const [name, src] of [['Tank', tank], ['RemoteTanks', rem]] as const) {
      expect(src, `${name} must consume wheelTrackSpeeds`).toContain('wheelTrackSpeeds');
      expect(src, `${name} must consume wheelTrackAngleStep`).toContain('wheelTrackAngleStep');
      expect(src, `${name} must not keep the unsigned-speed spin`).not.toContain('WHEEL_SPIN_PER_SPEED');
    }
    // Per-side application: first half of wheelRefs = left track.
    expect(tank).toContain('wheelAngleLeft');
    expect(rem).toContain('wheelAngleRight');
  });

  it('juice never writes the Rapier body (visual-only proof)', () => {
    const tank = readFileSync(resolve(process.cwd(), 'src/components/game/Tank.tsx'), 'utf8');
    // kickVisual mutates only spring state; no setLinvel/setAngvel outside the dead-park block
    const kickBlock = tank.slice(tank.indexOf('kickVisual:'), tank.indexOf('getJuice:'));
    expect(kickBlock).not.toContain('setLinvel');
    expect(kickBlock).not.toContain('setAngvel');
    expect(tank).toContain('juiceGroupRef');
  });
});

describe('on-demand shadow refresh (#29953683 Lane 1, TOP MISSION B tail)', () => {
  const base = { localX: 0, localZ: 0, localYaw: 0, rigKey: '0:0', peerActive: false, shellLive: false, juiceAmp: 0, nowSeconds: 10, lastRefreshSeconds: 10 };
  it('still scene: no refresh until the heartbeat floor (dummy sweeps self-heal)', () => {
    expect(SHADOW_HEARTBEAT_SECONDS).toBeGreaterThan(0);
    expect(SHADOW_HEARTBEAT_SECONDS).toBeLessThanOrEqual(1);
    expect(shadowRefreshDue(base)).toBe(false);
    expect(shadowRefreshDue({ ...base, nowSeconds: 10 + SHADOW_HEARTBEAT_SECONDS - 0.01 })).toBe(false);
    expect(shadowRefreshDue({ ...base, nowSeconds: 10 + SHADOW_HEARTBEAT_SECONDS })).toBe(true);
  });
  it('any caster motion forces a refresh (tank move/turn, juice, peer, shell)', () => {
    // Past the 30Hz cap window (see the cap test below): base stamps
    // lastRefresh at now=10, so motion asks are read at now=11.
    const aged = { ...base, nowSeconds: 10 + SHADOW_MIN_INTERVAL_SECONDS + 0.01 }; // past cap, inside heartbeat
    expect(shadowRefreshDue({ ...aged, localX: 0.01 })).toBe(true);
    expect(shadowRefreshDue({ ...aged, localZ: -0.01 })).toBe(true);
    expect(shadowRefreshDue({ ...aged, localYaw: 0.01 })).toBe(true);
    // Rapier rest jitter (~1e-4 u/frame) + yaw float noise is NOT
    // motion: at/below the epsilon the gate stays closed.
    expect(SHADOW_MOTION_EPSILON).toBeGreaterThan(0);
    expect(shadowRefreshDue({ ...base, localX: SHADOW_MOTION_EPSILON })).toBe(false);
    expect(shadowRefreshDue({ ...base, localYaw: SHADOW_MOTION_EPSILON / 2 })).toBe(false);
    expect(shadowRefreshDue({ ...aged, juiceAmp: SHADOW_JUICE_AMP + 0.001 })).toBe(true);
    expect(shadowRefreshDue({ ...aged, juiceAmp: SHADOW_JUICE_AMP })).toBe(false); // at-rest epsilon
    expect(shadowRefreshDue({ ...aged, peerActive: true })).toBe(true);
    expect(shadowRefreshDue({ ...aged, shellLive: true })).toBe(true);
  });
  it('moving casters refresh at most SHADOW_MIN_INTERVAL_SECONDS apart (30Hz cap, human 2026-12-14 BUG-QA131-1)', () => {
    // Motion asks every frame while driving, but the sun-map
    // re-render must not run at 60Hz under a vsync-bound frame — that
    // is the desktop p95 spike QA measured (33.3ms). A motion ask
    // inside the interval is deferred, not dropped: expiry refreshes.
    expect(SHADOW_MIN_INTERVAL_SECONDS).toBeGreaterThan(0);
    expect(SHADOW_MIN_INTERVAL_SECONDS).toBeLessThanOrEqual(0.05);
    const moving = { ...base, localX: 0.5, localZ: 0.5 };
    expect(shadowRefreshDue(moving)).toBe(false); // same instant as last refresh
    expect(shadowRefreshDue({ ...moving, nowSeconds: 10 + SHADOW_MIN_INTERVAL_SECONDS - 0.005 })).toBe(false);
    expect(shadowRefreshDue({ ...moving, nowSeconds: 10 + SHADOW_MIN_INTERVAL_SECONDS + 0.005 })).toBe(true);
    expect(shadowRefreshDue({ ...moving, peerActive: true })).toBe(false); // peers capped too
    expect(shadowRefreshDue({ ...moving, shellLive: true })).toBe(false); // shells capped too
  });
  it('first frame + poisoned clock fail open to a refresh (never a frozen unshadowed frame)', () => {
    expect(shadowRefreshDue({ ...base, lastRefreshSeconds: -Infinity })).toBe(true);
    expect(shadowRefreshDue({ ...base, nowSeconds: NaN })).toBe(true);
    expect(shadowRefreshDue({ ...base, nowSeconds: 5 })).toBe(true); // clock rewound
  });
  it('wiring: Canvas disables autoUpdate, SceneSetup gates needsUpdate on shadowRefreshDue', () => {
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    const ss = readFileSync(resolve(process.cwd(), 'src/components/scene/SceneSetup.tsx'), 'utf8');
    expect(gs).toContain('gl.shadowMap.autoUpdate = false');
    expect(ss).toContain('shadowRefreshDue');
    expect(ss).toContain('needsUpdate = true');
    expect(ss).toContain('__tank2tankShadowRefreshes');
  });
});

describe('stamp-driven reload bar (#29953661 Lane 1 — zero 60Hz React churn in useFrame)', () => {
  it('cooldownLeftAt/reloadFraction: full just-fired, ready at end, clamped beyond', () => {
    const end = 100 + FIRE_COOLDOWN;
    expect(cooldownLeftAt(end, 100)).toBeCloseTo(FIRE_COOLDOWN, 10);
    expect(reloadFraction(end, 100)).toBeCloseTo(0, 10);
    expect(cooldownLeftAt(end, 100 + FIRE_COOLDOWN / 2)).toBeCloseTo(FIRE_COOLDOWN / 2, 10);
    expect(reloadFraction(end, 100 + FIRE_COOLDOWN / 2)).toBeCloseTo(0.5, 10);
    expect(cooldownLeftAt(end, end)).toBe(0);
    expect(reloadFraction(end, end + 5)).toBe(1);
    expect(reloadFraction(0, 100)).toBe(1); // never fired = READY
    expect(COOLDOWN_UI_STEP_MS).toBeGreaterThan(0);
    expect(COOLDOWN_UI_STEP_MS).toBeLessThanOrEqual(100);
  });

  it('poisoned stamp/now fails closed to READY (never wedged on RELOADING)', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity]) {
      expect(cooldownLeftAt(bad, 100)).toBe(0);
      expect(cooldownLeftAt(100, bad)).toBe(0);
      expect(reloadFraction(bad, 100)).toBe(1);
      expect(cooldownNextWakeMs(bad, 100)).toBe(0);
    }
    // future-poisoned stamp is clamped to one cooldown, not Infinity
    expect(cooldownLeftAt(1e9, 100)).toBe(FIRE_COOLDOWN);
  });

  it('custom upgraded duration (0.208s): cooldownLeftAt/reloadFraction/cooldownNextWakeMs animate on it', () => {
    const D = 0.208; const end = 50 + D;
    expect(cooldownLeftAt(end, 50, D)).toBeCloseTo(D, 10);
    expect(reloadFraction(end, 50, D)).toBeCloseTo(0, 10);
    expect(cooldownLeftAt(end, 50 + D / 2, D)).toBeCloseTo(D / 2, 10);
    expect(reloadFraction(end, 50 + D / 2, D)).toBeCloseTo(0.5, 10);
    expect(cooldownLeftAt(end, end, D)).toBe(0);
    expect(reloadFraction(end, end + 1, D)).toBe(1);
    // clamp respects the upgraded cap, not FIRE_COOLDOWN
    expect(cooldownLeftAt(1e9, 100, D)).toBe(D);
    expect(cooldownNextWakeMs(end, 50, D)).toBeCloseTo(COOLDOWN_UI_STEP_MS, 6);
    expect(cooldownNextWakeMs(end, end, D)).toBe(0);
    // default stays backwards-compatible
    expect(cooldownLeftAt(end, 50)).toBeCloseTo(Math.min(D, FIRE_COOLDOWN), 10);
    expect(cooldownLeftAt(100 + FIRE_COOLDOWN, 100, Number.NaN)).toBeCloseTo(FIRE_COOLDOWN, 10);
  });

  it('cooldownNextWakeMs parks on the 50ms grid and stops at ready', () => {
    const end = 100 + FIRE_COOLDOWN;
    expect(cooldownNextWakeMs(end, 100)).toBeCloseTo(COOLDOWN_UI_STEP_MS, 6);
    expect(cooldownNextWakeMs(end, 100.01)).toBeCloseTo(COOLDOWN_UI_STEP_MS - 10, 6);
    expect(cooldownNextWakeMs(end, end)).toBe(0);
    expect(cooldownNextWakeMs(end, end + 1)).toBe(0);
    expect(cooldownNextWakeMs(0, 100)).toBe(0);
  });

  it('GameScene stamps reload once per shot and never setStates cooldown in useFrame; Hud ticks locally', () => {
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    const hud = readFileSync(resolve(process.cwd(), 'src/components/ui/Hud.tsx'), 'utf8');
    expect(gs).toContain('setCooldownEndsAt(nowSeconds() + effectiveCooldown)');
    expect(gs).toContain('cooldownEndsAtSeconds={cooldownEndsAt}');
    expect(gs).not.toContain('setCooldownUi');
    const frame = gs.slice(gs.indexOf('function FrameDriver'), gs.indexOf('const noticeLife ='));
    expect(frame).not.toContain('setCooldown');
    expect(hud).toContain('cooldownNextWakeMs(cooldownEndsAtSeconds, now');
    expect(hud).toContain('reloadFraction(cooldownEndsAtSeconds, reloadNow');
    expect(hud).toContain('cooldownDurationSeconds');
    expect(hud).toContain('upgrade-ready-badge');
    expect(hud).not.toContain('cooldownLeft: number');
  });
});

describe('visual-slim wall thickness (#29953679 Lane 1 — reference upright slabs, presentation only)', () => {
  it('canonical walls slim the thin axis to 0.60u in BOTH orientations; long axis + centreline length preserved; height unchanged', () => {
    expect(WALL_PRESENTATION_THICKNESS).toBe(0.75); // #29953741 slim slab end (was 0.9 #29953725 thick-bar read)
    expect(wallPresentationSize([6, 2.2, 1.4])).toEqual([6, WALL_PRESENTATION_HEIGHT, 0.75]); // horiz run (#29953741)
    expect(wallPresentationSize([1.4, 2.2, 6])).toEqual([0.75, WALL_PRESENTATION_HEIGHT, 6]); // vert run (#29953741)
    // slim share of the 1.4u collider footprint: ~51%, inside the collider on both sides (0.34u inset/side) so nothing pokes through the visible face
    expect(WALL_PRESENTATION_THICKNESS / 1.4).toBeCloseTo(0.75 / 1.4);
    expect(WALL_PRESENTATION_THICKNESS).toBeLessThan(1.4);
    expect((1.4 - WALL_PRESENTATION_THICKNESS) / 2).toBeCloseTo(0.325); // #29953741
    // small flat-end radius (#29953711): 0.18 cap, straight end faces survive
    expect(wallCornerRadius(wallPresentationSize([6, 2.2, 1.4]))).toBeCloseTo(0.15); // #29953741
    expect(wallCornerRadius(wallPresentationSize([1.4, 2.2, 6]))).toBeCloseTo(0.15);
  });
  it('never fattens a thinner wall and never propagates NaN: degenerate axes fall back to the presentation thickness', () => {
    expect(wallPresentationSize([6, 2.2, 0.5])).toEqual([6, WALL_PRESENTATION_HEIGHT, 0.5]); // thinner stays thinner (#29953720 re-derived)
    expect(wallPresentationSize([0.5, 2.2, 6])).toEqual([0.5, WALL_PRESENTATION_HEIGHT, 6]);
    expect(wallPresentationSize([0, 2.2, 1.4])).toEqual([WALL_PRESENTATION_THICKNESS, WALL_PRESENTATION_HEIGHT, 1.4]); // 0 thin axis -> presentation, long axis untouched... sx is thin here so it slims to 0.9 either way
    expect(wallPresentationSize([Number.NaN, 2.2, 6])).toEqual([WALL_PRESENTATION_THICKNESS, WALL_PRESENTATION_HEIGHT, 6]);
    expect(wallPresentationSize([6, 2.2, Number.POSITIVE_INFINITY])).toEqual([6, WALL_PRESENTATION_HEIGHT, WALL_PRESENTATION_THICKNESS]);
    for (const v of wallPresentationSize([Number.NaN, Number.NaN, Number.NaN])) expect(Number.isFinite(v)).toBe(true);
  });
  it('bucket key carries the slim thickness in both orientations (instancing stays pooled per slim size)', () => {
    const horiz = wallGeometryBucketKey([6, 2.2, 1.4]);
    const vert = wallGeometryBucketKey([1.4, 2.2, 6]);
    expect(horiz).not.toBe(vert); // orientation in the key
    expect(horiz).toContain('6x1.5x0.75r0.15'); // long run + presentation height + slim thickness + flat-end radius (#29953741)
    expect(vert).toContain('0.75x1.5x6'); // (#29953741)
    expect(wallGeometryBucketKey([6, 2.2, 1.41])).toBe(horiz); // generator thickness never leaks into the rendered bucket
  });
  it('colliders + radar keep the full generator box: MazeField collides on w.size, MiniMap draws w.size — slimming is presentation-only', () => {
    const mf = readFileSync(resolve(process.cwd(), 'src/components/game/MazeField.tsx'), 'utf8');
    expect(mf).toContain('w.size[0] / 2');
    expect(mf).toContain('w.size[2] / 2');
    expect(mf).not.toContain('WALL_PRESENTATION_THICKNESS');
    const mm = readFileSync(resolve(process.cwd(), 'src/components/ui/MiniMap.tsx'), 'utf8');
    expect(mm).toContain('w.size[0]');
    expect(mm).toContain('w.size[2]');
    expect(mm).not.toContain('WALL_PRESENTATION');
    // both presentation consumers (single wall + instances) go through the tested helper
    const rw = readFileSync(resolve(process.cwd(), 'src/components/game/RoundedWall.tsx'), 'utf8');
    expect(rw).toContain('wallPresentationSize');
    expect(rw).not.toContain('WALL_PRESENTATION_THICKNESS'); // no private re-slimming outside the tested helper
  });
  it('live generator walls: every streamed wall renders slimmer or equal on its thin axis, never longer, never outside its collider', () => {
    const seen = new Set<string>();
    for (let cx = -2; cx <= 2; cx++) for (let cz = -2; cz <= 2; cz++) for (const w of getChunkWalls(cx, cz)) {
      const p = wallPresentationSize(w.size);
      const thin = Math.min(w.size[0], w.size[2]);
      const pThin = Math.min(p[0], p[2]);
      expect(pThin).toBeLessThanOrEqual(thin); // inside the collider face
      expect(pThin).toBeLessThanOrEqual(WALL_PRESENTATION_THICKNESS);
      expect(Math.max(p[0], p[2])).toBe(Math.max(w.size[0], w.size[2])); // run length exact
      expect(p[1]).toBe(WALL_PRESENTATION_HEIGHT);
      seen.add(`${w.size[0]}x${w.size[2]}`);
    }
    expect(seen.size).toBeGreaterThan(0);
  });
});

describe('segmented wall blocks (#29953725 Lane 1 — TOP MISSION A reference short slabs)', () => {
  it('long runs tile into <=3u blocks with 0.25u seams, span preserved exactly; short runs stay whole', () => {
    expect(WALL_PRESENTATION_SEGMENT_LENGTH).toBe(3);
    expect(WALL_PRESENTATION_SEGMENT_GAP).toBe(0.25);
    const tile = (run: number) => {
      const segs = wallPresentationSegmentLengths(run);
      const total = segs.reduce((a, b) => a + b, 0) + (segs.length - 1) * WALL_PRESENTATION_SEGMENT_GAP;
      expect(total).toBeCloseTo(run, 6); // span exact: seams eat into the run, ends stay put
      for (const s of segs) expect(s).toBeLessThanOrEqual(WALL_PRESENTATION_SEGMENT_LENGTH);
      return segs;
    };
    expect(tile(2.5)).toEqual([2.5]); // short wall: single block, no seam churn
    expect(tile(3)).toEqual([3]);
    expect(tile(6)).toHaveLength(2); // two near-equal blocks, no stub
    expect(tile(14.8)).toHaveLength(5);
    expect(tile(6)[0]).toBeCloseTo(tile(6)[1], 6); // near-equal
    // the 0.9u face on a <=3u block reads near-square-faced like the ref slab (end face = thickness x height)
    expect(WALL_PRESENTATION_THICKNESS / WALL_PRESENTATION_HEIGHT).toBeGreaterThan(0.45);
    expect(WALL_PRESENTATION_THICKNESS).toBeLessThan(WALL_PRESENTATION_HEIGHT); // never a square pillar
  });
  it('degenerate runs keep the one-segment fallback and never NaN', () => {
    for (const bad of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
      const segs = wallPresentationSegmentLengths(bad);
      expect(segs).toEqual([WALL_PRESENTATION_THICKNESS]);
      for (const s of segs) expect(Number.isFinite(s)).toBe(true);
    }
  });
  it('WallInstances buckets by SEGMENT size so joins share pool entries; colliders keep the full run', () => {
    const rw = readFileSync(resolve(process.cwd(), 'src/components/game/RoundedWall.tsx'), 'utf8');
    expect(rw).toContain('wallPresentationSegmentLengths');
    expect(rw).toContain('WALL_PRESENTATION_SEGMENT_GAP');
    expect(rw).toContain('wallGeometryBucketKey(segSize)');
    const mf = readFileSync(resolve(process.cwd(), 'src/components/game/MazeField.tsx'), 'utf8');
    expect(mf).toContain('w.size[0] / 2'); // full-run collider untouched by segmentation
    expect(mf).not.toContain('Segment');
  });
});

describe('instanced maze walls (#29953663 Lane 1 — TOP MISSION B)', () => {
  it('bucket key describes the rendered size + radius; same render shares a bucket', () => {
    const horiz = wallGeometryBucketKey([7.4, 2.2, 1.4]);
    const vert = wallGeometryBucketKey([1.4, 2.2, 7.4]);
    expect(horiz).not.toBe(vert); // orientation in the key
    expect(wallGeometryBucketKey([7.4, 2.2, 1.4])).toBe(horiz); // stable
    // float-noise lengths from merged runs still bucket together
    expect(wallGeometryBucketKey([7.40004, 2.2, 1.4])).toBe(horiz);
    expect(horiz).toContain('1.5'); // presentation height in the key (#29953741)
    // degenerate footprint never shares the canonical bucket (sharp fallback)
    expect(wallGeometryBucketKey([0, 2.2, 1.4])).not.toBe(horiz);
  });
  it('MazeField pools visuals into instanced meshes and keeps every collider', () => {
    const mf = readFileSync(resolve(process.cwd(), 'src/components/game/MazeField.tsx'), 'utf8');
    const rw = readFileSync(resolve(process.cwd(), 'src/components/game/RoundedWall.tsx'), 'utf8');
    expect(mf).toContain('<WallInstances walls={walls} />');
    expect(mf).not.toContain('<RoundedWall');
    expect(mf).toContain('<CuboidCollider');
    expect(rw).toContain('instancedMesh');
    expect(rw).toContain('pooledWallSlabGeometry'); // #29953670 flat-top slab, not the RoundedBox bar
    expect(rw).toContain('wallGeometryBucketKey');
    expect(rw).toContain('__tank2tankWallInstances');
  });
});

describe('pooled tank/shell geometry (#29953664 Lane 1 — TOP MISSION B)', () => {
  it('pool returns identical instances per key and never disposes them', () => {
    expect(pooledCylinderGeometry(0.1, 0.1, 0.2, 8)).toBe(pooledCylinderGeometry(0.1, 0.1, 0.2, 8));
    expect(pooledSphereGeometry(0.16, 14, 10)).toBe(pooledSphereGeometry(0.16, 14, 10));
    expect(pooledRoundedBoxGeometry(1, 1, 1, 2, 0.1)).toBe(pooledRoundedBoxGeometry(1, 1, 1, 2, 0.1));
    expect(pooledStandardMaterial({ color: '#fff', metalness: 0.1, roughness: 0.5 })).toBe(pooledStandardMaterial({ color: '#fff', metalness: 0.1, roughness: 0.5 }));
    expect(pooledStandardMaterial({ color: '#fff', metalness: 0.1, roughness: 0.5, envMapIntensity: 0.35 })).not.toBe(pooledStandardMaterial({ color: '#fff', metalness: 0.1, roughness: 0.5 })); // key includes envMapIntensity (#29953682)
    expect(pooledStandardMaterial({ color: '#fff', metalness: 0.1, roughness: 0.5, envMapIntensity: 0.35 }).envMapIntensity).toBe(0.35);
    expect(pooledBasicMaterial({ color: '#000' })).toBe(pooledBasicMaterial({ color: '#000' }));
    const pool = readFileSync(resolve(process.cwd(), 'src/helpers/pooledGeometry.ts'), 'utf8');
    expect(pool).not.toMatch(/\.dispose\(\)/);
  });
  it('TankModel/Shells consume the pool with the same single-sourced params, no per-mesh JSX geometry', () => {
    const tm = readFileSync(resolve(process.cwd(), 'src/components/game/TankModel.tsx'), 'utf8');
    const sh = readFileSync(resolve(process.cwd(), 'src/components/game/Shells.tsx'), 'utf8');
    for (const n of ['pooledRoundedBoxGeometry', 'pooledCylinderGeometry', 'pooledStandardMaterial', 'pooledBasicMaterial', 'BODY_SMOOTHNESS', 'BODY_EDGE_RADIUS', 'WHEEL_SEGMENTS', 'WHEEL_HUB_SEGMENTS', 'BARREL_SEGMENTS', 'MUZZLE_BORE_SEGMENTS', 'HULL_METALNESS', 'TURRET_METALNESS', 'HULL_ENVMAP_INTENSITY', 'TURRET_ENVMAP_INTENSITY']) expect(tm, `TankModel must consume ${n}`).toContain(n);
    expect(tm).not.toContain('<RoundedBox');
    expect(tm).not.toContain('<cylinderGeometry');
    expect(tm).not.toContain('<meshStandardMaterial');
    for (const n of ['pooledSphereGeometry', 'SHELL_RADIUS', 'SHELL_SPHERE_WIDTH_SEGMENTS', 'SHELL_SPHERE_HEIGHT_SEGMENTS', 'SHELL_EMISSIVE_INTENSITY']) expect(sh, `Shells must consume ${n}`).toContain(n);
    expect(sh).not.toContain('<sphereGeometry');
  });
});

describe('pooled effect/wall-instancing geometry (#29953665 Lane 1 — TOP MISSION B)', () => {
  it('plane/ring pool factories return identical instances per key', () => {
    expect(pooledPlaneGeometry(0.85, 0.7)).toBe(pooledPlaneGeometry(0.85, 0.7));
    expect(pooledRingGeometry(0.3, 0.55, 24)).toBe(pooledRingGeometry(0.3, 0.55, 24));
    // different params must NOT collide into one shared geometry
    expect(pooledPlaneGeometry(0.85, 0.7)).not.toBe(pooledPlaneGeometry(0.7, 0.85));
    expect(pooledRingGeometry(0.3, 0.55, 24)).not.toBe(pooledRingGeometry(0.3, 0.55, 12));
  });
  it('Effects consumes pooled geometries with the single-sourced params, disposes only its per-instance materials, never the shared geos', () => {
    const fx = readFileSync(resolve(process.cwd(), 'src/components/game/Effects.tsx'), 'utf8');
    for (const n of ['pooledSphereGeometry', 'pooledRingGeometry', 'pooledPlaneGeometry', 'IMPACT_SPHERE_RADIUS', 'IMPACT_RING_INNER_RADIUS', 'TREAD_MARK_WIDTH', 'TREAD_MARK_LENGTH']) expect(fx, `Effects must consume ${n}`).toContain(n);
    // no per-spawn geometry minting/disposal left in the file
    expect(fx).not.toContain('new THREE.SphereGeometry');
    expect(fx).not.toContain('new THREE.RingGeometry');
    expect(fx).not.toContain('new THREE.PlaneGeometry');
    expect(fx).not.toMatch(/sphereGeo\.dispose|ringGeo\.dispose|geo\.dispose/);
    // retained single-pair ImpactBurst/TreadMark materials stay per-instance
    // (each fades on its own clock) and still disposed; the live pools
    // (#29953678/#29953679) serve fade materials from the pool instead.
    expect(fx).toContain('new THREE.MeshBasicMaterial');
    expect(fx).toMatch(/sphereMat\.dispose\(\)/);
    expect(fx).toMatch(/mat\.dispose\(\)/);
  });
  it('reference wall remodel (#29953670 Lane 1): flat-top extruded slabs, slim 1.65u, pooled, floor-seated', () => {
    // Geometry contract (bullnose follow-up, #29953672): floor-based, flat
    // top at exactly the presentation height, footprint PRESERVED despite
    // the bevel (shape inset by WALL_BEVEL_SIZE compensates three.js's
    // contour expansion) — shells stop at the visible face. The flat top
    // face sits inset by the bevel; verts at max y span exactly that inset.
    const slab = pooledWallSlabGeometry(6, WALL_PRESENTATION_HEIGHT, 1.4, WALL_CORNER_RADIUS, WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, WALL_BEVEL_SEGMENTS);
    slab.computeBoundingBox();
    const bb = slab.boundingBox!;
    expect(bb.min.y).toBeCloseTo(0, 5);
    expect(bb.max.y).toBeCloseTo(WALL_PRESENTATION_HEIGHT, 5);
    expect(bb.max.x - bb.min.x).toBeCloseTo(6, 5);
    expect(bb.max.z - bb.min.z).toBeCloseTo(1.4, 5);
    const slabPos = slab.attributes.position;
    let topMinX = Infinity, topMaxX = -Infinity, topMinZ = Infinity, topMaxZ = -Infinity;
    for (let vi = 0; vi < slabPos.count; vi++) {
      if (Math.abs(slabPos.getY(vi) - WALL_PRESENTATION_HEIGHT) < 1e-4) {
        topMinX = Math.min(topMinX, slabPos.getX(vi)); topMaxX = Math.max(topMaxX, slabPos.getX(vi));
        topMinZ = Math.min(topMinZ, slabPos.getZ(vi)); topMaxZ = Math.max(topMaxZ, slabPos.getZ(vi));
      }
    }
    expect(topMaxX - topMinX).toBeCloseTo(6 - 2 * WALL_BEVEL_SIZE, 3); // flat top inset by the bevel rim
    expect(topMaxZ - topMinZ).toBeCloseTo(1.4 - 2 * WALL_BEVEL_SIZE, 3);
    // no-bevel call stays available (sharp slab) and distinct; pooled identity per key
    expect(pooledWallSlabGeometry(6, WALL_PRESENTATION_HEIGHT, 1.4, WALL_CORNER_RADIUS, WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, WALL_BEVEL_SEGMENTS)).toBe(slab);
    expect(pooledWallSlabGeometry(6, WALL_PRESENTATION_HEIGHT, 1.4, WALL_CORNER_RADIUS, WALL_CAP_CURVE_SEGMENTS, WALL_BEVEL_SIZE, 3)).not.toBe(slab); // bevelSegments in pool key (#29953720)
    expect(pooledWallSlabGeometry(6, WALL_PRESENTATION_HEIGHT, 1.4, WALL_CORNER_RADIUS, WALL_CAP_CURVE_SEGMENTS)).not.toBe(slab);
    expect(pooledWallSlabGeometry(0, WALL_PRESENTATION_HEIGHT, 1.4, 0, WALL_CAP_CURVE_SEGMENTS)).not.toBe(slab);
    // height = ~1.5x the real tank silhouette (brief: upright slabs 1.2-1.6x)
    const tankH = BODY_HEIGHT + TURRET_HEIGHT;
    expect(WALL_PRESENTATION_HEIGHT / tankH).toBeGreaterThanOrEqual(1.2);
    expect(WALL_PRESENTATION_HEIGHT / tankH).toBeLessThanOrEqual(1.6);
    expect(WALL_CAP_CURVE_SEGMENTS).toBe(6);
    expect(WALL_BEVEL_SIZE).toBe(0.06); // #29953720 (was 0.12 rolled rim)
    expect(WALL_BEVEL_SEGMENTS).toBe(1); // #29953720 single-segment chamfer, threaded through pool (was dead pin)
    expect(WALL_CORNER_RADIUS).toBeLessThanOrEqual(0.7);
    expect(wallPresentationSize([6, 2.2, 1.4])).toEqual([6, WALL_PRESENTATION_HEIGHT, WALL_PRESENTATION_THICKNESS]);
    // wiring: flat-top slab geometry serves both the single wall and the
    // instances; RoundedBox/WALL_SMOOTHNESS blobby look is gone from walls.
    const rw = readFileSync(resolve(process.cwd(), 'src/components/game/RoundedWall.tsx'), 'utf8');
    expect(rw).toContain('pooledWallSlabGeometry');
    expect(rw).toContain('WALL_CAP_CURVE_SEGMENTS');
    expect(rw).toContain('WALL_BEVEL_SIZE'); // bevel wired into both slab consumers
    expect(rw).toContain('WALL_BEVEL_SEGMENTS'); // #29953720 threaded, not hardcoded in pool
    expect(rw).not.toContain('pooledRoundedBoxGeometry');
    expect(rw).not.toContain('WALL_SMOOTHNESS');
    expect(rw).toContain("__tank2tankWallInstances");
    // wheels ride the pitch family (5/side over the tread run)
    expect(WHEEL_PITCH).toBe(0.72); // #29953761 QA @cf72ae1 BUG-QA-19-3: pitch follows 1.7x corner radius, corner gap 0.153u (was 0.68 #29953757)
    expect(WHEEL_ZS).toEqual([-2 * 0.72, -0.72, 0, 0.72, 2 * 0.72]);
    // turret dome cupola constants + TankModel wiring (reference silhouette)
    expect(TURRET_DOME_FACTOR).toBeGreaterThan(1);
    expect(TURRET_DOME_SQUASH).toBeLessThan(1);
    expect(TURRET_DOME_Y_OFFSET).toBeGreaterThan(0);
    const tm = readFileSync(resolve(process.cwd(), 'src/components/game/TankModel.tsx'), 'utf8');
    for (const n of ['pooledSphereGeometry', 'TURRET_DOME_FACTOR', 'TURRET_DOME_SQUASH', 'TURRET_DOME_Y_OFFSET']) expect(tm, `TankModel must consume ${n}`).toContain(n);
  });
  it('WallInstances serves bucket geometries/material from the pool — no rebuild+dispose sweep on bucket-set change', () => {
    const rw = readFileSync(resolve(process.cwd(), 'src/components/game/RoundedWall.tsx'), 'utf8');
    expect(rw).toContain('pooledWallSlabGeometry');
    expect(rw).toContain('pooledStandardMaterial');
    expect(rw).not.toContain('new RoundedBoxGeometry(');
    expect(rw).not.toContain('geometries.forEach((g) => g.dispose())');
    expect(rw).not.toMatch(/material\.dispose/);
    // instanced rendering + colliders contract unchanged
    expect(rw).toContain('instancedMesh');
    expect(rw).toContain('__tank2tankWallInstances');
  });
});

describe('hit-claim seq stamp (#29953662 Lane 1 — Lane 0 exact dedup handoff)', () => {
  it('Shells passes the shell id, GameScene publishes it as hit.seq from the impacting record', () => {
    const shells = readFileSync(resolve(process.cwd(), 'src/components/game/Shells.tsx'), 'utf8');
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(shells).toContain('shellId: shell.id');
    expect(shells).toContain('shellId?: number');
    expect(gs).toContain('shellId?: number');
    expect(gs).toContain("...(rec.shellId !== undefined ? { seq: rec.shellId } : {})");
    // the value must be the SAME counter as fire.seq (shell.id), not a fresh stamp
    expect(gs).toContain('seq: shell.id');
  });
});

describe('identity prune — zero throwaway copies on the 60Hz path (#29953666 Lane 1)', () => {
  const at = (bornAt: number) => ({ bornAt });
  it('pruneBursts/pruneTreads/pruneKillFeed return the SAME array when nothing expired (incl. glitch-now keep path)', () => {
    const bs = [at(0), at(0.2)];
    expect(pruneBursts(bs, 0.1)).toBe(bs); // all live -> identity
    expect(pruneBursts(bs, Number.NaN)).toBe(bs); // glitch frame keeps all -> identity
    expect(pruneBursts(bs, -Infinity)).toBe(bs);
    expect(pruneBursts(bs, 0.45)).not.toBe(bs); // oldest hit EOL -> fresh filtered copy
    expect(pruneBursts(bs, 0.45)).toEqual([bs[1]]);
    const ts = [at(0), at(5)];
    expect(pruneTreads(ts, 3)).toBe(ts); // all live under the 4s default (#29953709; was 8s, so 5 passed then)
    expect(pruneTreads(ts, Number.NaN)).toBe(ts);
    expect(pruneTreads(ts, TREAD_MARK_LIFE_SECONDS)).not.toBe(ts);
    const feed = [
      { id: 1, text: 'a', bornAt: 0 },
      { id: 2, text: 'b', bornAt: 4 },
    ];
    expect(pruneKillFeed(feed, 1)).toBe(feed);
    expect(pruneKillFeed(feed, Number.NaN)).toBe(feed);
    expect(pruneKillFeed(feed, KILL_FEED_LIFE_SECONDS)).not.toBe(feed);
    expect(pruneKillFeed(feed, KILL_FEED_LIFE_SECONDS)).toEqual([feed[1]]);
    // fully-expired is also a fresh (empty) array, never the input identity
    expect(pruneBursts(bs, Infinity)).not.toBe(bs);
    expect(pruneBursts(bs, Infinity)).toEqual([]);
  });
  it('FrameDriver/Shells skip setState by identity, never by post-allocation length compare', () => {
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    const sh = readFileSync(resolve(process.cwd(), 'src/components/game/Shells.tsx'), 'utf8');
    expect(gs).toContain('if (liveFeed !== feedRef.current) setFeed(liveFeed)');
    expect(gs).toContain('if (live !== treadsRef.current) setTreads(live)');
    expect(gs).not.toContain('liveFeed.length !== feedRef.current.length');
    expect(gs).not.toContain('live.length !== treadsRef.current.length');
    // #29953679: bursts left React state entirely (ref-owned pool) —
    // the identity prune now mutates the ref in place, zero setState.
    expect(sh).toContain('if (live !== burstsRef.current) burstsRef.current = live');
    expect(sh).not.toContain('setBursts');
    expect(sh).not.toContain('live.length !== burstsRef.current.length');
  });
});

describe('adaptive DPR step-down (#29953667 Lane 1 — TOP MISSION B tail: below the static cap)', () => {
  it('bounds: shipped 60Hz panel reads [50,58]; high-refresh never demands >97% of rate; degenerate rate falls back to the 60Hz band', () => {
    expect(ADAPTIVE_DPR_LOWER_FPS).toBe(50);
    expect(ADAPTIVE_DPR_UPPER_FPS).toBe(58);
    expect(adaptiveDprBounds(60)).toEqual([48, 58]); // lower = min(50, 0.8*60)
    expect(adaptiveDprBounds(120)).toEqual([50, 58]); // upper caps at the 58fps headroom gate
    expect(adaptiveDprBounds(144)[0]).toBe(50);
    expect(adaptiveDprBounds(0)).toEqual(adaptiveDprBounds(60));
    expect(adaptiveDprBounds(Number.NaN)).toEqual(adaptiveDprBounds(60));
    expect(adaptiveDprBounds(-30)).toEqual(adaptiveDprBounds(60));
    // lower < upper always (monitor samples inside its margin = no churn)
    for (const rr of [24, 30, 60, 90, 120, 144, 240]) {
      const [lo, hi] = adaptiveDprBounds(rr);
      expect(lo).toBeLessThan(hi);
      expect(hi).toBeLessThanOrEqual(rr);
    }
  });
  it('steppedAdaptiveDpr steps inside [floor, cap] and NEVER above CANVAS_DPR_MAX or below the floor', () => {
    expect(ADAPTIVE_DPR_FLOOR).toBe(1);
    expect(ADAPTIVE_DPR_FLIPFLOPS).toBe(3);
    expect(steppedAdaptiveDpr(1.5, 'incline')).toBe(1.5); // at cap: no rise
    expect(steppedAdaptiveDpr(1.5, 'decline')).toBe(1.25);
    expect(steppedAdaptiveDpr(1.25, 'decline')).toBe(1);
    expect(steppedAdaptiveDpr(1, 'decline')).toBe(1); // floor holds
    expect(steppedAdaptiveDpr(1.25, 'incline')).toBe(1.5);
    expect(steppedAdaptiveDpr(1.5, 'fallback')).toBe(1); // flipflops exhausted -> floor
    expect(steppedAdaptiveDpr(Number.NaN, 'incline')).toBe(1.25); // poisoned reads as floor, then steps
    expect(steppedAdaptiveDpr(1.5, 'decline', -9)).toBe(1.25); // invalid step -> default 0.25
    expect(steppedAdaptiveDpr(3, 'incline')).toBeLessThanOrEqual(CANVAS_DPR_MAX);
  });
  it('GameScene wires drei PerformanceMonitor: state dpr, bounds/flipflops from constants, never above the cap', () => {
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(gs).toContain('PerformanceMonitor');
    expect(gs).toContain('bounds={adaptiveDprBounds}');
    expect(gs).toContain('flipflops={ADAPTIVE_DPR_FLIPFLOPS}');
    expect(gs).toContain('steppedAdaptiveDpr');
    expect(gs).toContain('dpr={dpr}');
    expect(gs).not.toContain('dpr={CANVAS_DPR}');
    expect(gs).not.toContain('setDpr(2)');
  });
});

describe('wheel/hub shadow-caster policy (#29953668 TOP MISSION B tail)', () => {
  it('policy is false and NONE of the 20 wheel/hub casters in TankModel cast; primary casters still do', () => {
    expect(WHEEL_OR_HUB_CASTS_SHADOW).toBe(false);
    const tm = readFileSync(resolve(process.cwd(), 'src/components/game/TankModel.tsx'), 'utf8');
    const wheelMeshes = [...tm.matchAll(/<mesh[^>]*geos\.(wheel|hub)[^>]*>/g)];
    expect(wheelMeshes.length, 'wheel+hub mesh JSX in TankModel').toBe(2);
    for (const m of wheelMeshes) {
      expect(m[0], `${m[1]} caster must consume the policy, not bare castShadow`).toContain('castShadow={WHEEL_OR_HUB_CASTS_SHADOW}');
      expect(m[0]).not.toMatch(/\bcastShadow(?![={])/);
    }
    // Primary casters that carry the reference shadow silhouette stay on.
    expect(tm).toMatch(/geos\.hull[^>]*castShadow receiveShadow/);
    expect(tm).toMatch(/geos\.trackBand[^>]*castShadow receiveShadow/); // #29953728 loop band is the pod's primary caster
    expect(tm).toMatch(/geos\.turret\} material=\{mats\.turret\} castShadow receiveShadow/);
    expect(tm).toMatch(/geos\.barrel[^>]*castShadow/);
    expect(tm).toContain('WHEEL_OR_HUB_CASTS_SHADOW');
  });
  it('the negligible-caster claim quantified: wheel/hub protrude only marginally past the pod face', () => {
    // Measured geometry (this test REPLACED an earlier contained-
    // inside-the-pod claim that was false: the pale wheel deliberately
    // sits PROUD of the charcoal pod (WHEEL_X_OFFSET + TREAD_THICKNESS/2
    // vs pod centre — #29953746 centreline fix; the old full-thickness
    // form centred wheels on the band OUTER face):
    // vs pod centre) so it reads at overview zoom): wheel outer face pokes
    // 0.075u past the pod face, hub cap 0.095u under the old 0.17 disc.
    // #29953689 Lane 1: disc 0.17->0.23 + hub protrusion 0.04->0.06 moves
    // the pokes to 0.115u / 0.145u — still a thin proud rim on the pod's
    // existing contact shadow (hull+pods+turret+barrel carry the
    // reference silhouette), now enough for the pale disc + bolt dot to
    // resolve at spawn zoom (QA @e7a5561 P3).
    // while each tank still spent 20 casters on it per shadow-map render.
    expect(WHEEL_ZS.length).toBe(5);
    // #29953736 loop geometry: wheel centreline == band centreline (TankModel x = BODY_WIDTH/2 + TRACK_BAND_THICKNESS/2 - inset). The binding face is the BAND face (centre + TRACK_BAND_THICKNESS/2): at WHEEL_THICKNESS 0.26 the disc face sat 0.11u BEHIND it (decals in a flush slab, corner wheels unreadable); 0.52 puts the disc face 0.02u proud and the hub +0.06 further — marginal protrusion still holds for the shadow-caster claim (wheels remain occluded by the band casters from the sun).
    const wheelCentre = WHEEL_X_OFFSET + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET;
    const bandFace = wheelCentre + TRACK_BAND_THICKNESS / 2;
    const wheelPoke = wheelCentre + WHEEL_THICKNESS / 2 - bandFace;
    const hubPoke = wheelCentre + WHEEL_HUB_THICKNESS / 2 - bandFace;
    expect(WHEEL_THICKNESS / 2).toBeGreaterThan(TRACK_BAND_THICKNESS / 2); // disc face proud of BAND face (the #29953736 regression pin)
    expect(wheelPoke).toBeCloseTo(0.08, 9); // face-proud by exactly (0.64-0.48)/2 (#29953741)
    expect(wheelPoke).toBeGreaterThan(0);
    expect(wheelPoke).toBeLessThan(0.1); // #29953741 still small vs bob — occluded by band casters (shadow claim intact)
    expect(hubPoke).toBeGreaterThan(wheelPoke);
    expect(hubPoke).toBeCloseTo(wheelPoke + WHEEL_HUB_PROTRUSION / 2, 9); // hub thickness = disc + protrusion, centred: face gains half the extra
    expect(hubPoke).toBeLessThan(0.16); // #29953741: hub poke = 0.08 + half the 0.06 protrusion
    // #29953746 centreline regression pin (Lane 1, QA @b1c3194 BUG-QA-B1C-1
    // 'white side panel'): the wheel GROUP centre must sit on the BAND
    // centreline (BODY_WIDTH/2 + TRACK_BAND_THICKNESS/2 - inset), never
    // on the band outer face. Pre-fix the position expression used the
    // FULL TRACK_BAND_THICKNESS, putting the centre 0.24u outboard, so
    // each disc poked 0.32u (its whole half-thickness) past the band
    // face and the five pale discs merged into one white strip — the
    // exact spawn-crop read QA flagged while the constants claimed
    // 0.08u. The geometry pin above computes poke from the CORRECTED
    // centre; this source pin stops the expression regressing back.
    const tmWheel = readFileSync(resolve(process.cwd(), 'src/components/game/TankModel.tsx'), 'utf8');
    expect(tmWheel).toContain('WHEEL_X_OFFSET + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET');
    expect(tmWheel).not.toContain('WHEEL_X_OFFSET + TRACK_BAND_THICKNESS - TREAD_CENTER_INSET');
    expect(WHEEL_TRACK_HALF_WIDTH).toBeCloseTo(WHEEL_X_OFFSET + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET, 12); // tread-spin half must track the rendered centreline too
    // and vertically the wheel disc is inside the pod slab's span
    expect(WHEEL_RADIUS).toBeLessThan(TREAD_HEIGHT / 2 + 0.02);
  });
});

describe('zero-alloc 60Hz camera path (#29953669 Lane 1, TOP MISSION B tail)', () => {
  it('cameraPanBasis out-param is identity-returning, value-exact vs fresh path (live, legacy, degenerate)', () => {
    const s = Math.SQRT1_2;
    const out = { right: [9, 9], screenUp: [9, 9] } as { right: [number, number]; screenUp: [number, number] };
    const got = cameraPanBasis(BASE_CAMERA_OFFSET, out);
    expect(got).toBe(out);
    const fresh = cameraPanBasis(BASE_CAMERA_OFFSET);
    expect(fresh).not.toBe(out);
    expect(out.right[0]).toBeCloseTo(fresh.right[0], 12);
    expect(out.right[1]).toBeCloseTo(fresh.right[1], 12);
    expect(out.screenUp[0]).toBeCloseTo(fresh.screenUp[0], 12);
    expect(out.screenUp[1]).toBeCloseTo(fresh.screenUp[1], 12);
    expect(out.right[0]).toBeCloseTo(s, 5);
    expect(out.right[1]).toBeCloseTo(-s, 5);
    expect(out.screenUp[0]).toBeCloseTo(-s, 5);
    expect(out.screenUp[1]).toBeCloseTo(-s, 5);
    // Legacy straight-behind and degenerate top-down via the same out object.
    const legacy = cameraPanBasis(new THREE.Vector3(0, 10, 8), out);
    expect(legacy).toBe(out);
    expect(out.right).toEqual([expect.closeTo(1, 5), expect.closeTo(0, 5)]);
    expect(out.screenUp).toEqual([expect.closeTo(0, 5), expect.closeTo(-1, 5)]);
    cameraPanBasis(new THREE.Vector3(0, 30, 0), out);
    expect(Math.hypot(...out.right)).toBeCloseTo(1, 5);
    expect(Math.hypot(...out.screenUp)).toBeCloseTo(1, 5);
    // A fresh call after out-calls still allocates its own result (no shared-static leak).
    const again = cameraPanBasis(BASE_CAMERA_OFFSET);
    expect(again).not.toBe(out);
    expect(again.right[0]).toBeCloseTo(s, 5);
  });

  it('CameraRig/GameScene/MazeField consume the reused temps — no per-frame Vector3 or diag object', () => {
    const rig = readFileSync(resolve(process.cwd(), 'src/components/scene/CameraRig.tsx'), 'utf8');
    expect(rig).toContain('cameraPanBasis(BASE_CAMERA_OFFSET, _panBasis)');
    expect(rig).toContain('_cameraDiag.offset[0]');
    expect(rig).toContain('_cameraDiag.pan[0]');
    const useFrameBody = rig.slice(rig.indexOf('useFrame((_, delta)'));
    expect(useFrameBody).not.toContain('new THREE.Vector3()');
    expect(useFrameBody).not.toContain('.clone()');
    expect(useFrameBody).not.toMatch(/const diag[^=]*=\s*\{/);
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    const fd = gs.slice(gs.indexOf('function FrameDriver()'));
    expect(fd).toContain('g.getWorldPosition(_tp)');
    expect(fd).not.toContain('new THREE.Vector3()');
    const mf = readFileSync(resolve(process.cwd(), 'src/components/game/MazeField.tsx'), 'utf8');
    expect(mf).toContain('g.getWorldPosition(_streamPos)');
    expect(mf).not.toMatch(/setInterval[\s\S]*?new THREE\.Vector3\(\)/);
  });
});

describe('BUG-QA82D-1 respawn stability + juice margin (#29953724 Lane 1)', () => {
  it('wiring: Tank exposes resyncJuice, GameScene respawn calls it + write-landed re-assert + render-sync guard', () => {
    const tank = readFileSync(resolve(process.cwd(), 'src/components/game/Tank.tsx'), 'utf8');
    expect(tank).toContain('resyncJuice?: () => void');
    expect(tank).toContain('jResyncRef.current = true');
    expect(tank).toContain("j.pitch.x = 0; j.pitch.v = 0; j.roll.x = 0; j.roll.v = 0;");
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(gs).toContain('ref.resyncJuice?.()');
    expect(tank).toContain('rb.setBodyType(2, true)'); // unconditional dead-window park (BUG-QA82D-1 free-fall fix)
    expect(gs).toContain('fightersRef.current === fightersPrevRef.current');
  });
  it('juice gains carry the QA deflection margin (pitch/bob targets clear the smoke gates at drive accel)', () => {
    // Smoke gate: max(peakPitch/0.01, peakBob/0.008) > 1 after W. At a
    // modest sustained forward accel the steady-state pitch target must
    // exceed the gate with margin; bob at full speed likewise. Pure
    // math over the shipped constants — if these gains sag back, the
    // batch-load deflection (0.947 @82d815a) returns with it.
    const t = springTargets(8, 0, 4);
    expect(Math.abs(t.pitch)).toBeGreaterThan(0.01);
    expect(Math.abs(t.pitch / 0.01)).toBeGreaterThan(2);
    expect(Math.abs(t.bob / 0.008)).toBeGreaterThan(1);
  });
});

describe('respawn clear heading (#29953671 Lane 1 — smoke wall-wedge flake class)', () => {
  const wallsAt = (x: number, z: number) => getChunksAround(x, z, 1).flatMap(([cx, cz]) => getChunkWalls(cx, cz));

  // #29953731 open-plaza geometry re-derived: with CELL=6/CC8/braid 0.85/bnd3
  // + WALL_EMIT_RATE 0.34 the old yaw-0 nose run is 21.9u (was 57.9u under
  // #29953730 CELL12) and the east avenue is clear for 45.9u; measured live
  // off the generator. The chosen heading is still Infinity east-ish
  // (avenue + open plaza beat every ray).
  it('spawn: old yaw-0 reset heading is wall-blocked ~21.9u, east avenue ~45.9u, chosen heading ≥2x the old nose run', () => {
    const at = { x: SPAWN_POSITION[0], z: SPAWN_POSITION[2] };
    const ws = wallsAt(at.x, at.z);
    const north = headingBlockedDistance(0, ws, at);
    const east = headingBlockedDistance(Math.PI / 2, ws, at);
    // #29953735 (gap18/plaza24/single-cell slabs): north run opens to
    // ~93.9u, east avenue unchanged 45.9u — both clear the old bands.
    expect(north).toBeGreaterThan(15);
    expect(north).toBeLessThan(120); // #29953735 measured 93.9u (was 21.9u at gap14)
    expect(east).toBeGreaterThan(20);
    const chosen = spawnClearHeading(at, ws);
    expect(chosen.blockedDistance).toBeGreaterThanOrEqual(2 * north);
    expect(chosen.blockedDistance).toBeGreaterThan(east);
    // hull forward convention: (sin yaw, cos yaw) ~ east-ish (+X dominant)
    expect(Math.sin(chosen.yaw)).toBeGreaterThan(0.9);
    expect(Math.abs(Math.cos(chosen.yaw))).toBeLessThan(0.45);
    // Deterministic: same pose in → same heading out (both reset legs agree).
    expect(spawnClearHeading(at, ws)).toEqual(chosen);
    // Default-walls call (the wiring the components use) matches injected walls.
    expect(spawnClearHeading(at)).toEqual(chosen);
    // A second pose inside the east avenue also resolves to a long clear run.
    const ave = spawnClearHeading({ x: 12, z: 3 }, wallsAt(12, 3));
    expect(ave.blockedDistance).toBeGreaterThan(10);
  });

  it('fresh-mount heading (#29953744 QA BUG-QA-B1C-1): -PI/4 = screen-left at the 45deg camera, nose-clear of real walls, hullYaw round-trip', () => {
    const at = { x: SPAWN_POSITION[0], z: SPAWN_POSITION[2] };
    const ws = wallsAt(at.x, at.z);
    expect(INITIAL_SPAWN_HULL_YAW).toBeCloseTo(-Math.PI / 4, 12);
    // Forward (sin,cos) = (-0.707,+0.707): the 45deg camera's screen-left
    // ground direction (cameraPanBasis right is (0.707,0,-0.707)) — the
    // reference cannon pose. NOT the old identity mount (yaw 0 = -Z,
    // straight up-screen along the hull beam in projection).
    expect(Math.sin(INITIAL_SPAWN_HULL_YAW)).toBeCloseTo(-Math.SQRT1_2, 12);
    expect(Math.cos(INITIAL_SPAWN_HULL_YAW)).toBeCloseTo(Math.SQRT1_2, 12);
    const back = hullYawFromQuaternion(hullYawQuaternion(INITIAL_SPAWN_HULL_YAW));
    expect(Math.abs(back - INITIAL_SPAWN_HULL_YAW)).toBeLessThan(1e-9);
    // First W press must not nose into a wall: clearance past hull nose
    // (BODY_DEPTH/2) + margin along the mount heading.
    const d = headingBlockedDistance(INITIAL_SPAWN_HULL_YAW, ws, at);
    expect(d).toBeGreaterThan(BODY_DEPTH / 2 + SPAWN_HEADING_CLEARANCE + 2);
  });

  it('headingBlockedDistance: slab math, inside-box = 0, invalid = Infinity, no-walls = Infinity', () => {
    const box = [{ id: 'w:0,0:h:6:-6', position: [0, 1.1, -6] as [number, number, number], size: [12, 2.2, 1.4] as [number, number, number] }];
    // yaw π faces −Z (forward=(sin,cos)): face at z=-6+0.7=-5.3,
    // expanded by 1.4 → entry 3.9.
    expect(headingBlockedDistance(Math.PI, box, { x: 0, z: 0 })).toBeCloseTo(3.9, 5);
    // Facing away (yaw 0 → +Z): never meets it.
    expect(headingBlockedDistance(0, box, { x: 0, z: 0 })).toBe(Infinity);
    expect(headingBlockedDistance(0.3, box, { x: 0, z: -6 })).toBe(0); // inside
    expect(headingBlockedDistance(Number.NaN, box, { x: 0, z: 0 })).toBe(Infinity);
    expect(headingBlockedDistance(0, [], { x: 0, z: 0 })).toBe(Infinity);
    expect(headingBlockedDistance(0, box, { x: Number.NaN, z: 0 })).toBe(Infinity);
  });

  it('spawnClearHeading: degenerate at falls back to preferred yaw; empty walls tie-break east', () => {
    expect(spawnClearHeading({ x: Number.NaN, z: 0 }, [])).toEqual({ yaw: SPAWN_HEADING_PREFERRED_YAW, blockedDistance: Infinity });
    const open = spawnClearHeading({ x: 0, z: 0 }, []);
    expect(open.yaw).toBeCloseTo(SPAWN_HEADING_PREFERRED_YAW, 5);
    expect(open.blockedDistance).toBe(Infinity);
    expect(SPAWN_HEADING_CLEARANCE).toBeGreaterThan(1); // nose margin over hull half-depth 1.025
  });

  it('hullYawQuaternion: rotY(yaw+π) maps −Z to (sin yaw, cos yaw); out identity-returning', () => {
    const out = { x: 9, y: 9, z: 9, w: 9 };
    const q = hullYawQuaternion(Math.PI / 2, out);
    expect(q).toBe(out);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(out.x, out.y, out.z, out.w));
    expect(fwd.x).toBeCloseTo(1, 5); // east
    expect(fwd.z).toBeCloseTo(0, 5);
    hullYawQuaternion(0, out);
    const fwd2 = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(out.x, out.y, out.z, out.w));
    expect(fwd2.x).toBeCloseTo(0, 5);
    expect(fwd2.z).toBeCloseTo(1, 5); // +Z (yaw-0 convention), the old reset default
    expect(fwd2.y).toBeCloseTo(0, 5);
    // Non-finite yaw falls back to the yaw-0 quaternion, never NaN.
    const q3 = hullYawQuaternion(Number.NaN, out);
    expect(Number.isFinite(q3.y)).toBe(true);
    expect(Number.isFinite(q3.w)).toBe(true);
  });

  it('hullYawFromQuaternion: exact inverse of hullYawQuaternion; degenerate/non-finite quats read 0 (BUG-QAD0-1)', () => {
    const out = { x: 0, y: 0, z: 0, w: 1 };
    for (const yaw of [0, Math.PI / 4, Math.PI / 2, Math.PI, -Math.PI / 2, -2.4, 1.466]) {
      hullYawQuaternion(yaw, out);
      const read = hullYawFromQuaternion(out);
      const err = Math.atan2(Math.sin(read - yaw), Math.cos(read - yaw));
      expect(Math.abs(err), `yaw ${yaw}`).toBeLessThan(1e-9);
    }
    // Identity quaternion = rotY(0) = yaw −π under the yaw+π convention.
    expect(Math.abs(Math.abs(hullYawFromQuaternion({ x: 0, y: 0, z: 0, w: 1 })) - Math.PI)).toBeLessThan(1e-12);
    // Cross-check vs the THREE-side derivation Tank used pre-fix.
    for (const yaw of [0.3, -1.571, 2.9]) {
      hullYawQuaternion(yaw, out);
      const v = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(out.x, out.y, out.z, out.w));
      expect(hullYawFromQuaternion(out)).toBeCloseTo(Math.atan2(v.x, v.z), 9);
    }
    expect(hullYawFromQuaternion({ x: 0, y: 0, z: 0, w: 0 })).toBe(0);
    expect(hullYawFromQuaternion({ x: Number.NaN, y: 0, z: 0, w: 1 })).toBe(0);
    expect(hullYawFromQuaternion({ x: Infinity, y: 0, z: 0, w: 1 })).toBe(0);
  });

  it('wiring: Tank fresh mount seeds INITIAL_SPAWN_HULL_YAW (local only; dummies keep yaw 0)', () => {
    const tank = readFileSync(resolve(process.cwd(), 'src/components/game/Tank.tsx'), 'utf8');
    expect(tank).toContain('INITIAL_SPAWN_HULL_YAW');
    expect(tank).toContain('initialRotation');
    expect(tank).toMatch(/dummy \? undefined : \[0, INITIAL_SPAWN_HULL_YAW \+ Math\.PI, 0\]/);
  });

  it('wiring: Tank dead→alive + GameScene.respawn both consume spawnClearHeading/hullYawQuaternion (local only)', () => {
    const tank = readFileSync(resolve(process.cwd(), 'src/components/game/Tank.tsx'), 'utf8');
    const leg = tank.slice(tank.indexOf('} else if (!dead && parkedRef.current)'));
    expect(leg).toContain('spawnClearHeading({ x: px ?? 0, z: pz ?? 0 })');
    expect(leg).toContain('hullYawQuaternion(');
    expect(leg).toContain('if (!dummy)');
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    const rs = gs.slice(gs.indexOf('const respawn = useCallback'));
    const body = rs.slice(0, rs.indexOf('true,', rs.indexOf('hullYawQuaternion')) + 5);
    expect(body).toContain('key === localKey');
    expect(body).toContain('spawnClearHeading({ x: spawn[0], z: spawn[2] })');
    expect(body).toContain('hullYawQuaternion(');
  });

  it('wiring BUG-QAD0-1: Tank.getHullYaw + juice step read the Rapier body via hullYawFromQuaternion (no group-quat lag path)', () => {
    const tank = readFileSync(resolve(process.cwd(), 'src/components/game/Tank.tsx'), 'utf8');
    const at = tank.indexOf('getHullYaw: () => {');
    const gh = tank.slice(at, at + 1200);
    expect(gh).toContain('hullYawFromQuaternion(rb.rotation())');
    // Juice step shares the same body-derived yaw (no second atan2 on a group quat).
    expect(tank).toContain('hullYawFromQuaternion(_q.copy(rb.rotation()))');
    expect(tank).not.toContain('__t2tUnpark');
  });
});

describe('instanced tread trail + zero-alloc FX twins (#29953678 Lane 1 — TOP MISSION B tail)', () => {
  it('burstVisualInto (out-form) is value-identical to the allocating form', () => {
    for (const age of [0, 0.1, IMPACT_BURST_LIFE_SECONDS / 2, IMPACT_BURST_LIFE_SECONDS, 99, -1, Number.NaN, Infinity, -Infinity]) {
      const out: { t: number; opacity: number; ringScale: number; sphereScale: number } = { t: -9, opacity: -9, ringScale: -9, sphereScale: -9 };
      const got = burstVisual(age, undefined, out);
      expect(got).toBe(out);
      expect(out).toEqual(burstVisual(age));
    }
    // invalid life falls back identically in both forms
    const out2 = { t: 0, opacity: 0, ringScale: 0, sphereScale: 0 };
    expect(burstVisual(99, Number.NaN, out2)).toEqual(burstVisual(99, Number.NaN));
  });

  it('treadStripQuaternion out-form is identity-returning and value-identical', () => {
    const out = new THREE.Quaternion();
    for (const yaw of [0, Math.PI / 4, Math.PI / 2, Math.PI, 2.4, -1.1, Number.NaN]) {
      const got = treadStripQuaternion(yaw, out);
      expect(got).toBe(out);
      const fresh = treadStripQuaternion(yaw);
      expect([out.x, out.y, out.z, out.w]).toEqual([fresh.x, fresh.y, fresh.z, fresh.w]);
    }
  });

  it('treadAlphaStep writes the shared curve in-place; bad index is a no-op', () => {
    const arr = new Float32Array(4);
    const got = treadAlphaStep(arr, 2, 0);
    expect(got).toBe(arr);
    expect(arr[2]).toBeCloseTo(TREAD_MARK_OPACITY);
    treadAlphaStep(arr, 1, TREAD_MARK_LIFE_SECONDS * 0.8);
    expect(arr[1]).toBeCloseTo(treadOpacity(TREAD_MARK_LIFE_SECONDS * 0.8));
    treadAlphaStep(arr, Number.NaN, 0);
    treadAlphaStep(arr, -3, 0);
    treadAlphaStep(arr, 1.5, 0);
    expect(arr[0]).toBe(0);
    // no-out convenience path allocates a fresh 1-slot view
    const single = treadAlphaStep(undefined, 0, 0);
    expect(single).toHaveLength(1);
    expect(single[0]).toBeCloseTo(TREAD_MARK_OPACITY);
  });

  it('wiring: GameScene drives ONE TreadTrail (no per-pair TreadMark render); Effects instances the trail', async () => {
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(gs).toContain('<TreadTrail strips={treads} />');
    expect(gs).not.toContain('<TreadMark key={t.id}');
    expect(gs).toContain('x: p.x, z: p.z');
    expect(gs).not.toContain('position: [p.x, TREAD_MARK_Y, p.z]');
    const fx = readFileSync(resolve(process.cwd(), 'src/components/game/Effects.tsx'), 'utf8');
    expect(fx).toContain('export function TreadTrail');
    expect(fx).toContain('TREAD_MARK_MAX * 2');
    expect(fx).toContain('treadAlphaStep(arr, n,');
    expect(fx).toContain('treadStripQuaternion(s.yaw, _treadQ)');
    expect(fx).toContain('burstVisual(clock.elapsedTime - bornAt, undefined, _burstOut)');
    // QA BUG-37 (P1): the instanced-fade GLSL patch must be compile-valid:
    // (1) the varying is DECLARED in both shaders — the #29953679 guard
    // only pinned the vertex prefix while the fragment anchor wrote
    // `diffuseColor.a *= vFade` as main()'s first line, BEFORE three.js
    // declares diffuseColor, so the pool shaders never compiled and no
    // tread mark ever rendered (masked by the E2E /WebGL/ error filter).
    // (2) the multiply runs AFTER `#include <color_fragment>` — never as
    // the first line of `void main()`. (3) a stable
    // customProgramCacheKey keeps the patched program out of the
    // unpatched pool twin's cache slot. Pinned so the regress — and the
    // neighbouring pool-collision — cannot return.
    expect(fx).toContain("attribute float aFade;\\nvarying float vFade;");
    expect(fx).toContain("varying float vFade;\\n'");
    expect(fx).toContain("'#include <color_fragment>',");
    expect(fx).toContain("'#include <color_fragment>\\n\\tdiffuseColor.a *= vFade;'");
    expect(fx).not.toContain("'void main() {',\n      'void main() {\\n\\tdiffuseColor.a *= vFade;'");
    expect(fx).not.toContain("'void main() {\\n\\tdiffuseColor.a *= vFade;'");
    expect(fx).toContain('customProgramCacheKey');
    expect(fx).toContain('applyInstanceFade');
    // Behavioural twin: actually RUN the patch the way three.js does and
    // assert the resulting GLSL is well-ordered (diffuseColor declared by
    // color_fragment BEFORE the fade multiply; vFade declared exactly
    // once per stage). A source-contains guard alone let BUG-37 through.
    const { applyInstanceFade: applyFade } = await import('./components/game/Effects');
    const probe = new THREE.MeshBasicMaterial();
    applyFade(probe);
    const shader = {
      vertexShader: 'void main() {\n#include <begin_vertex>\n}',
      fragmentShader: 'void main() {\nvec4 diffuseColor = vec4( 1.0 );\n#include <color_fragment>\n}',
    };
    // three's onBeforeCompile signature takes the full program params;
    // the patch only touches the two shader strings, so pass a cast.
    type ShaderLike = Parameters<THREE.Material['onBeforeCompile']>[0];
    probe.onBeforeCompile(shader as unknown as ShaderLike, undefined as never);
    expect(probe.customProgramCacheKey()).toBeTruthy();
    expect(shader.vertexShader.match(/varying float vFade;/g)).toHaveLength(1);
    expect(shader.fragmentShader.match(/varying float vFade;/g)).toHaveLength(1);
    expect(shader.vertexShader).toContain('vFade = aFade;');
    const fragFadeAt = shader.fragmentShader.indexOf('diffuseColor.a *= vFade;');
    expect(fragFadeAt).toBeGreaterThan(shader.fragmentShader.indexOf('vec4 diffuseColor'));
    expect(fragFadeAt).toBeGreaterThan(shader.fragmentShader.indexOf('#include <color_fragment>'));
    // the retained single-mark component still exists for guards, but
    // the trail path never mints a per-mark material/useFrame
    const trailBody = fx.slice(fx.indexOf('export function TreadTrail'));
    // #29953681 BUG-37: the fade materials are FRESH (not pool-served) so
    // assigning onBeforeCompile after the pool hit cannot mutate the
    // shared twin — pooledBasicMaterial is banned from the fade paths.
    expect(trailBody).not.toContain('pooledBasicMaterial');
    expect(fx).not.toContain('pooledBasicMaterial({ color: TREAD_MARK_COLOR');
    expect(fx).not.toContain('pooledBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide })');
    expect(trailBody).not.toContain('useMemo(() => treadStripQuaternion');
  });
});

describe('instanced burst pool + zero-alloc FX twin (#29953679 Lane 1 — TOP MISSION B tail)', () => {
  it('burstAlphaStep writes base×curve in-place; bad index/base are safe', () => {
    const arr = new Float32Array(4);
    const got = burstAlphaStep(arr, 2, 0, IMPACT_SPHERE_BASE_OPACITY);
    expect(got).toBe(arr);
    expect(arr[2]).toBeCloseTo(IMPACT_SPHERE_BASE_OPACITY); // age 0 -> opacity 1
    burstAlphaStep(arr, 1, IMPACT_BURST_LIFE_SECONDS / 2, IMPACT_RING_BASE_OPACITY);
    expect(arr[1]).toBeCloseTo(IMPACT_RING_BASE_OPACITY * burstVisual(IMPACT_BURST_LIFE_SECONDS / 2).opacity);
    // expired + poisoned ages read 0 through the shared curve
    burstAlphaStep(arr, 0, IMPACT_BURST_LIFE_SECONDS, 1);
    expect(arr[0]).toBe(0);
    burstAlphaStep(arr, 0, Infinity, 1);
    expect(arr[0]).toBe(0);
    // bad indices are no-ops; bad base reads invisible, never NaN
    burstAlphaStep(arr, Number.NaN, 0, 1);
    burstAlphaStep(arr, -1, 0, 1);
    burstAlphaStep(arr, 1.5, 0, 1);
    expect(arr[3]).toBe(0);
    const poisoned = new Float32Array(1).fill(7);
    burstAlphaStep(poisoned, 0, 0, Number.NaN);
    expect(poisoned[0]).toBe(0);
    burstAlphaStep(poisoned, 0, 0, Infinity);
    expect(poisoned[0]).toBe(0);
    // no-out convenience path mints a fresh 1-slot view (cold path only)
    const single = burstAlphaStep(undefined, 0, 0, IMPACT_SPHERE_BASE_OPACITY);
    expect(single).toHaveLength(1);
    expect(single[0]).toBeCloseTo(IMPACT_SPHERE_BASE_OPACITY);
  });

  it('wiring: Shells owns a ref pool (no React burst state/clone); Effects instances bursts per colour class', () => {
    const sh = readFileSync(resolve(process.cwd(), 'src/components/game/Shells.tsx'), 'utf8');
    expect(sh).not.toContain('useState');
    expect(sh).not.toContain('_hit.clone()');
    expect(sh).not.toContain('<ImpactBurst key=');
    expect(sh).toContain('<ImpactBurstPool burstsRef={burstsRef} />');
    expect(sh).toContain('burstsRef.current.push(rec)');
    expect(sh).toContain('IMPACT_BURST_MAX');
    expect(sh).toContain('at: { x:');
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(gs).toContain('at?: { x: number; y: number; z: number }');
    expect(gs).not.toContain('at?: THREE.Vector3');
    const fx = readFileSync(resolve(process.cwd(), 'src/components/game/Effects.tsx'), 'utf8');
    const pool = fx.slice(fx.indexOf('export function ImpactBurstPool'));
    expect(pool).toContain('burstAlphaStep(arr, i, age, IMPACT_SPHERE_BASE_OPACITY');
    expect(pool).toContain('burstAlphaStep(arr, i, age, IMPACT_RING_BASE_OPACITY');
    expect(pool).toContain('BURST_TANK_COLOR');
    expect(pool).toContain('BURST_WALL_COLOR');
    expect(pool).toContain('__tank2tankBurstInstances');
    expect(pool).not.toContain('new THREE.MeshBasicMaterial');
    expect(pool).not.toContain('setBursts');
  });
});

describe('reference tank remodel measured (#29953680 Lane 1, TOP MISSION A)', () => {
  it('dome-led turret + parallel barrel vs arena-view.jpg crops (#29953692 Lane 1)', () => {
    // Crops of juice-idle vs the reference: ours was a rounded BOX with a
    // small egg dome on top and a flared rocket-cone barrel; the ref
    // turret is a smooth wide cupola (dome footprint WIDER than the base
    // box) and the cannon a near-parallel charcoal tube. Median blue
    // measured ours (73,141,219) vs ref (58,131,204) — deepen together.
    const domeR = TURRET_RADIUS * TURRET_DOME_FACTOR;
    const boxHalfW = (TURRET_RADIUS * TURRET_WIDTH_FACTOR) / 2;
    const boxHalfD = (TURRET_RADIUS * TURRET_DEPTH_FACTOR) / 2;
    expect(domeR).toBeGreaterThan(boxHalfW); // cupola overhangs the slab sides
    expect(domeR).toBeGreaterThan(boxHalfD); // ...and front/back — dome-first read
    expect(TURRET_DOME_FACTOR).toBe(1.3); // #29953747 dome-dominant cupola r0.65 over slim plinth (was 1.15 flat slab)
    expect(TURRET_DOME_SQUASH).toBe(0.68); // #29953741 dome must peak proud of box (was 0.45 buried)
    expect(TURRET_RADIUS * TURRET_WIDTH_FACTOR).toBeLessThan(1.0); // #29953741 slab span 0.95u < hull width 1.62u
    // #29953698 Lane 1 measured cupola (TOP MISSION A.1 residual): juice-
    // idle crop (480+260x220+320, 4x) vs arena-view.jpg crop (800+500x350+
    // 350, 2x) — ours was a 1.35x-dome ellipsoid 83% of hull width with the
    // barrel tip buried in it; ref cupola is ~60% hull width, taller, with
    // a short barrel clearing its face + a dark roof hatch top-rear-left.
    expect(TURRET_RADIUS * TURRET_DOME_FACTOR * 2).toBeLessThan(BODY_WIDTH * 0.85); // cupola diameter < 85% hull width (#29953699 ref ~80-85%; measured crop correction of #29953698's ~60% claim)
    // mantlet collar ON the dome face (#29953700): centre derived
    // from the barrel-axis/dome-ellipsoid intersection; the old
    // -(0.5+L/2-0.06) face offset lay INSIDE domeR 0.65 (buried).
    expect(MANTLET_RADIUS).toBeGreaterThan(BARREL_RADIUS); // collar proud of tube
    expect(MANTLET_RADIUS).toBe(0.38); // #29953744 scaled with r0.29 barrel (was 0.34 #29953738)
    { const domeR = TURRET_RADIUS * TURRET_DOME_FACTOR;
      const faceZ = -Math.sqrt(Math.max(0, domeR ** 2 * (1 - ((BARREL_Y_OFFSET - TURRET_DOME_Y_OFFSET) / (TURRET_DOME_SQUASH * domeR)) ** 2)));
      expect(MANTLET_Z_OFFSET).toBeCloseTo(faceZ - MANTLET_LENGTH / 2 + 0.04, 12); // on the dome face, rear embedded
      expect(MANTLET_Z_OFFSET - MANTLET_LENGTH / 2).toBeLessThan(faceZ); // rear half embedded in dome
      expect(MANTLET_Z_OFFSET + MANTLET_LENGTH / 2).toBeGreaterThan(faceZ); // front half rings exposed tube (less negative = proud)
      expect(Math.abs(MANTLET_Z_OFFSET)).toBeGreaterThan(domeR * 0.9); // outside the buried zone the pre-fix collar sat in
    }
    expect(MANTLET_SEGMENTS).toBeGreaterThanOrEqual(BARREL_SEGMENTS); // round collar matching barrel
    const tmMantlet = readFileSync(resolve(process.cwd(), 'src/components/game/TankModel.tsx'), 'utf8');
    for (const n of ['MANTLET_RADIUS', 'MANTLET_LENGTH', 'MANTLET_Z_OFFSET', 'MANTLET_SEGMENTS', 'geos.mantlet']) expect(tmMantlet, `TankModel must consume ${n}`).toContain(n);
    expect(BARREL_LENGTH - BARREL_EMBED_DEPTH).toBeGreaterThan(TURRET_RADIUS * TURRET_DOME_FACTOR); // barrel clears the dome front face
    // hatch seated on the dome sphere (derived Y, half-embedded) + wired in TankModel
    expect(TURRET_HATCH_Y_OFFSET).toBeCloseTo(TURRET_DOME_Y_OFFSET + TURRET_DOME_SQUASH * Math.sqrt(Math.max(0, (TURRET_RADIUS * TURRET_DOME_FACTOR) ** 2 - TURRET_HATCH_X_OFFSET ** 2 - TURRET_HATCH_Z_OFFSET ** 2)) - 0.015, 12);
    expect(TURRET_HATCH_THICKNESS).toBe(0.04);
    expect(TURRET_HATCH_RADIUS).toBeLessThan(TURRET_RADIUS * TURRET_DOME_FACTOR * 0.5);
    expect(TURRET_HATCH_COLOR).toBe('#232830'); // RETIRED charcoal hatch hex pin (#29953701: ref hatch is hull blue — TankModel must not consume, source guard above)
    const tmHatch = readFileSync(resolve(process.cwd(), 'src/components/game/TankModel.tsx'), 'utf8');
    for (const n of ['TURRET_HATCH_RADIUS', 'TURRET_HATCH_THICKNESS', 'TURRET_HATCH_Y_OFFSET', 'geos.hatch']) expect(tmHatch, `TankModel must consume ${n}`).toContain(n);
    expect(BARREL_END_RADIUS_FACTOR).toBe(1); // parallel tube, no flare
    expect(BARREL_RADIUS * MUZZLE_RIM_RADIUS_FACTOR).toBeGreaterThan(BARREL_RADIUS * BARREL_END_RADIUS_FACTOR); // rim lip still clears the tip
    expect(BARREL_LENGTH / BARREL_RADIUS).toBeGreaterThan(4.4); expect(BARREL_LENGTH / BARREL_RADIUS).toBeLessThan(4.7); // #29953751 L/r 4.55 (was 4.07 #29953744)
    // #29953694 side-by-side crops (ref-tank vs juice-idle, same resize):
    // blue median ours (96,160,228) vs ref (64,134,200) and the 0.5 barrel's
    // 0.4u exposed run read as a nub buried in the dome — ref cannon
    // protrudes ~1 turret-radius past the cupola face. Deepen + expose.
    expect(BARREL_LENGTH - BARREL_EMBED_DEPTH).toBeGreaterThanOrEqual(0.9); // #29953751 exposed 1.08 (was 0.94 #29953744)
    // tip clears the DOME face by ~0.9u (ref 133px ~ 0.95x cupola width projected)
    { const domeR = TURRET_RADIUS * TURRET_DOME_FACTOR;
      const faceZ = -Math.sqrt(Math.max(0, domeR ** 2 * (1 - ((BARREL_Y_OFFSET - TURRET_DOME_Y_OFFSET) / (TURRET_DOME_SQUASH * domeR)) ** 2)));
      const tipZ = BARREL_Z_OFFSET - BARREL_LENGTH / 2;
      expect(tipZ).toBeLessThan(faceZ - 0.7); // #29953751 ~0.93u past the dome face (was ~0.79 #29953747)
      expect((faceZ - tipZ) / (2 * domeR)).toBeGreaterThan(0.68); expect((faceZ - tipZ) / (2 * domeR)).toBeLessThan(0.78); // #29953751 0.72x dome diam — tip also clears hull nose at spawn (was 0.61)
    }
    expect(TANK_HULL_COLOR).toBe('#0e62c4'); // #29953737: saturated-step toward ref median (64,134,200), ours was (60,115,196)
    const c = new THREE.Color(TANK_HULL_COLOR);
    expect(c.b).toBeGreaterThan(c.g);
    expect(c.g).toBeGreaterThan(c.r);
  });
  it('saturated blue family: hull == PLAYER_COLORS[0] == minimap dot, deep + matte', () => {
    expect(TANK_HULL_COLOR).toBe('#0e62c4'); // #29953737
    expect(PLAYER_COLORS[0]).toBe(TANK_HULL_COLOR);
    expect(MINIMAP_PLAYER_DOT_COLOR).toBe(TANK_HULL_COLOR);
    expect(HULL_METALNESS).toBe(0); // matte toy paint — metalness washed it sky-blue
    expect(TURRET_METALNESS).toBe(0);
    const c = new THREE.Color(TANK_HULL_COLOR);
    expect(c.b).toBeGreaterThan(c.g); // blue-dominant, not cyan-washed
    expect(c.g).toBeGreaterThan(c.r);
  });
  it('domed hemisphere turret + hull-blue barrel + chunky pods (#29953701)', () => {
    expect(TURRET_DOME_THETA_FACTOR).toBeGreaterThan(0.5); // past equator, rim tucks in
    expect(TURRET_DOME_THETA_FACTOR).toBeLessThan(0.75);
    expect(TURRET_DOME_FACTOR).toBeLessThanOrEqual(1.4); // dome-led cupola #29953692/#29953698; dominance pinned above
    expect(TURRET_DOME_SQUASH).toBeGreaterThan(0.6); expect(TURRET_DOME_SQUASH).toBeLessThan(0.75); // #29953741 visible dome peak (was 0.4-0.55 buried)
    expect(BARREL_COLOR).toBe('#22262d'); // retired hex pin (#29953701)
    expect(BARREL_RADIUS).toBeGreaterThanOrEqual(0.28); // #29953744 chunky shaft r0.29 (was >=0.24 #29953741)
    expect(BARREL_LENGTH / BARREL_RADIUS).toBeGreaterThan(4.4); expect(BARREL_LENGTH / BARREL_RADIUS).toBeLessThan(4.7); // #29953751 L/r 4.55 (was 4.07 #29953744)
    expect(TREAD_HEIGHT).toBeGreaterThanOrEqual(0.55); // pods read as track slabs
    expect(TREAD_THICKNESS).toBeGreaterThanOrEqual(0.38);
    expect(WHEEL_RADIUS).toBeGreaterThanOrEqual(0.19); // #29953751 middles r0.21 resolve as wheels (floor kept)
    expect(WHEEL_RADIUS * 2).toBeLessThan(TREAD_HEIGHT); // wheel still inside pod silhouette
    expect(BODY_HEIGHT).toBeGreaterThanOrEqual(0.66); // chunkier hull
    expect(BODY_EDGE_RADIUS).toBeGreaterThanOrEqual(0.3); // #29953751 chunky toy fillet 0.32 (was >=0.25)
    // walls stay 1.2-1.6x the (now taller) tank silhouette
    const tankH = BODY_HEIGHT + TURRET_HEIGHT;
    expect(WALL_PRESENTATION_HEIGHT / tankH).toBeGreaterThanOrEqual(1.2);
    expect(WALL_PRESENTATION_HEIGHT / tankH).toBeLessThanOrEqual(1.6);
    // TankModel wires the dome theta + matte materials (no steel-blue barrel restatement)
    const tm = readFileSync(resolve(process.cwd(), 'src/components/game/TankModel.tsx'), 'utf8');
    expect(tm).toContain('TURRET_DOME_THETA_FACTOR');
    expect(tm).not.toContain('#3c434c');
  });
  it('softer studio rig: whites stay white, forms read (no env wash)', () => {
    expect(SUN_LIGHT_INTENSITY).toBeLessThanOrEqual(1.8);
    expect(AMBIENT_LIGHT_INTENSITY).toBeLessThanOrEqual(0.35);
    expect(AMBIENT_LIGHT_INTENSITY).toBeGreaterThan(0); // never a black scene
  });
  // #29953696 Lane 1, TOP MISSION A.4: long soft reference throw.
  // PCF+radius streaked (measured) so PCFSoft stays and the throw is
  // lengthened geometrically (lower sun); hemisphere carries bounce.
  it('reference soft throw rig: geometric throw + hemisphere fill (#29953696)', () => {
    // Rejected-cut provenance pin: radius back to the PCFSoft-era 4
    // (ignored by PCFSoft) — a future drive-by must not re-ship PCF.
    expect(SUN_SHADOW_RADIUS).toBe(4);
    // Geometric throw: 1.65u wall at 12/17 ≈ 1.16u ≈ 0.7× wall height,
    // the reference gradient length (was 0.83u ≈ 0.5× at height 24).
    const throwWorld = (WALL_PRESENTATION_HEIGHT * SUN_HORIZONTAL_MAGNITUDE) / SUN_HEIGHT;
    expect(throwWorld).toBeGreaterThan(WALL_PRESENTATION_HEIGHT * 0.6);
    expect(throwWorld).toBeLessThan(WALL_PRESENTATION_HEIGHT * 0.85);
    // Hemisphere palette/intensity pinned; total fill stays bounded.
    expect(HEMISPHERE_SKY_COLOR).toBe('#ffffff');
    expect(HEMISPHERE_GROUND_COLOR).toBe('#dfe6ee');
    expect(HEMISPHERE_LIGHT_INTENSITY).toBe(0.18); // #29953761 QA @cf72ae1 BUG-QA-19-3: shadows still light at 0.20 (was 0.20 #29953759, 0.24 #29953757, 0.30 #29953696)
    expect(HEMISPHERE_LIGHT_INTENSITY + AMBIENT_LIGHT_INTENSITY).toBeLessThanOrEqual(0.3); // #29953761: 0.28 total fill, sun-modelled, shadows deepen (was <=0.45 #29953759)
    // Wiring: Canvas keeps the default PCFSoft kernel (shadows prop,
    // never 'percentage' — the streaking PCF cut) and SceneSetup
    // renders the hemisphere from the constants.
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(gs).not.toContain("'percentage'");
    expect(gs).not.toContain('"percentage"');
    const ss = readFileSync(resolve(process.cwd(), 'src/components/scene/SceneSetup.tsx'), 'utf8');
    expect(ss).toContain('hemisphereLight');
    expect(ss).toContain('HEMISPHERE_LIGHT_INTENSITY');
  });
});

describe('E2E shader-error gate un-masked (#29953684 Lane 1, QA BUG-37 tail)', () => {
  const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
  it('shared realConsoleErrors filters driver noise but never Shader Error / program-valid lines', () => {
    const helper = read('tests/e2e-errors.ts');
    expect(helper).toContain('export function realConsoleErrors');
    expect(helper).not.toContain('!/WebGL|');
    // The BUG-37 lines themselves must survive the filter by construction:
    // they match none of the named-noise patterns.
    const noise = /GT-|GPU|TypeError:.*import|favicon/i;
    const chatter = /WebGL.*(context|lost|warning|info|renderer|vendor)/i;
    const sw = /SwiftShader|software.*WebGL|ANGLE.*fallback/i;
    const shaderLine = "THREE.WebGLProgram: Shader Error 0 - VALIDATE_STATUS false 'diffuseColor' : undeclared identifier";
    const programLine = 'WebGL: INVALID_OPERATION: useProgram: program not valid';
    for (const line of [shaderLine, programLine]) {
      expect(noise.test(line), line).toBe(false);
      expect(chatter.test(line), line).toBe(false);
      expect(sw.test(line), line).toBe(false);
    }
    // And the helper keeps the tolerant classes (real driver chatter passes).
    expect(chatter.test('WebGL: context lost')).toBe(true);
    expect(sw.test('SwiftShader deprecations')).toBe(true);
  });
  it('every Lane-1 spec gate routes through the helper (no blanket /WebGL/ copies remain)', () => {
    for (const rel of ['tests/smoke.spec.ts', 'tests/mobile-touch.spec.ts', 'tests/fps-probe.spec.ts', 'tests/combat-loop.spec.ts']) {
      const src = read(rel);
      expect(src, rel).toContain("from './e2e-errors'");
      expect(src, rel).not.toContain('!/WebGL|');
      expect(src, rel).not.toContain('errors.filter((e) => !/WebGL');
    }
    // fps-probe previously caught only pageerror — shader failures are
    // console errors, so its gate must also listen on console.
    expect(read('tests/fps-probe.spec.ts')).toContain("page.on('console'");
  });
});

describe('respawn heading cannot be eaten by a sleeping body (#29953715 Lane 1, BUG-QAAB-1)', () => {
  // @react-three/rapier mesh-sync skips sleeping bodies entirely, so a
  // tank parked during the death window kept its stale visual yaw after
  // respawn teleport+rotation (body readback correct, render wrong) —
  // the QA batch signature. Tanks must never sleep; respawn writes wake.
  it('Tank RigidBody is canSleep={false} (mesh-sync never skips it)', () => {
    const tank = readFileSync(resolve(process.cwd(), 'src/components/game/Tank.tsx'), 'utf8');
    expect(tank).toContain('canSleep={false}');
  });
  it('both respawn legs wakeUp() after their heading writes', () => {
    const tank = readFileSync(resolve(process.cwd(), 'src/components/game/Tank.tsx'), 'utf8');
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(tank).toContain('rb.wakeUp()');
    expect(gs).toContain('ref.rigidBody.wakeUp()');
    // The salvaged probe's ad-hoc window writes are gone (no debug litter
    // in the 60Hz useFrame path).
    expect(tank).not.toContain('__t2tUnpark');
  });
});

describe('kinematic dead-park cannot free-fall (BUG-QAE677-1, Lane 1 #29953722)', () => {
  // Trace-proven live (bodyPos y=-100→-163, vy≈-5.4 sustained, unpark
  // y=-100.01 vs passing y=0.50): a DYNAMIC parked body integrates
  // gravity between Tank's priority-0 useFrame setLinvel(0) and the
  // Physics fixed-step (Tank runs after the stepper on hitch frames),
  // so the respawn teleport races a falling body and the rendered hull
  // strands at the pre-death yaw (smoke err≈π/2). The park must be
  // kinematic+gravityless, and EVERY respawn writer must restore
  // Dynamic+gravity BEFORE its teleport/heading writes.
  it('Tank dead leg kinematic-parks once; un-park restores Dynamic before teleport', () => {
    const tank = readFileSync(resolve(process.cwd(), 'src/components/game/Tank.tsx'), 'utf8');
    expect(tank).toContain('rb.setBodyType(2, true)');
    expect(tank).toContain('rb.setGravityScale(0, true)');
    const unparkAt = tank.indexOf('rb.setBodyType(0, true)');
    const teleportAt = tank.indexOf('rb.setTranslation({ x: px ?? 0', unparkAt);
    expect(unparkAt).toBeGreaterThan(-1);
    expect(teleportAt).toBeGreaterThan(unparkAt);
    // No trace litter in the 60Hz path.
    expect(tank).not.toContain('__tank2tankLegs');
    expect(tank).not.toContain('__tank2tankTankState');
  });
  it('Tank RigidBody userData is identity-stable (BUG-QA966-1: fresh-object prop re-fires the rapier options effect and stomps the respawned body back to the park pose)', () => {
    const tank = readFileSync(resolve(process.cwd(), 'src/components/game/Tank.tsx'), 'utf8');
    expect(tank).toContain('const rigidBodyUserData = useMemo(() => ({ type: \'tank\', name }), [name]);');
    expect(tank).toContain('userData={rigidBodyUserData}');
    expect(tank).not.toContain("userData={{ type: 'tank', name }}");
    // The death-window diagnostic surface stays wired (smoke failure dumps).
    expect(tank).toContain('getDeadDbg');
  });
  it('GameScene.respawn restores Dynamic before its teleport writes', () => {
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    const at = gs.indexOf('ref.rigidBody.setBodyType(0, true)');
    const tp = gs.indexOf('ref.rigidBody.setTranslation', at);
    expect(at).toBeGreaterThan(-1);
    expect(tp).toBeGreaterThan(at);
    expect(gs).toContain('ref.rigidBody.setGravityScale(1, true)');
  });
  it('pose surface keeps the body-vs-rendered readback pin (QA BUG-QAE677-1 ask)', () => {
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(gs).toContain('bodyYaw');
    expect(gs).toContain('renderedYaw');
    expect(gs).toContain('hullYawFromQuaternion(q)');
  });
});

describe('join gate state machine + diagnostics (0a2 slice 1, human 2026-12-15 16:20/16:35 CET)', () => {
  const base = { peerId: '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ', relayPeers: 1, playerPeers: 1, topicPeers: 2, transports: ['webrtc'] };
  it('stage progression is monotonic scene->node->connecting->topic->ready', () => {
    expect(joinStageFor({ elapsedMs: 0, sceneReady: false }).stage).toBe('scene');
    expect(joinStageFor({ elapsedMs: 0, sceneReady: true, status: {} }).stage).toBe('node');
    expect(joinStageFor({ elapsedMs: 0, sceneReady: true, status: { peerId: 'x' } }).stage).toBe('connecting');
    expect(joinStageFor({ elapsedMs: 0, sceneReady: true, status: { peerId: 'x', relayPeers: 1 } }).stage).toBe('topic');
    const ready = joinStageFor({ elapsedMs: 100, sceneReady: true, status: base });
    expect(ready).toMatchObject({ stage: 'ready', unlocked: true, timedOut: false, stageIndex: 4 });
    // topicPeers alone (no players yet) also counts as in-topic:
    expect(joinStageFor({ elapsedMs: 0, sceneReady: true, status: { peerId: 'x', transports: ['wss'], topicPeers: 3 } }).stage).toBe('ready');
    expect(JOIN_STAGE_ORDER).toEqual(['scene', 'node', 'connecting', 'topic', 'ready']);
  });
  it('locked stages never unlock input; ready/offline do', () => {
    for (const st of [{}, { peerId: 'x' }, { peerId: 'x', relayPeers: 1 }]) {
      expect(joinStageFor({ elapsedMs: 10, sceneReady: true, status: st }).unlocked).toBe(false);
    }
    expect(joinStageFor({ elapsedMs: 10, sceneReady: false, offlineChosen: true })).toMatchObject({ stage: 'offline', unlocked: true });
    expect(joinStageFor({ elapsedMs: 10, sceneReady: true, status: { state: 'offline' } })).toMatchObject({ stage: 'offline', unlocked: true });
  });
  it('error state wins immediately with the named error; deadline only sets timedOut', () => {
    const err = joinStageFor({ elapsedMs: 10, sceneReady: true, status: { state: 'error', error: 'UnsupportedListenAddressesError: boom' } });
    expect(err).toMatchObject({ stage: 'error', unlocked: false });
    expect(err.errorText).toContain('UnsupportedListen');
    const wedged = joinStageFor({ elapsedMs: JOIN_DEADLINE_MS + 1, sceneReady: true, status: { peerId: 'x' } });
    expect(wedged).toMatchObject({ stage: 'connecting', unlocked: false, timedOut: true });
    // ready past the deadline still wins (no timedOut on ready):
    expect(joinStageFor({ elapsedMs: JOIN_DEADLINE_MS + 5000, sceneReady: true, status: base })).toMatchObject({ stage: 'ready', timedOut: false });
    // invalid elapsed reads as 0 (never timed out):
    expect(joinStageFor({ elapsedMs: NaN, sceneReady: true, status: { peerId: 'x' } }).timedOut).toBe(false);
  });
  it('diagnostics: honest zeros, sanitized counts, WebRTC + relay evidence, short ids', () => {
    const empty = joinDiagnostics(null);
    expect(empty.shortPeerId).toBe('');
    expect(empty.lines.join(' ')).toContain('Transports none yet');
    expect(empty.lines.join(' ')).toContain('Blocks fetched 0 (0 B)');
    expect(empty.hasWebRtc).toBe(false);
    expect(empty.relayState).toBe('no reservation yet');
    const live = joinDiagnostics({ ...base, ipfsCid: 'bafybeig54hnymrptjzscadwxop753mroe343g62abqt7eleqgjzz3f2zjy', ipfsSeeded: true, blocksServed: 12.9, blocksFetched: -3, bytesServed: 2048, bytesFetched: NaN });
    expect(live.shortPeerId).toBe('12D3KooW…wQWZ');
    expect(live.hasWebRtc).toBe(true);
    expect(live.relayState).toContain('reserved');
    expect(live.ipfs.served).toBe(12);
    expect(live.ipfs.fetched).toBe(0);
    expect(live.bytesServed).toBe(2048);
    expect(live.bytesFetched).toBe(0);
    expect(live.lines.join(' ')).toContain('Direct WebRTC yes');
    expect(shortPeerId('abc')).toBe('abc');
    expect(shortPeerId(null)).toBe('');
    expect(shortPeerId('   ')).toBe('');
  });
  it('rich Lane-0 joinDiag lines win; malformed falls back flat; diag never gates (#29953743)', () => {
    const rich = {
      peerId: '12D3KooWAliceExamplePeerId123456789',
      bootstraps: [{ peerId: '12D3KooWKuboPeerId', label: 'skyloft', kind: 'skyloft' as const, state: 'connected' as const, addr: '/dns4/skyloft' }],
      reservation: { reserved: true, hop: 'yes' as const },
      topicPeers: 3, playerPeers: 2, directWebrtcPeers: 1, relayPeers: 1,
      transports: ['webrtc', 'wss'],
      ipfs: { cid: 'bafybeicbm4t', seeded: true, blocksSeeded: 55, walkIncomplete: false, blocksFetched: 10, bytesFetched: 2048, blocksServed: 4, bytesServed: 1024, fetchedBySource: { blocksGateway: 6, bytesGateway: 1200, blocksBitswap: 4, bytesBitswap: 848 } },
    };
    const d = joinDiagnostics({ peerId: rich.peerId, joinDiag: rich });
    expect(d.joinDiagLines).not.toBeNull();
    const text = d.lines.join('\n');
    expect(text).toContain('bootstrap skyloft (skyloft): connected');
    expect(text).toContain('hop yes');
    expect(text).toContain('gateway 6 (1.2 KB)');
    expect(text).toContain('bitswap 4 (848 B)');
    // QA BUG-QA178-1: display lines are label-stable across the
    // flat->rich switch — the flat labels (`Peer `, `Topic players`,
    // `Blocks fetched`) must still appear once the rich snapshot has
    // landed (raw Lane-0 lines stay in joinDiagLines untouched).
    const display = d.lines.join('\n');
    expect(display).toContain('Peer 12D3KooW…6789');
    expect(display).toContain('Topic players 2 (topic peers 3)');
    expect(display).toContain('Blocks fetched 10 (2.0 KB)');
    expect(display, 'raw rich node line must not leak into display lines').not.toContain('node 12D3KooW');
    expect(d.joinDiagLines?.join('\n')).toContain('node 12D3KooW…6789');
    // flat and rich readings of the SAME status agree on the labels:
    const flat = joinDiagnostics({ peerId: rich.peerId });
    for (const label of ['Peer ', 'Topic players', 'Blocks fetched']) {
      expect(flat.lines.join(' ')).toContain(label);
      expect(display).toContain(label);
    }
    // malformed snapshots fail closed to the flat fallback lines
    for (const bad of [{ bootstraps: 'nope' }, { bootstraps: [] }, null, undefined, 42]) {
      const f = joinDiagnostics({ peerId: 'x', joinDiag: bad as never });
      expect(f.joinDiagLines).toBeNull();
      expect(f.lines.join(' ')).toContain('Peer ');
    }
    // display-only: a rich/scary diag snapshot alone never unlocks or blocks the gate
    expect(joinStageFor({ elapsedMs: 10, sceneReady: true, status: { joinDiag: rich } }).unlocked).toBe(false);
    expect(joinStageFor({ elapsedMs: 10, sceneReady: true, status: { ...base, joinDiag: undefined } }).stage).toBe('ready');
  });
  it('diagnostics refresh is capped at ~4Hz except on stage change', () => {
    expect(JOIN_DIAGNOSTICS_REFRESH_MS).toBe(250);
    expect(shouldRefreshJoinDiagnostics(1000, 1100, false)).toBe(false);
    expect(shouldRefreshJoinDiagnostics(1000, 1300, false)).toBe(true);
    expect(shouldRefreshJoinDiagnostics(1000, 1001, true)).toBe(true);
    expect(shouldRefreshJoinDiagnostics(NaN, 1001, false)).toBe(true);
  });
  it('sandbox pen: sealed ring geometry, crack quartiles, breakout budget, economy', () => {
    const walls = sandboxWalls();
    expect(walls.map((w) => w.id)).toEqual(['pen-north', 'pen-south', 'pen-west', 'pen-east', 'ext-east', 'ext-north', 'ext-south']);
    // sealed: N/S span the full width incl. thickness; E/W cover the same span
    for (const w of walls) {
      expect(w.len).toBeGreaterThanOrEqual(2 * SANDBOX_PEN_HALF);
      expect(w.hp).toBe(SANDBOX_WALL_HP);
    }
    const penEast = walls.find((w) => w.id === 'pen-east')!;
    expect(penEast.x).toBe(SANDBOX_PEN_HALF);
    expect(penEast.axis).toBe('z');
    // cracks: pristine -> 0, then quartiles, invalid -> 0
    expect(sandboxCrackLevel(204, 204)).toBe(0);
    expect(sandboxCrackLevel(150, 204)).toBe(1);
    expect(sandboxCrackLevel(100, 204)).toBe(2);
    expect(sandboxCrackLevel(10, 204)).toBe(3);
    expect(sandboxCrackLevel(NaN, 204)).toBe(0);
    expect(sandboxCrackLevel(100, 0)).toBe(0);
    // breakout budget: stock 6 hits, dmg+1 = 4, heavy = 2
    expect(sandboxGunDamage(0, 0)).toBe(34);
    expect(sandboxGunDamage(1, 0)).toBe(51);
    expect(sandboxGunDamage(0, 1)).toBe(68);
    expect(sandboxGunDamage(NaN, -1)).toBe(34);
    expect(sandboxWallHitsToBreak(0, 0)).toBe(6);
    expect(sandboxWallHitsToBreak(1, 0)).toBe(4);
    expect(sandboxDamageWall(204, 34)).toBe(170);
    expect(sandboxDamageWall(10, 999)).toBe(0);
    // economy: kill pays 100, buys gate on cost/caps, poison sanitizes
    expect(SANDBOX_POINTS_PER_KILL).toBe(100);
    expect(SANDBOX_POINTS_PER_WALL_HIT).toBe(5);
    expect(SANDBOX_POINTS_PER_WALL_BREAK).toBe(50);
    expect(SANDBOX_DAMAGE_UPGRADE_COST).toBe(150);
    expect(SANDBOX_HEAVY_UPGRADE_COST).toBe(400);
    expect(SANDBOX_WALL_DAMAGE_PER_HIT).toBe(34);
    expect(sandboxBuyUpgrade({ points: 100, damageLevel: 0, heavyLevel: 0 }, 'damage'))
      .toEqual({ points: 100, damageLevel: 0, heavyLevel: 0 });
    expect(sandboxBuyUpgrade({ points: 150, damageLevel: 0, heavyLevel: 0 }, 'damage'))
      .toEqual({ points: 0, damageLevel: 1, heavyLevel: 0 });
    expect(sandboxBuyUpgrade({ points: 9999, damageLevel: 2, heavyLevel: 0 }, 'damage').damageLevel).toBe(2);
    expect(sandboxBuyUpgrade({ points: 400, damageLevel: 0, heavyLevel: 0 }, 'heavy'))
      .toEqual({ points: 0, damageLevel: 0, heavyLevel: 1 });
    expect(sandboxBuyUpgrade({ points: NaN, damageLevel: NaN, heavyLevel: NaN }, 'heavy'))
      .toEqual({ points: 0, damageLevel: 0, heavyLevel: 0 });
  });
  it('sandbox pen targets: inside the ring, off the breakout lane, wired into GameScene', () => {
    expect(SANDBOX_TARGETS.map((t) => t.key)).toEqual(['sandbox-target-a', 'sandbox-target-b']);
    expect(SANDBOX_POINTS_PER_TARGET_KILL).toBe(75);
    for (const t of SANDBOX_TARGETS) {
      expect(sandboxTargetInPen(t.x, t.z), `${t.key} must sit legally in-pen`).toBe(true);
      expect(Math.abs(t.z)).toBeGreaterThanOrEqual(2); // breakout lane clear
    }
    // predicate edges: outside the ring, on spawn, on the lane, poison
    expect(sandboxTargetInPen(SANDBOX_PEN_HALF, 5)).toBe(false);
    expect(sandboxTargetInPen(0, 0)).toBe(false);
    expect(sandboxTargetInPen(5, 0)).toBe(false);
    expect(sandboxTargetInPen(NaN, 5)).toBe(false);
    expect(sandboxTargetInPen(5, Infinity)).toBe(false);
    expect(sandboxTargetInPen(5.5, -5.5)).toBe(true);
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(gs).toContain('SANDBOX_TARGETS.map');
    expect(gs).toContain('sandboxActive && SANDBOX_TARGETS');
    expect(gs).toContain('SANDBOX_POINTS_PER_TARGET_KILL');
    expect(gs).toContain('__tank2tankSandboxTargets');
  });
  it('GameScene wires the gate: overlay mount, holdControls, fire/publish locks, retry epoch', () => {
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(gs).toContain('<JoiningOverlay');
    // slice 2: sandbox replaces the freeze — tank drivable pre-ready
    expect(gs).toContain('holdControls={false}');
    expect(gs).toContain('<SandboxPen');
    expect(gs).toContain('sandboxWallBoxes(sandboxWallHp, !sandboxActive)');
    // QA @f36c850 BUG-QA-F36-2 (Safari<16 canvas never mounts): the
    // sandboxWallHp useState initializer called Object.fromEntries
    // at RENDER time, before the netClient shim choke point runs;
    // on the deleted-API surface that throws and kills the tree.
    // Pin: no Object.fromEntries anywhere in GameScene render paths
    // (the shim in ipfsSeed only covers post-start() legs).
    expect(gs).not.toContain('Object.fromEntries(');
    const rt = readFileSync(resolve(process.cwd(), 'src/components/game/RemoteTanks.tsx'), 'utf8');
    expect(rt).not.toContain('Object.fromEntries(');
    expect(gs).toContain('data-testid="sandbox-points-value"');
    expect(gs).toContain('if (!joinStateRef.current.unlocked) return;');
    expect(gs).toContain('setJoinEpoch((e) => e + 1)');
    expect(gs).toContain('data-testid="join-stage-value"');
    // lane-1 spawn-near wiring (#29953763 handoff): join-time ONLY,
    // never on respawn/offline; solo (empty roster) never measures.
    expect(gs).toContain('spawnNearInFlightRef.current = true');
    expect(gs).toContain('spawnNearPlacedRef.current = true');
    expect(gs).toContain('client.measurePeerRtts()');
    expect(gs).toContain('spawnNearClosestPeer({ candidates, selfPeerId: localPeerIdRef.current, others })');
    // BUG-QA-799-4: anchor poses must be snapshotted AFTER the async
    // RTT await (stale pose -> ring centred on the anchor's pre-teleport
    // spot -> live dist outside [5,14]). Pin the ordering + a fresh
    // snapshot loop between the await and the placement call.
    const rttAwaitAt = gs.indexOf('await client.measurePeerRtts()');
    const freshSnapAt = gs.indexOf('for (const { tank: rt, pose } of remoteWorld.poses())');
    const placeAt = gs.indexOf('spawnNearClosestPeer({ candidates');
    expect(rttAwaitAt).toBeGreaterThan(-1);
    expect(freshSnapAt).toBeGreaterThan(rttAwaitAt);
    expect(placeAt).toBeGreaterThan(freshSnapAt);
    // Residual BUG-QA-799-4 (@6498862, dist>14 batch): the ring centre
    // must be the NEWEST received snapshot (rt.buffer.latest), not the
    // sampled render pose (120ms-delayed + up-to-1s extrapolation).
    expect(gs).toContain('const anchorPose = rt.buffer.latest ?? pose;');
    expect(gs).toContain('spawnNearResultRef.current = res');
    expect(gs).toContain('data-testid="spawn-near-value"');
    expect(gs).toContain('__tank2tankSpawnNear');
    // offline-chosen players must NOT be measured/placed (their
    // candidates are nobody), and retry must re-arm the leg.
    expect(gs).toContain("stage === 'offline'");
    // BUG-QA-963-1 (QA @9638425): exactly ONE peer moves; the veteran
    // stands. BUG-QA-19-1 (QA @19ce341) refinement: the designation
    // must be consensus-safe — the old seq comparison let the
    // veteran (racing ahead at 12 Hz against a stale-belief
    // newcomer seq) conclude IT was the newcomer, so BOTH moved.
    // Pin the peer-id gate + its stander terminal + prune evidence.
    expect(gs).toContain('shouldPlaceNearAnchor(localPeerIdRef.current, res.anchorPeerId)');
    expect(gs).toContain('if (!isMover) { spawnNearPlacedRef.current = true; return; }');
    expect(gs).toContain('const anchorSeq = rt.buffer.latest?.seq ?? Number.NaN;');
    // BUG-QA-19-2: prune consults transport live evidence and the
    // verdict probe is exposed for QA's cross-host hold.
    expect(gs).toContain('netRef.current?.connectedPlayerPeerIds()');
    expect(gs).toContain('__tank2tankRemotePrune');
    // #29956390 (Lane-0 #29953790 follow-up): the prune interval
    // stamps connEvidence (direct/limited/limitSecondsLeft) onto
    // the verdicts so a roster loss correlates with the 120s relay
    // cutoff in one probe read; probe type carries PruneDecision.
    expect(gs).toContain('netRef.current?.connEvidence()');
    expect(gs).toContain('remoteWorld.prune(undefined, connected, connEvidence)');
    expect(gs).toContain('__tank2tankRemotePrune?: () => PruneDecision[]');
    expect(gs).toContain('spawnNearPlacedRef.current = false');
    const tank = readFileSync(resolve(process.cwd(), 'src/components/game/Tank.tsx'), 'utf8');
    expect(tank).toContain('holdControls');
    expect(tank).toContain('!dummy && !dead && !holdControls');
  });
});
