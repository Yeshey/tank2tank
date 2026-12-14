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

async function join(page: import('@playwright/test').Page, name: string, trace?: string[]) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    // #29953644: keep upgrade-dial breadcrumbs for the trace loops
    // (same lesson as prod-kubo-bitswap.spec: filter at the listener
    // or the tail window is evicted by unrelated console spam).
    // #29953645 (BUG-26): bootstrap-dial failures captured too — a
    // peer stuck connecting:0 with zero bootstrap lines in the
    // trace was unclassifiable (the failure lived in status.error/
    // HUD only); now the trace shows the actual dial errors.
    if (trace && (m.text().includes('[netClient] upgrade') || m.text().includes('[netClient] bootstrap dial'))) trace.push(m.text().slice(0, 200));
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
  // #29953644: mesh poll is also 120s (load-starved graft) +
  // drive/fire phases — global budget covers mesh+upgrade+slack.
  test.setTimeout(420_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const traceA: string[] = [];
  const traceB: string[] = [];
  const errorsA = await join(pageA, 'Alpha', traceA);
  const errorsB = await join(pageB, 'Bravo', traceB);
  // Manual trace poll (#29953644, pattern from prod-kubo-bitswap.spec):
  // expect.poll's `message` must be static in this Playwright version
  // and its failure shows only the locator — useless for classifying
  // mesh-vs-upgrade stalls. Snapshot both peers' p2p-status +
  // remote-count + upgrade logs every 10s; embed in the thrown error.
  const snapshot = async () => {
    const grab = async (p: import('@playwright/test').Page) => ({
      status: await p.getByTestId('p2p-status').innerText().catch(() => '?'),
      remote: await p.getByTestId('remote-count').innerText().catch(() => '?'),
    });
    const [a, b] = await Promise.all([grab(pageA), grab(pageB)]);
    return `A[${a.status} remote=${a.remote}] B[${b.status} remote=${b.remote}] upgradeA=${traceA.slice(-3).join(' | ')} upgradeB=${traceB.slice(-3).join(' | ')}`;
  };
  const pollUntil = async (label: string, timeoutMs: number, ok: () => Promise<boolean>) => {
    const deadline = Date.now() + timeoutMs;
    let last = '';
    while (Date.now() < deadline) {
      try { if (await ok()) return; } catch { /* page mid-nav; keep polling */ }
      last = await snapshot().catch(() => '(snapshot failed)');
      await new Promise((r) => setTimeout(r, 10_000));
    }
    throw new Error(`${label} — timed out after ${timeoutMs}ms. Last trace: ${last}`);
  };

  // both peers should reach ONLINE with at least the relay connected.
  // #29953645 (QA BUG-26): was a bare 60s toContainText with no
  // trace — a connecting:0 stall failed with zero diagnostics.
  // Manual trace poll (same pattern as below): 120s budget (bootstrap
  // dial signal is 30s; two settled-failed rounds + retry fit), err
  // embeds both peers' p2p-status + bootstrap/upgrade log tails.
  await pollUntil('both peers online (relay connected)', 120_000, async () => {
    const [ta, tb] = await Promise.all([
      pageA.getByTestId('p2p-status').innerText(),
      pageB.getByTestId('p2p-status').innerText(),
    ]);
    return ta.startsWith('online') && tb.startsWith('online');
  });
  await expect(pageA.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(pageB.locator('canvas').first()).toBeVisible({ timeout: 30_000 });

  // each should see the other as a remote tank within a generous window
  // #29953644 widened 60s→120s: trace run at host load 12+ showed
  // both peers relay-connected (A even pinging its upgrade dial at
  // B) with remote-count stuck 0 — mesh/state starved past 60s.
  // Timeout stays strict; the trace classifies mesh vs upgrade.
  await pollUntil('remote-count=1 both ways', 120_000, async () => {
    const [ra, rb] = await Promise.all([
      pageA.getByTestId('remote-count').innerText(),
      pageB.getByTestId('remote-count').innerText(),
    ]);
    return ra === '1' && rb === '1';
  });

  // QA BUG-28 (#29953652): pill/roster agreement under load. The
  // roster (remote-count) is proven 1 above; the hidden `p2p-status`
  // player field (:5) and the visible pill must agree — QA @7138a09
  // shipped a build where the pill sat at CONNECTING/0 players/0
  // relay in the same frame the scoreboard listed both tanks.
  // `playerPeerIds` union (roster floor) fixes the derivation; this
  // pins the observable contract: playerPeers >= remote-count
  // whenever the roster is live. (Configured topologies: 2 browser
  // peers + relay, so remote-count=1.)
  await pollUntil('pill player count disagrees with roster (BUG-28)', 60_000, async () => {
    const [ta, tb, ra, rb] = await Promise.all([
      pageA.getByTestId('p2p-status').innerText(),
      pageB.getByTestId('p2p-status').innerText(),
      pageA.getByTestId('remote-count').innerText(),
      pageB.getByTestId('remote-count').innerText(),
    ]);
    const pa = Number(ta.split(':')[5]);
    const pb = Number(tb.split(':')[5]);
    return Number.isFinite(pa) && Number.isFinite(pb) && pa >= Number(ra) && pb >= Number(rb);
  });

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
  await pollUntil('neither peer upgraded to direct webrtc transport', 120_000, async () => {
    const [ta, tb] = await Promise.all([
      pageA.getByTestId('p2p-status').innerText(),
      pageB.getByTestId('p2p-status').innerText(),
    ]);
    return ta.split(':')[2]?.includes('webrtc') || tb.split(':')[2]?.includes('webrtc');
  });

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
