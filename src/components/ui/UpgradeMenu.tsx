import { useEffect, useState } from 'react';
import { BULLET_UPGRADE_TRACKS, MAX_TOTAL_UPGRADES, TANK_UPGRADE_TRACKS, type DerivedUpgrades, UPGRADE_TRACKS, type UpgradeState, type UpgradeTrack } from '../../lib/upgrades';
import { AMBER_COLOR, TANK_HULL_COLOR, HUD_HP_TRACK_COLOR, HUD_PILL_BACKGROUND_COLOR, HUD_PILL_BORDER_COLOR, HUD_PILL_BOX_SHADOW, HUD_PILL_TEXT_COLOR } from '../../constants';
import { getHudTheme } from '../../lib/theme';

/** Wired tracks (2026-12-16): the Tank and Bullets sections
 *  partition every wired track. mines exists in data; its UI lands
 *  with its system — never sell an unwired purchase. */
// eslint-disable-next-line react-refresh/only-export-components
export const WIRED_TRACKS: UpgradeTrack[] = [...TANK_UPGRADE_TRACKS, ...BULLET_UPGRADE_TRACKS];

const LABELS: Record<UpgradeTrack, string> = {
  damage: 'Bullet damage',
  heavy: 'Heavy bullet',
  penetration: 'Penetration',
  reload: 'Reload',
  speed: 'Speed',
  shield: 'Shield',
  // Turret turn speed only (+25% per rank) — NOT an auto-turret: the
  // player still aims manually, the turret barrel just slews faster.
  turret: 'Turret turn',
  mines: 'Mines',
  maxHp: 'Max health',
  regen: 'Regeneration',
  maneuver: 'Maneuverability',
  bodyDamage: 'Body damage',
  ricochet: 'Wall bounce',
};

const EFFECTS: Record<UpgradeTrack, string> = {
  damage: '+25% bullet damage / rank',
  heavy: 'Bullet damage ×2 (1 rank)',
  penetration: 'Bullets pierce through targets & walls, +10% damage & +30% knockback / rank',
  reload: 'Reload −14% / rank',
  speed: '+12% top speed / rank',
  shield: '+25 shield / rank',
  turret: '+25% turn speed / rank',
  mines: '',
  maxHp: '+25 max HP / rank',
  regen: 'Faster HP & shield regen',
  maneuver: '+22% turn speed / rank',
  bodyDamage: '+35% ram damage / rank',
  ricochet: '+1 wall bounce / rank',
};

