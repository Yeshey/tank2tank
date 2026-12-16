import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';
import { realConsoleErrors } from './e2e-errors';

// Lane 14 `world-events` slice 1 (#29956563): seeded sealed stash
// room with a blastable weak wall. Hermetic like smoke/joining
// (local js-libp2p relay). The room renders in the streamed 3x3
// chunks around the player; the spec drives to the REAL weak wall,
// blasts it with REAL aimed shells through the shipped sweep,
// drives in through the gap, and loots the crate on entry.

let relay: TestRelay | null = null;
test.beforeAll(async () => { relay = await startTestRelay(); });
test.afterAll(async () => { await relay?.stop(); });

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    mkdirSync('docs/screenshots', { recursive: true });
    await page.screenshot({ path: 'docs/screenshots/world-events-failure.png' }).catch(() => {});
  }
});

interface StashProbe {
  id: string;
  chunk: [number, number];
  center: { x: number; z: number };
  weakWall: { id: string; x: number; z: number };
  hp: number;
  looted: boolean;
}

test('seeded stash room: real shells blast the weak wall, entry loots the crate', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('Stash Hunter');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });

  const pose = () => page.evaluate(() =>
    (window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null }).__tank2tankPlayerPose?.() ?? null);
  const stash = () => page.evaluate(() =>
    (window as unknown as { __tank2tankStash?: () => StashProbe | null }).__tank2tankStash?.() ?? null);
  const project = (x: number, z: number) => page.evaluate(([gx, gz]) => {
    const w = window as unknown as { __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number; z: number } };
    return w.__tank2tankProject ? w.__tank2tankProject(gx, 0.5, gz) : null;
  }, [x, z]);

  // Unlock deterministically via the offline escape when present
  // (dissolves the sandbox pen); the hermetic relay unlocks anyway.
  const offlineBtn = page.getByTestId('join-offline-btn');
  if (await offlineBtn.isVisible().catch(() => false)) {
    await offlineBtn.click().catch(() => {});
  }

  // Probe registration races Suspense mount — poll, don't sample.
  await expect.poll(async () => (await stash()) !== null, { timeout: 60_000 }).toBe(true);
  const target = (await stash())!;
  expect(target.hp).toBe(120);
  expect(target.looted).toBe(false);
  expect(target.weakWall.id).toBe(`stash-weak:${target.chunk[0]},${target.chunk[1]}`);

  // Steering (smoke discipline): calibrate the A/D→hullYaw sign
  // empirically (Rapier convention), then CONTINUOUS-HOLD steer.
  // Forward convention: hullYaw forward = (sin yaw, cos yaw).
  const wrap = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  let posKey = 'KeyA';
  {
    let bestDy = 0;
    for (const probeKey of ['KeyA', 'KeyD']) {
      const before = await pose();
      await page.keyboard.down(probeKey);
      await page.waitForTimeout(700);
      await page.keyboard.up(probeKey);
      await page.waitForTimeout(400);
      const after = await pose();
      if (before && after) {
        const dyaw = wrap(after.hullYaw - before.hullYaw);
        if (Math.abs(dyaw) > Math.abs(bestDy)) {
          bestDy = dyaw;
          posKey = dyaw > 0 ? probeKey : probeKey === 'KeyA' ? 'KeyD' : 'KeyA';
        }
      }
    }
  }
  const negKey = posKey === 'KeyA' ? 'KeyD' : 'KeyA';

  const driveToward = async (tx: number, tz: number, ms: number, arriveR = 2.5) => {
    const end = Date.now() + ms;
    let heldKey: string | null = null;
    let lastX = NaN;
    let lastZ = NaN;
    let lastMoveAt = Date.now();
    let side = 1;
    const releaseSteer = async () => { if (heldKey) { await page.keyboard.up(heldKey); heldKey = null; } };
    // W held CONTINUOUSLY for the leg (pulse duty cycle halved the
    // ground speed under headless load — run 3 staged 48u short).
    await page.keyboard.down('KeyW');
    while (Date.now() < end) {
      const p = await pose();
      if (!p) break;
      const dx = tx - p.x;
      const dz = tz - p.z;
      if (Math.hypot(dx, dz) < arriveR) break;
      if (Math.hypot(p.x - lastX, p.z - lastZ) > 0.4) {
        lastX = p.x; lastZ = p.z; lastMoveAt = Date.now();
      } else if (Date.now() - lastMoveAt > 1800) {
        await releaseSteer();
        side = -side;
        const sk = side > 0 ? posKey : negKey;
        await page.keyboard.down(sk);
        await page.waitForTimeout(800);
        await page.keyboard.up(sk);
        lastMoveAt = Date.now();
        continue;
      }
      const err = wrap(Math.atan2(dx, dz) - p.hullYaw);
      const want = Math.abs(err) < 0.15 ? null : err > 0 ? posKey : negKey;
      if (want !== heldKey) {
        await releaseSteer();
        if (want) { await page.keyboard.down(want); heldKey = want; }
      }
      await page.waitForTimeout(200);
    }
    await page.keyboard.up('KeyW');
    await releaseSteer();
  };

  // Stage west of the weak wall via the diagnostic teleport
  // (same teleport discipline as respawn — the long maze drive is
  // covered by smoke's steering legs; physics/entry stay real).
  await page.evaluate(([tx, tz]) => {
    const w = window as unknown as { __tank2tankTeleport?: (x: number, y: number, z: number) => boolean };
    return w.__tank2tankTeleport?.(tx, 0.5, tz) ?? false;
  }, [target.weakWall.x - 6, target.weakWall.z]);
  await page.waitForTimeout(1500); // body settles + stream tick renders
  // Short real drive to the staging point (applies real physics,
  // aligns the hull for the blast leg).
  await driveToward(target.weakWall.x - 6, target.weakWall.z, 25_000);
  await page.waitForTimeout(1000); // 150ms stream tick renders the room
  await page.screenshot({ path: 'docs/screenshots/stash-sealed.png' }).catch(() => {});

  const pNow = await pose();
  expect(pNow, 'pose probe died before the blast leg').toBeTruthy();
  const distToWall = Math.hypot(target.weakWall.x - pNow!.x, target.weakWall.z - pNow!.z);
  expect(distToWall, `tank must be staged at the weak wall (dist ${distToWall.toFixed(1)}u)`).toBeLessThan(16);

  // Aim the turret AT the weak-wall centre (projected to screen —
  // smoke's self-calibrating aim), then fire REAL shells (Space).
  // 120hp / 34dmg = 4 hits; fire with margin for stray rounds that
  // catch a plain slab edge, polling hp between volleys.
  const aimAtWall = async () => {
    const sp = await project(target.weakWall.x, target.weakWall.z);
    if (!sp) return false;
    await page.mouse.move(sp.x, sp.y);
    await page.waitForTimeout(900); // turret slew ~pi rad/s
    return true;
  };
  expect(await aimAtWall(), 'project surface missing for wall aim').toBe(true);

  const blastDeadline = Date.now() + 90_000;
  let lastHp = 120;
  while (Date.now() < blastDeadline) {
    const s = await stash();
    const hp = s?.hp ?? 0;
    if (hp <= 0) break;
    if (hp < lastHp) {
      lastHp = hp;
      await page.screenshot({ path: `docs/screenshots/stash-cracked-${hp}.png` }).catch(() => {});
    }
    expect(await aimAtWall()).toBe(true);
    await page.keyboard.press('Space');
    await page.waitForTimeout(650);
  }
  await expect.poll(async () => (await stash())?.hp, { timeout: 15_000 }).toBe(0);
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'docs/screenshots/stash-open.png' }).catch(() => {});

  // Drive through the west gap into the chamber; entry detection
  // (WorldEvents stream tick) must loot the crate.
  await driveToward(target.center.x, target.center.z, 60_000);
  await expect.poll(async () => (await stash())?.looted, { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'docs/screenshots/stash-looted.png' }).catch(() => {});

  expect(realConsoleErrors(errors), errors.join('\n')).toEqual([]);
});
