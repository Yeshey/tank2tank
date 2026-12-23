import { useCallback, useEffect, useState } from 'react';
import { HUD_PILL_BACKGROUND_COLOR, HUD_PILL_BORDER_COLOR, HUD_PILL_BOX_SHADOW, HUD_PILL_TEXT_COLOR } from '../../constants';
import { sharedAudioEngine } from '../../lib/audio';
import { getHudTheme } from '../../lib/theme';

/** Settings entry point (mobile-friendly): a compact button next to the player name pill in the top-left corner, opening
 *  a frosted-glass modal that holds the sound toggle.
 *  - Position is clear of the bottom thumbsticks, scoreboard, radar,
 *    HP pill and P2P pill on both portrait and desktop layouts.
 *  - Every pointer surface stops propagation so touch controls / the
 *    canvas never swallow the tap (HUD root is pointer-events:none).
 *  - The sound row calls engine.unlock() BEFORE/WITH toggleMuted()
 *    inside the click handler so iOS Safari / Brave mobile WebAudio
 *    unlocks in the same user gesture; unmuting plays the 'ui' blip.
 *  - Diagnostic surface window.__tank2tankAudio keeps the exact shape
 *    { muted, playCount, hasContext } AudioMuteButton exposed, and is
 *    registered for the lifetime of this component (modal open or not)
 *    so E2E/diagnostics keep working while Settings is closed.
 *  - Safari <16 rule: no Object.fromEntries / Object.hasOwn /
 *    String.replaceAll anywhere here. */
