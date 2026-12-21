// src/constants.ts
import * as THREE from 'three';
import { getChunkWalls, getChunksAround, type WallBox } from './lib/maze';
import { formatJoinDiagLines, type JoinDiag } from './lib/joinDiag';

export const SHOW_FPS_STATS = false; // drei Stats overlay — OFF in production (QA BUG-5); set true locally to profile
export const USE_ASPECT_RATIO_FOR_PAN = true; // NEW: Set to false to ignore aspect ratio for panning reach

// =====================================================================
// World Dimensions (NEW)
// =====================================================================
export const PHYSICS_GROUND_SIDE_LENGTH = 10000; // e.g., 10km
export const RAYCAST_PLANE_SIDE_LENGTH = 10000; // e.g., 10km, can be same or larger than physics

// Floor grid (InfiniteGridHelper sizes): maze CELLs are 6u wide
// (#29953731: 12->6 small-cell + WALL_EMIT_RATE scatter, src/lib/maze.ts; was 9->12), so the REAL
// cell edges must be the major lines (size2 = 6u) and the minor grid
// subdivides each cell into 4 tiles (size1 = 1.5u — keeping the ref
// diamond read at the shipped 720p overview; was 1.5u inside 6u cells). DISCRIMINATOR (#29953710, fresh ref-pose.png @HEAD vs
// arena-view.jpg floor crops): the reference NEVER had a micro-grid —
// its only lines are ~1.7u diamonds at tank-scale (~3.5 tiles per 6u
// cell, ~2.5px lines @2000px ref), while the #29953705 0.375u
// (16/cell) minor mesh rendered as a sub-pixel-aliasing veil
// (~4.5x the ref line density at matched tank scale, floor reads
// grey-hazy vs ref near-white (239,240,245)). The #29953705 premise
// ('ref ~0.13-0.17u tiles') was measured across frames of different
// tank scale and is retired. Fix: minor = 1.5u (4/cell, the old
// 4-tiles/cell step that #29953705 over-corrected) — ref diamond
// period ~1.7u at tank 1.6-2.2u; 1.5u tiles projects ~28px at the
// shipped 720p overview (~2.2px lines, fully resolved, no AA veil),
// majors stay on the 6u cell edges so the maze reads. The 0.5u <1px
// aliasing fear (#29953690) is moot (lines are multi-px now). Kept
// as literals here (not an import of CELL) so constants stays
// dependency-free; the unit test pins the 4-tiles-per-cell
// relationship against maze.CELL.
export const GRID_MINOR_SIZE = 0.75; // #29953741 Lane 1 QA @a324115 BUG-QA-A324-1: 1.5 (4/cell) still read as coarse graph lines vs ref fine diamonds (lower-right ref floor tile ~0.55u screen-projected); 0.75 = 8/cell keeps ~14px lanes @720p, majors on cell edges. Was 1.5 (#29953731).
export const GRID_MAJOR_SIZE = 6; // world units between major lines (= one maze cell; was 12u, #29953731)
export const GRID_COLOR = 0xb9c0c6; // #29953697 neutral-warm step (see SCENE_CLEAR_COLOR census): lum 0.749 (gap 0.198 vs ref fill 0.947, still >0.18 pinned) at B-R 13 vs #a7b4c2 lum 0.699 B-R 27
export const GRID_FADE_DISTANCE = 140; // shader fade-to-transparent range

// =====================================================================
// Tank Visual Dimensions
// =====================================================================
// ... (rest of your existing constants) ...
export const BODY_WIDTH = 1.62;
/** Road-wheel pitch: wheel discs sit at z = pitch*{-2,-1,0,1,2} over the
 *  2.2u tread run, so the family spans the pod (WHEEL_ZS derived).
 *  #29953686 Lane 1 (QA @e216088 P3: "5 road wheels merge at spawn zoom"):
 *  pitch 0.41 < wheel diameter 0.43, so adjacent pale discs OVERLAPPED
 *  into one continuous strip — no per-wheel silhouette could survive at
 *  overview zoom no matter the contrast. Pitch 0.41->0.44 (gap 0.01u
 *  between rims) + radius 0.215->0.205 (diameter 0.41 < pitch, charcoal
 *  gap visible between discs); family span ±2*0.44=±0.88 still inside
 *  ±TREAD_LENGTH/2=±1.1 (rim at 1.085 < pod end). Visual only — spin
 *  derives from radius, collider/hull untouched.
 *  #29953691 Lane 1 (TOP MISSION A side-by-side vs arena-view.jpg):
 *  pitch 0.44 + r0.205 still merged at spawn zoom — the reference
 *  wheels are LARGE pale discs (~35% of pod run each, charcoal gap
 *  ~15% of a pitch). Pitch 0.44->0.51 + radius 0.205->0.23 (gap
 *  0.05u, disc 0.46 vs pod height 0.62 = 74%) on a lengthened pod
 *  (TREAD_LENGTH 2.2->2.6, family rim 1.25 < 1.3 half-run). Visual
 *  only — collider keeps BODY_DEPTH, spin derives from radius. */
export const WHEEL_PITCH = 0.72; // #29953761 Lane 1 QA @cf72ae1 BUG-QA-19-3: corner step still subtle at 1.6x — pitch 0.68->0.72 keeps the corner-side charcoal gap (0.72-0.357-0.21=0.153u >=0.12 pin) at the new 1.7x corner radius and widens the middle gap to 0.30u; loop lengthens 3.83->4.03u (corner centre ±1.44, collider keeps BODY_DEPTH). Prior: #29953757 Lane 1 QA @755e6ec BUG-QA-755-1: pitch 0.60 left the corner-disc->adjacent-middle charcoal gap at only pitch-cornerR-middleR = 0.064u (vs 0.18u middle-to-middle), so the big corners + neighbouring middles merged into one pale scalloped strip at spawn zoom ('corner discs not visibly taller') even with the grey discs (be014f6). 0.60->0.68 restores the corner-side gap to 0.145u ≈ the 0.16u middle separation that reads (loop lengthens 3.49->3.81u, corner centre ±1.36 — the band already protruded 0.50u past the hull half-depth at 0.60 and now reads proportionally; collider keeps BODY_DEPTH). WHEEL_ZS/loop/spin all derive. Prior: 0.56->0.60 (#29953738). // #29953736: 0.51->0.56 — middle-disc gap pitch-r*2 0.11->0.16u so the three middles separate inside the loop at overview zoom (corner discs at ±2*pitch now clear the middles by 0.24u); loop lengthens 2.56->2.76u (TREAD_LENGTH derives). Visual only.
export const BODY_HEIGHT = 0.68; // chunkier hull (#29953680 reference remodel; collider half-height derives)
export const BODY_DEPTH = 2.05;
export const BODY_EDGE_RADIUS = 0.32; // #29953751 Lane 1 QA @aab7d77 BUG-QA-AAB-5: hull read 'boxy slab' vs ref chunky toy — fillet 0.27->0.32 (0.47x half-height 0.34, still capped by RoundedBoxGeometry radius<=min/2). Visual only. Was 0.27 (#29953680)
export const BODY_SMOOTHNESS = 4;
/** Saturated toy-blue local-player hull colour — single source for
 *  Tank/TankModel defaults and the HUD HP bar (was a dead export while
 *  all three hardcoded '#5dade2'; #29953622 Lane 1). Deepened
 *  #1e88e5 -> #0b6fd4 (#29953673 Lane 1, TOP MISSION A): under the
 *  pale studio rig the old value washed out to sky-blue at overview
 *  zoom, far paler than the reference tank's saturated blue.
 *  #29953680 Lane 1 (TOP MISSION A, pixel-measured): sampled blues
 *  median RGB (141,203,239) in ours vs (69,136,193) in arena-view.jpg
 *  — the wash is white specular/env light (metalness + hot ambient),
 *  so hex deepens to #0d5cb8 AND hull/turret metalness goes to 0 with
 *  roughness up (matte toy paint); the rig softens to match. */
export const TANK_HULL_COLOR = '#0e62c4'; // #29953713 Lane 1 census @HEAD 1f232db: ref (64,134,200) vs ours (60,115,196) — green-step to #0a4f96. #29953737 Lane 1 QA @bca4052 residual: spawn frame still read 'navy slab, thin stick barrel' vs the reference saturated medium-blue tank — albedo raised again to the measured ref saturation (#0e62c4: R14 G98 B196; under the <1.0 studio rig this lands mid-blue, not navy) and kept single-sourced (PLAYER_COLORS[0]/MINIMAP_PLAYER_DOT_COLOR derive this literal). Was #0a4f96. #29953738 Lane 1: albedo KEPT — the navy read is the flank (unlit side faces the camera at spawn: sun opposite) starved of fill, fixed below via HEMISPHERE/HULL_ENVMAP, not another hex step (the #29953737 hex step alone did not move the spawn frame).

export const TURRET_RADIUS = 0.5;
export const TURRET_HEIGHT = 0.55;

// --- Barrel Changes ---
/** Barrel paint (#29953701 Lane 1, TOP MISSION A.1 same-pose correction):
 *  pixel census of the reference cannon shaft (arena-view.jpg tank crop
 *  x855-960/y545-585, lum<150 px) gives median (46,98,166) — SHADED HULL
 *  BLUE, not charcoal. The #29953680 '#22262d' charcoal read came from
 *  mis-aimed crops (the dark pixels sampled were the tread pods). So the
 *  barrel tube, muzzle rim lip and roof hatch are painted from the
 *  tank's own hull `color` in TankModel (local blue, orange/green
 *  dummies alike) — exactly like the mantlet collar already is — and only
 *  the muzzle bore disc stays near-black, reading as the hollow hole.
 *  These constants stay exported for compat but TankModel no longer
 *  consumes the charcoal values; BARREL_* paint pins below guard the
 *  retired colours so a silent revert re-charcoals the cannon.
 *  (Was: charcoal like the reference cannon (#29953680).) */
export const BARREL_COLOR = '#22262d'; // RETIRED charcoal (#29953701: ref shaft median (46,98,166) is hull blue; TankModel paints barrel/rim/hatch from the tank colour)
/** Near-black hollow muzzle bore (#29953686 Lane 1): the bore disc
 *  must read as a HOLE against the (now hull-blue) barrel — pure black
 *  against blue reads at overview zoom where black-on-charcoal did not.
 *  (Was: read against the #22262d charcoal barrel.) */
/** Near-black hollow muzzle bore (#29953686 Lane 1): the bore disc
 *  must read as a HOLE against the charcoal barrel (#22262d, lum ~0.03)
 *  — #0b0d10 (lum ~0.005) was a 0.025 gap, invisible at spawn zoom
 *  (QA @e216088 P3). Pure black widens the gap only marginally; the
 *  legible cue is a pale muzzle RIM ring around the bore (see
 *  MUZZLE_RIM_* below): reference barrels end in a lighter steel lip. */
export const MUZZLE_BORE_COLOR = '#000000';
/** Pale steel muzzle rim ring (#29953686): a short wider cylinder lip at
 *  the barrel tip framing the black bore — the tip then reads as
 *  rim+hole (reference hollow-muzzle read) instead of a flat charcoal
 *  cut at overview zoom. Radius factor >1 sits proud of the barrel;
 *  thickness is the lip length along the barrel axis. Visual only,
 *  no shadow cast (sub-mm tip detail, same policy as wheels). */
export const MUZZLE_RIM_COLOR = '#c8cfd8'; // RETIRED pale-steel lip (#29953701: ref tip is hull blue around the black bore — TankModel paints the rim from the tank colour; was #c8cfd8 vs charcoal barrel)
// vs BARREL_RADIUS (not the tip): the barrel tip itself is
// BARREL_END_RADIUS_FACTOR (1.25) x BARREL_RADIUS, so the rim factor
// must clear that — 1.38 sits ~0.03u proud of the tip flare.
export const MUZZLE_RIM_RADIUS_FACTOR = 1.38;
export const MUZZLE_RIM_THICKNESS = 0.06;
export const MUZZLE_RIM_SEGMENTS = 16;
/** Short thick PALALLEL barrel (#29953692 Lane 1): ref cannon is a
 *  near-parallel charcoal tube, only slightly thicker at the rim —
 *  the 1.25x end taper read as a flared rocket cone in crops. Radius
 *  0.215->0.2, length 0.56->0.5, end factor 1.25->1.0 (BARREL_Z_OFFSET
 *  derives). MUZZLE_RIM (1.38x = 0.276r) still clears the straight
 *  0.2r tip by 0.076u — the pale lip frames the same bore. Visual
 *  only — muzzle world pos moves with the mesh, shell spawn math separate.
 *  Short thick barrel (#29953673 Lane 1, TOP MISSION A): the reference
 *  cannon is a stubby fat tube barely longer than the turret is deep;
 *  ours read as a long thin stick at overview zoom. Radius 0.16->0.19,
 *  length 0.78->0.62 (BARREL_Z_OFFSET derives from both). Visual only —
 *  muzzle world pos moves with the mesh, shell spawn math is separate. */
export const BARREL_RADIUS = 0.29; // #29953744 Lane 1 QA @b1c3194 BUG-QA-B1C-1 residual: r0.25/L1.05 still read 'barrel invisible in spawn pose' in the fps-probe crop — the same-blue tube (r0.25) crossing the same-blue hull flank has no silhouette edge, so only its run past the hull nose showed, as a thin stick. Radius 0.25->0.29 (dia 0.50x dome diam, ref cannon is a SHORT THICK tube) so the shaft reads against hull AND floor alike. Was 0.25 (#29953741).
export const BARREL_LENGTH = 1.32; // #29953751 Lane 1 QA @aab7d77 BUG-QA-AAB-5: at spawn the tip barely cleared the hull nose (turret group z-0.2 + run) so rim/bore never read — lengthen 1.18->1.32 at same r0.29 (L/r 4.55, tip 0.14u further past dome/hull nose; embed 0.24 keeps rear inside slab, BARREL_Z_OFFSET+tip derive). Visual only, muzzle-world math untouched. Was 1.18 (#29953744).
export const BARREL_EMBED_DEPTH = 0.24; // #29953744: 0.1->0.24 — with L1.18 the rear stays embedded in the 1.0-deep turret slab (rear at face-embed+... rear z = -(TURRET_RADIUS-embed) = -0.26, inside slab half-depth 0.50) while the exposed run holds at 0.94u; embed 0.1 would push the tip 0.14u further (run 0.83x dome, stick read returns).
/** Barrel mantlet collar (#29953699 Lane 1, TOP MISSION A.1 measured):
 *  the ref tank's cannon exits a blue raised collar on the cupola face;
 *  ours pinched straight out of the dome (read as a stub stuck on).
 *  Short hull-coloured cylinder at the barrel root, axis along the
 *  barrel — radius > barrel so it reads as a collar ring, length spans
 *  the dome-face exit. Visual only; no shadow cast (sub-mm root detail,
 *  same policy as wheels). */
export const MANTLET_RADIUS = 0.38; // #29953744 scaled with r0.29 barrel (1.31x, the historical collar step); was 0.34 for r0.25 (1.36x)
// (was 0.34 #29953738 for r0.26; 0.31 #29953737 for r0.23) // #29953702: scaled with stub barrel (1.37x r0.19); was 0.19 for the r0.13 tube, would be swallowed by it
// Barrel-axis/dome-sphere intersection (#29953700): collar centre sits
// ON the dome face where the barrel axis (y=BARREL_Y_OFFSET, x=0,
// inner-squash frame) exits the squashed dome ellipsoid
// (x^2+z^2)/domeR^2 + ((y-domeY)/squash)^2/domeR^2 = 1, pushed
// half-length proud so the rear half embeds in the dome and the
// front half rings the exposed tube. The old face offset
// -(0.5+L/2-0.06)=-0.52 lay INSIDE domeR 0.65 — the collar never
// rendered. Derived, no restated literal.
export const MANTLET_LENGTH = 0.18;
// MANTLET_Z_OFFSET derives from the dome/barrel constants declared
// further below (TDZ) — see its definition next to TURRET_DOME_*.
export const MANTLET_SEGMENTS = 16;
export const BARREL_Z_OFFSET = -(TURRET_RADIUS + BARREL_LENGTH / 2 - BARREL_EMBED_DEPTH);

// --- Wheel Dimensions (New) ---
/** Smaller road wheels (#29953673 Lane 1, TOP MISSION A): reference
 *  wheels are small pale discs tucked inside the charcoal pod (rim
 *  well inside the pod outline); at 0.24r ours bulged past the pod
 *  silhouette and read as rollers. 0.24->0.19 (≈40% of the 0.52u pod
 *  height — rim stays inside the pod face). WHEEL_Y_OFFSET /
 *  WHEEL_HUB_RADIUS / WHEEL_SPIN_PER_SPEED all derive from this. */
export const WHEEL_RADIUS = 0.21; // #29953751 Lane 1 QA @aab7d77 BUG-QA-AAB-5: #29953747's r0.24 middles at factor 1.35 (corner r0.324) read as EQUAL pale discs — QA: 'corner wheels not visibly taller'. Shrink middles 0.24->0.21 (0.42u = 39% of loop, still >=0.20 legibility floor) and raise FACTOR 1.35->1.55 below: corner r grows to 0.3255 (loop dims ~preserved: TREAD_HEIGHT 1.088->1.091), corner/middle step back to the human 1.4-1.7 band (was collapsed by #29953747's dot fix). Pitch gap 0.18u keeps charcoal separation. Was 0.24 (#29953747).
// #29953689 Lane 1 (QA @e7a5561 P3 residual + side-by-side vs arena-view.jpg):
// the discs merged into the charcoal pod even after the pitch split —
// thickness 0.17 centred on TREAD_CENTER_INSET put the outer face FLUSH
// with the pod face (0.17/2=0.085 proud of tread centre vs pod half 0.20-
// inset… face inset 0.115u from the pod face), hub only 0.04 proud, and
// metalness 0.3 made the pale disc read mid-grey under the studio rig.
// 0.23 thickness + 0.06 hub protrusion puts the disc face ~flush-proud of
// the pod face while the rim stays inside the pod silhouette (radius
// unchanged); matte (metalness 0) keeps the pale read at overview zoom.
// #29953691: 0.23->0.26 (poke 0.13u) — the bigger #29953691 discs need
// the face further proud of the charcoal pod to read at spawn zoom.
// Geometry is pooled by full params, so the thicker disc is one new
// process-lifetime entry per param set, zero per-frame allocation.
export const WHEEL_THICKNESS = 0.64; // #29953741: 0.56->0.64 — disc face 0.04->0.08u proud of the 0.48 band face (QA @a324115 'white track panels, illegible circles': 0.04u poke read flush at spawn zoom). Visual only (spin derives from radius, collider untouched).
// 5 wheels per side; z positions are ±2×/±1×/0 of the 0.41u pitch
// (the old unused spacing export was deleted — the array is the
// geometry source TankModel consumes, #29953622 Lane 1).
// #29953728 Lane 1 (human directive 2026-12-15 ~13:45 CET — continuous
// track loop + taller corner wheels, the #1 visual slice): reshape the
// running gear to match arena-view.jpg IN KIND rather than recolouring
// the old flat pod. The loop's arc centres are the two END wheel
// centres (±2·pitch, unchanged positions), so the band wraps those
// wheels exactly: corner radius = the corner disc radius + band
// width, bottom run tangent to the wheel bottoms. Corner discs grow
// to WHEEL_CORNER_RADIUS_FACTOR (1.6) × the middle road-wheel radius +
// shrink the middles slightly (0.23 -> 0.20) so the corner/middle
// height step reads at spawn zoom while the SMALLER hub/pale faces
// stay inside the band. Wheel-centre height is re-derived from the
// CORNER radius so the tall ends sit tangent to the ground line and
// the middles hang inside the loop (bottoms above ground, band below
// them — the reference read). Visual only: collider (BODY_DEPTH/
// BODY_WIDTH pads in Tank.tsx), muzzle math and wire are untouched;
// per-wheel spin divides track speed by each wheel's own radius.
export const WHEEL_ZS = [-2 * WHEEL_PITCH, -WHEEL_PITCH, 0, WHEEL_PITCH, 2 * WHEEL_PITCH];
export const WHEEL_CORNER_RADIUS_FACTOR = 1.7; // #29953761 Lane 1 QA @cf72ae1 BUG-QA-19-3: corner step still subtle at 100% zoom at 1.6x (Δr 0.126u) — 1.6->1.7 top of the human 1.4-1.7 band (corner r0.357, Δr 0.147u); pitch 0.68->0.72 preserves the corner gap 0.153u. Was 1.6 (#29953759). // #29953759 Lane 1 QA @9638425 BUG-QA-963-3: 1.55 step still unreadable at 100% spawn zoom (corner r0.3255 vs middle r0.21, Δr 0.1155u ≈ 11px) — 1.55->1.6 (corner r0.336, Δr 0.126u) + the human 1.4-1.7 band top half; corner gap 0.68-0.336-0.21=0.134u still >=0.12 pin; loop/TREAD derive. Was 1.55 (#29953751). // #29953751: restored into the human 1.4-1.7x band via middles r0.21 (corner r0.3255, loop geometry ~preserved; QA @aab7d77: corners must read visibly taller). Was 1.35 (#29953747). Visual only.
export const WHEEL_CORNER_RADIUS = WHEEL_RADIUS * WHEEL_CORNER_RADIUS_FACTOR;
// 0.22u (was 0.11): at overview zoom the loop must read as a continuous
// charcoal BAND first (human directive 2026-12-15) — 0.11u rendered as
// a hairline rim the pale wheels visually broke through.
export const TRACK_BAND_WIDTH = 0.22; // radial charcoal band around the corner wheels (loop outer radius = cornerR + this)
export const TREAD_LENGTH = 2 * (2 * WHEEL_PITCH + WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH); // loop outer run (geometry source; was 2.6 pod box + 0.03 margin)
export const TREAD_HEIGHT = 2 * (WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH); // loop outer height (band top..bottom) — matches the stadium ring
export const WHEEL_Y_OFFSET = -(BODY_HEIGHT / 2) + WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH; // wheel-centre line: band bottom run tangent to the ground line (was mid-radius*0.8 — band floated ~0.17u)
export const WHEEL_X_OFFSET = BODY_WIDTH / 2; // Position wheels at the edge of the body width
export const TRACK_BAND_THICKNESS = 0.48; // band extrusion along tank-X (#29953728 widened from the 0.4 pod: the loop must read as a solid band proud of the hull side at spawn zoom)
export const TREAD_THICKNESS = TRACK_BAND_THICKNESS; // legacy name kept for tread-mark/track-width derivations (same centreline)
export const TREAD_CENTER_INSET = 0.04; // tread/wheel centre sits this far in from the hull-half edge
// Road-wheel legibility (QA P3 @0c27431: "charcoal treads read as solid
// slab — 5 wheels not discernible at gameplay zoom"). In the reference
// the wheels are PALE discs with a dark hub on the charcoal tread slab;
// ours were #454b54 on #2b2f36 (~1.5:1) so they vanished at the pulled-
// back 45° overview. Pale wheel + dark protruding hub restores the
// reference read while the tread slab stays charcoal (contrast pinned
// by unit test). Hub thickness > wheel thickness so the cap protrudes
// past the wheel's outer face and stays visible head-on (45° view).
/** Shadow-caster policy for the negligible sub-meshes (TankModel;
 *  TOP MISSION B tail, #29953668 Lane 1): the 10 pale wheel discs +
 *  10 hub caps per tank sit INSIDE the charcoal tread pods, so their
 *  shadow-map contribution is fully occluded by the pod casters —
 *  yet each one was a castShadow caster, i.e. 20 extra low-value
 *  casters/tank re-rendered into the 2048px sun shadow map every
 *  frame (local + every remote + dummies). They must NOT cast.
 *  Primary casters (hull, tread pods, turret, barrel, instanced
 *  walls) keep castShadow=true: the reference's soft directional
 *  contact shadows around hull+pods are unchanged. Pure; unit-tested
 *  against the live TankModel source. */
export const WHEEL_OR_HUB_CASTS_SHADOW = false;
export const TREAD_COLOR = '#2b2f36';
export const WHEEL_COLOR = '#9aa3ab'; // #29953755 Lane 1 QA @9e8ec89 BUG-QA-9E8-2: ref road wheels are MID-GREY discs (grey rim + dark hub), but #e8ecf0 near-white discs on the charcoal panel merge at spawn zoom into one white strip ('pale side panels / equal discs', latest-9e8ec89 crop) — middles vs corners inseparable. Mid-grey keeps >0.35 lum gap to BOTH tread (#2b2f36) and hub while reading as discrete discs. Was '#e8ecf0' (#29953689). Visual only.
export const WHEEL_HUB_COLOR = '#3a4048';
export const WHEEL_HUB_RADIUS = WHEEL_RADIUS * 0.46; // #29953755: hub 0.38r->0.46r (hub 0.0966 + bolt 0.05 = 0.1466 < offset 0.1512 strict pin holds; rim side 0.2012 < 0.21). Was 0.38 (#29953689 smaller-cap step that read as tiny dots).
export const WHEEL_HUB_PROTRUSION = 0.06; // hub cap stands this proud of the wheel disc face (#29953689; was 0.04)
export const WHEEL_HUB_THICKNESS = WHEEL_THICKNESS + WHEEL_HUB_PROTRUSION;
// One dark bolt dot on each pale disc face, off-centre inside the hub
// ring: the disc+hub cylinders are rotationally symmetric, so ground-
// speed spin (Tank/RemoteTanks write rotation.x every frame) was
// literally invisible on a moving tank. The dot sits in the SAME spin
// group (TankModel), offset along local Y (the group's rotation axis
// frame) so spin orbits it; it also breaks the per-wheel merge at a
// glance — five dotted pale discs vs one dark pod slab. Basic material
// (unlit dark) so the dot reads at any sun angle; pooled like the bore.
export const WHEEL_BOLT_COLOR = '#2b2f36'; // = TREAD_COLOR family (dark dot on pale disc)
export const WHEEL_BOLT_RADIUS = 0.05; // #29953744: 0.045->0.05 scaled back up with middles r0.20 (hub 0.076 + bolt 0.05 = 0.126 < offset 0.136 ✓, offset+bolt 0.186 < rim 0.20 ✓; corner bolt containment looser still). Was 0.045 (#29953741, sized for r0.16 middles).
export const WHEEL_BOLT_THICKNESS = 0.02;
export const WHEEL_BOLT_SEGMENTS = 10;
/** Radial offset of the bolt dot from the wheel centre (world units):
 *  outside the hub cap (0.38r) but inside the rim (r) — pinned by unit
 *  test so the dot can never hide under the hub or fall off the disc.
 *  Corner wheels get a PROPORTIONAL bolt (factor below) so the dot
 *  scales with the disc instead of hugging the big hub. */
export const WHEEL_BOLT_OFFSET = WHEEL_RADIUS * 0.72; // #29953755: 0.68->0.72 clears the 0.46r hub (offset 0.1512 > hub 0.0966 + bolt 0.05 = 0.1466; +bolt 0.2012 < rim 0.21). Was 0.68.
/** Corner-wheel cousins (#29953728): hub/bolt scale with the corner disc
 *  radius so the tall end wheels carry the same pale-rim / dark-hub /
 *  orbiting-bolt read as the middles. Hub thickness matches the middles
 *  (same proud poke past the band face; WHEEL_THICKNESS field above). */
export const WHEEL_CORNER_HUB_RADIUS = WHEEL_CORNER_RADIUS * 0.46; // #29953755 scales with the 0.46r hub step. Was 0.38.
export const WHEEL_CORNER_BOLT_OFFSET = WHEEL_CORNER_RADIUS * 0.72; // #29953755 scales with the 0.72r bolt-offset step. Was 0.68.
/** Backing panel inside the loop (#29953728): a thin solid stadium at
 *  inset radius (cornerR − 0.02) filling the band's interior behind the
 *  wheels, so gaps between discs read deep charcoal like the reference
 *  instead of see-through-to-hull. Inset below the corner rim keeps
 *  the band's inner edge proud. */
export const TRACK_PANEL_INSET = 0.02;
export const TRACK_PANEL_RADIUS = WHEEL_CORNER_RADIUS + TRACK_BAND_WIDTH - TRACK_PANEL_INSET; // fills the ring interior to just inside the band's inner edge (#29953728 review: panel at cornerR-0.02 left the inner band rim exposed as a second dark ledge)
export const TRACK_PANEL_THICKNESS = 0.18; // inboard-recessed backing (band 0.48): panel face sits 0.15u inboard of the band face (#29953736: (0.48-0.18)/2=0.15) so the charcoal interior reads RECESSED behind the proud pale discs — the reference depth read, not a flush slab
export const TRACK_CURVE_SEGMENTS = 12; // stadium arc resolution (pooled once per param set)
// PLAYER_COLORS[0] is the hull colour GameScene actually paints for
// the local player (TankModel default TANK_HULL_COLOR only covers the
// no-prop path) — the two must stay identical inside the family.
// #29953673 Lane 1: #1e88e5 -> #0b6fd4 (see TANK_HULL_COLOR).
export const PLAYER_COLORS = ['#0e62c4', '#e67e22', '#27ae60', '#8e44ad', '#e74c3c', '#2bb3a3']; // [0] = TANK_HULL_COLOR (#29953680; #29953737 saturated-ref step toward ref (64,134,200))

// --- Combat ---
export const MAX_HP = 100;
// Kinematic remote tanks sit at the same body-center height as a spawned
// physics tank (RigidBody position y = 0.5).
export const TANK_GROUND_Y = 0.5;
/** Shared amber accent: in-flight shell body + HUD reload bar + the
 *  net-status 'connecting' dot (was three private '#f5c542' literals —
 *  single-sourced #29953623 Lane 1, same class as TANK_HULL_COLOR). */
export const AMBER_COLOR = '#f5c542';
export const SHELL_COLOR = AMBER_COLOR;
export const SHELL_EMISSIVE_COLOR = '#f39c12';
/** HUD semantic status colours (single-sourced #29953624 Lane 1 — the
 *  last private literals in Hud.tsx, same drift class as AMBER_COLOR):
 *  HP-low bar + net-error dot share the burst-tank red; online dot is
 *  the ok-green; the error TEXT is a darker red for legibility on the
 *  pill. Byte-identical to the retired literals (zero visual change). */
