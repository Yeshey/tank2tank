import { test, expect } from '@playwright/test';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';
import { realConsoleErrors } from './e2e-errors';

let relay: TestRelay | null = null;
test.beforeAll(async () => { relay = await startTestRelay(); });
test.afterAll(async () => { await relay?.stop(); });

async function loadHeld(browser: import('@playwright/test').Browser, width: number, height: number) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errs: string[] = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(`/${bootstrapQuery(relay!.addr)}&holdJoin=1`);
  await page.getByPlaceholder('Tank Commander').fill('Probe');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.getByTestId('joining-overlay')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('sandbox-buy-damage')).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(1500);
  return { ctx, page, errs };
}

async function sandboxPoints(page: import('@playwright/test').Page): Promise<number | null> {
  return page.evaluate(() => {
    const w = window as unknown as { __tank2tankSandbox?: () => { points: number } | null };
    return w.__tank2tankSandbox?.()?.points ?? null;
  });
}

// (#29956563 L13): tapping a sandbox buy button with a REAL touch tap
// must BUY (points drop), never spawn a floating stick under the
// joining card. Pre-fix probe: elementsFromPoint resolved the button
// first at both viewports, but the full-height stick zones captured
// the pointerdown before the button's click could fire.
for (const [label, width, height] of [['portrait 390x844', 390, 844], ['landscape 844x390', 844, 390]] as const) {
  test(`sandbox upgrade reachable by touch tap (${label})`, async ({ browser }) => {
    test.setTimeout(240_000);
    const { ctx, page, errs } = await loadHeld(browser, width, height);
    try {
      // Seed points through the diagnostic hit surface (same seam the
      // desktop sandbox specs use — a real touch tap cannot be aimed
      // at a 0.9u pen wall).
      await expect.poll(async () => sandboxPoints(page), { timeout: 30_000 }).not.toBeNull();
      const seeded = await page.evaluate(() => {
        const w = window as unknown as { __tank2tankSandboxHit?: (id: string, dmg: number) => boolean; __tank2tankSandbox?: () => { wallHp: Record<string, number> } | null };
        // One wall caps at break (5 hits + 50 break = 80pts < 150) —
        // walk every live wall until the damage cost is covered.
        let guard = 0;
        while (guard++ < 200) {
          const walls = w.__tank2tankSandbox?.()?.wallHp ?? {};
          const alive = Object.entries(walls).find(([, hp]) => hp > 0)?.[0];
          if (!alive) break;
          w.__tank2tankSandboxHit?.(alive, 34);
        }
        return true;
      });
      expect(seeded).toBe(true);
      const afterSeed = await sandboxPoints(page);
      expect(afterSeed, 'seeded points below damage cost').toBeGreaterThanOrEqual(150);

      // REAL touch tap on the Damage button centre (CDP touch, the
      // same class as mobile-touch.spec.ts — Playwright .click()
      // synthesises a mouse event and would skip the pointer-zone
      // capture this slice fixes).
      const box = await page.getByTestId('sandbox-buy-damage').boundingBox();
      expect(box, 'buy button box missing').toBeTruthy();
      const cx = box!.x + box!.width / 2;
      const cy = box!.y + box!.height / 2;
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] });
      await page.waitForTimeout(120);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      // The tap must have BOUGHT (150 pts paid) — and no stick may
      // have spawned under the card at the tap point.
      await expect.poll(async () => sandboxPoints(page), { timeout: 15_000 }).toBe(afterSeed! - 150);
      const stickAtTap = await page.evaluate(([x, y]: [number, number]) => {
        const el = document.querySelector('[data-testid="drive-stick"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, distance: Math.hypot(r.x + r.width / 2 - x, r.y + r.height / 2 - y) };
      }, [cx, cy] as [number, number]);
      expect(stickAtTap?.distance, 'drive stick spawned at the buy-button tap').toBeGreaterThan(120);
      await page.screenshot({ path: `test-results/l13-upgrade-${label.replace(/\s+/g, '-')}.png` });
      expect(realConsoleErrors(errs), errs.join('\n')).toEqual([]);
    } finally {
      await ctx.close();
    }
  });
}
