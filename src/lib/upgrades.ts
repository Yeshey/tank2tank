// Progression economy (2026-12-16): points from survival + kills feed
// capped upgrade tracks. Local-only state (never on the wire) built on
// the sandbox economy seam (constants.ts sandboxBuyUpgrade et al.):
// sandbox purchases keep working through the same track table — the
// arena generalizes points sources, the sandbox pen remains a
// zero-risk farm. Pure functions; GameScene owns the state.
//
// Balance contract (unit-pinned):
// - First upgrade affordable in ~1-2 min of survival/kills.
// - Every track has a HARD MAX level; costs grow geometrically.
// - No track dominates: damage is capped well below insta-kill vs
//   bosses; speed/shield/reload each trade against points.

import { FIRE_COOLDOWN, SHELL_DAMAGE } from '../constants';

export interface UpgradeState {
  points: number;
  /** survival seconds banked toward the next tick point */
  survivalBankS: number;
  levels: Record<UpgradeTrack, number>;
}

export type UpgradeTrack =
  | 'damage' | 'heavy' | 'reload' | 'speed' | 'shield' | 'turret' | 'mines';

export const UPGRADE_TRACKS: Record<UpgradeTrack, { maxLevel: number; baseCost: number; costGrowth: number }> = {
  // damage/heavy mirror the sandbox curves exactly (SANDBOX_* in
  // constants.ts: 150/level flat to 2, heavy 400 flat to 1) so the pen
  // and the arena share one economy with one balance.
  damage: { maxLevel: 2, baseCost: 150, costGrowth: 1 },
  heavy: { maxLevel: 1, baseCost: 400, costGrowth: 1 },
  reload: { maxLevel: 4, baseCost: 120, costGrowth: 1.5 },
  speed: { maxLevel: 4, baseCost: 100, costGrowth: 1.5 },
  shield: { maxLevel: 4, baseCost: 160, costGrowth: 1.6 },
  turret: { maxLevel: 2, baseCost: 250, costGrowth: 1.8 },
  mines: { maxLevel: 3, baseCost: 200, costGrowth: 1.7 },
};

export const POINTS_PER_SURVIVAL_TICK = 5;
export const SURVIVAL_TICK_S = 10;
export const POINTS_PER_PLAYER_KILL = 150;
export const POINTS_PER_ENTITY_KILL = 100;

const lvl = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const pts = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);

export function initialUpgrades(): UpgradeState {
  return {
    points: 0,
    survivalBankS: 0,
    levels: { damage: 0, heavy: 0, reload: 0, speed: 0, shield: 0, turret: 0, mines: 0 },
  };
}

export function upgradeCost(track: UpgradeTrack, levelRaw: number): number {
  const spec = UPGRADE_TRACKS[track];
  const level = Math.min(lvl(levelRaw), spec.maxLevel);
  if (level >= spec.maxLevel) return Infinity;
  return Math.round(spec.baseCost * Math.pow(spec.costGrowth, level));
}

/** Buy one level when affordable; returns the (possibly unchanged) state. */
export function buyUpgrade(state: UpgradeState, track: UpgradeTrack): UpgradeState {
  const spec = UPGRADE_TRACKS[track];
  const level = lvl(state.levels[track]);
  if (level >= spec.maxLevel) return state;
  const cost = upgradeCost(track, level);
  if (state.points < cost) return state;
  return {
    ...state,
    points: state.points - cost,
    levels: { ...state.levels, [track]: level + 1 },
  };
}

/** Bank survival time; every SURVIVAL_TICK_S alive grants tick points. */
export function bankSurvival(state: UpgradeState, dtRaw: number): UpgradeState {
  const dt = Number.isFinite(dtRaw) && dtRaw > 0 ? dtRaw : 0;
  const bank = state.survivalBankS + dt;
  const ticks = Math.floor(bank / SURVIVAL_TICK_S);
  if (ticks <= 0) return bank === state.survivalBankS ? state : { ...state, survivalBankS: bank };
  return {
    ...state,
    points: state.points + ticks * POINTS_PER_SURVIVAL_TICK,
    survivalBankS: bank - ticks * SURVIVAL_TICK_S,
  };
}

export function awardPoints(state: UpgradeState, amountRaw: number): UpgradeState {
  const amount = pts(amountRaw);
  return amount === 0 ? state : { ...state, points: state.points + amount };
}

/** Effective derived stats (pure). Feed GameScene's gun/move/shield code. */
export interface DerivedUpgrades {
  level: number;
  damageMultiplier: number;
  heavyMultiplier: number;
  reloadSeconds: number;
  speedMultiplier: number;
  shieldMax: number;
  turretMultiplier: number;
  mineCapacity: number;
}

export function deriveUpgrades(state: UpgradeState): DerivedUpgrades {
  const l = state.levels;
  const equipment = lvl(l.damage) + lvl(l.heavy) + lvl(l.shield) + lvl(l.reload) + lvl(l.turret) + lvl(l.mines);
  // Equipment adds weight, with a floor so a full build can still dodge.
  const mobility = 1 - Math.min(0.16, equipment * 0.012 + lvl(l.heavy) * 0.025);
  return {
    level: 1 + equipment + lvl(l.speed),
    // sandbox curves: 1.5^damageLevel, heavy x2 (constants.ts)
    damageMultiplier: Math.pow(1.5, lvl(l.damage)),
    heavyMultiplier: lvl(l.heavy) > 0 ? 2 : 1,
    reloadSeconds: Math.max(0.18, Number((FIRE_COOLDOWN * Math.pow(0.86, lvl(l.reload))).toFixed(3))),
    speedMultiplier: mobility * Math.pow(1.12, lvl(l.speed)),
    shieldMax: lvl(l.shield) * 25,
    turretMultiplier: 1 + 0.25 * Math.min(lvl(l.turret), UPGRADE_TRACKS.turret.maxLevel),
    mineCapacity: lvl(l.mines) * 2,
  };
}

export function gunDamageFromUpgrades(state: UpgradeState): number {
  const d = deriveUpgrades(state);
  return Math.round(SHELL_DAMAGE * d.damageMultiplier * d.heavyMultiplier);
}
