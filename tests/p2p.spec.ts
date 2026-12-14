import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';

// Two-headless-browser P2P test: both pages load the game, join the same
// libp2p network through a local circuit-relay (scripts/test-relay.mjs,
// standing in for skyloft's Kubo relay), and must discover each other,
// publish positions, and cross-fire.

let relay: TestRelay | null = null;

test.beforeAll(async () => {
  relay = await startTestRelay(0); // BUG-16: OS-assigned port, never collide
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
  // QA @eaf3173 (BUG-12): the direct-webrtc poll below wants 120s but
  // the global per-test timeout was also 120s — the poll was capped
  // by the test timeout before expiring, masking a slow-but-alive
  // handshake. Give the whole test 300s; the poll stays 120s.
  test.setTimeout(300_000);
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
  // headless software-WebGL, so watch shell-count with a MutationObserver
  // (same pattern as smoke.spec) instead of toHaveText polling. A SINGLE
  // click is not enough under load: the click can land while the turret
  // is still slewing to the aim point / scene streaming, or during the
  // 0.38s cooldown after driving — observed live 2026-12-15 (#29953635):
  // the mesh formed (remote-count=1 both ways) but one click never
  // produced an observed shell in 30s. Retry the click (cooldown-paced)
  // until the observer sees a shell, like smoke's fire loop.
  await pageA.evaluate(() => {
    const w = window as unknown as { __shellSeen: boolean };
    w.__shellSeen = false;
    const check = () => {
      const el = document.querySelector('[data-testid="shell-count"]');
      if (el && el.textContent !== '0') { w.__shellSeen = true; observer.disconnect(); }
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    check();
  });
  let fired = false;
  for (let attempt = 0; attempt < 6 && !fired; attempt++) {
    await pageA.mouse.move(1000, 380);
    await pageA.waitForTimeout(400);
    await pageA.mouse.down();
    await pageA.waitForTimeout(120);
    await pageA.mouse.up();
    fired = await pageA.evaluate(() => (window as unknown as { __shellSeen?: boolean }).__shellSeen === true).catch(() => false);
    if (!fired) await pageA.waitForTimeout(600); // let cooldown elapse
  }
  expect(fired, 'expected a shell to be in flight after firing').toBe(true);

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
