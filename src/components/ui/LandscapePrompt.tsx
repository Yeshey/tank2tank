import { useState } from 'react';

/** A player gesture is required for fullscreen + landscape orientation lock.
 *  Keep the button available in both mobile browsers and installed PWAs so
 *  portrait users can enter fullscreen landscape in one tap.
 *
 *  iPhone Safari (every version, esp. old iOS < 16.4) reports
 *  `document.fullscreenEnabled === false` and has no `screen.orientation`
 *  at all — gating the button on either API made it never appear on
 *  iPhones. So ALWAYS render the button first; only at tap time decide
 *  whether a real fullscreen API exists, and otherwise fall back to the
 *  manual tip (rotate + Add to Home Screen, the iOS fullscreen path). */
export function LandscapePrompt() {
  const [manual, setManual] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  async function enter() {
    const doc = document as Document & { webkitRequestFullscreen?: () => Promise<void> | void };
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
    const hasFullscreen =
      typeof (doc as { requestFullscreen?: unknown }).requestFullscreen === 'function' ||
      typeof (doc as { webkitRequestFullscreen?: unknown }).webkitRequestFullscreen === 'function' ||
      typeof el.requestFullscreen === 'function' ||
      typeof el.webkitRequestFullscreen === 'function';
    if (!hasFullscreen) {
      // iPhone Safari / old iOS: no fullscreen API — minimise the URL bar
      // as far as the platform allows, then show the manual tip.
      try { window.scrollTo(0, 1); } catch { /* noop */ }
      setManual(true);
      return;
    }
    try {
      if (!document.fullscreenElement) {
        if (typeof el.requestFullscreen === 'function') await el.requestFullscreen();
        else if (typeof el.webkitRequestFullscreen === 'function') await el.webkitRequestFullscreen();
      }
      // screen.orientation is undefined on iOS < 16.4 — never assume it.
      if (typeof screen !== 'undefined' && screen.orientation && typeof (screen.orientation as { lock?: unknown }).lock === 'function') {
        await (screen.orientation as unknown as { lock: (mode: 'landscape') => Promise<void> }).lock('landscape').catch(() => undefined);
      }
    } catch {
      setManual(true);
    }
  }

  if (dismissed) return null;

  return (
    <div className="landscape-prompt" data-testid="landscape-prompt" style={{ position: 'absolute', top: 'max(158px, calc(env(safe-area-inset-top) + 144px))', zIndex: 125, pointerEvents: 'none', font: '600 13px system-ui', color: '#42607b' }}>
      {!manual ? (
        <button type="button" onPointerDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()} onClick={enter}
          style={{ pointerEvents: 'auto', font: 'inherit', color: 'inherit', background: 'white', borderRadius: 24, padding: '12px 20px', border: '1px solid #c5d2df', cursor: 'pointer' }}>
          Play fullscreen in landscape
        </button>
      ) : (
        <span
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          style={{ pointerEvents: 'auto', display: 'inline-flex', alignItems: 'center', gap: 8, font: 'inherit', color: 'inherit', background: 'white', borderRadius: 24, padding: '10px 12px 10px 18px', border: '1px solid #c5d2df' }}
        >
          Rotate phone sideways · Share → Add to Home Screen for fullscreen
          <button
            type="button"
            aria-label="Dismiss landscape prompt"
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={() => setDismissed(true)}
            style={{ pointerEvents: 'auto', font: 'inherit', color: 'inherit', background: 'transparent', border: 'none', padding: '2px 6px', fontSize: 16, lineHeight: 1, cursor: 'pointer' }}
          >
            ×
          </button>
        </span>
      )}
    </div>
  );
}
