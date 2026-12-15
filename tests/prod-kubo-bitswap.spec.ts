import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { bootstrapQuery, startTestRelay, type TestRelay } from './relay';
import { bitswapAbortStalled, normalizeKuboGateway, prodMeshNames, rosterContainsNames } from '../src/lib/bitswapProbe';
import type { Page } from '@playwright/test';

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
//
// Diagnostics: expect.poll's `message` option is a STATIC string in
// this Playwright version (a function message is echoed back verbatim
// as the error — proven #29953643 run 2). So the waits below are
// manual trace loops: every 10s they snapshot BOTH peers' p2p-status
// + the tail of both console logs into a trace array, and the final
// failure (if any) embeds the last snapshots. That distinguishes
// relay-dial failure / mesh delay / walk stall / CPU starvation
// without burning a run per hypothesis.

// QA @002970d residual nit: gateway const had no env override (forced
// :8181 even when testing the :8452 HTTPS gateway / an alternate Kubo
// port). Default unchanged; TANK2TANK_KUBO_GATEWAY overrides (normalised
// by the pure helper in src/lib/bitswapProbe.ts, unit-tested).
const GATEWAY = normalizeKuboGateway(process.env.TANK2TANK_KUBO_GATEWAY);
// QA P0 #1 (continued): a pin/gateway failure must be a FAILURE, not a
// silent skip, when the operator explicitly demands the live proof
// (TANK2TANK_REQUIRE_KUBO=1, e.g. CI/QA runs of this spec).
const REQUIRE_KUBO = process.env.TANK2TANK_REQUIRE_KUBO === '1';
// QA BUG-2 @002970d detail (fail-fast semantics + window live in
// src/lib/bitswapProbe.ts, unit-tested there): the B-seeded poll below
// aborts early when bitswapAbortStalled() fires.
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
  // Fail fast with a clear message if the bound addr is unusable — a
  // bogus relay addr otherwise surfaces 5 minutes later as a bare
  // remote-count timeout (#29953643 run 1: B stuck CONNECTING·0 relay).
  if (!/^\/ip4\/127\.0\.0\.1\/tcp\/\d+\/ws\/p2p\/[^/]+$/.test(relay.addr)) {
    throw new Error(`test relay addr malformed: '${relay.addr}'`);
  }
});

test.afterAll(async () => { await relay?.stop(); });

const fields = (s: string) => s.split(':');
const statusOf = async (p: Page) => p.getByTestId('p2p-status').innerText().catch(() => '?');

/** Manual poll with a diagnostic trace. Returns true when predicate
 *  holds; on timeout throws with the last trace snapshots embedded.
 *  `failFast`, when given, is checked each tick: returning a reason
 *  string aborts immediately with that reason + trace (used for the
 *  BUG-2 gateway-cut-never-engaged classification — see above). */
async function waitFor(
  label: string,
  predicate: () => Promise<boolean>,
  trace: () => Promise<string>,
  timeoutMs: number,
  failFast?: () => Promise<string | null>,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = '(no snapshot yet)';
  while (Date.now() < deadline) {
    if (await predicate().catch(() => false)) return;
    last = await trace().catch(() => '(trace failed)');
    const reason = failFast ? await failFast().catch(() => null) : null;
    if (reason) throw new Error(`${label} — FAIL-FAST: ${reason}. Last trace: ${last}`);
    await new Promise((r) => setTimeout(r, 10_000));
  }
  if (await predicate().catch(() => false)) return;
  throw new Error(`${label} — timed out after ${timeoutMs}ms. Last trace: ${last}`);
}

async function join(p: Page, name: string): Promise<string[]> {
  const pageErrors: string[] = [];
  p.on('pageerror', (e) => pageErrors.push(`${e.message} :: ${(e.stack ?? '').split(String.fromCharCode(10))[1]?.trim().slice(0,200) ?? ''}`));
  await p.goto(`${GATEWAY}/ipfs/${cid}/${bootstrapQuery(relay!.addr)}`);
  await p.getByPlaceholder('Tank Commander').fill(name);
  await p.getByRole('button', { name: 'Start Game' }).click();
  await expect(p.locator('canvas').first()).toBeVisible({ timeout: 60_000 });
  return pageErrors;
}

