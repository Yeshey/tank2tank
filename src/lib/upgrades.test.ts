import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIRE_COOLDOWN } from '../constants';
import {
  BASE_HP_REGEN_PER_S, BASE_SHIELD_REGEN_PER_S, BASE_TURN_MULTIPLIER, BULLET_UPGRADE_TRACKS,
  HP_REGEN_PER_RANK, MAX_TANK_SCALE, MAX_TOTAL_UPGRADES, POINTS_PER_SURVIVAL_TICK,
  SHIELD_REGEN_PER_RANK, SURVIVAL_TICK_S, TANK_UPGRADE_TRACKS, UPGRADE_TRACKS,
  awardPoints, bankSurvival, buyUpgrade, deriveUpgrades, gunDamageFromUpgrades,
  levelProgressFromXp, shieldBreakRegenDelay, totalXp, upgradePointsAvailable, upgradePointsEarned,
  initialUpgrades, resetUpgradesOnDeath, totalUpgradeCount, upgradeCost, xpRequiredForLevel,
  type UpgradeState, type UpgradeTrack,
} from './upgrades';

describe('upgrade economy', () => {
  it('every track has a hard max; a rank costs exactly 1 upgrade point', () => {
    for (const [track, spec] of Object.entries(UPGRADE_TRACKS) as [UpgradeTrack, typeof UPGRADE_TRACKS.damage][]) {
      expect(spec.maxLevel).toBeGreaterThan(0);
      expect(upgradeCost(track, 0)).toBe(1);
      expect(upgradeCost(track, spec.maxLevel - 1)).toBe(1);
      expect(upgradeCost(track, spec.maxLevel)).toBe(Infinity);
    }
  });

  it('first upgrade point arrives at 100 XP (level 2), reachable by pure survival', () => {
    let s = initialUpgrades();
    expect(upgradePointsAvailable(s)).toBe(0);
    let seconds = 0;
    while (totalXp(s) < xpRequiredForLevel(1) && seconds < 300) {
      s = bankSurvival(s, 5);
      seconds += 5;
    }
    expect(totalXp(s)).toBeGreaterThanOrEqual(100);
    expect(seconds).toBeLessThanOrEqual(210); // 20 survival ticks * 10s = 200s worst case
    expect(deriveUpgrades(s).level).toBe(2);
    expect(upgradePointsAvailable(s)).toBe(1);
    expect(buyUpgrade(s, 'speed').levels.speed).toBe(1);
  });

  it('buy respects earned points and max; unknown junk is a no-op', () => {
    const s0 = initialUpgrades();
    expect(buyUpgrade(s0, 'speed')).toBe(s0); // no XP -> no points -> unaffordable
    expect(buyUpgrade(s0, 'ricochet')).toBe(s0);
    const rich = awardPoints(s0, 100000);
    let s = rich;
    for (let i = 0; i < 10; i++) s = buyUpgrade(s, 'speed');
    expect(s.levels.speed).toBe(UPGRADE_TRACKS.speed.maxLevel);
    expect(buyUpgrade(s, 'speed')).toBe(s);
    expect(awardPoints(s, -50)).toBe(s);
    expect(awardPoints(s, Number.NaN)).toBe(s);
  });

  it('derived stats: caps dominate nothing (damage < 3x base at max)', () => {
    // The 30-rank total build cap stops a naive max-everything loop long
    // before every track tops out; pin the per-track maxima directly
    // (levels can exceed buyable totals when supplied as raw state).
    const maxed = {
      ...initialUpgrades(),
      levels: {
        damage: UPGRADE_TRACKS.damage.maxLevel,
        heavy: UPGRADE_TRACKS.heavy.maxLevel,
        penetration: UPGRADE_TRACKS.penetration.maxLevel,
        reload: UPGRADE_TRACKS.reload.maxLevel,
        speed: UPGRADE_TRACKS.speed.maxLevel,
        shield: UPGRADE_TRACKS.shield.maxLevel,
        turret: UPGRADE_TRACKS.turret.maxLevel,
        mines: UPGRADE_TRACKS.mines.maxLevel,
        maxHp: UPGRADE_TRACKS.maxHp.maxLevel,
        regen: UPGRADE_TRACKS.regen.maxLevel,
        maneuver: UPGRADE_TRACKS.maneuver.maxLevel,
        bodyDamage: UPGRADE_TRACKS.bodyDamage.maxLevel,
        ricochet: UPGRADE_TRACKS.ricochet.maxLevel,
      },
    };
    const d = deriveUpgrades(maxed);
    // Gentler curve at max: 22 * 1.25^2 * 1.40 (penetration) = 48 (no 2x heavy)
    expect(gunDamageFromUpgrades(maxed)).toBe(48);
    expect(gunDamageFromUpgrades(maxed)).toBeLessThan(22 * 5);
    expect(d.heavyMultiplier).toBe(1);
    expect(d.damageMultiplier).toBeCloseTo(1.5625, 9);
    expect(d.reloadSeconds).toBeGreaterThanOrEqual(0.18);
    expect(d.shieldMax).toBe(100);
    expect(d.turretMultiplier).toBe(1.5);
    expect(d.mineCapacity).toBe(6);
    expect(d.maxHp).toBe(250);
    expect(d.upgradesUsed).toBe(totalUpgradeCount(maxed));
    expect(d.upgradesRemaining).toBe(0);
  });

  it('reload curve: level 0 matches stock FIRE_COOLDOWN, strictly faster per level', () => {
    expect(deriveUpgrades(initialUpgrades()).reloadSeconds).toBe(FIRE_COOLDOWN);
    let prev = FIRE_COOLDOWN;
    for (let level = 1; level <= UPGRADE_TRACKS.reload.maxLevel; level++) {
      const state = { ...initialUpgrades(), levels: { ...initialUpgrades().levels, reload: level } };
      const seconds = deriveUpgrades(state).reloadSeconds;
      expect(seconds).toBeLessThan(prev);
      expect(seconds).toBeGreaterThanOrEqual(0.18);
      prev = seconds;
    }
    // Exact pinned curve (0.86^lvl × 0.38, 3dp): 0.327 / 0.281 / 0.242 / 0.208.
    const at = (level: number) => deriveUpgrades({ ...initialUpgrades(), levels: { ...initialUpgrades().levels, reload: level } }).reloadSeconds;
    expect(at(1)).toBe(0.327);
    expect(at(2)).toBe(0.281);
    expect(at(3)).toBe(0.242);
    expect(at(4)).toBe(0.208);
  });

  it('GameScene never banks survival passively (points come from kills/loot only)', () => {
    // Regression: points ticked up every 10s just for staying alive
    // (FrameDriver -> bankSurvival). bankSurvival stays exported here
    // for back-compat, but GameScene must not call it — awardPoints
    // (kills / stash loot / sandbox farming) is the only accrual.
    const gs = readFileSync(resolve(process.cwd(), 'src/components/GameScene.tsx'), 'utf8');
    expect(gs).not.toContain('bankSurvival');
    expect(gs).not.toContain('SURVIVAL_TICK_S');
    expect(gs).not.toContain('survivalAccRef');
    // The pure helper itself still works for any other consumer.
    expect(bankSurvival(initialUpgrades(), SURVIVAL_TICK_S).points).toBe(POINTS_PER_SURVIVAL_TICK);
  });

  it('buying stops at MAX_TOTAL_UPGRADES (30) even with abundant points', () => {
    expect(MAX_TOTAL_UPGRADES).toBe(30);
    let s = awardPoints(initialUpgrades(), 10_000_000);
    // Spend the build across every wired track up to the 30-rank cap.
    for (const track of [...TANK_UPGRADE_TRACKS, ...BULLET_UPGRADE_TRACKS]) {
      for (let i = 0; i < 10 && totalUpgradeCount(s) < MAX_TOTAL_UPGRADES; i++) {
        s = buyUpgrade(s, track);
      }
    }
    expect(totalUpgradeCount(s)).toBe(30);
    expect(deriveUpgrades(s).upgradesUsed).toBe(30);
    expect(deriveUpgrades(s).upgradesRemaining).toBe(0);
    // The 31st rank is blocked — any further purchase, even on an
    // unmaxed, affordable track, is a no-op.
    const before = s;
    s = buyUpgrade(s, 'damage');
    expect(s).toBe(before);
    expect(totalUpgradeCount(s)).toBe(30);
    expect(deriveUpgrades(s).upgradesUsed).toBe(30);
    expect(deriveUpgrades(s).upgradesRemaining).toBe(0);
  });

  it('maxHp scales 150 -> 250 and regen scales HP + shield regen', () => {
    const withLevels = (partial: Partial<Record<UpgradeTrack, number>>) => ({
      ...initialUpgrades(),
      levels: { ...initialUpgrades().levels, ...partial },
    });
    const maxHpAt = (rank: number) => deriveUpgrades(withLevels({ maxHp: rank })).maxHp;
    expect([0, 1, 2, 3, 4].map(maxHpAt)).toEqual([150, 175, 200, 225, 250]);

    expect(BASE_HP_REGEN_PER_S).toBe(1.0);
    expect(HP_REGEN_PER_RANK).toBe(1.5);
    expect(BASE_SHIELD_REGEN_PER_S).toBe(1.5);
    expect(SHIELD_REGEN_PER_RANK).toBe(1.8);
    const hpRegenAt = (rank: number) => deriveUpgrades(withLevels({ regen: rank })).hpRegenPerSecond;
    expect([0, 1, 2, 3, 4].map(hpRegenAt)).toEqual([1.0, 2.5, 4.0, 5.5, 7.0]);
    expect(deriveUpgrades(initialUpgrades()).hpRegenPerSecond).toBe(BASE_HP_REGEN_PER_S);

    // No shield track -> no shield regen at any regen rank.
    expect(deriveUpgrades(withLevels({ regen: 4 })).shieldRegenPerSecond).toBe(0);
    expect(deriveUpgrades(initialUpgrades()).shieldRegenPerSecond).toBe(0);
    // Shield present -> base rate at rank 0, scaling with regen rank.
    const shieldRegenAt = (rank: number) => deriveUpgrades(withLevels({ regen: rank, shield: 1 })).shieldRegenPerSecond;
    expect([0, 1, 2, 3, 4].map(shieldRegenAt)).toEqual([1.5, 3.3, 5.1, 6.9, 8.7]);
    expect(shieldRegenAt(0)).toBeGreaterThan(0);
  });

  it('buying spends a level point without touching XP, points or spentPoints', () => {
    expect(initialUpgrades().spentPoints).toBe(0);
    expect(initialUpgrades().levels.maxHp).toBe(0);
    expect(initialUpgrades().levels.regen).toBe(0);
    let s = awardPoints(initialUpgrades(), 100_000);
    const before = deriveUpgrades(s);
    for (const track of ['speed', 'shield', 'maxHp', 'regen', 'speed'] as UpgradeTrack[]) {
      s = buyUpgrade(s, track);
      // The XP/level bar NEVER jumps backward when spending a point.
      expect(s.points).toBe(100_000);
      expect(s.spentPoints).toBe(0);
      expect(totalXp(s)).toBe(100_000);
      expect(deriveUpgrades(s).level).toBe(before.level);
      expect(deriveUpgrades(s).levelProgress).toBe(before.levelProgress);
    }
    expect(totalUpgradeCount(s)).toBe(5);
    expect(upgradePointsAvailable(s)).toBe(before.upgradePointsEarned - 5);
    // No points (0 XP) -> no purchase, tallies untouched.
    const broke = { ...initialUpgrades(), points: 0 };
    expect(buyUpgrade(broke, 'speed')).toBe(broke);
    expect(buyUpgrade(broke, 'speed').spentPoints).toBe(0);
    // Legacy state without spentPoints still buys (totalXp treats it as 0)
    // and keeps total XP intact.
    const legacy = { ...s } as UpgradeState;
    delete (legacy as { spentPoints?: number }).spentPoints;
    const legacyBought = buyUpgrade({ ...legacy, points: 100_000 }, 'damage');
    expect(legacyBought.levels.damage).toBe(1);
    expect(legacyBought.spentPoints ?? 0).toBe(0);
    expect(totalXp(legacyBought)).toBe(100_000);
  });

  it('resetUpgradesOnDeath halves points+spent (floored) and wipes the build', () => {
    let s = awardPoints(initialUpgrades(), 1000);
    s = buyUpgrade(s, 'speed');
    s = buyUpgrade(s, 'maxHp');
    const total = s.points + s.spentPoints;
    const reset = resetUpgradesOnDeath(s);
    expect(reset.points).toBe(Math.floor(total / 2));
    expect(reset.spentPoints).toBe(0);
    expect(reset.survivalBankS).toBe(0);
    for (const track of Object.keys(UPGRADE_TRACKS) as UpgradeTrack[]) {
      expect(reset.levels[track]).toBe(0);
    }
    expect(totalUpgradeCount(reset)).toBe(0);
    // Level re-derives from the halved XP (1000 XP -> 500 XP kept), so
    // it is the matching lower level — no longer the old rank-count 1.
    expect(deriveUpgrades(reset).level).toBe(levelProgressFromXp(reset.points).level);
    expect(deriveUpgrades(reset).upgradesRemaining).toBe(MAX_TOTAL_UPGRADES);
    // Respawn level re-derives from the halved XP (500 XP -> level 4,
    // 22 XP into it) with that level's points ready to spend again.
    expect(deriveUpgrades(reset).level).toBe(4);
    expect(deriveUpgrades(reset).level).toBe(levelProgressFromXp(reset.points).level);
    expect(upgradePointsAvailable(reset)).toBe(3);
    expect(buyUpgrade({ ...reset, points: reset.points + 500 }, 'speed').levels.speed).toBe(1);
    // Even without topping up, the respawned points are spendable now.
    expect(buyUpgrade(reset, 'speed').levels.speed).toBe(1);

    // A full 30-rank build also resets to 0 ranks, refunding half of
    // the total (unspent + spent) points banked this life.
    let full = awardPoints(initialUpgrades(), 10_000_000);
    for (const track of [...TANK_UPGRADE_TRACKS, ...BULLET_UPGRADE_TRACKS]) {
      for (let i = 0; i < 10 && totalUpgradeCount(full) < MAX_TOTAL_UPGRADES; i++) full = buyUpgrade(full, track);
    }
    expect(totalUpgradeCount(full)).toBe(30);
    const fullTotal = full.points + full.spentPoints;
    const fullReset = resetUpgradesOnDeath(full);
    expect(totalUpgradeCount(fullReset)).toBe(0);
    expect(deriveUpgrades(fullReset).upgradesUsed).toBe(0);
    expect(deriveUpgrades(fullReset).upgradesRemaining).toBe(30);
    expect(fullReset.points).toBe(Math.floor(fullTotal / 2));
    expect(fullReset.spentPoints).toBe(0);
    for (const track of Object.keys(UPGRADE_TRACKS) as UpgradeTrack[]) {
      expect(fullReset.levels[track]).toBe(0);
    }

    // Odd totals floor; NaN / negative / zero inputs stay clean at 0.
    expect(resetUpgradesOnDeath({ ...initialUpgrades(), points: 101, spentPoints: 50 }).points).toBe(75);
    expect(resetUpgradesOnDeath(initialUpgrades()).points).toBe(0);
    expect(resetUpgradesOnDeath({ ...initialUpgrades(), points: -500, spentPoints: -10 }).points).toBe(0);
    expect(resetUpgradesOnDeath({ ...initialUpgrades(), points: Number.NaN, spentPoints: Number.NaN }).points).toBe(0);
    expect(resetUpgradesOnDeath({ ...initialUpgrades(), points: Number.POSITIVE_INFINITY, spentPoints: Number.POSITIVE_INFINITY }).points).toBe(0);
  });

  it('survival banking carries remainder across calls', () => {
    let s = initialUpgrades();
    s = bankSurvival(s, SURVIVAL_TICK_S - 1);
    expect(s.points).toBe(0);
    s = bankSurvival(s, 2);
    expect(s.points).toBe(POINTS_PER_SURVIVAL_TICK);
    expect(s.survivalBankS).toBe(1);
  });
});

