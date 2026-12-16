import { useEffect, useState } from 'react';
import { HUD_PILL_BACKGROUND_COLOR, HUD_PILL_BORDER_COLOR, HUD_PILL_BOX_SHADOW, HUD_PILL_TEXT_COLOR } from '../../constants';
import { sharedAudioEngine } from '../../lib/audio';

/** Mute toggle for the synthesized WebAudio SFX (Lane 12 audio).
 *  - pointerEvents:auto (the HUD root is pointer-events:none).
 *  - Positioned bottom-right, just left of the radar on desktop
 *    (radar: right:16, 160px disc -> its left edge is 176px in) and
 *    left of the radar on touch layouts would collide with the aim
 *    stick zone, so on touch it sits bottom-CENTRE-left of the hint
 *    pill row instead: right of the HP pill there is crowded, so we
 *    anchor it above the hint pill, left-aligned — actually simplest
 *    collision-free slot on every layout is the bottom-right corner
 *    BELOW the radar (desktop: radar bottom is 16, disc top at 176;
 *    the button at bottom:16/right:184 sits left of the disc).
 *  - Clicking toggles the shared engine (persisted to localStorage);
 *    unmuting plays a soft ui blip so the toggle audibly lands.
 *  - Keyboard: the button is focusable and Space/Enter toggle it via
 *    native button activation; the label/aria-pressed expose state.
 *  - Diagnostic surface window.__tank2tankAudio mirrors the other
 *    __tank2tank* probes so E2E can assert mute/play without audio I/O. */
export function AudioMuteButton({ touchLayout = false }: { touchLayout?: boolean }) {
  const engine = sharedAudioEngine();
  const [muted, setMuted] = useState(() => engine.isMuted());

  useEffect(() => {
    const w = window as unknown as {
      __tank2tankAudio?: () => { muted: boolean; playCount: number; hasContext: boolean } | null;
    };
    w.__tank2tankAudio = () => ({ muted: engine.isMuted(), playCount: engine.playCount(), hasContext: engine.hasContext() });
    return () => { delete w.__tank2tankAudio; };
  }, [engine]);

  const onToggle = () => {
    const now = engine.toggleMuted();
    setMuted(now);
    if (!now) engine.play('ui');
  };

  return (
    <button
      type="button"
      data-testid="audio-mute-toggle"
      aria-pressed={muted}
      aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
      title={muted ? 'Sound effects off — click to unmute' : 'Sound effects on — click to mute'}
      onClick={onToggle}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        pointerEvents: 'auto',
        // Desktop: left of the 160px radar (right:16 + 160 + 8 gap).
        // Touch portrait: radar is 104px at right:16/bottom:280 — the
        // button at right:128/bottom:16 is below-left of it, clear of
        // the hint pill (bottom-centred, maxWidth 86vw, height ~24)
        // because it is only ~34px wide at the right edge... the hint
        // pill is centred so on a 390px phone its right edge is at
        // ~363px; right:128 puts the button's right edge at 262px —
        // INSIDE the hint's span horizontally, but the hint sits at
        // bottom:240 (touch) so vertical separation holds. Landscape
        // touch: radar 80px at bottom:190/right:14; button bottom:16
        // right:102 is clear of radar (above) and HP pill (left side).
        right: touchLayout ? 102 : 184,
        bottom: `max(14px, env(safe-area-inset-bottom))`,
        width: 38,
        height: 38,
        borderRadius: 999,
        background: HUD_PILL_BACKGROUND_COLOR,
        border: `1px solid ${HUD_PILL_BORDER_COLOR}`,
        boxShadow: HUD_PILL_BOX_SHADOW,
        color: HUD_PILL_TEXT_COLOR,
        fontSize: 16,
        lineHeight: 1,
        cursor: 'pointer',
        opacity: muted ? 0.55 : 1,
        padding: 0,
      }}
    >
      {muted ? '🔇' : '🔊'}
    </button>
  );
}