export const STATUS_ERROR_COLOR = '#e74c3c';
export const STATUS_OK_COLOR = '#2ecc71';
export const STATUS_ERROR_TEXT_COLOR = '#c0392b';
/** Last private hex literals in Lane-1 components, single-sourced
 *  (#29953636 Lane 1, continuation of #29953622-24): the arena clear
 *  colour (was restated as Canvas style background AND gl clear colour
 *  in GameScene — the two must never drift or the page shows a white
 *  flash frame around a differently-tinted canvas), the Hud pill ink +
 *  HP/reload bar tracks + hint-pill text, the floating-stick label ink
 *  (deliberately same hex as NAME_TAG_TEXT_COLOR, kept independent so
 *  either can restyle), and the FIRE button text. Byte-identical to
 *  the retired literals (zero visual change). */
export const SCENE_CLEAR_COLOR = '#eef1f4'; // #29953697: ref floor fill median (238,240,245) lum 0.94 — pure white clipped 42% of pixels at 255 and flattened tile shading
export const HUD_PILL_TEXT_COLOR = '#2b3440';
export const HUD_HP_TRACK_COLOR = '#e4e8ee';
export const HUD_RELOAD_TRACK_COLOR = '#eef1f5';
export const HUD_HINT_TEXT_COLOR = '#7a8494';
export const TOUCH_STICK_LABEL_COLOR = '#5a6575';
export const FIRE_BUTTON_TEXT_COLOR = '#fff';
/** Translucent white/grey chrome rgba() literals, single-sourced
 *  (#29953638 Lane 1 — the rgba twin of the hex audits #29953622-24/36:
 *  the hex greps never matched these, so Hud pills, the floating
 *  sticks/FIRE, and the radar each restated their own whites/shadows
 *  and a chrome restyle would drift per-component). Byte-identical to
 *  the retired inline literals (zero visual change). Deliberately
 *  independent even where the rgb matches another constant (knob
 *  fill vs MINIMAP_HEADING_COLOR share rgb 93,173,226 at different
 *  alphas) so either can restyle alone. */
export const HUD_PILL_BACKGROUND_COLOR = 'rgba(255,255,255,0.88)';
export const HUD_PILL_BORDER_COLOR = 'rgba(180,188,198,0.7)';
export const HUD_PILL_BOX_SHADOW = '0 3px 12px rgba(60,70,90,0.14)';
export const HUD_HINT_BACKGROUND_COLOR = 'rgba(255,255,255,0.65)';
export const TOUCH_STICK_BACKGROUND_ACTIVE_COLOR = 'rgba(255,255,255,0.45)';
export const TOUCH_STICK_BACKGROUND_IDLE_COLOR = 'rgba(255,255,255,0.28)';
export const TOUCH_STICK_BORDER_COLOR = 'rgba(140,150,165,0.55)';
export const TOUCH_STICK_BOX_SHADOW = '0 4px 16px rgba(60,70,90,0.18)';
export const TOUCH_STICK_KNOB_BACKGROUND_COLOR = 'rgba(93,173,226,0.85)';
export const TOUCH_STICK_KNOB_BORDER_COLOR = 'rgba(70,130,180,0.7)';
export const TOUCH_STICK_LABEL_TEXT_SHADOW = '0 1px 0 rgba(255,255,255,0.7)';
export const FIRE_BUTTON_BACKGROUND_COLOR = 'rgba(231,76,60,0.88)';
export const FIRE_BUTTON_BORDER_COLOR = 'rgba(255,255,255,0.75)';
export const FIRE_BUTTON_BOX_SHADOW = '0 4px 16px rgba(160,40,30,0.35)';
export const MINIMAP_BLIP_STROKE_COLOR = 'rgba(255,255,255,0.9)';
export const MINIMAP_BOX_SHADOW = '0 4px 14px rgba(60,70,90,0.25)';
/** CSS-file colours single-sourced (#29953639 Lane 1 — the last surface
 *  every hex/rgba audit missed: the three stylesheets. The Vite-template
 *  accent #646cff/#535bf2 was restated in HomeScreen.css (focus ring +
 *  Start button) AND index.css (links + generic button hover) — a
 *  restyle in one file silently drifted the rest. CSS cannot import TS,
 *  so these are published byte-identical as `:root` vars in index.css
 *  (loaded before every component stylesheet) and the unit test pins
 *  var↔constant equality + zero remaining literals in any .css file.
 *  Entry-screen greys/shadows + the generic-button ink follow the same
 *  pattern. Zero visual change. */
export const ACCENT_COLOR = '#646cff';
export const ACCENT_HOVER_COLOR = '#535bf2';
export const ACCENT_FOCUS_RING_COLOR = 'rgba(100, 108, 255, 0.3)';
export const ENTRY_BACKGROUND_COLOR = '#f0f0f0';
export const ENTRY_BOX_SHADOW = '0 4px 15px rgba(0, 0, 0, 0.1)';
export const ENTRY_TITLE_COLOR = '#333';
export const ENTRY_TEXT_COLOR = '#555';
export const ENTRY_INPUT_BORDER_COLOR = '#ccc';
export const GENERIC_BUTTON_BACKGROUND_COLOR = '#1a1a1a';
export const GENERIC_BUTTON_TEXT_COLOR = 'rgba(255, 255, 255, 0.87)';
export const SHELL_DAMAGE = 34;
export const SHELL_SPEED = 32;
export const SHELL_LIFE = 2.2;
export const FIRE_COOLDOWN = 0.38;

/** Reload-bar cadence (#29953661 Lane 1, TOP MISSION B churn): the bar
 *  used to be driven by `setCooldownUi` from the rAF `FrameDriver` every
 *  frame while cooling — one full React tree re-render per frame (Tank,
 *  Maze, Hud…) for 0.38s after every shot. Now GameScene stamps
 *  `cooldownEndsAtSeconds` ONCE at fire (state commits once per shot,
 *  like `shells`), and Hud ticks its OWN reload bar on this grid.
 *  50 ms = 20 Hz: the READY/RELOADING label threshold is <=0.02s, and
 *  at 0.38s cooldown a 50 ms step leaves <=1 step of lag. */
export const COOLDOWN_UI_STEP_MS = 50;

/** Seconds of cooldown left at `now` for a shot that ends at `endsAt`
 *  (performance-clock seconds, same domain as nowSeconds). Pure.
 *  Invalid input fails closed to READY (0): a poisoned stamp/now must
 *  never wedge the bar on RELOADING forever — the authoritative gate
 *  stays `cooldownRef` in GameScene (a remaining-seconds counter), so
 *  this is display-only. +Infinity endsAt -> 0 too (never wedge). */
export function cooldownLeftAt(endsAtSeconds: number, nowSec: number, duration: number = FIRE_COOLDOWN): number {
  if (!Number.isFinite(endsAtSeconds) || !Number.isFinite(nowSec)) return 0;
  const left = endsAtSeconds - nowSec;
  if (left <= 0) return 0;
  const cap = Number.isFinite(duration) && duration > 0 ? duration : FIRE_COOLDOWN;
  return Math.min(left, cap);
}

/** Reload fraction 0..1 (0 = just fired, 1 = ready). Pure; invalid
 *  cooldown -> 1 (ready) so the bar can never stick empty-on-fire. */
export function reloadFraction(endsAtSeconds: number, nowSec: number, duration: number = FIRE_COOLDOWN): number {
  const cap = Number.isFinite(duration) && duration > 0 ? duration : FIRE_COOLDOWN;
  const left = cooldownLeftAt(endsAtSeconds, nowSec, cap);
  if (!(cap > 0)) return 1;
  return Math.max(0, Math.min(1, 1 - left / cap));
}

/** ms until the reload bar next needs a repaint, on the COOLDOWN_UI_STEP_MS
 *  grid anchored to `endsAt` (so steps are stable across re-renders).
 *  <=0 when ready (Hud stops its timer). Invalid -> 0. */
export function cooldownNextWakeMs(endsAtSeconds: number, nowSec: number, duration: number = FIRE_COOLDOWN): number {
  const cap = Number.isFinite(duration) && duration > 0 ? duration : FIRE_COOLDOWN;
  const left = cooldownLeftAt(endsAtSeconds, nowSec, cap);
  if (left <= 0) return 0;
  const sinceFire = cap - left;
  const ageMs = sinceFire * 1000;
  const next = (Math.floor(ageMs / COOLDOWN_UI_STEP_MS) + 1) * COOLDOWN_UI_STEP_MS - ageMs;
  return Number.isFinite(next) && next > 0 ? next : COOLDOWN_UI_STEP_MS;
}
export const RESPAWN_DELAY = 2.5;

// Impact bursts (Effects.ImpactBurst): a flash that EXPANDS + fades over
// IMPACT_BURST_LIFE, then is pruned. Previously bursts were pushed into a
// ref-capped array and never removed — every wall/tank hit left a permanent
// orange/red sphere+ring littering the arena (and the wall-hit colour
// #d9dde2 on a #d9dde2 wall was invisible to boot).
export const IMPACT_BURST_LIFE_SECONDS = 0.45;
export const IMPACT_BURST_MAX = 16;
/** Impact colours live here (not in Shells.tsx) so unit tests assert the
 *  REAL values the renderer uses — the #29953561 test asserted only lifetimes
 *  while claiming wall bursts were amber (QA BUG-14 false-confidence note).
 *  Wall amber #f5a623 reads on the grey walls; tank red #e74c3c on hulls. */
export const BURST_WALL_COLOR = '#f5a623';
export const BURST_TANK_COLOR = '#e74c3c';
export const BURST_DEFAULT_COLOR = '#ffb347';

// Material / geometry tuning single-source (#29953642 Lane 1): the studio
// materials (metalness/roughness), impact-burst + shell geometry, and the
// load-bearing SHELL_HIT_RADIUS swept-hit test radius used to be private
// literals restated in Effects/Shells/TankModel/RoundedWall — a restyle of
// the tank or a hit-feel tweak drifted per component. Byte-identical.
export const IMPACT_SPHERE_BASE_OPACITY = 0.85;
export const IMPACT_RING_BASE_OPACITY = 0.65;
export const IMPACT_SPHERE_RADIUS = 0.28;
export const IMPACT_SPHERE_WIDTH_SEGMENTS = 16;
export const IMPACT_SPHERE_HEIGHT_SEGMENTS = 12;
export const IMPACT_RING_INNER_RADIUS = 0.3;
export const IMPACT_RING_OUTER_RADIUS = 0.55;
export const IMPACT_RING_SEGMENTS = 24;
export const IMPACT_SPHERE_MIN_SCALE = 0.001;
export const SHELL_HIT_RADIUS = 1.35; // swept segmentPointT radius vs tank centres
export const SHELL_RADIUS = 0.16;
export const SHELL_SPHERE_WIDTH_SEGMENTS = 14;
export const SHELL_SPHERE_HEIGHT_SEGMENTS = 10;
export const SHELL_EMISSIVE_INTENSITY = 0.7;
export const SHELL_ROUGHNESS = 0.4;
export const WALL_METALNESS = 0.05;
export const WALL_ROUGHNESS = 0.85;
/** RoomEnvironment IBL intensity for the wall material (#29953697 Lane 1,
 *  TOP MISSION A.2 measured): the hull got this guard (#29953688) but walls
 *  never did — their material ran at envMapIntensity 1.0 on the pale
 *  #bfc7d5 albedo under the 1.6 sun + 0.22 hemisphere + 0.12 ambient, so
 *  sunlit tops/flanks clipped to 254-255 (58-60% of neutral pixels in the
 *  juice-idle wall regions) while the reference tops sit ~240 with flanks
 *  spread 200-235. 0.12 (the hull value) leaves the sun/hemi modelling the
 *  faces; paired with the albedo step below so tops land <250 and flanks
 *  keep reference separation from the floor. Visual only. */
export const WALL_ENVMAP_INTENSITY = 0.12;
/** @deprecated #29953670: uniform RoundedBox walls retired (flat-top slabs); kept for any legacy guard. */
export const WALL_SMOOTHNESS = 2;
export const HULL_METALNESS = 0; // matte toy paint — metalness washed the blue to sky (#29953680)
export const HULL_ROUGHNESS = 0.6;
/** Scene env still adds IBL specular on metalness-0 paint (roughness 0.6 ≈ 40% env) —
 *  kills saturation (ref q1 lum 68 vs ours 68 only in shade; lit faces 146 vs ref 161
 *  in grey-blue cast). 0.35 keeps studio softness, restores the #0d5cb8 read (#29953682).
 *  #29953688 measured lit-face median RGB ours (105,166,231) vs reference (63,135,205)
 *  at headline proportions — red channel ~1.7x = white env wash, not hex. 0.12 keeps a
 *  hint of studio sheen while the saturated #0d5cb8 read survives the sun. */
export const HULL_ENVMAP_INTENSITY = 0.22; // #29953738: 0.12->0.22 — restores flank fill (the camera-facing hull sides are unlit at spawn and read navy); matte hull keeps saturation, tops stay <250 verified in the spawn shot. Was 0.12 (wash guard #29953688, overcorrected for flanks).
export const TREAD_METALNESS = 0.1;
export const TREAD_ROUGHNESS = 0.9;
export const TREAD_EDGE_RADIUS = 0.16;
export const TREAD_SMOOTHNESS = 3;
export const WHEEL_SEGMENTS = 16;
export const WHEEL_METALNESS = 0; // matte pale disc (#29953689: 0.3 read mid-grey, discs vanished)
export const WHEEL_ROUGHNESS = 0.85; // matte toy finish matching tread paint
export const WHEEL_HUB_SEGMENTS = 12;
export const WHEEL_HUB_METALNESS = 0; // matte hub cap (#29953689, same wash-out as the disc)
export const WHEEL_HUB_ROUGHNESS = 0.85;
export const TURRET_EDGE_RADIUS = 0.24; // #29953751 Lane 1 QA @aab7d77 BUG-QA-AAB-5: turret slab read boxy next to the rounded hull — edge 0.20->0.24 (still <= half height 0.275). Visual only. Was 0.2 (#29953692)
export const TURRET_SMOOTHNESS = 4;
export const TURRET_METALNESS = 0; // matte toy paint (#29953680)
export const TURRET_ROUGHNESS = 0.6;
export const TURRET_ENVMAP_INTENSITY = 0.22; // #29953738: 0.12->0.22 with the hull (dome flank read navy like the hull). Was 0.12.
export const BARREL_END_RADIUS_FACTOR = 1.0; // parallel tube (#29953692; was 1.25 flared cone)
export const BARREL_SEGMENTS = 16;
export const BARREL_METALNESS = 0; // matte toy paint like the hull (#29953701: was 0.3 charcoal sheen — the blue cannon must read as painted metal, not dark steel)
export const BARREL_ROUGHNESS = 0.6; // matches TURRET_ROUGHNESS toy paint (#29953701; was 0.45 charcoal)
export const BARREL_Y_OFFSET = 0.03;
export const MUZZLE_BORE_RADIUS_FACTOR = 0.62;
export const MUZZLE_BORE_THICKNESS = 0.02;
export const MUZZLE_BORE_SEGMENTS = 16;
export const MUZZLE_BORE_INSET = 0.005;

// Tank physics / placement single-source (#29953644 Lane 1, continuation of
// #29953622-43): Tank/TankModel/GameScene still restated these tuning values
// privately — collider half-width pad, body mass + damping, dummy turret
// sweep, dead-park depth, spawn point, turret box factors, tread/wheel
// lateral inset + drop. Byte-identical; SPAWN_POSITION aliases TANK_GROUND_Y
// (the same y RemoteWorld poses sit at) so a spawn-height retune cannot
// drift the physics spawn from the kinematic remote height. Gravity
// [0,-9.81,0] stays inline in GameScene deliberately (documented physical
// constant, not a restated game-tuning value).
/** Turret dome cupola (Lane-1 remodel #29953670): a flattened sphere cap
 *  (radius ×TURRET_DOME_FACTOR, squashed to TURRET_DOME_SQUASH of its
 *  height) seated on the turret box — the reference's domed/cupola turret
 *  read instead of a flat slab. Pure size constants; TankModel consumes. */
export const TURRET_DOME_FACTOR = 1.3; // #29953747 Lane 1 QA @b1c3194 carried (1): HEAD fps crop — the 1.15 dome (r0.575) sat inside/behind the 1.9x2.0 slab (half 0.475/0.50), so the turret read as a flat rounded BOX slab with the dome invisible; ref turret is dome-first (smooth hemispherical cupola dominates, slim base slab barely peeks). 1.15->1.3 (r0.65) + slab shrink below: dome overhangs box by 0.26u/side and peaks 0.25u proud of box top. Was 1.15 (#29953741).
export const TURRET_DOME_SQUASH = 0.68; // #29953741: 0.45->0.68 — the 0.45 squash + 0.82 group scale buried the dome inside the turret box (flat-slab read @a324115); 0.68*0.82=0.56 effective peaks visibly domed over the 1.9x2.0 box. Was 0.45 (#29953702).
export const TURRET_DOME_Y_OFFSET = 0.08; // dome centre above the turret box centre (#29953699; was 0.1 — flatter dome rim tucks into the box slab)
// Mantlet centre ON the dome face (#29953700): barrel axis
// (x=0, y=BARREL_Y_OFFSET in the inner-squash frame) exits the
// squashed dome ellipsoid at |z| = domeR*sqrt(1-((y-domeY)/(squash*domeR))^2);
// centre pushed half-length proud minus 0.04 embed so the rear half
// is inside the dome and the front half rings the exposed tube.
// Defined HERE (after TURRET_DOME_*/BARREL_Y_OFFSET) to respect TDZ;
// the pre-#29953700 offset (-0.52) lay inside domeR 0.65 — buried.
export const MANTLET_Z_OFFSET = -Math.sqrt(Math.max(0, (TURRET_RADIUS * TURRET_DOME_FACTOR) ** 2 * (1 - ((BARREL_Y_OFFSET - TURRET_DOME_Y_OFFSET) / (TURRET_DOME_SQUASH * TURRET_RADIUS * TURRET_DOME_FACTOR)) ** 2))) - MANTLET_LENGTH / 2 + 0.04; // dome-face exit, rear embedded, +0.04 proud
/** Roof hatch (#29953698 Lane 1, TOP MISSION A.1 residual): the reference
 *  cupola carries a small dark hatch disc on its top-rear-left. Charcoal
 *  (colour-agnostic across PLAYER_COLORS), half-embedded in the dome
 *  surface — Y derives from the dome sphere equation at the hatch's
 *  radial offset so a dome retune can never float or sink it. Visual
 *  only; no shadow cast (sub-mm detail, same policy as wheels). */
export const TURRET_HATCH_RADIUS = 0.13;
export const TURRET_HATCH_THICKNESS = 0.04;
export const TURRET_HATCH_SEGMENTS = 16;
export const TURRET_HATCH_COLOR = '#232830'; // RETIRED charcoal hatch (#29953701: ref dome-top hatch pixels are hull blue (darkest (7,74,152)) — TankModel paints the hatch from the tank colour; was #232830)
export const TURRET_HATCH_X_OFFSET = -0.18;
export const TURRET_HATCH_Z_OFFSET = 0.15;
export const TURRET_HATCH_Y_OFFSET = TURRET_DOME_Y_OFFSET + TURRET_DOME_SQUASH * Math.sqrt(Math.max(0, (TURRET_RADIUS * TURRET_DOME_FACTOR) ** 2 - TURRET_HATCH_X_OFFSET ** 2 - TURRET_HATCH_Z_OFFSET ** 2)) - 0.015;
export const TURRET_DOME_THETA_FACTOR = 0.55; // sphere thetaLength x PI — just past the equator so the rim tucks into the turret box (#29953680)
export const TURRET_WIDTH_FACTOR = 1.55; // #29953747: 1.9->1.55 — box 0.775u wide (half 0.39) under r0.65 dome: slab becomes a slim base plinth, dome-first silhouette (ref). Was 1.9 (#29953741).
/** Dome-led turret box (#29953692): the reference turret is a smooth
 *  blue cupola with a flat-ish base slab peeking below it — ours read
 *  as a rounded rectangular BOX with a small egg on top (crops). Shrink
 *  the box to a base slab (1.6 x 1.9 x TURRET_HEIGHT) under a 1.35x
 *  dome squashed to 0.62, so the silhouette is dome-first. TURRET_HEIGHT
 *  itself is unchanged (collider/framing math), visual-only. */
export const TURRET_DEPTH_FACTOR = 1.7; // #29953747: 2.0->1.7 — box 0.85u deep (half 0.425) under r0.65 dome. Barrel rear (z=-0.26) stays embedded. Was 2.0 (#29953741).
/** Turret dome squat (#29953659 Lane 1): the reference turret reads as a
 *  low wide dome, not a tall box — presentation scale applied to a
 *  dedicated inner group in TankModel (the physics-sized outer turret
 *  box stays put, so aiming/muzzle math is untouched). */
export const TURRET_VISUAL_SCALE_Y = 0.82;
export const TANK_COLLIDER_HALF_WIDTH_PAD = 0.12;
export const TANK_BODY_MASS = 50;
export const TANK_LINEAR_DAMPING = 0.5;
export const TANK_ANGULAR_DAMPING = 0.8;
export const DUMMY_TURRET_SWEEP_SPEED = 0.35;
export const DUMMY_TURRET_SWEEP_AMPLITUDE = 0.9;
export const DEAD_TANK_PARK_Y = -100;
export const SPAWN_POSITION: [number, number, number] = [0, TANK_GROUND_Y, 0];

/** Respawn heading (#29953671 Lane 1, smoke wall-wedge flake class): the
 *  old reset legs restored the body at spawn with yaw 0 (hull facing
 *  −Z), and the nearest maze wall sits ~10u dead ahead (−Z at spawn:
 *  the wall run at z=−12) while EAST is the guaranteed-open training
 *  avenue (≥22u clear). A fresh W after respawn therefore drove
 *  nose-first into that wall and read travel=0.00u in smoke's
 *  death-cycle control (flaked in #29953661/#64/#66/#68/#69 — clean
 *  re-runs pass once the tank happens to slide along the wall face).
 *  The fix is geometric, not a test retry: on the dead→alive reset,
 *  face the heading with the longest clear run from the reset point,
 *  computed from the REAL generator walls around it. Pure + unit-
 *  tested against getChunkWalls; colliders/body untouched. */
/** Centre-to-wall-face clearance used by the heading ray: hull
 *  half-depth (BODY_DEPTH/2 = 1.025u) + margin, so a heading only
 *  "blocks" when the tank's nose would actually reach the wall. */
export const SPAWN_HEADING_CLEARANCE = 1.4;
/** Prefer the east training avenue (hullYaw π/2 ⇔ forward +X) on ties. */
export const SPAWN_HEADING_PREFERRED_YAW = Math.PI / 2;
const HEADING_STEPS = 360;

/** Slab-method ray entry distance from (at) along hullYaw (forward =
 *  (sin yaw, cos yaw)) to the nearest wall box expanded by
 *  `clearance`; Infinity when the heading never meets a wall. A
 *  heading starting INSIDE an expanded box reads 0. Pure over the
 *  injected walls/at so unit tests drive it with the real maze. */
export function headingBlockedDistance(
  yaw: number,
  walls: readonly WallBox[],
  at: { x: number; z: number },
  clearance: number = SPAWN_HEADING_CLEARANCE,
): number {
  if (!Number.isFinite(yaw) || !Number.isFinite(at.x) || !Number.isFinite(at.z) || !Number.isFinite(clearance) || clearance < 0) return Infinity;
  const dx = Math.sin(yaw);
  const dz = Math.cos(yaw);
  let best = Infinity;
  for (const w of walls) {
    const minX = w.position[0] - w.size[0] / 2 - clearance;
    const maxX = w.position[0] + w.size[0] / 2 + clearance;
    const minZ = w.position[2] - w.size[2] / 2 - clearance;
    const maxZ = w.position[2] + w.size[2] / 2 + clearance;
    let t0 = 0;
    let t1 = Infinity;
    let miss = false;
    // X slab
    if (Math.abs(dx) < 1e-12) { if (at.x < minX || at.x > maxX) miss = true; }
    else {
      let ta = (minX - at.x) / dx; let tb = (maxX - at.x) / dx;
      if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; }
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1) miss = true;
    }
    if (miss) continue;
    // Z slab
    if (Math.abs(dz) < 1e-12) { if (at.z < minZ || at.z > maxZ) continue; }
    else {
      let ta = (minZ - at.z) / dz; let tb = (maxZ - at.z) / dz;
      if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; }
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1) continue;
    }
    if (t0 < best) best = t0;
    if (best <= 0) return 0;
  }
  return best;
}

/** Clearest heading from `at` over the walls around it (default: the
 *  real 3×3 deterministic chunks around `at`, so Tank/GameScene pass
 *  only a position). 1° sweep; ties within 1e-9 prefer the east
 *  avenue heading. Degenerate input (non-finite `at`, no walls)
 *  falls back to the preferred heading with Infinity clearance. */
export function spawnClearHeading(
  at: { x: number; z: number } = { x: SPAWN_POSITION[0], z: SPAWN_POSITION[2] },
  walls?: readonly WallBox[],
  clearance: number = SPAWN_HEADING_CLEARANCE,
): { yaw: number; blockedDistance: number } {
  if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.z)) {
    return { yaw: SPAWN_HEADING_PREFERRED_YAW, blockedDistance: Infinity };
  }
  const ws = walls ?? getChunksAround(at.x, at.z, 1).flatMap(([cx, cz]) => getChunkWalls(cx, cz));
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  let bestYaw = SPAWN_HEADING_PREFERRED_YAW;
  let bestDist = -Infinity;
  let bestPref = Infinity;
  for (let k = 0; k < HEADING_STEPS; k++) {
    const yaw = (k * 2 * Math.PI) / HEADING_STEPS;
    const d = headingBlockedDistance(yaw, ws, at, clearance);
    const pref = Math.abs(wrap(yaw - SPAWN_HEADING_PREFERRED_YAW));
    // Infinity ties (open headings) must compare by identity —
    // Inf−Inf is NaN and would silently keep yaw 0 instead of east.
    if (d > bestDist + 1e-9 || (d === bestDist && pref < bestPref)) {
      bestDist = d; bestYaw = yaw; bestPref = pref;
    }
  }
  return { yaw: bestYaw, blockedDistance: bestDist };
}

/** Initial hull yaw for a FRESH local spawn (#29953744 Lane 1, QA
 *  @b1c3194 BUG-QA-B1C-1 'barrel invisible in spawn pose'). The Rapier
 *  body mounts at identity rotation (hullYaw 0, forward world -Z) and
 *  only the dead->alive un-park leg re-heads it via spawnClearHeading;
 *  a fresh mount never runs that leg, so the FIRST frame a player (and
 *  every spawn screenshot) sees is hull-forward -Z = straight
 *  up-screen at the shipped 45deg camera — the cannon lies along the
 *  hull's projected long axis and merges into the hull silhouette,
 *  while the reference tank sits broadside with its cannon pointing
 *  screen-LEFT, fully silhouetted against the floor. Mount the local
 *  hull at hullYaw -PI/4 instead: forward (sin,cos) = (-0.707,+0.707)
 *  in xz, which at the 45deg camera offset (19,16,19)-family is the
 *  screen-left ground direction (cameraPanBasis right is
 *  (0.707,0,-0.707)). No turret seed is needed: turret-local 0 is
 *  hull-forward by nesting, so hull+cannon both read broadside/
 *  screen-left in frame 1, before any mouse move (the mouse slew
 *  then owns the turret exactly as before). Safety: clearance from
 *  spawn along -PI/4 is pinned by unit test against the real
 *  generator walls (hull nose + margin) — the first W press drives
 *  screen down-left into open floor, never nose-first into the -Z
 *  wall run #29953671 documents. Dummies keep authored yaw 0 (Tank
 *  passes this rotation only for the local player); respawns
 *  unchanged (spawnClearHeading's east avenue still wins there). */
export const INITIAL_SPAWN_HULL_YAW = -Math.PI / 4;

/** Rapier quaternion for a hullYaw (forward = (sin yaw, cos yaw)):
 *  THREE rotation.y θ = yaw + π (rotY(θ)·(0,0,−1) = (−sinθ, −cosθ)).
 *  Out-param mutated+returned (zero-alloc class, #29953669). */
export function hullYawQuaternion(
  yaw: number,
  out: { x: number; y: number; z: number; w: number } = { x: 0, y: 0, z: 0, w: 1 },
): { x: number; y: number; z: number; w: number } {
  const theta = (Number.isFinite(yaw) ? yaw : 0) + Math.PI;
  out.x = 0; out.y = Math.sin(theta / 2); out.z = 0; out.w = Math.cos(theta / 2);
  return out;
}

/** Inverse of `hullYawQuaternion` (BUG-QAD0-1, Lane 1 #29953720): hullYaw
 *  (forward = (sin yaw, cos yaw), 0 = +Z) read straight from a quaternion
 *  via fwd = q·(0,0,−1) = (−2(xz+wy), ·, 2(x²+y²)−1), yaw = atan2(fwd.x,
 *  fwd.z). Pure + alloc-free so the authoritative Rapier body rotation can
 *  be the single yaw source for `Tank.getHullYaw` (publish loop, pose
 *  diagnostic, juice step) instead of the juice-group world quaternion,
 *  which lagged the body after respawn teleports — the mesh-sync copies
 *  body→object per frame, so a group read can serve a stale pre-teleport
 *  yaw while the body is already correct (QA trace: readbackYaw 1.466 vs
 *  pose hullYaw −1.571 ≥5s). Degenerate/non-finite/zero quats read yaw 0
 *  (the old no-group fallback), never NaN. Identity quat reads ±π
 *  (rotY 0 ⇔ yaw −π under the yaw+π convention). */
export function hullYawFromQuaternion(q: { x: number; y: number; z: number; w: number }): number {
  const { x, y, z, w } = q;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(w)) return 0;
  const n2 = x * x + y * y + z * z + w * w;
  if (n2 < 1e-12) return 0; // zero quat has no direction (fz raw formula reads −1)
  const fx = -2 * (x * z + w * y) / n2;
  const fz = (2 * (x * x + y * y) - n2) / n2;
  if (fx * fx + fz * fz < 1e-12) return 0;
  return Math.atan2(fx, fz);
}
export const TREAD_Y_DROP = 0; // #29953728: track loop seats exactly on the wheel-centre line (bottom run is the ground tangent); kept as the named seat offset so the old pod-drop pin retires to 0, never a hidden literal

/** Cosmetic spring juice (#29953660 Lane 1, TOP MISSION C — 'giggly'): under-
 *  damped springs on the VISUAL group only. The Rapier body stays authoritative
 *  (yaw-locked, unmodified) and nothing here touches the wire — remote tanks
 *  derive the same targets from already-interpolated velocities. `springStep`
 *  is semi-implicit Euler at the frame step: with zeta<1 the response
 *  overshoots its target (the jiggle); clamping delta keeps a hitch frame
 *  from exploding the spring. Invalid numeric input falls back to the
 *  defaults so a poisoned velocity can never NaN the visual group. */
