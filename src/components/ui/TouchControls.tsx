import { useCallback, useEffect, useRef, useState } from 'react';
import { touchInput, resetTouchInput } from '../../helpers/touchInput';
import { shouldReclaimStickOwner, shouldReleaseAllSticksOnTouchEnd } from '../../lib/touchStickGuards';
import { touchStickVector, touchFiring, clampFloatingStickOrigin, floatingStickMinOriginY, floatingStickDeflectionPx, TOUCH_FLOAT_ZONE_PX, TOUCH_STICK_BASE_PX, TOUCH_STICK_TRAVEL_PX, TOUCH_STICK_TRAVEL_PX_LANDSCAPE, TOUCH_KNOB_PX, TOUCH_FIRE_BUTTON_PX, TOUCH_STICK_LABEL_COLOR, TOUCH_STICK_BACKGROUND_ACTIVE_COLOR, TOUCH_STICK_BACKGROUND_IDLE_COLOR, TOUCH_STICK_BORDER_COLOR, TOUCH_STICK_BOX_SHADOW, TOUCH_STICK_KNOB_BACKGROUND_COLOR, TOUCH_STICK_KNOB_BORDER_COLOR, TOUCH_STICK_LABEL_TEXT_SHADOW, FIRE_BUTTON_BACKGROUND_COLOR, FIRE_BUTTON_BOX_SHADOW } from '../../constants';

/**
 * Floating multi-touch twin thumbsticks — unified AIM + FIRE on the
 * right stick (human directive: remove the separate FIRE button).
 *
 * - FLOATING origin: each stick owns a transparent ZONE covering its
 *   WHOLE screen half, full height (touch anywhere in the half spawns
 *   it). The spawned origin is clamped below the lifted HUD row
 *   (clampFloatingStickOrigin / floatingStickMinOriginY) so the
 *   deflected base never covers radar/HP/hint; the knob follows
 *   relative displacement from that origin and release despawns back
 *   to the idle corner ghost (a resting landmark, and the
 *   `data-testid` box E2E geometry asserts against at rest). The zone
 *   captures its pointerId, so moves outside the zone still steer,
 *   and both thumbs work simultaneously, independently.
 * - LEFT stick: drive, SCREEN-relative (stick-up = up-screen at the
 *   45 deg camera via cameraPanBasis — see screenRelativeDriveAxes;
 *   the hook converts, this file only reports screen deflection).
 * - RIGHT stick ("AIM · FIRE", warm accent border): held = aiming in
 *   the pushed direction AND firing. `onAim` sets
 *   `touchInput.firing = touchFiring(active)` on every press/move/
 *   release, and GameScene fires every frame while `firing` is true,
 *   so holding/dragging the right stick auto-fires at reload cadence
 *   while the turret tracks the stick. Release (pointerup/cancel,
 *   lostpointercapture, blur, pagehide/pageshow, visibility-hidden,
 *   death/`enabled=false`) always routes through `active=false` /
 *   `resetTouchInput()`, so firing can never stick on; the turret
 *   then holds its last aimed heading via `decideTurretAim`.
 *
 * Sticks write the shared `touchInput` singleton (60fps, no React
 * re-renders in the scene); only knob/origin is local React state.
 * `touch-action: none` stops scroll / pinch-zoom / pull-to-refresh
 * mid-battle. Mounted only on touch layouts and only while `enabled`
 * (tank alive) — `enabled=false` force-releases everything.
 */

// Stick geometry lives in constants.ts (TOUCH_STICK_BASE_PX portrait
// defaults; GameScene feeds touchLayoutCss values per orientation):
// a thumb retune must move layout + defaults together, not one surface.
// Module-level live-pointer registry (old-iPhone stuck-stick fix):
// every pointerdown adds, pointerup/cancel removes. A stick owner
// missing from this set is provably dead (its pointerup was swallowed
// by an iOS system gesture) and may be reclaimed by a new finger —
// see shouldReclaimStickOwner. Both sticks share one registry.
const livePointerIds = new Set<number>();

const STICK_RADIUS_PX = TOUCH_STICK_TRAVEL_PX; // knob travel radius (centre -> rim, inset by knob r)
const KNOB_PX = TOUCH_KNOB_PX; // thumb knob diameter at the portrait base
const BASE_PX = TOUCH_STICK_BASE_PX; // stick base diameter (portrait default)

