import { useCallback, useEffect, useRef, useState } from 'react';
import { touchInput, resetTouchInput } from '../../helpers/touchInput';
import { touchStickVector, TOUCH_AIM_FIRE_MAGNITUDE, touchFireHeld, touchFiring } from '../../constants';

/**
 * Multi-touch twin thumbsticks + FIRE button for phones/tablets.
 *
 * - LEFT stick: drive (up = forward, down = reverse, left/right = steer).
 * - RIGHT stick: aim the turret in the pushed direction; pushing it most
 *   of the way fires repeatedly while held (hold-to-fire, like holding the
 *   mouse button), and the big FIRE button fires on press/hold — either
 *   can be used while the other thumb drives (multi-touch).
 * - Each stick captures its own pointerId, so both thumbs work at once.
 * - FIRE sits centred between the sticks (portrait 390px has no room
 *   for three 128px-wide controls in a row: 128+84+128+margins > 390).
 *
 * Sticks write the shared `touchInput` singleton (60fps, no React
 * re-renders in the scene); only the knob offset is local React state.
 * `touch-action: none` on the whole overlay stops scroll / pinch-zoom /
 * pull-to-refresh mid-battle. Mounted only on touch layouts (see
 * isTouchLayoutEnabled in GameScene) and only while its `enabled` gate
 * (tank alive) — `enabled=false` force-releases both sticks.
 */

const STICK_RADIUS_PX = 52; // knob travel radius (from centre to rim, inset by knob r)
const KNOB_PX = 54; // thumb knob diameter
const BASE_PX = 128; // stick base diameter

interface StickProps {
  testId: string;
  label: string;
  side: 'left' | 'right';
  onVector: (x: number, y: number, magnitude: number, active: boolean) => void;
  /** stick base diameter + knob travel; TouchControls picks these from
   *  constants.touchLayoutCss (128/52 portrait, 96/38 short landscape) */
  basePx?: number;
  travelPx?: number;
}

function ThumbStick({ testId, label, side, onVector, basePx = BASE_PX, travelPx = STICK_RADIUS_PX }: StickProps) {
  const knobPx = Math.round((KNOB_PX / BASE_PX) * basePx);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [active, setActive] = useState(false);
  const baseRef = useRef<HTMLDivElement>(null);
  const pointerIdRef = useRef<number | null>(null);

  const apply = useCallback(
    (clientX: number, clientY: number) => {
      const el = baseRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const v = touchStickVector(clientX - cx, clientY - cy, travelPx);
      setKnob({ x: v.x * travelPx, y: v.y * travelPx });
      onVector(v.x, v.y, v.magnitude, true);
    },
    [onVector, travelPx],
  );

  const release = useCallback(() => {
    pointerIdRef.current = null;
    setKnob({ x: 0, y: 0 });
    setActive(false);
    onVector(0, 0, 0, false);
  }, [onVector]);

  const handleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== null) return; // already owned by another finger
    pointerIdRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setActive(true);
    e.preventDefault();
    apply(e.clientX, e.clientY);
  };
  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== pointerIdRef.current) return;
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

  return (
    <div
      ref={baseRef}
      data-testid={testId}
      role="application"
      aria-label={label}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      onLostPointerCapture={handleLostCapture}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: 'absolute',
        bottom: 'max(36px, env(safe-area-inset-bottom))',
        [side]: 'max(18px, env(safe-area-inset-left))',
        width: basePx,
        height: basePx,
        borderRadius: '50%',
        background: active ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.28)',
        border: '1.5px solid rgba(140,150,165,0.55)',
        boxShadow: '0 4px 16px rgba(60,70,90,0.18)',
        backdropFilter: 'blur(6px)',
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTapHighlightColor: 'transparent',
        pointerEvents: 'auto',
        zIndex: 110,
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
          background: 'rgba(93,173,226,0.85)',
          border: '1.5px solid rgba(70,130,180,0.7)',
          transform: `translate(-50%, -50%) translate(${knob.x}px, ${knob.y}px)`,
          pointerEvents: 'none',
        }}
      />
      <span
        style={{
          position: 'absolute',
          left: '50%',
          bottom: side === 'left' ? -20 : -20,
          transform: 'translateX(-50%)',
          fontSize: 11,
          fontWeight: 700,
          letterSpacing: 1,
          color: '#5a6575',
          textShadow: '0 1px 0 rgba(255,255,255,0.7)',
          pointerEvents: 'none',
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </span>
    </div>
  );
}

