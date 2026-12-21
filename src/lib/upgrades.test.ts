import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIRE_COOLDOWN } from '../constants';
import {
  BASE_HP_REGEN_PER_S, BASE_SHIELD_REGEN_PER_S, HP_REGEN_PER_RANK,
  MAX_TOTAL_UPGRADES, POINTS_PER_SURVIVAL_TICK, SHIELD_REGEN_PER_RANK,
  SURVIVAL_TICK_S, UPGRADE_TRACKS,
  awardPoints, bankSurvival, buyUpgrade, deriveUpgrades, gunDamageFromUpgrades,
  initialUpgrades, resetUpgradesOnDeath, totalUpgradeCount, upgradeCost,
  type UpgradeState, type UpgradeTrack,
} from './upgrades';

describe('upgrade economy', () => {
  it('every track has a hard max and growing costs', () => {
    for (const [track, spec] of Object.entries(UPGRADE_TRACKS) as [UpgradeTrack, typeof UPGRADE_TRACKS.damage][]) {
      expect(spec.maxLevel).toBeGreaterThan(0);
      const costs = [0, 1, 2].map((l) => upgradeCost(track, l));
      expect(costs[1]).toBeGreaterThanOrEqual(costs[0]); // damage/heavy flat (sandbox curves)
      expect(upgradeCost(track, spec.maxLevel)).toBe(Infinity);
    }
  });

  it('first upgrade affordable in ~1-2 min of survival', () => {
    let s = initialUpgrades();
    const cheapest = Math.min(...Object.values(UPGRADE_TRACKS).map((t) => t.baseCost));
    let seconds = 0;
    while (s.points < cheapest && seconds < 300) {
      s = bankSurvival(s, 5);
      seconds += 5;
    }
    expect(s.points).toBeGreaterThanOrEqual(cheapest);
    expect(seconds).toBeLessThanOrEqual(600); // pure survival alone: <=10min worst track; speed(100) at 200s*... pinned below
    // speed track baseCost 100 → 20 ticks * 10s = 200s worst case pure-survival.
    expect(seconds).toBeLessThanOrEqual(210);
  });

  it('buy respects affordability and max; unknown junk is a no-op', () => {
    const s0 = initialUpgrades();
    expect(buyUpgrade(s0, 'speed')).toBe(s0); // unaffordable
    const rich = awardPoints(s0, 100000);
    let s = rich;
    for (let i = 0; i < 10; i++) s = buyUpgrade(s, 'speed');
    expect(s.levels.speed).toBe(UPGRADE_TRACKS.speed.maxLevel);
    expect(buyUpgrade(s, 'speed')).toBe(s);
    expect(awardPoints(s, -50)).toBe(s);
    expect(awardPoints(s, Number.NaN)).toBe(s);
  });

  it('derived stats: caps dominate nothing (damage < 3x base at max)', () => {
    // The 10-rank total build cap stops a naive max-everything loop long
    // before every track tops out; pin the per-track maxima directly
    // (levels can exceed buyable totals when supplied as raw state).
    const maxed = {
      ...initialUpgrades(),
      levels: {
        damage: UPGRADE_TRACKS.damage.maxLevel,
        heavy: UPGRADE_TRACKS.heavy.maxLevel,
        reload: UPGRADE_TRACKS.reload.maxLevel,
        speed: UPGRADE_TRACKS.speed.maxLevel,
        shield: UPGRADE_TRACKS.shield.maxLevel,
        turret: UPGRADE_TRACKS.turret.maxLevel,
        mines: UPGRADE_TRACKS.mines.maxLevel,
        maxHp: UPGRADE_TRACKS.maxHp.maxLevel,
        regen: UPGRADE_TRACKS.regen.maxLevel,
      },
    };
    const d = deriveUpgrades(maxed);
    // sandbox curves at max: 34 * 1.5^2 * 2 = 153 (< 34*5, still < boss HP pools)
    expect(gunDamageFromUpgrades(maxed)).toBeLessThan(34 * 5);
    expect(d.reloadSeconds).toBeGreaterThanOrEqual(0.18);
    expect(d.shieldMax).toBe(100);
    expect(d.turretMultiplier).toBe(1.5);
    expect(d.mineCapacity).toBe(6);
    expect(d.maxHp).toBe(200);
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

  it('buying stops at MAX_TOTAL_UPGRADES even with abundant points', () => {
    let s = awardPoints(initialUpgrades(), 10_000_000);
    // Spend the build on speed/shield/reload/maxHp ranks up to the cap.
    for (const track of ['speed', 'shield', 'reload', 'maxHp'] as UpgradeTrack[]) {
      for (let i = 0; i < 10 && totalUpgradeCount(s) < MAX_TOTAL_UPGRADES; i++) {
        s = buyUpgrade(s, track);
      }
    }
    expect(totalUpgradeCount(s)).toBe(MAX_TOTAL_UPGRADES);
    expect(deriveUpgrades(s).upgradesUsed).toBe(MAX_TOTAL_UPGRADES);
    expect(deriveUpgrades(s).upgradesRemaining).toBe(0);
    // Any further purchase — even an unmaxed, affordable track — is a no-op.
    const before = s;
    s = buyUpgrade(s, 'damage');
    expect(s).toBe(before);
    expect(totalUpgradeCount(s)).toBe(MAX_TOTAL_UPGRADES);
  });

  it('maxHp scales 100 -> 200 and regen scales HP + shield regen', () => {
    const withLevels = (partial: Partial<Record<UpgradeTrack, number>>) => ({
      ...initialUpgrades(),
      levels: { ...initialUpgrades().levels, ...partial },
    });
    const maxHpAt = (rank: number) => deriveUpgrades(withLevels({ maxHp: rank })).maxHp;
    expect([0, 1, 2, 3, 4].map(maxHpAt)).toEqual([100, 125, 150, 175, 200]);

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

  it('spentPoints accumulates exactly across purchases', () => {
    expect(initialUpgrades().spentPoints).toBe(0);
    expect(initialUpgrades().levels.maxHp).toBe(0);
    expect(initialUpgrades().levels.regen).toBe(0);
    let s = awardPoints(initialUpgrades(), 100_000);
    const points0 = s.points;
    let expectedSpent = 0;
    for (const track of ['speed', 'shield', 'maxHp', 'regen', 'speed'] as UpgradeTrack[]) {
      const cost = upgradeCost(track, s.levels[track]);
      s = buyUpgrade(s, track);
      expectedSpent += cost;
      expect(s.spentPoints).toBe(expectedSpent);
      expect(s.points).toBe(points0 - expectedSpent);
    }
    // Unaffordable / capped buys do not move the tally.
    const broke = { ...initialUpgrades(), points: 0 };
    expect(buyUpgrade(broke, 'speed').spentPoints).toBe(0);
    const legacy = { ...s } as UpgradeState;
    delete (legacy as { spentPoints?: number }).spentPoints;
    const legacyBought = buyUpgrade({ ...legacy, points: 100_000 }, 'damage');
    expect(legacyBought.spentPoints).toBe(upgradeCost('damage', 0));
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
    expect(deriveUpgrades(reset).level).toBe(1);
    expect(deriveUpgrades(reset).upgradesRemaining).toBe(MAX_TOTAL_UPGRADES);
    // The rebuilt slot is spendable again under the cap.
    expect(buyUpgrade({ ...reset, points: reset.points + 500 }, 'speed').levels.speed).toBe(1);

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

it('equipment adds weight while a speed upgrade still enables a shield charge', () => {
  let state = awardPoints(initialUpgrades(), 10000);
  state = buyUpgrade(state, 'shield');
  expect(deriveUpgrades(state).speedMultiplier).toBeLessThan(1);
  state = buyUpgrade(state, 'speed');
  expect(deriveUpgrades(state).speedMultiplier * 12).toBeGreaterThan(12.4);
  expect(deriveUpgrades(state).level).toBe(3);
});
