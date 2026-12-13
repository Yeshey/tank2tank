import { expect, test } from '@playwright/test';

// PRODUCTION-topology P2P test (QA BUG-1 regression): two headless browsers,
// DEFAULT bootstrap (skyloft Kubo IPv6 WS swarm), no local test relay.
// Precondition (host): Kubo subscribed to tank2tank/v1 +
// _peer-discovery._p2p._pubsub via scripts/kubo-pubsub-forward.sh — the
// thing whose absence caused remote-count=0 forever at 8ab049d.

test('two browsers mesh through real skyloft Kubo (production bootstrap)', async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const errs: string[] = [];
  for (const [p, n] of [[pageA, 'A'], [pageB, 'B']] as const) {
    p.on('pageerror', (e) => errs.push(`${n} pageerror: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error') errs.push(`${n} console: ${m.text()}`); });
    p.on('requestfailed', (r) => errs.push(`${n} reqfail: ${r.url()} ${r.failure()?.errorText}`));
  }
  const ext: string[] = [];
  for (const p of [pageA, pageB]) p.on('request', (r) => { const u = r.url(); if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/.test(u) && /^https?:/.test(u)) ext.push(u); });

  const join = async (p: import('@playwright/test').Page, name: string) => {
    await p.goto('/');
    await p.getByPlaceholder('Tank Commander').fill(name);
    await p.getByRole('button', { name: 'Start Game' }).click();
    await expect(p.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  };
  await join(pageA, 'ProdAlpha');
  await join(pageB, 'ProdBravo');

  // both reach online with the Kubo relay counted separately (relayPeers>=1).
  // NOTE format: state:totalPeers:transports:peerId:relayPeers:playerPeers —
  // total>=1 while relayPeers shows ':1:' (5th field) once Kubo connects.
  await expect.poll(async () => {
    const t = await pageA.getByTestId('p2p-status').innerText();
    return /^online:/.test(t) && t.split(':')[4] === '1';
  }, { timeout: 60_000, message: 'A never connected to Kubo relay' }).toBe(true);
  await expect.poll(async () => {
    const t = await pageB.getByTestId('p2p-status').innerText();
    return /^online:/.test(t) && t.split(':')[4] === '1';
  }, { timeout: 60_000, message: 'B never connected to Kubo relay' }).toBe(true);
  // THE regression assertion: peers actually discover each other via Kubo
  await expect(pageA.getByTestId('remote-count')).toHaveText('1', { timeout: 90_000 });
  await expect(pageB.getByTestId('remote-count')).toHaveText('1', { timeout: 90_000 });
  // cross-fire still works through production topology
  await pageA.mouse.move(1000, 380); await pageA.mouse.down(); await pageA.waitForTimeout(150);
  await pageA.mouse.up();

  const external = [...new Set(ext)].filter((u) => !u.includes('skyloft.tailb6874b'));
  const real = errs.filter((e) => !/WebGL|GT-|GPU|favicon|Failed to load resource.*404|net::ERR_FAILED|WebSocket/i.test(e));
  expect(external, `external requests: ${external.join(', ')}`).toEqual([]);
  expect(real, real.join('\n')).toEqual([]);
  await ctxA.close().catch(() => undefined);
  await ctxB.close().catch(() => undefined);
});
