import { useEffect, useState, type CSSProperties } from 'react';
import { BULLET_UPGRADE_TRACKS, MAX_TOTAL_UPGRADES, TANK_UPGRADE_TRACKS, deriveUpgrades, UPGRADE_TRACKS, upgradeCost, type UpgradeState, type UpgradeTrack } from '../../lib/upgrades';
import { HUD_PILL_BACKGROUND_COLOR, HUD_PILL_BORDER_COLOR, HUD_PILL_BOX_SHADOW, HUD_PILL_TEXT_COLOR } from '../../constants';

/** Wired tracks (2026-12-16): the Tank & Turret and Bullets sections
 *  partition every wired track. mines exists in data; its UI lands
 *  with its system — never sell an unwired purchase. */
// eslint-disable-next-line react-refresh/only-export-components
export const WIRED_TRACKS: UpgradeTrack[] = [...TANK_UPGRADE_TRACKS, ...BULLET_UPGRADE_TRACKS];

const LABELS: Record<UpgradeTrack, string> = {
  damage: 'Bullet damage',
  heavy: 'Heavy bullet',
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
  damage: '+50% bullet damage / rank',
  heavy: 'Bullet damage ×2 (1 rank)',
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
  shortLandscape?: boolean;
  onToggle: () => void;
  onBuy: (track: UpgradeTrack) => void;
}) {
  const { eco, open, onToggle, onBuy, touchLayout = false } = props;
  const shortLandscape = props.shortLandscape;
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

  const derived = deriveUpgrades(eco);
  const rankOf = (track: UpgradeTrack) => {
    const v = eco.levels[track];
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  };
  const investedIn = (tracks: UpgradeTrack[]) => tracks.reduce((sum, track) => sum + rankOf(track), 0);
  const tankInvested = investedIn(TANK_UPGRADE_TRACKS);
  const bulletInvested = investedIn(BULLET_UPGRADE_TRACKS);
  const visibleTracks = activeSection === 'tank' ? TANK_UPGRADE_TRACKS : BULLET_UPGRADE_TRACKS;
  const vhUnit = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('height', '100dvh') ? '100dvh' : '100vh';
  const panelMaxHeight = touchLayout ? `calc(${vhUnit} - 32px)` : `calc(${vhUnit} - 150px)`;

  const panel = (
    <div
      id="upgrade-menu"
      data-testid="upgrade-menu"
      role="dialog"
      aria-modal="false"
      aria-label="Upgrades"
      onPointerDown={stop}
      onMouseDown={stop}
      onTouchStart={stop}
      style={{
        pointerEvents: 'auto',
        background: HUD_PILL_BACKGROUND_COLOR,
        backdropFilter: 'blur(8px)',
        border: `1px solid ${HUD_PILL_BORDER_COLOR}`,
        borderRadius: 18,
        color: HUD_PILL_TEXT_COLOR,
        boxShadow: '0 10px 32px rgba(60,70,90,0.28)',
        fontFamily: 'system-ui, sans-serif',
        ...(touchLayout
          ? {
              position: 'fixed' as const,
              left: '50%',
              transform: 'translate(-50%, -50%)',
              top: '50%',
              width: 'min(94vw, 380px)',
              zIndex: 121,
            }
          : { width: 'min(92vw, 330px)' }),
        maxHeight: panelMaxHeight,
        overflowY: 'auto',
        touchAction: 'pan-y',
        overscrollBehavior: 'contain',
        boxSizing: 'border-box',
      }}
    >
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 1,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          padding: touchLayout ? '10px 12px 8px' : '12px 12px 8px',
          background: HUD_PILL_BACKGROUND_COLOR,
          backdropFilter: 'blur(8px)',
          borderBottom: `1px solid ${HUD_PILL_BORDER_COLOR}`,
          borderRadius: '18px 18px 0 0',
        }}
      >
        <strong style={{ fontSize: touchLayout ? 15 : 13, letterSpacing: 0.3 }}>Upgrades</strong>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span data-testid="upgrade-points" style={{ fontSize: touchLayout ? 14 : 13, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
            {eco.points} pts
          </span>
          <button
            type="button"
            data-testid="upgrade-close"
            className="upg-close"
            aria-label="Close upgrades"
            title="Close upgrades (Esc)"
            autoFocus
            onPointerDown={stop}
            onMouseDown={stop}
            onTouchStart={stop}
            onClick={onToggle}
            style={{
              pointerEvents: 'auto',
              flex: '0 0 auto',
              width: touchLayout ? 36 : 30,
              height: touchLayout ? 36 : 30,
              borderRadius: 999,
              border: `1px solid ${HUD_PILL_BORDER_COLOR}`,
              background: '#ffffff',
              color: HUD_PILL_TEXT_COLOR,
              fontSize: 16,
              lineHeight: 1,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            ×
          </button>
        </span>
      </div>

      <div
        role="tablist"
        aria-label="Upgrade sections"
        style={{
          display: 'flex',
          gap: 4,
          margin: '10px 12px 0',
          padding: 4,
          borderRadius: 999,
          border: `1px solid ${HUD_PILL_BORDER_COLOR}`,
          background: 'rgba(255,255,255,0.55)',
          boxSizing: 'border-box',
        }}
      >
        {([['tank', 'Tank & Turret', tankInvested], ['bullets', 'Bullets', bulletInvested]] as const).map(([section, label, invested]) => {
          const active = activeSection === section;
          return (
            <button
              key={section}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={section === 'tank' ? 'upgrade-tab-tank' : 'upgrade-tab-bullets'}
              className="upg-tab"
              onPointerDown={stop}
              onMouseDown={stop}
              onTouchStart={stop}
              onClick={() => setActiveSection(section)}
              style={{
                pointerEvents: 'auto',
                flex: '1 1 0',
                minWidth: 0,
                minHeight: touchLayout ? 40 : 34,
                fontSize: touchLayout ? 13 : 12,
                fontWeight: 700,
                padding: '7px 10px',
                borderRadius: 999,
                border: `1px solid ${active ? HUD_PILL_BORDER_COLOR : 'transparent'}`,
                background: active ? '#ffffff' : 'transparent',
                color: HUD_PILL_TEXT_COLOR,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {invested > 0 ? `${label} (${invested})` : label}
            </button>
          );
        })}
      </div>

      <div style={{ padding: '10px 12px 12px' }}>
        <div style={{ fontSize: touchLayout ? 13 : 12, marginBottom: 10, lineHeight: 1.45, opacity: 0.85 }}>
          <span data-testid="upgrade-slots">{`Build ${derived.upgradesUsed}/${MAX_TOTAL_UPGRADES}`}</span>
          {' · '}Speed {Math.round(derived.speedMultiplier * 100)}% · Turn {Math.round(derived.turnMultiplier * 100)}% · Size {derived.tankScale.toFixed(2)}×
          <br />Equipment adds weight.
          <br />Ram at high speed with 12+ shield to discharge it on impact.
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: touchLayout ? 8 : 6 }}>
          {visibleTracks.map((track) => {
            const spec = UPGRADE_TRACKS[track];
            const level = eco.levels[track];
            const cost = upgradeCost(track, level);
            const maxed = level >= spec.maxLevel;
            const afford = eco.points >= cost;
            const capReached = derived.upgradesRemaining <= 0;
            const disabled = maxed || capReached || !afford;
            return (
              <div
                key={track}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(0, 1fr) auto',
                  alignItems: 'center',
                  gap: 10,
                  padding: touchLayout ? '8px 10px' : '6px 8px',
                  borderRadius: 14,
                  border: `1px solid ${HUD_PILL_BORDER_COLOR}`,
                  background: 'rgba(255,255,255,0.55)',
                }}
              >
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: touchLayout ? 14 : 12, fontWeight: 700, overflowWrap: 'break-word' }}>
                    {LABELS[track]}
                  </span>
                  <span style={{ display: 'block', fontSize: touchLayout ? 12 : 11, opacity: 0.65, marginTop: 1 }}>
                    {EFFECTS[track]}
                  </span>
                  <span style={{ display: 'block', fontSize: touchLayout ? 13 : 12, letterSpacing: 1.5, marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>
                    <span aria-hidden="true">{'●'.repeat(level)}{'○'.repeat(Math.max(0, spec.maxLevel - level))}</span>
                    <span
                      role="img"
                      aria-label={`Level ${level} of ${spec.maxLevel}`}
                      style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', clipPath: 'inset(50%)', whiteSpace: 'nowrap' }}
                    >
                      {`Level ${level} of ${spec.maxLevel}`}
                    </span>
                  </span>
                </span>
                <button
                  type="button"
                  data-testid={`buy-${track}`}
                  className="upg-btn"
                  disabled={disabled}
                  aria-label={maxed ? `${LABELS[track]}, maximum level` : capReached ? `${LABELS[track]}, upgrade limit reached — build cap ${derived.upgradesUsed}/${MAX_TOTAL_UPGRADES}` : `Buy ${LABELS[track]}, level ${level + 1} of ${spec.maxLevel}, costs ${cost} points`}
                  title={maxed ? 'Maximum level reached' : capReached ? `Upgrade limit reached (${MAX_TOTAL_UPGRADES} total) — die to rebuild your build` : afford ? `Buy ${LABELS[track]} for ${cost} pts` : `Need ${cost} pts — you have ${eco.points} pts`}
                  onPointerDown={stop}
                  onMouseDown={stop}
                  onTouchStart={stop}
                  onClick={() => onBuy(track)}
                  style={{
                    pointerEvents: 'auto',
                    flex: '0 0 auto',
                    minWidth: touchLayout ? 76 : 64,
                    minHeight: touchLayout ? 44 : 36,
                    fontSize: touchLayout ? 14 : 12,
                    fontWeight: 700,
                    padding: '8px 12px',
                    borderRadius: 999,
                    border: `1px solid ${HUD_PILL_BORDER_COLOR}`,
                    background: maxed || capReached ? '#cfd8dc' : afford ? '#ffffff' : '#eef1f4',
                    color: HUD_PILL_TEXT_COLOR,
                    cursor: disabled ? 'default' : 'pointer',
                    opacity: disabled ? 0.55 : 1,
                    fontVariantNumeric: 'tabular-nums',
                  } satisfies CSSProperties}
                >
                  {maxed ? 'MAX' : capReached ? 'CAP' : `${cost} pts`}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );

  const toggleStyle: CSSProperties = touchLayout
    ? shortLandscape
      ? {
          position: 'fixed',
          right: 'max(102px, calc(env(safe-area-inset-right) + 94px))',
          top: 'max(116px, calc(env(safe-area-inset-top) + 102px))',
          zIndex: 120,
        }
      : {
          position: 'fixed',
          left: 'max(14px, env(safe-area-inset-left))',
          top: 'max(60px, calc(env(safe-area-inset-top) + 46px))',
          zIndex: 120,
        }
    : {
        position: 'absolute',
        left: 'max(14px, env(safe-area-inset-left))',
        bottom: 'max(80px, calc(env(safe-area-inset-bottom) + 72px))',
        zIndex: 101,
      };

  return (
    <>
      <style>{`.upg-btn:focus-visible,.upg-toggle:focus-visible,.upg-close:focus-visible,.upg-tab:focus-visible{outline:2px solid #2b7fb8;outline-offset:2px}`}</style>
      {open && touchLayout && panel}
      <div
        onPointerDown={stop}
        onMouseDown={stop}
        onTouchStart={stop}
        style={touchLayout ? undefined : { position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 101, fontFamily: 'system-ui, sans-serif' }}
      >
        {!touchLayout && open && (
          <div style={{ position: 'absolute', left: 'max(14px, env(safe-area-inset-left))', bottom: 'calc(max(80px, env(safe-area-inset-bottom) + 72px) + 48px)', pointerEvents: 'none' }}>
            {panel}
          </div>
        )}
        {/* Touch + open: the sticky × in the panel header is the close
            affordance (always reachable while scrolling); rendering the
            toggle too would let it paint over the panel's buy buttons. */}
        {!(touchLayout && open) && (
        <button
          type="button"
          data-testid="upgrade-toggle"
          className="upg-toggle"
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls="upgrade-menu"
          aria-label={open ? `Close upgrades, ${eco.points} points` : `Open upgrades, ${eco.points} points`}
          title={touchLayout ? 'Upgrades' : 'Upgrades [U]'}
          onPointerDown={stop}
          onMouseDown={stop}
          onTouchStart={stop}
          onClick={onToggle}
          style={{
            ...toggleStyle,
            ...(touchLayout ? {} : { marginTop: 6 }),
            pointerEvents: 'auto',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            minHeight: touchLayout ? 44 : 38,
            fontSize: 12,
            fontWeight: 700,
            fontFamily: 'system-ui, sans-serif',
            padding: touchLayout ? '8px 10px' : '10px 14px',
            borderRadius: 999,
            border: `1px solid ${HUD_PILL_BORDER_COLOR}`,
            background: HUD_PILL_BACKGROUND_COLOR,
            backdropFilter: 'blur(6px)',
            boxShadow: HUD_PILL_BOX_SHADOW,
            color: HUD_PILL_TEXT_COLOR,
            cursor: 'pointer',
            fontVariantNumeric: 'tabular-nums',
            whiteSpace: 'nowrap',
          }}
        >
          <span aria-hidden="true">▲</span>
          {touchLayout ? `Upgrades (${eco.points})` : `Upgrades [U] (${eco.points})`}
        </button>
        )}
      </div>
    </>
  );
}
