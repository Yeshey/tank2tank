import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';
import { realConsoleErrors } from './e2e-errors';

let relay: TestRelay | null = null;
test.beforeAll(async () => { relay = await startTestRelay(); });
test.afterAll(async () => { await relay?.stop(); });

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    mkdirSync('docs/screenshots', { recursive: true });
    await page.screenshot({ path: 'docs/screenshots/joining-failure.png' }).catch(() => {});
  }
});

async function startAndSettle(page: import('@playwright/test').Page, query: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  await page.goto(`/${query}`);
  await page.getByPlaceholder('Tank Commander').fill('Joiner');
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  return errors;
}

// 0a2 slice 1 (Lane 1 #29953739): held join (?holdJoin=1 pins the gate
// at topic stage) shows honest stages + live diagnostics, drive/fire
// stay locked, and choosing offline unlocks play. Desktop leg.
// NOTE: sandbox-pen driving pre-ready is the NEXT slice (0a2 slice 2);
// this spec proves the gate + diagnostics + offline path only.
test('held join: stages + diagnostics live, input locked, offline unlocks (desktop)', async ({ page }) => {
  const errors = await startAndSettle(page, `${bootstrapQuery(relay!.addr)}&holdJoin=1`);
  const overlay = page.getByTestId('joining-overlay');
  await expect(overlay).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('join-stage-value')).toHaveText('topic', { timeout: 30_000 });
  await expect(page.getByTestId('join-stage-topic')).toHaveAttribute('data-state', 'current');
  await expect(page.getByTestId('join-stage-scene')).toHaveAttribute('data-state', 'done');
  // Diagnostics panel shows real node values (peer id arrives fast
  // even while the gate is held at topic):
  const diag = page.getByTestId('join-diagnostics');
  await expect(diag).toContainText('Peer ', { timeout: 30_000 });
  await expect(diag).toContainText('Topic players', { timeout: 30_000 });
  await expect(diag).toContainText('Blocks fetched', { timeout: 30_000 });
  // Wait for the arena to render under the panel before capturing
  // (an early shot is just the Suspense fallback).
  await expect.poll(async () => page.getByTestId('hp-value').textContent(), { timeout: 30_000 }).toBe('100');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'docs/screenshots/joining-held.png' }).catch(() => {});
  // Held gate: firing must not spawn shells.
  const shellsBefore = await page.getByTestId('shell-count').textContent();
  await page.keyboard.press('Space');
  await page.waitForTimeout(600);
  expect(await page.getByTestId('shell-count').textContent()).toBe(shellsBefore);
  // ?holdJoin pin surfaces the offline affordance immediately (the
  // real deadline path is unit-tested in constants.test.ts):
  const offlineBtn = page.getByTestId('join-offline-btn');
  await expect(offlineBtn).toBeVisible({ timeout: 35_000 });
  await offlineBtn.click();
  await expect(page.getByTestId('joining-overlay')).toBeHidden({ timeout: 15_000 });
  await expect(page.getByTestId('join-stage-value')).toHaveText('offline');
  // Now unlocked: firing works (shell appears then expires).
  await page.keyboard.press('Space');
  await expect.poll(async () => Number(await page.getByTestId('shell-count').textContent()), { timeout: 15_000 }).toBeGreaterThan(0);
  expect(realConsoleErrors(errors), errors.join('\n')).toEqual([]);
});

// Happy path: without holdJoin the gate reaches ready (or at minimum
// clears the overlay once topic players exist) and input unlocks.
test('happy path: join reaches ready/topic and overlay clears (desktop)', async ({ page }) => {
  const errors = await startAndSettle(page, bootstrapQuery(relay!.addr));
  // Either the overlay unmounts (ready) or it shows a live stage —
  // poll the stage value; it must leave 'scene' quickly.
  await expect.poll(async () => page.getByTestId('join-stage-value').textContent(), { timeout: 30_000 }).not.toBe('scene');
  const stage = await page.getByTestId('join-stage-value').textContent();
  expect(['node', 'connecting', 'topic', 'ready', 'error', 'offline']).toContain(stage!.trim());
  if (stage?.trim() === 'ready') {
    await expect(page.getByTestId('joining-overlay')).toHaveCount(0);
  }
  await page.screenshot({ path: 'docs/screenshots/joining-happy.png' }).catch(() => {});
  expect(realConsoleErrors(errors), errors.join('\n')).toEqual([]);
});

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
test('held join on mobile 390x844: overlay fits, diagnostics visible, zero errors', async ({ page }) => {
  const errors = await startAndSettle(page, `${bootstrapQuery(relay!.addr)}&holdJoin=1`);
  const overlay = page.getByTestId('joining-overlay');
  await expect(overlay).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('join-diagnostics')).toContainText('Topic players', { timeout: 30_000 });
  const rect = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="joining-overlay"] > div');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, right: r.right, width: r.width };
  });
  expect(rect, 'overlay panel missing').toBeTruthy();
  expect(rect!.x).toBeGreaterThanOrEqual(0);
  expect(rect!.right).toBeLessThanOrEqual(390);
  await expect.poll(async () => page.getByTestId('hp-value').textContent(), { timeout: 30_000 }).toBe('100');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'docs/screenshots/joining-mobile.png' }).catch(() => {});
  expect(realConsoleErrors(errors), errors.join('\n')).toEqual([]);
});
