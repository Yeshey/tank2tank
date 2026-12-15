/**
 * Pure alignment judge for the Playwright p2p remote-hit aim loop
 * (tests/p2p.spec.ts, QA BUG-QA243-2).
 *
 * The old loop accepted a SINGLE turret-yaw sample within 0.06 rad of
 * the desired yaw, and its second alignment re-check discarded the
 * result entirely — so shots fired at alignErr 0.06–0.24 rad while
 * the turret was still slewing (0.06 rad ≈ 3.4°, spray at 8u ≈ 2u
 * lateral, past SHELL_HIT_RADIUS) and burned the whole 25s window on
 * unaligned shots. A shot may only count once `err < threshold` has
 * held for `needed` consecutive samples; any over-threshold, NaN, or
 * missing sample resets the streak. No receipt assertion is weakened:
 * this only gates WHEN the trigger pull happens.
 */

/** Max |turretYaw − desired| (rad) that still counts as aligned. */
export const AIM_ALIGN_THRESHOLD_RAD = 0.06;
/** Consecutive in-threshold samples required before a shot counts. */
export const AIM_SUSTAINED_SAMPLES = 3;

export class SustainedAligner {
  private streakCount = 0;
  private last: number = NaN;

  constructor(
    readonly thresholdRad: number = AIM_ALIGN_THRESHOLD_RAD,
    readonly needed: number = AIM_SUSTAINED_SAMPLES,
  ) {
    if (!Number.isFinite(thresholdRad) || thresholdRad <= 0) {
      throw new RangeError(`thresholdRad must be finite and > 0 (got ${thresholdRad})`);
    }
    if (!Number.isInteger(needed) || needed < 1) {
      throw new RangeError(`needed must be an integer >= 1 (got ${needed})`);
    }
  }

  reset(): void {
    this.streakCount = 0;
    this.last = NaN;
  }

  /** Current consecutive in-threshold sample count. */
  get streak(): number {
    return this.streakCount;
  }

  /** Last pushed error (NaN until the first finite sample). */
  get lastErr(): number {
    return this.last;
  }

  /**
   * Feed one alignment sample. Returns true once `needed` consecutive
   * samples were all finite and strictly below the threshold.
   */
  push(err: number | null | undefined): boolean {
    if (typeof err === 'number' && Number.isFinite(err)) {
      this.last = err;
      this.streakCount = err < this.thresholdRad ? this.streakCount + 1 : 0;
    } else {
      this.streakCount = 0;
    }
    return this.streakCount >= this.needed;
  }
}

/** Batch form of {@link SustainedAligner}: is the tail sustained-aligned? */
export function isSustainedAligned(
  errors: readonly (number | null | undefined)[],
  thresholdRad: number = AIM_ALIGN_THRESHOLD_RAD,
  needed: number = AIM_SUSTAINED_SAMPLES,
): boolean {
  const aligner = new SustainedAligner(thresholdRad, needed);
  let aligned = false;
  for (const err of errors) aligned = aligner.push(err);
  return aligned;
}