interface StickProps {
  testId: string;
  label: string;
  side: 'left' | 'right';
  onVector: (x: number, y: number, magnitude: number, active: boolean) => void;
  /** stick base diameter + knob travel; picked from touchLayoutCss
   *  (128/52 portrait, 96/38 short landscape) */
  basePx?: number;
  travelPx?: number;
  /** height (px) of this stick's floating zone (full screen height) */
  zonePx?: number;
  /** lowest lifted-HUD bottom edge as a bottom offset; spawned origins
   *  clamp below it (see clampFloatingStickOrigin) */
  hudClearBottomPx?: number;
  /** aim stick only: clearance against the radar bottom edge on
   *  the right side (falls back to hudClearBottomPx) */
  aimHudClearBottomPx?: number;
  /** warm accent border/shadow (the unified AIM · FIRE stick) so it
   *  reads as the fire control at a glance */
  accent?: boolean;
}

function ThumbStick({ testId, label, side, onVector, basePx = BASE_PX, travelPx = STICK_RADIUS_PX, zonePx = TOUCH_FLOAT_ZONE_PX, hudClearBottomPx, aimHudClearBottomPx, accent = false }: StickProps) {
  const knobPx = Math.round((KNOB_PX / BASE_PX) * basePx);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [active, setActive] = useState(false);
  // Floating origin (viewport px) while held; null = idle corner ghost.
  // VISUAL origin only (clamped below the HUD row): the base renders
  // here so it can never cover radar/HP/hint. Deflection is measured
  // from the RAW thumb-down point (thumbOriginRef) via
  // floatingStickDeflectionPx — otherwise a clamped mid-arena spawn
  // biases every push up-screen by the clamp offset (#29953647).
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);
  const originRef = useRef<{ x: number; y: number } | null>(null);
  const thumbOriginRef = useRef<{ x: number; y: number } | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  // Last owned pointerdown/move timestamp: a live owner idle past
  // STALE_STICK_OWNER_MS is reclaimable (its moves stopped arriving).
  const lastEventAtRef = useRef(0);

  const apply = useCallback(
    (clientX: number, clientY: number) => {
      // Deflection is relative to the RAW thumb-down point (fixed for
      // the hold), so the base never chases the thumb and a HUD-clamped
      // visual spawn cannot skew the pushed direction. The knob renders
      // relative to the clamped visual origin, so it is translated by
      // (thumbOrigin - visualOrigin) to stay under the thumb.
      const t = thumbOriginRef.current;
      const o = originRef.current;
      if (!t || !o) return;
      const d = floatingStickDeflectionPx({
        thumbX: clientX, thumbY: clientY,
        thumbOriginX: t.x, thumbOriginY: t.y, travelPx,
      });
      // Visual knob follows the layout ring (`travelPx`), while gameplay
      // throttle/aim response uses a uniform 38 CSS px radius across every
      // phone so large/portrait phones feel identical to compact phones.
      const visual = touchStickVector(d.dxPx, d.dyPx, travelPx);
      const controlRadiusPx = Math.min(travelPx, TOUCH_STICK_TRAVEL_PX_LANDSCAPE);
      const control = touchStickVector(d.dxPx, d.dyPx, controlRadiusPx);
      setKnob({ x: visual.x * travelPx + (t.x - o.x), y: visual.y * travelPx + (t.y - o.y) });
      onVector(control.x, control.y, control.magnitude, true);
    },
    [onVector, travelPx],
  );

  const release = useCallback(() => {
    pointerIdRef.current = null;
    originRef.current = null;
    thumbOriginRef.current = null;
    setKnob({ x: 0, y: 0 });
    setActive(false);
    setOrigin(null);
    // onVector(..., false) is the firing stop for the aim stick:
    // onAim maps active=false to touchInput.firing=false, every path.
    onVector(0, 0, 0, false);
  }, [onVector]);

  const handleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Already owned by another finger — UNLESS that owner is provably
    // gone: dead pointer (swallowed pointerup on old iOS), idle past
    // the stale window, or this same pointer re-reporting. The old
    // unconditional return locked pointerIdRef to a dead pointer
    // forever, leaving the tank driving one way with no steering.
    if (pointerIdRef.current !== null) {
      const reclaim = shouldReclaimStickOwner({
        currentOwnerId: pointerIdRef.current,
        newPointerId: e.pointerId,
        ownerStillLive: livePointerIds.has(pointerIdRef.current),
        lastEventAtMs: lastEventAtRef.current,
        nowMs: Date.now(),
      });
      if (!reclaim) return; // genuinely held by a live, recent finger
      release();
    }
    // Sandbox upgrade reachability on touch (#29956563 L13): a thumb
    // landing on a joining-overlay buy button must tap THAT button —
    // never spawn a floating stick through the card over it. The
    // overlay is already topmost in paint/hit order (zIndex 120 >
    // the zone's 110, buttons pointerEvents:auto), so this is a
    // belt-and-braces yield for the half-zones' full-height capture:
    // if the same client point resolves to a join-card buy button,
    // leave pointerIdRef null and return WITHOUT preventDefault so
    // the button receives its click. A thumb already driving keeps
    // its capture (ownership check above runs first); sticks spawn
    // everywhere else in the half exactly as before.
    if (isJoiningUpgradeButton(document.elementFromPoint(e.clientX, e.clientY))) return;
    pointerIdRef.current = e.pointerId;
    const vw = typeof window !== 'undefined' ? window.innerWidth : e.clientX;
    const vh = typeof window !== 'undefined' ? window.innerHeight : e.clientY;
    // Spawn under the thumb anywhere in the half, clamped on-screen
    // and below the lifted HUD row so a deflected base never covers
    // radar/HP/hint (pure helper, unit-tested): a mid-arena thumb
    // spawns just below the HUD row instead of over it. The AIM
    // (right) stick additionally clears the radar bottom edge
    // (aimHudClearBottomPx, landscape 190) — sharing the drive
    // clearance grazed the radar by 2px (#29953658).
    const clearBottom = side === 'right' && aimHudClearBottomPx !== undefined ? aimHudClearBottomPx : (hudClearBottomPx ?? 0);
    const o = clampFloatingStickOrigin({
      clientX: e.clientX, clientY: e.clientY, viewportWidthPx: vw, viewportHeightPx: vh,
      basePx, minOriginY: floatingStickMinOriginY({ viewportHeightPx: vh, hudClearBottomPx: clearBottom }),
    });
    originRef.current = o;
    thumbOriginRef.current = { x: e.clientX, y: e.clientY };
    setOrigin(o);
    livePointerIds.add(e.pointerId);
    lastEventAtRef.current = Date.now();
    // Older iOS Safari lacks/throws on setPointerCapture — never let
    // it abort the claim above (the window pointermove/up fallbacks
    // below steer and release without capture).
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch { /* older iOS Safari: window-level listeners take over */ }
    setActive(true);
    e.preventDefault();
    apply(e.clientX, e.clientY);
  };
  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== pointerIdRef.current) return;
    lastEventAtRef.current = Date.now();
    e.preventDefault();
    apply(e.clientX, e.clientY);
  };
  const handleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== pointerIdRef.current) return;
    release();
  };
  // Capture lost without pointerup (browser drops capture for a
  // gesture/scroll interrupt, the element is disabled mid-hold, …):
  // pointerup/cancel never fire, so without this the stick stays
  // latched forever. lostpointercapture IS the release signal then;
  // routing it through handleUp is a no-op after a normal up because
  // release() already dropped the owner id.
  const handleLostCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== pointerIdRef.current) return;
    release();
  };

  // Lost-focus: a blur/tab-hide mid-hold may swallow the pointerup.
  // Release unconditionally (release() with no owner is a no-op
  // vector-wise: it just recentres + reports inactive, which is
  // already the idle state).
  // Window-level fallbacks (old-iPhone stuck-stick fix): when
  // setPointerCapture fails the zone div stops receiving moves once
  // the thumb slides out of its half, and an iOS system gesture can
  // swallow pointerup — so steering/release are ALSO tracked at
  // window level, and a touchend with zero fingers left force-
  // releases (zero fingers on screen = zero stuck stick). The live
  // registry is maintained here too, not only on owned downs.
  useEffect(() => {
    const onWindowPointerDown = (e: PointerEvent) => { livePointerIds.add(e.pointerId); };
    const onWindowPointerMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerIdRef.current) return;
      lastEventAtRef.current = Date.now();
      apply(e.clientX, e.clientY);
    };
    const onWindowPointerUp = (e: PointerEvent) => {
      livePointerIds.delete(e.pointerId);
      if (e.pointerId === pointerIdRef.current) release();
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!shouldReleaseAllSticksOnTouchEnd(e.touches.length)) return;
      livePointerIds.clear();
      if (pointerIdRef.current !== null) release();
    };
    window.addEventListener('pointerdown', onWindowPointerDown);
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    window.addEventListener('touchend', onTouchEnd);
    window.addEventListener('touchcancel', onTouchEnd);
    return () => {
      window.removeEventListener('pointerdown', onWindowPointerDown);
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [apply, release]);

  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState === 'hidden') release(); };
    window.addEventListener('blur', release);
    // pagehide: the last event before a bfcache freeze/discard —
    // blur/visibility-hidden do NOT reliably precede it, and the heap
    // (pointer owner + singleton) survives the freeze, so a held stick
    // would resurrect on restore (#29953595).
    window.addEventListener('pagehide', release);
    // pageshow (bfcache restore, #29953600): mirror of pagehide — if
    // the freeze dropped pagehide but kept the heap, the still-frozen
    // owner/knob would resurrect on restore; clearing at the
    // activation boundary is a no-op in normal play.
    window.addEventListener('pageshow', release);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', release);
      window.removeEventListener('pagehide', release);
      window.removeEventListener('pageshow', release);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [release]);

  const idleStyle: React.CSSProperties = origin
    ? { position: 'fixed', left: origin.x - basePx / 2, top: origin.y - basePx / 2 }
    : { position: 'absolute', bottom: 'max(36px, env(safe-area-inset-bottom))', [side]: 'max(12px, env(safe-area-inset-left))' };

  return (
    <div
      data-testid={`${testId}-zone`}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      onLostPointerCapture={handleLostCapture}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: 'absolute',
        [side === 'left' ? 'left' : 'right']: 0,
        bottom: 0,
        width: '50%',
        height: zonePx,
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTapHighlightColor: 'transparent',
        pointerEvents: 'auto',
        zIndex: 110,
      }}
    >
      <div
        data-testid={testId}
        role="application"
        aria-label={label}
        style={{
          ...idleStyle,
          width: basePx,
          height: basePx,
          boxSizing: 'border-box',
          borderRadius: '50%',
          background: active ? TOUCH_STICK_BACKGROUND_ACTIVE_COLOR : TOUCH_STICK_BACKGROUND_IDLE_COLOR,
          border: accent ? `2px solid ${FIRE_BUTTON_BACKGROUND_COLOR}` : `1.5px solid ${TOUCH_STICK_BORDER_COLOR}`,
          boxShadow: accent && active ? FIRE_BUTTON_BOX_SHADOW : TOUCH_STICK_BOX_SHADOW,
          opacity: active ? 0.96 : 0.68,
          transition: 'opacity 100ms',
          pointerEvents: 'none',
        }}
      >
        <div
          data-testid={`${testId}-knob`}
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: knobPx,
            height: knobPx,
            borderRadius: '50%',
            background: TOUCH_STICK_KNOB_BACKGROUND_COLOR,
            border: `1.5px solid ${TOUCH_STICK_KNOB_BORDER_COLOR}`,
            transform: `translate(-50%, -50%) translate(${knob.x}px, ${knob.y}px)`,
            pointerEvents: 'none',
          }}
        />
        <span
          style={{
            position: 'absolute',
            left: '50%',
            bottom: -20,
            transform: 'translateX(-50%)',
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: 1,
            color: TOUCH_STICK_LABEL_COLOR,
            textShadow: TOUCH_STICK_LABEL_TEXT_SHADOW,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          {label}
        </span>
      </div>
    </div>
  );
}

