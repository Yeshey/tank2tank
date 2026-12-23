// Progression economy (2026-12-16, redesigned): XP banked from kills
// fills a level bar; every level-up grants +1 Upgrade Point (capped at
// MAX_TOTAL_UPGRADES = 30) spent on capped upgrade tracks. Spending a
// point never reduces total XP, so the level bar never jumps backward.
// Local-only state (never on the wire) built on the sandbox economy
// seam (constants.ts sandboxBuyUpgrade et al.): sandbox purchases keep
// working through the same track table — the arena generalizes points
// sources, the sandbox pen remains a zero-risk farm. Pure functions;
// GameScene owns the state.
//
// Balance contract (unit-pinned):
// - Level 1 -> 2 costs 100 XP: ~3 Triangles, 1 AI kill or 1 sandbox
//   dummy — the first upgrade point arrives within the first minute.
// - Every track has a HARD MAX level; the build is capped at 30 ranks.
// - No track dominates: damage is capped well below insta-kill vs
//   bosses; speed/shield/reload each trade against points.
// - Death keeps half the lifetime XP (levels re-derive from it) and
//   wipes every upgrade rank so the loadout is rebuilt on respawn.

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
  | 'damage' | 'heavy' | 'penetration' | 'reload' | 'speed' | 'shield' | 'turret' | 'mines' | 'maxHp' | 'regen'
  | 'maneuver' | 'bodyDamage' | 'ricochet';

export const UPGRADE_TRACKS: Record<UpgradeTrack, { maxLevel: number; baseCost: number; costGrowth: number }> = {
  // damage/heavy mirror the sandbox curves exactly (SANDBOX_* in
  // constants.ts: 150/level flat to 2, heavy 400 flat to 1) so the pen
  // and the arena share one economy with one balance.
  damage: { maxLevel: 2, baseCost: 150, costGrowth: 1 },
  heavy: { maxLevel: 1, baseCost: 400, costGrowth: 1 },
  penetration: { maxLevel: 4, baseCost: 140, costGrowth: 1.55 },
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
export const BULLET_UPGRADE_TRACKS: UpgradeTrack[] = ['damage', 'reload', 'penetration', 'ricochet'];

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
/** Shield pool added per shield upgrade rank (25 per rank -> 100 at max rank 4). */
export const SHIELD_PER_RANK = 25;
/** Full shield pool at max shield upgrade rank — scales the HUD shield bar width. */
export const MAX_SHIELD_CAPACITY = UPGRADE_TRACKS.shield.maxLevel * SHIELD_PER_RANK;
/** Brief regen pause (s) when a shield absorbs a partial hit without breaking. */
export const SHIELD_HIT_REGEN_DELAY_S = 1.5;
/** Recharge lockout (s) after the shield is fully exhausted/shattered at Level 1.
 *  Prevents immediate shatter-explosion spam; scales faster with higher shield ranks. */
export const SHIELD_BREAK_REGEN_BASE_DELAY_S = 10.0;
export const SHIELD_BREAK_REGEN_LEVEL_STEP_S = 1.5;
export const SHIELD_BREAK_REGEN_MIN_DELAY_S = 5.5;

/** Seconds before a fully exhausted shield may begin regenerating again.
 *  Takes a substantial pause at Level 1 (10s) and gets slightly faster at each
 *  higher shield rank (8.5s -> 7.0s -> 5.5s at max rank 4). Pure & fail-closed. */
export function shieldBreakRegenDelay(shieldLevelRaw: number): number {
  const rank = Number.isFinite(shieldLevelRaw) && shieldLevelRaw >= 1
    ? Math.min(UPGRADE_TRACKS.shield.maxLevel, Math.floor(shieldLevelRaw))
    : 1;
  return Math.max(
    SHIELD_BREAK_REGEN_MIN_DELAY_S,
    SHIELD_BREAK_REGEN_BASE_DELAY_S - (rank - 1) * SHIELD_BREAK_REGEN_LEVEL_STEP_S,
  );
}

export const POINTS_PER_SURVIVAL_TICK = 5;
export const SURVIVAL_TICK_S = 10;
export const POINTS_PER_PLAYER_KILL = 150;
export const POINTS_PER_ENTITY_KILL = 100;

const lvl = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const pts = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);

/** Lifetime XP banked this life: unspent `points` plus `spentPoints`.
 *  Single source of truth — level, level progress and earned upgrade
 *  points all derive from it, and buying an upgrade never reduces it. */
