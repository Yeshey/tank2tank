import { useEffect, useMemo, useState } from 'react';
import { touchLayoutCss, touchLayoutSignature } from '../constants';
import { resetTouchInput } from '../helpers/touchInput';

/**
 * Live touch-layout state for GameScene. QA (@4157c6b) flagged the mount-only
 * evaluation: rotating a phone after Play never re-decided the sticks/HUD,
 * so a portrait-started game kept the portrait lift in landscape (radar
 * under the scoreboard, oversized sticks).
 *
 * Re-evaluates on window resize/orientationchange (both fire on rotation in
 * mobile browsers) plus the coarse-pointer media query, but only commits
 * new state when `touchLayoutSignature` flips (touch<->mouse or
 * portrait<->short-landscape) — plain resizes / URL-bar show-hide that
 * don't flip it never churn the scene. On a flip-touch->mouse the sticks
 * unmount and TouchControls releases them; on any flip we also reset the
 * shared singleton so a held stick/FIRE cannot survive the rotate.
 */
export function useTouchLayout(): { touchLayout: boolean; touchCss: ReturnType<typeof touchLayoutCss>; signature: string } {
  const [signature, setSignature] = useState<string>(() => touchLayoutSignature());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const update = () => {
      setSignature((prev) => {
        const next = touchLayoutSignature();
        if (next !== prev) resetTouchInput();
        return next;
      });
    };
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    // pageshow (bfcache restore, #29953600): visibility/size at freeze
    // can differ at restore (rotated while frozen), and no resize /
    // orientationchange is guaranteed to fire then — re-evaluate the
    // signature so the restored page lays out for the CURRENT
    // orientation, not the frozen one (a no-op when unchanged).
    window.addEventListener('pageshow', update);
    const mql = typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : null;
    // iOS Safari < 14 has no MediaQueryList.addEventListener (only the
    // legacy addListener/removeListener) — calling it threw and broke
    // the hook. Feature-detect and fall back; remove symmetrically.
    const useModernMql = typeof mql?.addEventListener === 'function';
    if (useModernMql) mql.addEventListener('change', update);
    else mql?.addListener(update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.removeEventListener('pageshow', update);
      if (useModernMql) mql.removeEventListener('change', update);
      else mql?.removeListener(update);
    };
  }, []);

  return useMemo(() => {
    const touchLayout = signature.startsWith('touch');
    return { touchLayout, touchCss: touchLayoutCss(), signature };
  }, [signature]);
}
