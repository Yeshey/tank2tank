/**
 * Pure decision helpers for ThumbStick owner reclaim — extracted from
 * TouchControls so the stuck-stick policy is unit-testable without
 * React/DOM (old-iPhone drive-stick bug).
 *
 * Old iOS Safari can swallow pointerup / fail setPointerCapture, which
 * left `pointerIdRef` locked to a dead pointer forever: every future
 * touch was rejected by the ownership check and the tank kept driving
 * in one direction with no way to steer. These helpers let a NEW
 * finger reclaim a stick whose owner is provably gone — no owner, the
 * same pointer re-reporting, the owner no longer in the live-pointer
 * set, or the owner idle past the stale threshold — while still
 * refusing to steal a stick from a genuinely live, recently-active
 * finger. `touchend` with zero remaining touches is the nuclear
 * fallback: no fingers on screen means no stick may stay latched.
 *
 * Zero React/DOM imports; non-finite clocks never reclaim on staleness
 * alone (a poisoned timestamp cannot prove the owner is dead) and
 * never keep a stick alive after every finger lifted.
 */
export const STALE_STICK_OWNER_MS = 450;

export function shouldReclaimStickOwner(args: {
  currentOwnerId: number | null;
  newPointerId: number;
  ownerStillLive: boolean;
  lastEventAtMs: number;
  nowMs: number;
  staleAfterMs?: number;
}): boolean {
  const { currentOwnerId, newPointerId, ownerStillLive, lastEventAtMs, nowMs, staleAfterMs } = args;
  if (currentOwnerId === null) return true;
  if (currentOwnerId === newPointerId) return true;
  if (!ownerStillLive) return true;
  return (
    Number.isFinite(nowMs) &&
    Number.isFinite(lastEventAtMs) &&
    nowMs - lastEventAtMs >= (staleAfterMs ?? STALE_STICK_OWNER_MS)
  );
}

export function shouldReleaseAllSticksOnTouchEnd(remainingTouchCount: number): boolean {
  return !Number.isFinite(remainingTouchCount) || remainingTouchCount <= 0;
}