export function UpgradeMenu(props: {
  eco: UpgradeState;
  open: boolean;
  /** phones/tablets with thumbsticks: lifted toggle slot + sheet panel */
  touchLayout?: boolean;
  darkMode?: boolean;
  derived: DerivedUpgrades;
  onToggle: () => void;
  onBuy: (track: UpgradeTrack) => void;
}) {
  const { eco, open, onToggle, onBuy, touchLayout = false, darkMode = false } = props;
  const theme = getHudTheme(darkMode);
  const pillBg = darkMode ? theme.pillBackground : HUD_PILL_BACKGROUND_COLOR;
  const pillBorder = darkMode ? theme.pillBorder : HUD_PILL_BORDER_COLOR;
  const pillShadow = darkMode ? theme.pillShadow : HUD_PILL_BOX_SHADOW;
  const pillText = darkMode ? theme.pillText : HUD_PILL_TEXT_COLOR;
  const trackBg = darkMode ? theme.hpTrack : HUD_HP_TRACK_COLOR;
  const { derived } = props;
  const [activeSection, setActiveSection] = useState<'tank' | 'bullets'>('tank');

  // Escape closes the panel (desktop keyboard) without toggling twice.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onToggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onToggle]);

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

  const points = derived.upgradePointsAvailable;
  const rankOf = (track: UpgradeTrack) => {
    const v = eco.levels[track];
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  };
  const investedIn = (tracks: UpgradeTrack[]) => tracks.reduce((sum, track) => sum + rankOf(track), 0);
  const tankInvested = investedIn(TANK_UPGRADE_TRACKS);
  const bulletInvested = investedIn(BULLET_UPGRADE_TRACKS);
  const visibleTracks = activeSection === 'tank' ? TANK_UPGRADE_TRACKS : BULLET_UPGRADE_TRACKS;
  const vhUnit = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('height', '100dvh') ? '100dvh' : '100vh';
  const button = {
    border: 'none', padding: 0, borderRadius: 999, color: pillText, cursor: 'pointer',
    font: '700 13px system-ui', minHeight: touchLayout ? 40 : 32,
  };

  return (
    <>
      <style>{`
        .upg-control { transition: background 120ms, transform 120ms }
        .upg-control:focus:not(:focus-visible) { outline: none }
        .upg-control:enabled:active { transform: scale(.96) }
        .upg-control:focus-visible { outline: 2px solid ${TANK_HULL_COLOR}; outline-offset: 2px }
      `}</style>
      <button
        type="button"
        data-testid="upgrade-toggle"
        data-hud-interactive="true"
        className="upg-control"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls="upgrade-menu"
        title={touchLayout ? 'Upgrades' : 'Upgrades [U]'}
        onPointerDown={stop}
        onMouseDown={stop}
        onTouchStart={stop}
        onClick={onToggle}
        style={{
          ...button, pointerEvents: 'auto', display: 'flex', justifyContent: 'center', alignItems: 'center',
          gap: 8, padding: '0 12px', background: pillBg, backdropFilter: 'blur(8px)',
          boxShadow: pillShadow, border: `1px solid ${points ? AMBER_COLOR : pillBorder}`,
        }}
      >
        <span style={{ opacity: points ? 1 : 0.7 }}>Upgrades</span>
        {points > 0
          ? <span style={{ background: AMBER_COLOR, color: HUD_PILL_TEXT_COLOR, borderRadius: 999, padding: '1px 7px' }}>+{points}</span>
          : !touchLayout && <kbd style={{ font: '600 11px system-ui', opacity: 0.6, background: trackBg, padding: '1px 5px', borderRadius: 5 }}>U</kbd>}
      </button>
      {open && (
        <>
          {touchLayout && <div data-hud-interactive="true" onPointerDown={stop} onClick={onToggle}
            style={{ position: 'fixed', inset: 0, zIndex: 1, pointerEvents: 'auto', background: theme.backdropBackground }} />}
          <div
            id="upgrade-menu"
            data-testid="upgrade-menu"
            data-hud-interactive="true"
            role="dialog"
            aria-label="Upgrades"
            onPointerDown={stop}
            onMouseDown={stop}
            onTouchStart={stop}
            style={{
              zIndex: 2, pointerEvents: 'auto', background: darkMode ? theme.modalBackground : pillBg, backdropFilter: 'blur(16px)',
              border: `1px solid ${pillBorder}`, borderRadius: 20, color: pillText,
              boxShadow: '0 10px 32px rgba(60,70,90,0.2)', fontSize: 13, fontVariantNumeric: 'tabular-nums',
              display: 'flex', flexDirection: 'column', boxSizing: 'border-box', padding: 12, gap: 8, lineHeight: 1.35,
              ...(touchLayout
                ? { position: 'fixed', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
                    width: 'min(94vw, 360px)', maxHeight: `calc(${vhUnit} - 32px)` }
                : { position: 'absolute', left: 0, bottom: 'calc(100% + 8px)', width: 316, maxHeight: `calc(${vhUnit} - 210px)` }),
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <strong data-testid="upgrade-points" style={{ fontSize: 16 }}>{points} {points === 1 ? 'pt' : 'pts'}</strong>
              <span data-testid="upgrade-slots" style={{ opacity: 0.7 }}>Build {derived.upgradesUsed}/{MAX_TOTAL_UPGRADES}</span>
              <button type="button" data-testid="upgrade-close" aria-label="Close upgrades" autoFocus
                className="upg-control" onClick={onToggle}
                style={{ ...button, marginLeft: 'auto', background: trackBg, width: 40, fontSize: 20 }}>×</button>
            </div>
            <div role="tablist" aria-label="Upgrade sections" style={{ display: 'flex', padding: 3, borderRadius: 999, background: trackBg }}>
              {([['tank', 'Tank', tankInvested], ['bullets', 'Bullets', bulletInvested]] as const).map(([section, label, invested]) => {
                const active = activeSection === section;
                return (
                  <button key={section} type="button" role="tab" aria-selected={active}
                    data-testid={section === 'tank' ? 'upgrade-tab-tank' : 'upgrade-tab-bullets'}
                    className="upg-control" onClick={() => setActiveSection(section)}
                    style={{ ...button, flex: 1, background: active ? theme.activeTabBackground : 'transparent', boxShadow: active ? pillShadow : undefined }}>
                    {invested ? `${label} (${invested})` : label}
                  </button>
                );
              })}
            </div>
            <div key={activeSection} style={{ overflowY: 'auto', overscrollBehavior: 'contain', touchAction: 'pan-y', padding: '0 4px' }}>
              {visibleTracks.map((track) => {
                const { maxLevel } = UPGRADE_TRACKS[track];
                const level = rankOf(track);
                const maxed = level >= maxLevel;
                const capReached = derived.upgradesRemaining <= 0;
                const disabled = maxed || capReached || points < 1;
                return (
                  <div key={track} style={{ display: 'grid', gridTemplateColumns: '1fr 54px 44px',
                    alignItems: 'center', gap: 8, padding: '5px 0' }}>
                    <div>
                      <strong>{LABELS[track]}</strong>
                      <div style={{ fontSize: 11, opacity: 0.7 }}>{EFFECTS[track]}</div>
                    </div>
                    <span role="img" aria-label={`Level ${level} of ${maxLevel}`} style={{ display: 'flex', gap: 3 }}>
                      {Array.from({ length: maxLevel }, (_, i) => (
                        <span key={i} style={{ flex: 1, height: 6, borderRadius: 2, background: i < level ? TANK_HULL_COLOR : trackBg }} />
                      ))}
                    </span>
                    <button type="button" data-testid={`buy-${track}`} className="upg-control" disabled={disabled}
                      aria-label={`${LABELS[track]}, ${maxed ? 'maximum level' : capReached ? 'build cap reached' : 'add one rank for 1 point'}`}
                      onClick={() => onBuy(track)}
                      style={{ ...button, background: disabled ? trackBg : TANK_HULL_COLOR,
                        color: disabled ? pillText : 'white', opacity: disabled ? 0.6 : 1,
                        cursor: disabled ? 'default' : 'pointer', fontSize: maxed || capReached ? 11 : 20 }}>
                      {maxed ? 'MAX' : capReached ? 'CAP' : '+'}
                    </button>
                  </div>
                );
              })}
            </div>
            <div style={{ textAlign: 'center', opacity: 0.7, fontSize: 11 }}>
              Speed {Math.round(derived.speedMultiplier * 100)}% · Turn {Math.round(derived.turnMultiplier * 100)}% · Size {derived.tankScale.toFixed(2)}×
            </div>
          </div>
        </>
      )}
    </>
  );
}