describe('maneuverability, body damage & ricochet tracks', () => {
  const withLevels = (partial: Partial<Record<UpgradeTrack, number>>, extra: { points?: number; spentPoints?: number } = {}) => ({
    ...initialUpgrades(),
    ...extra,
    levels: { ...initialUpgrades().levels, ...partial },
  });
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

  it('new tracks, sections and size constants are exactly as specced', () => {
    expect(UPGRADE_TRACKS.maneuver).toEqual({ maxLevel: 4, baseCost: 110, costGrowth: 1.5 });
    expect(UPGRADE_TRACKS.bodyDamage).toEqual({ maxLevel: 4, baseCost: 140, costGrowth: 1.5 });
    expect(UPGRADE_TRACKS.ricochet).toEqual({ maxLevel: 4, baseCost: 150, costGrowth: 1.6 });
    expect(UPGRADE_TRACKS.penetration).toEqual({ maxLevel: 4, baseCost: 140, costGrowth: 1.55 });
    expect(BASE_TURN_MULTIPLIER).toBe(0.68);
    expect(MAX_TANK_SCALE).toBe(1.38);
    expect(TANK_UPGRADE_TRACKS).toEqual(['speed', 'maneuver', 'turret', 'maxHp', 'regen', 'shield', 'bodyDamage']);
    expect(BULLET_UPGRADE_TRACKS).toEqual(['damage', 'reload', 'penetration', 'ricochet']);
    expect(BULLET_UPGRADE_TRACKS).not.toContain('heavy');
    expect(initialUpgrades().levels).toEqual({
      damage: 0, heavy: 0, penetration: 0, reload: 0, speed: 0, shield: 0, turret: 0, mines: 0,
      maxHp: 0, regen: 0, maneuver: 0, bodyDamage: 0, ricochet: 0,
    });
  });

  it('penetration derived stats: Diep durability, +10% dmg, +30% knockback per rank; damage gentler, heavy neutralised', () => {
    const at = (rank: number) => deriveUpgrades(withLevels({ penetration: rank }));
    expect([0, 1, 2, 3, 4].map((r) => at(r).penetrationLevel)).toEqual([0, 1, 2, 3, 4]);
    expect([0, 1, 2, 3, 4].map((r) => at(r).penetrationHealth)).toEqual([1, 1.85, 2.7, 3.55, 4.4]);
    expect([0, 1, 2, 3, 4].map((r) => at(r).penetrationDamageMultiplier)).toEqual([1, 1.1, 1.2, 1.3, 1.4]);
    expect([0, 1, 2, 3, 4].map((r) => at(r).bulletKnockbackMultiplier)).toEqual([1, 1.3, 1.6, 1.9, 2.2]);
    const dmgAt = (rank: number) => deriveUpgrades(withLevels({ damage: rank })).damageMultiplier;
    expect([0, 1, 2].map(dmgAt)).toEqual([1, 1.25, 1.5625]);
    // Legacy heavy rank no longer doubles damage (SHELL_DAMAGE = 22).
    expect(deriveUpgrades(withLevels({ heavy: 1 })).heavyMultiplier).toBe(1);
    expect(gunDamageFromUpgrades(withLevels({ heavy: 1 }))).toBe(22);
    expect(gunDamageFromUpgrades(withLevels({ damage: 2 }))).toBe(Math.round(22 * 1.5625));
    expect(gunDamageFromUpgrades(withLevels({ penetration: 4 }))).toBe(Math.round(22 * 1.4));
    expect(gunDamageFromUpgrades(withLevels({ damage: 2, penetration: 4 }))).toBe(48);
    // Penetration does not add equipment speed-weight penalty.
    expect(at(4).speedMultiplier).toBe(deriveUpgrades(initialUpgrades()).speedMultiplier);
  });

  it('stock turn is the harder base and tank size starts at 1.0x', () => {
    const stock = deriveUpgrades(initialUpgrades());
    expect(stock.turnMultiplier).toBe(BASE_TURN_MULTIPLIER);
    expect(stock.tankScale).toBe(1.0);
  });

  it('tank scale grows smoothly from unspent + spent points to the cap', () => {
    expect(deriveUpgrades(withLevels({}, { points: 4000 })).tankScale).toBe(1.38);
    expect(deriveUpgrades(withLevels({}, { spentPoints: 4000 })).tankScale).toBe(MAX_TANK_SCALE);
    expect(deriveUpgrades(withLevels({}, { points: 10_000_000 })).tankScale).toBe(MAX_TANK_SCALE);
    const expected1000 = Number((1 + Math.min(0.38, Math.sqrt(1000 / 4000) * 0.38)).toFixed(4));
    expect(deriveUpgrades(withLevels({}, { points: 1000 })).tankScale).toBe(expected1000);
    // Unspent and spent pool into the same total.
    const mixed = deriveUpgrades(withLevels({}, { points: 500, spentPoints: 500 }));
    expect(mixed.tankScale).toBe(expected1000);
  });

  it('turn gets harder as points/size grow, and maneuver ranks lift it back', () => {
    // Unspent and spent points both drag the turn down via size.
    expect(deriveUpgrades(withLevels({}, { points: 1000 })).turnMultiplier).toBeLessThan(BASE_TURN_MULTIPLIER);
    expect(deriveUpgrades(withLevels({}, { spentPoints: 1000 })).turnMultiplier).toBe(deriveUpgrades(withLevels({}, { points: 1000 })).turnMultiplier);
    let prev = deriveUpgrades(initialUpgrades()).turnMultiplier;
    for (const points of [250, 1000, 4000]) {
      const turn = deriveUpgrades(withLevels({}, { points })).turnMultiplier;
      expect(turn).toBeLessThan(prev);
      prev = turn;
    }
    // Past the size cap the turn plateaus (never rises again).
    expect(deriveUpgrades(withLevels({}, { points: 100_000 })).turnMultiplier).toBe(prev);
    // Maneuver lifts turn by exactly x1.22 per rank at equal size.
    const at = (rank: number, points = 0) => deriveUpgrades(withLevels({ maneuver: rank }, { points })).turnMultiplier;
    for (let rank = 0; rank < 4; rank++) {
      expect(at(rank + 1)).toBeGreaterThan(at(rank));
      expect(near(at(rank + 1) / at(rank), 1.22)).toBe(true);
    }
    expect(near(at(1), BASE_TURN_MULTIPLIER * 1.22)).toBe(true);
    expect(near(at(4), BASE_TURN_MULTIPLIER * Math.pow(1.22, 4))).toBe(true);
    // At a grown size, maneuver still multiplies the turn by 1.22^rank.
    expect(near(at(2, 1000) / at(0, 1000), Math.pow(1.22, 2))).toBe(true);
  });

  it('body damage scales +35% per rank to 2.4x at rank 4', () => {
    const at = (rank: number) => deriveUpgrades(withLevels({ bodyDamage: rank })).bodyDamageMultiplier;
    expect([0, 1, 2, 3, 4].map(at)).toEqual([1, 1.35, 1.7, 2.05, 2.4]);
  });

  it('ricochet bounces equal the ricochet rank (0..4)', () => {
    const at = (rank: number) => deriveUpgrades(withLevels({ ricochet: rank })).ricochetBounces;
    expect([0, 1, 2, 3, 4].map(at)).toEqual([0, 1, 2, 3, 4]);
  });

  it('new tracks do not add equipment speed-weight penalty', () => {
    const stockSpeed = deriveUpgrades(initialUpgrades()).speedMultiplier;
    for (const track of ['maneuver', 'bodyDamage', 'ricochet', 'maxHp', 'regen'] as UpgradeTrack[]) {
      expect(deriveUpgrades(withLevels({ [track]: 4 })).speedMultiplier).toBe(stockSpeed);
    }
    // Sanity: a weighted track still does penalize.
    expect(deriveUpgrades(withLevels({ shield: 1 })).speedMultiplier).toBeLessThan(stockSpeed);
  });

  it('tank/bullet sections partition all wired tracks with no duplicates', () => {
    const menu = readFileSync(resolve(process.cwd(), 'src/components/ui/UpgradeMenu.tsx'), 'utf8');
    // WIRED_TRACKS derives from the two sections (import-time split).
    expect(menu).toContain('[...TANK_UPGRADE_TRACKS, ...BULLET_UPGRADE_TRACKS]');
    const all = [...TANK_UPGRADE_TRACKS, ...BULLET_UPGRADE_TRACKS];
    expect(new Set(all).size).toBe(all.length);
    expect(all).toEqual(['speed', 'maneuver', 'turret', 'maxHp', 'regen', 'shield', 'bodyDamage', 'damage', 'reload', 'penetration', 'ricochet']);
    const wired = new Set(all);
    for (const tank of TANK_UPGRADE_TRACKS) expect(BULLET_UPGRADE_TRACKS).not.toContain(tank);
    for (const t of wired) expect(UPGRADE_TRACKS[t]).toBeDefined();
    // `mines` and legacy `heavy` stay unwired (no UI in either section).
    expect(wired.has('mines')).toBe(false);
    expect(wired.has('heavy')).toBe(false);
    expect(Object.keys(UPGRADE_TRACKS).filter((t) => !wired.has(t as UpgradeTrack))).toEqual(['heavy', 'mines']);
  });

  it('UpgradeMenu splits sections with tabs, labels and summary stats', () => {
    const menu = readFileSync(resolve(process.cwd(), 'src/components/ui/UpgradeMenu.tsx'), 'utf8');
    expect(menu).toContain("data-testid={section === 'tank' ? 'upgrade-tab-tank' : 'upgrade-tab-bullets'}");
    expect(menu).toContain("['tank', 'Tank', tankInvested]");
    expect(menu).toContain('const points = derived.upgradePointsAvailable');
    expect(menu).toContain('maxed || capReached || points < 1');
    expect(menu).not.toContain('eco.points');
    expect(menu).toContain('Bullets');
    expect(menu).toContain('Maneuverability');
    expect(menu).toContain('+22% turn speed / rank');
    expect(menu).toContain('Body damage');
    expect(menu).toContain('+35% ram damage / rank');
    expect(menu).toContain('Wall bounce');
    expect(menu).toContain('+1 wall bounce / rank');
    expect(menu).toContain('Bullet damage');
    expect(menu).toContain('+25% bullet damage / rank');
    expect(menu).toContain('Penetration');
    expect(menu).toContain('Bullets pierce through targets & walls');
    expect(menu).not.toContain('data-testid="buy-heavy"');
    // Legacy heavy metadata stays only for the Record<UpgradeTrack> type;
    // heavy is not in BULLET_UPGRADE_TRACKS so it is never rendered.
    expect(BULLET_UPGRADE_TRACKS).not.toContain('heavy');
    expect(menu).toContain('data-testid="upgrade-slots"');
    expect(menu).toContain('derived.turnMultiplier');
    expect(menu).toContain('derived.tankScale.toFixed(2)');
    // Safari <16: none of the banned APIs in the owned UI file.
    expect(menu).not.toContain('Object.fromEntries');
    expect(menu).not.toContain('Object.hasOwn');
    expect(menu).not.toContain('.replaceAll(');
  });

  it('death reset wipes new tracks and spentPoints, keeps half total, drops scale/turn', () => {
    let s = awardPoints(initialUpgrades(), 5000);
    s = buyUpgrade(s, 'maneuver');
    s = buyUpgrade(s, 'bodyDamage');
    s = buyUpgrade(s, 'ricochet');
    expect(s.levels.maneuver).toBe(1);
    expect(s.levels.bodyDamage).toBe(1);
    expect(s.levels.ricochet).toBe(1);
    // Purchases spend level points, never XP: spentPoints stays 0 and
    // lifetime XP is exactly the 5000 banked.
    expect(s.spentPoints).toBe(0);
    expect(totalXp(s)).toBe(5000);
    expect(deriveUpgrades(s).tankScale).toBeGreaterThan(1);
    const total = s.points + s.spentPoints;
    const reset = resetUpgradesOnDeath(s);
    expect(reset.points).toBe(Math.floor(total / 2));
    expect(reset.spentPoints).toBe(0);
    expect(reset.levels.maneuver).toBe(0);
    expect(reset.levels.bodyDamage).toBe(0);
    expect(reset.levels.ricochet).toBe(0);
    const grown = deriveUpgrades(reset);
    // Half the points survive, so scale is between stock and the pre-death size…
    expect(grown.tankScale).toBeGreaterThan(1);
    // …and a respawn that banked nothing returns to exactly stock
    // size/turn (spentPoints wiped, no phantom bank carries over).
    const drained = deriveUpgrades(resetUpgradesOnDeath(withLevels({ maneuver: 2, bodyDamage: 1, ricochet: 3 })));
    expect(resetUpgradesOnDeath(withLevels({ maneuver: 2 })).points).toBe(0);
    expect(drained.tankScale).toBe(1);
    expect(drained.turnMultiplier).toBe(BASE_TURN_MULTIPLIER);
    expect(drained.bodyDamageMultiplier).toBe(1);
    expect(drained.ricochetBounces).toBe(0);
  });

  it('the 30-rank build cap spans the new tracks too', () => {
    expect(MAX_TOTAL_UPGRADES).toBe(30);
    let s = awardPoints(initialUpgrades(), 10_000_000);
    for (const track of [...TANK_UPGRADE_TRACKS, ...BULLET_UPGRADE_TRACKS]) {
      for (let i = 0; i < 10 && totalUpgradeCount(s) < MAX_TOTAL_UPGRADES; i++) s = buyUpgrade(s, track);
    }
    expect(totalUpgradeCount(s)).toBe(30);
    expect(deriveUpgrades(s).upgradesUsed).toBe(30);
    expect(deriveUpgrades(s).upgradesRemaining).toBe(0);
    const before = s;
    s = buyUpgrade(s, 'ricochet');
    expect(s).toBe(before);
    expect(totalUpgradeCount(s)).toBe(30);
  });
});

