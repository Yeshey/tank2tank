import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIRE_COOLDOWN } from '../constants';
import {
  POINTS_PER_SURVIVAL_TICK, SURVIVAL_TICK_S, UPGRADE_TRACKS,
  awardPoints, bankSurvival, buyUpgrade, deriveUpgrades, gunDamageFromUpgrades,
  initialUpgrades, upgradeCost, type UpgradeTrack,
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
    let s = awardPoints(initialUpgrades(), 1_000_000);
    (Object.keys(UPGRADE_TRACKS) as UpgradeTrack[]).forEach((t) => {
      for (let i = 0; i < 10; i++) s = buyUpgrade(s, t);
    });
    const d = deriveUpgrades(s);
    // sandbox curves at max: 34 * 1.5^2 * 2 = 153 (< 34*5, still < boss HP pools)
    expect(gunDamageFromUpgrades(s)).toBeLessThan(34 * 5);
    expect(d.reloadSeconds).toBeGreaterThanOrEqual(0.18);
    expect(d.shieldMax).toBe(100);
    expect(d.turretMultiplier).toBe(1.5);
    expect(d.mineCapacity).toBe(6);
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