/** Does the joining overlay's sandbox upgrade row sit inside this
 *  stick zone's half (measured, #29956563 L13)? Probe-portrait puts
 *  the Damage button at x=39..185 of 390 — deep inside the DRIVING
 *  half — and probe-landscape at x=235..382 of 844. The joining card
 *  (zIndex 120) sits above the zones (zIndex 110) and only its
 *  buttons take pointer-events, so `elementsFromPoint` already
 *  resolves the button first: its card-ancestry test is the pure
 *  `contains` walk below. A touch landing ON a buy button must
 *  reach it, never spawn/steer a floating stick under the card.
 *  The held-stick `pointerIdRef` ownership is untouched (a finger
 *  already driving keeps its capture; only NEW spawns yield). */
function isJoiningUpgradeButton(el: EventTarget | null): boolean {
  if (!(el instanceof Element)) return false;
  const btn = el.closest('[data-testid="sandbox-buy-damage"],[data-testid="sandbox-buy-heavy"]');
  return !!btn && !!btn.closest('[data-testid="joining-overlay"]');
}

export function TouchControls({ enabled, stickBasePx = BASE_PX, stickTravelPx = STICK_RADIUS_PX, firePx = TOUCH_FIRE_BUTTON_PX, floatZonePx = TOUCH_FLOAT_ZONE_PX, hudClearBottomPx, aimHudClearBottomPx }: { enabled: boolean; stickBasePx?: number; stickTravelPx?: number; firePx?: number; floatZonePx?: number; hudClearBottomPx?: number; aimHudClearBottomPx?: number }) {
  // firePx is retained ONLY for prop-signature compatibility with
  // GameScene (it still feeds touchLayoutCss.firePx): the separate
  // FIRE button is gone, unified into the right AIM · FIRE stick.
  void firePx;

  const aimStickHeld = useRef(false);

  const onDrive = useCallback((x: number, y: number, _magnitude: number, active: boolean) => {
    touchInput.drive.x = x;
    touchInput.drive.y = y;
    touchInput.drive.active = active;
  }, []);

  const onAim = useCallback((x: number, y: number, _magnitude: number, active: boolean) => {
    aimStickHeld.current = active;
    touchInput.aim.x = x;
    touchInput.aim.y = y;
    touchInput.aim.active = active;
    // Unified aim + fire: holding the right stick fires continuously
    // (GameScene fires every frame while `firing` is true, gated by
    // reload cooldown); releasing stops immediately. Every ThumbStick
    // release path (up/cancel/lostpointercapture/blur/pagehide/
    // pageshow/visibility) funnels here with active=false.
    touchInput.firing = touchFiring(active);
  }, []);

  // Tank died / component unmounts: never leave a stick stuck on (or
  // firing stuck on). resetTouchInput centres both sticks and clears
  // `firing`; each ThumbStick also recentres itself on unmount.
  useEffect(() => {
    if (!enabled) {
      aimStickHeld.current = false;
      resetTouchInput();
    }
  }, [enabled]);
  useEffect(() => resetTouchInput, []);

  // Lost-focus fail-safe (mobile twin of the keyboard fix in
  // useTankControls, #29953591): if the window blurs / the tab is
  // hidden while a thumb holds the aim stick, the pointerup may
  // never be delivered and the shared singleton would keep firing
  // forever. Reset the singleton on blur / visibility-hidden /
  // pagehide / pageshow. Each ThumbStick does the same for itself
  // (release() recentres its knob and reports inactive, which sets
  // firing=false via onAim); the two converge to all-released in
  // either listener order. A still-down finger after refocus cannot
  // re-acquire a stick until it lifts and touches again (its moves
  // fail the pointerId check against a null owner) — the safe
  // direction, exactly like a keyup-after-blur on desktop.
  useEffect(() => {
    const clearHeld = () => {
      aimStickHeld.current = false;
      resetTouchInput();
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') clearHeld(); };
    window.addEventListener('blur', clearHeld);
    // pagehide (bfcache freeze/discard): same gap as the sticks above —
    // the singleton would survive frozen and re-fire on restore with
    // no finger down (#29953595).
    window.addEventListener('pagehide', clearHeld);
    // pageshow (bfcache restore, #29953600): same mirror as the sticks
    // above — a freeze that dropped pagehide must not resurrect firing.
    window.addEventListener('pageshow', clearHeld);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', clearHeld);
      window.removeEventListener('pagehide', clearHeld);
      window.removeEventListener('pageshow', clearHeld);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  if (!enabled) return null;

  // Zone height comes from the caller via touchLayoutCss.floatZonePx
  // (full screen height since #29953646). Occlusion is guarded by the
  // origin clamp below the lifted HUD row (hudClearBottomPx), not by
  // a shallow zone — a mid-arena thumb spawns just below HP/radar
  // instead of over it, or not at all.
  const zonePx = floatZonePx;

  return (
    <div
      data-testid="touch-controls"
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        zIndex: 110,
        fontFamily: 'system-ui, sans-serif',
      }}
    >
      <ThumbStick testId="drive-stick" label="DRIVE" side="left" onVector={onDrive} basePx={stickBasePx} travelPx={stickTravelPx} zonePx={zonePx} hudClearBottomPx={hudClearBottomPx} />
      <ThumbStick testId="aim-stick" label="AIM · FIRE" side="right" accent onVector={onAim} basePx={stickBasePx} travelPx={stickTravelPx} zonePx={zonePx} hudClearBottomPx={hudClearBottomPx} aimHudClearBottomPx={aimHudClearBottomPx} />
    </div>
  );
}