it('equipment adds weight while a speed upgrade still enables a shield charge', () => {
  let state = awardPoints(initialUpgrades(), 10000);
  state = buyUpgrade(state, 'shield');
  expect(deriveUpgrades(state).speedMultiplier).toBeLessThan(1);
  state = buyUpgrade(state, 'speed');
  expect(deriveUpgrades(state).speedMultiplier * 12).toBeGreaterThan(12.4);
  // Level now derives from XP (10000 XP -> level 16), not rank count.
  expect(deriveUpgrades(state).level).toBe(levelProgressFromXp(10000).level);
  expect(deriveUpgrades(state).level).toBe(16);
});

describe('XP -> level -> upgrade points', () => {
  it('xpRequiredForLevel: 100 XP first level-up, smooth Diep-like growth, junk clamps to level 1', () => {
    expect(xpRequiredForLevel(1)).toBe(100);
    expect(xpRequiredForLevel(0)).toBe(100);
    expect(xpRequiredForLevel(-3)).toBe(100);
    expect(xpRequiredForLevel(Number.NaN)).toBe(100);
    expect(xpRequiredForLevel(Number.POSITIVE_INFINITY)).toBe(100);
    expect(xpRequiredForLevel(2)).toBe(157);
    let prev = 0;
    for (let l = 1; l <= 31; l++) {
      const req = xpRequiredForLevel(l);
      expect(req).toBeGreaterThan(prev);
      prev = req;
    }
    // Fractional levels floor before the curve is read.
    expect(xpRequiredForLevel(2.9)).toBe(xpRequiredForLevel(2));
  });

  it('levelProgressFromXp fills 0 -> 1 and resets to 0 on every level-up', () => {
    expect(levelProgressFromXp(0)).toEqual({ level: 1, totalXp: 0, xpIntoLevel: 0, xpForNextLevel: 100, progress: 0 });
    expect(levelProgressFromXp(50)).toEqual({ level: 1, totalXp: 50, xpIntoLevel: 50, xpForNextLevel: 100, progress: 0.5 });
    // Exactly 100 XP: level 2 with a freshly reset bar.
    const at100 = levelProgressFromXp(100);
    expect(at100.level).toBe(2);
    expect(at100.xpIntoLevel).toBe(0);
    expect(at100.progress).toBe(0);
    expect(at100.xpForNextLevel).toBe(157);
    // Mid second level, then the second reset.
    expect(levelProgressFromXp(100 + 78).progress).toBeCloseTo(78 / 157, 6);
    expect(levelProgressFromXp(257).level).toBe(3);
    expect(levelProgressFromXp(257).progress).toBe(0);
    // Progress is always in [0, 1) and xpIntoLevel + walked levels = total.
    for (const xp of [0, 1, 99, 100, 101, 256, 478, 1000, 4037, 40000, 1000000]) {
      const p = levelProgressFromXp(xp);
      expect(p.progress).toBeGreaterThanOrEqual(0);
      expect(p.progress).toBeLessThan(1);
      expect(p.xpIntoLevel).toBeGreaterThanOrEqual(0);
      expect(p.xpIntoLevel).toBeLessThan(p.xpForNextLevel);
      expect(p.level).toBeGreaterThanOrEqual(1);
    }
    // Junk totals sanitize to a clean level-1 start.
    expect(levelProgressFromXp(-500).level).toBe(1);
    expect(levelProgressFromXp(Number.NaN).totalXp).toBe(0);
    expect(levelProgressFromXp(Number.POSITIVE_INFINITY).totalXp).toBe(0);
  });

  it('each level grants +1 upgrade point; earned points cap at MAX_TOTAL_UPGRADES', () => {
    const lp = levelProgressFromXp(257);
    expect(lp.level).toBe(3);
    expect(upgradePointsEarned({ ...initialUpgrades(), points: 257 })).toBe(2); // level-1
    // totalXp pools points + spentPoints (legacy spent XP still levels).
    const pooled = { ...initialUpgrades(), points: 100, spentPoints: 157 };
    expect(totalXp(pooled)).toBe(257);
    expect(upgradePointsEarned(pooled)).toBe(2);
    // Deep XP: earned points saturate at the 30-rank build cap.
    const deep = awardPoints(initialUpgrades(), 10_000_000);
    expect(upgradePointsEarned(deep)).toBe(MAX_TOTAL_UPGRADES);
    expect(upgradePointsAvailable(deep)).toBe(MAX_TOTAL_UPGRADES);
    const d = deriveUpgrades(deep);
    expect(d.level).toBe(levelProgressFromXp(10_000_000).level);
    expect(d.totalXp).toBe(10_000_000);
    expect(d.upgradePointsEarned).toBe(MAX_TOTAL_UPGRADES);
    expect(d.upgradePointsAvailable).toBe(MAX_TOTAL_UPGRADES);
    expect(d.levelProgress).toBe(levelProgressFromXp(10_000_000).progress);
  });

  it('spending points decrements availability but never the level bar', () => {
    // 257 XP = level 3 = 2 points: exactly two purchases, then broke.
    let s = awardPoints(initialUpgrades(), 257);
    const d0 = deriveUpgrades(s);
    expect(d0.level).toBe(3);
    expect(d0.upgradePointsAvailable).toBe(2);
    s = buyUpgrade(s, 'speed');
    s = buyUpgrade(s, 'ricochet');
    const d1 = deriveUpgrades(s);
    expect(d1.upgradePointsAvailable).toBe(0);
    expect(d1.level).toBe(3);
    expect(d1.levelProgress).toBe(0);
    expect(d1.totalXp).toBe(257);
    expect(buyUpgrade(s, 'shield')).toBe(s); // no points left
    // One more level (478 XP = level 4) frees exactly one more point.
    s = awardPoints(s, 221);
    expect(upgradePointsAvailable(s)).toBe(1);
    expect(buyUpgrade(s, 'shield').levels.shield).toBe(1);
  });

  it('death reset: half XP respawns at the matching lower level with points to rebuild', () => {
    // 478 XP = level 4 (3 points earned, 2 spent). Death keeps 239 XP
    // = level 2 (100 walked, 157 needed for L3, 139 into it) with
    // 1 point to spend rebuilding.
    let s = awardPoints(initialUpgrades(), 478);
    s = buyUpgrade(s, 'speed');
    s = buyUpgrade(s, 'ricochet');
    expect(deriveUpgrades(s).level).toBe(4);
    const reset = resetUpgradesOnDeath(s);
    expect(reset.points).toBe(239);
    const d = deriveUpgrades(reset);
    expect(d.level).toBe(2);
    expect(d.xpIntoLevel).toBe(139);
    expect(d.xpForNextLevel).toBe(157);
    expect(d.upgradePointsEarned).toBe(1);
    expect(d.upgradePointsAvailable).toBe(1);
    expect(d.upgradesUsed).toBe(0);
    expect(buyUpgrade(reset, 'speed').levels.speed).toBe(1);
    // Half of nothing is a clean level-1 start with no points.
    const broke = resetUpgradesOnDeath(initialUpgrades());
    expect(deriveUpgrades(broke).level).toBe(1);
    expect(deriveUpgrades(broke).upgradePointsAvailable).toBe(0);
  });
});