export const SPRING_STIFFNESS = 90; // rad^2/s^2 (omega ~9.5) — snappy body jiggle
export const SPRING_DAMPING_ZETA = 0.35; // under-damped: overshoot + settle wobble
export const SPRING_MAX_DELTA_SECONDS = 1 / 20; // longer hitches step at this cap
/** Hull targets from signed forward/lateral accel (u/s^2): pitch nose-down
 *  under accel, roll into turns (lateral accel), bob compresses under drive. */
export const SPRING_PITCH_PER_ACCEL = 0.006; // rad per u/s^2, clamped below (BUG-QA82D-1 juice: QA batch peak deflection 0.947 vs 1.0 gate under load — accel pitch gain raised ~50%)
export const SPRING_ROLL_PER_ACCEL = 0.006;
export const SPRING_BOB_PER_SPEED = 0.008; // y units at <= SPRING_BOB_FULL_SPEED_UPS (raised with pitch gain, BUG-QA82D-1 juice margin)
/** Barrel droop spring (recoil): fire kicks velocity, droop springs back with
 *  overshoot. Angle in rad about the barrel's lateral axis. */
export const RECOIL_STIFFNESS = 140;
export const RECOIL_DAMPING_ZETA = 0.3;
export const RECOIL_KICK_VELOCITY = 6; // rad/s imparted on fire (own + remote shells)
/** Visual-group squash on impact: an impulse that springs back to 0 — the
 *  group scales by (1 - squash) briefly, never below the floor. */
export const IMPACT_SQUASH_STIFFNESS = 120;
export const IMPACT_SQUASH_DAMPING_ZETA = 0.4;
export const IMPACT_SQUASH_KICK_VELOCITY = 4;
export const IMPACT_SQUASH_MAX = 0.18;
/** Clamps keep the overshoot readable-but-sane at overview zoom. */
export const SPRING_PITCH_MAX = 0.12;
export const SPRING_ROLL_MAX = 0.14;
export const SPRING_BOB_MAX = 0.06;
export const SPRING_BOB_FULL_SPEED_UPS = 10;
export const SPRING_ACCEL_CLAMP_UPS2 = 40;
/** Road wheels spin by ground speed / radius (rad) — derived from
 *  WHEEL_RADIUS so wheel size and spin rate cannot drift apart
 *  (#29953673 Lane 1). The middle wheels keep this rate; the tall
 *  corner wheels spin slower by their own radius
 *  (WHEEL_CORNER_SPIN_PER_SPEED), which `wheelTrackAngleStep` picks
 *  per wheel index so a corner bolt and a middle bolt roll at the
 *  same ground speed (#29953728 continuous-loop remodel). */
export const WHEEL_SPIN_PER_SPEED = 1 / WHEEL_RADIUS;
export const WHEEL_CORNER_SPIN_PER_SPEED = 1 / WHEEL_CORNER_RADIUS;

/** Per-wheel spin factor by index into WHEEL_ZS: the first/last (corner)
 *  wheels use the corner radius, the middle three the road radius.
 *  Out-of-range/invalid indices read the middle rate (never NaN). */
export function wheelSpinPerSpeedForIndex(index: number): number {
  const n = WHEEL_ZS.length;
  if (!Number.isInteger(index) || index < 0 || index >= n) return WHEEL_SPIN_PER_SPEED;
  return index === 0 || index === n - 1 ? WHEEL_CORNER_SPIN_PER_SPEED : WHEEL_SPIN_PER_SPEED;
}

/** Radius of wheel `index` into WHEEL_ZS (corner vs middle, #29953728).
 *  Out-of-range/invalid indices read the middle radius. */
export function wheelRadiusForIndex(index: number): number {
  const n = WHEEL_ZS.length;
  if (!Number.isInteger(index) || index < 0 || index >= n) return WHEEL_RADIUS;
  return index === 0 || index === n - 1 ? WHEEL_CORNER_RADIUS : WHEEL_RADIUS;
}

/** Differential track spin (#29953712 Lane 1, TOP MISSION C tail): both
 *  tracks used to spin by UNSIGNED scalar speed, so reversing spun the
 *  wheels FORWARD and a pivot turn (tracks counter-rotating — the most
 *  tank-like motion there is) read as both sides rolling the same way.
 *  `wheelTrackAngles` integrates the SIGNED forward speed (velocity along
 *  the hull heading) plus the yaw-rate × half-track term per side:
 *  straight = equal angles, reverse = negative, pivot = equal-magnitude
 *  opposite signs. Yaw-rate sign convention is the wire/hullYaw one
 *  (forward=(sinφ,cosφ), φ increasing turns... see the mirror test): the
 *  helper takes the caller's signed yawRate and maps it onto the outer
 *  spin-group rotation.x sign the TankModel bolt orbit uses. Half-track
 *  derives from the wheel-centre line so it cannot drift from the model:
 *  WHEEL_X_OFFSET + TREAD_THICKNESS/2 − TREAD_CENTER_INSET — the band
 *  centreline the wheel group actually renders on after the #29953746
 *  TankModel centreline fix (the old full-TREAD_THICKNESS form described
 *  the pre-fix wheel position, whose centre sat on the band OUTER face,
 *  so discs poked a full half-thickness proud and read as one white
 *  slab strip instead of five discs in a charcoal loop). Visual only. */
export const WHEEL_TRACK_HALF_WIDTH = WHEEL_X_OFFSET + TREAD_THICKNESS / 2 - TREAD_CENTER_INSET;

/** Signed per-track ground speed (u/s) from forward speed + yaw rate:
 *  left = fwd − yawRate·halfTrack, right = fwd + yawRate·halfTrack, in the
 *  hullYaw convention (φ↑ turns the heading (sinφ,cosφ) toward +x/
 *  screen-right at φ=0 — the RIGHT track runs faster, so the right term
 *  takes the + sign). Invalid inputs read 0. Pure; unit-tested. */
export function wheelTrackSpeeds(
  out: { left: number; right: number },
  forwardSpeed: number,
  yawRate: number,
  halfTrack: number = WHEEL_TRACK_HALF_WIDTH,
): { left: number; right: number } {
  const f = Number.isFinite(forwardSpeed) ? forwardSpeed : 0;
  const y = Number.isFinite(yawRate) ? yawRate : 0;
  const h = Number.isFinite(halfTrack) && halfTrack >= 0 ? halfTrack : 0;
  out.left = f - y * h;
  out.right = f + y * h;
  return out;
}

/** One differential angle integration step (rad): angle += speed·dt /
 *  wheel radius. Default (no index) = middle-wheel radius, the legacy
 *  track-mean angle; pass a WHEEL_ZS index for that wheel's own radius
 *  (#29953728: corner wheels roll slower in rad/s at the same ground
 *  speed). Invalid speed/dt reads the current angle unchanged
 *  (never NaN-poisons the spin groups). Pure; unit-tested. */
export function wheelTrackAngleStep(angle: number, trackSpeed: number, deltaSeconds: number, wheelIndex?: number): number {
  const a = Number.isFinite(angle) ? angle : 0;
  if (!Number.isFinite(trackSpeed) || !Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return a;
  const per = wheelIndex === undefined ? WHEEL_SPIN_PER_SPEED : wheelSpinPerSpeedForIndex(wheelIndex);
  return a + trackSpeed * per * deltaSeconds;
}

export interface SpringState { x: number; v: number }

/** One semi-implicit-Euler step of an under-damped 1-DOF spring toward
 *  `target`: a = omega^2*(target-x) - 2*zeta*omega*v. Invalid
 *  state/target/params fall back to the defaults; invalid delta holds
 *  (no motion). Pure math; unit-tested. `springStepInto` is the
 *  zero-allocation out-param form the 60Hz juice loops consume (the
 *  allocating `springStep` wrapper stays for cold paths/tests). */
export function springStepInto(
  out: SpringState,
  state: SpringState,
  target: number,
  deltaSeconds: number,
  stiffness: number = SPRING_STIFFNESS,
  zeta: number = SPRING_DAMPING_ZETA,
): SpringState {
  const omega = Math.sqrt(Number.isFinite(stiffness) && stiffness > 0 ? stiffness : SPRING_STIFFNESS);
  const z = Number.isFinite(zeta) && zeta > 0 ? zeta : SPRING_DAMPING_ZETA;
  const x = Number.isFinite(state?.x) ? state.x : 0;
  const v = Number.isFinite(state?.v) ? state.v : 0;
  const t = Number.isFinite(target) ? target : 0;
  if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) { out.x = x; out.v = v; return out; }
  const dt = Math.min(deltaSeconds, SPRING_MAX_DELTA_SECONDS);
  const a = omega * omega * (t - x) - 2 * z * omega * v;
  const nv = v + a * dt;
  out.x = x + nv * dt; out.v = nv;
  return out;
}

export function springStep(
  state: SpringState,
  target: number,
  deltaSeconds: number,
  stiffness: number = SPRING_STIFFNESS,
  zeta: number = SPRING_DAMPING_ZETA,
): SpringState {
  return springStepInto({ x: 0, v: 0 }, state, target, deltaSeconds, stiffness, zeta);
}

/** Impulse-kick a spring state (fire recoil / impact): adds velocity in the
 *  given direction. Invalid state/kick -> unchanged-ish (finite defaults).
 *  `springKickInto` is the zero-allocation twin for the fire/hit paths. */
export function springKickInto(out: SpringState, state: SpringState, kickVelocity: number): SpringState {
  const x = Number.isFinite(state?.x) ? state.x : 0;
  const v = Number.isFinite(state?.v) ? state.v : 0;
  const k = Number.isFinite(kickVelocity) ? kickVelocity : 0;
  out.x = x; out.v = v + k;
  return out;
}

export function springKick(state: SpringState, kickVelocity: number): SpringState {
  return springKickInto({ x: 0, v: 0 }, state, kickVelocity);
}

/** Signed forward/lateral acceleration (u/s^2) of a tank from velocity
 *  samples: fwdAcc along hull heading (sin yaw, cos yaw), latAcc along the
 *  hull's right. Zero/invalid samples yield 0 (jiggle rests). Pure. */
export function hullAccelInto(
  out: { fwdAcc: number; latAcc: number },
  prevVx: number, prevVz: number, vx: number, vz: number, yaw: number, deltaSeconds: number,
): { fwdAcc: number; latAcc: number } {
  if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) { out.fwdAcc = 0; out.latAcc = 0; return out; }
  const ax = (Number.isFinite(vx) ? vx : 0) - (Number.isFinite(prevVx) ? prevVx : 0);
  const az = (Number.isFinite(vz) ? vz : 0) - (Number.isFinite(prevVz) ? prevVz : 0);
  const fx = Number.isFinite(yaw) ? Math.sin(yaw) : 0;
  const fz = Number.isFinite(yaw) ? Math.cos(yaw) : 0;
  const clamp = (n: number) => Math.max(-SPRING_ACCEL_CLAMP_UPS2, Math.min(SPRING_ACCEL_CLAMP_UPS2, n));
  // right = forward rotated -90deg about Y: (fz, -fx) in XZ for heading (sin,cos).
  out.fwdAcc = clamp((ax * fx + az * fz) / deltaSeconds); out.latAcc = clamp((ax * fz - az * fx) / deltaSeconds);
  return out;
}

export function hullAccelFromVelocity(
  prevVx: number, prevVz: number, vx: number, vz: number, yaw: number, deltaSeconds: number,
): { fwdAcc: number; latAcc: number } {
  return hullAccelInto({ fwdAcc: 0, latAcc: 0 }, prevVx, prevVz, vx, vz, yaw, deltaSeconds);
}

/** Spring TARGETS for the visual hull from accel + speed: pitch (nose-down
 *  positive under forward accel), roll (into a turn: latAcc>0 leans right),
 *  bob (negative = compressed, at speed). All clamped to readable maxima.
 *  Pure; unit-tested. */
export function springTargetsInto(
  out: { pitch: number; roll: number; bob: number },
  fwdAcc: number, latAcc: number, speed: number,
): { pitch: number; roll: number; bob: number } {
  const clamp = (n: number, max: number) => Math.max(-max, Math.min(max, Number.isFinite(n) ? n : 0));
  const sp = Number.isFinite(speed) && speed > 0 ? speed : 0;
  const bobMag = Math.min(SPRING_BOB_MAX, sp * SPRING_BOB_PER_SPEED * (SPRING_BOB_FULL_SPEED_UPS > 0 ? Math.min(1, sp / SPRING_BOB_FULL_SPEED_UPS) : 1));
  out.pitch = clamp((Number.isFinite(fwdAcc) ? fwdAcc : 0) * SPRING_PITCH_PER_ACCEL, SPRING_PITCH_MAX);
  out.roll = clamp((Number.isFinite(latAcc) ? latAcc : 0) * SPRING_ROLL_PER_ACCEL, SPRING_ROLL_MAX);
  out.bob = bobMag === 0 ? 0 : -bobMag; // normalize -0 (strict-equality consumers)
  return out;
}

export function springTargets(fwdAcc: number, latAcc: number, speed: number): { pitch: number; roll: number; bob: number } {
  return springTargetsInto({ pitch: 0, roll: 0, bob: 0 }, fwdAcc, latAcc, speed);
}

interface BurstLifetime { bornAt: number }

// Centre hit-notice pill (Hud): a non-fatal hit flashes for a couple of
// seconds; the destroyed pill must outlive the respawn wait so the player
// learns WHY they respawned, then fade instead of sticking on screen
// forever (it previously had NO expiry at all — one hit left the pill up
// for the rest of the session). Pure helpers, unit-tested below.
export const HIT_NOTICE_LIFE_SECONDS = 2.2;
export const HIT_NOTICE_FADE_SECONDS = 0.6;

/** How long a centre notice stays up: hits are brief; the destroyed
 *  notice covers the whole respawn delay plus a read-back beat. */
export function noticeLifeSeconds(destroyed: boolean): number {
  return destroyed ? RESPAWN_DELAY + 1 : HIT_NOTICE_LIFE_SECONDS;
}

/** Notice opacity at `ageSeconds`: 1 until the fade window, then a linear
 *  ramp to 0 at end-of-life (and 0 past it). Invalid age (NaN/negative)
 *  -> 1 (a fresh notice must never render invisible); +Infinity age -> 0
 *  (expired, never stuck full-opacity); invalid life/fade fall back to
 *  the defaults, fade clamped into [0, life]. Unified invalid-input
 *  policy with treadOpacity/burstVisual/prune* — see pruneBursts. */
export function noticeOpacity(
  ageSeconds: number,
  lifeSeconds: number = HIT_NOTICE_LIFE_SECONDS,
  fadeSeconds: number = HIT_NOTICE_FADE_SECONDS,
): number {
  const life = Number.isFinite(lifeSeconds) && lifeSeconds > 0 ? lifeSeconds : HIT_NOTICE_LIFE_SECONDS;
  const fade = Math.min(life, Math.max(0, Number.isFinite(fadeSeconds) ? fadeSeconds : HIT_NOTICE_FADE_SECONDS));
  if (ageSeconds === Infinity) return 0;
  if (!Number.isFinite(ageSeconds) || ageSeconds < 0) return 1;
  if (ageSeconds >= life) return 0;
  const fadeStart = life - fade;
  if (ageSeconds <= fadeStart) return 1;
  return Math.max(0, 1 - (ageSeconds - fadeStart) / fade);
}

/** Age of a notice raised at `raisedAtSeconds` measured on the SAME
 *  clock. Callers MUST use one clock for both stamp sites: `showNotice`
 *  stamped `performance.now()/1000` (seconds since navigation) while the
 *  expiry frame driver subtracted THREE's `clock.elapsedTime` (seconds
 *  since Canvas mount) — the offset (home-screen idle + load time) made
 *  every age negative, so `isNoticeExpired`'s invalid-age guard kept the
 *  pill up indefinitely (regression in the expiry slice itself). Both
 *  sites now convert via `nowSeconds()` below. Negative/invalid ages (a
 *  transient clock switch mid-notice) clamp to 0 instead of NaN. */
export function noticeAgeSeconds(raisedAtSeconds: number, nowSecondsValue: number): number {
  if (!Number.isFinite(raisedAtSeconds) || !Number.isFinite(nowSecondsValue)) return 0;
  return Math.max(0, nowSecondsValue - raisedAtSeconds);
}

/** THE one clock for notice stamps/ages (performance timeline, seconds
 *  since navigation). Stamping and ageing must never mix this with
 *  THREE's clock.elapsedTime — see noticeAgeSeconds. */
export function nowSeconds(): number {
  return typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000;
}

/** THE one millisecond clock (performance timeline, ms since navigation)
 *  — the ms twin of nowSeconds(). Wire stamps (protocol `t` on state/fire
 *  messages) and SnapshotBuffer sampling share this domain: receivers
 *  sample remote poses against their OWN performance clock, so stamping
 *  with Date.now() or a THREE clock would skew every remote tank by the
 *  epoch delta. GameScene used to call performance.now() raw at 3 sites
 *  while every seconds-domain site went through nowSeconds(); route all
 *  of them here so the clock choice lives in exactly one place. */
export function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

// Cadence literals for the GameScene/MazeField interval drivers. These
// were inline magic numbers (85 / 1000 / 200 in GameScene, 150 as a
// private CHECK_MS in MazeField) — same single-source class as the
// clock sweeps (#29953634/35/40): the cadences are load-bearing tuning
// (state publish ~12Hz feeds snapshot interpolation; the respawn and
// prune ticks gate visible recovery latency; the maze stream check
// gates how soon new chunks appear while driving) and must not drift
// per-site or silently change under a refactor. Pinned by unit test.
export const STATE_PUBLISH_INTERVAL_MS = 50; // 20Hz active self-state publish tick (GameScene; adaptive idle cadence below)
/** Idle/stationary keepalive cadence (4 Hz): when the local pose is
 *  unchanged GameScene publishes at most every STATE_IDLE_PUBLISH_INTERVAL_MS
 *  instead of every 50ms tick — active combat/movement still runs at
 *  20 Hz, idle bandwidth drops 5x. */
export const STATE_IDLE_PUBLISH_INTERVAL_MS = 250;
export const REMOTE_PRUNE_INTERVAL_MS = 1000; // RemoteWorld stale-peer prune + roster refresh (GameScene)
export const RESPAWN_TICK_INTERVAL_MS = 200; // dead-fighter respawn-deadline poll (GameScene)
export const MAZE_STREAM_CHECK_INTERVAL_MS = 150; // chunk-streaming position poll (MazeField)

/** DOM pill opacity for a notice raised at `raisedAtSeconds` (same clock
 *  as `nowSecondsValue` - see noticeAgeSeconds) measured NOW. This is the
 *  value the centre pill actually renders between React renders: the pill
 *  previously computed opacity from a render-time age snapshot, but in
 *  steady state nothing re-rendered the HUD during the fade window (net
 *  status polling is gated off once players are seen - BUG-8 fix), so the
 *  pill snapped from fully opaque to gone instead of fading. Hud now
 *  drives this from its own rAF/timeout loop (see noticeFadeStepMs). A
 *  null/undefined raise stamp (pill shown without a recorded raise) reads
 *  as age 0 = fully opaque, matching the old default-age behaviour. */
export function noticeOpacityAt(
  raisedAtSeconds: number | null | undefined,
  nowSecondsValue: number,
  lifeSeconds: number = HIT_NOTICE_LIFE_SECONDS,
): number {
  return noticeOpacity(noticeAgeSeconds(raisedAtSeconds ?? Number.NaN, nowSecondsValue), lifeSeconds);
}

/** Fade animation cadence for DOM notices: while a notice fades, opacity
 *  is re-applied on this grid (ms since raise) so `noticeOpacity` is
 *  sampled ~20x/s through the fade window instead of at whatever renders
 *  happen to occur. */
export const NOTICE_FADE_STEP_MS = 50;

/** Milliseconds from `ageSeconds` until the next fade-grid tick the notice
 *  pill should wake at: before the fade window opens, sleep straight to
 *  the first faded tick; inside it, wake every `stepMs` grid step; at/past
 *  end-of-life (+Infinity included) return 0 = stop. Invalid age
 *  (NaN/negative/-Infinity, e.g. a transient clock switch) returns one
 *  step so the loop polls again next tick instead of spinning or dying;
 *  invalid life/step fall back to the defaults. Pure; unit-tested below. */
export function noticeFadeStepMs(
  ageSeconds: number,
  lifeSeconds: number = HIT_NOTICE_LIFE_SECONDS,
  stepMs: number = NOTICE_FADE_STEP_MS,
): number {
  const life = Number.isFinite(lifeSeconds) && lifeSeconds > 0 ? lifeSeconds : HIT_NOTICE_LIFE_SECONDS;
  const step = Number.isFinite(stepMs) && stepMs > 0 ? stepMs : NOTICE_FADE_STEP_MS;
  if (ageSeconds === Infinity || (Number.isFinite(ageSeconds) && ageSeconds >= life)) return 0;
  if (!Number.isFinite(ageSeconds) || ageSeconds < 0) return step;
  const fade = Math.min(life, HIT_NOTICE_FADE_SECONDS);
  const fadeStartMs = Math.max(0, life - fade) * 1000;
  const ageMs = ageSeconds * 1000;
  let nextMs = (Math.floor(ageMs / step) + 1) * step;
  if (nextMs < fadeStartMs) nextMs = Math.ceil(fadeStartMs / step) * step;
  if (nextMs <= ageMs) nextMs += step;
  return Math.max(0, nextMs - ageMs);
}

/** True once a notice of this kind has lived out its life and should be
 *  unmounted. Invalid age (NaN/negative) -> false (keep showing; never
 *  blank the pill on a clock glitch); +Infinity age -> true (expired);
 *  invalid life falls back to the default. */
export function isNoticeExpired(
  ageSeconds: number,
  lifeSeconds: number = HIT_NOTICE_LIFE_SECONDS,
): boolean {
  if (ageSeconds === Infinity) return true;
  if (!Number.isFinite(ageSeconds) || ageSeconds < 0) return false;
  const life = Number.isFinite(lifeSeconds) && lifeSeconds > 0 ? lifeSeconds : HIT_NOTICE_LIFE_SECONDS;
  return ageSeconds >= life;
}

/** Bursts still alive at `nowSeconds` (age < life). Pure.
 *  Unified invalid-input policy (all expiry helpers in this file):
 *  invalid life (<=0/NaN/±Infinity) falls back to the default life —
 *  NEVER to "never expires"; an invalid `now` (NaN/-Infinity, e.g. a
 *  clock glitch frame) keeps everything for this frame instead of
 *  wiping the arena, while now=+Infinity correctly expires all. */
export function pruneBursts<T extends BurstLifetime>(
  bursts: readonly T[],
  nowSeconds: number,
  lifeSeconds: number = IMPACT_BURST_LIFE_SECONDS,
): T[] {
  const life = Number.isFinite(lifeSeconds) && lifeSeconds > 0 ? lifeSeconds : IMPACT_BURST_LIFE_SECONDS;
  if (!Number.isFinite(nowSeconds) && nowSeconds !== Infinity) return bursts as T[];
  // Allocation-free identity path (#29953666 Lane 1): `useFrame` prunes run
  // at 60Hz; when nothing expired, hand back the SAME array so callers can
  // skip setState by identity instead of comparing lengths after a
  // throwaway filtered copy was already allocated for that frame.
  let anyExpired = false;
  for (const b of bursts) {
    if (!(nowSeconds - b.bornAt < life)) { anyExpired = true; break; }
  }
  return anyExpired ? bursts.filter((b) => nowSeconds - b.bornAt < life) : (bursts as T[]);
}

// Tread marks (Effects.TreadMark): the reference shows FAINT PAIRED tracks
// trailing behind each moving tank — one strip under each tread. The old
// marks were a single centre dash, spawned on a 0.22s TIMER (spacing along
// the ground therefore grew with speed and vanished at crawl), rotated by
// a formula only correct at cardinal headings, and NEVER expired (up to
// 260 permanent planes). Now: paired strips offset to the tread centres,
// dropped by DISTANCE travelled, yaw-correct at any heading, fading out
// over TREAD_MARK_LIFE_SECONDS and pruned (pure helpers, unit-tested).
export const TREAD_MARK_SPACING = 0.62; // world units of travel between drops (#29953695: dash pitch — see LENGTH)
export const TREAD_MARK_MIN_SPEED = 1.5; // below this the tank is effectively parked
export const TREAD_MARK_LIFE_SECONDS = 4; // #29953709 Lane 1: was 8 (#29953695) — at ~7u/s cruise that is a ~56u trail holding FULL 0.22 opacity for 4.8s (0.6*life plateau), reading as a solid ribbon down the corridor vs arena-view.jpg where the dotted dashes die to floor colour within ~2-3 tank lengths (~4-6u) behind the hull. 4s + fade from 30% (TREAD_FADE_START_FRACTION) caps visible reach at ~28u hard-prune with the tail below legibility (<10% opacity) past ~3 tank lengths; fresh-dash opacity 0.22 kept (#29953695 census).
export const TREAD_MARK_MAX = 220; // max live PAIRS (each pair = 2 planes)
export const TREAD_MARK_OPACITY = 0.22; // #29953695 measured: juice-accel trail pixels (~197 lum) vs clean floor (~223-229) and ref dashes (~150-185 near tank fading to floor by ~2 tank lengths) — 0.38 with the #9aa0a6 grey blended ~0.13-0.26 too dark for its full 8.4s plateau; 0.22 lands the fresh dash in the ref near-tank band and the fade-out carries the rest
/** Tread-strip grey (Effects.TreadMark; was a private '#9aa0a6' literal
 *  — same hex as MINIMAP_DEAD_BLIP_COLOR by design, kept semantically
 *  separate so either can restyle independently, #29953623 Lane 1). */
export const TREAD_MARK_COLOR = '#9aa0a6';
export const TREAD_MARK_WIDTH = TREAD_THICKNESS; // strip matches the tread it trails
export const TREAD_MARK_LENGTH = 0.42; // #29953695: was 0.75 > spacing 0.55, so consecutive strips OVERLAPPED into one continuous ribbon — ref tracks are SHORT SEPARATED dashes (dash ~0.6u pitch, gap visible). 0.42 < spacing 0.62 leaves a 0.20u floor gap between dashes, matching the reference dotted trail
export const TREAD_MARK_Y = 0.02; // just above the floor/grid
/** Fraction of `TREAD_MARK_LIFE_SECONDS` treadOpacity holds full, then
 *  linear-fades to 0 at end-of-life (#29953709: was a hardcoded 0.6 —
 *  a 60%-of-8s full plateau. 0.3 of the 4s life = 1.2s full, then fade;
 *  invalid values fall back to this default in treadOpacity). */
export const TREAD_FADE_START_FRACTION = 0.3;
// (internal-only since #29953634: de-exported — pruneTreads' generic is
// the only consumer; nothing outside this file ever named it.)
const TREAD_MARK_LATERAL_OFFSET = BODY_WIDTH / 2 + TREAD_THICKNESS / 2 - TREAD_CENTER_INSET; // tread-box centre (TankModel)

interface TreadLifetime { bornAt: number }

/** Treads still alive at `nowSeconds` (age < life). Pure. Invalid-input
 *  policy as in pruneBursts (invalid life -> default; NaN/-Infinity
 *  `now` keeps all this frame; +Infinity expires all). */
export function pruneTreads<T extends TreadLifetime>(
  treads: readonly T[],
  nowSeconds: number,
  lifeSeconds: number = TREAD_MARK_LIFE_SECONDS,
): T[] {
  const life = Number.isFinite(lifeSeconds) && lifeSeconds > 0 ? lifeSeconds : TREAD_MARK_LIFE_SECONDS;
  if (!Number.isFinite(nowSeconds) && nowSeconds !== Infinity) return treads as T[];
  // Allocation-free identity path — see pruneBursts (#29953666 Lane 1):
  // FrameDriver prunes treads every frame while driving.
  let anyExpired = false;
  for (const t of treads) {
    if (!(nowSeconds - t.bornAt < life)) { anyExpired = true; break; }
  }
  return anyExpired ? treads.filter((t) => nowSeconds - t.bornAt < life) : (treads as T[]);
}

/** Opacity at `ageSeconds`: full while fresh (to
 *  TREAD_FADE_START_FRACTION of life), linear fade to 0 at end-of-life.
 *  full (a mark just dropped by a glitchy clock must not pop in
 *  invisible-or-black); +Infinity age -> 0 (expired — the old guard
 *  returned FULL opacity for Infinity, enshrined by a test, contradicting
 *  pruneTreads which prunes it the same frame); invalid life -> default.
 *  Unified policy: see pruneBursts. */
export function treadOpacity(
  ageSeconds: number,
  lifeSeconds: number = TREAD_MARK_LIFE_SECONDS,
): number {
  const life = Number.isFinite(lifeSeconds) && lifeSeconds > 0 ? lifeSeconds : TREAD_MARK_LIFE_SECONDS;
  if (ageSeconds === Infinity) return 0;
  if (!Number.isFinite(ageSeconds) || ageSeconds < 0) return TREAD_MARK_OPACITY;
  const age = Math.min(ageSeconds, life);
  const fadeStart = life * (Number.isFinite(TREAD_FADE_START_FRACTION) ? Math.min(1, Math.max(0, TREAD_FADE_START_FRACTION)) : 0.3);
  if (age <= fadeStart) return TREAD_MARK_OPACITY;
  return TREAD_MARK_OPACITY * (1 - (age - fadeStart) / (life - fadeStart));
}

/** XZ centres of the left/right tread strips for a tank at (x,z) with
 *  hull yaw (heading = (sin yaw, cos yaw) in xz, as in MiniMap). The side
 *  vector is the heading rotated 90°: (cos yaw, -sin yaw). Pure. */
export function treadPairPositions(
  x: number,
  z: number,
  yaw: number,
): [[number, number], [number, number]] {
  const sx = Math.cos(yaw);
  const sz = -Math.sin(yaw);
  const o = TREAD_MARK_LATERAL_OFFSET;
  return [
    [x - sx * o, z - sz * o],
    [x + sx * o, z + sz * o],
  ];
}

/** True once the tank has travelled `minDistance` from the last drop
 *  anchor — distance-based, so track density is speed-independent. */
export function shouldDropTread(
  anchorX: number,
  anchorZ: number,
  x: number,
  z: number,
  minDistance: number = TREAD_MARK_SPACING,
): boolean {
  if (![anchorX, anchorZ, x, z, minDistance].every(Number.isFinite)) return false;
  const dx = x - anchorX;
  const dz = z - anchorZ;
  return dx * dx + dz * dz >= minDistance * minDistance;
}

