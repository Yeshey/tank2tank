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
  await expect(pageA.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(pageB.locator('canvas').first()).toBeVisible({ timeout: 30_000 });

  // each should see the other as a remote tank within a generous window
  await expect(pageA.getByTestId('remote-count')).toHaveText('1', { timeout: 60_000 });
  await expect(pageB.getByTestId('remote-count')).toHaveText('1', { timeout: 60_000 });

  // drive A forward a little; B must keep receiving state (still 1 remote)
  await pageA.keyboard.down('w');
  await pageA.waitForTimeout(1500);
  await pageA.keyboard.up('w');
  await expect(pageB.getByTestId('remote-count')).toHaveText('1', { timeout: 10_000 });

  // fire from A; a shell should exist on A's sim. Shells can live <0.5s in
  // headless software-WebGL, so poll with a MutationObserver instead of
  // toHaveText polling (which misses short-lived shells ~intermittently).
  await pageA.mouse.move(1000, 380);
  await pageA.waitForTimeout(400);
  const sawShell = pageA.evaluate(() => new Promise<boolean>((resolve) => {
    const el = document.querySelector('[data-testid="shell-count"]');
    if (!el) return resolve(false);
    if (el.textContent !== '0') return resolve(true);
    const obs = new MutationObserver(() => {
      if (el.textContent !== '0') { obs.disconnect(); resolve(true); }
    });
    obs.observe(el, { childList: true, characterData: true, subtree: true });
    // BUG-10: 10s was flaky under software-WebGL load (scene still
    // streaming maze chunks); allow 30s for the shell to be observed.
    setTimeout(() => { obs.disconnect(); resolve(el.textContent !== '0'); }, 30_000);
  }));
  await pageA.mouse.down();
  await pageA.waitForTimeout(120);
  await pageA.mouse.up();
  await expect(sawShell).resolves.toBe(true);

  // P0-3: peers must upgrade beyond the relay to a DIRECT browser<->
  // browser WebRTC DataChannel (relay only signals the handshake).
  // p2p-status format: state:peers:transports:peerId:relay:players:topic
  // (assert at-least-one-page: the dialer's outbound conn is labelled
  // /webrtc; the listener side may keep its circuit-relay conn label.)
  await expect.poll(async () => {
    const [ta, tb] = await Promise.all([
      pageA.getByTestId('p2p-status').innerText(),
      pageB.getByTestId('p2p-status').innerText(),
    ]);
    return ta.split(':')[2]?.includes('webrtc') || tb.split(':')[2]?.includes('webrtc');
  }, { timeout: 120_000, message: 'neither peer upgraded to direct webrtc transport' }).toBe(true);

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
