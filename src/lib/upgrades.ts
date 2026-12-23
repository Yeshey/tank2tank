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

import { FIRE_COOLDOWN, MAX_HP, SHELL_DAMAGE } from '../constants';

export interface UpgradeState {
  points: number;
  /** points spent on upgrades in this life (drives the death reset) */
  spentPoints: number;
  /** survival seconds banked toward the next tick point */
  survivalBankS: number;
  levels: Record<UpgradeTrack, number>;
}

export type UpgradeTrack =
  | 'damage' | 'heavy' | 'reload' | 'speed' | 'shield' | 'turret' | 'mines' | 'maxHp' | 'regen'
  | 'maneuver' | 'bodyDamage' | 'ricochet';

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
  maxHp: { maxLevel: 4, baseCost: 130, costGrowth: 1.5 },
  regen: { maxLevel: 4, baseCost: 130, costGrowth: 1.5 },
  maneuver: { maxLevel: 4, baseCost: 110, costGrowth: 1.5 },
  bodyDamage: { maxLevel: 4, baseCost: 140, costGrowth: 1.5 },
  ricochet: { maxLevel: 4, baseCost: 150, costGrowth: 1.6 },
};

/** Tank/hull upgrade tracks shown in the Tank & Turret section. */
export const TANK_UPGRADE_TRACKS: UpgradeTrack[] = ['speed', 'maneuver', 'turret', 'maxHp', 'regen', 'shield', 'bodyDamage'];
/** Shell upgrade tracks shown in the Bullets section. */
export const BULLET_UPGRADE_TRACKS: UpgradeTrack[] = ['damage', 'reload', 'ricochet', 'heavy'];

/** Stock hull turning starts noticeably heavier than the old 1.0 baseline. */
export const BASE_TURN_MULTIPLIER = 0.68;
/** Tanks grow with total points banked/spent, capped at this scale. */
export const MAX_TANK_SCALE = 1.38;

/** Hard build cap: at most 30 total ranks across every track (wired
 *  tracks total 37 ranks, so 30 gives generous room while still
 *  requiring build choices rather than maxing everything). */
export const MAX_TOTAL_UPGRADES = 30;
/** Very slow passive HP regeneration even at regen rank 0. */
export const BASE_HP_REGEN_PER_S = 1.0;
export const HP_REGEN_PER_RANK = 1.5;
/** Very slow passive shield regeneration whenever a shield pool exists. */
export const BASE_SHIELD_REGEN_PER_S = 1.5;
export const SHIELD_REGEN_PER_RANK = 1.8;

export const POINTS_PER_SURVIVAL_TICK = 5;
export const SURVIVAL_TICK_S = 10;
export const POINTS_PER_PLAYER_KILL = 150;
export const POINTS_PER_ENTITY_KILL = 100;

const lvl = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const pts = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);

export function initialUpgrades(): UpgradeState {
  return {
    points: 0,
    spentPoints: 0,
    survivalBankS: 0,
    levels: { damage: 0, heavy: 0, reload: 0, speed: 0, shield: 0, turret: 0, mines: 0, maxHp: 0, regen: 0, maneuver: 0, bodyDamage: 0, ricochet: 0 },
  };
}

/** Total sanitized upgrade ranks spent across all tracks. */
export function totalUpgradeCount(state: UpgradeState): number {
  return (Object.keys(UPGRADE_TRACKS) as UpgradeTrack[]).reduce(
    (sum, track) => sum + lvl(state.levels?.[track] ?? 0),
    0,
  );
}

export function upgradeCost(track: UpgradeTrack, levelRaw: number): number {
  const spec = UPGRADE_TRACKS[track];
  const level = Math.min(lvl(levelRaw), spec.maxLevel);
  if (level >= spec.maxLevel) return Infinity;
  return Math.round(spec.baseCost * Math.pow(spec.costGrowth, level));
}

/** Buy one level when affordable and under the total build cap;
 *  returns the (possibly unchanged) state. */
export function buyUpgrade(state: UpgradeState, track: UpgradeTrack): UpgradeState {
  const spec = UPGRADE_TRACKS[track];
  const level = lvl(state.levels[track]);
  if (level >= spec.maxLevel) return state;
  if (totalUpgradeCount(state) >= MAX_TOTAL_UPGRADES) return state;
  const cost = upgradeCost(track, level);
  if (state.points < cost) return state;
  return {
    ...state,
    points: state.points - cost,
    spentPoints: (state.spentPoints ?? 0) + cost,
    levels: { ...state.levels, [track]: level + 1 },
  };
}

/** Death reset: keep half (floored) of everything banked this life —
 *  unspent points plus points already spent — but wipe every upgrade
 *  level and the spent tally so the loadout is rebuilt on respawn. */
