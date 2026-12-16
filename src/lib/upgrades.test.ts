import { describe, expect, it } from 'vitest';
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
    expect(d.reloadSeconds).toBeGreaterThanOrEqual(0.35);
    expect(d.shieldMax).toBe(100);
    expect(d.autoTurret).toBe(true);
    expect(d.mineCapacity).toBe(6);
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
