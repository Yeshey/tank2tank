import { describe, expect, it } from 'vitest';
import { STALE_STICK_OWNER_MS, shouldReclaimStickOwner, shouldReleaseAllSticksOnTouchEnd } from './touchStickGuards';

// Regression coverage for the old-iPhone stuck drive stick: on iOS
// Safari < 16 setPointerCapture can fail and system gestures can
// swallow pointerup, leaving the stick owned by a dead pointerId
// forever (tank drives one way, every new touch rejected). A new
// finger must reclaim a dead/stale owner but never steal from a live,
// recently-active one.

const NOW = 10_000;

describe('STALE_STICK_OWNER_MS', () => {
  it('is the 450ms idle window after which a live owner is reclaimable', () => {
    expect(STALE_STICK_OWNER_MS).toBe(450);
  });
});

describe('shouldReclaimStickOwner', () => {
  it('reclaims when there is no current owner (free stick claims normally)', () => {
    expect(shouldReclaimStickOwner({ currentOwnerId: null, newPointerId: 7, ownerStillLive: false, lastEventAtMs: 0, nowMs: NOW })).toBe(true);
    expect(shouldReclaimStickOwner({ currentOwnerId: null, newPointerId: 7, ownerStillLive: true, lastEventAtMs: NOW, nowMs: NOW })).toBe(true);
  });

  it('reclaims when the same pointerId re-reports (re-anchoring its own stick)', () => {
    expect(shouldReclaimStickOwner({ currentOwnerId: 7, newPointerId: 7, ownerStillLive: true, lastEventAtMs: NOW, nowMs: NOW })).toBe(true);
    expect(shouldReclaimStickOwner({ currentOwnerId: 7, newPointerId: 7, ownerStillLive: false, lastEventAtMs: 0, nowMs: NOW })).toBe(true);
  });

  it('reclaims a dead/dropped owner even if it was active a millisecond ago (swallowed pointerup)', () => {
    // The old-iPhone failure: pointerup never arrived, owner id is no
    // longer among the live pointers — recency must not protect it.
    expect(shouldReclaimStickOwner({ currentOwnerId: 7, newPointerId: 9, ownerStillLive: false, lastEventAtMs: NOW, nowMs: NOW })).toBe(true);
    expect(shouldReclaimStickOwner({ currentOwnerId: 7, newPointerId: 9, ownerStillLive: false, lastEventAtMs: NOW - 10, nowMs: NOW })).toBe(true);
  });

  it('reclaims a stale idle owner at/past the threshold, keeps it just below', () => {
    const base = { currentOwnerId: 7, newPointerId: 9, ownerStillLive: true };
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: NOW - STALE_STICK_OWNER_MS, nowMs: NOW })).toBe(true); // exactly at threshold
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: NOW - STALE_STICK_OWNER_MS - 1, nowMs: NOW })).toBe(true);
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: NOW - (STALE_STICK_OWNER_MS - 1), nowMs: NOW })).toBe(false);
  });

  it('never steals from a live, recently-active owner (genuine second finger on the same half)', () => {
    const base = { currentOwnerId: 7, newPointerId: 9, ownerStillLive: true };
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: NOW, nowMs: NOW })).toBe(false);
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: NOW - 100, nowMs: NOW })).toBe(false);
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: NOW - 449, nowMs: NOW })).toBe(false);
  });

  it('honours a custom staleAfterMs window', () => {
    const base = { currentOwnerId: 7, newPointerId: 9, ownerStillLive: true };
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: NOW - 500, nowMs: NOW, staleAfterMs: 1000 })).toBe(false);
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: NOW - 1000, nowMs: NOW, staleAfterMs: 1000 })).toBe(true);
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: NOW, nowMs: NOW, staleAfterMs: 0 })).toBe(true);
  });

  it('non-finite clocks never prove staleness (poisoned timestamps cannot steal a live stick)', () => {
    const base = { currentOwnerId: 7, newPointerId: 9, ownerStillLive: true };
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: NOW - 999_999, nowMs: Number.NaN })).toBe(false);
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: Number.NaN, nowMs: NOW })).toBe(false);
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: 0, nowMs: Infinity })).toBe(false);
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: -Infinity, nowMs: NOW })).toBe(false);
    expect(shouldReclaimStickOwner({ ...base, lastEventAtMs: NOW, nowMs: -Infinity })).toBe(false);
    // ...but the unconditional reclaim paths still win over poisoned clocks
    expect(shouldReclaimStickOwner({ currentOwnerId: null, newPointerId: 9, ownerStillLive: true, lastEventAtMs: Number.NaN, nowMs: Number.NaN })).toBe(true);
    expect(shouldReclaimStickOwner({ currentOwnerId: 7, newPointerId: 9, ownerStillLive: false, lastEventAtMs: Number.NaN, nowMs: Number.NaN })).toBe(true);
  });
});

describe('shouldReleaseAllSticksOnTouchEnd', () => {
  it('releases everything when no fingers remain (0, negative, non-finite)', () => {
    expect(shouldReleaseAllSticksOnTouchEnd(0)).toBe(true);
    expect(shouldReleaseAllSticksOnTouchEnd(-1)).toBe(true);
    expect(shouldReleaseAllSticksOnTouchEnd(-100)).toBe(true);
    expect(shouldReleaseAllSticksOnTouchEnd(Number.NaN)).toBe(true);
    expect(shouldReleaseAllSticksOnTouchEnd(Infinity)).toBe(true);
    expect(shouldReleaseAllSticksOnTouchEnd(-Infinity)).toBe(true);
  });

  it('keeps sticks held while at least one finger remains down', () => {
    expect(shouldReleaseAllSticksOnTouchEnd(1)).toBe(false);
    expect(shouldReleaseAllSticksOnTouchEnd(2)).toBe(false);
    expect(shouldReleaseAllSticksOnTouchEnd(5)).toBe(false);
  });
});
