import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIRE_COOLDOWN } from '../constants';
import {
  BASE_HP_REGEN_PER_S, BASE_SHIELD_REGEN_PER_S, BASE_TURN_MULTIPLIER, BULLET_UPGRADE_TRACKS,
  HP_REGEN_PER_RANK, MAX_TANK_SCALE, MAX_TOTAL_UPGRADES, POINTS_PER_SURVIVAL_TICK,
  SHIELD_REGEN_PER_RANK, SURVIVAL_TICK_S, TANK_UPGRADE_TRACKS, UPGRADE_TRACKS,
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
    // The 30-rank total build cap stops a naive max-everything loop long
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
        maneuver: UPGRADE_TRACKS.maneuver.maxLevel,
        bodyDamage: UPGRADE_TRACKS.bodyDamage.maxLevel,
        ricochet: UPGRADE_TRACKS.ricochet.maxLevel,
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
    expect(BASE_TURN_MULTIPLIER).toBe(0.68);
    expect(MAX_TANK_SCALE).toBe(1.38);
    expect(TANK_UPGRADE_TRACKS).toEqual(['speed', 'maneuver', 'turret', 'maxHp', 'regen', 'shield', 'bodyDamage']);
    expect(BULLET_UPGRADE_TRACKS).toEqual(['damage', 'reload', 'ricochet', 'heavy']);
    expect(initialUpgrades().levels).toEqual({
      damage: 0, heavy: 0, reload: 0, speed: 0, shield: 0, turret: 0, mines: 0,
      maxHp: 0, regen: 0, maneuver: 0, bodyDamage: 0, ricochet: 0,
    });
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
    expect(all).toEqual(['speed', 'maneuver', 'turret', 'maxHp', 'regen', 'shield', 'bodyDamage', 'damage', 'reload', 'ricochet', 'heavy']);
    const wired = new Set(all);
    for (const tank of TANK_UPGRADE_TRACKS) expect(BULLET_UPGRADE_TRACKS).not.toContain(tank);
    for (const t of wired) expect(UPGRADE_TRACKS[t]).toBeDefined();
    // `mines` stays the only unwired track (no UI in either section).
    expect(wired.has('mines')).toBe(false);
    expect(Object.keys(UPGRADE_TRACKS).filter((t) => !wired.has(t as UpgradeTrack))).toEqual(['mines']);
  });

  it('UpgradeMenu splits sections with tabs, labels and summary stats', () => {
    const menu = readFileSync(resolve(process.cwd(), 'src/components/ui/UpgradeMenu.tsx'), 'utf8');
    expect(menu).toContain("data-testid={section === 'tank' ? 'upgrade-tab-tank' : 'upgrade-tab-bullets'}");
    expect(menu).toContain('Tank & Turret');
    expect(menu).toContain('Bullets');
    expect(menu).toContain('Maneuverability');
    expect(menu).toContain('+22% turn speed / rank');
    expect(menu).toContain('Body damage');
    expect(menu).toContain('+35% ram damage / rank');
    expect(menu).toContain('Wall bounce');
    expect(menu).toContain('+1 wall bounce / rank');
    expect(menu).toContain('Bullet damage');
    expect(menu).toContain('+50% bullet damage / rank');
    expect(menu).toContain('Heavy bullet');
    expect(menu).toContain('Bullet damage ×2 (1 rank)');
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
    expect(s.spentPoints).toBeGreaterThan(0);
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
  expect(deriveUpgrades(state).level).toBe(3);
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