it('startupHeaviness is 0 at stock and rises smoothly as upgrades accumulate', () => {
  const stock = initialUpgrades();
  expect(deriveUpgrades(stock).startupHeaviness).toBe(0);

  let mid = awardPoints(stock, 50_000);
  for (const track of ['damage', 'reload', 'shield'] as const) {
    for (let i = 0; i < 2; i++) mid = buyUpgrade(mid, track);
  }
  const midH = deriveUpgrades(mid).startupHeaviness;
  expect(midH).toBeGreaterThan(0.2);
  expect(midH).toBeLessThan(0.6);

  let heavy = awardPoints(mid, 500_000);
  heavy = buyUpgrade(heavy, 'heavy');
  for (const track of ['shield', 'maxHp', 'reload', 'regen', 'turret'] as const) {
    for (let i = 0; i < 4; i++) heavy = buyUpgrade(heavy, track);
  }
  expect(deriveUpgrades(heavy).startupHeaviness).toBeGreaterThan(midH);
  expect(deriveUpgrades(heavy).startupHeaviness).toBeLessThanOrEqual(1);
});

it('turret turning slows smoothly as tank level grows while turret upgrades recover speed', () => {
  const lv1 = initialUpgrades();
  const lv5 = awardPoints(lv1, 1000);
  const lv15 = awardPoints(lv1, 8000);
  const d1 = deriveUpgrades(lv1);
  const d5 = deriveUpgrades(lv5);
  const d15 = deriveUpgrades(lv15);
  expect(d1.level).toBe(1);
  expect(d1.turretMultiplier).toBe(1);
  expect(d5.level).toBeGreaterThan(d1.level);
  expect(d5.turretMultiplier).toBeLessThan(d1.turretMultiplier);
  expect(d15.level).toBeGreaterThan(d5.level);
  expect(d15.turretMultiplier).toBeLessThan(d5.turretMultiplier);
  expect(d15.turretMultiplier).toBeGreaterThanOrEqual(0.48);
  const upgraded = buyUpgrade(buyUpgrade(lv15, 'turret'), 'turret');
  expect(deriveUpgrades(upgraded).turretMultiplier).toBeGreaterThan(d15.turretMultiplier);
});

it('shieldBreakRegenDelay enforces a long pause after exhaustion that shortens slightly with shield rank', () => {
  const d1 = shieldBreakRegenDelay(1);
  const d2 = shieldBreakRegenDelay(2);
  const d3 = shieldBreakRegenDelay(3);
  const d4 = shieldBreakRegenDelay(4);
  expect(d1).toBeGreaterThanOrEqual(8);
  expect(d2).toBeLessThan(d1);
  expect(d3).toBeLessThan(d2);
  expect(d4).toBeLessThan(d3);
  expect(d4).toBeGreaterThanOrEqual(5);
  // Fail-closed on invalid/out-of-range inputs
  expect(shieldBreakRegenDelay(0)).toBe(d1);
  expect(shieldBreakRegenDelay(NaN)).toBe(d1);
  expect(shieldBreakRegenDelay(99)).toBe(d4);
});
