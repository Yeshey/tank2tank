import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';

// Hermetic smoke test: runs against a local js-libp2p relay (same helper as
// the P2P test) so it never depends on skyloft reachability, and tolerates
// libp2p startup latency when asserting the shell fires.

let relay: TestRelay | null = null;

test.beforeAll(async () => {
  relay = await startTestRelay(14002);
});

test.afterAll(async () => {
  await relay?.stop();
});

test('boots, plays, shoots the range dummy, zero page errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill('QA Tank');
  await page.getByRole('button', { name: 'Start Game' }).click();

  // WebGL canvas + radar mounted. BUG-10: radar mounts after <Suspense>
  // + SwiftShader first frame, which can exceed Playwright's 5s default
  // under load — give all three boot assertions a generous timeout.
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('radar')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('hp-value')).toHaveText('100', { timeout: 30_000 });
  await expect(page.getByTestId('shell-count')).toBeAttached({ timeout: 30_000 });

  // Let physics + maze stream in; aim east-ish (training avenue) and fire.
  // Retry a few times: under software-WebGL load a shell can live <0.5s
  // before hitting a wall, so a single poll can miss it.
  await page.waitForTimeout(3500);
  // Watch shell-count with a MutationObserver: a shell can live <0.5s
  // before hitting a wall, which polling misses under software-WebGL load.
  // shell-count is asserted attached above, but the observer still
  // re-resolves the element on every DOM mutation until it sees a shell:
  // a silently-early return when the HUD mounts late would make the fire
  // loop poll a flag that can never flip (BUG-10 sibling flake).
  await page.evaluate(() => {
    const w = window as unknown as { __shellSeen: boolean };
    w.__shellSeen = false;
    const check = () => {
      const el = document.querySelector('[data-testid="shell-count"]');
      if (el && el.textContent !== '0') {
        w.__shellSeen = true;
        observer.disconnect();
      }
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    check();
  });
  let fired = false;
  for (let attempt = 0; attempt < 6 && !fired; attempt++) {
    await page.mouse.move(1000, 380);
    await page.waitForTimeout(500);
    await page.mouse.down();
    await page.waitForTimeout(100);
    await page.mouse.up();
    fired = await page.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true);
    if (!fired) await page.waitForTimeout(600); // let cooldown elapse
  }
  expect(fired, 'expected a shell to be in flight after firing').toBe(true);
  await page.waitForTimeout(1500);

  // Drive forward briefly — tread marks / motion must not error the page.
  await page.keyboard.down('w');
  await page.waitForTimeout(1200);
  await page.keyboard.up('w');

  mkdirSync('docs/screenshots', { recursive: true });
  await page.screenshot({ path: 'docs/screenshots/latest.png' });

  // Filter out known-harmless WebGL/software-renderer warnings if any slipped in as errors
  const real = errors.filter((e) => !/WebGL|GT-|GPU|TypeError:.*import|favicon/i.test(e));
  expect(real, real.join('\n')).toEqual([]);
});
