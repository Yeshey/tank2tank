// Pure physics/camera guards (zero React/Three/Rapier imports).
//
// Root cause: an alive tank whose Rapier body is stranded out-of-plane
// (parked at DEAD_TANK_PARK_Y, popped above the walls, Kinematic, or
// NaN) drives freely below/above every wall collider while still
// publishing (x, z) to peers, and CameraRig permanently stops
// following it. These helpers let Tank self-heal, CameraRig pick a
// trustworthy center, and MazeField refuse bogus stream positions.

/** Lowest Y an alive (Dynamic) tank body may legitimately sit at. */
export const ALIVE_MIN_Y = -0.5;
/** Highest Y an alive (Dynamic) tank body may legitimately sit at. */
export const ALIVE_MAX_Y = 2.0;

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/**
 * True when an alive tank body is out-of-plane and must be healed:
 * non-Dynamic bodyType, non-finite y, y outside [ALIVE_MIN_Y,
 * ALIVE_MAX_Y] (walls span y=0..2.2, so below -0.5 it passes under
 * them and above 2.0 over them), or non-finite x/z when supplied.
 */
export function isAliveBodyOutOfPlane(
  y: number,
  bodyType: number,
  x?: number,
  z?: number,
): boolean {
  return (
    bodyType !== 0 ||
    !Number.isFinite(y) ||
    y < ALIVE_MIN_Y ||
    y > ALIVE_MAX_Y ||
    (x !== undefined && !Number.isFinite(x)) ||
    (z !== undefined && !Number.isFinite(z))
  );
}

/** True when all three coordinates are finite numbers. */
export function isFiniteVec3(v: Vec3Like): boolean {
  return !!v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

/**
 * Pick a trustworthy camera center. Prefers the Rapier body position
 * (authoritative; the visual group's matrixWorld can lag a respawn
 * teleport), falls back to the group world position, and returns
 * null when both are missing/parked (y < -10) or non-finite — the
 * caller then stays at the wreck while dead/parked.
 */
export function sanitizedCameraCenter(
  rbPos: Vec3Like | null | undefined,
  groupPos: Vec3Like | null | undefined,
): Vec3Like | null {
  if (rbPos && isFiniteVec3(rbPos) && rbPos.y >= -10) {
    return { x: rbPos.x, y: rbPos.y, z: rbPos.z };
  }
  if (groupPos && isFiniteVec3(groupPos) && groupPos.y >= -10) {
    return { x: groupPos.x, y: groupPos.y, z: groupPos.z };
  }
  return null;
}

/**
 * True when a position is safe to stream maze chunks around:
 * finite x/y/z and not parked below the arena (y >= -10).
 */
export function isValidStreamPos(x: number, y: number, z: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) && y >= -10;
}