/** Quaternion orienting a ground-plane tread strip (plane local +Y = strip
 *  length, +X = strip width, +Z = face normal) so at hull `yaw` the length
 *  runs along the heading (sin yaw, 0, cos yaw), the width along the
 *  lateral (cos yaw, 0, -sin yaw), and the face points UP. Basis columns
 *  [lateral, -heading, up] are orthonormal + right-handed (lateral ×
 *  -heading = up). The old Euler [-π/2, 0, -yaw] mirrored diagonal
 *  headings (at 45° the strip ran 90° off); this is exact at every yaw.
 *  The `out` form is the zero-alloc twin (#29953678 Lane 1, TOP MISSION B
 *  tail): the tread trail now writes up to 2×TREAD_MARK_MAX strip
 *  matrices per drop tick, and the no-`out` call minted a Matrix4 +
 *  3 Vector3 + Quaternion per strip. Decomposed: BOTH forms run the
 *  single core below (the old body, verbatim) so they cannot drift.
 *  A non-finite yaw reads as lateral (1,0,0)/heading (0,0,1) exactly as
 *  the old NaN-propagating vectors did — the core applies no clamping. */
const _treadStripM = /* @__pure__ */ new THREE.Matrix4();
const _treadStripLat = /* @__pure__ */ new THREE.Vector3();
const _treadStripNegFwd = /* @__pure__ */ new THREE.Vector3();
const _treadStripUp = /* @__pure__ */ new THREE.Vector3();
function treadStripQuaternionCore(yaw: number, out: THREE.Quaternion): THREE.Quaternion {
  _treadStripLat.set(Math.cos(yaw), 0, -Math.sin(yaw));
  _treadStripNegFwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  _treadStripUp.set(0, 1, 0);
  _treadStripM.makeBasis(_treadStripLat, _treadStripNegFwd, _treadStripUp);
  return out.setFromRotationMatrix(_treadStripM);
}
export function treadStripQuaternion(yaw: number, out?: THREE.Quaternion): THREE.Quaternion {
  return treadStripQuaternionCore(yaw, out ?? new THREE.Quaternion());
}

/** Per-instance tread-strip opacity under the shared alpha curve (#29953678
 *  Lane 1): the trail used to be up to 220 React pairs, each a plane with
 *  its own MeshBasicMaterial + useFrame (440 draw calls while driving).
 *  Now ONE InstancedMesh (2×TREAD_MARK_MAX instances, 1 draw call) whose
 *  per-instance alpha attribute is written from this pure step — same
 *  `treadOpacity` curve, zero React state churn, zero per-frame alloc.
 *  `out` is the caller's Float32Array view slice (a fresh array ONLY on
 *  the no-`out` convenience path; the 60Hz trail driver always passes
 *  one). A NaN write index is a no-op (reads as "no strip"), values
 *  clamp through `treadOpacity` itself. Pure. */
export function treadAlphaStep(
  out: Float32Array | undefined,
  index: number,
  ageSeconds: number,
  lifeSeconds: number = TREAD_MARK_LIFE_SECONDS,
): Float32Array {
  const arr = out ?? new Float32Array(1);
  if (Number.isInteger(index) && index >= 0) arr[index] = treadOpacity(ageSeconds, lifeSeconds);
  return arr;
}

/** Pose of a burst at `ageSeconds`: ring expands ease-out while the flash
 *  sphere shrinks and both fade to 0 at end-of-life (colour-independently:
 *  Shells evaluates `burstVisual` per live burst per frame). NaN/negative
 *  age -> t=0 (fresh); +Infinity age -> t=1 (expired); invalid life ->
 *  default. Unified policy: see pruneBursts. */
export interface BurstVisualResult { t: number; opacity: number; ringScale: number; sphereScale: number }
function burstVisualCore(ageSeconds: number, lifeSeconds: number, out: BurstVisualResult): BurstVisualResult {
  const life = Number.isFinite(lifeSeconds) && lifeSeconds > 0 ? lifeSeconds : IMPACT_BURST_LIFE_SECONDS;
  const t = ageSeconds === Infinity ? 1 : Number.isFinite(ageSeconds) ? Math.min(1, Math.max(0, ageSeconds / life)) : 0;
  const easeOut = 1 - (1 - t) * (1 - t);
  out.t = t;
  out.opacity = 1 - t;
  out.ringScale = 0.6 + 2.2 * easeOut;
  out.sphereScale = 1 - 0.85 * easeOut;
  return out;
}
export function burstVisual(
  ageSeconds: number,
  lifeSeconds: number = IMPACT_BURST_LIFE_SECONDS,
  out?: BurstVisualResult,
): BurstVisualResult {
  return burstVisualCore(ageSeconds, lifeSeconds, out ?? { t: 0, opacity: 0, ringScale: 0, sphereScale: 0 });
}

/** Per-instance burst opacity under the shared fade curve (#29953679
 *  Lane 1): bursts used to be up to IMPACT_BURST_MAX React components,
 *  each with its own material + useFrame + a setState per hit/expiry.
 *  Now ONE instanced sphere pool + ONE instanced ring pool whose per-
 *  instance alpha attribute is written from this pure step — same
 *  `burstVisual` curve scaled by the layer's base opacity
 *  (IMPACT_SPHERE_BASE_OPACITY / IMPACT_RING_BASE_OPACITY), zero React
 *  state churn, zero per-frame alloc. A non-finite base opacity reads
 *  as 0 (invisible) rather than NaN-poisoning the attribute; a NaN
 *  write index is a no-op. Pure. */
export function burstAlphaStep(
  out: Float32Array | undefined,
  index: number,
  ageSeconds: number,
  baseOpacity: number,
  lifeSeconds: number = IMPACT_BURST_LIFE_SECONDS,
): Float32Array {
  const arr = out ?? new Float32Array(1);
  if (Number.isInteger(index) && index >= 0) {
    const base = Number.isFinite(baseOpacity) ? baseOpacity : 0;
    arr[index] = base * burstVisual(ageSeconds, lifeSeconds).opacity;
  }
  return arr;
}

// =====================================================================
// Tank Movement Physics (Tweaked for "Fun")
// =====================================================================
// Increased forces for more power/responsiveness
export const MOVE_FORCE = 250; // Increased from 180
export const TURN_TORQUE = 200; // Increased from 150

// Reduced brake multipliers for more "coasting" / less abrupt stops
export const BRAKE_FORCE_MULTIPLIER = 0.3; // Reduced from 0.5
export const BRAKE_TORQUE_MULTIPLIER = 0.6; // Reduced from 0.85

// Slightly increased max speeds
export const MAX_LINEAR_VELOCITY = 12; // Increased from 11
export const MAX_ANGULAR_VELOCITY = 2.5; // Increased from 2.0

// =====================================================================
// Turret Aiming
// =====================================================================
/** Mouse-aim turret slew (rad/s): 180 deg/s. Was pi/2 (90 deg/s) — QA
 *  @eb795a2 BUG-33 measured the fallout: a near-180deg re-aim needs the
 *  full 2s dwell at 90 deg/s, so fixed-dwell aim loops (and real players
 *  flicking across the arena) fired before the barrel arrived. 180 deg/s
 *  halves the worst-case swing to ~1s while staying calmer than touch. */
export const TURRET_ROTATE_SPEED = Math.PI;

/** Touch-aim turret speed (rad/s): ~300 deg/s. The old shared 90 deg/s
 *  crawled on mobile (a 180 deg flick took 2s — human playtest
 *  2026-12-14 called touch aiming broken). Touch stays faster than the
 *  180 deg/s mouse slew above: thumb flicks are blunt compared with a
 *  fine mouse point (see useTurretAiming). */
export const TOUCH_TURRET_ROTATE_SPEED = (Math.PI * 300) / 180;

/** Which aim source owns the turret this frame (pure decision, see
 *  `decideTurretAim` — the hook wiring lives in useTurretAiming). */
export type TurretAimSource = 'touch' | 'mouse' | 'hold';

/** Pick the turret's aim source for one frame.
 *
 *  The bug this closes: the touch aim stick owned the turret only
 *  while HELD (`touchInput.aim.active`). On release the hook fell
 *  through to the R3F mouse raycast every frame — but on a phone
 *  there is no mouse, so `pointer` is stale/centred: aim right, lift
 *  the thumb to reach FIRE, and the barrel slewed ~90-135° toward the
 *  centre-screen direction exactly as the shot was pressed. Aiming
 *  must NEVER silently hand off.
 *
 *  Contract:
 *  - the aim stick is active/deflected -> `touch` (it owns the turret).
 *  - once touch-aimed, the heading HOLDS (`hold`) until a REAL mouse
 *    pointer moves (pointerType 'mouse') — hybrid laptops/tablets
 *    keep mouse aim when a mouse actually moves, and a touch used
 *    again (`touchUsed`) re-arms the hold. A still-down but centred
 *    stick also holds (never fall through to the stale raycast).
 *  - never touch-aimed yet -> `mouse` (desktop default, unchanged).
 *
 *  Pure + total: missing/poisoned flags read as "not touch", never
 *  throw or NaN — the caller supplies the flags it sampled. */
export function decideTurretAim(args: {
  aimActive?: boolean;
  aimMagnitude?: number;
  touchUsed?: boolean;
  mouseMovedSinceTouch?: boolean;
}): TurretAimSource {
  const active = args?.aimActive === true;
  const mag = Number.isFinite(args?.aimMagnitude) ? (args?.aimMagnitude as number) : 0;
  if (active && mag > 1e-6) return 'touch';
  if (args?.touchUsed === true && args?.mouseMovedSinceTouch !== true) return 'hold';
  if (active) return 'hold';
  return 'mouse';
}

// =====================================================================
// Camera Settings - No changes needed unless physics changes warrant them
// =====================================================================
// ... (keep existing camera constants) ...
// src/constants.ts

// =====================================================================
// Camera Settings
// =====================================================================
// Spacious 45° diagonal isometric overview (human directive 2026-12-14,
// cf. docs/reference/arena-view.jpg): the old (0,10,8) FOV42 rig sat
// straight-behind the tank ~12.8u away, filling the frame with the hull
// roof and hiding the surrounding maze. The reference instead orbits at
// a 45° azimuth with corridors and chunky rounded walls readable on all
// four sides, grid lines running diagonally, and the tank only ~8-10% of
// frame height. Offset (19,16,19): azimuth atan2(19,19)=45°, elevation
// atan(16/hypot(19,19))≈31°, distance ≈31.4u. At FOV 38 the vertical
// span at the tank is ≈21.6u (≈3.5 maze cells of 6u vertically, ~6 cells
// horizontally at 16:9) — wide enough to read the maze, tight enough
// that the 2.2u hull + turret still read at ~8-10% of frame height.
// #29953721 (TOP MISSION A, same-pose measurement): the reference's
// floor diamonds measure V/H≈0.58 (native-res tile lattice diagonals
// 76×44px) => elevation ≈30°, NOT the ~44° this rig carried — at 44°
// our slab faces flatten to planks and wheels squash to ellipses,
// which is exactly the "fat blobby bar" read QA kept flagging while
// albedo/geometry steps never moved it. Same distance + FOV + azimuth
// (tank fraction/span unchanged); only the ray tilts down to the
// reference elevation so upright slab faces and round wheels read.
export const CAMERA_X_OFFSET = 23; // #29953738: 26->23 along-ray (~0.88x distance) so the tank silhouette (loop/wheels/barrel) legibly fills more of the spawn frame (QA BUG-QA-BCA-2) while keeping the open-plaza read (~5-6 slabs). Y/Z scale with it below.
export const CAMERA_Y_OFFSET = 19.5; // #29953738: 22->19.5 along the same 45°/31° ray (0.88x)
export const CAMERA_Z_OFFSET = 23; // #29953738: 26->23 (see CAMERA_X_OFFSET). Was (26,22,26) #29953735 along-ray pullback; tank fraction ~0.11->~0.13 (still in the 8-10% shipped band's upper edge, maze corridors visible on all sides verified in the spawn shot)
/** Design viewport aspect (16:9) the landscape framing was tuned at.
 *  Single source (#29953624 Lane 1): `cameraViewHalfExtents`' default
 *  argument and `sunShadowHalfExtentForAspect`'s invalid-aspect
 *  fallback used to restate `16 / 9` privately — a re-tune would have
 *  silently drifted the shadow-box fallback away from the framing. */
export const CAMERA_DESIGN_ASPECT = 16 / 9;
export const CAMERA_FOV = 38; // narrow-ish: mild perspective, near-iso feel
// Single source of truth for both the Canvas camera and CameraRig.
export const BASE_CAMERA_OFFSET = new THREE.Vector3(CAMERA_X_OFFSET, CAMERA_Y_OFFSET, CAMERA_Z_OFFSET);

/** Camera geometry derived from BASE_CAMERA_OFFSET + CAMERA_FOV: 45°
 *  azimuth, ~31° elevation (#29953721 tile-lattice measurement), and the ground-plane half-extents of the
 *  visible frame at a given aspect. The vertical (screen) axis is
 *  foreshortened on the ground by 1/sin(elevation), so the ground
 *  footprint is taller than the perpendicular frustum span — the sun
 *  shadow box (SUN_SHADOW_HALF_EXTENT) must cover the larger of the
 *  horizontal / ground-vertical half-extents plus pan margin. */
export function cameraViewMetrics(offset: THREE.Vector3 = BASE_CAMERA_OFFSET, fovDegrees: number = CAMERA_FOV) {
  const groundDistance = Math.hypot(offset.x, offset.z);
  const distance = offset.length();
  const azimuthDegrees = (Math.atan2(offset.x, offset.z) * 180) / Math.PI;
  const elevationDegrees = (Math.atan2(offset.y, groundDistance) * 180) / Math.PI;
  const verticalSpanAtTank = 2 * distance * Math.tan((fovDegrees * Math.PI) / 360);
  return { distance, groundDistance, azimuthDegrees, elevationDegrees, verticalSpanAtTank };
}

export function cameraViewHalfExtents(aspectRatio = CAMERA_DESIGN_ASPECT, offset: THREE.Vector3 = BASE_CAMERA_OFFSET, fovDegrees: number = CAMERA_FOV): { horizontal: number; groundVertical: number } {
  const { verticalSpanAtTank, elevationDegrees } = cameraViewMetrics(offset, fovDegrees);
  const sinElevation = Math.sin((elevationDegrees * Math.PI) / 180);
  return {
    horizontal: (verticalSpanAtTank * aspectRatio) / 2,
    groundVertical: verticalSpanAtTank / (2 * Math.max(sinElevation, 0.01)),
  };
}

/** Ground-plane screen basis for mouse pan: unit vectors (x,z) for
 *  screen-right and screen-up projected onto the ground, derived from
 *  the camera azimuth so pan follows the CURSOR on screen at any
 *  azimuth (at 0° this is the legacy right=+x, up=-z). Degenerate
 *  top-down offset (no ground component) falls back to that legacy
 *  basis instead of a zero vector. */
export type CameraPanBasis = { right: [number, number]; screenUp: [number, number] };
/** Allocation-free path (#29953669 Lane 1): CameraRig's 60Hz useFrame
 *  passes a reused `out` so the pan basis costs zero objects/frame. The
 *  default (no `out`) still allocates a fresh result per call — every
 *  existing caller/test is unchanged. Mutates and returns `out`. */
export function cameraPanBasis(offset: THREE.Vector3 = BASE_CAMERA_OFFSET, out?: CameraPanBasis): CameraPanBasis {
  const target: CameraPanBasis = out ?? { right: [0, 0], screenUp: [0, 0] };
  const groundDistance = Math.hypot(offset.x, offset.z);
  if (!(groundDistance > 0)) {
    target.right[0] = 1; target.right[1] = 0;
    target.screenUp[0] = 0; target.screenUp[1] = -1;
    return target;
  }
  target.right[0] = offset.z / groundDistance;
  target.right[1] = -offset.x / groundDistance;
  target.screenUp[0] = -offset.x / groundDistance;
  target.screenUp[1] = -offset.z / groundDistance;
  return target;
}
export const LOOK_AT_OFFSET = new THREE.Vector3(0, 0.2, 0); // Vertical offset for look-at target from tank base

// Portrait/narrow (phone) viewports: the landscape-tuned 21.8u vertical
// span is FOV-anchored, so at 390x844 (aspect ~0.46) the horizontal span
// collapses to ~10u (<2 maze cells) — only a sliver of corridor ahead
// is readable, whatever the 45° azimuth (probe #29953605: worldPoints
// for ±6u lateral at portrait landed OFF-SCREEN at the fixed offset).
// Reference framing is a *ground-area* promise, so narrow viewports
// pull the camera back along the SAME 45° ray just enough to restore
// a minimum horizontal span (CAMERA_MIN_HORIZONTAL_SPAN = 24u ≈ 4 maze
// cells) — landscape at/above the design aspect (horizontal ≥38.8u)
// needs scale ≤1 and stays pixel-identical to the shipped framing.
// The 3x3 streamed blocks span ±72u and the sun box already grows
// per-aspect, so no maze/shadow change covers the wider footprint
// (ground half-extents at scale 2.4 ≈ 47u horiz / 38u vert in the
// shadow camera's rotated frame — sunShadowHalfExtentForAspect keys
// off cameraViewHalfExtents(off) so it follows the pulled offset).
// Invalid aspect -> scale 1 (design framing).
export const CAMERA_MIN_HORIZONTAL_SPAN = 24;
export const CAMERA_PORTRAIT_MAX_PULLBACK = 3.2;
export function cameraPullbackForAspect(aspectRatio: number): number {
  if (!Number.isFinite(aspectRatio) || !(aspectRatio > 0)) return 1;
  // Horizontal span = verticalSpan × aspect × scale; solve for the
  // scale that reaches CAMERA_MIN_HORIZONTAL_SPAN, floored at 1 (this
  // depends only on the vertical span, so it stays FOV-consistent).
  const scale = CAMERA_MIN_HORIZONTAL_SPAN / (aspectRatio * cameraViewMetrics().verticalSpanAtTank);
  return Math.min(Math.max(scale, 1), CAMERA_PORTRAIT_MAX_PULLBACK);
}
/** BASE_CAMERA_OFFSET scaled along its own ray for `aspectRatio`
 *  (fresh vector; azimuth/elevation unchanged, distance × pullback). */
export function cameraOffsetForAspect(aspectRatio: number): THREE.Vector3 {
  return BASE_CAMERA_OFFSET.clone().multiplyScalar(cameraPullbackForAspect(aspectRatio));
}
// Tank readability proxy for framing math (the convention the shipped
// framing test already used): hull length + turret-to-muzzle stack.
export const TANK_FRAMING_HEIGHT = BODY_DEPTH + BODY_HEIGHT + TURRET_HEIGHT;

/** Adaptive device-pixel-ratio cap for the Canvas (#29953659 Lane 1): the
 *  old [1,2] rendered up to 4x the pixels on retina/4K panels — the top
 *  suspect in the human 'very slow/laggy' report. 1.5 keeps the
 *  reference-look crispness while cutting fragment cost ~44% at the cap;
 *  the floor stays 1 so low-end GPUs never upscale. */
export const CANVAS_DPR_MAX = 1.5;
export const CANVAS_DPR: [number, number] = [1, CANVAS_DPR_MAX];

/** Adaptive step-down (#29953667 Lane 1, TOP MISSION B tail): the static
 *  [1,1.5] cap still renders 1.5x on a weak iGPU/phone — the human 'very
 *  slow/laggy' report's other half. drei's upstream `PerformanceMonitor`
 *  (verified against pmndrs/drei source: 250ms x 10-iteration averages,
 *  threshold 0.75, bounds refreshrate-aware) watches the real fps and we
 *  step the Canvas dpr between the floor and the cap. Bounds are tighter
 *  than drei's [40,60] default @60Hz: decline below ADAPTIVE_DPR_LOWER_FPS
 *  (the acceptance gate is median >=55), incline only above
 *  ADAPTIVE_DPR_UPPER_FPS (sustained headroom, no ping-pong at a steady
 *  60). flipflops cap 3 then onFallback pins the floor and the monitor
 *  shuts itself down upstream. `adaptiveDprBounds` clamps any degenerate
 *  refreshrate to the shipped [50,55]..[58,60] bands. Pure; unit-tested. */
export const ADAPTIVE_DPR_FLOOR = 1;
export const ADAPTIVE_DPR_LOWER_FPS = 50;
export const ADAPTIVE_DPR_UPPER_FPS = 58;
export const ADAPTIVE_DPR_FLIPFLOPS = 3;
export function adaptiveDprBounds(refreshrate: number): [number, number] {
  const rr = Number.isFinite(refreshrate) && refreshrate > 0 ? refreshrate : 60;
  // Decline below 80% of the panel rate (capped at the 50fps gate) so a
  // 30Hz panel declines at 24fps, not at an unreachable 50. Incline only
  // above the 58fps acceptance headroom (and always below the rate).
  const lower = Math.min(ADAPTIVE_DPR_LOWER_FPS, rr * 0.8);
  const upper = Math.max(lower + 1, Math.min(ADAPTIVE_DPR_UPPER_FPS, rr - 2));
  return [lower, upper];
}
/** Next adaptive dpr after an incline/decline/fallback event: step by
 *  `step` inside [floor, CANVAS_DPR_MAX], never outside it (a poisoned /
 *  NaN input reads as the floor). Pure; unit-tested. */
export function steppedAdaptiveDpr(current: number, direction: 'incline' | 'decline' | 'fallback', step = 0.25): number {
  const cur = Number.isFinite(current) ? current : ADAPTIVE_DPR_FLOOR;
  if (direction === 'fallback') return ADAPTIVE_DPR_FLOOR;
  const s = Number.isFinite(step) && step > 0 ? step : 0.25;
  const next = cur + (direction === 'incline' ? s : -s);
  return Math.max(ADAPTIVE_DPR_FLOOR, Math.min(CANVAS_DPR_MAX, next));
}
/** Tank height as a fraction of the visible vertical span at the tank
 *  for a camera `offset` at `fovDegrees` — the reference's ~8-10%
 *  readability band, usable at any aspect via cameraOffsetForAspect. */
export function tankFrameFraction(offset: THREE.Vector3 = BASE_CAMERA_OFFSET, fovDegrees: number = CAMERA_FOV): number {
  const { verticalSpanAtTank } = cameraViewMetrics(offset, fovDegrees);
  return verticalSpanAtTank > 0 ? TANK_FRAMING_HEIGHT / verticalSpanAtTank : 0;
}

export const MIN_CAMERA_Z_OFFSET_FOR_FULL_PAN = 8.0; // Below this CZO, Z-pan will be scaled down.
export const Z_PAN_SCALING_AT_MIN_CZO = 0.5;     // At CZO=0 (or very small), Z-pan is scaled by this (e.g., 50%)

// (The commented-out MOUSE_PAN_FACTOR was deleted — dead since the
// cameraPanBasis-based mouse pan replaced it, #29953622 Lane 1.)
export const MAX_WORLD_PAN_DISTANCE = 3.0; // NEW: Max distance (world units) mouse pan can shift the view center. Scaled up with the pulled-back overview (~14% of the 21.6u vertical span).

// Frame-rate-independent camera damping. The rig used to lerp by a fixed
// per-frame factor (0.05 / 0.07): identical feel at 60fps, but at 20fps
// (SwiftShader headless, weak iGPU) the camera lagged ~3x further behind
// the tank and at 144Hz it tracked tighter — the same code looked broken
// on slow machines. Exponential smoothing fixes the *rate* (1/s) instead:
// dampingFactor(rate, delta) is the fraction to close this frame, which
// composes correctly over any frame partitioning. Rates are derived from
// the old per-frame factors at 60fps so the tuned 60fps feel is unchanged.
export const POSITION_LERP_FACTOR_AT_60FPS = 0.05; // legacy per-frame factor @60fps
export const LOOK_AT_LERP_FACTOR_AT_60FPS = 0.07;  // legacy per-frame factor @60fps
// (internal-only since #29953634: de-exported — the two smooth-rate
// derivations below are its only consumers.)
const CAMERA_REFERENCE_FPS = 60;
export const POSITION_SMOOTH_RATE =
  -Math.log(1 - POSITION_LERP_FACTOR_AT_60FPS) * CAMERA_REFERENCE_FPS; // ≈3.08 /s
export const LOOK_AT_SMOOTH_RATE =
  -Math.log(1 - LOOK_AT_LERP_FACTOR_AT_60FPS) * CAMERA_REFERENCE_FPS; // ≈4.35 /s

/** Fraction of the remaining distance exponential damping closes in
 *  `deltaSeconds`: 1 - exp(-rate * delta). Zero/invalid delta -> 0;
 *  the result always stays in [0, 1), so a long hitch after a tab switch
 *  eases toward the target instead of overshooting it. */
export function dampingFactor(ratePerSecond: number, deltaSeconds: number): number {
  if (!(deltaSeconds > 0) || !(ratePerSecond > 0)) return 0;
  return 1 - Math.exp(-ratePerSecond * deltaSeconds);
}

// Studio sun (SceneSetup): the maze streams infinitely, so the directional
// light + its shadow camera must FOLLOW the local tank. A light fixed at the
// origin with a ±15u shadow box only casts shadows near spawn — driving a few
// dozen units out silently loses every wall/tank shadow (reference demands
// soft studio shadows everywhere). The rig snaps to a 1u grid so the shadow
// map does not shimmer/crawl as the tank moves smoothly.
//
// REFERENCE SUN (#29953677 Lane 1, TOP MISSION A.4 residual): side-by-side
// vs docs/reference/arena-view.jpg, the reference sun sits HIGH-LEFT of
// frame — every wall/tank shadow falls to screen-right and slightly
// down-screen, and the lit faces are the left/top faces. The pre-#29953677
// offset [12,20,4] sits screen-RIGHT of the 45° camera (its ground
// components project +5.7u along camera-right / -11.3u along screen-up),
// so shadows fell up-left — the mirror image of the reference. Derive the
// horizontal sun offset from the camera instead of hand-placing it in
// world space: shadows must fall along `right*SUN_SHADOW_SCREEN_RIGHT -
// screenUp*SUN_SHADOW_SCREEN_DOWN` (screen-right + down-screen), so the
// sun sits opposite that vector. At the live (16,22,16) camera this lands
// on [-11.88, 24, 1.70]: elevation ~63° (was ~58°), wall-shadow throw
// 0.83u for a 1.65u wall (was 1.04u — shorter, softer contact read, like
// the reference). Degenerate camera offsets (top-down / NaN) fall back
// to the legacy cameraPanBasis basis, exactly like the mouse pan.
export const SUN_HEIGHT = 17; // #29953696: lower sun lengthens the throw 0.83u->1.16u for a 1.65u wall (ref long soft gradient); PCF+radius streaked, PCFSoft kept
export const SUN_HORIZONTAL_MAGNITUDE = 12;
/** Ground shadow direction in camera screen space: how far shadows fall
 *  along camera-right vs down-screen (weights need not be unit — the
 *  derived offset normalises through SUN_HORIZONTAL_MAGNITUDE). */
export const SUN_SHADOW_SCREEN_RIGHT = 0.8;
export const SUN_SHADOW_SCREEN_DOWN = 0.6;
/** Shadow penumbra blur (three.js `shadow.radius`, texels) — under
 *  PCFSoftShadowMap (`shadows` prop, GameScene) radius is IGNORED by
 *  three (PCFSoft uses its own fixed kernel): the value only takes
 *  effect under PCFShadowMap. Reference read (#29953696): the paper
 *  walls cast a LONG soft gradient throw extending ~1 wall-height past
 *  the base with no hard edge, while our PCFSoft throws read as a
 *  short hard-edged block hugging the base — long soft gradient vs
 *  short hard line, measured on latest.png vs arena-view.jpg. Switch:
 *  FIRST CUT (#29953696a): switched the Canvas to PCFShadowMap +
 *  radius 26 texels (0.76u one-sided on the ±30u box) — measured on
 *  the synced juice-idle frame: PCF's radius kernel streaks long
 *  hard-edged tails along every caster (walls AND tanks), worse than
 *  the short PCFSoft throw it replaced. Reverted to PCFSoft (radius
 *  ignored by three — kept at 4 for provenance of the rejected cut)
 *  and lengthened the throw geometrically instead: SUN_HEIGHT
 *  24->17u raises the ground throw for a 1.65u wall from 0.83u to
 *  1.16u (≈0.7× wall height, the reference gradient length) while
 *  PCFSoft's own kernel keeps the edge soft. fps-probe re-measured
 *  this run: unchanged 59.9 FPS (shadow map is on-demand). */
export const SUN_SHADOW_RADIUS = 4;
/** Horizontal [x,z] sun offset for a camera at `cameraOffset` (default
 *  the live BASE_CAMERA_OFFSET): the sun sits opposite the desired
 *  ground-shadow direction so shadows fall screen-right/down-screen at
 *  ANY camera azimuth. Pure; a degenerate offset yields the legacy
 *  cameraPanBasis fallback direction. Steps: shadowDir =
 *  right*R - screenUp*D (down-screen = -screenUp); sunHoriz =
 *  -shadowDir.normalised * SUN_HORIZONTAL_MAGNITUDE. */
export function sunHorizontalForCamera(cameraOffset: THREE.Vector3 = BASE_CAMERA_OFFSET): [number, number] {
  const basis = cameraPanBasis(cameraOffset);
  const sx = basis.right[0] * SUN_SHADOW_SCREEN_RIGHT - basis.screenUp[0] * SUN_SHADOW_SCREEN_DOWN;
  const sz = basis.right[1] * SUN_SHADOW_SCREEN_RIGHT - basis.screenUp[1] * SUN_SHADOW_SCREEN_DOWN;
  const len = Math.hypot(sx, sz);
  if (!(len > 0) || !Number.isFinite(len)) return [-SUN_HORIZONTAL_MAGNITUDE, 0];
  return [(-sx / len) * SUN_HORIZONTAL_MAGNITUDE, (-sz / len) * SUN_HORIZONTAL_MAGNITUDE];
}
export const SUN_OFFSET: [number, number, number] = (() => {
  const [hx, hz] = sunHorizontalForCamera();
  return [hx, SUN_HEIGHT, hz];
})();
/** First-frame sun placement in `SceneSetup` (byte-identical to the
 *  former private `[10, 18, 6]` restatement — the constant matches
 *  `SUN_OFFSET` at spawn (0,0), so the rig's first snap is a no-op and
 *  a `SUN_OFFSET` re-tune cannot drift the initial light away from it). */
