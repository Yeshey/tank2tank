// Player-vs-player ram collision (human 2026-12-16): pure damage curve +
// contact arbitration for the `ram` wire message. Physics (Rapier) owns
// separation; this module owns how much damage a hard contact deals and
// who is the attacker, so both peers compute the same verdict from the
// same relative-speed evidence.
//
// Model (victim-authoritative mirror of `hit`):
// - Each peer detects its OWN local-vs-remote contacts locally (its
//   dynamic body vs the remote kinematic body) and publishes a `ram`
//   claim naming the OTHER peer as victim when the closing speed is
//   hard enough. The victim applies `damage` to itself only.
// - Damage scales with relative (closing) speed: soft taps are free,
//   full-speed head-ons hurt about as much as a shell hit.
// - A per-pair cooldown (both sides, same constant) bounds claim rate
//   so a grinding overlap cannot machine-gun claims; the wire seq +
//   boundary dedup (claimRamSeq) remains the hard dedup.

/** Closing speed (u/s) at/below which a contact is a harmless tap. */
export const RAM_MIN_CLOSING_SPEED = 3.5;
/** Closing speed (u/s) at/above which ram damage saturates. */
export const RAM_MAX_CLOSING_SPEED = 14;
/** Ram damage at saturation — just under a shell hit (SHELL_DAMAGE 34). */
export const RAM_MAX_DAMAGE = 30;
/** Minimum seconds between ram claims for the same pair (either direction). */
export const RAM_CLAIM_COOLDOWN_S = 1.0;
/** Closing speed (u/s) below which a ram delivers no knockback impulse. */
export const RAM_KNOCKBACK_MIN_SPEED = 2.0;
/** Knockback impulse scales at this multiple of the closing speed. */
export const RAM_KNOCKBACK_IMPULSE_SCALE = 1.6;
/** Hard cap on the ram knockback impulse magnitude. */
export const RAM_KNOCKBACK_MAX_IMPULSE = 18;