export function SettingsMenu({
  touchLayout = false,
  darkMode = false,
  onToggleDarkMode,
}: {
  touchLayout?: boolean;
  darkMode?: boolean;
  onToggleDarkMode?: () => void;
}) {
  const engine = sharedAudioEngine();
  const theme = getHudTheme(darkMode);
  const [muted, setMuted] = useState(() => engine.isMuted());
  const [musicMuted, setMusicMuted] = useState(() => engine.isMusicMuted());
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const w = window as unknown as {
      __tank2tankAudio?: () => {
        muted: boolean;
        playCount: number;
        hasContext: boolean;
        musicMuted: boolean;
        musicPlaying: boolean;
      } | null;
    };
    w.__tank2tankAudio = () => ({
      muted: engine.isMuted(),
      playCount: engine.playCount(),
      hasContext: engine.hasContext(),
      musicMuted: engine.isMusicMuted(),
      musicPlaying: engine.isMusicPlaying(),
    });
    return () => { delete w.__tank2tankAudio; };
  }, [engine]);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  const onToggleSound = () => {
    // Unlock inside the click gesture first (iOS Safari / Brave mobile
    // require the resume to happen in the handler), then toggle.
    engine.unlock();
    const now = engine.toggleMuted();
    setMuted(now);
    if (!now) {
      engine.unlock();
      engine.play('ui');
    }
  };

  const onToggleMusic = () => {
    engine.unlock();
    const now = engine.toggleMusicMuted();
    setMusicMuted(now);
    if (!now && !engine.isMuted()) {
      engine.unlock();
      engine.play('ui');
    }
  };

  const onToggleDark = () => {
    engine.unlock();
    if (!engine.isMuted()) engine.play('ui');
    onToggleDarkMode?.();
  };

  const pillButton: React.CSSProperties = {
    background: darkMode ? theme.pillBackground : HUD_PILL_BACKGROUND_COLOR,
    border: `1px solid ${darkMode ? theme.pillBorder : HUD_PILL_BORDER_COLOR}`,
    boxShadow: darkMode ? theme.pillShadow : HUD_PILL_BOX_SHADOW,
    color: darkMode ? theme.pillText : HUD_PILL_TEXT_COLOR,
    cursor: 'pointer',
  };

  return (
    <>
      <style>{`
        .settings-trigger svg { opacity: .55; transition: opacity 120ms }
        .settings-trigger:hover svg, .settings-trigger:active svg { opacity: .95 }
      `}</style>
      <button className="settings-trigger"
        type="button"
        data-testid="settings-toggle"
        data-hud-interactive="true"
        aria-label="Settings"
        title="Settings"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onPointerDown={stop}
        onMouseDown={stop}
        onTouchStart={stop}
        style={{
          ...pillButton,
          position: 'absolute',
          pointerEvents: 'auto',
          zIndex: 140,
          top: 'max(14px, env(safe-area-inset-top))',
          left: 'max(14px, env(safe-area-inset-left))',
          width: 32,
          height: 32,
          ...(touchLayout && { border: '4px solid transparent', backgroundClip: 'padding-box', boxSizing: 'content-box', margin: -4 }),
          boxShadow: 'none',
          borderRadius: 999,
          fontSize: 17,
          lineHeight: 1,
          padding: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
          <path d="M10 2h4l.7 2.7 2 .9 2.5-1.3 2 3.5-2.1 2v4.4l2.1 2-2 3.5-2.5-1.3-2 .9L14 22h-4l-.7-2.7-2-.9-2.5 1.3-2-3.5 2.1-2V9.8l-2.1-2 2-3.5 2.5 1.3 2-.9Z" />
          <circle cx="12" cy="12" r="3.5" />
        </svg>
      </button>

      {open && (
        <>
          <div
            data-testid="settings-backdrop"
            data-hud-interactive="true"
            onClick={close}
            onPointerDown={stop}
            onMouseDown={stop}
            onTouchStart={stop}
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 144,
              pointerEvents: 'auto',
              background: theme.backdropBackground,
            }}
          />
          <div
            data-testid="settings-menu"
            data-hud-interactive="true"
            role="dialog"
            aria-label="Settings"
            onPointerDown={stop}
            onMouseDown={stop}
            onTouchStart={stop}
            style={{
              position: 'absolute',
              zIndex: 145,
              pointerEvents: 'auto',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              width: 'min(320px, calc(100vw - 32px))',
              boxSizing: 'border-box',
              borderRadius: 20,
              padding: '18px 18px 16px',
              background: theme.modalBackground,
              border: `1px solid ${darkMode ? theme.pillBorder : HUD_PILL_BORDER_COLOR}`,
              boxShadow: '0 12px 40px rgba(60,70,90,0.28)',
              backdropFilter: 'blur(10px)',
              color: darkMode ? theme.pillText : HUD_PILL_TEXT_COLOR,
              fontFamily: 'system-ui, sans-serif',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <span style={{ fontSize: 16, fontWeight: 700, letterSpacing: 0.4 }}>Settings</span>
              <button
                type="button"
                data-testid="settings-close"
                aria-label="Close settings"
                title="Close"
                onClick={close}
                onPointerDown={stop}
                onMouseDown={stop}
                onTouchStart={stop}
                style={{
                  ...pillButton,
                  width: 36,
                  height: 36,
                  minHeight: 36,
                  borderRadius: 999,
                  fontSize: 17,
                  lineHeight: 1,
                  padding: 0,
                }}
              >
                ×
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ fontSize: 15, fontWeight: 600 }}>Sound Effects</span>
                <button
                  type="button"
                  data-testid="audio-mute-toggle"
                  aria-pressed={muted}
                  aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
                  title={muted ? 'Sound effects off — click to unmute' : 'Sound effects on — click to mute'}
                  onClick={onToggleSound}
                  onPointerDown={stop}
                  onMouseDown={stop}
                  onTouchStart={stop}
                  style={{
                    ...pillButton,
                    minHeight: 40,
                    minWidth: 96,
                    borderRadius: 999,
                    padding: '8px 16px',
                    fontSize: 15,
                    fontWeight: 700,
                    opacity: muted ? 0.7 : 1,
                  }}
                >
                  {muted ? '🔇 Off' : '🔊 On'}
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ fontSize: 15, fontWeight: 600 }}>Music</span>
                <button
                  type="button"
                  data-testid="music-mute-toggle"
                  aria-pressed={musicMuted || muted}
                  aria-label={musicMuted ? 'Unmute music' : 'Mute music'}
                  title={musicMuted ? 'Music off — click to turn on' : 'Music on — click to turn off'}
                  onClick={onToggleMusic}
                  onPointerDown={stop}
                  onMouseDown={stop}
                  onTouchStart={stop}
                  style={{
                    ...pillButton,
                    minHeight: 40,
                    minWidth: 96,
                    borderRadius: 999,
                    padding: '8px 16px',
                    fontSize: 15,
                    fontWeight: 700,
                    opacity: musicMuted || muted ? 0.7 : 1,
                  }}
                >
                  {musicMuted || muted ? '🔇 Off' : '🎵 On'}
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ fontSize: 15, fontWeight: 600 }}>Dark Mode</span>
                <button
                  type="button"
                  data-testid="dark-mode-toggle"
                  aria-pressed={darkMode}
                  aria-label={darkMode ? 'Disable dark mode' : 'Enable dark mode'}
                  title={darkMode ? 'Dark mode on — click for light studio' : 'Dark mode off — click for dark studio'}
                  onClick={onToggleDark}
                  onPointerDown={stop}
                  onMouseDown={stop}
                  onTouchStart={stop}
                  style={{
                    ...pillButton,
                    minHeight: 40,
                    minWidth: 96,
                    borderRadius: 999,
                    padding: '8px 16px',
                    fontSize: 15,
                    fontWeight: 700,
                  }}
                >
                  {darkMode ? '🌙 On' : '☀️ Off'}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