export const SUN_INITIAL_POSITION = SUN_OFFSET;
export const SUN_LIGHT_INTENSITY = 1.6; // #29953757 Lane 1 QA @755e6ec BUG-QA-755-1 (shadows weaker/flatter than ref studio soft shadows): kept at 1.6 — shadow DARKNESS on the floor is sun-vs-fill ratio; raising the sun alone blows the white floor/tops. Strengthened via fill reduction instead (HEMISPHERE 0.30->0.24 below, sun unchanged; tops stay <250 verified by the >0.30 tread-gap + lum pins). Was 1.6 (#29953680 softer studio sun).
export const AMBIENT_LIGHT_INTENSITY = 0.1; // #29953761 Lane 1 QA @cf72ae1 BUG-QA-19-3: residual fill trim 0.12->0.10 (total fill 0.28 w/ hemi 0.18) deepens soft shadows toward the ref studio read; sun 1.6 unchanged so tops stay unclipped. Was 0.12 (#29953696). // flat floor only (#29953696: hemisphere now carries the fill)
/** Hemisphere fill (#29953696 Lane 1, TOP MISSION A.4): the reference
 *  is a bright studio rig — white sky bounce onto top faces, pale blue-
 *  grey bounce off the floor onto flanks — so wall flanks never go
 *  flat-black in shadow and white stays white. Sky #ffffff matches the
 *  sunlit top read, ground #dfe6ee (floor bounce) lifts shaded flanks
 *  without greying them. Total fill (hemi + residual ambient) stays
 *  < 0.35 so the sun keeps modelling the forms. Pure colour constants:
 *  SceneSetup wires `<hemisphereLight args={[SKY, GROUND, INTENSITY]} />`. */
export const HEMISPHERE_SKY_COLOR = '#ffffff';
export const HEMISPHERE_GROUND_COLOR = '#dfe6ee';
export const HEMISPHERE_LIGHT_INTENSITY = 0.18; // #29953761 Lane 1 QA @cf72ae1 BUG-QA-19-3: shadows still lighter than ref at 0.20 — 0.20->0.18 (total fill 0.28, sun 1.6 unchanged) deepens cast shadows ~13% toward the ref studio read. Was 0.20 (#29953759). // #29953759 Lane 1 QA @9638425 BUG-QA-963-3: cast shadows still lighter than the ref studio read at 0.24 — 0.24->0.20 (total fill 0.32, sun 1.6 unchanged) deepens floor shadows a further ~10%; tops stay <250 (lum pins). Was 0.24 (#29953757). // #29953757 Lane 1 QA @755e6ec BUG-QA-755-1: 0.30->0.24 — less fill => deeper, more visible cast shadows approaching the ref studio read (total fill 0.36 still sun-modelled, flanks lift retained). Was 0.30 (#29953738 flank lift from 0.22 #29953696).
/** Sun shadow-map resolution. #29953719 Lane 1 (TOP MISSION B re-measure
 *  at HEAD b5b6983, hyrulecastle RTX 2060): quiet-slot fps-probe idle +
 *  driving now sit at median 16.7ms / p95 16.8ms desktop AND mobile —
 *  the lone remaining spike source is each 2048^2 refresh pass itself
 *  (~24/s while driving post-30Hz-cap), which under concurrent-lane GPU
 *  contention is what pushed QA's desktop p95 to 33.3ms. 1024^2 quarters
 *  the texel writes of every refresh; at the settled +/-30u shadow box
 *  one texel grows 0.029u->0.059u — still sub-pixel at the shipped 720p
 *  overview (~2 screen-px/texel) and the reference's soft studio shadows
 *  (PCFSoft, radius streaks measured) have no recoverable detail below
 *  that pitch, so the cut is invisible side-by-side. Same every-refresh
 *  saving desktop+mobile; DPR/heartbeat/gate logic untouched. */
export const SUN_SHADOW_MAP_SIZE = 1024;
export const SUN_SHADOW_BIAS = -0.0004;
/** Blur passed to `pmrem.fromScene(new RoomEnvironment(), blur)` when
 *  building the bundled studio environment map in `SceneSetup`. */
export const ENVIRONMENT_BLUR = 0.04;
/** Physics ground slab position/thickness (`SceneSetup`): the
 *  collider half-extents are `[side/2, halfThickness, side/2]` at
 *  `PHYSICS_GROUND_Y` — a 0.2u slab whose top face sits at y=0. */
export const PHYSICS_GROUND_HALF_THICKNESS = 0.1;
export const PHYSICS_GROUND_Y = -0.1;
/** Raycast-plane Y in `SceneSetup` — sits just under the physics top
 *  face so mouse-pan raycasts read the ground the tank drives on. */
export const RAYCAST_PLANE_Y = -0.05;
/** Grid-helper vertical offset in `SceneSetup` — just under the
 *  physics top face so the fine tile lines never z-fight the floor. */
export const GRID_HELPER_Y = -0.01;
export const SUN_SHADOW_HALF_EXTENT = 40; // #29953735: 30->40 — covers the (26,22,26) overview footprint (horiz ≈26.3u / vert ≈28.8u @16:9) + pan + throw + margin (see cameraViewHalfExtents)
/** On-demand shadow-map refresh (#29953683 Lane 1, TOP MISSION B tail):
 *  three re-renders the 2048px sun shadow map EVERY frame by default
 *  (`shadowMap.autoUpdate`), even with the scene frozen — the brief's
 *  named suspect for 'very slow/laggy' at 1.5x DPR. The Canvas now sets
 *  `shadowMap.autoUpdate=false` and SceneSetup flags `needsUpdate=true`
 *  only when `shadowRefreshDue` says something cast into the frame
 *  actually changed: the local tank moved/turned (or its visual juice
 *  springs are still oscillating — see SHADOW_JUICE_AMP), any remote
 *  peer is active (pose-timestamp advanced — RemoteTanks owns the
 *  flag), a shell is live, or the sun rig crossed a snap cell (walls
 *  streamed). The HEARTBEAT floor re-renders at least this often so
 *  dummy-turret sweeps (no position signal on their own) and any
 *  missed signal self-heal instead of freezing a shadow forever.
 *  Pure decision + unit-tested; the wiring is source-guarded. */
export const SHADOW_HEARTBEAT_SECONDS = 0.5;
/** Minimum spacing between shadow-map refreshes while casters move
 *  (#29953718 Lane 1, BUG-QA131-1): the gate used to flag needsUpdate
 *  EVERY frame a caster moved — a large sun-map re-render inside an
 *  already vsync-bound 59.9fps frame, which is exactly the desktop
 *  p95 spike (33.3ms) QA measured under load while the idle probe sat
 *  clean at 16.8ms. Live probe this run (hyrulecastle RTX 2060,
 *  driving): 381 refreshes / 8s ≈ 48/s with ZERO frames over 20ms on
 *  an unloaded GPU — so under concurrent-lane load each re-render
 *  pushes a frame past budget. Capping refreshes at 30Hz (one map
 *  per 33ms) leaves headroom for the colour pass; a caster at tank
 *  speed smears its shadow by ≤0.3u between refreshes (sub-texel at
 *  the ±30u box is 0.03u, so this is a soft shadow trailing ~10
 *  texels for 33ms — invisible in the reference's soft-shadow read
 *  and self-healing at the heartbeat). Motion asks inside the window
 *  are DEFERRED (expiry still refreshes), never dropped. */
export const SHADOW_MIN_INTERVAL_SECONDS = 1 / 30;
/** Juice amplitude (rad / scale units) under which a settled spring is
 *  treated as at-rest for shadow purposes: below this the visual
 *  shadow displacement is sub-texel at SUN_SHADOW_MAP_SIZE over the ±30u box
 *  (~0.06u/texel at 1024px), so skipping the refresh is invisible. */
export const SHADOW_JUICE_AMP = 0.002;
/** Per-frame local-motion epsilon: Rapier bodies jitter at rest
 *  (contact solver micro-motion ~1e-4 u/frame) and the juice-free yaw
 *  read carries float noise; below this a parked tank is parked.
 *  0.001u/frame = 0.06u/s — a genuinely creeping tank still crosses
 *  it every frame, and the 0.5s heartbeat covers anything slower. */
export const SHADOW_MOTION_EPSILON = 0.001;
export interface ShadowMotionState {
  localX: number; localZ: number; localYaw: number;
  rigKey: string; peerActive: boolean; shellLive: boolean;
  juiceAmp: number; nowSeconds: number;
  lastRefreshSeconds: number;
}
export function shadowRefreshDue(s: ShadowMotionState): boolean {
  // First frame (nothing stamped yet) always renders: without a map
  // the first frame is unshadowed. The caller seeds lastRefreshSeconds
  // = -Infinity; a poisoned clock reads as due (fail-open to the
  // old every-frame behaviour, never a permanently frozen frame).
  if (!(s.nowSeconds - s.lastRefreshSeconds >= 0)) return true;
  // 30Hz cap (BUG-QA131-1): every refresh flavour — motion, peers,
  // shells, juice, heartbeat — waits out the minimum interval since
  // the last stamp before the 2048px map re-renders again.
  if (s.nowSeconds - s.lastRefreshSeconds < SHADOW_MIN_INTERVAL_SECONDS) return false;
  if (s.peerActive || s.shellLive) return true;
  if (Math.abs(s.localX) > SHADOW_MOTION_EPSILON || Math.abs(s.localZ) > SHADOW_MOTION_EPSILON || Math.abs(s.localYaw) > SHADOW_MOTION_EPSILON) return true;
  if (Number.isFinite(s.juiceAmp) && Math.abs(s.juiceAmp) > SHADOW_JUICE_AMP) return true;
  if (s.nowSeconds - s.lastRefreshSeconds >= SHADOW_HEARTBEAT_SECONDS) return true;
  return false;
}
export const SUN_SHADOW_FAR = 80;
/** Widest viewport aspect the shadow box is grown for (32:9 super-
 *  ultrawide). Beyond this the box stops growing — shadows at the
 *  extreme frame edge are an accepted clip, not a reason to keep
 *  diluting shadow-map resolution for every aspect. */
export const SUN_SHADOW_MAX_ASPECT = 32 / 9;
/** Shadow half-extent the visible frame needs at `aspectRatio` for
 *  camera `offset` (default: the design offset):
 *  `SUN_SHADOW_HALF_EXTENT` at ordinary aspects, grown for wider
 *  viewports so wall/tank shadows still cover the frame corners
 *  (the horizontal ground half-extent at 32:9 is ~38.7u — past the
 *  static ±30u box, which silently clipped shadows there), and for
 *  the portrait pull-back offset (SceneSetup passes
 *  cameraOffsetForAspect(aspect) so a phone's wider footprint —
 *  ground half-extents ≈47u/38u in the shadow camera's rotated frame
 *  at 390x844 — stays covered). Capped at SUN_SHADOW_MAX_ASPECT;
 *  an invalid aspect (≤0 / NaN / ±∞) falls back to the 16:9 design
 *  aspect. Always ≥ SUN_SHADOW_HALF_EXTENT. */
export function sunShadowHalfExtentForAspect(aspectRatio: number, offset: THREE.Vector3 = BASE_CAMERA_OFFSET): number {
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : CAMERA_DESIGN_ASPECT;
  const capped = Math.min(safeAspect, SUN_SHADOW_MAX_ASPECT);
  const { horizontal, groundVertical } = cameraViewHalfExtents(capped, offset);
  return Math.max(SUN_SHADOW_HALF_EXTENT, Math.ceil(Math.max(horizontal, groundVertical) + 5));
}
export const SUN_SNAP = 1; // world-unit grid the sun rig snaps to
export function sunRigForTarget(x: number, z: number): {
  lightPosition: [number, number, number];
  targetPosition: [number, number, number];
} {
  // QA BUG-14: a NaN/Infinity world position (physics hiccup) must not poison
  // the light forever — treat it as the origin cell for that frame.
  const safeX = Number.isFinite(x) ? x : 0;
  const safeZ = Number.isFinite(z) ? z : 0;
  const sx = Math.round(safeX / SUN_SNAP) * SUN_SNAP;
  const sz = Math.round(safeZ / SUN_SNAP) * SUN_SNAP;
  return {
    lightPosition: [sx + SUN_OFFSET[0], SUN_OFFSET[1], sz + SUN_OFFSET[2]],
    targetPosition: [sx, 0, sz],
  };
}

export const USE_ORTHOGRAPHIC_CAMERA = false;
export const ORTHO_CAMERA_ZOOM = 38; // tighter iso framing, matching the perspective path's closer view
export const ORTHO_NEAR_CLIP = 0.1;
export const ORTHO_FAR_CLIP = 1000;

// ... (rest of constants)

// (Deleted #29953622 Lane 1: the pre-pan-basis per-axis pan caps
// and reference-aspect leftover — zero consumers; the live pan clamp is
// MAX_WORLD_PAN_DISTANCE above.)

// =====================================================================
// Visual Offsets (Relative Positioning)
// =====================================================================
export const NAME_TAG_Y_OFFSET = BODY_HEIGHT + TURRET_HEIGHT + 0.5; // May need slight adjustment if body rounding affects perceived height

// Quieter nameplates (QA P3 @ca83ceb: "bold floating nameplates less
// minimal"). The old tag was a 2.4u-wide (1.6x the 1.5u hull) near-black
// #10151d slab with a heavy 0.85-alpha halo at full opacity — at the
// pulled-back 45° overview it shouted louder than the tank itself and
// the reference tanks carry NO floating labels at all. Keep names
// legible for multiplayer identification, but shrink the sprite to
// just over hull width, soften the ink to slate, thin the halo, cap
// peak opacity, and shrink-to-fit long names inside the canvas so a
// long peer name never overflows its pill. Pinned by unit test.
export const NAME_TAG_CANVAS_WIDTH = 512;
export const NAME_TAG_CANVAS_HEIGHT = 128;
export const NAME_TAG_WIDTH = 1.3; // world units (was 2.4, then 1.7 — #29953614: QA @002970d lists nameplates as a P3 visual nit and the reference tanks carry NO labels; narrower than the hull now)
export const NAME_TAG_HEIGHT = NAME_TAG_WIDTH * (NAME_TAG_CANVAS_HEIGHT / NAME_TAG_CANVAS_WIDTH); // 0.325u, canvas aspect
export const NAME_TAG_FONT_PX = 40; // canvas font size (was 56, then 44)
export const NAME_TAG_FONT_WEIGHT = 500; // medium (was 700 bold, then 600)
export const NAME_TAG_TEXT_COLOR = '#5a6575'; // softer slate ink (was near-black #10151d, then #3d4654)
export const NAME_TAG_HALO_COLOR = 'rgba(255,255,255,0.45)'; // (was 0.85 alpha, then 0.5)
export const NAME_TAG_HALO_LINE_WIDTH_PX = 5; // (was 10, then 6)
export const NAME_TAG_MAX_OPACITY = 0.7; // peak sprite opacity parked (was 1, then 0.85)
// Tag while the tank is MOVING (QA P3 @002970d "nameplates clutter"): the
// old local tag vanished outright while driving and the remote tag never
// faded at all (hardcoded `visible` in RemoteTanks) — so moving remote
// tanks shouted a full-opacity label forever. Now local + remote share
// one moving state: dim to this fraction of peak instead of vanishing
// (multiplayer ID still readable, no longer the loudest thing above the
// hull). Pinned by unit test; PlayerNameTag also floors the dimmed
// opacity so a tag mid-fade never pops.
export const NAME_TAG_MOVING_OPACITY = 0.35; // fraction of NAME_TAG_MAX_OPACITY while moving
export const NAME_TAG_MAX_TEXT_WIDTH_FRACTION = 0.88; // text may use at most this share of canvas width
// RemoteTanks name-tag motion verdict: ground-speed threshold (u/s)
// above which a moving remote's tag dims, and the EMA rate (1/s) that
// smooths sampled-pose speed so a parked tank's tag never flickers at
// the threshold. Both were private literals in RemoteTanks (0.5 / the
// inline `delta * 6`) — single-sourced here so the local twin's
// moving verdict and the remote one tune together. Pinned by unit test.
export const NAME_TAG_MOVING_SPEED_UPS = 0.5;
export const NAME_TAG_SPEED_EMA_RATE = 6; // EMA rate 1/s: speedEma += (inst-ema)*min(1, delta*rate)

/** One EMA step of sampled ground speed (RemoteTanks name-tag motion
 *  verdict): closes `min(1, delta*rate)` of the gap to the instantaneous
 *  speed, so the verdict settles at the same wall-clock rate at any
 *  frame rate (the dampingFactor class). Invalid input never NaNs the
 *  verdict: non-finite inst/ema delta -> 0 step (keep ema), over-age
 *  delta clamps to a full step, negative delta/rate -> 0 step. Pure. */
export function nameTagSpeedEmaStep(
  ema: number,
  instSpeedUps: number,
  deltaSeconds: number,
  rate: number = NAME_TAG_SPEED_EMA_RATE,
): number {
  if (!Number.isFinite(ema)) return 0;
  if (!Number.isFinite(instSpeedUps)) return ema;
  if (!(deltaSeconds > 0) || !(rate > 0)) return ema;
  return ema + (instSpeedUps - ema) * Math.min(1, deltaSeconds * rate);
}

// Decluttered desktop HUD anchor (QA P3 @ca83ceb, last visual nit:
// "bottom-center P2P+hint pills slightly crowded"). Desktop used to
// stack the P2P pill at bottom:52 directly above the hint pill at
// bottom:14 — two centred pills ~38px apart read as one crowded blob
// in the reference-minimal HUD. The p2p pill now anchors top-centre
// (the SAME centred slot the touch layout already uses, p2pTopPx) at a
// fixed 14px inset so it clears the top-left name pill and never
// collides with the scoreboard or kill feed: at 1280x800 the centred
// pill (~510px wide) spans ~385..895px while the name pill ends
// ~330px and the scoreboard starts ~1098px, and the desktop kill feed
// (top:86, right edge) sits below the 14+~38px pill rather than under
// it. Pure constant so the geometry is unit-pinned; the smoke E2E
// asserts the live boxes do not overlap.
export const DESKTOP_P2P_TOP_PX = 14;

/** Shrink-to-fit font size for a name tag: `baseFontPx` when the
 *  measured text fits within `maxFraction` of the canvas, else scaled
 *  down proportionally (floored, never below 12px so even a very long
 *  name stays just legible instead of vanishing). Invalid/empty
 *  measurements (0/NaN/negative text or canvas width) read as "fits"
 *  and return the base size — a transient measure glitch must never
 *  blow the tag up or blank it. */
export function fitNameTagFontPx(textWidthPx: number, canvasWidthPx: number = NAME_TAG_CANVAS_WIDTH, baseFontPx: number = NAME_TAG_FONT_PX, maxFraction: number = NAME_TAG_MAX_TEXT_WIDTH_FRACTION): number {
  const base = Number.isFinite(baseFontPx) && baseFontPx > 0 ? baseFontPx : NAME_TAG_FONT_PX;
  const frac = Number.isFinite(maxFraction) && maxFraction > 0 && maxFraction <= 1 ? maxFraction : NAME_TAG_MAX_TEXT_WIDTH_FRACTION;
  if (!Number.isFinite(textWidthPx) || !Number.isFinite(canvasWidthPx) || textWidthPx <= 0 || canvasWidthPx <= 0) return base;
  const avail = canvasWidthPx * frac;
  if (textWidthPx <= avail) return base;
  return Math.max(12, Math.floor(base * (avail / textWidthPx)));
}

/** Opacity for a floating name tag: full when its owner is parked
 *  (`visible`), 0 when driving — but reached over `fadeSeconds` from
 *  the OTHER end (see `nameTagOpacityAt`), not a binary toggle. The
 *  old `visible={!isMoving}` prop snapped the sprite on/off in one
 *  frame the instant the tank started/stopped (visible pop above the
 *  hull, same snap class as the notice/kill-feed snap-offs
 *  #29953569/#29953571 — only now in 3D).
 *  `visible` is the TARGET state after the flip: e.g. parked->driving
 *  passes `visible=false`, and opacity eases 1 -> 0. (Original
 *  #29953572 helper inverted this — it treated `visible` as the START
 *  state, so every flip faded the wrong way and settled inverted;
 *  steady states were only right before the first flip, which is why
 *  spawn screenshots never showed it. Caught in #29953573 by
 *  simulating the flip sequence: age0 must be the pre-flip value.)
 *  Unified invalid-input policy (matches noticeOpacity/treadOpacity):
 *  NaN/negative age is a transient glitch -> the PRE-FLIP opacity (a
 *  fresh show never renders invisible, a fresh hide never pops to the
 *  opposite end); +Infinity age -> the target opacity (elapsed). */
export const NAME_TAG_FADE_SECONDS = 0.25;

/** Name-tag opacity `ageSeconds` after the last visibility flip TO
 *  `visible` (the post-flip target state). `fadeSeconds` invalid
 *  (<=0 — except a deliberate 0 == hard cut — NaN/±Infinity) falls back
 *  to `NAME_TAG_FADE_SECONDS`, never to never-fade. `fadeSeconds=0`
 *  keeps the old binary behaviour (target immediately). */
export function nameTagOpacity(ageSeconds: number, visible: boolean, fadeSeconds: number = NAME_TAG_FADE_SECONDS): number {
  const end = visible ? 1 : 0;
  if (fadeSeconds === 0) return end; // deliberate hard cut (legacy)
  const fade = Number.isFinite(fadeSeconds) && fadeSeconds > 0 ? fadeSeconds : NAME_TAG_FADE_SECONDS;
  const start = visible ? 0 : 1; // pre-flip value: the opposite end
  if (Number.isNaN(ageSeconds) || ageSeconds < 0) return start;
  if (ageSeconds === Infinity) return end;
  if (ageSeconds >= fade) return end;
  return start + (end - start) * (ageSeconds / fade);
}

/** Name-tag opacity from timestamps: `changedAtSeconds` is the
 *  performance-clock stamp of the last flip (see nowSeconds), `nowSecondsValue`
 *  is the current time on the SAME clock. Ages clamp via
 *  noticeAgeSeconds (mixed-clock/negative -> 0 -> start opacity), so a
 *  poisoned stamp holds the start value for that frame instead of
 *  popping to the end value. */
export function nameTagOpacityAt(changedAtSeconds: number, nowSecondsValue: number, visible: boolean, fadeSeconds: number = NAME_TAG_FADE_SECONDS): number {
  return nameTagOpacity(noticeAgeSeconds(changedAtSeconds, nowSecondsValue), visible, fadeSeconds);
}

/** Sprite opacity for a name tag frame: `baseOpacity` (0..1, from
 *  nameTagOpacityAt — 1 parked / 0 driving) scaled so the settled
 *  DRIVING state is NAME_TAG_MOVING_OPACITY (a dim ghost of the label,
 *  not 0 = vanished) while the settled PARKED state stays full:
 *  `moving + (parked-moving) * base`. The fade between the two still
 *  rides NAME_TAG_FADE_SECONDS via baseOpacity, so start/stop eases
 *  in place instead of popping. Invalid inputs clamp: non-finite
 *  base -> 1 (parked, the safe legible end); out-of-range base clamps
 *  to [0,1]; a poisoned moving fraction falls back to the default. */

// ---------------------------------------------------------------------
// Floating HP bar above every tank (#29953745 Lane 1, human directive
// 2026-12-15): small billboarded bar over player/remote/dummy tanks —
// green -> amber -> red as hp falls, only when damaged for the LOCAL
// player (the HUD pill already shows local hp) and ALWAYS for
// enemies/dummies/remotes (their hp is otherwise only in the tiny
// scoreboard). No shield system exists yet (zero `shield` hits in
// src/ at this slice), so the shield segment is plumbed at honest
// zero: `hpBarView().shieldFrac` is 0 and when a future shield pool
// lands it fills a second segment without re-touching TankModel.
// Zero-alloc in useFrame: owners write the pure view into refs; the
// bar itself is 2 pooled planes under a quaternion-copied billboard
// group (see TankModel).
export const HP_BAR_WIDTH = 1.1; // world units — narrower than BODY_WIDTH 1.62, sits over the turret
export const HP_BAR_FILL_HEIGHT = 0.09; // fill plane height inside the track
export const HP_BAR_TRACK_HEIGHT = 0.14; // shared dark backing plane height
export const HP_BAR_Y_OFFSET = NAME_TAG_Y_OFFSET + NAME_TAG_HEIGHT; // clears the name tag (tag centre + half height)
/** Fill threshold fractions (of maxHp): >0.35 green (mirrors the HUD
 *  pill's hp>35 rule), >0.15 amber, else red. Pinned by unit test. */
export const HP_BAR_AMBER_BELOW = 0.35;
export const HP_BAR_RED_BELOW = 0.15;
export const HP_BAR_HEALTHY_COLOR = STATUS_OK_COLOR; // '#2ecc71' — same green as the HUD online dot
export const HP_BAR_MID_COLOR = BURST_WALL_COLOR; // '#f5a623' amber — already single-sourced
export const HP_BAR_LOW_COLOR = STATUS_ERROR_COLOR; // '#e74c3c' — same red as HUD low-hp + burst-tank
export const HP_BAR_TRACK_COLOR = '#2b3440'; // HUD_PILL_TEXT_COLOR hex — dark backing readable on the white floor/trucks
export const HP_BAR_OPACITY = 0.9; // near-opaque: readable vs bright floor, not a solid slab
/** Shield segment colour (future pool; see hpBarView). Sky-blue, NOT
 *  the hull blue family? — shield reads as an energy overlay, so a
 *  pale cyan distinct from every tank colour. Unused at frac 0. */
export const HP_BAR_SHIELD_COLOR = '#5dade2';

/** Pure floating-bar view: fraction + colour + visibility for one
 *  tank. `fraction` clamps to [0,1] of maxHp (invalid hp/maxHp ->
 *  frac 0 = empty-but-present for always bars; never NaN). `color`
 *  steps green > amber > red at HP_BAR_AMBER_BELOW/RED_BELOW of the
 *  fraction. `visible`: always-bar owners (remotes/dummies/enemies)
 *  show even at full; the local player shows only when damaged
 *  (`showAlways=false` + fraction >= 1 hidden) — a full local bar
 *  would duplicate the HUD pill forever. `shieldFrac` is honest 0
 *  until a shield pool exists (no shield state at this slice). */
export interface HpBarView { fraction: number; color: string; visible: boolean; shieldFrac: number }
export function hpBarView(hp: number, maxHp: number = MAX_HP, showAlways: boolean = false): HpBarView {
  const max = Number.isFinite(maxHp) && maxHp > 0 ? maxHp : MAX_HP;
  const frac = Number.isFinite(hp) ? Math.min(1, Math.max(0, hp / max)) : 0;
  const color = frac > HP_BAR_AMBER_BELOW ? HP_BAR_HEALTHY_COLOR : frac > HP_BAR_RED_BELOW ? HP_BAR_MID_COLOR : HP_BAR_LOW_COLOR;
  const visible = showAlways ? true : frac < 1;
  return { fraction: frac, color, visible, shieldFrac: 0 };
}

export function nameTagSpriteOpacity(baseOpacity: number, movingOpacity: number = NAME_TAG_MOVING_OPACITY): number {
  const base = Number.isFinite(baseOpacity) ? Math.min(1, Math.max(0, baseOpacity)) : 1;
  const dim = Number.isFinite(movingOpacity) ? Math.min(1, Math.max(0, movingOpacity)) : NAME_TAG_MOVING_OPACITY;
  return dim + (1 - dim) * base;
}

/** How long a destroyed tank shrinks away (1 -> 0) and, on respawn, grows
 *  back (0 -> 1). The old renders were binary: `RemoteTanks` set
 *  `group.visible = pose.alive` (pop out/in) while local/dummy tanks
 *  never hid at all — a dead dummy stayed fully solid and collidable
 *  until it teleported back on respawn. Ease from the alive-flip stamp
 *  (same performance clock as the name tag) instead — see
 *  `destroyedScaleAt` (#29953574). */
export const DESTROYED_FADE_SECONDS = 0.35;

/** Uniform scale for a tank `ageSeconds` after its last alive flip TO
 *  `alive` (post-flip TARGET — same contract as `nameTagOpacity`):
 *  flipping to dead eases 1 -> 0, flipping alive eases 0 -> 1, pinned
 *  at the target once the window elapses (steady states render exactly
 *  as before). Wiring rule: at scale 0 the group is hidden AND must be
 *  excluded from collisions/hit tests by callers (a 0-scale group with
 *  a live Rapier collider still blocks shells — `Tank` handles that via
 *  its `dead` prop). Unified invalid-input policy: NaN/negative age
 *  holds the PRE-FLIP scale; +Infinity lands on the target; invalid
 *  fade (<=0 except a DELIBERATE 0 = hard cut, NaN/±Infinity) falls back
 *  to `DESTROYED_FADE_SECONDS`. */
export function destroyedScale(ageSeconds: number, alive: boolean, fadeSeconds: number = DESTROYED_FADE_SECONDS): number {
  const end = alive ? 1 : 0;
  if (fadeSeconds === 0) return end; // deliberate hard cut (legacy)
  const fade = Number.isFinite(fadeSeconds) && fadeSeconds > 0 ? fadeSeconds : DESTROYED_FADE_SECONDS;
  const start = alive ? 0 : 1; // pre-flip value: the opposite end
  if (Number.isNaN(ageSeconds) || ageSeconds < 0) return start;
  if (ageSeconds === Infinity) return end;
  if (ageSeconds >= fade) return end;
  return start + (end - start) * (ageSeconds / fade);
}

/** `destroyedScale` from timestamps on the performance clock (see
 *  nowSeconds): ages clamp via `noticeAgeSeconds`, so a poisoned/mixed
 *  clock holds the pre-flip scale for that frame instead of popping. */
export function destroyedScaleAt(changedAtSeconds: number, nowSecondsValue: number, alive: boolean, fadeSeconds: number = DESTROYED_FADE_SECONDS): number {
  return destroyedScale(noticeAgeSeconds(changedAtSeconds, nowSecondsValue), alive, fadeSeconds);
}
export const TURRET_GROUP_Y_OFFSET = BODY_HEIGHT / 2 + 0.01; // Position relative to center now body origin is center
export const TURRET_GROUP_Z_OFFSET = -0.2;
// BARREL_Z_OFFSET already defined above
export const COLLIDER_Y_OFFSET = 0; // Collider center aligns with body center


