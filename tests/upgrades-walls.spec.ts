import { expect, test } from '@playwright/test';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';
import { getChunkWalls } from '../src/lib/maze';

// Upgrades + destructible walls E2E (2026-12-16), solo authority:
// 1) survival points accrue (menu shows pts > 0 after ~25s alive),
// 2) buying shield raises the shield pool (shield-value probe > 0),
// 3) aimed shells damage a real maze wall until it breaks
//    (destroyed set excludes it — reported boxes shrink / probe).

let relay: TestRelay | null = null;
test.beforeAll(async () => { relay = await startTestRelay(); });
test.afterAll(async () => { await relay?.stop(); });

test('survival points buy shield; shells break a maze wall', async ({ page }) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('Breaker');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  const offlineBtn = page.getByTestId('join-offline-btn');
  if (await offlineBtn.isVisible().catch(() => false)) await offlineBtn.click().catch(() => {});
  await page.waitForTimeout(1500);

  // 1) Survival points: 10s tick = 5pts; wait for menu pts > 0.
  await page.getByTestId('upgrade-toggle').click();
  await expect(page.getByTestId('upgrade-menu')).toBeVisible();
  await expect.poll(async () => parseInt(await page.getByTestId('upgrade-points').innerText().catch(() => '0'), 10) || 0, { timeout: 60_000 }).toBeGreaterThan(0);

  // 2) Buy speed (cheapest at 100) may take a while; buy shield needs 160.
  // Bank via survival until affordable for shield, max ~60s more.
  await expect.poll(async () => parseInt(await page.getByTestId('upgrade-points').innerText().catch(() => '0'), 10) || 0, { timeout: 300_000 }).toBeGreaterThanOrEqual(160);
  await page.getByTestId('buy-shield').click();
  await expect.poll(async () => Number(await page.getByTestId('shield-value').innerText().catch(() => '0')), { timeout: 15_000 }).toBeGreaterThan(0);

  // 3) Wall breaking: teleport 10u west of a real maze wall near spawn,
  // face it (mouse aim at its screen projection), fire until gone.
  const wall = (() => {
    for (let cx = -2; cx < 3; cx++) for (let cz = -2; cz < 3; cz++) {
      for (const w of getChunkWalls(cx, cz)) {
        const [x, , z] = w.position;
        if (Math.hypot(x, z) > 30 && Math.hypot(x, z) < 120) return w;
      }
    }
    throw new Error('no wall found near spawn');
  })();
  const [wx, , wz] = wall.position;
  const horiz = wall.size[0] > wall.size[2];
  // Stand off along the wall normal.
  const sx = horiz ? wx : wx - (wall.size[0] / 2 + 9);
  const sz = horiz ? wz - (wall.size[2] / 2 + 9) : wz;
  for (let i = 0; i < 12; i++) {
    await page.evaluate(([tx, tz]) => {
      const w = window as unknown as { __tank2tankTeleport?: (x: number, y: number, z: number) => unknown };
      w.__tank2tankTeleport?.(tx, 0.5, tz);
    }, [sx, sz] as const).catch(() => undefined);
    await page.waitForTimeout(500);
    const p = await page.evaluate(() => (window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number } | null }).__tank2tankPlayerPose?.() ?? null).catch(() => null);
    if (p && Math.hypot(p.x - sx, p.z - sz) < 6) break;
  }
  await page.waitForTimeout(1200);

  const wallGone = () => page.evaluate((id: string) => {
    const w = window as unknown as { __tank2tankDestroyedWalls?: () => string[] };
    return (w.__tank2tankDestroyedWalls?.() ?? []).includes(id);
  }, wall.id);

  let broken = false;
  for (let burst = 0; burst < 14 && !broken; burst++) {
    const px = await page.evaluate(([gx, gz]) => {
      const w = window as unknown as { __tank2tankProject?: (x: number, y: number, z: number) => { x: number; y: number } };
      return w.__tank2tankProject?.(gx, 0.8, gz) ?? null;
    }, [wx, wz] as const).catch(() => null);
    if (px) {
      await page.mouse.move(px.x, px.y);
      await page.waitForTimeout(700);
      await page.mouse.down();
      await page.waitForTimeout(110);
      await page.mouse.up();
    }
    await page.waitForTimeout(650);
    broken = await wallGone().catch(() => false);
  }
  expect(broken, `wall ${wall.id} never broke after 14 aimed bursts`).toBe(true);
  await page.screenshot({ path: 'docs/screenshots/wall-break.png' });
  expect(errors.filter((e) => !e.includes('favicon'))).toEqual([]);
});
