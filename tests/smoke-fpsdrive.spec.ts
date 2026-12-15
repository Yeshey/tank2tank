import { expect, test } from '@playwright/test';
import { realConsoleErrors } from './e2e-errors';

test('driving fps + shadow refresh count probe', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto('/');
  await page.getByPlaceholder('Tank Commander').fill('DriveProbe');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(2500);
  const before = await page.evaluate(() => (window as unknown as { __tank2tankShadowRefreshes?: number }).__tank2tankShadowRefreshes ?? -1);
  // Drive: hold W, tap steering periodically via keyboard state changes in-page loop handled by playwright intervals
  await page.keyboard.down('w');
  const steer = setInterval(() => { void page.keyboard.down('a').then(() => setTimeout(() => void page.keyboard.up('a'), 400)); }, 1500);
  const stats = await page.evaluate(async () => {
    const frames: number[] = [];
    let last = performance.now(); const t0 = last;
    await new Promise<void>((res) => {
      function tick(now: number) { frames.push(now - last); last = now; if (now - t0 < 8000) requestAnimationFrame(tick); else res(); }
      requestAnimationFrame(tick);
    });
    frames.shift();
    const s = [...frames].sort((a, b) => a - b);
    const med = s[Math.floor(s.length / 2)] ?? 0;
    const p95 = s[Math.floor(s.length * 0.95)] ?? 0;
    const p99 = s[Math.floor(s.length * 0.99)] ?? 0;
    const over20 = s.filter((f) => f > 20).length;
    const over33 = s.filter((f) => f > 33).length;
    return { n: s.length, medianMs: +med.toFixed(2), fps: +(1000 / Math.max(med, 0.01)).toFixed(1), p95Ms: +p95.toFixed(2), p99Ms: +p99.toFixed(2), over20, over33 };
  });
  clearInterval(steer);
  await page.keyboard.up('w');
  const after = await page.evaluate(() => (window as unknown as { __tank2tankShadowRefreshes?: number }).__tank2tankShadowRefreshes ?? -1);
  const driveMs = 8000;
  console.log(`[drive-probe] ${JSON.stringify({ ...stats, shadowRefreshesDuringDrive: after - before, perSec: +((after - before) / (driveMs / 1000)).toFixed(1) })}`);
  // BUG-QA131-1 acceptance (hyrulecastle RTX 2060, driving): median
  // >=55fps and shadow refreshes capped near 30Hz. The refresh-rate
  // bound is the discriminating regression guard — the pre-fix gate
  // re-rendered the 2048px sun map ~48x/s while driving, spending a
  // full shadow pass inside vsync-bound frames. p95 is LOGGED but not
  // asserted here: on the shared runner (L0+L1+QA slots contend for
  // one GPU, load >10) wall-clock frame times measure the neighbours,
  // not this page — QA's quiet-slot fps-probe owns the p95 <=20ms gate.
  expect(stats.fps).toBeGreaterThanOrEqual(55);
  expect((after - before) / (driveMs / 1000)).toBeLessThanOrEqual(35);
  const real = realConsoleErrors(errors);
  expect(real, real.join('\n')).toEqual([]);
});
