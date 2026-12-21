import { forwardRef, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import {
  pooledRoundedBoxGeometry, pooledCylinderGeometry, pooledSphereGeometry, pooledTrackLoopGeometry,
  pooledStandardMaterial, pooledBasicMaterial, pooledPlaneGeometry, pooledMergedGeometry,
  type MergePart,
} from '../../helpers/pooledGeometry';
import {
  BODY_WIDTH, BODY_HEIGHT, BODY_DEPTH, BODY_EDGE_RADIUS, BODY_SMOOTHNESS,
  TURRET_RADIUS, TURRET_HEIGHT, BARREL_RADIUS, BARREL_LENGTH, MUZZLE_BORE_COLOR,
  TURRET_GROUP_Y_OFFSET, TURRET_GROUP_Z_OFFSET, BARREL_Z_OFFSET,
  WHEEL_RADIUS, WHEEL_CORNER_RADIUS, WHEEL_THICKNESS, WHEEL_ZS, WHEEL_Y_OFFSET, WHEEL_X_OFFSET,
  TANK_HULL_COLOR,
  TRACK_BAND_WIDTH, TRACK_BAND_THICKNESS, TRACK_PANEL_RADIUS, TRACK_PANEL_THICKNESS, TRACK_CURVE_SEGMENTS, TREAD_Y_DROP,
  TREAD_COLOR, WHEEL_COLOR, WHEEL_HUB_COLOR, WHEEL_HUB_RADIUS, WHEEL_HUB_THICKNESS,
  WHEEL_BOLT_COLOR, WHEEL_BOLT_RADIUS, WHEEL_BOLT_THICKNESS, WHEEL_BOLT_SEGMENTS, WHEEL_BOLT_OFFSET,
  WHEEL_CORNER_HUB_RADIUS, WHEEL_CORNER_BOLT_OFFSET,
  HULL_METALNESS, HULL_ROUGHNESS, HULL_ENVMAP_INTENSITY, TREAD_METALNESS, TREAD_ROUGHNESS,
  WHEEL_SEGMENTS, WHEEL_METALNESS, WHEEL_ROUGHNESS, WHEEL_HUB_SEGMENTS, WHEEL_HUB_METALNESS, WHEEL_HUB_ROUGHNESS,
  TURRET_EDGE_RADIUS, TURRET_SMOOTHNESS, TURRET_METALNESS, TURRET_ROUGHNESS, TURRET_ENVMAP_INTENSITY,
  BARREL_END_RADIUS_FACTOR, BARREL_SEGMENTS, BARREL_METALNESS, BARREL_ROUGHNESS, BARREL_Y_OFFSET,
  MUZZLE_BORE_RADIUS_FACTOR, MUZZLE_BORE_THICKNESS, MUZZLE_BORE_SEGMENTS, MUZZLE_BORE_INSET,
  MUZZLE_RIM_RADIUS_FACTOR, MUZZLE_RIM_THICKNESS, MUZZLE_RIM_SEGMENTS,
  TURRET_WIDTH_FACTOR, TURRET_DEPTH_FACTOR, TREAD_CENTER_INSET, TURRET_VISUAL_SCALE_Y,
  TURRET_DOME_FACTOR, TURRET_DOME_SQUASH, TURRET_DOME_Y_OFFSET, TURRET_DOME_THETA_FACTOR,
  TURRET_HATCH_RADIUS, TURRET_HATCH_THICKNESS, TURRET_HATCH_SEGMENTS,
  TURRET_HATCH_X_OFFSET, TURRET_HATCH_Z_OFFSET, TURRET_HATCH_Y_OFFSET,
  MANTLET_RADIUS, MANTLET_LENGTH, MANTLET_Z_OFFSET, MANTLET_SEGMENTS,
  WHEEL_OR_HUB_CASTS_SHADOW,
  HP_BAR_WIDTH, HP_BAR_FILL_HEIGHT, HP_BAR_TRACK_HEIGHT, HP_BAR_Y_OFFSET, HP_BAR_TRACK_COLOR, HP_BAR_OPACITY,
} from '../../constants';

interface TankModelProps extends React.ComponentPropsWithoutRef<'group'> {
  turretRef: React.Ref<THREE.Group>;
  muzzleRef?: React.Ref<THREE.Object3D>;
  /** Cosmetic recoil group (barrel pitch) — driven every frame by the
   *  owner (Tank/RemoteTanks spring). Sits between turret and barrel so
   *  aiming yaw math (turret quaternion, -Z forward) is untouched. */
  barrelRef?: React.Ref<THREE.Group>;
  /** Cosmetic wheel-spin groups (ground-speed rotation) — owners write
   *  rotation.x on each; index = side*WHEEL_ZS.length + wheelIndex. */
  wheelRefs?: React.Ref<THREE.Group>[];
  /** Floating HP-bar billboard group (human directive 2026-12-15):
   *  owner copies the camera quaternion + scales the fill plane every
   *  frame (refs only, zero React). Mounted OUTSIDE the juice squash
   *  scale (rendered as a child of the OUTER model group below) so a
   *  death-shrink doesn't crush the bar; owners hide it when their
   *  `hpBarView` reads hidden. */
  hpBarRef?: React.Ref<THREE.Group>;
  /** HP-bar fill mesh (unit plane): owner sets scale.x = WIDTH*frac,
   *  position.x = -WIDTH*(1-frac)/2 (left-anchor) + material colour
   *  per frame from `hpBarView`. */
  hpBarFillRef?: React.Ref<THREE.Mesh>;
  color?: string;
}

/** Toy-like rounded tank per docs/reference/arena-view.jpg:
 *  rounded hull, charcoal treads with 5 road wheels/side, rounded turret,
 *  cylindrical barrel with hollow muzzle. All geometries/materials are
 *  process-lifetime pooled (#29953664 Lane 1) — identical parameters to the
 *  old drei/JSX minting, shared across the local + remote tanks instead of
 *  ~26 fresh allocations per mount; never disposed (see pooledGeometry.ts). */
const barrelExtension = 0.6;
const barrelScale: [number, number, number] = [0.55, 1, 0.55];
const turretLift = 0.18;
const gunHeight = BARREL_Y_OFFSET + turretLift;
const muzzleTip = BARREL_Z_OFFSET - BARREL_LENGTH / 2 - barrelExtension;

/** Static (non-spinning) wheel parts for the merged AI/boss/wreck tanks,
 *  baked to tank-root space: the old per-side parent group
 *  (scale [1, 0.63, 0.76], position [0, -0.12, 0]) composed with the
 *  inner rotZ(90deg) wheel frame. One compose matrix stays exact
 *  because S*Rz = Rz*diag(0.63, 1, 0.76) for S = diag(1, 0.63, 0.76)
 *  (rotZ90 conjugates the squash onto x), and the bolt offset maps as
 *  S*Rz*(mx, my, 0) = (-my, 0.63*mx, 0) — pixel-identical transforms. */
function mergedWheelParts(middle: THREE.BufferGeometry, corner: THREE.BufferGeometry, bolt: boolean): MergePart[] {
  const parts: MergePart[] = [];
  for (const side of [-1, 1]) {
    WHEEL_ZS.forEach((z, wheelIndex) => {
      const isCorner = wheelIndex === 0 || wheelIndex === WHEEL_ZS.length - 1;
      const pos: [number, number, number] = [
        side * (WHEEL_X_OFFSET + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET),
        WHEEL_Y_OFFSET * 0.63 - 0.12,
        z * 0.76,
      ];
      if (bolt) {
        const mx = isCorner ? WHEEL_CORNER_BOLT_OFFSET : WHEEL_BOLT_OFFSET;
        const my = -side * (WHEEL_THICKNESS / 2 + WHEEL_BOLT_THICKNESS / 2 - 0.005);
        pos[0] += -my;
        pos[1] += 0.63 * mx;
        parts.push({ geo: corner, position: pos, rotation: [0, 0, Math.PI / 2], scale: [0.63, 1, 0.76] });
      } else {
        parts.push({ geo: isCorner ? corner : middle, position: pos, rotation: [0, 0, Math.PI / 2], scale: [0.63, 1, 0.76] });
      }
    });
  }
  return parts;
}

export const TankModel = forwardRef<THREE.Group, TankModelProps>(
  ({ turretRef, muzzleRef, barrelRef, wheelRefs, hpBarRef, hpBarFillRef, color = TANK_HULL_COLOR, ...props }, ref) => {
    const geos = useMemo(() => {
      const geos = {
      hull: pooledRoundedBoxGeometry(BODY_WIDTH, BODY_HEIGHT, BODY_DEPTH * 1.38, BODY_SMOOTHNESS, BODY_EDGE_RADIUS * 0.6),
      deck: pooledRoundedBoxGeometry(BODY_WIDTH * 1.43, 0.16, BODY_DEPTH * 1.45, 2, 0.07),
      // Continuous track loop per side (#29953728): stadium RING whose
      // arc centres are the end-wheel centres (±2·pitch) and whose
      // outer radius is cornerR + bandWidth — the band wraps the tall
      // corner wheels, flat bottom run tangent to their bottoms, top
      // run tucked under the hull. The solid backing panel (inset
      // radius, recessed thickness) fills the ring interior behind
      // the wheels so gaps read deep charcoal, never see-through.
      trackBand: pooledTrackLoopGeometry(2 * WHEEL_ZS[WHEEL_ZS.length - 1] / 2, WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH, TRACK_BAND_WIDTH, TRACK_BAND_THICKNESS, TRACK_CURVE_SEGMENTS),
      trackPanel: pooledTrackLoopGeometry(2 * WHEEL_ZS[WHEEL_ZS.length - 1] / 2, TRACK_PANEL_RADIUS, TRACK_PANEL_RADIUS, TRACK_PANEL_THICKNESS, TRACK_CURVE_SEGMENTS),
      turret: pooledRoundedBoxGeometry(TURRET_RADIUS * TURRET_WIDTH_FACTOR * 1.62, TURRET_HEIGHT, TURRET_RADIUS * TURRET_DEPTH_FACTOR * 1.65, TURRET_SMOOTHNESS, TURRET_EDGE_RADIUS * 0.72),
      // Hemisphere cap (#29953680): thetaLength just past the equator so
      // the rim tucks into the turret box — a true dome, not the old
      // full squashed sphere whose lower half merged into a mushroom disc.
      dome: pooledSphereGeometry(TURRET_RADIUS * TURRET_DOME_FACTOR, TURRET_SMOOTHNESS * 6, TURRET_SMOOTHNESS * 3, Math.PI * TURRET_DOME_THETA_FACTOR),
      wheel: pooledCylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, WHEEL_THICKNESS, WHEEL_SEGMENTS),
      cornerWheel: pooledCylinderGeometry(WHEEL_CORNER_RADIUS, WHEEL_CORNER_RADIUS, WHEEL_THICKNESS, WHEEL_SEGMENTS),
      hub: pooledCylinderGeometry(WHEEL_HUB_RADIUS, WHEEL_HUB_RADIUS, WHEEL_HUB_THICKNESS, WHEEL_HUB_SEGMENTS),
      cornerHub: pooledCylinderGeometry(WHEEL_CORNER_HUB_RADIUS, WHEEL_CORNER_HUB_RADIUS, WHEEL_HUB_THICKNESS, WHEEL_HUB_SEGMENTS),
      bolt: pooledCylinderGeometry(WHEEL_BOLT_RADIUS, WHEEL_BOLT_RADIUS, WHEEL_BOLT_THICKNESS, WHEEL_BOLT_SEGMENTS),
      barrel: pooledCylinderGeometry(BARREL_RADIUS, BARREL_RADIUS * BARREL_END_RADIUS_FACTOR, BARREL_LENGTH + barrelExtension, BARREL_SEGMENTS),
      bore: pooledCylinderGeometry(BARREL_RADIUS * MUZZLE_BORE_RADIUS_FACTOR, BARREL_RADIUS * MUZZLE_BORE_RADIUS_FACTOR, MUZZLE_BORE_THICKNESS, MUZZLE_BORE_SEGMENTS),
      // Pale muzzle rim lip (#29953686): short wider ring at the tip so
      // rim+black-bore reads as a hollow muzzle at overview zoom.
      rim: pooledCylinderGeometry(BARREL_RADIUS * MUZZLE_RIM_RADIUS_FACTOR, BARREL_RADIUS * MUZZLE_RIM_RADIUS_FACTOR, MUZZLE_RIM_THICKNESS, MUZZLE_RIM_SEGMENTS),
      // Roof hatch (#29953698): short charcoal cylinder seated on the dome.
      hatch: pooledCylinderGeometry(TURRET_HATCH_RADIUS, TURRET_HATCH_RADIUS, TURRET_HATCH_THICKNESS, TURRET_HATCH_SEGMENTS),
      // Mantlet collar (#29953699): hull-coloured cylinder at the barrel
      // root — the ref cannon exits a raised blue collar on the cupola face.
      mantlet: pooledCylinderGeometry(MANTLET_RADIUS, MANTLET_RADIUS, MANTLET_LENGTH, MANTLET_SEGMENTS),
      // HP bar (#29953745): UNIT planes — owners scale the group/fill
      // per frame (width fractions), so geometry is 1x1 for every tank.
      hpBarTrack: pooledPlaneGeometry(1, 1),
      hpBarFill: pooledPlaneGeometry(1, 1),
      };
      // Rigid same-material assemblies merged ONCE per app lifetime
      // (pooledMergedGeometry): identical geometry/transforms, 1 draw
      // call each instead of 2-4. `geos.turret` / `geos.barrel` keys now
      // hold the merged assemblies (their component geometries stay
      // above as geos.dome / geos.mantlet / geos.rim / geos.hatch).
      const hullAssembly = pooledMergedGeometry('tank-hull', () => [
        { geo: geos.hull, position: [0, 0, 0] },
        { geo: geos.deck, position: [0, 0.27, 0] },
      ]);
      const trackBandAssembly = pooledMergedGeometry('tank-tracks', () => [-1, 1].flatMap((side) => [
        {
          geo: geos.trackBand,
          position: [
            side * (BODY_WIDTH / 2 + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET),
            (WHEEL_Y_OFFSET - TREAD_Y_DROP) * 0.63 - 0.12,
            0,
          ] as [number, number, number],
          scale: [1, 0.63, 0.76] as [number, number, number],
        },
        {
          geo: geos.trackPanel,
          position: [
            side * (BODY_WIDTH / 2 + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET - (TRACK_BAND_THICKNESS - TRACK_PANEL_THICKNESS) / 2),
            (WHEEL_Y_OFFSET - TREAD_Y_DROP) * 0.63 - 0.12,
            0,
          ] as [number, number, number],
          scale: [1, 0.63, 0.76] as [number, number, number],
        },
      ]));
      const turret = pooledMergedGeometry(`tank-turret:${barrelScale[0]},${turretLift},${gunHeight}`, () => [
        { geo: geos.dome, position: [0, TURRET_DOME_Y_OFFSET, 0], scale: [1, TURRET_DOME_SQUASH, 1] },
        { geo: geos.turret, position: [0, turretLift, 0] },
        { geo: geos.mantlet, position: [0, gunHeight, MANTLET_Z_OFFSET], rotation: [Math.PI / 2, 0, 0], scale: barrelScale },
      ]);
      const barrel = pooledMergedGeometry(`tank-barrel:${barrelScale[0]},${barrelExtension},${gunHeight},${muzzleTip}`, () => [
        { geo: geos.barrel, position: [0, gunHeight, BARREL_Z_OFFSET - barrelExtension / 2], rotation: [Math.PI / 2, 0, 0], scale: barrelScale },
        { geo: geos.rim, position: [0, gunHeight, muzzleTip + MUZZLE_RIM_THICKNESS / 2], rotation: [Math.PI / 2, 0, 0], scale: barrelScale },
        { geo: geos.hatch, position: [TURRET_HATCH_X_OFFSET, TURRET_HATCH_Y_OFFSET, TURRET_HATCH_Z_OFFSET], scale: [1.6, 2, 1.6] },
      ]);
      const staticWheels = pooledMergedGeometry('tank-static-wheels', () => mergedWheelParts(geos.wheel, geos.cornerWheel, false));
      const staticHubs = pooledMergedGeometry('tank-static-hubs', () => mergedWheelParts(geos.hub, geos.cornerHub, false));
      const staticBolts = pooledMergedGeometry('tank-static-bolts', () => mergedWheelParts(geos.bolt, geos.bolt, true));
      return { ...geos, hullAssembly, trackBandAssembly, turret, barrel, staticWheels, staticHubs, staticBolts };
    }, []);
    const mats = useMemo(() => ({
      hull: pooledStandardMaterial({ color, metalness: HULL_METALNESS, roughness: HULL_ROUGHNESS, envMapIntensity: HULL_ENVMAP_INTENSITY }),
      tread: pooledStandardMaterial({ color: TREAD_COLOR, metalness: TREAD_METALNESS, roughness: TREAD_ROUGHNESS }),
      turret: pooledStandardMaterial({ color, metalness: TURRET_METALNESS, roughness: TURRET_ROUGHNESS, envMapIntensity: TURRET_ENVMAP_INTENSITY }),
      wheel: pooledStandardMaterial({ color: WHEEL_COLOR, metalness: WHEEL_METALNESS, roughness: WHEEL_ROUGHNESS }),
      hub: pooledStandardMaterial({ color: WHEEL_HUB_COLOR, metalness: WHEEL_HUB_METALNESS, roughness: WHEEL_HUB_ROUGHNESS }),
      bolt: pooledBasicMaterial({ color: WHEEL_BOLT_COLOR }),
      // Barrel painted hull-blue like the reference cannon shaft
      // (median (46,98,166), #29953701) — charcoal barrel paint retired.
      barrel: pooledStandardMaterial({ color, metalness: BARREL_METALNESS, roughness: BARREL_ROUGHNESS }),
      bore: pooledBasicMaterial({ color: MUZZLE_BORE_COLOR }),
      // Rim lip + roof hatch likewise hull-painted (#29953701 ref census);
      // the pale-steel rim / charcoal hatch paints retired.
      rim: pooledStandardMaterial({ color, metalness: BARREL_METALNESS, roughness: BARREL_ROUGHNESS }),
      hatch: pooledStandardMaterial({ color, metalness: BARREL_METALNESS, roughness: BARREL_ROUGHNESS }),
      // HP-bar backing: shared dark track, unlit + depth-test off so it
      // reads through the sun-washed floor without z-fighting the tag.
      hpBarTrack: pooledBasicMaterial({ color: HP_BAR_TRACK_COLOR, transparent: true, opacity: HP_BAR_OPACITY, depthWrite: false }),
    }), [color]);
    // HP-bar fill material: PER-TANK (not pooled) — it owns the
    // green/amber/red colour the owner writes per frame; pooled would
    // share one colour across every tank. Colour starts healthy.
    const hpFillMat = useMemo(() => new THREE.MeshBasicMaterial({ transparent: true, opacity: HP_BAR_OPACITY, depthWrite: false }), []);
    // Per-tank fill material is NOT pooled (it owns this tank's HP colour),
    // so the pool's never-dispose policy does not cover it: release it on
    // unmount or every departed remote/dummy leaks a GPU material.
    useEffect(() => () => { hpFillMat.dispose(); }, [hpFillMat]);
    return (
    <group ref={ref} {...props}>
      <mesh geometry={geos.hullAssembly} material={mats.hull} castShadow receiveShadow />

      {/* Floating HP bar (#29953745 Lane 1) — billboard group whose
          quaternion the OWNER copies from the camera every frame
          (Tank/RemoteTanks useFrame); children are unit planes the
          owner scales (track full width, fill fraction of hp/maxHp,
          left-anchored via a -0.5 pivot offset baked into the fill
          mesh position). renderOrder 11 > name-tag sprite (10) so
          the bar draws over the turret dome when they overlap.
          depthTest stays ON: the bar must hide behind walls like
          the tank (the name tag already depth-tests via plain
          SpriteMaterial; this keeps the same occlusion read). */}
      <group ref={hpBarRef} position={[0, HP_BAR_Y_OFFSET, 0]} renderOrder={11}>
        <mesh geometry={geos.hpBarTrack} material={mats.hpBarTrack} scale={[HP_BAR_WIDTH, HP_BAR_TRACK_HEIGHT, 1]} renderOrder={11} />
        {/* fill: unit plane, owner scales x to HP_BAR_WIDTH*frac and
            sets position.x = -(HP_BAR_WIDTH*(1-frac))/2 (left-anchor)
            via the hpBarFillRef prop. */}
        <mesh ref={hpBarFillRef} geometry={geos.hpBarFill} material={hpFillMat} scale={[HP_BAR_WIDTH, HP_BAR_FILL_HEIGHT, 1]} renderOrder={12} />
      </group>

      {/* Continuous track loop + 5 wheels per side (#29953728): the
          stadium band wraps the tall corner wheels (ends of WHEEL_ZS)
          and the smaller pale middles sit inside the loop. Band +
          panel are centred on the wheel-centre line; the panel is
          recessed inboard so the wheels stand proud of it. Both
          sides (band + panel) merge into ONE tread draw call with
          the parent scale/offset baked in (tank-root space). */}
      <mesh geometry={geos.trackBandAssembly} material={mats.tread} castShadow receiveShadow />
      {wheelRefs ? [-1, 1].map((side) => (
        <group key={side} scale={[1, 0.63, 0.76]} position={[0, -0.12, 0]}>
          {WHEEL_ZS.map((z, wheelIndex) => {
            // Ref: pale disc + dark hub cap on the charcoal tread. Both
            // cylinders share the wheel centre (hub thicker, so its cap
            // protrudes past the disc face and reads at overview zoom).
            // The outer spin group carries the cosmetic ground-speed
            // rotation (rotation.x); the inner group keeps the static
            // cylinder-axis alignment (rotation.z = 90deg).
            const isCorner = wheelIndex === 0 || wheelIndex === WHEEL_ZS.length - 1;
            return (
            <group key={`${side}-${z}`} ref={wheelRefs?.[((side + 1) / 2) * WHEEL_ZS.length + wheelIndex]} position={[side * (WHEEL_X_OFFSET + TRACK_BAND_THICKNESS / 2 - TREAD_CENTER_INSET), WHEEL_Y_OFFSET, z]}>
             <group rotation={[0, 0, Math.PI / 2]}>
              {/* Wheels/hubs never cast (WHEEL_OR_HUB_CASTS_SHADOW=false):
                  they sit inside the track loop, so the band shadow already
                  covers them; casting only re-renders 20 occluded casters
                  into the sun shadow map every frame. */}
              <mesh geometry={isCorner ? geos.cornerWheel : geos.wheel} material={mats.wheel} castShadow={WHEEL_OR_HUB_CASTS_SHADOW} />
              <mesh geometry={isCorner ? geos.cornerHub : geos.hub} material={mats.hub} castShadow={WHEEL_OR_HUB_CASTS_SHADOW} />
              {/* Bolt dot (#29953689): off-centre dark dot on the disc face,
                  inside the outer spin group so ground-speed rotation orbits
                  it — disc+hub alone are rotationally symmetric (spin was
                  invisible). This mesh sits in the inner rotation.z=90deg
                  frame: local (x,y) -> outer (-y,x), cylinder axis -> X
                  (the axle). So local x = radial offset (orbits under the
                  outer rotation.x spin) and local y = -side*faceX puts the
                  dot on the outward disc face, embedded 0.005u. */}
              <mesh geometry={geos.bolt} material={mats.bolt} position={[isCorner ? WHEEL_CORNER_BOLT_OFFSET : WHEEL_BOLT_OFFSET, -side * (WHEEL_THICKNESS / 2 + WHEEL_BOLT_THICKNESS / 2 - 0.005), 0]} />
             </group>
            </group>
            );
          })}
        </group>
      )) : (
        <>
          <mesh geometry={geos.staticWheels} material={mats.wheel} />
          <mesh geometry={geos.staticHubs} material={mats.hub} />
          <mesh geometry={geos.staticBolts} material={mats.bolt} />
        </>
      )}

      {/* Turret + barrel with hollow muzzle. Inner group squashes Y
          (TURRET_VISUAL_SCALE_Y) so the turret reads as a low wide dome
          like the reference; the outer group keeps the physics turret
          transform, so muzzle/aim math is untouched. */}
      <group ref={turretRef} position={[0, TURRET_GROUP_Y_OFFSET, TURRET_GROUP_Z_OFFSET]}>
       <group scale={[1, TURRET_VISUAL_SCALE_Y, 1]}>
        {/* Recoil pitch group: rotation.x tips the barrel up (droop kick
            on fire springs back with overshoot). Origin at the turret
            centre so the barrel pivots where it leaves the turret. */}
       <group ref={barrelRef}>
        {/* Domed cupola FIRST (#29953692 Lane 1): the reference turret is
            a smooth wide dome on a low base slab — dome radius 1.35x now
            dominates the shrunk 1.6x1.9 box (was 1.05x on a 1.95x2.3 slab,
            reading as an egg on a box in crops). Squash Y only on the
            mesh — geometry/material stay pooled, aim/muzzle math (outer
            barrel group) untouched. */}
        <mesh geometry={geos.turret} material={mats.turret} castShadow receiveShadow />
        <mesh geometry={geos.barrel} material={mats.barrel} castShadow />
        {/* hollow muzzle: inset black bore (#29953686) stays its own
            mesh (basic material, not the barrel paint) */}
        <mesh geometry={geos.bore} scale={barrelScale} material={mats.bore}
          position={[0, gunHeight, muzzleTip - MUZZLE_BORE_INSET]}
          rotation={[Math.PI / 2, 0, 0]}
        />
        <group ref={muzzleRef ?? undefined} position={[0, gunHeight, muzzleTip]} />
       </group>
       </group>
      </group>
      {props.children}
    </group>
    );
  },
);
TankModel.displayName = 'TankModel';
