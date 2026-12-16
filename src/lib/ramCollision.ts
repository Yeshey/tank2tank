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
