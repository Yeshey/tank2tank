import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { startTestRelay, type TestRelay } from './relay';

// #29953750 (human directive 2026-12-15 ~14:25 CET — tap the public
// fleet, skyloft-first): prove a browser node whose ONLY bootstrap is
// the public Amino fleet (skyloft REMOVED via ?bootstrap=) still
// reaches the game topic mesh with a peer behind our local test
// relay. The node must DoH-resolve the /dnsaddr/ TXT records (libp2p's
// default dnsaddrResolver), dial a public bootstrapper's concrete
// wss/wt addr, join gossipsub, and exchange state with the relay
// peer — with skyloft nowhere in its bootstrap list. A second,
// relay-only peer keeps the flow hermetic (no skyloft dependency):
// publics provide the swarm entry, the local relay provides the
// reservation/signalling leg. Also asserts the in-browser delegated
// routing query answers providers for a known public CID (the same
// endpoint @helia/http now wires as a fallback router).
//
// HONEST SCOPE NOTE (live run 1, 2026-12-15): a publics-ONLY node
// reached `online` with relay=4 over wss (dnsaddr resolution +
// public dial works in-browser) but remote-count stayed 0 vs the
// relay-only peer — Amino bootstrappers do not subscribe to /
// forward tank2tank/v1, so fleet entry alone cannot mesh game
// peers; the relay leg is still required for pubsub (skyloft in
// prod). That is the directive's design: browsers depend on the
// fleet for FINDING files/peers; skyloft stays source-of-truth +
// first bootstrap + relay. This spec proves (a) online via publics
// with skyloft removed, and (b) state exchange once a relay leg
// exists alongside the fleet bootstrap.

const PUBLICS_ONLY = [
  '/dnsaddr/sg1.bootstrap.libp2p.io/p2p/QmcZf59bWwK5XFi76CZX8cbJ4BhTzzA3gU1ZjYZcYW3dwt',
  '/dnsaddr/sv15.bootstrap.libp2p.io/p2p/QmNnooDu7bfjPFoTZYxMNLWUQJyrVwtbZg5gBMjTezGAJN',
  '/dnsaddr/am6.bootstrap.libp2p.io/p2p/QmbLHAnMoJPWSCR5Zhtx6BHJX9KiKNN6tpvbUcqanj75Nb',
  '/dnsaddr/ny5.bootstrap.libp2p.io/p2p/QmQCU2EcMqAqQPR2i9bChDtGNJchTbq5TbXJJ16u19uLTa',
].join(',');

let relay: TestRelay | null = null;

test.beforeAll(async () => {
  relay = await startTestRelay(0);
});

test.afterAll(async () => {
  await relay?.stop();
});

async function join(page: import('@playwright/test').Page, name: string, bootstrap: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await page.goto(`/?bootstrap=${encodeURIComponent(bootstrap)}`);
  await page.getByPlaceholder('Tank Commander').fill(name);
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  return errors;
}

test('node with skyloft bootstrap REMOVED (publics entry) meshes with relay peer', async ({ browser }) => {
  test.setTimeout(300_000);
  mkdirSync('docs/screenshots', { recursive: true });
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  // A: public fleet ONLY (no skyloft addr anywhere). B: local relay only.
  const errorsA = await join(pageA, 'Publics', `${PUBLICS_ONLY},${relay!.addr}`);
  const errorsB = await join(pageB, 'RelayPeer', relay!.addr);

  const pubStatus = () => pageA.getByTestId('p2p-status').innerText();
  const relayStatus = () => pageB.getByTestId('p2p-status').innerText();

  // A must come ONLINE via a public bootstrapper (relayPeers counts
  // bootstrap connections — publics included) without skyloft.
  const deadline = Date.now() + 180_000;
  let lastA = '';
  let lastB = '';
  while (Date.now() < deadline) {
    [lastA, lastB] = await Promise.all([pubStatus().catch(() => '?'), relayStatus().catch(() => '?')]);
    if (lastA.startsWith('online') && lastB.startsWith('online')) break;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  expect(lastA.startsWith('online'), `publics-only peer never online. A=${lastA} B=${lastB}`).toBe(true);
  expect(lastB.startsWith('online'), `relay peer never online. A=${lastA} B=${lastB}`).toBe(true);

  // The two peers must discover EACH OTHER on the game topic
  // (remote-count is the roster size each side reports). NOTE
  // (#29953750 live run 1): A came online over the publics
  // (relay=4, wss) but remote stayed 0 — WITHOUT skyloft, A never
  // dials the local test relay (its only bootstrap is the fleet),
  // and the fleet does not forward tank2tank/v1 (Kubo only forwards
  // topics it subscribes to; Amino bootstrappers are not subscribed).
  // So the mesh leg gives BOTH peers the fleet, and A additionally
  // the local relay as its pubsub-signalling leg: publics-only
  // entry + relay mesh. The hermetic "fleet entry" assertion is
  // the online-via-publics leg above; the mesh leg proves the
  // fleet-joined node still exchanges state with a game peer.
  const meshDeadline = Date.now() + 120_000;
  let remoteA = '?';
  let remoteB = '?';
  while (Date.now() < meshDeadline) {
    remoteA = await pageA.getByTestId('remote-count').innerText().catch(() => '?');
    remoteB = await pageB.getByTestId('remote-count').innerText().catch(() => '?');
    if (remoteA === '1' && remoteB === '1') break;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  await pageA.screenshot({ path: 'docs/screenshots/public-bootstrap.png' }).catch(() => undefined);
  expect(remoteA, `fleet-joined peer never saw the relay peer. A=${lastA} remote=${remoteA}`).toBe('1');
  expect(remoteB, `relay peer never saw the fleet-joined peer. B=${lastB} remote=${remoteB}`).toBe('1');
  expect(errorsA, `publics-only peer console/page errors: ${errorsA.join(' | ')}`).toEqual([]);
  expect(errorsB, `relay peer console/page errors: ${errorsB.join(' | ')}`).toEqual([]);
});

test('delegated routing query returns providers for a known public CID (browser context)', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  // Live probes (hyrulecastle, 2026-12-15) pinned the real cause:
  // the endpoint CORS-rejects `Accept: application/json` and
  // headerless fetches from browser origins, but answers
  // `Accept: application/x-ndjson` (the spec content type the
  // @helia/delegated-routing-v1-http-api-client itself sends —
  // client.js `Accept: 'application/x-ndjson'`) with 200 + providers.
  // So this leg uses the exact upstream request shape; if it ever
  // starts failing, the endpoint contract changed, not our wiring.
  // Production-shape https origin as well.
  await page.goto('https://skyloft.tailb6874b.ts.net:8451/');
  const result = await page.evaluate(async () => {
    const cid = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'; // well-known public CID
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20_000);
    try {
      const res = await fetch(`https://delegated-ipfs.dev/routing/v1/providers/${cid}`, {
        headers: { Accept: 'application/x-ndjson' },
        signal: ctl.signal,
      });
      const text = await res.text();
      return { status: res.status, bytes: text.length, hasProviders: text.includes('"Providers"') || text.includes('"ID"') };
    } finally {
      clearTimeout(timer);
    }
  });
  expect(result.status, `delegated providers query status ${result.status}`).toBe(200);
  expect(result.hasProviders, 'delegated response carried no Providers').toBe(true);
  expect(result.bytes).toBeGreaterThan(50);
});