export function resetUpgradesOnDeath(state: UpgradeState): UpgradeState {
  const total = Math.max(0, Number.isFinite(state.points) ? state.points : 0)
    + Math.max(0, Number.isFinite(state.spentPoints) ? state.spentPoints : 0);
  return { ...initialUpgrades(), points: Math.floor(total / 2) };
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
  /** Hull scale from total points (1.0 stock → up to MAX_TANK_SCALE). */
  tankScale: number;
  /** Hull turn-speed multiplier: BASE_TURN_MULTIPLIER at stock, dragged
   *  down by size, lifted by maneuver ranks. */
  turnMultiplier: number;
  /** Normalized [0, 1] startup inertia from total upgrades (0 stock =
   *  quick snappy launch; climbs toward 1 as upgrades accumulate so heavy
   *  high-level tanks take longer to spool up from rest). */
  startupHeaviness: number;
  /** Ram/contact damage multiplier (1.0 stock → 2.4× at bodyDamage 4). */
  bodyDamageMultiplier: number;
  /** Wall bounces available to shells (0 stock → 4 at ricochet 4). */
  ricochetBounces: number;
  shieldMax: number;
  turretMultiplier: number;
  mineCapacity: number;
  maxHp: number;
  hpRegenPerSecond: number;
  shieldRegenPerSecond: number;
  upgradesUsed: number;
  upgradesRemaining: number;
}

export function deriveUpgrades(state: UpgradeState): DerivedUpgrades {
  const l = state.levels;
  const equipment = lvl(l.damage) + lvl(l.heavy) + lvl(l.shield) + lvl(l.reload) + lvl(l.turret) + lvl(l.mines);
  // Equipment adds weight, with a floor so a full build can still dodge.
  const mobility = 1 - Math.min(0.16, equipment * 0.012 + lvl(l.heavy) * 0.025);
  const total = totalUpgradeCount(state);
  const shieldMax = lvl(l.shield) * 25;
  // Size follows the whole points total (unspent + spent this life):
  // 1.0 stock, easing toward MAX_TANK_SCALE as the tank grows.
  const totalPts = pts(state.points) + pts(state.spentPoints ?? 0);
  const tankScale = 1 + Math.min(MAX_TANK_SCALE - 1, Math.sqrt(totalPts / 4000) * 0.38);
  // A bigger hull turns heavier; maneuver ranks claw turn speed back.
  // maneuver/bodyDamage/ricochet/maxHp/regen stay out of the equipment
  // speed-weight penalty above (only gun/shield/turret/mines weigh).
  const sizeTurnPenalty = 1 / (1 + (tankScale - 1) * 1.15);
  const turnMultiplier = BASE_TURN_MULTIPLIER * sizeTurnPenalty * Math.pow(1.22, lvl(l.maneuver));
  // Startup inertia scales smoothly with total upgrades (plus extra weight
  // for heavy ordnance/armor): 0 at stock for a snappy nimble launch,
  // approaching 1.0 around 20+ upgrades.
  const startupHeaviness = Number(
    Math.min(1, Math.max(0, (total + lvl(l.heavy) * 2) / 20)).toFixed(4),
  );
  return {
    level: 1 + total,
    // sandbox curves: 1.5^damageLevel, heavy x2 (constants.ts)
    damageMultiplier: Math.pow(1.5, lvl(l.damage)),
    heavyMultiplier: lvl(l.heavy) > 0 ? 2 : 1,
    reloadSeconds: Math.max(0.18, Number((FIRE_COOLDOWN * Math.pow(0.86, lvl(l.reload))).toFixed(3))),
    speedMultiplier: mobility * Math.pow(1.12, lvl(l.speed)),
    tankScale: Number(tankScale.toFixed(4)),
    turnMultiplier,
    startupHeaviness,
    bodyDamageMultiplier: 1 + lvl(l.bodyDamage) * 0.35,
    ricochetBounces: lvl(l.ricochet),
    shieldMax,
    turretMultiplier: 1 + 0.25 * Math.min(lvl(l.turret), UPGRADE_TRACKS.turret.maxLevel),
    mineCapacity: lvl(l.mines) * 2,
    // maxHp/regen are deliberately outside the equipment-weight penalty.
    maxHp: MAX_HP + lvl(l.maxHp) * 25,
    hpRegenPerSecond: BASE_HP_REGEN_PER_S + lvl(l.regen) * HP_REGEN_PER_RANK,
    shieldRegenPerSecond: shieldMax > 0 ? BASE_SHIELD_REGEN_PER_S + lvl(l.regen) * SHIELD_REGEN_PER_RANK : 0,
    upgradesUsed: total,
    upgradesRemaining: Math.max(0, MAX_TOTAL_UPGRADES - total),
  };
}

export function gunDamageFromUpgrades(state: UpgradeState): number {
  const d = deriveUpgrades(state);
  return Math.round(SHELL_DAMAGE * d.damageMultiplier * d.heavyMultiplier);
}