export function totalXp(state: UpgradeState): number {
  return pts(state.points) + pts(state.spentPoints ?? 0);
}

/** XP needed to advance from `level` to `level + 1` (level >= 1).
 *  Diep.io-like smooth curve: 100 XP for the fast first level-up, then
 *  progressive growth. Invalid/non-finite levels clamp to level 1. */
export function xpRequiredForLevel(level: number): number {
  const l = Number.isFinite(level) && level >= 1 ? Math.floor(level) : 1;
  return Math.round(100 + (l - 1) * 45 + Math.pow(l - 1, 1.35) * 12);
}

export interface LevelProgress {
  level: number;
  totalXp: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
  /** Fill of the current level bar in [0, 1): rises smoothly toward 1
   *  and resets to 0 on every level-up. */
  progress: number;
}

/** Walk the XP curve for a raw XP total: level 1 with the bar at 0 for
 *  0 XP; each full `xpRequiredForLevel(level)` chunk advances one
 *  level and resets the bar. Safe upper loop guard (500). */
export function levelProgressFromXp(totalXpRaw: number): LevelProgress {
  let remaining = pts(totalXpRaw);
  const total = remaining;
  let level = 1;
  let req = xpRequiredForLevel(level);
  while (remaining >= req && level <= 500) {
    remaining -= req;
    level++;
    req = xpRequiredForLevel(level);
  }
  return {
    level,
    totalXp: total,
    xpIntoLevel: remaining,
    xpForNextLevel: req,
    progress: Math.max(0, Math.min(1, remaining / req)),
  };
}

/** Upgrade points earned from levelling: +1 per level above 1, capped
 *  at MAX_TOTAL_UPGRADES so the 30-rank build cap can never be beaten
 *  just by grinding XP past the curve's useful range. */
export function upgradePointsEarned(state: UpgradeState): number {
  return Math.min(MAX_TOTAL_UPGRADES, Math.max(0, levelProgressFromXp(totalXp(state)).level - 1));
}

/** Unspent upgrade points available right now. */
export function upgradePointsAvailable(state: UpgradeState): number {
  return Math.max(0, upgradePointsEarned(state) - totalUpgradeCount(state));
}

export function initialUpgrades(): UpgradeState {
  return {
    points: 0,
    spentPoints: 0,
    survivalBankS: 0,
    levels: { damage: 0, heavy: 0, penetration: 0, reload: 0, speed: 0, shield: 0, turret: 0, mines: 0, maxHp: 0, regen: 0, maneuver: 0, bodyDamage: 0, ricochet: 0 },
  };
}

/** Total sanitized upgrade ranks spent across all tracks. */
export function totalUpgradeCount(state: UpgradeState): number {
  return (Object.keys(UPGRADE_TRACKS) as UpgradeTrack[]).reduce(
    (sum, track) => sum + lvl(state.levels?.[track] ?? 0),
    0,
  );
}

/** Backwards-compatible cost label: one rank costs exactly 1 upgrade
 *  point (earned per level-up), Infinity once the track is maxed.
 *  The geometric XP prices in UPGRADE_TRACKS remain as tuning data;
 *  actual purchases are gated by upgradePointsAvailable. */
export function upgradeCost(track: UpgradeTrack, levelRaw: number): number {
  const spec = UPGRADE_TRACKS[track];
  if (!spec) return Infinity;
  return lvl(levelRaw) >= spec.maxLevel ? Infinity : 1;
}

/** Buy one rank with 1 level-earned upgrade point. Spending never
 *  touches `points`/`spentPoints`: total XP (and therefore the level
 *  bar) is unchanged by purchases. Returns the (possibly unchanged)
 *  state when the track is maxed, the 30-rank build cap is reached,
 *  or no upgrade point is available. */
export function buyUpgrade(state: UpgradeState, track: UpgradeTrack): UpgradeState {
  const spec = UPGRADE_TRACKS[track];
  if (!spec) return state;
  const level = lvl(state.levels[track]);
  if (level >= spec.maxLevel) return state;
  if (totalUpgradeCount(state) >= MAX_TOTAL_UPGRADES) return state;
  if (upgradePointsAvailable(state) < 1) return state;
  return {
    ...state,
    levels: { ...state.levels, [track]: level + 1 },
  };
}

/** Death reset: keep half (floored) of lifetime XP this life, wipe
 *  every upgrade rank and the spent tally. Because level derives from
 *  total XP, the player respawns at the lower level matching half
 *  their XP with (newLevel - 1) unspent upgrade points to rebuild. */
