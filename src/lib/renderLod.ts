// Distance-based render/physics LOD for remote tanks + entities.
// Pure module: zero React/Three imports so unit tests drive it directly
// and hot useFrame paths can inline the squared-distance compare.
//
// Camera focus: the shipped camera sits at tank + (CAMERA_X_OFFSET,
// CAMERA_Y_OFFSET, CAMERA_Z_OFFSET), so the ground point centred on
// screen is cameraXZ - offsetXZ. Distances are measured from that
// focus, not from the raw camera XZ (which is ~32u off-axis).

export const REMOTE_COLLIDER_RANGE = 38;
export const REMOTE_COLLIDER_RANGE_SQ = REMOTE_COLLIDER_RANGE * REMOTE_COLLIDER_RANGE;
export const REMOTE_DETAIL_RANGE = 68;
export const REMOTE_DETAIL_RANGE_SQ = REMOTE_DETAIL_RANGE * REMOTE_DETAIL_RANGE;
export const REMOTE_VISIBLE_RANGE = 135;
export const REMOTE_VISIBLE_RANGE_SQ = REMOTE_VISIBLE_RANGE * REMOTE_VISIBLE_RANGE;

export type RenderLod = 'dead' | 'culled' | 'coarse' | 'detail' | 'near';

/**
 * Classify a tank/entity for this frame from its squared distance to
 * the camera focus.
 * - `!alive` wins over every distance (`'dead'`): dead tanks park their
 *   collider and ease their scale out regardless of where they are.
 * - Non-finite / negative distSq fails safe to `'near'` (visible +
 *   collider on): a poisoned pose must never make a tank vanish or
 *   ghost through the local player.
 * - `<= REMOTE_COLLIDER_RANGE_SQ` -> `'near'`: collider ON, full visuals.
 * - `<= REMOTE_DETAIL_RANGE_SQ` -> `'detail'`: collider OFF, full visuals.
 * - `<= REMOTE_VISIBLE_RANGE_SQ` -> `'coarse'`: hull/turret transform
 *   only; skip springs, wheel spin, HP-bar billboard.
 * - else -> `'culled'`: collider OFF, visual group hidden.
 */
export function classifyRenderLod(distSq: number, alive: boolean): RenderLod {
  if (!alive) return 'dead';
  if (!Number.isFinite(distSq) || distSq < 0) return 'near';
  if (distSq <= REMOTE_COLLIDER_RANGE_SQ) return 'near';
  if (distSq <= REMOTE_DETAIL_RANGE_SQ) return 'detail';
  if (distSq <= REMOTE_VISIBLE_RANGE_SQ) return 'coarse';
  return 'culled';
}

/** Ground-plane point centred on screen for a camera at (camX, camZ)
 *  with the shipped (offsetX, offsetZ) camera offset. */
export function cameraFocusXZ(camX: number, camZ: number, offsetX: number, offsetZ: number): { x: number; z: number } {
  return { x: camX - offsetX, z: camZ - offsetZ };
}

/** Zero-alloc squared distance from (px, pz) to the camera focus. */
export function distSqToCameraFocus(px: number, pz: number, camX: number, camZ: number, offsetX: number, offsetZ: number): number {
  const dx = px - (camX - offsetX);
  const dz = pz - (camZ - offsetZ);
  return dx * dx + dz * dz;
}