// BUG-QA243-3 (#29953717): namespaced callsigns + roster-membership
// mesh assert (was: fixed 'SeedAlpha'/'SeedBravo' + remote-count==='1'
// — the QA @243d33e parallel-slot pollution shape; see prod-kubo.spec
// header). This spec's bootstrap is the LOCAL hermetic relay, so the
// relay never forwards foreign tenants — but B runs from the Kubo
// GATEWAY origin and its dynamic ./bootstrap.json merge can still
// learn gateway peers, and fixed names collide across parallel bitswap
// slots exactly as in prod-kubo. Membership is the honest invariant.
const runTag = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36)}`;

test('peer B adopts game blocks from peer A over Bitswap (A blocksServed>0, B seeded)', async ({ browser }) => {
  test.setTimeout(900_000);
  if ((!cid || !gatewayUp) && REQUIRE_KUBO) {
    throw new Error(`TANK2TANK_REQUIRE_KUBO=1 but Kubo gateway/CID unavailable (cid=${cid || 'none'}, gateway=${GATEWAY}, gatewayUp=${gatewayUp}) — failing instead of skipping the BUG-2 proof`);
  }
  test.skip(!cid || !gatewayUp, `Kubo gateway/CID unavailable (cid=${cid || 'none'}, gateway=${GATEWAY}, gatewayUp=${gatewayUp})`);

  // Live log capture for BOTH peers (all console, capped in trace).
  const logsA: string[] = [];
  const logsB: string[] = [];
  const tail = (arr: string[], n = 6) => arr.slice(-n).join(' ; ') || '(none)';

  // --- Peer A: normal gateway load, walk seeds from Kubo -------------
  const ctxA = await browser.newContext();
  const pageA = await ctxA.newPage();
  pageA.on('console', (m) => { const t = m.text(); if (t.includes('[ipfsSeed]') || m.type() === 'error') logsA.push(`[${m.type()}] ${t.slice(0, 180)}`); });
  const names = prodMeshNames(runTag());
  const errsA = await join(pageA, names.a);
  await waitFor('A never seeded (p2p-status seeded flag stayed 0)',
    async () => fields(await statusOf(pageA))[7] === '1',
    async () => `A=${await statusOf(pageA)} logsA: ${tail(logsA)}`, 180_000);
  // A must hold a live relay connection before B joins — otherwise B
  // has nobody to adopt blocks from. fields: state:peers:transports:peerId:relay:players:topic:seeded:served:fetched…
  await waitFor('A never connected to the test relay',
    async () => Number(fields(await statusOf(pageA))[4]) >= 1,
    async () => `A=${await statusOf(pageA)} logsA: ${tail(logsA)}`, 60_000);
  const aFetched = Number(fields(await statusOf(pageA))[9]);
  expect(aFetched, 'A should have fetched the DAG from the gateway').toBeGreaterThan(0);

  // --- Peer B: gateway block fetches aborted, Bitswap is the only way -
  const ctxB = await browser.newContext();
  let abortedBlocks = 0;
  let seenIpfs = 0;
  const sampleUrls: string[] = [];
  await ctxB.route(`${GATEWAY}/ipfs/**`, async (route) => {
    const u = new URL(route.request().url());
    seenIpfs += 1;
    if (sampleUrls.length < 8) sampleUrls.push(u.pathname);
    if (/^\/ipfs\/[^/]+$/.test(u.pathname)) { abortedBlocks += 1; await route.abort('failed'); return; }
    await route.continue();
  });
  const pageB = await ctxB.newPage();
  pageB.on('console', (m) => { const t = m.text(); if (t.includes('[ipfsSeed]') || m.type() === 'error') logsB.push(`[${m.type()}] ${t.slice(0, 180)}`); });
  const bJoinedAt = Date.now();
  const errsB = await join(pageB, names.b);
  const bothTrace = async () =>
    `t+${Math.round((Date.now() - bJoinedAt) / 1000)}s B=${await statusOf(pageB)} | A=${await statusOf(pageA)} | Bremote=${await pageB.getByTestId('remote-count').innerText().catch(() => '?')} | aborted=${abortedBlocks} seen=${seenIpfs} sample=${sampleUrls.join(',')} | logsB(${logsB.length}): ${tail(logsB, 10)} | logsA(${logsA.length}): ${tail(logsA, 6)}`;

  // B must mesh with A (Bitswap runs over the relayed connection)...
  // BUG-QA243-3: roster MEMBERSHIP of A's namespaced callsign, not
  // remote-count==='1' (foreign tenants / stale rows inflate size).
  await waitFor(`B never rostered A (${names.a})`,
    async () => rosterContainsNames(await pageB.getByTestId('scoreboard').innerText().catch(() => ''), [names.a]) === 1,
    bothTrace, 180_000);
  // ...and complete its DAG walk to seeded=1 with the gateway cut off.
  // Fail-fast (QA @002970d): if the abort route never engaged 120s after
  // B joined, B is not actually cut off from the gateway and this run
  // can prove nothing either way — say so now, with the trace, instead
  // of reporting a bare 300s timeout.
  await waitFor('B never seeded from A alone',
    async () => fields(await statusOf(pageB))[7] === '1',
    bothTrace, 300_000,
    async () => bitswapAbortStalled(Date.now() - bJoinedAt, abortedBlocks)
      ? `gateway-cut never engaged: abortedBlocks=0 after ${Math.round((Date.now() - bJoinedAt) / 1000)}s (seenIpfs=${seenIpfs}) — B's bare-CID fetches bypassed the abort route, so seeded=0 would prove nothing; instrument the want/send path instead of waiting 300s`
      : null);
  expect(abortedBlocks, 'B must actually have been cut off from gateway block fetches').toBeGreaterThan(0);

  // THE proof: A served blocks on the wire (honest _updateSentStats tap).
  await waitFor('A blocksServed stayed 0 — no Bitswap serves observed',
    async () => Number(fields(await statusOf(pageA))[8]) > 0,
    bothTrace, 120_000);

  try {
    expect(errsA, errsA.join('\n')).toEqual([]);
    expect(errsB, errsB.join('\n')).toEqual([]);
  } finally {
    await ctxA.close().catch(() => undefined);
    await ctxB.close().catch(() => undefined);
  }
});