export function TouchControls({ enabled, stickBasePx = BASE_PX, stickTravelPx = STICK_RADIUS_PX, firePx = 84 }: { enabled: boolean; stickBasePx?: number; stickTravelPx?: number; firePx?: number }) {
  // Held FIRE pointerIds (not a boolean): releasing one finger must
  // never cancel another finger's hold on the button (QA LOW).
  const firePointerIdsRef = useRef<Set<number>>(new Set());
  const aimFullPushRef = useRef(false);

  const syncFiring = useCallback(() => {
    touchInput.firing = touchFiring(touchFireHeld(firePointerIdsRef.current), aimFullPushRef.current);
  }, []);

  const onDrive = useCallback((x: number, y: number, _magnitude: number, active: boolean) => {
    touchInput.drive.x = x;
    touchInput.drive.y = y;
    touchInput.drive.active = active;
  }, []);

  const onAim = useCallback(
    (x: number, y: number, magnitude: number, active: boolean) => {
      touchInput.aim.x = x;
      touchInput.aim.y = y;
      touchInput.aim.active = active;
      const was = aimFullPushRef.current;
      aimFullPushRef.current = active && magnitude >= TOUCH_AIM_FIRE_MAGNITUDE;
      if (was !== aimFullPushRef.current) syncFiring();
    },
    [syncFiring],
  );

  const fireDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    firePointerIdsRef.current.add(e.pointerId);
    syncFiring();
  };
  const fireUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    firePointerIdsRef.current.delete(e.pointerId);
    syncFiring();
  };
  // Same capture-drop gap as the sticks: losing pointer capture
  // without pointerup (gesture interrupt, button disabled mid-hold)
  // must drop that id or FIRE latches on. Idempotent per id, so the
  // lostpointercapture that follows every normal pointerup is a no-op.
  const fireLostCapture = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!firePointerIdsRef.current.has(e.pointerId)) return;
    firePointerIdsRef.current.delete(e.pointerId);
    syncFiring();
  };

  // Tank died / component unmounts: never leave a stick stuck on.
  // Clearing only the singleton is not enough: a held FIRE button's
  // ref survived death and re-asserted firing=true on the next
  // aim-stick move after respawn (ghost shot). Drop both held refs.
  useEffect(() => {
    if (!enabled) {
      firePointerIdsRef.current.clear();
      aimFullPushRef.current = false;
      resetTouchInput();
    }
  }, [enabled]);
  useEffect(() => resetTouchInput, []);

  // Lost-focus fail-safe (mobile twin of the keyboard fix in
  // useTankControls, #29953591): if the window blurs / the tab is
  // hidden while a thumb holds FIRE, the pointerup may never be
  // delivered to this button (call, notification shade, app switch)
  // and the shared singleton would keep firing forever. Clear every
  // held FIRE pointer id and reset the singleton on blur /
  // visibility-hidden. Each ThumbStick does the same for itself
  // (release() recentres its knob and zeroes its vector); the two
  // converge to all-released in either listener order because
  // syncFiring recomputes from the cleared set and the parent reset
  // zeroes the singleton. A still-down finger after refocus cannot
  // re-acquire a stick until it lifts and touches again (its moves
  // fail the pointerId check against a null owner) — the safe
  // direction, exactly like a keyup-after-blur on desktop.
  useEffect(() => {
    const clearHeld = () => {
      firePointerIdsRef.current.clear();
      aimFullPushRef.current = false;
      resetTouchInput();
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') clearHeld(); };
    window.addEventListener('blur', clearHeld);
    // pagehide (bfcache freeze/discard): same gap as the sticks above —
    // FIRE ids + the singleton would survive frozen and re-fire on
    // restore with no finger down (#29953595).
    window.addEventListener('pagehide', clearHeld);
    // pageshow (bfcache restore, #29953600): same mirror as the sticks
    // above — a freeze that dropped pagehide must not resurrect FIRE.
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
      <ThumbStick testId="drive-stick" label="DRIVE" side="left" onVector={onDrive} basePx={stickBasePx} travelPx={stickTravelPx} />
      <ThumbStick testId="aim-stick" label="AIM · PUSH TO FIRE" side="right" onVector={onAim} basePx={stickBasePx} travelPx={stickTravelPx} />
      <button
        type="button"
        data-testid="fire-button"
        aria-label="Fire"
        onPointerDown={fireDown}
        onPointerUp={fireUp}
        onPointerCancel={fireUp}
        onPointerLeave={fireUp}
        onLostPointerCapture={fireLostCapture}
        onContextMenu={(e) => e.preventDefault()}
        style={{
          position: 'absolute',
          left: '50%',
          transform: 'translateX(-50%)',
          bottom: 'max(28px, env(safe-area-inset-bottom))',
          width: firePx,
          height: firePx,
          borderRadius: '50%',
          background: 'rgba(231,76,60,0.88)',
          border: '2px solid rgba(255,255,255,0.75)',
          boxShadow: '0 4px 16px rgba(160,40,30,0.35)',
          color: '#fff',
          fontSize: 17,
          fontWeight: 800,
          letterSpacing: 1,
          touchAction: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          WebkitTapHighlightColor: 'transparent',
          pointerEvents: 'auto',
          cursor: 'pointer',
        }}
      >
        FIRE
      </button>
    </div>
  );
}
