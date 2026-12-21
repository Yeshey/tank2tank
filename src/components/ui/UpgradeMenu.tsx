import { UPGRADE_TRACKS, upgradeCost, type UpgradeState, type UpgradeTrack } from '../../lib/upgrades';
import { HUD_PILL_BACKGROUND_COLOR, HUD_PILL_BORDER_COLOR, HUD_PILL_TEXT_COLOR } from '../../constants';

/** Wired tracks this slice (2026-12-16): damage/heavy (sandbox curves),
 *  reload, speed, shield. turret/mines tracks exist in data; their UI
 *  lands with their systems — never sell an unwired purchase. */
// eslint-disable-next-line react-refresh/only-export-components
export const WIRED_TRACKS: UpgradeTrack[] = ['damage', 'heavy', 'reload', 'speed', 'shield'];

const LABELS: Record<UpgradeTrack, string> = {
  damage: 'Gun damage',
  heavy: 'Heavy slug',
  reload: 'Reload',
  speed: 'Speed',
  shield: 'Shield',
  turret: 'Auto-turret',
  mines: 'Mines',
};

/** Arena upgrade menu (toggle with U / button): points + per-track
 *  level pips + buy buttons. Touch-friendly sizes; pure view over
 *  UpgradeState (GameScene owns buys). */
export function UpgradeMenu(props: {
  eco: UpgradeState;
  open: boolean;
  onToggle: () => void;
  onBuy: (track: UpgradeTrack) => void;
}) {
  const { eco, open, onToggle, onBuy } = props;
  return (
    <div style={{ position: 'absolute', right: 12, bottom: 64, zIndex: 30, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
      {open && (
        <div data-testid="upgrade-menu" style={{ background: HUD_PILL_BACKGROUND_COLOR, border: `1px solid ${HUD_PILL_BORDER_COLOR}`, borderRadius: 14, padding: 12, color: HUD_PILL_TEXT_COLOR, minWidth: 230, boxShadow: '0 6px 24px rgba(0,0,0,0.25)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ fontSize: 13 }}>Upgrades</strong>
            <span data-testid="upgrade-points" style={{ fontSize: 13, fontWeight: 700 }}>{eco.points} pts</span>
          </div>
          {WIRED_TRACKS.map((track) => {
            const spec = UPGRADE_TRACKS[track];
            const level = eco.levels[track];
            const cost = upgradeCost(track, level);
            const maxed = level >= spec.maxLevel;
            const afford = eco.points >= cost;
            return (
              <div key={track} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                <span style={{ fontSize: 12 }}>{LABELS[track]} {'●'.repeat(level)}{'○'.repeat(Math.max(0, spec.maxLevel - level))}</span>
                <button
                  type="button"
                  data-testid={`buy-${track}`}
                  disabled={maxed || !afford}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => onBuy(track)}
                  style={{ pointerEvents: 'auto', fontSize: 12, fontWeight: 700, padding: '8px 10px', borderRadius: 999, border: `1px solid ${HUD_PILL_BORDER_COLOR}`, background: maxed ? '#cfd8dc' : '#fff', color: HUD_PILL_TEXT_COLOR, cursor: maxed || !afford ? 'default' : 'pointer', opacity: maxed || !afford ? 0.55 : 1 }}
                >
                  {maxed ? 'MAX' : `${cost} pts`}
                </button>
              </div>
            );
          })}
        </div>
      )}
      <button
        type="button"
        data-testid="upgrade-toggle"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onToggle}
        style={{ pointerEvents: 'auto', fontSize: 12, fontWeight: 700, padding: '10px 14px', borderRadius: 999, border: `1px solid ${HUD_PILL_BORDER_COLOR}`, background: HUD_PILL_BACKGROUND_COLOR, color: HUD_PILL_TEXT_COLOR, cursor: 'pointer' }}
      >
        Upgrades [U] ({eco.points})
      </button>
    </div>
  );
}
