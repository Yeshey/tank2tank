import { expect, test } from '@playwright/test';
import { bootstrapQuery, startTestRelay } from './relay';
let relay: Awaited<ReturnType<typeof startTestRelay>> | null = null;
test.beforeAll(async () => { relay = await startTestRelay(); });
test.afterAll(async () => { await relay?.stop(); });

test('trace4: smoke-faithful drive to far position then kill', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('Trace4 Tank');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  await page.waitForTimeout(3500);
  const readPose = () => page.evaluate(() => {
    const w = window as unknown as { __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number } | null; __t2tUnpark?: unknown };
    return { pose: w.__tank2tankPlayerPose?.() ?? null, unpark: w.__t2tUnpark ?? null };
  });
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  // smoke BUG-29 calibration + turn to pi/2 via continuous hold
  let posKey = 'a';
  {
    let bestDy = 0;
    for (const probeKey of ['a', 'd']) {
      const before = (await readPose()).pose;
      await page.keyboard.down(probeKey); await page.waitForTimeout(700); await page.keyboard.up(probeKey); await page.waitForTimeout(400);
      const after = (await readPose()).pose;
      if (before && after) { const dyaw = wrap(after.hullYaw - before.hullYaw); if (Math.abs(dyaw) > Math.abs(bestDy)) { bestDy = dyaw; posKey = dyaw > 0 ? probeKey : probeKey === 'a' ? 'd' : 'a'; } }
    }
  }
  let negKey = posKey === 'a' ? 'd' : 'a';
  const turnDeadline = Date.now() + 30_000; let heldKey: string | null = null; let prevAbsErr = Infinity; let growingReads = 0;
  while (Date.now() < turnDeadline) {
    const p = (await readPose()).pose; if (!p) break;
    const err = wrap(Math.PI / 2 - p.hullYaw);
    if (Math.abs(err) < 0.15) break;
    if (Math.abs(err) > prevAbsErr + 0.05) { growingReads++; if (growingReads >= 3) { [posKey, negKey] = [negKey, posKey]; growingReads = 0; } } else growingReads = 0;
    prevAbsErr = Math.abs(err);
    const wantKey = err > 0 ? posKey : negKey;
    if (heldKey !== wantKey) { if (heldKey) await page.keyboard.up(heldKey); await page.keyboard.down(wantKey); heldKey = wantKey; }
    await page.waitForTimeout(250);
  }
  if (heldKey) await page.keyboard.up(heldKey);
  // W drive like BUG-29 phase
  await page.keyboard.down('w'); await page.waitForTimeout(1200); await page.keyboard.up('w'); await page.waitForTimeout(600);
  console.log('[trace4] after BUG-29 drive', JSON.stringify(await readPose()));
  // Juice: W accel (poll deflection), S reverse, A pivot
  await page.keyboard.down('w'); await page.waitForTimeout(2500); await page.keyboard.up('w'); await page.waitForTimeout(1200);
  await page.keyboard.down('s'); await page.waitForTimeout(2000); await page.keyboard.up('s'); await page.waitForTimeout(1200);
  await page.keyboard.down('a'); await page.waitForTimeout(2000); await page.keyboard.up('a'); await page.waitForTimeout(2500);
  console.log('[trace4] after juice phases', JSON.stringify(await readPose()));
  // Tread + shadow phases: W drives
  await page.keyboard.down('w'); await page.waitForTimeout(2000); await page.keyboard.up('w');
  await page.keyboard.down('w'); await page.waitForTimeout(1500); await page.keyboard.up('w');
  // Fire shells
  await page.mouse.move(1000, 380); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(800);
  // Mouse slew: long flicks
  await page.mouse.move(380, 360); await page.waitForTimeout(1500);
  await page.mouse.move(900, 360); await page.waitForTimeout(1500);
  await page.mouse.move(1000, 380);
  // BUG-14 drive + blur drive: long W drives far off spawn
  await page.keyboard.down('w'); await page.waitForTimeout(2500); await page.keyboard.up('w');
  await page.keyboard.down('w'); await page.waitForTimeout(3000);
  console.log('[trace4] pre-kill (W held)', JSON.stringify(await readPose()));
  await expect.poll(async () => page.evaluate(() => {
    const el = document.querySelector('[data-testid="p2p-status"]');
    return el?.textContent?.split(':')[3] ?? '';
  }), { timeout: 30_000 }).not.toBe('');
  const localRow = page.locator('[data-player="Trace4 Tank"]');
  await expect.poll(async () => localRow.getAttribute('data-alive'), { timeout: 15_000 }).toBe('1');
  await page.evaluate(() => {
    const w = window as unknown as { __tank2tankInjectHit?: (d: number) => boolean };
    if (!w.__tank2tankInjectHit?.(100)) throw new Error('inject missing');
  });
  await expect.poll(async () => localRow.getAttribute('data-alive'), { timeout: 15_000 }).toBe('0');
  console.log('[trace4] dead (W still held at this point)', JSON.stringify(await readPose()));
  await page.keyboard.up('w');
  const t0 = Date.now();
  for (let i = 0; i < 14; i++) {
    const alive = await localRow.getAttribute('data-alive').catch(() => '?');
    console.log(`[trace4] t=${((Date.now()-t0)/1000).toFixed(1)}s alive=${alive}`, JSON.stringify(await readPose()));
    await page.waitForTimeout(400);
  }
});