// =====================================================================
// Maze walls: deterministic generator in src/lib/maze.ts (legacy random-wall
// constants removed)
// =====================================================================
// Pale studio grey (#29953670/#29953677 Lane 1, side-by-side vs
// arena-view.jpg): the reference walls are LIGHT grey slabs — top faces
// near-white, sides a step darker — separated from the white floor by
// their soft cast shadows, NOT by a dark fill. The darker #8b95a3 read
// as heavy mid-grey bars; #a9b2bd (prior slice) still rendered as
// distinctly blue-grey slabs in the RTX 2060 fps-probe frame while the
// reference slabs are near-white pale neutral grey. #bcc5cf moves to
// that reference lightness (sun-lit top face reads whiter still) while
// staying clearly below the #c9d1db grid lines and >=0.20 below white
// (contrast pinned by unit test, so a silent regress dark is caught).
// Earlier pale-wash QA (@ca83ceb/#d9dde2) was at the old tight camera;
// at the shipped 45° overview the reference proportion is the pale slab.
export const WALL_COLOR = '#a2a8ab'; // #29953710 census step: HEAD fps frame flanks median (210,214,219) B-R+9 vs ref flanks ~203-210 B-R~8; tops median 247 vs ref ~240 (2.4% clipped). One albedo step at same B-R band: #a9b0b4 lum .676 -> #a2a8ab lum .652 (rendered ~ -6 lum: flanks ~206, tops ~241). Prior #29953697: neutral-warm de-blue from #9fb0c0 at SAME 0.68 luminance.

/** RENDERED wall thickness (world units) — the visual-slim split
 *  (#29953679 Lane 1 follow-up, side-by-side vs arena-view.jpg): every
 *  prior slice noted the slabs still read as fat bars because the
 *  rendered footprint equalled the generator's 1.4u collider thickness.
 *  The reference slabs are slim uprights — narrow face, flat top, ends
 *  pillowed — spanning well under half a maze cell. 0.9u is ~64% of the
 *  collider footprint (and ~15% of the 6u cell): slim against the tank
 *  (1.62u hull width / 2.05u hull depth) and the 21.8u camera span,
 *  while the corner radius below (0.55 clamped to half-thickness = 0.45
 *  effective) still leaves straight flank runs. The thin axis is the
 *  SMALLER of sx/sz (walls are always axis-aligned runs), so the
 *  centreline and the long run length are preserved exactly — the
 *  visual sits centred on the collider centreline. #29953691:
 *  0.9->0.72u (51% of the 1.4u collider, 0.34u inset/side) — at the
 *  45° overview the 0.9u face (top+side projected) still read as a
 *  fat bar vs the reference's narrow upright slabs; 0.72 keeps the
 *  bullnose clamp (radius 0.36 = half-face, ends pillowed). #29953720
 *  Lane 1 (TOP MISSION A re-measure, side-by-side fps-13125a3 vs
 *  arena-view.jpg): QA still flags the slabs cream/chunkier than the
 *  reference's slim grey uprights — at the shipped 45° overview the
 *  0.72u face (top + flank projected) still reads ~2x the reference
 *  slab face against the 1.62u hull. 0.72->0.60u (43% of the 1.4u
 *  collider, 0.40u inset/side, 10% of the 6u cell) — still well inside
 *  the collider face, centreline + run length exact. PRESENTATION ONLY:
 *  colliders (MazeField RigidBody/CuboidCollider from the full
 *  generator box), shells and the radar all keep the 1.4u box
 *  (maze.ts is Lane-0 owned; radar reads WallBox directly), and the
 *  rendered face stays INSIDE the collider face on both sides
 *  (0.25u inset per side), so the maze stays honest — a tank or shell
 *  still stops 0.25u before the visible face, never pokes through it.
 *  A degenerate/zero thin axis stays degenerate (falls back to the
 *  sharp-box path in wallPresentationSize), never grows a wall.
 *  Single-sourced here like WALL_COLOR so the look is unit-pinnable.
 *  #29953725 Lane 1 (TOP MISSION A, crops vs arena-view.jpg): step
 *  back 0.6->0.9u paired with WALL_PRESENTATION_SEGMENT_LENGTH — the
 *  0.6u endless run read as a tall thin SLAT whose end face
 *  (~0.36xheight, a vertical slit) dominated the read, while the
 *  reference foreground slab is a near-square-faced BLOCK (thickness
 *  ~0.8xheight, visible flat end). 0.9u is still 64% of the 1.4u
 *  collider (0.25u inset/side), so nothing pokes through the face. */
export const WALL_PRESENTATION_THICKNESS = 0.75; // #29953741 Lane 1 QA @a324115 (human #1 directive tail): 0.9x1.65 end face (0.55 ratio) read as thick towering bars vs ref slim slabs (~0.5x height, flat end). 0.75x1.5 (0.50 ratio), still 54% of the 1.4 collider. Was 0.9 (#29953725).

/** Footprint corner radius of maze walls (world units). Same-pose
 *  discriminator crop (#29953711 Lane 1, ref wall ends in the top band +
 *  foreground lower-right slab vs our fresh HEAD frame): the reference
 *  end faces are FLAT slabs with only a small corner radius (~15-20% of
 *  the face thickness) and a thin bright bevel rim under a wide flat
 *  top — every end reads as a cut rectangular block. Ours clamped the
 *  old 0.55 cap to half the slim 0.72u face (=0.36), turning every end
 *  into a semicircular pill/capsule end — the 'fat blobby bars' read.
 *  0.18 restores flat end faces with gently rounded corners, well
 *  inside both the 0.72u presentation face (25%) and the 1.4u collider
 *  (13%); the #29953672 'chunky bullnose' reading was at the old camera
 *  where the 1.4u collider footprint rendered and ends were compared
 *  at thumbnail scale. Applies to the XZ footprint corners only (the
 *  top stays flat — see WALL_BEVEL_SIZE). Presentation only: colliders
 *  and radar keep the full generator box. #29953720: 0.18->0.09 (15% of
 *  the new 0.60u face) paired with the halved bevel below — the ref end
 *  faces are near-square cut blocks, and at 0.18 the arc still read as
 *  a pillowed capsule end in the fps-13125a3 side-by-side.
 *  #29953725: 0.09->0.18 (20% of the restored 0.9u face) — the 0.09
 *  cap on the 0.6u slat made ends read as sharp cut sticks; at 0.18
 *  the block ends pillow gently like the reference cut blocks. */
export const WALL_CORNER_RADIUS = 0.15; // #29953741: 0.18->0.15 (20% of the new 0.75u face — keep the flat-end proportion, never pill). Was 0.18 (#29953725).

/** PRESENTATION height of rendered maze walls (world units). QA P3
 *  @002970d (screenshot vs docs/reference/arena-view.jpg): the walls
 *  read as low pale kerbs around the tank instead of the reference's
 *  chunky waist-high studio blocks — the reference wall faces stand
 *  ~0.40 of a 6u maze cell tall (~2.4u face + ~0.35u soft shadow throw
 *  ≈ 50px of a 1125px frame) while ours rendered at maze.WALL_HEIGHT
 *  2.2u (≈28px of 800px incl. shadow), PLUS the RoundedBox corner
 *  radius eats the top of that short face. 3.2u restores the reference
 *  proportion (face ≈0.53 of a cell; measured tank silhouette stays
 *  ≈8–10% of frame height because walls never overlap the tank proxy
 *  — see the framing test). PRESENTATION ONLY: the physics collider
 *  and radar keep using the generator's WallBox size (maze.ts is
 *  Lane-0/net-ipfs owned) — RoundedWall sits the taller visual on the
 *  SAME ground footprint (y centre = presentationHeight/2), so shells
 *  still stop exactly at the visible wall footprint and the maze
 *  stays honest. Taller than the 2.2u generator box is safe: nothing
 *  flies over walls, and the extra height only reads as mass.
 *  (The #29953679 visual-slim split — WALL_PRESENTATION_THICKNESS —
 *  applies the same presentation-only logic on the thin axis: the
 *  rendered slab is slimmer than its collider, centred on the same
 *  centreline. Heights here are unchanged at 1.65u ≈ 1.5× tank.) */
export const WALL_PRESENTATION_HEIGHT = 1.5; // #29953741: 1.65->1.5 (1.22x tank silhouette BODY_HEIGHT+TURRET_HEIGHT=1.23 — inside the 1.2-1.6x ref slab band, lower edge; was 1.34x towering). Presentation only (collider/radar keep generator box).

/** Presentation segment length (#29953725 Lane 1, TOP MISSION A): the
 *  reference maze reads as SHORT BLOCKS (~2.4x their face thickness,
 *  near-square end faces, shadow seams between blocks) — see the
 *  foreground right slab in arena-view.jpg — never as one endless
 *  bar. The generator merges runs across cells, so a single rendered
 *  wall could read as a 12u+ bar. `wallPresentationSegmentLengths`
 *  splits the LONG axis into <=3u blocks with a 0.25u gap (reads as a
 *  shadow seam, never a passable corridor: colliders keep the full
 *  generator run, so a tank still stops at the invisible seam — the
 *  visual gap is far narrower than a tank). PRESENTATION ONLY:
 *  MazeField colliders, shells and radar keep the full box; segment
 *  order/total span is preserved exactly (segments tile the run).
 *  Segment count is rounded so blocks stay near-equal instead of one
 *  full block + a stub. Pure — unit-pinned. */
export const WALL_PRESENTATION_SEGMENT_LENGTH = 3;
export const WALL_PRESENTATION_SEGMENT_GAP = 0.25;

/** Long-axis block breaks for a rendered wall run of length `run`:
 *  segment lengths (sum + gaps = run), each <=
 *  WALL_PRESENTATION_SEGMENT_LENGTH, near-equal. Degenerate runs
 *  (non-finite/<=0) keep one segment at the presentation thickness
 *  (same fallback class as wallPresentationSize). */
export function wallPresentationSegmentLengths(run: number): number[] {
  if (!Number.isFinite(run) || run <= 0) return [WALL_PRESENTATION_THICKNESS];
  const maxLen = WALL_PRESENTATION_SEGMENT_LENGTH;
  const gap = WALL_PRESENTATION_SEGMENT_GAP;
  const n = Math.max(1, Math.round((run + gap) / (maxLen + gap)));
  if (n === 1) return [run];
  const seg = (run - (n - 1) * gap) / n;
  if (!(seg > 0)) return [run];
  return Array.from({ length: n }, () => seg);
}

/** Flat-top upright wall slab caps (#29953670 Lane 1, reference remodel):
 *  reference maze walls are slim upright slabs with a FLAT top face and
 *  only the vertical corners pillowed — the old uniform RoundedBox read as
 *  "fat blobby bars" (rounded on every edge incl. the top) in the latest
 *  screenshot vs docs/reference/arena-view.jpg's pale slabs. So the
 *  rendered wall is a floor-based ExtrudeGeometry: rounded-rect footprint
 *  (radius = wallCornerRadius) extruded straight up to the presentation
 *  height, one shared material — the top face reads lighter than the
 *  sides from the sun alone (normals), exactly the reference read.
 *  Bevel stays OFF (a bevel would re-round the top edge); curve segments
 *  4 per corner = the mint reference pillow read without mesh blow-up.
 *  Geometry Y-up from the floor (see pooledWallSlabGeometry); callers seat
 *  it at y=0. Colliders untouched (full generator box in MazeField). */
export const WALL_CAP_CURVE_SEGMENTS = 6;

/** Top/bottom edge softening of the extruded wall slab (#29953670 follow-up,
 *  Lane 1). The reference slabs' top edges catch a bright rim highlight —
 *  a small bevel, NOT the old uniform RoundedBox's every-edge blob. The
 *  bevel is footprint-compensated inside `pooledWallSlabGeometry`: the
 *  extrude shape is inset by WALL_BEVEL_SIZE and its corner radius reduced
 *  by the same amount (three.js ExtrudeGeometry expands the contour by
 *  bevelSize and extends z by bevelThickness at both ends — verified
 *  against the pinned three build), so the rendered wall keeps the EXACT
 *  generator footprint (`wallPresentationSize`) and presentation height:
 *  the flat top face sits at y=WALL_PRESENTATION_HEIGHT inset by
 *  WALL_BEVEL_SIZE from the silhouette, exactly like the reference's flat
 *  top inside a softened rim. Colliders untouched (full generator box).
 *  #29953720: 0.12->0.06u with ONE bevel segment — the 3-segment 0.12
 *  rim ate 33% of the 0.72u face width on each side, so the flat top
 *  read as a narrow strip between two rolled edges (the cream-bar
 *  read in QA's side-by-side). A single-segment 0.06 chamfer leaves a
 *  wide flat top + one bright rim line, like the reference slabs.
 *  WALL_BEVEL_SEGMENTS is now actually threaded through
 *  pooledWallSlabGeometry (was a dead pin — the pool hardcoded 3). */
export const WALL_BEVEL_SIZE = 0.06;
export const WALL_BEVEL_SEGMENTS = 1;

/** Rendered size for a generator wall `size` [sx, sy, sz]: height
 *  replaced by WALL_PRESENTATION_HEIGHT and the THIN axis (the smaller
 *  of sx/sz — maze runs are axis-aligned) replaced by
 *  WALL_PRESENTATION_THICKNESS, centred on the same centreline
 *  (visual-slim split, #29953679 Lane 1). The long run axis passes
 *  through unchanged, so wall ends/run lengths stay exact and only
 *  the fat-bar face narrows (0.25u inset per side vs the collider).
 *  Pure — any non-finite altitude input is irrelevant; degenerate
 *  footprints (a non-finite/non-positive axis) keep the old fallback
 *  shape with that axis at the presentation thickness instead of
 *  propagating NaN into the geometry — a degenerate wall renders
 *  sharp/small rather than vanishing or exploding. A wall thinner
 *  than the presentation thickness is never fattened: min() keeps
 *  the smaller true thickness. */
export function wallPresentationSize(size: readonly [number, number, number]): [number, number, number] {
  const [sx, , sz] = size;
  const safeSx = Number.isFinite(sx) && sx > 0 ? sx : WALL_PRESENTATION_THICKNESS;
  const safeSz = Number.isFinite(sz) && sz > 0 ? sz : WALL_PRESENTATION_THICKNESS;
  if (safeSx <= safeSz) return [Math.min(safeSx, WALL_PRESENTATION_THICKNESS), WALL_PRESENTATION_HEIGHT, safeSz];
  return [safeSx, WALL_PRESENTATION_HEIGHT, Math.min(safeSz, WALL_PRESENTATION_THICKNESS)];
}

/** Effective RoundedBox radius for a wall of `size` [sx, sy, sz]: the cap
 *  clamped to half the smallest side (a RoundedBox radius above that is
 *  invalid geometry). Any non-finite / non-positive dimension yields 0
 *  (sharp box) instead of propagating NaN into the geometry — a degenerate
 *  wall renders sharp for that frame rather than vanishing. */
export function wallCornerRadius(size: readonly [number, number, number]): number {
  const [sx, sy, sz] = size;
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz)) return 0;
  if (sx <= 0 || sy <= 0 || sz <= 0) return 0;
  return Math.min(WALL_CORNER_RADIUS, sx / 2, sy / 2, sz / 2);
}

/** Instanced-maze geometry bucket key (#29953663 Lane 1, TOP MISSION B):
 *  walls arrive in two orientations under one presentation height, so the
 *  rendered size is fully described by (long run length, thickness) — the
 *  other axis carries the same WALL_PRESENTATION_HEIGHT. One pooled
 *  RoundedBoxGeometry + one InstancedMesh per bucket replaces a fresh drei
 *  RoundedBox (geometry+material) per wall segment on every chunk stream.
 *  Key rounded to 3 decimals so float-noise run lengths from the merged-run
 *  generator still share a bucket; degenerate sizes keep the sharp-box
 *  fallback (radius 0) and never share a bucket with a valid wall. Pure. */
export function wallGeometryBucketKey(size: readonly [number, number, number]): string {
  const p = wallPresentationSize(size);
  const radius = wallCornerRadius(p);
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  return `${r3(p[0])}x${r3(p[1])}x${r3(p[2])}r${r3(radius)}`;
}

// =====================================================================
// Mini-map (NEW)
// =====================================================================
export const MINIMAP_SIZE_PX = 160; // Diameter of the mini-map in pixels
export const MINIMAP_VIEW_RANGE_RADIUS = 55; // Radar range in world units
// Radar palette — wired into MiniMap.tsx (QA P3 @002970d: these were dead
// exports while the canvas hardcoded pale literals, so radar walls
// #c9ced6 on a white disc washed out). Wall grey now sits well below the
// white background (pinned by unit test) so the maze reads on the radar;
// background keeps the near-white disc look the hardcoded fill already had.
export const MINIMAP_PLAYER_DOT_COLOR = '#0e62c4'; // = PLAYER_COLORS[0] / TANK_HULL_COLOR family (#29953737)
export const MINIMAP_PLAYER_DOT_SIZE_PX = 10; // centre-dot diameter (radius 5, as before)
export const MINIMAP_WALL_DOT_COLOR = '#788597'; // mid grey walls on the white radar disc
export const MINIMAP_WALL_DOT_MIN_SIZE_PX = 3;
export const MINIMAP_BACKGROUND_COLOR = 'rgba(255,255,255,0.92)';
export const MINIMAP_BORDER_COLOR = '#8f9bb0';
export const MINIMAP_RING_COLOR = 'rgba(120,130,140,0.35)';
export const MINIMAP_HEADING_COLOR = 'rgba(93,173,226,0.55)';
export const MINIMAP_DEAD_BLIP_COLOR = '#9aa0a6';
// (Deleted #29953622 Lane 1: the minimap enable/update-interval
// leftovers — zero consumers; MiniMap renders unconditionally each frame.)

/** Backing-store supersample for the radar canvas: the <canvas> is
 *  width/height = MINIMAP_SIZE_PX * MINIMAP_CANVAS_SCALE displayed at
 *  MINIMAP_SIZE_PX CSS px, so drawing must scale ALL coordinates by this
 *  factor (ctx.setTransform). Without it every wall/blip/heading was drawn
 *  in the top-left QUADRANT of the circle at half scale — in QA screenshots
 *  the blue player dot sits at ~(40,40) CSS px instead of the centre
 *  (80,80), and the radar's lower/right half is blank white. Pure helper,
 *  unit-tested below. */
export const MINIMAP_CANVAS_SCALE = 2;

// Kill-feed entries (Hud): each line lives KILL_FEED_LIFE_SECONDS, then is
// pruned — age-based like bursts/treads/notices. The old implementation
// kept plain strings and scheduled `setTimeout(() => filter(x => x !== msg))`
// per line: a REPEATED identical message (the same victim destroyed twice)
// was wiped when the FIRST line's timer fired instead of living a full
// life of its own, identical lines shared one React key (`${f}-${i}`),
// and a timer firing after unmount called setState on a dead component.
// Entries now carry a unique id + raise stamp; pruning is stamp-driven.
export const KILL_FEED_LIFE_SECONDS = 5;
export const KILL_FEED_FADE_SECONDS = 0.6; // last slice of life where the line fades (was: snapped off full-opacity at prune, same class as the centre-notice snap-off fixed in #29953569)
export const KILL_FEED_MAX = 4; // HUD shows at most the 4 newest lines
export interface KillFeedEntry { id: number; text: string; bornAt: number }

/** Newest-first feed with `entry` prepended, capped at KILL_FEED_MAX. Pure. */
export function pushKillFeedEntry(
  feed: readonly KillFeedEntry[],
  entry: KillFeedEntry,
  max: number = KILL_FEED_MAX,
): KillFeedEntry[] {
  const cap = Number.isFinite(max) && max > 0 ? Math.floor(max) : KILL_FEED_MAX;
  return [entry, ...feed].slice(0, cap);
}

/** Opacity of a kill-feed line at `ageSeconds`: 1 until the fade window
 *  (last KILL_FEED_FADE_SECONDS of life), linear ramp to 0 at end-of-life.
 *  Same unified invalid-input policy as noticeOpacity (which this mirrors
 *  with the kill-feed defaults instead of the notice defaults): +Infinity
 *  age -> 0 (expired, not stuck full-opacity); NaN/negative/-Infinity age
 *  -> 1 (a just-pushed line on a glitch frame never renders invisible);
 *  invalid life/fade fall back to the defaults, fade clamped into
 *  [0, life]. Pure; unit-tested below. */
export function killFeedOpacity(
  ageSeconds: number,
  lifeSeconds: number = KILL_FEED_LIFE_SECONDS,
  fadeSeconds: number = KILL_FEED_FADE_SECONDS,
): number {
  const life = Number.isFinite(lifeSeconds) && lifeSeconds > 0 ? lifeSeconds : KILL_FEED_LIFE_SECONDS;
  const fade = Math.min(life, Math.max(0, Number.isFinite(fadeSeconds) ? fadeSeconds : KILL_FEED_FADE_SECONDS));
  if (ageSeconds === Infinity) return 0;
  if (!Number.isFinite(ageSeconds) || ageSeconds < 0) return 1;
  if (ageSeconds >= life) return 0;
  const fadeStart = life - fade;
  if (ageSeconds <= fadeStart) return 1;
  return Math.max(0, 1 - (ageSeconds - fadeStart) / fade);
}

/** Milliseconds from `nowValue` (same clock as the entries' bornAt stamps,
 *  see nowSeconds) until the next kill-feed opacity change the HUD should
 *  wake for: sleep straight to the earliest fade-window start, then step
 *  on the `stepMs` grid through it; 0 = nothing left to animate (empty
 *  feed, every line expired/pruned, or now=+Infinity). Invalid step ->
 *  NOTICE_FADE_STEP_MS. Ages clamp via noticeAgeSeconds, so an invalid
 *  bornAt/now reads fresh instead of spinning. Pure; unit-tested below. */
export function killFeedNextWakeMs(
  feed: readonly KillFeedEntry[],
  nowValue: number,
  lifeSeconds: number = KILL_FEED_LIFE_SECONDS,
  stepMs: number = NOTICE_FADE_STEP_MS,
): number {
  if (nowValue === Infinity || feed.length === 0) return 0;
  const life = Number.isFinite(lifeSeconds) && lifeSeconds > 0 ? lifeSeconds : KILL_FEED_LIFE_SECONDS;
  const step = Number.isFinite(stepMs) && stepMs > 0 ? stepMs : NOTICE_FADE_STEP_MS;
  const fadeStart = life - Math.min(life, KILL_FEED_FADE_SECONDS);
  let best = Infinity;
  for (const e of feed) {
    const age = noticeAgeSeconds(e.bornAt, nowValue);
    if (age >= life) continue;
    let wait: number;
    if (age < fadeStart) {
      wait = (fadeStart - age) * 1000;
    } else {
      const ageMs = age * 1000;
      wait = (Math.floor(ageMs / step) + 1) * step - ageMs;
      if (!(wait > 0)) wait = step;
    }
    if (wait < best) best = wait;
  }
  return Number.isFinite(best) ? Math.max(0, best) : 0;
}

/** Entries still alive at `nowSeconds` (age < life). Unified invalid-input
 *  policy with pruneBursts/pruneTreads: invalid life falls back to the
 *  default; an invalid `now` (NaN/-Infinity) keeps everything this frame,
 *  while now=+Infinity correctly expires all. */
export function pruneKillFeed(
  feed: readonly KillFeedEntry[],
  nowSeconds: number,
  lifeSeconds: number = KILL_FEED_LIFE_SECONDS,
): KillFeedEntry[] {
  const life = Number.isFinite(lifeSeconds) && lifeSeconds > 0 ? lifeSeconds : KILL_FEED_LIFE_SECONDS;
  if (!Number.isFinite(nowSeconds) && nowSeconds !== Infinity) return feed as KillFeedEntry[];
  // Allocation-free identity path — see pruneBursts (#29953666 Lane 1):
  // FrameDriver prunes the kill feed every frame.
  let anyExpired = false;
  for (const e of feed) {
    if (!(nowSeconds - e.bornAt < life)) { anyExpired = true; break; }
  }
  return anyExpired ? feed.filter((e) => nowSeconds - e.bornAt < life) : (feed as KillFeedEntry[]);
}

/** Radar backing-store size for a CSS size + scale (pure). Invalid -> CSS size. */
export function minimapBackingSizePx(cssSizePx: number, scale: number = MINIMAP_CANVAS_SCALE): number {
  if (!Number.isFinite(cssSizePx) || cssSizePx <= 0) return MINIMAP_SIZE_PX * MINIMAP_CANVAS_SCALE;
  const s = Number.isFinite(scale) && scale > 0 ? scale : MINIMAP_CANVAS_SCALE;
  return Math.max(1, Math.round(cssSizePx * s));
}

/** Map a world offset (relative to the player) to radar CSS-pixel
 *  coordinates centred on the circle. `rangeRadius` is the world distance
 *  shown at the circle edge; points beyond it clamp onto the rim so a
 *  just-out-of-range blip still reads as "that direction, far" instead of
 *  vanishing — callers that want hard culling check range themselves.
 *  Pure; invalid range -> centre. */
export function minimapPoint(
  dx: number,
  dz: number,
  cssSizePx: number = MINIMAP_SIZE_PX,
  rangeRadius: number = MINIMAP_VIEW_RANGE_RADIUS,
): { x: number; y: number } {
  const c = cssSizePx / 2;
  if (!Number.isFinite(rangeRadius) || rangeRadius <= 0 || !Number.isFinite(dx) || !Number.isFinite(dz)) {
    return { x: c, y: c };
  }
  const dist = Math.hypot(dx, dz);
  // On/inside range: (d/R)*c. Beyond: clamp direction onto the rim circle.
  if (dist <= rangeRadius) return { x: c + (dx / rangeRadius) * c, y: c + (dz / rangeRadius) * c };
  const rim = Math.max(0, c - 2);
  return { x: c + (dx / dist) * rim, y: c + (dz / dist) * rim };
}

// --- Mobile twin-stick touch controls (Lane 1, 2026-12-14) -----------------
// Multi-touch thumbsticks over the arena: LEFT stick drives, RIGHT stick
// aims. Drive maps onto the same turn/drive axes as WASD (horizontal stick
// = steer, vertical = throttle); aim maps the stick direction through the
// camera pan basis so it reads as ON-SCREEN aim at the 45° diagonal view
// (screen-up = ground behind the tank on screen, etc.). All pure + tested
// here; the DOM/React side lives in src/helpers/touchInput.ts +
// src/components/ui/TouchControls.tsx.

/** Dead-zone fraction of full stick travel (0..1 of the stick radius).
 *  Below this the stick reads as centred — thumbs rest with a small tremor
 *  and a held tank must not creep or spin. */
// (internal-only since #29953634: de-exported — touchStickVector's
// default parameter is its only consumer.)
const TOUCH_STICK_DEADZONE = 0.12;

/** Aim-stick push-to-fire REMOVED (human playtest 2026-12-14): aiming
 *  hard at the rim fired unintentionally. The aim stick only aims now;
 *  shots come from the FIRE button (hold-to-fire) — touchFiring takes
 *  the FIRE hold only. The old TOUCH_AIM_FIRE_MAGNITUDE threshold
 *  constant was deleted (#29953632) so no future edit can quietly
 *  re-wire rim-push firing: reintroducing it must be a deliberate,
 *  human-reviewed change, not a leftover export. */
/** Height (px) of each floating-stick zone (see TouchControls):
 *  the FULL screen height — a thumb-down anywhere in the stick's
 *  screen half spawns it (human directive 2026-12-14: "touch anywhere
 *  in their screen half"). The 176/148px bottom bands it replaced
 *  forced thumbs into the bottom strip, so a high thumb (mid-arena,
 *  natural once the camera pulls back) hit nothing at all. HUD
 *  occlusion is no longer bought by shrinking the zone: the spawned
 *  ORIGIN is clamped below the lifted HUD row (floatingStickMinOriginY
 *  >= lowest HUD bottom edge, via TouchLayoutCss.hudClearBottomPx),
 *  so a deflected base can never cover HP/radar/hint — unit-tested
 *  invariant + E2E-proven while held at a mid-screen spawn. */
export const TOUCH_FLOAT_ZONE_PX = 9999;
export const TOUCH_FLOAT_ZONE_LANDSCAPE_PX = 9999;

/** Portrait touch-control geometry (#29953645): the single source for the
 *  stick base/travel, thumb knob and FIRE button sizes. `touchLayoutCss`
 *  (portrait branch) and `TouchControls`' prop defaults both consume
 *  these — they previously restated 128/52/96 privately in each place,
 *  so a portrait retune in one silently drifted from the other (the
 *  E2E only ever sees GameScene's `touchLayoutCss` values). Landscape
 *  sticks shrink to fit the 390px-tall frame (same names, _LANDSCAPE).
 *  The knob keeps its portrait proportion of the base at any size
 *  (see the `knobPx` derivation in TouchControls). */
export const TOUCH_STICK_BASE_PX = 128;
export const TOUCH_STICK_TRAVEL_PX = 52;
export const TOUCH_KNOB_PX = 54;
export const TOUCH_FIRE_BUTTON_PX = 96;
export const TOUCH_STICK_BASE_PX_LANDSCAPE = 96;
export const TOUCH_STICK_TRAVEL_PX_LANDSCAPE = 38;

/** Minimum viewport y for a floating stick origin: the lowest lifted
 *  HUD bottom edge (`viewportHeight - hudClearBottomPx`). TouchControls
 *  clamps the spawned origin to y >= this (+ basePx/2 inset), so the
 *  base's top edge stays >= the HUD bottom edge at ANY thumb height
 *  and the stick never covers radar/HP/hint. Derived from the LIVE
 *  touchLayoutCss values (hintBottomPx portrait, HP row landscape) —
 *  never restated. Invalid input -> +Infinity (origin clamps to the
 *  screen bottom: the safe side, never over the HUD). */
export function floatingStickMinOriginY(args: {
  viewportHeightPx: number;
  hudClearBottomPx: number;
}): number {
  const h = args?.viewportHeightPx;
  const c = args?.hudClearBottomPx;
  if (!Number.isFinite(h) || !Number.isFinite(c)) return Number.POSITIVE_INFINITY;
  return h - c;
}

/** Clamp a thumb-down point to a legal floating-stick origin: the
 *  base (basePx wide) stays on-screen (inset basePx/2+4, the shipped
 *  margin) and its centre stays at/below minOriginY so the base top
 *  clears the lifted HUD row. Split from the DOM wiring so the
 *  invariant is unit-tested for both orientations incl. the mid-screen
 *  spawn. Invalid input falls back to the bottom centre-ish point of
 *  the viewport — safe side (never over the HUD), never NaN. */
