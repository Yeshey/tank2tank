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
