import { useState } from 'react';

/** A player gesture is required for fullscreen. Browsers without orientation
 * locking still get the fitted playfield and can rotate the device manually. */
export function LandscapePrompt() {
  const [manual, setManual] = useState(false);
  const orientation = screen.orientation as ScreenOrientation & { lock?: (mode: 'landscape') => Promise<void> };
  const supported = document.fullscreenEnabled && typeof orientation?.lock === 'function';
  async function enter() {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      await orientation.lock?.('landscape');
    } catch {
      setManual(true);
    }
  }
  return (
    <div className="landscape-prompt" data-testid="landscape-prompt" style={{ position: 'absolute', top: 'max(158px, calc(env(safe-area-inset-top) + 144px))', zIndex: 115, font: '600 13px system-ui', color: '#42607b' }}>
      {supported && !manual
        ? <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={enter}
            style={{ font: 'inherit', color: 'inherit', background: 'white', borderRadius: 24, padding: '12px 20px', border: '1px solid #c5d2df' }}>
            Play fullscreen in landscape
          </button>
        : 'Rotate for a larger playfield'}
    </div>
  );
}