export function clampFloatingStickOrigin(args: {
  clientX: number;
  clientY: number;
  viewportWidthPx: number;
  viewportHeightPx: number;
  basePx: number;
  minOriginY: number;
}): { x: number; y: number } {
  const { clientX, clientY, viewportWidthPx: vw, viewportHeightPx: vh, basePx, minOriginY } = args ?? ({} as never);
  const margin = Number.isFinite(basePx) && basePx > 0 ? basePx / 2 + 4 : 0;
  const cx = Number.isFinite(clientX) ? clientX : Number.isFinite(vw) ? vw / 2 : 0;
  const cy = Number.isFinite(clientY) ? clientY : Number.isFinite(vh) ? vh : 0;
  const maxX = Number.isFinite(vw) ? Math.max(margin, vw - margin) : Math.max(margin, cx);
  const maxY = Number.isFinite(vh) ? Math.max(margin, vh - margin) : Math.max(margin, cy);
  const floorY = Number.isFinite(minOriginY) ? minOriginY + margin : vh;
  return {
    x: Math.max(margin, Math.min(cx, maxX)),
    y: Math.max(Math.min(floorY, maxY), Math.min(cy, maxY)),
  };
}

/** Deflection (px) of a floating stick from its thumb-down point.
 *  The VISUAL base is clamped below the HUD row by
 *  clampFloatingStickOrigin, but deflection must be measured from the
 *  RAW thumb-down point — measuring from the clamped origin biases
 *  every mid-arena push up-screen by the clamp offset (#29953647:
 *  a thumb at y=380 clamped to y=668 pushing right read as up-right).
 *  The raw offset is radially clamped to the stick travel radius;
 *  invalid input reads (0,0) (centred). When the spawn was not
 *  clamped (thumb already below the HUD row) this is exactly
 *  thumb-minus-origin, i.e. unchanged legacy behaviour. */
export function floatingStickDeflectionPx(args: {
  thumbX: number;
  thumbY: number;
  thumbOriginX: number;
  thumbOriginY: number;
  travelPx: number;
}): { dxPx: number; dyPx: number } {
  const zero = { dxPx: 0, dyPx: 0 };
  const { thumbX, thumbY, thumbOriginX, thumbOriginY, travelPx } = args ?? ({} as never);
  if (!Number.isFinite(thumbX) || !Number.isFinite(thumbY) || !Number.isFinite(thumbOriginX) || !Number.isFinite(thumbOriginY)) return zero;
  if (!Number.isFinite(travelPx) || travelPx <= 0) return zero;
  const dx = thumbX - thumbOriginX;
  const dy = thumbY - thumbOriginY;
  const len = Math.hypot(dx, dy);
  if (!(len > 0)) return zero;
  if (len <= travelPx) return { dxPx: dx, dyPx: dy };
  const scale = travelPx / len;
  return { dxPx: dx * scale, dyPx: dy * scale };
}

/** Radial clamp + dead-zone for a raw stick offset in px. Returns the
 *  deflection clamped to unit length (over-travel past the rim saturates
 *  at magnitude 1, never beyond) and zeroed inside the dead-zone so a
 *  resting thumb reads exactly (0,0). Invalid/non-finite input -> (0,0).
 *  The dead-zone RESCALES the surviving travel (magnitude ramps 0->1 from
 *  the dead-zone edge to the rim) so full throw still reaches full. */
export function touchStickVector(
  dxPx: number,
  dyPx: number,
  radiusPx: number,
  deadzone: number = TOUCH_STICK_DEADZONE,
): { x: number; y: number; magnitude: number } {
  const zero = { x: 0, y: 0, magnitude: 0 };
  if (!Number.isFinite(dxPx) || !Number.isFinite(dyPx)) return zero;
  if (!Number.isFinite(radiusPx) || radiusPx <= 0) return zero;
  const dz = Number.isFinite(deadzone) ? Math.min(Math.max(deadzone, 0), 0.95) : TOUCH_STICK_DEADZONE;
  const len = Math.hypot(dxPx, dyPx);
  if (!(len > 0)) return zero;
  const raw = Math.min(len / radiusPx, 1);
  if (raw <= dz) return zero;
  const mag = (raw - dz) / (1 - dz);
  const scale = mag / len;
  return { x: dxPx * scale, y: dyPx * scale, magnitude: mag };
}

/** Screen-relative drive axes (human playtest 2026-12-14: the old
 *  tank-relative mapping was unplayable at the 45 deg camera — stick-up
 *  did not mean up-screen). Twin-stick semantics: convert the stick
 *  deflection through the camera pan basis to a desired ground
 *  direction `d`, then throttle = d . hullForward (component along
 *  where the hull already points), turn = signed crossY(hullForward,
 *  d) = f.z*d.x - f.x*d.z, scaled by TURN_GAIN and CLAMPED (unlike
 *  throttle, which is a true projection and needs no clamp). Sign
 *  conventions match useTankControls: A = +torque, D = -torque, so
 *  crossY > 0 (desired is CCW from forward, seen from above) turns
 *  left. The caller gates on magnitude: |d| comes from the stick
 *  deflection length (already dead-zoned by touchStickVector, so a
 *  centred stick reads exactly 0). Never NaN: invalid hull forward
 *  -> (0,0). */
export const SCREEN_RELATIVE_TURN_GAIN = 2.5;
export function screenRelativeDriveAxes(
  stick: { x: number; y: number },
  hullForward: { x: number; z: number },
  basis: { right: [number, number]; screenUp: [number, number] } = cameraPanBasis(),
): { throttle: number; turn: number } {
  const sx = Number.isFinite(stick?.x) ? stick.x : 0;
  const sy = Number.isFinite(stick?.y) ? stick.y : 0;
  const fx = Number.isFinite(hullForward?.x) ? hullForward.x : 0;
  const fz = Number.isFinite(hullForward?.z) ? hullForward.z : 0;
  const fl = Math.hypot(fx, fz);
  if (!(fl > 1e-9)) return { throttle: 0, turn: 0 };
  const ux = fx / fl, uz = fz / fl;
  const up = -sy; // screen-up is -y in DOM coordinates
  const dx = sx * basis.right[0] + up * basis.screenUp[0];
  const dz = sx * basis.right[1] + up * basis.screenUp[1];
  const throttle = dx * ux + dz * uz;
  const crossY = uz * dx - ux * dz;
  const turn = Math.max(-1, Math.min(1, SCREEN_RELATIVE_TURN_GAIN * crossY));
  // `+ 0` collapses -0 (centred stick) to +0 so exact-equality checks hold.
  return {
    throttle: (Number.isFinite(throttle) ? Math.max(-1, Math.min(1, throttle)) : 0) + 0,
    turn: (Number.isFinite(turn) ? turn : 0) + 0,
  };
}

/** Aim-stick deflection (screen space: +x right, +y DOWN on screen) -> a
 *  ground-plane aim DIRECTION through the camera pan basis, so pushing the
 *  right stick up aims away from the camera on screen at any azimuth.
 *  Returns null when the stick is centred (turret holds its heading).
 *  `basis` defaults to the live 45° diagonal camera. */
export function touchAimDirection(
  stick: { x: number; y: number },
  basis: { right: [number, number]; screenUp: [number, number] } = cameraPanBasis(),
): { x: number; z: number } | null {
  const sx = Number.isFinite(stick?.x) ? stick.x : 0;
  const sy = Number.isFinite(stick?.y) ? stick.y : 0;
  if (Math.hypot(sx, sy) < 1e-6) return null;
  const up = -sy; // screen-up is -y in DOM coordinates
  const gx = sx * basis.right[0] + up * basis.screenUp[0];
  const gz = sx * basis.right[1] + up * basis.screenUp[1];
  const len = Math.hypot(gx, gz);
  if (!(len > 1e-9) || !Number.isFinite(len)) return null;
  return { x: gx / len, z: gz / len };
}

/** FIRE-button hold state across pointer ids. The button used to track
 *  a single boolean set on pointerdown and cleared on ANY
 *  pointerup/leave (QA @4157c6b LOW): a second finger tapping the
 *  button (or sliding off it) cleared the hold while the firing thumb
 *  was still down — the tank stopped shooting mid-hold. The button now
 *  keeps the SET of held pointerIds (same discipline the sticks use)
 *  and the hold is on iff the set is non-empty; releasing one finger
 *  never cancels another's hold. Pure over the set so the membership
 *  transitions are unit-tested (the DOM wiring is in TouchControls). */
export function touchFireHeld(heldPointerIds: ReadonlySet<number>): boolean {
  return heldPointerIds.size > 0;
}

/** Overall firing intent on a touch layout: FIRE button ONLY (aim-stick
 *  push-to-fire removed 2026-12-14 — aiming must never shoot). There is
 *  deliberately no aim-input parameter: aiming to the rim can never
 *  fire, pinned by the fingerprint test in constants.test.ts. */
export function touchFiring(fireHeld: boolean): boolean {
  return fireHeld;
}

/** Stuck-latched-key verdict for the drive hook: keys latched while
 *  `enabled` (tank alive) must never drive while the gate is down.
 *  The listener effect clears the latch when the gate drops (a keyup
 *  during the death window is never heard because the handlers are
 *  removed), and this pure guard is the belt-and-braces net if a
 *  latch somehow outlives that clear. `enabled` while driving is the
 *  only state where a latch is legitimate. Pure so the membership
 *  transitions are unit-tested (the DOM wiring is in useTankControls). */
export function keysAreStuck(
  keys: Record<string, boolean> | null | undefined,
  enabled: boolean,
): boolean {
  if (enabled) return false;
  if (!keys) return false;
  return Object.values(keys).some((v) => v === true);
}

/** Touch-capable / coarse-pointer detection for showing the sticks.
 *  Pure over an injected probe so tests can pass fake matchMedia/navigator;
 *  the no-arg call reads the real environment. Narrow viewports count too
 *  (small windows on touch laptops) via the injected width. */
export function isTouchLayoutEnabled(probe?: {
  coarsePointer?: boolean;
  maxTouchPoints?: number;
  viewportWidthPx?: number;
}): boolean {
  const p = probe ?? {};
  const coarse = p.coarsePointer ?? (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(pointer: coarse)').matches
    : false);
  if (coarse) return true;
  const points = p.maxTouchPoints ?? (typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0);
  if (points > 0) return true;
  const width = p.viewportWidthPx ?? (typeof window !== 'undefined' ? window.innerWidth : Infinity);
  return Number.isFinite(width) && width <= 640;
}

/** Layout signature for the live touch-layout hook: flips when the
 *  viewport crosses the touch threshold (<=640px / coarse / touch points)
 *  or rotates between portrait and short-landscape. Landscape only counts
 *  on touch layouts (desktop HUD css ignores it), so resizing a wide
 *  mouse window in height alone never churns state. Pure over the same
 *  injected-probe style as isTouchLayoutEnabled. */
export function touchLayoutSignature(probe?: {
  coarsePointer?: boolean;
  maxTouchPoints?: number;
  viewportWidthPx?: number;
  viewportHeightPx?: number;
}): string {
  const touch = isTouchLayoutEnabled(probe);
  const landscape = touch && isShortLandscapePhone(probe);
  return `${touch ? 'touch' : 'mouse'}:${landscape ? 'landscape' : 'portrait'}`;
}

/** Short landscape phones (844x390 class): height is the scarce axis, so
 *  the touch HUD compacts vertically instead of using the portrait lift.
 *  Pure over the same injected-probe style as isTouchLayoutEnabled. */
export function isShortLandscapePhone(probe?: {
  viewportWidthPx?: number;
  viewportHeightPx?: number;
}): boolean {
  const p = probe ?? {};
  const fallbackW = typeof window !== 'undefined' ? window.innerWidth : Infinity;
  const fallbackH = typeof window !== 'undefined' ? window.innerHeight : Infinity;
  const width = p.viewportWidthPx ?? fallbackW;
  const height = p.viewportHeightPx ?? fallbackH;
  return Number.isFinite(width) && Number.isFinite(height) && width > height && height <= 480;
}

/** CSS lengths for the touch layout, resolved from the viewport size so
 *  portrait (390x844) and short landscape (844x390) phones share one
 *  non-overlapping arrangement. Portrait lifts HP/radar above the hint
 *  (bottom:198/160, as shipped and E2E-verified in #29953582); landscape
 *  instead tucks the radar under the scoreboard on the right edge and
 *  parks HP + hint in the row above the centred FIRE button, with the
 *  sticks shrunk to fit the 390px-tall screen. Invalid sizes -> portrait. */
export interface TouchLayoutCss {
  landscape: boolean;
  stickBasePx: number;
  stickTravelPx: number;
  firePx: number;
  radarSizePx: number;
  scoreboardMinWidthPx: number;
  hpBottomPx: number;
  hintBottomPx: number;
  radarBottomPx: number;
  radarRightPx: number;
  killFeedTopPx: number;
  /** landscape phones: kill feed hangs under the top-left name pill
   *  (the right edge is full: scoreboard over radar) */
  killFeedOnLeft: boolean;
  /** top-centre P2P pill top offset on touch layouts (portrait: below
   *  the scoreboard row; landscape: beside it) */
  p2pTopPx: number;
  /** height (px) of each floating-stick zone (TOUCH_FLOAT_ZONE_*:
   *  the full screen height since #29953646 — touch anywhere in the
   *  stick's half spawns it). Occlusion is guarded by origin clamping
   *  (clampFloatingStickOrigin), not by a shallow zone. */
  floatZonePx: number;
  /** lowest lifted-HUD bottom edge as a bottom offset (hint row
   *  portrait, HP/hint row landscape) — floating origins clamp to
   *  viewportHeight - this (+ basePx/2 inset) so a deflected base
   *  never covers HP/radar/hint. Unit + E2E invariant. */
  hudClearBottomPx: number;
  /** AIM-side (right half) floating-origin clearance: the radar sits
   *  on the right, so the aim stick must ALSO clear the radar's
   *  bottom edge. Sharing `hudClearBottomPx` grazed it in landscape
   *  (radar bottom 390-190=200 vs spawn base top 198 — 2px over the
   *  radar, #29953658) because the radar offset (190) is smaller than
   *  the HP row (196); a blanket max() would break portrait, where
   *  the hint (240) is the lowest row and the radar (280) sits 40px
   *  above the spawn line. Derived per-branch from the live layout
   *  values, never restated. */
  aimHudClearBottomPx: number;
  /** max player rows rendered in the touch scoreboard before it
    *  collapses the rest into a `+N more` line (invalid -> unlimited).
    *  The scoreboard is anchored top-right with NO max-height: without
    *  a row cap every remote peer added a 21px row, so in a busy arena
    *  the box grew down over the P2P pill (portrait, p2pTopPx: 118) and
    *  the radar (landscape, radar top = 390-190-80 = 120) — i.e. the
    *  more players joined, the more HUD the phone lost. Unit + E2E
    *  invariant (11 injected players, both orientations). */
  scoreboardMaxRows: number;
  /** max kill-feed lines rendered in the touch HUD (invalid ->
   *  unlimited, like scoreboardMaxRows). The feed is top-anchored
   *  and stacks DOWNWARD from killFeedTopPx with no height budget,
   *  so the shipped KILL_FEED_MAX=4 lines (~31px pitch: ~26px pill
   *  + 5px gap) bottom out at ~60+4*31=184 landscape — over the HP
   *  pill top (390-196-~56=138). Portrait (top 162, lifted HP/radar
   *  tops at 844-280=564) fits all 4 at the desktop cap. The state
   *  still holds all KILL_FEED_MAX lines (pushKillFeedEntry), so a
   *  rotate to a roomier layout (or a line expiring) reveals the
   *  newest lines again. Unit + E2E invariant, both orientations. */
  killFeedMaxLines: number;
}

/** Compact HomeScreen (.home-screen-box) scale for the entry screen.
 *  The box's natural height (~447px at scale 1: title + input + button +
 *  hint + 40px padding + 20px gaps) overflows a short-landscape phone
 *  (844x390): probe-verified box top -9px / bottom 399px with the page
 *  locked `overflow:hidden`, so the title/hint were clipped with NO way
 *  to scroll to them. The scale (CSS `zoom`, supported in Chromium/
 *  Safari/Firefox) shrinks the whole box — padding, gaps and fonts
 *  together — so it fits short viewports while staying fully visible;
 *  tall viewports keep the shipped scale-1 look. Pure over the same
 *  injected-probe style; invalid/degenerate sizes fall back to 1.
 *  Steps are coarse (1 / 0.78 / 0.62) so a URL-bar show/hide jitter
 *  cannot thrash the entry layout, and HomeScreen re-evaluates live on
 *  resize/orientation (useTouchLayout's signature hook) so rotating a
 *  phone on the entry screen rescales instead of staying clipped. */
export function homeScreenScale(probe?: {
  viewportWidthPx?: number;
  viewportHeightPx?: number;
  /** Live window.visualViewport.height (keyboard/URL-bar/pinch shrink
   *  the visual viewport without a layout resize or orientation flip);
   *  finite-positive wins over viewportHeightPx (#29953656 Lane 1). */
  visualViewportHeightPx?: number;
}): number {
  const p = probe ?? {};
  const fallbackH = typeof window !== 'undefined' ? window.innerHeight : 0;
  const vv = p.visualViewportHeightPx;
  const height = Number.isFinite(vv) && (vv as number) > 0 ? (vv as number) : (p.viewportHeightPx ?? fallbackH);
  if (!Number.isFinite(height) || height <= 0) return 1;
  // Natural box height at scale 1 measured 447px (probe 2026-12-15,
  // 390px-wide box); keep ~16px of margin so the shrunk box clears the
  // top/bottom edges on short screens. Scale derives from height alone
  // (width irrelevant: the box is width-capped in CSS), steps are
  // coarse (0.05 quantization) so URL-bar jitter cannot thrash it, and
  // heights >= 520 keep the shipped scale-1 look untouched.
  if (height >= 520) return 1;
  const fit = (height - 16) / 447;
  const scale = Math.floor(fit / 0.05) * 0.05;
  return Math.min(1, Math.max(0.5, Math.round(scale * 100) / 100));
}

export function touchLayoutCss(probe?: {
  viewportWidthPx?: number;
  viewportHeightPx?: number;
}): TouchLayoutCss {
  const p = probe ?? {};
  const fallbackW = typeof window !== 'undefined' ? window.innerWidth : 0;
  const fallbackH = typeof window !== 'undefined' ? window.innerHeight : 0;
  const width = p.viewportWidthPx ?? fallbackW;
  const height = p.viewportHeightPx ?? fallbackH;
  if (isShortLandscapePhone({ viewportWidthPx: width, viewportHeightPx: height })) {
    // 390px tall: 96px sticks at bottom:36 leave 258px above them; the
    // scoreboard (top row, ~97px) + 80px radar below it + HP/hint row
    // above FIRE must all fit without touching the sticks or each other.
    return {
      landscape: true,
      stickBasePx: TOUCH_STICK_BASE_PX_LANDSCAPE,
      stickTravelPx: TOUCH_STICK_TRAVEL_PX_LANDSCAPE,
      firePx: TOUCH_FIRE_BUTTON_PX,
      radarSizePx: 80,
      scoreboardMinWidthPx: 132,
      hpBottomPx: 196,
      hintBottomPx: 196,
      radarBottomPx: 190,
      radarRightPx: 14,
      killFeedTopPx: 60,
      killFeedOnLeft: true,
      p2pTopPx: 66,
      floatZonePx: TOUCH_FLOAT_ZONE_LANDSCAPE_PX,
      hudClearBottomPx: 196, // HP/hint row bottom edge (390-196=194)
      aimHudClearBottomPx: 190, // radar bottom edge (390-190=200) — the aim side must clear the radar too
      // 3 rows + header (the shipped 3-row box: bottom 111) and the
      // `+N more` line rides INSIDE the header (same line, #29953650):
      // 4+ players rebuild this exact height instead of covering the
      // radar below (top:120).
      scoreboardMaxRows: 3,
      // 2 lines: bottom = 60 + 2*31 = 122, clear of the HP pill top
      // (~138) with margin; a 3rd line (153) would hit it.
      killFeedMaxLines: 2,
    };
  }
  return {
    landscape: false,
    stickBasePx: TOUCH_STICK_BASE_PX,
    stickTravelPx: TOUCH_STICK_TRAVEL_PX,
    firePx: TOUCH_FIRE_BUTTON_PX,
    radarSizePx: 104,
    scoreboardMinWidthPx: 118,
    hpBottomPx: 280,
    hintBottomPx: 240,
    radarBottomPx: 280,
    radarRightPx: 16,
    killFeedTopPx: 162,
    killFeedOnLeft: false,
    p2pTopPx: 118,
    floatZonePx: TOUCH_FLOAT_ZONE_PX,
    hudClearBottomPx: 240, // hint row bottom edge (844-240=604)
    aimHudClearBottomPx: 240, // hint is the lowest row portrait; radar bottom (844-280=564) is already 40px above the spawn line
    // 3 rows + header (bottom 111, the shipped height p2pTopPx:118
    // was clearanced against); the `+N more` count rides inside the
    // header line so 4+ players fold without adding a row.
    scoreboardMaxRows: 3,
    // 4 lines (the desktop cap) fit portrait: bottom = 162 + 4*31 =
    // 286, far above the lifted HP/radar tops (844-280=564).
    killFeedMaxLines: KILL_FEED_MAX,
  };
}

/** Touch scoreboard visibility (#29953653 Lane 1): WHICH rows render
 *  under `scoreboardMaxRows`, and whether the local player is among
 *  them. Two defects in the shipped plain slice: (1) rows were keyed
 *  by NAME (`key={s.name}`) but callsigns are not unique (entry
 *  maxLength=20, no uniqueness check; two phones both named `Alex`)
 *  — React drops/mismatches the duplicate-key row, so one player's
 *  hp/kills/alive never render and the other flickers between them.
 *  Identity must be the FIGHTER KEY (`local` / `dummy-*` / canonical
 *  peerId), never the display name. (2) The slice kept rows[0..cap)
 *  and the local row survived only because GameScene built fighters
 *  first — an ordering accident, not a contract: any construction
 *  reorder (remotes listed first) silently hid MY row behind `+N`
 *  while the HP pill still showed my hp. Contract: the local row
 *  ALWAYS renders (first), then the next rows in list order up to
 *  the cap; desktop (no finite positive cap) renders all rows.
 *  Pure + total: invalid cap -> unlimited, missing local -> plain
 *  slice (never invents a row), input never mutated. */
export interface ScoreboardRowLike {
  /** unique fighter identity: `local`, `dummy-*`, or canonical peerId */
  id?: string;
  name: string;
}

export function scoreboardVisibleRows<T extends ScoreboardRowLike>(
  rows: readonly T[],
  cap: number,
): T[] {
  const list = Array.isArray(rows) ? rows : [];
  if (!Number.isFinite(cap) || cap <= 0) return [...list];
  const n = Math.floor(cap);
  const sliced = list.slice(0, n);
  const localIdx = list.findIndex((r) => r.id === 'local');
  if (localIdx < 0 || localIdx < n) return sliced;
  // Local player fell past the cap: keep the FIRST n-1 shown rows and
  // always slot the local row in at the front — the box height (and
  // therefore every HUD clearance) is unchanged at any player count.
  return [list[localIdx], ...sliced.slice(0, Math.max(0, n - 1))];
}

/** Visible IPFS diagnostics for the P2P pill (QA @4157c6b: the seeding
 *  counters existed only in the hidden `p2p-status` diagnostics span —
 *  the visible pill showed state/players/relay/transport only, so a
 *  player could not tell whether their browser was seeding). Pure
 *  formatter over the NetStatus IPFS fields; Hud renders `text` on
 *  desktop and `compactText` on touch (the touch pill is top-centre and
 *  width-constrained). `served` is the Bitswap wire-level counter
 *  (see `ipfsSeed.ts` `installBitswapServedCounter` — it taps
 *  `Network._updateSentStats`, which upstream calls after a send
 *  attempt including stream errors, so it counts attempted sends,
 *  not proven deliveries); `fetched` is blockstore traffic. Wording
 *  says served/fetched blocks, never a network-bytes claim. Invalid counts (NaN/∞/negative/fractional)
 *  sanitize to a non-negative integer; a blank/whitespace CID counts as
 *  no CID (the local-relay/dev origin is not an /ipfs/ page, so the pill
 *  honestly reads idle there instead of inventing a CID). BUG-20: a walk
 *  the deadline cut short (`ipfsWalkIncomplete`) must not pill plain
 *  “seeding” — the root landed (seeded) but part of the DAG is missing,
 *  so it reads “partial seed” with the proven-stored block count when
 *  known. Absent fields (older status shapes) keep the legacy wording. */
/** Max rendered length of the P2P-pill transport error (#29953664
 *  Lane 1): netClient truncates dial errors to 140-160 chars, but that
 *  string rides a nowrap flex pill anchored top-centre (touch) / in the
 *  name-scoreboard row (desktop) with `overflow:hidden` — an unbounded
 *  error grew the pill sideways over the scoreboard (landscape 844x390:
 *  the centred pill had ~540px total for BOTH neighbours). The error is
 *  diagnostic text, not a control: cap the RENDER at 80 chars (head +
 *  ellipsis) and keep the full string in the pill `title` for hover/
 *  long-press inspection. Invalid input -> '' (never renders 'undefined').
 *  Genuinely distinct from the producer's 140/160 slice caps: those bound
 *  the stored message; this bounds the phone-width HUD it lands in. */
export const NET_ERROR_DISPLAY_MAX_CHARS = 80;
export function netErrorDisplayText(error: string | null | undefined): string {
  if (typeof error !== 'string') return '';
  const trimmed = error.trim();
  if (trimmed.length === 0) return '';
  if (trimmed.length <= NET_ERROR_DISPLAY_MAX_CHARS) return trimmed;
  // Reserve 1 char for the ellipsis so the result never exceeds the cap.
  return `${trimmed.slice(0, NET_ERROR_DISPLAY_MAX_CHARS - 1)}…`;
}

/** Touch-layout error cap for the P2P pill (#29953664 follow-through,
 *  measured live on hyrulecastle at 844x390): the full 80-char cap is
 *  still too wide — `P2P ERROR 0 players IPFS idle` + 80 chars of error
 *  centres to ~700px and overlaps the scoreboard (left edge ~696).
 *  On touch the pill's job is 'something failed, tap/hold for detail':
 *  cap the rendered error at 18 chars (head + ellipsis, full text in
 *  `title`). Desktop keeps the 80-char cap (1280px row has room; the
 *  smoke spec's pill geometry was verified against it). Pure: invalid
 *  input -> '' (never renders 'undefined'). */
export const NET_ERROR_TOUCH_MAX_CHARS = 18;
/** Max width of the touch P2P pill as a fraction of viewport width
 *  (#29953664, measured at 390x844: the error pill's content still
 *  exceeded the row — right edge 389 vs scoreboard left 208 — even at
 *  the 32-char touch cap, because the pill is centred at top:118 UNDER
 *  the scoreboard row only when short; wide content grows sideways
 *  into it. `maxWidth: 92vw` was already set but flex-nowrap content
 *  forces the box past it. Cap the box at 42vw on touch so the centred
 *  pill (195±82px at 390) always clears the scoreboard (left 208) and
 *  the name pill; the error span truncates inside (title keeps full).
 *  Desktop keeps the uncapped row (1280px verified). */
export const TOUCH_P2P_PILL_MAX_WIDTH_VW = 42;
export function netErrorTouchText(error: string | null | undefined): string {
  if (typeof error !== 'string') return '';
  const trimmed = error.trim();
  if (trimmed.length === 0) return '';
  if (trimmed.length <= NET_ERROR_TOUCH_MAX_CHARS) return trimmed;
  return `${trimmed.slice(0, NET_ERROR_TOUCH_MAX_CHARS - 1)}…`;
}

/** Node-start failure hint for the P2P pill (human directive
 *  2026-12-14 ~20:25 CET, Lane-1 half of the BUG-34 fix — L0 made the
 *  node start WSS-only on no-WebTransport browsers; this names the
 *  detected gap when a start error still reaches the pill).
 *  `client.start().catch` surfaces libp2p node-start failures as the
 *  raw transport-manager message (e.g. `UnsupportedListenAddressesError:
 *  … /webtransport/…/p2p-circuit`), which tells a phone player
 *  nothing actionable. Rules:
 *  - the hint fires ONLY when the error names the unsupported-listen
 *    failure (the node-never-started shape) AND the corresponding
 *    capability global is actually absent in THIS browser — it names
 *    that missing capability (`WebTransport` / `RTCPeerConnection`)
 *    and the remedy (update the browser/OS; on older Safari/iOS no
 *    flag adds WebTransport) — never a generic flag recipe;
 *  - if the capability is present (e.g. the error is a transient
 *    listen failure on Chromium with WebTransport), or any other
 *    error (bootstrap dial, webrtc upgrade) arrives, the hint is a
 *    plain excerpt of the capped error text — the 80/18-char caps
 *    above are reused so the pill can never grow past its measured
 *    geometry via this path.
 *  Pure: invalid input reads as '' (never renders 'undefined').
 *  `caps` mirrors netClient's capability probe shape; omitting it
 *  reads the real globals (Node/vitest: no WebTransport global). */
export interface NetErrorCaps { webTransport?: boolean; rtcPeerConnection?: boolean }
export const NET_ERROR_UNSUPPORTED_HINT =
  'This browser lacks WebTransport — update your browser/OS (older Safari/iOS has no flag for it).';
