import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';

// Two-headless-browser P2P test: both pages load the game, join the same
// libp2p network through a local circuit-relay (scripts/test-relay.mjs,
// standing in for skyloft's Kubo relay), and must discover each other,
// publish positions, and cross-fire.

let relay: TestRelay | null = null;

test.beforeAll(async () => {
  relay = await startTestRelay(14001);
});

test.afterAll(async () => {
  await relay?.stop();
});

async function join(page: import('@playwright/test').Page, name: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await page.goto(`/${bootstrapQuery(relay!.addr)}`);
  await page.getByPlaceholder('Tank Commander').fill(name);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  return errors;
}

test('two browsers discover each other over libp2p and exchange state', async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const errorsA = await join(pageA, 'Alpha');
  const errorsB = await join(pageB, 'Bravo');

  // both peers should reach ONLINE with at least the relay connected
  await expect(pageA.getByTestId('p2p-status')).toContainText('online', { timeout: 60_000 });
  await expect(pageB.getByTestId('p2p-status')).toContainText('online', { timeout: 60_000 });

  // each should see the other as a remote tank within a generous window
  await expect(pageA.getByTestId('remote-count')).toHaveText('1', { timeout: 60_000 });
  await expect(pageB.getByTestId('remote-count')).toHaveText('1', { timeout: 60_000 });

  // drive A forward a little; B must keep receiving state (still 1 remote)
  await pageA.keyboard.down('w');
  await pageA.waitForTimeout(1500);
  await pageA.keyboard.up('w');
  await expect(pageB.getByTestId('remote-count')).toHaveText('1', { timeout: 10_000 });

  // fire from A; a shell should exist on A's sim
  await pageA.mouse.move(1000, 380);
  await pageA.waitForTimeout(400);
  await pageA.mouse.down();
  await pageA.waitForTimeout(120);
  await pageA.mouse.up();
  await expect(pageA.getByTestId('shell-count')).not.toHaveText('0', { timeout: 10_000 });

  mkdirSync('docs/screenshots', { recursive: true });
  await pageA.screenshot({ path: 'docs/screenshots/p2p-a.png' });
  await pageB.screenshot({ path: 'docs/screenshots/p2p-b.png' });

  const realA = errorsA.filter((e) => !/WebGL|GT-|GPU|favicon/i.test(e));
  const realB = errorsB.filter((e) => !/WebGL|GT-|GPU|favicon/i.test(e));
  expect(realA, realA.join('\n')).toEqual([]);
  expect(realB, realB.join('\n')).toEqual([]);

  // hygiene: close contexts so a later test never captures this test's pages
  await ctxA.close().catch(() => undefined);
  await ctxB.close().catch(() => undefined);
});