export function resetUpgradesOnDeath(state: UpgradeState): UpgradeState {
  return { ...initialUpgrades(), points: Math.floor(totalXp(state) / 2) };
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
  /** XP-driven level (1 at 0 XP; +1 per level-up along the curve). */
  level: number;
  /** Lifetime XP this life (points + spentPoints). */
  totalXp: number;
  /** XP banked into the current level. */
  xpIntoLevel: number;
  /** XP required to reach the next level (current level's requirement). */
  xpForNextLevel: number;
  /** Level bar fill in [0, 1): fills up, resets to 0 on level-up. */
  levelProgress: number;
  /** Upgrade points earned from levels so far (capped at 30). */
  upgradePointsEarned: number;
  /** Unspent upgrade points available to buy ranks right now. */
  upgradePointsAvailable: number;
  damageMultiplier: number;
  heavyMultiplier: number;
  penetrationLevel: number;
  /** Bullet durability vs targets/walls (1.0 stock -> 4.40 at max rank). */
  penetrationHealth: number;
  penetrationDamageMultiplier: number;
  bulletKnockbackMultiplier: number;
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

/** Turret turn-speed level penalty: stock Level 1 stays at full 1.0x speed,
 *  then grows progressively heavier/slower as tank level increases (floor 0.48x).
 *  Upgrading the `turret` track recovers and boosts turn speed. */
export const TURRET_LEVEL_PENALTY_FLOOR = 0.48;
export function turretLevelPenalty(level: number): number {
  const clean = Number.isFinite(level) && level >= 1 ? Math.floor(level) : 1;
  const extra = clean - 1;
  return Math.max(TURRET_LEVEL_PENALTY_FLOOR, 1 / (1 + extra * 0.045));
}

export function deriveUpgrades(state: UpgradeState): DerivedUpgrades {
  const l = state.levels;
  const equipment = lvl(l.damage) + lvl(l.heavy) + lvl(l.shield) + lvl(l.reload) + lvl(l.turret) + lvl(l.mines);
  // Equipment adds weight, with a floor so a full build can still dodge.
  const mobility = 1 - Math.min(0.16, equipment * 0.012 + lvl(l.heavy) * 0.025);
  const total = totalUpgradeCount(state);
  const shieldMax = lvl(l.shield) * SHIELD_PER_RANK;
  // Size follows the whole points total (unspent + spent this life):
  // 1.0 stock, easing toward MAX_TANK_SCALE as the tank grows.
  const totalPts = totalXp(state);
  const prog = levelProgressFromXp(totalPts);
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
    level: prog.level,
    totalXp: prog.totalXp,
    xpIntoLevel: prog.xpIntoLevel,
    xpForNextLevel: prog.xpForNextLevel,
    levelProgress: prog.progress,
    upgradePointsEarned: Math.min(MAX_TOTAL_UPGRADES, Math.max(0, prog.level - 1)),
    upgradePointsAvailable: Math.max(0, Math.min(MAX_TOTAL_UPGRADES, Math.max(0, prog.level - 1)) - total),
    // Gentler damage curve (+25%/rank), no heavy doubling — penetration
    // replaces heavy as the wired bullet-depth track.
    damageMultiplier: Math.pow(1.25, lvl(l.damage)),
    heavyMultiplier: 1,
    penetrationLevel: lvl(l.penetration),
    penetrationHealth: Number((1 + lvl(l.penetration) * 0.85).toFixed(2)),
    penetrationDamageMultiplier: Number((1 + lvl(l.penetration) * 0.10).toFixed(2)),
    bulletKnockbackMultiplier: Number((1 + lvl(l.penetration) * 0.30).toFixed(2)),
    reloadSeconds: Math.max(0.18, Number((FIRE_COOLDOWN * Math.pow(0.86, lvl(l.reload))).toFixed(3))),
    speedMultiplier: mobility * Math.pow(1.12, lvl(l.speed)),
    tankScale: Number(tankScale.toFixed(4)),
    turnMultiplier,
    startupHeaviness,
    bodyDamageMultiplier: 1 + lvl(l.bodyDamage) * 0.35,
    ricochetBounces: lvl(l.ricochet),
    shieldMax,
    turretMultiplier: Number(
      (turretLevelPenalty(prog.level) * (1 + 0.25 * Math.min(lvl(l.turret), UPGRADE_TRACKS.turret.maxLevel))).toFixed(4),
    ),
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
  return Math.round(SHELL_DAMAGE * d.damageMultiplier * d.penetrationDamageMultiplier);
}