export function netErrorHintText(
  error: string | null | undefined,
  caps?: NetErrorCaps,
  touch = false,
): string {
  if (typeof error !== 'string' || error.trim().length === 0) return '';
  const c = caps ?? {
    webTransport: (globalThis as { WebTransport?: unknown }).WebTransport != null,
    rtcPeerConnection: (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection != null,
  };
  const mentionsListenFail = /UnsupportedListenAddressesError/i.test(error);
  const mentionsWebTransport = /webtransport/i.test(error);
  const mentionsWebRtc = /webrtc/i.test(error);
  // Node-start failed because the only configured listen needs a
  // capability this browser does not have: name THAT capability.
  if (mentionsListenFail && mentionsWebTransport && c.webTransport === false) {
    return NET_ERROR_UNSUPPORTED_HINT;
  }
  if (mentionsListenFail && mentionsWebRtc && !mentionsWebTransport && c.rtcPeerConnection === false) {
    return 'This browser lacks WebRTC (RTCPeerConnection) — update your browser/OS.';
  }
  return touch ? netErrorTouchText(error) : netErrorDisplayText(error);
}

interface IpfsHudSummary {
  /** full desktop wording, e.g. `IPFS seeding · served 12 · fetched 3 · bafybeig5t…9f3a` */
  text: string;
  /** short touch wording, e.g. `IPFS 12↑/3↓`, `IPFS partial 12↑/3↓`, or `IPFS idle` */
  compactText: string;
  hasCid: boolean;
  seeded: boolean;
  /** BUG-20: the deadline cut the walk short (root landed, DAG partial). */
  partial: boolean;
  /** blocks proven stored, sanitized; 0 when unknown/absent */
  blocksSeeded: number;
  served: number;
  fetched: number;
  /** `first10…last4` of a long CID, the CID itself when short, '' when none */
  shortCid: string;
}

export function ipfsHudSummary(input?: {
  ipfsCid?: string | null;
  ipfsSeeded?: boolean;
  ipfsBlocksSeeded?: number;
  ipfsWalkIncomplete?: boolean;
  blocksServed?: number;
  blocksFetched?: number;
} | null): IpfsHudSummary {
  const clean = (v: number | undefined): number =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  const served = clean(input?.blocksServed);
  const fetched = clean(input?.blocksFetched);
  const cid = typeof input?.ipfsCid === 'string' ? input.ipfsCid.trim() : '';
  const hasCid = cid.length > 0;
  const seeded = input?.ipfsSeeded === true;
  const partial = hasCid && seeded && input?.ipfsWalkIncomplete === true;
  const blocksSeeded = clean(input?.ipfsBlocksSeeded);
  const shortCid = !hasCid ? '' : cid.length > 18 ? `${cid.slice(0, 10)}…${cid.slice(-4)}` : cid;
  const text = !hasCid
    ? 'IPFS idle'
    : partial
      ? `IPFS partial seed${blocksSeeded > 0 ? ` (${blocksSeeded} blocks)` : ''} · served ${served} · fetched ${fetched} · ${shortCid}`
      : seeded
        ? `IPFS seeding · served ${served} · fetched ${fetched} · ${shortCid}`
        : `IPFS fetching · fetched ${fetched} · ${shortCid}`;
  const compactText = !hasCid ? 'IPFS idle' : partial ? `IPFS partial ${served}↑/${fetched}↓` : `IPFS ${served}↑/${fetched}↓`;
  return { text, compactText, hasCid, seeded, partial, blocksSeeded, served, fetched, shortCid };
}

/** ---- HUD P2P honesty (UX STEER 2026-12-16): the old pill read
 *  `P2P RELAY ONLY` whenever online with 0 players, which looks
 *  broken to a solo player (relay-only is the NORMAL solo state).
 *  Three honest online states from existing signals only:
 *  solo+online+0 players => `Connected (waiting for players)`;
 *  >=1 player, no direct WebRTC yet => `P2P (relayed)`;
 *  >=1 direct WebRTC => `P2P (direct)`. Direct proof, any of:
 *  joinDiag.directWebrtcPeers>0, directWebrtcPeers>0, a connEvidence
 *  row with directWebrtc===true, or the exact `webrtc` transport
 *  label (DCUtR — never `webrtc-direct` to Kubo, never relayed
 *  circuit forms, both of which transportLabel keeps distinct).
 *  Pure: garbage counts read 0, missing state reads connecting. */
export type P2pHudState = 'connecting' | 'solo' | 'relayed' | 'direct' | 'offline' | 'error';

export function p2pHudState(input?: {
  state?: unknown;
  playerPeers?: unknown;
  transports?: readonly unknown[] | null;
  joinDiag?: { directWebrtcPeers?: unknown } | null;
  directWebrtcPeers?: unknown;
  connEvidence?: readonly { directWebrtc?: unknown }[] | null;
} | null): P2pHudState {
  const st = typeof input?.state === 'string' ? input.state : '';
  if (st === 'error') return 'error';
  if (st === 'offline') return 'offline';
  if (st !== 'online') return 'connecting';
  const players = joinCleanCount(typeof input?.playerPeers === 'number' ? input.playerPeers : undefined);
  if (players === 0) return 'solo';
  const diagN = joinCleanCount(typeof input?.joinDiag?.directWebrtcPeers === 'number' ? input.joinDiag.directWebrtcPeers : undefined);
  const directN = joinCleanCount(typeof input?.directWebrtcPeers === 'number' ? input.directWebrtcPeers : undefined);
  const rowDirect = Array.isArray(input?.connEvidence) && input.connEvidence.some((r) => r?.directWebrtc === true);
  const labelDirect = Array.isArray(input?.transports) && input.transports.some((t) => t === 'webrtc');
  return diagN > 0 || directN > 0 || rowDirect || labelDirect ? 'direct' : 'relayed';
}

export function p2pHudLabel(input?: Parameters<typeof p2pHudState>[0], touch = false): string {
  switch (p2pHudState(input)) {
    case 'solo': return touch ? 'SOLO' : 'Connected (waiting for players)';
    case 'relayed': return touch ? 'P2P RELAYED' : 'P2P (relayed)';
    case 'direct': return touch ? 'P2P DIRECT' : 'P2P (direct)';
    case 'offline': return touch ? 'OFFLINE' : 'P2P OFFLINE';
    case 'error': return touch ? 'ERROR' : 'P2P ERROR';
    default: return touch ? 'CONNECTING…' : 'P2P CONNECTING…';
  }
}

/** ---- Join gate + joining-screen diagnostics (human 2026-12-15
 *  ~16:20/16:35 CET, Lane-1 slice 1 of the 0a2 mandate): after Start
 *  Game the player must see HONEST join stages (scene -> node ->
 *  bootstrappers -> topic/players -> ready) with a live Helia/P2P
 *  diagnostics panel, instead of a tank already driving in a silently
 *  half-connected arena while the pill says CONNECTING. This slice
 *  ships the pure state machine + formatting + the overlay panel;
 *  the sandbox pen (drive/fire while waiting) shipped in slice 2
 *  (#29953740: sealed destructible pen + breakout + carry-over).
 *  ADR (carry-over, decided now so the sandbox slice inherits it):
 *  sandbox points/upgrades CARRY INTO the real arena unchanged —
 *  one continuous survival economy, no conversion/reset — and when
 *  P2P fails the sandbox becomes the labelled offline mode. */
export type JoinStage =
  | 'scene'
  | 'node'
  | 'connecting'
  | 'topic'
  | 'ready'
  | 'offline'
  | 'error';

export const JOIN_STAGE_ORDER: readonly JoinStage[] = [
  'scene', 'node', 'connecting', 'topic', 'ready',
];

export const JOIN_STAGE_LABELS: Record<JoinStage, string> = {
  scene: 'Loading scene',
  node: 'Starting P2P node',
  connecting: 'Connecting to bootstrappers',
  topic: 'Joining topic',
  ready: 'Ready',
  offline: 'Offline mode',
  error: 'Connection failed',
};

/** Join deadline: past this without `ready`, the gate offers the
 *  labelled offline choice (or retry after an error). Normal joins
 *  complete in seconds — the deadline only bounds a wedged join. */
export const JOIN_DEADLINE_MS = 20_000;
/** Diagnostics-panel refresh cap (~4Hz): NetStatus already arrives
 *  event-driven; the overlay re-renders at most this often so a
 *  chatty node can never churn React at frame rate on a phone. */
export const JOIN_DIAGNOSTICS_REFRESH_MS = 250;
/** Sandbox-exit grace (UX STEER 2026-12-16): once other players are
 *  first detected, entry waits this long (2–4s bound) in the sandbox
 *  so roster/spawn-near upgrade settles, then enters — REGARDLESS of
 *  direct WebRTC (never gated on it: symmetric-NAT pairs enter on the
 *  relay after the grace, solo/topic-only joins enter immediately).
 *  The grace is a pure function of (nowMs, playersFirstSeenAtMs) in
 *  joinStageFor — no timers, no new wire/topic/floodPublish surface. */
export const JOIN_PEER_GRACE_MS = 3_000;

/** ---- Sandbox pen (human 2026-12-15 ~16:35 CET, 0a2 slice 2):
 *  while the join gate is locked the player is NOT frozen — they
 *  spawn inside a sealed pen at the arena spawn (4 destructible
 *  walls, standard crack/HP progression), can drive/aim/fire at the
 *  parked training dummies, and earn/spend points on the SAME
 *  upgrade tracks used later. Per the slice-1 ADR, sandbox
 *  points/upgrades CARRY INTO the real arena unchanged — this is
 *  one continuous local economy: the pen is the waiting room, not a
 *  separate currency. On ready the pen dissolves (fade via the
 *  overlay unmount + a short notice); on failure it becomes the
 *  labelled offline mode. Pure geometry/economy below is unit-
 *  pinned (sealed ring, breakout budget, crack quartiles). */
/** Pen half-size: the ring sits this far from spawn on each axis, so
 *  the pen interior is ~(2*half)^2 with the spawn plaza's clear disc
 *  (SPAWN_CLEAR_RADIUS 12) inside it — no maze wall interferes. */
export const SANDBOX_PEN_HALF = 9;
/** Pen/ext walls share the shipped presentation thickness. */
export const SANDBOX_WALL_THICKNESS = 0.9;
/** Hidden HP per pen wall segment: at stock SHELL_DAMAGE 34 a pen
 *  wall takes SANDBOX_WALL_HP/34 ≈ 6 hits; the upgraded gun
 *  (damage level 1, 51) takes 4 — breakout is a deliberate grind,
 *  telegraphed by cracks, not a one-shot. */
export const SANDBOX_WALL_HP = 204;
/** Arena maze wall HP (destructible walls, 2026-12-16): ~6 stock hits
 *  (34 dmg) or ~2 maxed-gun hits. Synced via wallHit/wallDown. */
export const ARENA_WALL_HP = 204;
export const SANDBOX_WALL_DAMAGE_PER_HIT = SHELL_DAMAGE;
/** Points earned per sandbox kill / per wall hit / per wall break
 *  (wallHit/wallDown are LOCAL economy here — sandbox-scoped knock-
 *  on: the same points are the real-arena points per the ADR). */
export const SANDBOX_POINTS_PER_KILL = 100;
export const SANDBOX_POINTS_PER_WALL_HIT = 5;
export const SANDBOX_POINTS_PER_WALL_BREAK = 50;
/** Upgrade track caps + costs (damage track exists today; heavy-slug
 *  is a points sink that multiplies damage — see sandboxGunDamage). */
export const SANDBOX_MAX_DAMAGE_LEVEL = 2;
export const SANDBOX_DAMAGE_UPGRADE_COST = 150;
export const SANDBOX_MAX_HEAVY_LEVEL = 1;
export const SANDBOX_HEAVY_UPGRADE_COST = 400;
/** Damage multiplier per damage level (+50% each) and heavy slug
 *  (x3 total, charged like the shipped cooldown). */
export const SANDBOX_DAMAGE_PER_LEVEL = 1.5;
export const SANDBOX_HEAVY_MULTIPLIER = 2;

export interface SandboxWallDef {
  id: string;
  /** centre x/z of the segment (y derives from WALL height) */
  x: number;
  z: number;
  /** long axis: 'x' for N/S walls, 'z' for E/W walls */
  axis: 'x' | 'z';
  /** full segment length along the axis */
  len: number;
  hp: number;
}

/** The sealed pen + one extension chamber east of it (the breakout
 *  reward): 4 pen walls ring spawn at SANDBOX_PEN_HALF; the east
 *  chamber adds 3 more walls (E wall of the chamber + its N/S
 *  returns) leaving its west side open where the pen's east wall was
 *  — blast the pen east wall and you can drive into the chamber.
 *  Segment length = 2*HALF + thickness so corners seal with no gaps.
 *  Deterministic pure geometry (no RNG): same boxes on every peer. */
export function sandboxWalls(): SandboxWallDef[] {
  const h = SANDBOX_PEN_HALF;
  const t = SANDBOX_WALL_THICKNESS;
  const len = 2 * h + t;
  const hp = SANDBOX_WALL_HP;
  const walls: SandboxWallDef[] = [
    { id: 'pen-north', x: 0, z: -h, axis: 'x', len, hp },
    { id: 'pen-south', x: 0, z: h, axis: 'x', len, hp },
    { id: 'pen-west', x: -h, z: 0, axis: 'z', len, hp },
    { id: 'pen-east', x: h, z: 0, axis: 'z', len, hp },
    // Extension chamber east of the pen (breakout reward): its east
    // wall + N/S returns; west side is the (destructible) pen-east.
    { id: 'ext-east', x: 3 * h, z: 0, axis: 'z', len, hp },
    { id: 'ext-north', x: 2 * h, z: -h, axis: 'x', len: 2 * h + t, hp },
    { id: 'ext-south', x: 2 * h, z: h, axis: 'x', len: 2 * h + t, hp },
  ];
  return walls;
}

/** Crack quartile 0..3 for a wall at `hpLeft` of `hpMax` (0 = pristine,
 *  3 = about to break). Invalid inputs read as pristine (0) so a
 *  poisoned stamp can never render a phantom-cracked wall. */
export function sandboxCrackLevel(hpLeft: number, hpMax: number): number {
  if (!Number.isFinite(hpLeft) || !Number.isFinite(hpMax) || hpMax <= 0) return 0;
  const frac = Math.max(0, Math.min(1, hpLeft / hpMax));
  if (frac >= 0.999) return 0;
  if (frac > 0.66) return 1;
  if (frac > 0.33) return 2;
  return 3;
}

/** Effective shell damage for the sandbox economy: stock damage
 *  scaled by the damage track (+50%/level) and the heavy-slug
 *  multiplier. Sanitized: negative/NaN levels read as 0 (stock). */
export function sandboxGunDamage(damageLevel: number, heavyLevel: number): number {
  const lvl = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  const d = Math.min(SANDBOX_MAX_DAMAGE_LEVEL, lvl(damageLevel));
  const hv = Math.min(SANDBOX_MAX_HEAVY_LEVEL, lvl(heavyLevel));
  let dmg = SHELL_DAMAGE * Math.pow(SANDBOX_DAMAGE_PER_LEVEL, d);
  if (hv > 0) dmg *= SANDBOX_HEAVY_MULTIPLIER;
  return Math.round(dmg);
}

/** Hits to break one pen wall with the given loadout (ceil). */
export function sandboxWallHitsToBreak(damageLevel: number, heavyLevel: number): number {
  const dmg = sandboxGunDamage(damageLevel, heavyLevel);
  return dmg > 0 ? Math.ceil(SANDBOX_WALL_HP / dmg) : Infinity;
}

/** Apply one wall hit to a wall's hp (floored at 0). Pure. */
export function sandboxDamageWall(hpLeft: number, damage: number): number {
  const hp = Number.isFinite(hpLeft) ? hpLeft : 0;
  const dmg = Number.isFinite(damage) && damage > 0 ? damage : 0;
  return Math.max(0, hp - dmg);
}

/** Can the player afford + apply an upgrade purchase? Pure result
 *  (new points/levels or unchanged when unaffordable/maxed). */
/** ---- Sandbox target dummies (0a2 slice 3, Lane 1 #29953748):
 *  parked training tanks INSIDE the pen so the waiting room has
 *  real targets — earns the kill points toward the first upgrade
 *  (100/kill vs the 150 damage track) without firing at a wall.
 *  They ride the existing dummy pipeline (Tank `dummy` + fighter
 *  state + shell sweep); GameScene mounts them ONLY while the
 *  sandbox is active and force-spawns their fighters (they must
 *  exist before the first target build, so a shell can never hit a
 *  missing key), then they dissolve with the pen on ready. Pure
 *  geometry + identity below is unit-pinned: strictly inside the
 *  pen ring (|coord| + tank half < SANDBOX_PEN_HALF), clear of the
 *  spawn disc, off the spawn heading lane (the local tank spawns
 *  at yaw −π/4 driving SE; a target on that ray — or its opposite,
 *  where the smoke spec's W-drive goes — pins the tank nose-first;
 *  run-2 diag had B at (−5.5,+5.5) exactly on the drive ray), off
 *  both rays, and clear of the
 *  ext-east breakout lane (|z| >= 2 keeps the x-axis gap path open
 *  toward the extension chamber). Positions are world XZ; the
 *  GameScene defs add y = TANK_GROUND_Y. */
export interface SandboxTargetDef {
  key: string;
  name: string;
  color: string;
  x: number;
  z: number;
}
export const SANDBOX_TARGETS: readonly SandboxTargetDef[] = [
  { key: 'sandbox-target-a', name: 'Pen Target A', color: PLAYER_COLORS[3], x: 5.5, z: -5.5 },
  { key: 'sandbox-target-b', name: 'Pen Target B', color: PLAYER_COLORS[4], x: -5.5, z: -2.5 },
];

/** Sandbox kill points: a parked pen target pays less than a real
 *  range dummy (SANDBOX_POINTS_PER_KILL) — it is a waiting-room
 *  warm-up, so the first damage upgrade (150) still takes a wall
 *  break or two kills plus hits, not one free shot. */
export const SANDBOX_POINTS_PER_TARGET_KILL = 75;

/** Pure predicate: is this target position a legal in-pen spot?
 *  Inside the ring with tank-radius margin, off spawn centre, and
 *  off the east breakout lane. Unit-pinned against SANDBOX_TARGETS. */
export function sandboxTargetInPen(x: number, z: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  const lim = SANDBOX_PEN_HALF - 1.5; // tank half ~1 + margin
  if (Math.abs(x) > lim || Math.abs(z) > lim) return false;
  if (Math.hypot(x, z) < 3) return false; // clear of the spawn point
  if (Math.abs(z) < 2) return false; // keep the ext-east breakout lane open
  return true;
}

export interface SandboxEconomy {
  points: number;
  damageLevel: number;
  heavyLevel: number;
}
export function sandboxBuyUpgrade(eco: SandboxEconomy, track: 'damage' | 'heavy'): SandboxEconomy {
  const pts = Number.isFinite(eco.points) && eco.points > 0 ? Math.floor(eco.points) : 0;
  const dl = Number.isFinite(eco.damageLevel) && eco.damageLevel > 0 ? Math.floor(eco.damageLevel) : 0;
  const hv = Number.isFinite(eco.heavyLevel) && eco.heavyLevel > 0 ? Math.floor(eco.heavyLevel) : 0;
  if (track === 'damage') {
    if (dl >= SANDBOX_MAX_DAMAGE_LEVEL || pts < SANDBOX_DAMAGE_UPGRADE_COST) return { points: pts, damageLevel: dl, heavyLevel: hv };
    return { points: pts - SANDBOX_DAMAGE_UPGRADE_COST, damageLevel: dl + 1, heavyLevel: hv };
  }
  if (hv >= SANDBOX_MAX_HEAVY_LEVEL || pts < SANDBOX_HEAVY_UPGRADE_COST) return { points: pts, damageLevel: dl, heavyLevel: hv };
  return { points: pts - SANDBOX_HEAVY_UPGRADE_COST, damageLevel: dl, heavyLevel: hv + 1 };
}


export interface JoinStatusLike {
  state?: string;
  peerId?: string;
  peers?: number;
  relayPeers?: number;
  playerPeers?: number;
  topicPeers?: number;
  transports?: readonly string[];
  error?: string;
  ipfsCid?: string | null;
  ipfsSeeded?: boolean;
  ipfsBlocksSeeded?: number;
  ipfsWalkIncomplete?: boolean;
  blocksFetched?: number;
  bytesFetched?: number;
  blocksServed?: number;
  bytesServed?: number;
  /** Lane-0 #29953767 rich diagnostics snapshot (per-bootstrap states,
   *  reservation/hop, gateway-vs-Bitswap split). Display-only: never
   *  gates joins. Absent on old literals => flat fallback lines. */
  joinDiag?: JoinDiag | null;
  /** Direct-WebRTC player peers (Lane-0 joinDiag count, ≤4 Hz):
   *  distinct players with a DCUtR `/webrtc` conn — webrtc-direct to
   *  Kubo and relayed `…/p2p-circuit/webrtc/…` never count. */
  directWebrtcPeers?: number;
  /** Per-player conn evidence rows (directWebrtc flag per peer). */
  connEvidence?: readonly { directWebrtc?: unknown }[] | null;
}

export interface JoinGateInput {
  elapsedMs: number;
  totalMs?: number;
  status?: JoinStatusLike | null;
  sceneReady?: boolean;
  offlineChosen?: boolean;
  /** UX STEER 2026-12-16: absolute clock of this render + when other
   *  players were FIRST seen (>0 playerPeers). Both present => a
   *  bounded grace before arena entry (see JOIN_PEER_GRACE_MS);
   *  either absent/invalid => enter immediately (fail-open, never a
   *  soft-lock for a caller that does not stamp first-seen). */
  nowMs?: number;
  playersFirstSeenAtMs?: number | null;
}

export interface JoinGateState {
  stage: JoinStage;
  /** input/fire/publish unlocked (ready, or player chose offline) */
  unlocked: boolean;
  /** deadline passed without ready/error: offer offline/retry */
  timedOut: boolean;
  /** stage index in JOIN_STAGE_ORDER (-1 for offline/error) */
  stageIndex: number;
  errorText: string;
}

function joinCleanCount(v: number | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

/** Pure join state machine. Transitions (monotonic along
 *  JOIN_STAGE_ORDER except the terminal offline/error exits):
 *  scene --sceneReady--> node --peerId--> connecting --relayPeers>0 OR
 *  transports>0--> topic --playerPeers>0 OR topicPeers>0--> ready.
 *  `error` state wins immediately (named error shown, retry offered);
 *  `offline` NetStatus or an explicit player choice -> offline /
 *  unlocked; elapsed >= deadline without ready -> stage stays but
 *  `timedOut` unlocks the offline choice. Invalid elapsed reads as 0. */
export function joinStageFor(input: JoinGateInput): JoinGateState {
  const elapsed = typeof input.elapsedMs === 'number' && Number.isFinite(input.elapsedMs) && input.elapsedMs > 0 ? input.elapsedMs : 0;
  const total = typeof input.totalMs === 'number' && Number.isFinite(input.totalMs) && input.totalMs > 0 ? input.totalMs : JOIN_DEADLINE_MS;
  const timedOut = elapsed >= total;
  const s = input.status ?? null;
  const errorText = netErrorDisplayText(typeof s?.error === 'string' ? s.error : undefined);
  const done = (stage: JoinStage, unlocked: boolean, to: boolean): JoinGateState =>
    ({ stage, unlocked, timedOut: to && stage !== 'ready', stageIndex: JOIN_STAGE_ORDER.indexOf(stage), errorText });
  if (input.offlineChosen || s?.state === 'offline') return done('offline', true, timedOut);
  if (s?.state === 'error') return done('error', false, timedOut);
  if (!input.sceneReady) return done('scene', false, timedOut);
  const hasNode = typeof s?.peerId === 'string' && s.peerId.trim().length > 0;
  if (!hasNode) return done('node', false, timedOut);
  const connected = joinCleanCount(s?.relayPeers) > 0 || (Array.isArray(s?.transports) && s.transports.length > 0);
  if (!connected) return done('connecting', false, timedOut);
  const inTopic = joinCleanCount(s?.playerPeers) > 0 || joinCleanCount(s?.topicPeers) > 0;
  if (!inTopic) return done('topic', false, timedOut);
  // Sandbox-exit grace (UX STEER 2026-12-16): players present => hold
  // in the topic/sandbox stage until JOIN_PEER_GRACE_MS after they
  // were first seen, so roster/upgrade settles. NEVER waits on direct
  // WebRTC — the release condition is purely elapsed grace. Solo
  // (topicPeers-only, 0 players) enters immediately; a missing/invalid
  // first-seen stamp fails open to immediate entry (no soft-lock).
  if (joinCleanCount(s?.playerPeers) > 0) {
    // Fast-path (instant-feel): a direct WebRTC connection has ALREADY
    // landed inside the grace window, so the roster/upgrade settle the
    // grace exists for is already done — enter immediately. Never BLOCK
    // on WebRTC: without it the bounded grace below still applies.
    if (Array.isArray(s?.transports) && s.transports.includes('webrtc')) {
      return done('ready', true, false);
    }
    const first = input.playersFirstSeenAtMs;
    const now = input.nowMs;
    if (typeof first === 'number' && Number.isFinite(first) && typeof now === 'number' && Number.isFinite(now)) {
      if (now - first < JOIN_PEER_GRACE_MS) return done('topic', false, timedOut);
    }
  }
  return done('ready', true, false);
}

/** True when a status emission may re-render the diagnostics panel:
 *  the first emission always paints; later ones at most every
 *  JOIN_DIAGNOSTICS_REFRESH_MS. Stage/error changes paint immediately
 *  (the player must never stare at a stale stage). Invalid stamps
 *  read as "paint" (fail-open to showing fresh data, never stale). */
export function shouldRefreshJoinDiagnostics(
  lastPaintMs: number,
  nowMsValue: number,
  stageChanged: boolean,
): boolean {
  if (stageChanged) return true;
  if (!Number.isFinite(lastPaintMs) || !Number.isFinite(nowMsValue)) return true;
  return nowMsValue - lastPaintMs >= JOIN_DIAGNOSTICS_REFRESH_MS;
}

export interface JoinDiagnostics {
  shortPeerId: string;
  transports: string;
  relayPeers: number;
  playerPeers: number;
  topicPeers: number;
  hasWebRtc: boolean;
  relayState: string;
  ipfs: IpfsHudSummary;
  bytesFetched: number;
  bytesServed: number;
  lines: string[];
  /** lines rendered from status.joinDiag via formatJoinDiagLines when
   *  a well-formed snapshot rides the status, else null (flat lines). */
  joinDiagLines: string[] | null;
}

/** `12D3KooW…xYz9` style short id; '' when unknown (never invents one). */
export function shortPeerId(peerId: string | null | undefined): string {
  const id = typeof peerId === 'string' ? peerId.trim() : '';
  if (id.length === 0) return '';
  return id.length > 16 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.floor(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MiB`;
}

/** Pure diagnostics formatter for the joining panel: honest zeros
 *  until the node reports real values, all counts sanitized
 *  (NaN/∞/negative/fractional -> non-negative int), CID/page and
 *  blocks/bytes split gateway-vs-Bitswap honestly (this client only
 *  knows Bitswap blockstore traffic, so fetched = Bitswap-served
 *  blocks; the page CID line names the origin CID when present). */
export function joinDiagnostics(status: JoinStatusLike | null | undefined): JoinDiagnostics {
  const s = status ?? {};
  const ipfs = ipfsHudSummary(s);
  const transports = Array.isArray(s.transports) ? s.transports.filter((t) => typeof t === 'string' && t.trim().length > 0) : [];
  const relayPeers = joinCleanCount(s.relayPeers);
  const playerPeers = joinCleanCount(s.playerPeers);
  const topicPeers = joinCleanCount(s.topicPeers);
  const bytesFetched = joinCleanCount(s.bytesFetched);
  const bytesServed = joinCleanCount(s.bytesServed);
  const hasWebRtc = transports.some((t) => t.toLowerCase().includes('webrtc'));
  const relayState = relayPeers > 0 || transports.some((t) => t.toLowerCase().includes('circuit'))
    ? 'reserved (relay connected)'
    : 'no reservation yet';
  const shortId = shortPeerId(s.peerId);
  const flatLines = [
    `Peer ${shortId || '—'}`,
    `Transports ${transports.join(' + ') || 'none yet'}`,
    `Relay peers ${relayPeers} · ${relayState}`,
    `Topic players ${playerPeers} (topic peers ${topicPeers})`,
    `Direct WebRTC ${hasWebRtc ? 'yes' : 'no'}`,
    ipfs.hasCid ? `Page CID ${ipfs.shortCid}` : 'Page CID — (not an /ipfs/ origin)',
    `IPFS ${ipfs.text}`,
    `Blocks fetched ${ipfs.fetched} (${formatBytes(bytesFetched)}) · served ${ipfs.served} (${formatBytes(bytesServed)})`,
  ];
  // Lane-0 #29953767 handoff (#29953743): when the status carries a
  // well-formed joinDiag snapshot, the panel renders Lane-0's pinned
  // formatJoinDiagLines (per-bootstrap rows, reservation/hop,
  // gateway-vs-Bitswap split) instead of the flat fallback above.
  // Malformed snapshots fail closed to the flat lines — a diag must
  // never crash or gate the joining screen. Display-only by
  // construction: no field here feeds joinStageFor.
  let joinDiagLines: string[] | null = null;
  const jd = s.joinDiag;
  if (jd && typeof jd === 'object' && Array.isArray(jd.bootstraps)
    && jd.reservation && typeof jd.reservation === 'object'
    && jd.ipfs && typeof jd.ipfs === 'object') {
    try { joinDiagLines = formatJoinDiagLines(jd); } catch { joinDiagLines = null; }
  }
  // Display lines are label-STABLE across the flat/rich switch
  // (QA BUG-QA178-1): the rich snapshot lands a few ticks after the
  // flat status, and its raw labels (`node …`, `topic peers N ·
  // players M`, `fetched N blocks …`) share no substring with the
  // flat ones (`Peer …`, `Topic players M …`, `Blocks fetched N …`),
  // so a panel that had already painted the rich lines could never
  // satisfy a reader waiting on the flat labels (30s timeout under
  // load, though the panel was alive with real values). Re-label the
  // rich lines into the flat vocabulary here — at the Lane-1 display
  // boundary, so Lane-0's pinned `formatJoinDiagLines` output (its
  // own unit pins) is untouched; `joinDiagLines` keeps the raw
  // snapshot lines. Values are parsed from jd's own lines (never the
  // possibly-stale flat fields); unmatched lines pass through.
  const displayLines = joinDiagLines ? joinDiagLines.map((line) => {
    let m = /^node (.+)$/.exec(line);
    if (m) return `Peer ${shortId || m[1]}`;
    m = /^transports (.+)$/.exec(line);
    if (m) return `Transports ${m[1]}`;
    m = /^topic peers (\S+) · players (\S+)$/.exec(line);
    if (m) return `Topic players ${m[2]} (topic peers ${m[1]})`;
    m = /^fetched (\S+) blocks (\([^)]*\)) — (.+)$/.exec(line);
    if (m) return `Blocks fetched ${m[1]} ${m[2]} · ${m[3]}`;
    m = /^served (\S+) blocks (.+)$/.exec(line);
    if (m) return `Blocks served ${m[1]} ${m[2]}`;
    m = /^page CID (.+)$/.exec(line);
    if (m) return `Page CID ${m[1]}`;
    m = /^direct webrtc peers (.+)$/.exec(line);
    if (m) return `Direct WebRTC peers ${m[1]}`;
    return line;
  }) : flatLines;
  return { shortPeerId: shortId, transports: transports.join(' + '), relayPeers, playerPeers, topicPeers, hasWebRtc, relayState, ipfs, bytesFetched, bytesServed, lines: displayLines, joinDiagLines };
}