const finiteOr = (v: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

/** Damage for a closing speed: 0 below the tap threshold, linear up to
 *  RAM_MAX_DAMAGE at/above saturation. Junk input reads as a tap (0). */
export function ramDamageForClosingSpeed(closingSpeed: number): number {
  const v = finiteOr(closingSpeed, 0);
  if (v <= RAM_MIN_CLOSING_SPEED) return 0;
  if (v >= RAM_MAX_CLOSING_SPEED) return RAM_MAX_DAMAGE;
  const t = (v - RAM_MIN_CLOSING_SPEED) / (RAM_MAX_CLOSING_SPEED - RAM_MIN_CLOSING_SPEED);
  return Math.round(RAM_MAX_DAMAGE * t);
}

/** Closing speed along the contact normal: positive when the two
 *  velocities move TOWARD each other. `n` should point from A to B. */
export function closingSpeed(
  velA: { x: number; z: number },
  velB: { x: number; z: number },
  normalFromAToB: { x: number; z: number },
): number {
  const nx = finiteOr(normalFromAToB.x, 0);
  const nz = finiteOr(normalFromAToB.z, 0);
  const len = Math.hypot(nx, nz);
  if (len <= 0) return 0;
  const ux = nx / len;
  const uz = nz / len;
  // A moving toward B (+along n) and B moving toward A (−along n) both close.
  return (velA.x - velB.x) * ux + (velA.z - velB.z) * uz;
}

/** Knockback impulse for a ram contact: `normalFromOtherToMe` (XZ,
 *  need not be normalized) gives the push-away direction; magnitude is
 *  `closingSpeed * RAM_KNOCKBACK_IMPULSE_SCALE` capped at
 *  RAM_KNOCKBACK_MAX_IMPULSE. Soft taps (below
 *  RAM_KNOCKBACK_MIN_SPEED), a zero/invalid normal, or a non-finite
 *  closing speed all read as `{ x: 0, z: 0 }` — a hard tank-to-tank
 *  hit delivers a crisp, punchy impulse instead of feeling sticky. */
export function computeRamKnockback(
  normalFromOtherToMe: { x: number; z: number },
  closingSpeedVal: number,
): { x: number; z: number } {
  const speed = finiteOr(closingSpeedVal, 0);
  if (speed < RAM_KNOCKBACK_MIN_SPEED) return { x: 0, z: 0 };
  const nxRaw = normalFromOtherToMe?.x;
  const nzRaw = normalFromOtherToMe?.z;
  if (!Number.isFinite(nxRaw) || !Number.isFinite(nzRaw)) return { x: 0, z: 0 };
  const nx = nxRaw as number;
  const nz = nzRaw as number;
  const len = Math.hypot(nx, nz);
  if (len <= 0) return { x: 0, z: 0 };
  const magnitude = Math.min(RAM_KNOCKBACK_MAX_IMPULSE, speed * RAM_KNOCKBACK_IMPULSE_SCALE);
  return { x: (nx / len) * magnitude, z: (nz / len) * magnitude };
}

/** Velocity implied by a remote pose's hull heading + ground speed:
 *  forward = (sin φ, cos φ) in XZ (the wire yaw convention). Lets
 *  GameScene compute the exact closing speed on the very FIRST
 *  collision frame instead of reading a not-yet-seeded `{0,0}` sampled
 *  velocity. Non-finite inputs read as `{ x: 0, z: 0 }`. */
export function remoteVelocityFromPose(hullYaw: number, speed: number): { x: number; z: number } {
  if (!Number.isFinite(hullYaw) || !Number.isFinite(speed)) return { x: 0, z: 0 };
  return { x: Math.sin(hullYaw) * speed, z: Math.cos(hullYaw) * speed };
}

// A charge needs real momentum into the target. An oncoming opponent
// cannot trigger a stationary shield's bonus by supplying the speed.
export const CHARGE_SPEED = 12.4;
export const CHARGE_COST = 12;

export function shieldRamDamage(approach: number, closing: number, shield: number): number {
  if (!Number.isFinite(approach) || !Number.isFinite(closing) || !Number.isFinite(shield)) return 0;
  if (approach < CHARGE_SPEED || closing < 10 || shield < CHARGE_COST) return 0;
  return Math.round(Math.min(180, 100 + (approach - CHARGE_SPEED) * 15));
}

export interface RamContact {
  /** canonical peer id of the OTHER tank (the victim of our claim) */
  victimPeerId: string;
  /** closing speed at contact (u/s) */
  closingSpeed: number;
}

/** Arbitration result for one detected contact: publish a ram claim
 *  (attacker=self, victim=other) or stay silent. Pure — the caller owns
 *  the clock and the last-claim map. */
export function ramClaimForContact(
  contact: RamContact,
  nowS: number,
  lastClaimAtS: number | undefined,
): { damage: number; relativeSpeed: number } | null {
  const damage = ramDamageForClosingSpeed(contact.closingSpeed);
  if (damage <= 0) return null;
  const now = finiteOr(nowS, 0);
  const last = lastClaimAtS === undefined ? -Infinity : finiteOr(lastClaimAtS, -Infinity);
  if (now - last < RAM_CLAIM_COOLDOWN_S) return null;
  return { damage, relativeSpeed: Math.round(finiteOr(contact.closingSpeed, 0) * 100) / 100 };
}

const unit = (value: number) => Math.min(1, Math.max(0, finiteOr(value, 0)));
const tierIndex = (level: number) => Math.max(0, Math.min(3, Math.floor(finiteOr(level, 1)) - 1));
const positive = (value: number) => Number.isFinite(value) && value > 0 ? value : 1;
const polygonMasses = [0.32, 0.52, 0.82, 1.35];

export function entityMassFor(kind: 'polygon' | 'ai' | 'boss', level: number, scale: number): number {
  if (kind === 'polygon') return polygonMasses[tierIndex(level)];
  return (kind === 'boss' ? 2.8 : 0.95) * positive(scale);
}

export function tankMassFor(scale: number, shieldCharge = 0): number {
  return positive(scale) ** 2 * (1 + 0.55 * unit(shieldCharge));
}

interface DynamicRamInput {
  attackerVx: number;
  attackerVz: number;
  victimVx: number;
  victimVz: number;
  /** From attacker toward victim. */
  normalX: number;
  normalZ: number;
  /** Supply tankMassFor(scale, charge) for the charged mass. */
  attackerMass: number;
  victimMass: number;
  victimKind: 'polygon' | 'ai' | 'boss' | 'remote' | 'tank' | 'dummy';
  shieldCharge?: number;
}

/** Attacker gets an absolute velocity to restore after the kinematic
 * solver. Victim gets a delta to add on top of its existing motion. */
export function resolveDynamicRamImpulse(p: DynamicRamInput) {
  const vx = finiteOr(p.attackerVx, 0), vz = finiteOr(p.attackerVz, 0);
  const result = {
    attackerNextVx: vx, attackerNextVz: vz, victimPushVx: 0, victimPushVz: 0,
    victimSpin: 0, wedgedAirVy: 0, wedgedTilt: 0,
  };
  const length = Math.hypot(p.normalX, p.normalZ);
  if (!Number.isFinite(length) || length <= 0) return result;
  const nx = p.normalX / length, nz = p.normalZ / length;
  const dx = vx - finiteOr(p.victimVx, 0), dz = vz - finiteOr(p.victimVz, 0);
  const closing = dx * nx + dz * nz;
  if (closing <= 0) return result;

  const a = positive(p.attackerMass), b = positive(p.victimMass);
  const charge = unit(p.shieldCharge ?? 0);
  const speed = Math.hypot(vx, vz);
  const tangent = dz * nx - dx * nz;
  const polygon = p.victimKind === 'polygon';
  const glancing = speed >= 8 && Math.abs(tangent) >= 0.5 * speed;
  const wedge = polygon && a >= 1.25 * b && (closing >= 10 || glancing);
  // Partially elastic normal impulse, plus limited friction along the
  // tangent. Equal and opposite impulses preserve planar momentum.
  const restitution = polygon ? 0.48 : 0.22 + 0.12 * charge;
  const normalDelta = (1 + restitution) * closing;
  const shear = Math.sign(tangent) * Math.min(Math.abs(tangent) * 0.18, closing * 0.25);
  const ix = normalDelta * nx - shear * nz, iz = normalDelta * nz + shear * nx;
  const victimShare = a / (a + b);
  let recoilShare = b / (a + b);
  result.victimPushVx = ix * victimShare;
  result.victimPushVz = iz * victimShare;
  if (polygon) {
    const sign = Math.sign(tangent) || 1;
    result.victimSpin = sign * Math.min(16, (closing * 0.55 + Math.abs(shear)) * victimShare);
    if (wedge) {
      const t = unit((Math.max(speed, closing) - 8) / 18);
      result.wedgedAirVy = 5.5 + 5 * t;
      result.wedgedTilt = sign * (0.65 + 0.8 * t);
      // The tracks drive under the lifting polygon. Throw it clear of the
      // bow, including on shallow clips with little normal velocity.
      const aside = sign * (3 + 4 * t);
      result.victimPushVx -= nz * aside;
      result.victimPushVz += nx * aside;
    }
    if (a > b) {
      // Ground traction supplies the remaining impulse during a drive-through.
      const loss = wedge ? 0.08 + 0.14 * unit(b / a) * (1 - charge) : 0.38;
      recoilShare = Math.min(recoilShare, loss * speed / Math.hypot(ix, iz));
    }
  }
  result.attackerNextVx -= ix * recoilShare;
  result.attackerNextVz -= iz * recoilShare;
  return result;
}

export const WALL_SLAM_MIN_SPEED = 13;
export const WALL_SLAM_MIN_FRACTION = 0.72;

export function computeWallSlam(
  impactSpeed: number, effectiveMaxSpeed: number, shield: number, shieldLevel: number,
) {
  // A wall always consumes the entire shield. Only the resulting shatter
  // depends on the upgrade level.
  void shieldLevel;
  const maxSpeed = finiteOr(effectiveMaxSpeed, 0);
  const threshold = Math.max(WALL_SLAM_MIN_SPEED, maxSpeed * WALL_SLAM_MIN_FRACTION);
  if (finiteOr(impactSpeed, 0) < threshold) {
    return {
      triggered: false, hpDamage: 0, shieldAbsorbed: 0, shieldBroken: false,
      reboundSpeed: 0, airPopVy: 0, intensity: 0,
    };
  }
  const t = unit((impactSpeed - threshold) / Math.max(4, maxSpeed - threshold));
  const shieldAbsorbed = Math.max(0, finiteOr(shield, 0));
  return {
    triggered: true, hpDamage: shieldAbsorbed > 0 ? 0 : Math.round(14 + 22 * t),
    shieldAbsorbed, shieldBroken: shieldAbsorbed > 0,
    reboundSpeed: 4 + 8 * t, airPopVy: 3.5 + 5 * t, intensity: 0.3 + 0.7 * t,
  };
}

const shatterLevels = [
  { damage: 16, radius: 8.5, knockback: 10 },
  { damage: 28, radius: 9.8, knockback: 13 },
  { damage: 40, radius: 11, knockback: 16 },
  { damage: 54, radius: 12.2, knockback: 19 },
];

export function shieldShatterSpec(shieldLevel: number) {
  return { ...shatterLevels[tierIndex(shieldLevel)] };
}

export const SHIELD_CHARGE_BUILD_S = 1.15;
export const SHIELD_CHARGE_SPEED_FRACTION = 0.80;

export interface ShieldChargeState {
  straightTimer: number;
  active: boolean;
  intensity: number;
}

export function createShieldChargeState(): ShieldChargeState {
  return { straightTimer: 0, active: false, intensity: 0 };
}

export function stepShieldCharge(state: ShieldChargeState, p: {
  dt: number; speed: number; baseMaxSpeed: number; angVel: number; turnCmd: number;
  shield: number; shieldLevel: number; alive: boolean;
}) {
  const dt = Math.max(0, finiteOr(p.dt, 0));
  const wasActive = state.active;
  const speed = finiteOr(p.speed, 0);
  const base = finiteOr(p.baseMaxSpeed, 0);
  const eligible = p.alive && finiteOr(p.shield, 0) > 0 && base > 0 && speed >= 0.58 * base;
  if (!eligible) {
    state.active = false;
    state.straightTimer = state.intensity = 0;
  } else if (!state.active) {
    const straight = Math.abs(p.angVel) < 0.65 && Math.abs(p.turnCmd) < 0.35;
    state.straightTimer = straight && speed >= base * SHIELD_CHARGE_SPEED_FRACTION
      ? Math.min(SHIELD_CHARGE_BUILD_S, state.straightTimer + dt) : 0;
    if (state.straightTimer + 1e-9 >= SHIELD_CHARGE_BUILD_S) {
      state.straightTimer = SHIELD_CHARGE_BUILD_S;
      state.active = true;
    }
  }
  if (state.active) state.intensity = Math.min(1, state.intensity + dt * 4);
  const { active, intensity } = state;
  const level = Math.max(1, finiteOr(p.shieldLevel, 1));
  return {
    active, intensity, justActivated: active && !wasActive,
    ramMultiplier: 1 + intensity * (0.45 + level * 0.12),
    turnBoost: 1 + 0.30 * intensity, stopResistance: intensity,
    cameraZoomOut: 0.22 * intensity,
  };
}

/** Modest self-damage suffered by a tank when slamming into a polygon or
 *  other solid entity. Scales gently with target tier & closing speed,
 *  and is reduced by bodyDamage upgrades. Absorbed by shield first. */
export function ramSelfDamageForTarget(
  victimKind: 'polygon' | 'ai' | 'boss' | 'remote' | 'dummy',
  victimLevel: number,
  closingSpeedVal: number,
  bodyDamageMultiplier = 1,
): number {
  const speed = finiteOr(closingSpeedVal, 0);
  if (speed < RAM_MIN_CLOSING_SPEED) return 0;
  const t = unit((speed - RAM_MIN_CLOSING_SPEED) / (RAM_MAX_CLOSING_SPEED - RAM_MIN_CLOSING_SPEED));
  let base = 0;
  if (victimKind === 'polygon') {
    const tierBase = [4, 6.5, 9, 13][tierIndex(victimLevel)];
    base = tierBase * (0.65 + 0.65 * t);
  } else if (victimKind === 'boss') {
    base = 12 + 10 * t;
  } else {
    base = 5 + 7 * t;
  }
  const armor = Math.sqrt(Math.max(1, finiteOr(bodyDamageMultiplier, 1)));
  return Math.max(1, Math.round(base / armor));
}

export interface PolygonPushInput {
  tankX: number;
  tankZ: number;
  tankVx: number;
  tankVz: number;
  tankForwardX: number;
  tankForwardZ: number;
  /** Signed throttle demand in [-1, 1] (+1 forward, -1 reverse). */
  driveDemand: number;
  /** Tank's effective max cruise speed (u/s). */
  maxSpeed: number;
  tankMass: number;
  polyX: number;
  polyZ: number;
  polyMass: number;
  /** Combined hull radius (tankRadius + polyRadius). */
  contactDist: number;
}

export interface PolygonPushResult {
  active: boolean;
  nx: number;
  nz: number;
  polyVx: number;
  polyVz: number;
  tankNextVx: number;
  tankNextVz: number;
  separateDist: number;
  massRatio: number;
}

/** Sustained pushing / bulldozing of a polygon in front of the tank when
 *  driving against it (even without a high-speed ram). Speed scales smoothly
 *  by `tankMass / (tankMass + polyMass * 1.15)` so small polygons glide easily
 *  ahead of the tank while huge Lv 4 hexagons feel heavy yet still yield under
 *  full throttle instead of dragging the tank backwards. */
export function resolvePolygonPush(p: PolygonPushInput): PolygonPushResult {
  const vx = finiteOr(p.tankVx, 0);
  const vz = finiteOr(p.tankVz, 0);
  const idle: PolygonPushResult = {
    active: false, nx: 0, nz: 0, polyVx: 0, polyVz: 0,
    tankNextVx: vx, tankNextVz: vz, separateDist: 0, massRatio: 0,
  };
  const dx = finiteOr(p.polyX, 0) - finiteOr(p.tankX, 0);
  const dz = finiteOr(p.polyZ, 0) - finiteOr(p.tankZ, 0);
  const dist = Math.hypot(dx, dz);
  const contactDist = positive(p.contactDist);
  if (!Number.isFinite(dist) || dist <= 1e-6 || dist > contactDist + 0.32) return idle;
  const nx = dx / dist;
  const nz = dz / dist;
  const fx = finiteOr(p.tankForwardX, 0);
  const fz = finiteOr(p.tankForwardZ, 0);
  const demand = Math.max(-1, Math.min(1, finiteOr(p.driveDemand, 0)));
  const maxSpd = Math.max(0, finiteOr(p.maxSpeed, 0));
  const velInto = Math.max(0, vx * nx + vz * nz);
  const driveInto = Math.max(0, demand * maxSpd * (fx * nx + fz * nz));
  const pushSpeed = Math.max(velInto, driveInto);
  if (pushSpeed < 0.25) return idle;

  const a = positive(p.tankMass);
  const b = positive(p.polyMass);
  const massRatio = a / (a + b * 1.15);
  const carrySpeed = pushSpeed * massRatio;
  // Preserve tangential steering velocity while replacing the solver-blocked
  // normal component with the mass-weighted bulldoze speed.
  const currentNormal = vx * nx + vz * nz;
  const tanVx = vx - currentNormal * nx;
  const tanVz = vz - currentNormal * nz;
  // Gentle lateral slide if pushing off-center so glancing pushes roll around the bow.
  const lateralCross = fx * nz - fz * nx; // sin(angle between heading & contact normal)
  const slideSpeed = Math.abs(lateralCross) > 0.22 ? Math.sign(lateralCross) * carrySpeed * 0.25 * Math.abs(lateralCross) : 0;
  // Tangent perpendicular to normal: (-nz, nx)
  const polyVx = nx * (carrySpeed * 1.06) - nz * slideSpeed + tanVx * 0.22;
  const polyVz = nz * (carrySpeed * 1.06) + nx * slideSpeed + tanVz * 0.22;
  const tankNextVx = tanVx + nx * Math.max(currentNormal, carrySpeed);
  const tankNextVz = tanVz + nz * Math.max(currentNormal, carrySpeed);
  const separateDist = Math.max(0, contactDist + 0.05 - dist);
  return {
    active: true,
    nx,
    nz,
    polyVx,
    polyVz,
    tankNextVx,
    tankNextVz,
    separateDist,
    massRatio,
  };
}
