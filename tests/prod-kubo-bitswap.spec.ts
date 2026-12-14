import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';

// BUG-2 live proof (QA @b425b33 P0 #2: `served>0` still unproven): two
// browsers join via a LOCAL circuit relay (hermetic mesh), both loaded
// from the REAL Kubo gateway at /ipfs/<CID>/.
//
//  - Peer A loads normally: its Helia walk pulls the game DAG from the
//    Kubo gateway (seeded=1), then drops the HTTP broker post-walk.
//  - Peer B (fresh context/IDB) has every bare-CID gateway block fetch
//    route-aborted (`GET /ipfs/<cid>` with no trailing path — the
//    trustless-gateway broker's shape; the document `/ipfs/<CID>/` and
//    `/assets/...` requests pass through). B's ONLY possible block
//    source is therefore Bitswap from A over their relay connection.
//    (B never meets Kubo as a libp2p peer: explicit relay bootstrap
//    replaces the defaults, and the test relay serves no blocks.)
//
// Assert: B reaches seeded=1 (its walk completed from A alone) AND
// A's honest wire counter (p2p-status field 8) shows blocksServed>0.

const GATEWAY = 'http://127.0.0.1:8181';
let relay: TestRelay | null = null;
let cid = '';
let gatewayUp = false;

test.beforeAll(async () => {
  // Pin THIS build so the walk fetches the exact code under test.
  try {
    const out = execFileSync('bash', ['scripts/pin.sh', 'dist'], { encoding: 'utf8', timeout: 120_000 });
    cid = out.trim().split('\n').pop() ?? '';
  } catch { cid = ''; }
  if (cid) {
    try {
      const r = await fetch(`${GATEWAY}/ipfs/${cid}/`, { signal: AbortSignal.timeout(5_000) });
      gatewayUp = r.ok;
      await r.body?.cancel().catch(() => undefined);
    } catch { gatewayUp = false; }
  }
  relay = await startTestRelay(0);
});

test.afterAll(async () => { await relay?.stop(); });

const statusFields = async (p: import('@playwright/test').Page) =>
  (await p.getByTestId('p2p-status').innerText()).split(':');

async function join(p: import('@playwright/test').Page, name: string): Promise<string[]> {
  const pageErrors: string[] = [];
  p.on('pageerror', (e) => pageErrors.push(e.message));
  await p.goto(`${GATEWAY}/ipfs/${cid}/${bootstrapQuery(relay!.addr)}`);
  await p.getByPlaceholder('Tank Commander').fill(name);
  await p.getByRole('button', { name: 'Start Game' }).click();
  await expect(p.locator('canvas').first()).toBeVisible({ timeout: 60_000 });
  return pageErrors;
}

test('peer B adopts game blocks from peer A over Bitswap (A blocksServed>0, B seeded)', async ({ browser }) => {
  test.setTimeout(600_000);
  test.skip(!cid || !gatewayUp, `Kubo gateway/CID unavailable (cid=${cid || 'none'}, gatewayUp=${gatewayUp})`);

  // --- Peer A: normal gateway load, walk seeds from Kubo -------------
  const ctxA = await browser.newContext();
  const pageA = await ctxA.newPage();
  const errsA = await join(pageA, 'SeedAlpha');
  await expect.poll(async () => (await statusFields(pageA))[7] === '1',
    { timeout: 180_000, message: 'A never seeded (p2p-status seeded flag stayed 0)' }).toBe(true);
  const aFetched = Number((await statusFields(pageA))[9]);
  expect(aFetched, 'A should have fetched the DAG from the gateway').toBeGreaterThan(0);

  // --- Peer B: gateway block fetches aborted, Bitswap is the only way -
  const ctxB = await browser.newContext();
  let abortedBlocks = 0;
  let seenIpfs = 0;
  const sampleUrls: string[] = [];
  await ctxB.route(`${GATEWAY}/ipfs/**`, async (route) => {
    const u = new URL(route.request().url());
    seenIpfs += 1;
    if (sampleUrls.length < 6) sampleUrls.push(u.pathname);
    if (/^\/ipfs\/[^/]+$/.test(u.pathname)) { abortedBlocks += 1; await route.abort('failed'); return; }
    await route.continue();
  });
  const pageB = await ctxB.newPage();
  const walkLogsB: string[] = [];
  pageB.on('console', (m) => { if (m.text().includes('[ipfsSeed]')) walkLogsB.push(m.text().slice(0, 160)); });
  const errsB = await join(pageB, 'SeedBravo');

  // B must mesh with A (Bitswap runs over the relayed connection)...
  await expect(pageB.getByTestId('remote-count')).toHaveText('1', { timeout: 120_000 });
  // ...and complete its DAG walk to seeded=1 with the gateway cut off.
  await expect.poll(async () => (await statusFields(pageB))[7] === '1',
    { timeout: 300_000, message: `B never seeded from A alone (aborted: ${abortedBlocks}, seenIpfs: ${seenIpfs}, sample: ${sampleUrls.join(' | ')}, walk logs B: ${walkLogsB.slice(-6).join(' ; ')})` }).toBe(true);
  expect(abortedBlocks, 'B must actually have been cut off from gateway block fetches').toBeGreaterThan(0);

  // THE proof: A served blocks on the wire (honest _updateSentStats tap).
  await expect.poll(async () => Number((await statusFields(pageA))[8]) > 0,
    { timeout: 120_000, message: 'A blocksServed stayed 0 — no Bitswap serves observed' }).toBe(true);

  expect(errsA, errsA.join('\n')).toEqual([]);
  expect(errsB, errsB.join('\n')).toEqual([]);
  await ctxA.close().catch(() => undefined);
  await ctxB.close().catch(() => undefined);
});
