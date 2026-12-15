import { expect, test } from '@playwright/test';
import { gap1VerdictPaired, hasDirectWebrtcTransport, nonFleetExternalRequests, p2pStatusRelayPeersAtLeastOne, prodMeshNames, prodRunName, realE2eErrors, rosterContainsNames } from '../src/lib/bitswapProbe';

// BUG-QA686-2 (#29953714): parallel QA/builder slots announce into
// the SHARED skyloft Kubo pubsub forwarder, so each slot's roster
// legitimately grows past its own pair (QA observed remote=3–5 and
// the strict GAP-1 leg timed out on `remote-count === '1'`). The
// two multi-peer legs below therefore (a) join with per-run
// NAMESPACED callsigns (`prodMeshNames`, pure + unit-pinned) and
// (b) assert roster MEMBERSHIP — each peer's scoreboard lists the
// other's namespaced name (`rosterContainsNames`) — instead of
// roster SIZE. Foreign tenants are not this test's business.
// The hermetic local-relay p2p.spec keeps its exact-1 assert.
const runTag = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36)}`;
// Poll until `page`'s scoreboard lists `name` (membership, not
// size). Returns the last scoreboard text for failure traces.
const waitForRosterName = async (page: import('@playwright/test').Page, name: string, timeoutMs: number): Promise<string> => {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    last = await page.getByTestId('scoreboard').innerText().catch(() => '');
    if (rosterContainsNames(last, [name]) === 1) return last;
    await new Promise((r) => setTimeout(r, 3_000));
  }
  return last;
};

// PRODUCTION-topology P2P test (QA BUG-1 regression): two headless browsers,
// DEFAULT bootstrap (skyloft Kubo IPv6 WS swarm), no local test relay.
// Precondition (host): Kubo subscribed to tank2tank/v1 +
// _peer-discovery._p2p._pubsub via scripts/kubo-pubsub-forward.sh — the
// thing whose absence caused remote-count=0 forever at 8ab049d.

test('two browsers mesh through real skyloft Kubo (production bootstrap)', async ({ browser }) => {
  // GAP-1 (#29953653): the direct-webrtc poll below wants up to 120s
  // on top of mesh polls — the 120s global budget would cap it (same
  // masking bug p2p.spec hit for BUG-12); give 420s.
  test.setTimeout(420_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const errs: string[] = [];
  const traceA: string[] = [];
  const traceB: string[] = [];
  for (const [p, n] of [[pageA, 'A'], [pageB, 'B']] as const) {
    p.on('pageerror', (e) => errs.push(`${n} pageerror: ${e.message} :: ${(e.stack ?? '').split('\n')[1]?.trim().slice(0,200) ?? ''}`));
    // GAP-1: keep upgrade-dial breadcrumbs for trace loops (filter at
    // the listener or the tail window is evicted by console spam —
    // same lesson as p2p.spec #29953644).
    // BUG-35 probe (#29953674): also harvest the `[netClient] start` line
    // (resolved listens + dialOnly flag) so a dead GAP-1 reservation
    // classifies in the same trace: dialOnly=yes=wss? client rebuild,
    // specificCircuit=1 wssCircuit=yes dialOnly=no = host-no-hop.
    // BUG-35 (#29953680): also harvest the `[netClient] specific` lines —
    // identify evidence (deferred …: no|yes) + the hop=yes late-start line
    // — so a GAP-1 trace distinguishes never-fired from fired-but-pending.
    p.on('console', (m) => { if (m.type() === 'error') errs.push(`${n} console: ${m.text()}`); if (m.text().includes('[netClient] upgrade') || m.text().includes('[netClient] start') || m.text().includes('[netClient] specific')) (n === 'A' ? traceA : traceB).push(m.text().slice(0, 320)); });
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
  const names1 = prodMeshNames(runTag());
  await join(pageA, names1.a);
  await join(pageB, names1.b);

  // both reach online with the Kubo relay counted separately (relayPeers>=1).
  // NOTE format: state:totalPeers:transports:peerId:relayPeers:playerPeers —
  // relayPeers is the 5th field (index 4).
  // BUG-QA85-1 (#29953756): was the EXACT string '1', which the
  // #29953750 public fleet broke legitimately — a default join now
  // also dials the 4 Amino bootstrappers, so the field reads 5 (QA
  // @85b07ea snapshot `5 relay`, mesh succeeded, poll still timed
  // out and masked every downstream assertion). The leg needs
  // "at least one bootstrap/relay connection" (>=1), membership
  // past the first is not this test's business — same fix class as
  // BUG-QA686-2's roster-membership pin directly below. Pure +
  // unit-pinned (`p2pStatusRelayPeersAtLeastOne`); the hermetic
  // p2p.spec keeps its exact asserts (sole local relay).
  await expect.poll(async () => {
    const t = await pageA.getByTestId('p2p-status').innerText();
    return /^online:/.test(t) && p2pStatusRelayPeersAtLeastOne(t);
  }, { timeout: 60_000, message: 'A never connected to Kubo relay' }).toBe(true);
  await expect.poll(async () => {
    const t = await pageB.getByTestId('p2p-status').innerText();
    return /^online:/.test(t) && p2pStatusRelayPeersAtLeastOne(t);
  }, { timeout: 60_000, message: 'B never connected to Kubo relay' }).toBe(true);
  // THE regression assertion: peers actually discover each other via Kubo.
  // BUG-QA686-2: membership by namespaced callsign, NOT remote-count===1
  // (foreign slots on the shared forwarder inflate the count).
  {
    const [boardA, boardB] = await Promise.all([
      waitForRosterName(pageA, names1.b, 90_000),
      waitForRosterName(pageB, names1.a, 90_000),
    ]);
    expect(rosterContainsNames(boardA, [names1.b]), `A never rostered ${names1.b} via Kubo. Scoreboard: ${boardA.slice(0, 400)}`).toBe(1);
    expect(rosterContainsNames(boardB, [names1.a]), `B never rostered ${names1.a} via Kubo. Scoreboard: ${boardB.slice(0, 400)}`).toBe(1);
  }
  // GAP-1 (QA @7138a09 P1): direct browser<->browser WebRTC
  // DataChannel upgrade THROUGH production Kubo, not just via the
  // test relay (p2p.spec proves that leg). Kubo signals SDP over
  // its circuit relay; gameplay must leave the relay. transportLabel
  // counts a conn as `webrtc` ONLY for a direct DCUtR conn
  // (isDirectWebrtcConnAddr — /webrtc, no /p2p-circuit, no
  // /webrtc-direct; #29953689), and hasDirectWebrtcTransport matches
  // the exact token (a substring check would also match
  // `webrtc-direct`, a browser<->Kubo conn), so this field proves a
  // direct conn. At-least-one-page (dialer side keeps the label;
  // the listener may retain its circuit-relay label). Manual trace
  // poll (p2p.spec pattern): static-message expect.poll failures
  // show only the locator — useless for classifying mesh-vs-
  // signaling stalls; snapshot both statuses + upgrade tails.
  {
    // #29953688: host-state-aware verdict (pure `gap1Verdict` in
    // bitswapProbe.ts, unit-pinned). Kubo's `/hop` registration
    // flips with AutoNAT reachability (present #29953685,
    // `/stop`-only #29953686/#29953688 live probes): on a no-hop
    // relay no client can reserve/DCUtR-signal, so the old
    // unconditional 120s poll burned its budget then failed
    // looking like a client bug. Now: mesh (remote=1 both ways,
    // asserted above) + BOTH peers' deferred-evidence lines say
    // `no` → classify host-no-hop and finish fast (loud log;
    // TANK2TANK_REQUIRE_HOP=1 forces the strict failure so QA/CI
    // can still demand hop). Either peer `yes` → strict poll for
    // the direct `webrtc` label (120s); timeout there is a REAL
    // client/upstream failure. `upgraded` short-circuits either way.
    const REQUIRE_HOP = process.env.TANK2TANK_REQUIRE_HOP === '1';
    const deadline = Date.now() + 120_000;
    let last = '';
    let verdict: ReturnType<typeof gap1VerdictPaired> = 'keep-polling';
    while (Date.now() < deadline) {
      try {
        const [ta, tb] = await Promise.all([
          pageA.getByTestId('p2p-status').innerText(),
          pageB.getByTestId('p2p-status').innerText(),
        ]);
        const upgraded = hasDirectWebrtcTransport(ta.split(':')[2] ?? '') || hasDirectWebrtcTransport(tb.split(':')[2] ?? '');
        // #29953715: PAIRED per-peer-latest verdict — a stale early
        // `yes` line (Kubo /hop flips with AutoNAT) must not mask a
        // settled `no` on both peers for the whole 120s poll.
        verdict = gap1VerdictPaired(traceA, traceB, upgraded);
        if (verdict === 'upgraded') break;
        if (verdict === 'host-no-hop' && !REQUIRE_HOP) break;
        last = `A[${ta} remote=${await pageA.getByTestId('remote-count').innerText().catch(() => '?')}] B[${tb} remote=${await pageB.getByTestId('remote-count').innerText().catch(() => '?')}] upgradeA=${traceA.slice(-3).join(' | ')} upgradeB=${traceB.slice(-3).join(' | ')}`;
      } catch { /* page mid-nav; keep polling */ }
      await new Promise((r) => setTimeout(r, 10_000));
    }
    if (verdict === 'host-no-hop') {
      console.log(`[GAP-1] host-no-hop: Kubo identify proves no /libp2p/circuit/relay/0.2.0/hop on BOTH peers (AutoNAT Private host state) — direct-webrtc leg classified unprovable this run, mesh remote=1 held. Re-run with TANK2TANK_REQUIRE_HOP=1 to force strict failure. Last trace: ${last}`);
    }
    expect(verdict === 'upgraded' || (verdict === 'host-no-hop' && !REQUIRE_HOP), `neither peer upgraded to direct webrtc through prod Kubo (GAP-1, verdict=${verdict}) — timed out after 120000ms. Last trace: ${last}`).toBe(true);
  }
  // cross-fire still works through production topology
  await pageA.mouse.move(1000, 380); await pageA.mouse.down(); await pageA.waitForTimeout(150);
  await pageA.mouse.up();

  // BUG-QA94-1 (#29953753): the fleet slice (#29953750) means a
  // DEFAULT-boot join legitimately DoH-resolves the four Amino
  // /dnsaddr/ TXT records — js-libp2p's default dnsaddrResolver
  // issues them to its upstream DoH chain (cloudflare-dns.com /
  // dns.google / dns.dnsbycomodo.net). QA @94eb238 decision (a):
  // allowlist ONLY those fleet-shaped TXT lookups
  // (`nonFleetExternalRequests`, pure + unit-pinned in
  // bitswapProbe.ts) — every other external URL still fails the
  // gate. The skyloft filter below is pre-existing.
  // DELEGATED-R1 (#29953757): same gate now also admits the second
  // deliberate fleet class — `delegated-ipfs.dev/routing/v1/
  // providers/<CID>` queries from the #29953750 fallback Helia
  // router (`isDelegatedRoutingRequest`, pure + unit-pinned,
  // consumed inside `nonFleetExternalRequests`). Skyloft-first is
  // unchanged; any other delegated-ipfs.dev URL still fails.
  const external = nonFleetExternalRequests([...new Set(ext)]).filter((u) => !u.includes('skyloft.tailb6874b'));
  const real = realE2eErrors(errs, [/Failed to load resource.*404/i, /net::ERR_FAILED/i, /WebSocket/i]); // #29953685: named noise only, no /WebGL/ blanket
  expect(external, `external requests: ${external.join(', ')}`).toEqual([]);
  expect(real, real.join('\n')).toEqual([]);
  await ctxA.close().catch(() => undefined);
  await ctxB.close().catch(() => undefined);
});

// HTTPS-origin regression (QA BUG-1 @ 7eec1f3, fixed #6; re-contracted
// BUG-36 #29953677): peers served from an HTTPS origin must come online
// on a SECURE transport (WebTransport udp/4001 OR :8453 WSS) — the old
// sole ws:// addr is Mixed-Content blocked there. Until #29953677 this
// leg required the literal `webtransport` label; a live probe then
// proved skyloft's WT socket dead host-side (raw WebTransport to
// udp/4001 fails `QUIC_TLS_CERTIFICATE_UNKNOWN`/`Opening handshake
// failed` on ip4+ip6 for every certhash combination, while WSS carries
// peers online in ~3s). The leg now accepts either secure transport
// (src/lib/netClient.ts httpsOnlineTransport, unit-pinned) AND records a
// wtHealth classification so a WT host outage stays visible in the trace
// instead of being silently masked by WSS. Hermetic by
// default: serves the CURRENT build (dist/, built by the preview
// webServer) over local HTTPS with a self-signed cert (browser context
// ignoreHTTPSErrors). Set TANK2TANK_HTTPS_URL to run against the real
// skyloft gateway + pinned CID instead.
test('two HTTPS-origin browsers mesh through real Kubo (secure transport)', async ({ browser }) => {
  // 240s -> 420s: online(90s)+mesh(90+90s)+BUG-28 trace poll(60s)
  // can legitimately sum past 240s under host load (same cap-masking
  // class GAP-1/p2p.spec fixed).
  test.setTimeout(420_000);
  const externalBase = process.env.TANK2TANK_HTTPS_URL;
  let httpsServer: import('node:https').Server | null = null;
  let base = externalBase ?? '';
  if (!externalBase) {
    const { createServer } = await import('node:https');
    const { readFile } = await import('node:fs/promises');
    const { existsSync } = await import('node:fs');
    const { extname, join } = await import('node:path');
    const { execFileSync } = await import('node:child_process');
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const certDir = mkdtempSync(join(tmpdir(), 'tank2tank-https-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', join(certDir, 'key.pem'), '-out', join(certDir, 'cert.pem'), '-days', '2', '-nodes', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'], { stdio: 'ignore' });
    const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml' };
    httpsServer = createServer({ key: await readFile(join(certDir, 'key.pem')), cert: await readFile(join(certDir, 'cert.pem')) }, async (req, res) => {
      try {
        let p = decodeURIComponent(new URL(req.url ?? '/', 'https://x').pathname);
        if (p.endsWith('/')) p += 'index.html';
        const file = join(process.cwd(), 'dist', p);
        if (!existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
        res.end(await readFile(file));
      } catch { res.writeHead(500); res.end('error'); }
    });
    await new Promise<void>((r) => httpsServer!.listen(0, '127.0.0.1', r));
    const port = (httpsServer.address() as { port: number }).port;
    base = `https://127.0.0.1:${port}/`;
  }
  const ctxA = await browser.newContext({ ignoreHTTPSErrors: true });
  const ctxB = await browser.newContext({ ignoreHTTPSErrors: true });
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const errs: string[] = [];
  for (const [p, n] of [[pageA, 'A'], [pageB, 'B']] as const) {
    p.on('pageerror', (e) => errs.push(`${n} pageerror: ${e.message} :: ${(e.stack ?? '').split('\n')[1]?.trim().slice(0,200) ?? ''}`));
    p.on('console', (m) => { if (m.type() === 'error') errs.push(`${n} console: ${m.text()}`); });
  }
  const join = async (p: import('@playwright/test').Page, name: string) => {
    await p.goto(base);
    await p.getByPlaceholder('Tank Commander').fill(name);
    await p.getByRole('button', { name: 'Start Game' }).click();
    await expect(p.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  };
  const names2 = prodMeshNames(runTag());
  await join(pageA, names2.a);
  await join(pageB, names2.b);

  // BUG-36 (#29953677): harvest start lines + raw WT dial health so every
  // failure trace classifies the transport: `wtHealth=down` (Opening
  // handshake failed / CERTIFICATE_UNKNOWN) = host udp/4001 dead, mesh
  // rides :8453 WSS; `wtHealth=unknown` = WT never attempted/errored.
  const wtLogs: string[] = [];
  for (const p of [pageA, pageB]) p.on('console', (m) => { const t = m.text(); if (/Opening handshake failed|CERTIFICATE_UNKNOWN|QUIC_TLS|Failed to establish a connection/.test(t)) wtLogs.push(t.slice(0, 160)); });
  // online via a secure transport (webtransport OR wss), never blocked ws://
  for (const [p, n] of [[pageA, 'A'], [pageB, 'B']] as const) {
    await expect.poll(async () => {
      const t = await p.getByTestId('p2p-status').innerText();
      const fields = t.split(':');
      return /^online:/.test(t) && (fields[2].includes('webtransport') || fields[2].includes('wss'));
    }, { timeout: 90_000, message: `${n} never came online via a secure transport on HTTPS origin wtHealth=${wtLogs.length ? 'down' : 'unknown'} wtErr=${wtLogs[0] ?? ''}` }).toBe(true);
  }
  // mesh both ways through real Kubo (BUG-QA686-2: namespaced
  // membership, not remote-count size — see file header).
  {
    const [boardA, boardB] = await Promise.all([
      waitForRosterName(pageA, names2.b, 90_000),
      waitForRosterName(pageB, names2.a, 90_000),
    ]);
    expect(rosterContainsNames(boardA, [names2.b]), `A never rostered ${names2.b} via Kubo (HTTPS). Scoreboard: ${boardA.slice(0, 400)}`).toBe(1);
    expect(rosterContainsNames(boardB, [names2.a]), `B never rostered ${names2.a} via Kubo (HTTPS). Scoreboard: ${boardB.slice(0, 400)}`).toBe(1);
  }
  // QA BUG-8/BUG-28: pill player count (p2p-status field 5) must agree
  // with remote-count (the roster). #29953652 made the roster the
  // floor in the product, so this is now a strict per-peer agree
  // check — but QA @7138a09 showed the bare 30s expect.poll fails
  // with only a static message while pill/status/roster contradict
  // each other off-screen. Manual trace poll (p2p.spec pattern):
  // snapshot BOTH peers' p2p-status + remote-count every 5s and
  // embed the last snapshot in the thrown error so a failure
  // classifies roster-vs-transport-vs-pill instantly. 60s (QA
  // direction (c), applied only after (b) landed — not a widening
  // to mask a derivation bug): one roster-floor refresh + slack
  // under load, still strict (>=1 on BOTH peers).
  {
    const deadline = Date.now() + 60_000;
    const ok = new Map<string, boolean>();
    let last = '';
    while (Date.now() < deadline && ok.size < 2) {
      try {
        const rows = await Promise.all([pageA, pageB].map(async (p, i) => ({
          name: i === 0 ? 'A' : 'B',
          status: await p.getByTestId('p2p-status').innerText(),
          remote: await p.getByTestId('remote-count').innerText().catch(() => '?'),
        })));
        last = rows.map((r) => `${r.name}[${r.status} remote=${r.remote}]`).join(' ');
        for (const r of rows) {
          const players = r.status.split(':')[5];
          if (players !== undefined && Number(players) >= 1) ok.set(r.name, true);
        }
      } catch { /* page mid-nav; keep polling */ }
      if (ok.size < 2) await new Promise((r) => setTimeout(r, 5_000));
    }
    expect([...ok.keys()].sort(), `BUG-8/BUG-28 player count stuck at 0 in live match — timed out after 60000ms. Last trace: ${last}`).toEqual(['A', 'B']);
  }
  // QA BUG-19: NO Mixed Content / insecure-ws dial attempts at all on
  // HTTPS (the client gates them in the connection gater — see
  // shouldDenyDial). Deliberately NOT excluded by the filter below:
  // masking them here would hide the product bug QA found.
  expect(errs.filter((e) => /Mixed Content|insecure.*[Ww]ebSocket|ws:\/\//i.test(e)), errs.join('\n')).toEqual([]);
  const real = realE2eErrors(errs); // #29953685: named noise only, no /WebGL/ blanket
  expect(real, real.join('\n')).toEqual([]);
  await ctxA.close().catch(() => undefined);
  await ctxB.close().catch(() => undefined);
  await new Promise<void>((r) => { httpsServer?.close(() => r()); if (!httpsServer) r(); });
});

// QA BUG-13 (gate-blocking): bootstrap.json 404s logged console errors
// on every gateway peer and failed the strict zero-console gate. The
// file now ships inside the build (public/ -> dist/ -> CID) and the
// client probes only ./bootstrap.json once per session. This hermetic
// test serves the CURRENT dist/ over HTTPS (same as above) and asserts:
// (a) GET /bootstrap.json is 200 with the mirrored addrs, (b) a joined
// peer records ZERO console/page errors — including zero bootstrap
// 404/400 noise — and (c) it still comes online via a secure transport
// (BUG-36 re-contract #29953677: webtransport OR :8453 wss).
test('bootstrap.json ships in the build — joined peer has zero console errors (BUG-13)', async ({ browser }) => {
  test.setTimeout(180_000);
  const { createServer } = await import('node:https');
  const { readFile } = await import('node:fs/promises');
  const { existsSync } = await import('node:fs');
  const { extname, join } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const certDir = mkdtempSync(join(tmpdir(), 'tank2tank-https13-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', join(certDir, 'key.pem'), '-out', join(certDir, 'cert.pem'), '-days', '2', '-nodes', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'], { stdio: 'ignore' });
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml' };
  const httpsServer = createServer({ key: await readFile(join(certDir, 'key.pem')), cert: await readFile(join(certDir, 'cert.pem')) }, async (req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url ?? '/', 'https://x').pathname);
      if (p === '/ipfs' || p.startsWith('/ipfs/')) p = p.replace(/^\/ipfs\/[^/]+/, '') || '/'; // simulate /ipfs/<CID>/ subpath root
      if (p.endsWith('/')) p += 'index.html';
      const file = join(process.cwd(), 'dist', p);
      if (!existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
      res.end(await readFile(file));
    } catch { res.writeHead(500); res.end('error'); }
  });
  await new Promise<void>((r) => httpsServer.listen(0, '127.0.0.1', r));
  const port = (httpsServer.address() as { port: number }).port;
  const base = `https://127.0.0.1:${port}`;
  try {
    // (a) the discovery file is really in the build (via a browser
    // request context — Node fetch would reject the self-signed cert)
    const reqCtx = await browser.newContext({ ignoreHTTPSErrors: true });
    const bootResp = await reqCtx.request.get(`${base}/bootstrap.json`);
    expect(bootResp.status(), 'bootstrap.json must ship in dist/').toBe(200);
    const bootJson = await bootResp.json() as { bootstrap?: string[] };
    expect((bootJson.bootstrap ?? []).some((m: string) => m.includes('/webtransport/'))).toBe(true);
    const bootRespCid = await reqCtx.request.get(`${base}/ipfs/bafyfake/bootstrap.json`);
    expect(bootRespCid.status(), 'bootstrap.json must resolve under /ipfs/<CID>/ too').toBe(200);
    await reqCtx.close().catch(() => undefined);

    // (b)+(c) a peer loaded from the /ipfs/<CID>/ subpath: online, zero errors
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    const errs: string[] = [];
    page.on('pageerror', (e) => errs.push(`pageerror: ${e.message} :: ${(e.stack ?? '').split('\n')[1]?.trim().slice(0,200) ?? ''}`));
    page.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); });
    await page.goto(`${base}/ipfs/bafybeife6ilqyshmcvp5qezsopz4hwyye3g52zuxgl5bnm3yksguwba4fe/`);
    await page.getByPlaceholder('Tank Commander').fill(prodRunName('Boot', runTag()));
    await page.getByRole('button', { name: 'Start Game' }).click();
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => {
      const t = await page.getByTestId('p2p-status').innerText();
      const f = t.split(':');
      return /^online:/.test(t) && (f[2].includes('webtransport') || f[2].includes('wss'));
    }, { timeout: 90_000, message: 'peer never came online via a secure transport (webtransport|wss)' }).toBe(true);
    // QA BUG-19: same no-Mixed-Content assert as the two-peer HTTPS test.
    expect(errs.filter((e) => /Mixed Content|insecure.*[Ww]ebSocket|ws:\/\//i.test(e)), errs.join('\n')).toEqual([]);
    const real = realE2eErrors(errs); // #29953685: named noise only, no /WebGL/ blanket
    expect(real, real.join('\n')).toEqual([]);
    await ctx.close().catch(() => undefined);
  } finally {
    await new Promise<void>((r) => httpsServer.close(() => r()));
  }
});

// :8453 zero-expiry fallback (#29953651): an earlier slice removed the
// Tailscale :8453 WSS addr from every bootstrap source believing it
// dead host-side — the evidence was plain-GET 404 probes, which are
// NORMAL for a WebSocket-upgrade endpoint (404 on GET; 101 on upgrade;
// the human directive warns of exactly this misdiagnosis). Live proof
// 2026-12-15: curl WS-upgrade -> 101 + `/multistream/1.0.0`, and a
// js-libp2p node dials Kubo over :8453-only in 352ms. This spec pins
// the browser leg: a peer whose ONLY bootstrap is the :8453 WSS addr
// (`?bootstrap=` replaces defaults) comes online with a `wss`
// transport — so the zero-expiry fallback can never silently rot
// again (it is the addr that survives WebTransport certhash rotation,
// since Tailscale Serve certs auto-renew).
test('browser comes online via :8453 WSS-only bootstrap (zero-expiry fallback)', async ({ browser }) => {
  test.setTimeout(180_000);
  const WSS_ONLY = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errs: string[] = [];
  page.on('pageerror', (e) => errs.push(`pageerror: ${e.message} :: ${(e.stack ?? '').split('\n')[1]?.trim().slice(0,200) ?? ''}`));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); });
  await page.goto(`/?bootstrap=${encodeURIComponent(WSS_ONLY)}`);
  await page.getByPlaceholder('Tank Commander').fill(prodRunName('Wss', runTag()));
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => {
    const t = await page.getByTestId('p2p-status').innerText();
    return /^online:/.test(t) && t.includes('wss');
  }, { timeout: 90_000, message: 'peer never came online via :8453 WSS-only bootstrap' }).toBe(true);
  const real = realE2eErrors(errs); // #29953685: named noise only, no /WebGL/ blanket
  expect(real, real.join('\n')).toEqual([]);
  await ctx.close().catch(() => undefined);
});

// Safari/WebKit-class UnsupportedListenAddressesError (human mobile
// report 2026-12-14 ~20:15 CET): on browsers with NO WebTransport
// global, circuitListenAddrs() appended /p2p-circuit to the
// WebTransport bootstrap too, producing a …/webtransport/…/p2p-…/
// p2p-circuit listen addr whose circuit-relay reservation can never
// complete (no WT underlay), and libp2p's default FATAL_ALL fault
// tolerance then threw when the remaining listens also failed — the
// node never started (error state, never online). This spec
// reproduces the Safari capability surface in Chromium (delete the
// WebTransport global before any page script runs) and loads the
// DEFAULT bootstrap shape (WT addr FIRST + :8453 WSS second) via
// ?bootstrap=: the peer must come online via wss with ZERO errors.
// Pre-fix negative control: the WT circuit listen timed out (5s
// reservation budget) and the node threw UnsupportedListenAddresses-
// Error → state error forever, never online.
test('Safari-class browser (no WebTransport global) comes online via :8453 WSS alone', async ({ browser }) => {
  test.setTimeout(180_000);
  const WT = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const WSS = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const bootstrap = [WT, WSS].map(encodeURIComponent).join(',');
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => {
    // Safari has no WebTransport global; mimic that surface exactly.
    try { delete (window as unknown as Record<string, unknown>).WebTransport; } catch { /* fall through */ }
    try {
      Object.defineProperty(window, 'WebTransport', { value: undefined, configurable: true });
    } catch { /* already undefined */ }
  });
  const page = await ctx.newPage();
  const errs: string[] = [];
  const startLines: string[] = [];
  page.on('pageerror', (e) => errs.push(`pageerror: ${e.message} :: ${(e.stack ?? '').split('\n')[1]?.trim().slice(0,200) ?? ''}`));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); if (m.text().includes('[netClient] start')) startLines.push(m.text()); if (m.text().includes('specific circuit listens deferred') || m.text().includes('specific circuit listens late-started')) startLines.push(m.text()); });
  await page.goto(`/?bootstrap=${bootstrap}`);
  // Sanity: the capability deletion actually landed before app code.
  expect(await page.evaluate(() => typeof (globalThis as { WebTransport?: unknown }).WebTransport)).toBe('undefined');
  await page.getByPlaceholder('Tank Commander').fill(prodRunName('Safari', runTag()));
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => {
    const t = await page.getByTestId('p2p-status').innerText();
    return /^online:/.test(t) && t.includes('wss');
  }, { timeout: 90_000, message: 'Safari-class peer (no WebTransport) never came online via :8453 WSS' }).toBe(true);
  // #29953676/#29953679: pin the resolved listen set — a dial-only
  // rebuild would come online via wss yet drop every circuit listen;
  // `online` alone cannot see that. Specifics are now DEFERRED
  // (identify-gated), so the boot line reads specificCircuit=0
  // dialOnly=no, and prod Kubo (no hop) logs the deferred:no line —
  // the startup reservation that would poison it never fires.
  expect(startLines.some((l) => l.includes('dialOnly=no') && l.includes('specificCircuit=0'))).toBe(true);
  // #29953685: Kubo now advertises /hop (live re-probe: ipfs id lists
  // /libp2p/circuit/relay/0.2.0/hop — AutoNAT flipped Public), so the
  // deferred line reads : yes and the WSS specific late-starts; the
  // old : no pin was the no-hop host state. Accept either evidence
  // (classifies both host states) but require exactly one line.
  expect(startLines.filter((l) => l.includes('specific circuit listens deferred until relay identify:')).length, startLines.join('\n')).toBe(1);
  // #29953723: the hop=yes late-start is handed addrs by the pure
  // deferredSpecificListenAddrs selector — at most one late-start
  // line, and it can never carry a WT/webrtc-direct underlay
  // (#29953673 class) on this WT-less surface.
  const lateStarts = startLines.filter((l) => l.includes('specific circuit listens late-started after hop proven'));
  expect(lateStarts.length, startLines.join('\n')).toBeLessThanOrEqual(1);
  for (const l of lateStarts) {
    expect(l, l).not.toMatch(/\/webtransport(\/| )/);
    expect(l, l).not.toMatch(/\/webrtc-direct(\/| )/);
  }
  expect(errs.filter((e) => /UnsupportedListenAddresses/.test(e)), errs.join('\n')).toEqual([]);
  const real = realE2eErrors(errs); // #29953685: named noise only, no /WebGL/ blanket
  expect(real, real.join('\n')).toEqual([]);
  await ctx.close().catch(() => undefined);
});

// #29953682 — RTC-less + WT-less twin of the Safari-class spec
// above: BOTH globals deleted before any page script runs (the
// strictest capability surface — no WebTransport AND no
// RTCPeerConnection, e.g. a browser with WebRTC disabled). The
// primary boot listen set must drop the stillborn bare `/webrtc`
// leg (`startupListenAddrs` RTC gate), `webRTC()`/`webRTCDirect()`
// must not register, and the node must still come `online` via
// `:8453` WSS alone with ZERO UnsupportedListenAddresses errors.
// The boot diagnostics line pins the resolved set: RTC-less ⇒
// `listens=1 bareCircuit=1` (bare `/p2p-circuit` only), dialOnly=no.
test('RTC-less + WT-less browser comes online via :8453 WSS alone (no stillborn /webrtc listen)', async ({ browser }) => {
  test.setTimeout(180_000);
  const WT = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const WSS = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const bootstrap = [WT, WSS].map(encodeURIComponent).join(',');
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => {
    // No WebTransport AND no RTCPeerConnection (WebRTC disabled /
    // stripped surface): delete both before any page script runs.
    for (const key of ['WebTransport', 'RTCPeerConnection'] as const) {
      try { delete (window as unknown as Record<string, unknown>)[key]; } catch { /* fall through */ }
      try { Object.defineProperty(window, key, { value: undefined, configurable: true }); } catch { /* already undefined */ }
    }
  });
  const page = await ctx.newPage();
  const errs: string[] = [];
  const startLines: string[] = [];
  page.on('pageerror', (e) => errs.push(`pageerror: ${e.message} :: ${(e.stack ?? '').split('\n')[1]?.trim().slice(0,200) ?? ''}`));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); if (m.text().includes('[netClient] start')) startLines.push(m.text()); });
  await page.goto(`/?bootstrap=${bootstrap}`);
  // Sanity: both capability deletions landed before app code.
  expect(await page.evaluate(() => typeof (globalThis as { WebTransport?: unknown }).WebTransport)).toBe('undefined');
  expect(await page.evaluate(() => typeof (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection)).toBe('undefined');
  await page.getByPlaceholder('Tank Commander').fill(prodRunName('RtcLess', runTag()));
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => {
    const t = await page.getByTestId('p2p-status').innerText();
    return /^online:/.test(t) && t.includes('wss');
  }, { timeout: 90_000, message: 'RTC-less peer never came online via :8453 WSS' }).toBe(true);
  // Pin the resolved PRIMARY listen set: RTC-less ⇒ the bare
  // `/webrtc` leg is gone (`listens=1 bareCircuit=1
  // specificCircuit=0 dialOnly=no`), never a stillborn listen that
  // could re-create the UnsupportedListenAddressesError class.
  expect(startLines.some((l) => l.includes('listens=1') && l.includes('bareCircuit=1') && l.includes('specificCircuit=0') && l.includes('dialOnly=no')), startLines.join('\n')).toBe(true);
  expect(errs.filter((e) => /UnsupportedListenAddresses/.test(e)), errs.join('\n')).toEqual([]);
  const real = realE2eErrors(errs, [/RTCPeerConnection is not defined/i, /RTCPeerConnection/i]); // #29953685: named noise only, no /WebGL/ blanket
  expect(real, real.join('\n')).toEqual([]);
  await ctx.close().catch(() => undefined);
});

// HTTPS-origin twin of the Safari-class spec above (#29953671): real
// Safari users load the game from the canonical HTTPS gateway
// (:8452 / IPFS gateway), where THREE extra legs run that the http
// spec never exercises — usableBootstrap drops the plain-ws fallback
// AND the WT addr (no WebTransport global), the dynamic
// ./bootstrap.json fetch merges the shipped WT-first list ahead of
// the defaults, and circuitListenAddrs drops the insecure-ws relay.
// A regression in any of those (e.g. nodeListenAddrs emitting the
// …/webtransport/…/p2p-circuit listen on https) kills the node with
// UnsupportedListenAddressesError only on https — invisible to the
// http spec. This test serves the CURRENT dist/ over HTTPS (same
// hermetic pattern as the BUG-13 spec), deletes the WebTransport
// global before app code, loads with NO ?bootstrap= override (the
// real user path: DEFAULT_BOOTSTRAP + ./bootstrap.json merge), and
// asserts the node comes online via wss with zero Mixed Content and
// zero UnsupportedListenAddresses errors.
test('Safari-class browser on HTTPS origin comes online via :8453 WSS alone', async ({ browser }) => {
  test.setTimeout(240_000);
  const { createServer } = await import('node:https');
  const { readFile } = await import('node:fs/promises');
  const { existsSync } = await import('node:fs');
  const { extname, join } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const certDir = mkdtempSync(join(tmpdir(), 'tank2tank-httpssafari-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', join(certDir, 'key.pem'), '-out', join(certDir, 'cert.pem'), '-days', '2', '-nodes', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'], { stdio: 'ignore' });
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml' };
  const httpsServer = createServer({ key: await readFile(join(certDir, 'key.pem')), cert: await readFile(join(certDir, 'cert.pem')) }, async (req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url ?? '/', 'https://x').pathname);
      if (p === '/ipfs' || p.startsWith('/ipfs/')) p = p.replace(/^\/ipfs\/[^/]+/, '') || '/'; // simulate /ipfs/<CID>/ subpath root
      if (p.endsWith('/')) p += 'index.html';
      const file = join(process.cwd(), 'dist', p);
      if (!existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
      res.end(await readFile(file));
    } catch { res.writeHead(500); res.end('error'); }
  });
  await new Promise<void>((r) => httpsServer.listen(0, '127.0.0.1', r));
  const port = (httpsServer.address() as { port: number }).port;
  const base = `https://127.0.0.1:${port}`;
  try {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
    await ctx.addInitScript(() => {
      // Safari <26.4 has NO WebTransport global at all.
      try { delete (window as unknown as Record<string, unknown>).WebTransport; } catch { /* fall through */ }
      try {
        Object.defineProperty(window, 'WebTransport', { value: undefined, configurable: true });
      } catch { /* already undefined */ }
    });
    const page = await ctx.newPage();
    const errs: string[] = [];
    const startLines: string[] = [];
    page.on('pageerror', (e) => errs.push(`pageerror: ${e.message} :: ${(e.stack ?? '').split('\n')[1]?.trim().slice(0,200) ?? ''}`));
    page.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); if (m.text().includes('[netClient] start')) startLines.push(m.text()); if (m.text().includes('specific circuit listens deferred') || m.text().includes('specific circuit listens late-started')) startLines.push(m.text()); });
    // NO ?bootstrap= override: the real https user path (defaults +
    // in-CID ./bootstrap.json dynamic merge, both WT-first).
    await page.goto(`${base}/`);
    expect(await page.evaluate(() => typeof (globalThis as { WebTransport?: unknown }).WebTransport)).toBe('undefined');
    expect(await page.evaluate(() => window.location.protocol)).toBe('https:');
    await page.getByPlaceholder('Tank Commander').fill(prodRunName('SafariHttps', runTag()));
    await page.getByRole('button', { name: 'Start Game' }).click();
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => {
      const t = await page.getByTestId('p2p-status').innerText();
      return /^online:/.test(t) && t.includes('wss');
    }, { timeout: 90_000, message: 'HTTPS Safari-class peer (no WebTransport) never came online via :8453 WSS' }).toBe(true);
    // #29953676/#29953679: pin the resolved listen set (see http twin).
    expect(startLines.some((l) => l.includes('dialOnly=no') && l.includes('specificCircuit=0'))).toBe(true);
    // #29953685: Kubo now advertises /hop (live re-probe: ipfs id lists
  // /libp2p/circuit/relay/0.2.0/hop — AutoNAT flipped Public), so the
  // deferred line reads : yes and the WSS specific late-starts; the
  // old : no pin was the no-hop host state. Accept either evidence
  // (classifies both host states) but require exactly one line.
  expect(startLines.filter((l) => l.includes('specific circuit listens deferred until relay identify:')).length, startLines.join('\n')).toBe(1);
  // #29953723: the hop=yes late-start is handed addrs by the pure
  // deferredSpecificListenAddrs selector — at most one late-start
  // line, and it can never carry a WT/webrtc-direct underlay
  // (#29953673 class) on this WT-less surface.
  const lateStarts = startLines.filter((l) => l.includes('specific circuit listens late-started after hop proven'));
  expect(lateStarts.length, startLines.join('\n')).toBeLessThanOrEqual(1);
  for (const l of lateStarts) {
    expect(l, l).not.toMatch(/\/webtransport(\/| )/);
    expect(l, l).not.toMatch(/\/webrtc-direct(\/| )/);
  }
    expect(errs.filter((e) => /UnsupportedListenAddresses/.test(e)), errs.join('\n')).toEqual([]);
    expect(errs.filter((e) => /Mixed Content|insecure.*[Ww]ebSocket|ws:\/\//i.test(e)), errs.join('\n')).toEqual([]);
    const real = realE2eErrors(errs); // #29953685: named noise only, no /WebGL/ blanket
    expect(real, real.join('\n')).toEqual([]);
    await ctx.close().catch(() => undefined);
  } finally {
    await new Promise<void>((r) => httpsServer.close(() => r()));
  }
});

// REAL WebKit-engine twin of the Safari-class specs above (#29953672):
// the Chromium addInitScript deletion only proxies the missing
// WebTransport global — it cannot prove the node starts on the engine
// real Safari/iOS users run (different WebGL/WebRTC surface, no
// WebTransport at all). This test launches Playwright's bundled
// WebKit (webkit-2370 in the nix store, revision-matched to
// @playwright/test 1.64) in a mobile-Safari-shaped context, loads
// with ?bootstrap= = :8453 WSS ONLY, and asserts the node starts and
// reaches `online` via wss with zero UnsupportedListenAddresses and
// zero real console/page errors. The capability snapshot is logged
// (not asserted): whatever this WebKit build exposes, the WSS-only
// start must hold. Skips (never fails) only when no WebKit binary is
// launchable in the environment (e.g. a slim CI without the nix
// browsers) — on hyrulecastle/skyloft `nix develop` it runs for real.
test('WebKit engine (mobile Safari shape) starts and comes online via :8453 WSS alone', async () => {
  test.setTimeout(240_000);
  let webkit: { launch: (o?: unknown) => Promise<import('@playwright/test').Browser> };
  try {
    webkit = (await import('playwright-core')).webkit as typeof webkit;
  } catch (e) {
    test.skip(true, `playwright-core unavailable: ${e instanceof Error ? e.message.slice(0, 120) : String(e)}`);
    return;
  }
  let browser: import('@playwright/test').Browser;
  try {
    // The hyrulecastle runner exports PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    // (the chromium-gpu wrapper); playwright-core honours that env for
    // ANY launch() — including webkit — so an explicit executablePath
    // must win. Resolve the revision-matched MiniBrowser under
    // PLAYWRIGHT_BROWSERS_PATH (nix store webkit-2370) and point there;
    // an explicit path also overrides the env on plain `npx playwright
    // install` layouts (webkit-<rev>/pw_run.sh).
    const { readdirSync, existsSync } = await import('node:fs');
    const browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH ?? '';
    let wkExe: string | undefined;
    if (browsersPath) {
      for (const entry of readdirSync(browsersPath)) {
        if (!entry.startsWith('webkit-')) continue;
        for (const cand of [
          `${browsersPath}/${entry}/pw_run.sh`,
          `${browsersPath}/${entry}/minibrowser-wpe/MiniBrowser`,
          `${browsersPath}/${entry}/minibrowser-gtk/MiniBrowser`,
        ]) { if (existsSync(cand)) { wkExe = cand; break; } }
        if (wkExe) break;
      }
    }
    browser = await webkit.launch(wkExe ? { executablePath: wkExe } : undefined);
  } catch (e) {
    console.log('[webkit-safari] launch failed:', e instanceof Error ? e.message.slice(0, 400) : String(e));
    test.skip(true, `no launchable WebKit binary in this environment: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}`);
    return;
  }
  const WSS_ONLY = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const errs: string[] = [];
  try {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    });
    const page = await ctx.newPage();
    const startLines: string[] = [];
    page.on('pageerror', (e) => errs.push(`pageerror: ${e.message} :: ${(e.stack ?? '').split('\n')[1]?.trim().slice(0,200) ?? ''}`));
    page.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); if (m.text().includes('[netClient] start')) startLines.push(m.text()); if (m.text().includes('specific circuit listens deferred') || m.text().includes('specific circuit listens late-started')) startLines.push(m.text()); });
    // #29953696: boot with the DEFAULT bootstrap shape (WT addr FIRST
    // + :8453 WSS second), NOT WSS-only — a WSS-only list can never
    // emit the WT-underlay circuit listen this leg exists to forbid,
    // so the listen-set pin below was vacuous for the headline bug.
    // This is the user-real path (no ?bootstrap= at all is equivalent
    // via DEFAULT_BOOTSTRAP; the explicit list keeps the leg hermetic
    // against a future dashboard-driven bootstrap change).
    const WT_DEFAULT = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const bootstrap = [WT_DEFAULT, WSS_ONLY].map(encodeURIComponent).join(',');
    await page.goto(`/?bootstrap=${bootstrap}`);
    const caps = await page.evaluate(() => ({
      webTransport: typeof (globalThis as { WebTransport?: unknown }).WebTransport,
      rtcPeerConnection: typeof (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection,
      userAgent: navigator.userAgent.slice(0, 80),
    }));
    console.log(`[webkit-safari] caps=${JSON.stringify(caps)}`);
    // Real WebKit has NO WebTransport global at all (`"undefined"` in
    // the caps snapshot above) — assert it, don't just log it: if a
    // future WebKit ships WT, this leg stops proving the WT-less
    // surface and must say so instead of silently passing.
    expect(caps.webTransport, `WebKit WT surface changed: ${JSON.stringify(caps)}`).toBe('undefined');
    await page.getByPlaceholder('Tank Commander').fill(prodRunName('WebKit', runTag()));
    await page.getByRole('button', { name: 'Start Game' }).click();
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => {
      const t = await page.getByTestId('p2p-status').innerText();
      return /^online:/.test(t) && t.includes('wss');
    }, { timeout: 120_000, message: `WebKit-engine peer never came online via :8453 WSS alone (caps=${JSON.stringify(caps)})` }).toBe(true);
    // #29953676/#29953679: pin the resolved listen set (see http twin).
    expect(startLines.some((l) => l.includes('dialOnly=no') && l.includes('specificCircuit=0'))).toBe(true);
    // #29953696: with the DEFAULT (WT-first) bootstrap on the real
    // WebKit engine, the PRIMARY boot set is exactly the two bare
    // legs (RTC present in WebKit) — `listens=2` — and NEITHER leg
    // carries a /webtransport/ (or /webrtc-direct/) underlay. The
    // deferred specific, when hop is proven, late-starts via
    // circuitListenAddrs, which the unit sweep (#29953696) pins to
    // the :8453 WSS leg alone on WT-absent https.
    expect(startLines.some((l) => l.includes('listens=2') && l.includes('bareCircuit=1')), startLines.join('\n')).toBe(true);
    for (const l of startLines) {
      if (!l.includes('[netClient] start')) continue;
      expect(l, l).not.toMatch(/\/webtransport(\/| )/);
      expect(l, l).not.toMatch(/\/webrtc-direct(\/| )/);
    }
    // #29953685: Kubo now advertises /hop (live re-probe: ipfs id lists
  // /libp2p/circuit/relay/0.2.0/hop — AutoNAT flipped Public), so the
  // deferred line reads : yes and the WSS specific late-starts; the
  // old : no pin was the no-hop host state. Accept either evidence
  // (classifies both host states) but require exactly one line.
  expect(startLines.filter((l) => l.includes('specific circuit listens deferred until relay identify:')).length, startLines.join('\n')).toBe(1);
  // #29953723: the hop=yes late-start is handed addrs by the pure
  // deferredSpecificListenAddrs selector — at most one late-start
  // line, and it can never carry a WT/webrtc-direct underlay
  // (#29953673 class) on this WT-less surface.
  const lateStarts = startLines.filter((l) => l.includes('specific circuit listens late-started after hop proven'));
  expect(lateStarts.length, startLines.join('\n')).toBeLessThanOrEqual(1);
  for (const l of lateStarts) {
    expect(l, l).not.toMatch(/\/webtransport(\/| )/);
    expect(l, l).not.toMatch(/\/webrtc-direct(\/| )/);
  }
    expect(errs.filter((e) => /UnsupportedListenAddresses/.test(e)), errs.join('\n')).toEqual([]);
    const real = realE2eErrors(errs); // #29953685: named noise only, no /WebGL/ blanket
    expect(real, real.join('\n')).toEqual([]);
    await ctx.close().catch(() => undefined);
  } finally {
    await browser.close().catch(() => undefined);
  }
});

// #29953693 (Safari-chain completion) — the Safari <16 surface twin of
// the http Safari-class spec above: BOTH the WebTransport global AND
// the `AbortSignal.timeout` static deleted before any page script
// runs (Safari 15.4–15.x: fetch + AbortController exist, the static
// does not — shipped Safari 16 / Chrome 103 / Firefox 100). Every
// boot-path timeout must ride the shared feature-detected
// `timeoutSignal` (#29953690 discovery, #29953692 dials+walk,
// #29953693 discovery consolidated onto the same builder): a missed
// site throws synchronously on exactly this surface. Asserts the
// node starts, comes online via :8453 WSS alone, and NO console/
// pageerror mentions `timeout is not a function`/`AbortSignal`.
// (Upstream libp2p's DialQueue also wraps per-address budgets in the
// native static — out of lane scope; if it fires here it surfaces as
// a named error below, not a silent pass.)
test('Safari <16 surface (no WebTransport, no AbortSignal.timeout/any) comes online via :8453 WSS alone', async ({ browser }) => {
  test.setTimeout(180_000);
  const WT = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const WSS = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const bootstrap = [WT, WSS].map(encodeURIComponent).join(',');
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => {
    try { delete (window as unknown as Record<string, unknown>).WebTransport; } catch { /* fall through */ }
    try { Object.defineProperty(window, 'WebTransport', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // Safari <16: AbortSignal exists, its .timeout static does not.
    // #29953695: .any is ALSO deleted (absent before Safari 17.4) \u2014 the
    // strictest statics surface: both missing statics must be shimmed at
    // the pre-createLibp2p choke point for the node to come online.
    try { delete (AbortSignal as unknown as Record<string, unknown>).timeout; } catch { /* fall through */ }
    try { Object.defineProperty(AbortSignal, 'timeout', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (AbortSignal as unknown as Record<string, unknown>).any; } catch { /* fall through */ }
    try { Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953697: the 17.4-era pair, also absent on this surface — bundle
    // calls throwIfAborted ×135 + Promise.withResolvers ×18 natively.
    try { delete (AbortSignal.prototype as unknown as Record<string, unknown>).throwIfAborted; } catch { /* fall through */ }
    try { Object.defineProperty(AbortSignal.prototype, 'throwIfAborted', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Promise as unknown as Record<string, unknown>).withResolvers; } catch { /* fall through */ }
    try { Object.defineProperty(Promise, 'withResolvers', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953698: Array trio — bundle calls findLast ×11 (multiaddr parse)
    // + toSorted ×1 (Helia fallback-router shuffle); absent on this
    // surface and must be shimmed at the same choke point.
    try { delete (Array.prototype as unknown as Record<string, unknown>).findLast; } catch { /* fall through */ }
    try { Object.defineProperty(Array.prototype, 'findLast', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Array.prototype as unknown as Record<string, unknown>).findLastIndex; } catch { /* fall through */ }
    try { Object.defineProperty(Array.prototype, 'findLastIndex', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Array.prototype as unknown as Record<string, unknown>).toSorted; } catch { /* fall through */ }
    try { Object.defineProperty(Array.prototype, 'toSorted', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953699: ES2023 copying completion — zero bundle call sites
    // today (audited), same Safari-16 gap as toSorted; defensive
    // siblings installed at the same choke point.
    try { delete (Array.prototype as unknown as Record<string, unknown>).toReversed; } catch { /* fall through */ }
    try { Object.defineProperty(Array.prototype, 'toReversed', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Array.prototype as unknown as Record<string, unknown>).toSpliced; } catch { /* fall through */ }
    try { Object.defineProperty(Array.prototype, 'toSpliced', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Array.prototype as unknown as Record<string, unknown>).with; } catch { /* fall through */ }
    try { Object.defineProperty(Array.prototype, 'with', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953700: Object.hasOwn + Array#at — called unconditionally in
    // today's bundle (×3 / ×9 built-dist audit), absent before
    // Safari 15.4; the <16 claim was unproven without deleting them.
    try { delete (Object as unknown as Record<string, unknown>).hasOwn; } catch { /* fall through */ }
    try { Object.defineProperty(Object, 'hasOwn', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Array.prototype as unknown as Record<string, unknown>).at; } catch { /* fall through */ }
    try { Object.defineProperty(Array.prototype, 'at', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953701: String#at + TypedArray#at share the Safari-15.4 gap;
    // the bundle's `.at(` receivers include a STRING (noble alphabet
    // picker), which the Array-only shim never covered.
    try { delete (String.prototype as unknown as Record<string, unknown>).at; } catch { /* fall through */ }
    try { Object.defineProperty(String.prototype, 'at', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Uint8Array.prototype as unknown as Record<string, unknown>).at; } catch { /* fall through */ }
    try { Object.defineProperty(Uint8Array.prototype, 'at', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953702: Promise.any + AggregateError (Safari 14 gap, bundle
    // ×4/×10 unconditional) and BroadcastChannel (15.4 gap, peer-store
    // lock constructs unguarded ×2) — the strictest surface now also
    // deletes these; all three must be shimmed at the choke point.
    try { delete (Promise as unknown as Record<string, unknown>).any; } catch { /* fall through */ }
    try { Object.defineProperty(Promise, 'any', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953711: AggregateError global deleted pre-boot (see NOTE
    // above) — the index.html inline twin must resurrect it before
    // the vendor chunk's `class X extends AggregateError` sites
    // evaluate; asserted `undefined` pre-boot + `function` after
    // the first paint below (proving the twin, not the engine).
    try { delete (globalThis as unknown as Record<string, unknown>).AggregateError; } catch { /* fall through */ }
    try { Object.defineProperty(globalThis, 'AggregateError', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953711: AggregateError IS deleted here now — the bundle
    // `class X extends AggregateError` sites (ipfs-http clients +
    // vendor-libp2p DNS errors, ×3 verified in dist) evaluate at
    // MODULE LOAD, before any start()-time shim can run, so the
    // global is installed by the classic inline script in
    // index.html instead (runs before the module graph). Deleting
    // it pre-boot exercises exactly that: if the inline twin were
    // removed, every spec here would die at evaluate (ReferenceError
    // before first paint), not merely fail to come online. The
    // choke-point copy (installAggregateErrorShim) is the belt.
    // #29953703: DOMException (Safari 16 gap) — the bundle constructs
    // it UNGUARDED ×3 (two `new DOMException(..., 'AbortError')`
    // already-aborted helpers + one pushable abort site; 0
    // `instanceof`/`extends DOMException` hits in dist) + our own
    // `.timeout` shim's guarded TimeoutError reason. Unlike
    // AggregateError it is never extended at module load, so it IS
    // deletable here: all three sites run after the choke point.
    try { delete (globalThis as unknown as Record<string, unknown>).DOMException; } catch { /* fall through */ }
    try { Object.defineProperty(globalThis, 'DOMException', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (globalThis as unknown as Record<string, unknown>).BroadcastChannel; } catch { /* fall through */ }
    try { Object.defineProperty(globalThis, 'BroadcastChannel', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953704: String#replaceAll (Safari 13.1 gap) — bundle calls
    // ×5 unguarded (PEM importer ×4 lazy + @libp2p/webrtc noise
    // deriveKey ×1 stripping ':' from fingerprints on every DCUtR
    // upgrade). Deleted here too; must be shimmed at the choke
    // point. (Lookbehind regexes — ip-validator boundary form +
    // unixfs path split, Safari 16.4 — are engine SYNTAX, cannot be
    // deleted or shimmed; classified in MEMORY #29953704: boot/
    // libp2p never compiles them, only the lazy unixfs-walk leg can
    // reach one and its per-node catch keeps the node WSS-online.)
    try { delete (String.prototype as unknown as Record<string, unknown>).replaceAll; } catch { /* fall through */ }
    try { Object.defineProperty(String.prototype, 'replaceAll', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953707: TypedArray-receiver family — at/with/toReversed/
    // toSorted/findLast/findLastIndex on %TypedArray%.prototype
    // (shared by all 12 TA kinds; the natives live there, so
    // deleting the carrier entry removes them from every concrete
    // prototype at once). Safari 15.4/16 gaps, same class.
    try {
      const tap = Object.getPrototypeOf(Uint8Array.prototype) as unknown as Record<string, unknown>;
      for (const m of ['at', 'with', 'toReversed', 'toSorted', 'findLast', 'findLastIndex']) {
        try { delete tap[m]; } catch { /* fall through */ }
        try { Object.defineProperty(tap, m, { value: undefined, configurable: true }); } catch { /* already undefined */ }
      }
    } catch { /* fall through */ }
    // #29953708: ES2026 Uint8Array base64/hex family (toHex/fromHex/
    // toBase64/fromBase64/setFromHex/setFromBase64 — Baseline 2025,
    // absent on every Safari <18.2 incl. the whole WT-less surface).
    // Bundle noble legs are Rv-gated today (×3 toHex / ×1 fromHex);
    // defensive #29953695 shape — an upstream minor dropping the
    // gate strands pre-2025 engines. Deleted here; must be shimmed
    // at the choke point (Uint8Array-only scope, pinned in unit).
    try { delete (Uint8Array.prototype as unknown as Record<string, unknown>).toHex; } catch { /* fall through */ }
    try { Object.defineProperty(Uint8Array.prototype, 'toHex', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Uint8Array.prototype as unknown as Record<string, unknown>).toBase64; } catch { /* fall through */ }
    try { Object.defineProperty(Uint8Array.prototype, 'toBase64', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Uint8Array.prototype as unknown as Record<string, unknown>).setFromHex; } catch { /* fall through */ }
    try { Object.defineProperty(Uint8Array.prototype, 'setFromHex', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Uint8Array.prototype as unknown as Record<string, unknown>).setFromBase64; } catch { /* fall through */ }
    try { Object.defineProperty(Uint8Array.prototype, 'setFromBase64', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Uint8Array as unknown as Record<string, unknown>).fromHex; } catch { /* fall through */ }
    try { Object.defineProperty(Uint8Array, 'fromHex', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Uint8Array as unknown as Record<string, unknown>).fromBase64; } catch { /* fall through */ }
    try { Object.defineProperty(Uint8Array, 'fromBase64', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953709: Float16Array (ES2025) — deliberate NO-FAKE: bundle
    // constructs it 0 times (sole token = typeof-guarded name in
    // typedArrayProtos), TA-index fakes are silently wrong (see
    // float16ArrayAvailable). Deleted here to pin boot+online
    // without it; the choke point must NOT resurrect a fake.
    try { delete (globalThis as unknown as Record<string, unknown>).Float16Array; } catch { /* fall through */ }
    try { Object.defineProperty(globalThis, 'Float16Array', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953710: Promise.allSettled (Safari 13.0 gap, ×2 unguarded in
    // dist — bootstrap-dial fan-out), bare queueMicrotask (Safari 12.1
    // gap, ×16 unguarded — muxer/relay drains) and Object.fromEntries
    // (Safari 12.1 gap, ×2 unguarded — settings sync + gossipsub stats).
    // All must be shimmed at the choke point; boot+online pinned here.
    try { delete (Promise as unknown as Record<string, unknown>).allSettled; } catch { /* fall through */ }
    try { Object.defineProperty(Promise, 'allSettled', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (globalThis as unknown as Record<string, unknown>).queueMicrotask; } catch { /* fall through */ }
    try { Object.defineProperty(globalThis, 'queueMicrotask', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Object as unknown as Record<string, unknown>).fromEntries; } catch { /* fall through */ }
    try { Object.defineProperty(Object, 'fromEntries', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953713: Symbol.dispose/asyncDispose well-knowns (Safari
    // 16.0/17.0 gaps) — zero bundle sites today; defensive install
    // at the choke point so a future upstream `using` cannot strand
    // this surface. Deleted here; the twin must resurrect both.
    try { delete (Symbol as unknown as Record<string, unknown>).dispose; } catch { /* fall through */ }
    try { Object.defineProperty(Symbol, 'dispose', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    try { delete (Symbol as unknown as Record<string, unknown>).asyncDispose; } catch { /* fall through */ }
    try { Object.defineProperty(Symbol, 'asyncDispose', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953719: crypto.getRandomValues deleted pre-boot (whole
    // `crypto` global first, then the method slot) — bundle sites
    // (identify RTT `crypto.getRandomValues(new Uint8Array(32))`,
    // noble salt/IV, Kademlia walker seed) are unguarded bare calls.
    // Deleting the method on the live Crypto object then redefining
    // it undefined mirrors a crypto-less engine; the choke point
    // must resurrect a working fill before createLibp2p keygen runs.
    try { delete (window.crypto as unknown as Record<string, unknown>).getRandomValues; } catch { /* fall through */ }
    try { Object.defineProperty(window.crypto, 'getRandomValues', { value: undefined, configurable: true }); } catch { /* already undefined */ }
    // #29953721: AbortSignal.prototype.reason getter (Safari <17.2) —
    // bundle `return s.reason` helpers ×8 (blockstore I/O, Bitswap,
    // Kademlia, noise, DCUtR). Deleted pre-boot; the choke point must
    // install getter + patched-abort WeakMap recording so an aborted
    // signal rejects with its reason, never `undefined`.
    try { delete (AbortSignal.prototype as unknown as Record<string, unknown>).reason; } catch { /* fall through */ }
    try { Object.defineProperty(AbortSignal.prototype, 'reason', { value: undefined, configurable: true }); } catch { /* already undefined */ }
  });
  const page = await ctx.newPage();
  const errs: string[] = [];
  const startLines: string[] = [];
  page.on('pageerror', (e) => errs.push(`pageerror: ${e.message} :: ${(e.stack ?? '').split('\n')[1]?.trim().slice(0,200) ?? ''}`));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); if (m.text().includes('[netClient] start')) startLines.push(m.text()); if (m.text().includes('specific circuit listens deferred')) startLines.push(m.text()); });
  await page.goto(`/?bootstrap=${bootstrap}`);
  expect(await page.evaluate(() => typeof (globalThis as { WebTransport?: unknown }).WebTransport)).toBe('undefined');
  expect(await page.evaluate(() => typeof (AbortSignal as unknown as { timeout?: unknown }).timeout)).toBe('undefined');
  expect(await page.evaluate(() => typeof (AbortSignal as unknown as { any?: unknown }).any)).toBe('undefined');
  expect(await page.evaluate(() => typeof (AbortSignal.prototype as unknown as { throwIfAborted?: unknown }).throwIfAborted)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Promise as unknown as { withResolvers?: unknown }).withResolvers)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Array.prototype as unknown as { findLast?: unknown }).findLast)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Array.prototype as unknown as { toSorted?: unknown }).toSorted)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Array.prototype as unknown as { toReversed?: unknown }).toReversed)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Array.prototype as unknown as { toSpliced?: unknown }).toSpliced)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Array.prototype as unknown as { with?: unknown }).with)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Object as unknown as { hasOwn?: unknown }).hasOwn)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Array.prototype as unknown as { at?: unknown }).at)).toBe('undefined');
  expect(await page.evaluate(() => typeof (String.prototype as unknown as { at?: unknown }).at)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Uint8Array.prototype as unknown as { at?: unknown }).at)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Promise as unknown as { any?: unknown }).any)).toBe('undefined');
  expect(await page.evaluate(() => typeof (globalThis as { AggregateError?: unknown }).AggregateError)).toBe('function'); // #29953711 deleted pre-boot: the index.html inline twin resurrects it before the module graph evaluates (proven below by the probe: native would also be a function, but the deletion + paint discriminates)
  expect(await page.evaluate(() => typeof (globalThis as { DOMException?: unknown }).DOMException)).toBe('undefined');
  expect(await page.evaluate(() => typeof (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel)).toBe('undefined');
  expect(await page.evaluate(() => typeof (String.prototype as unknown as { replaceAll?: unknown }).replaceAll)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Uint8Array.prototype as unknown as { with?: unknown }).with)).toBe('undefined'); // #29953707 TA family via %TypedArray%.prototype
  expect(await page.evaluate(() => typeof (Uint8Array.prototype as unknown as { toSorted?: unknown }).toSorted)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Uint8Array.prototype as unknown as { toHex?: unknown }).toHex)).toBe('undefined'); // #29953708 ES2026 base64/hex family
  expect(await page.evaluate(() => typeof (Uint8Array.prototype as unknown as { toBase64?: unknown }).toBase64)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Uint8Array as unknown as { fromHex?: unknown }).fromHex)).toBe('undefined');
  expect(await page.evaluate(() => typeof (Uint8Array as unknown as { fromBase64?: unknown }).fromBase64)).toBe('undefined');
  expect(await page.evaluate(() => typeof (globalThis as { Float16Array?: unknown }).Float16Array)).toBe('undefined'); // #29953709 no-fake: stays absent pre-boot
  expect(await page.evaluate(() => typeof (Promise as unknown as { allSettled?: unknown }).allSettled)).toBe('undefined'); // #29953710 Promise.allSettled family
  expect(await page.evaluate(() => typeof (globalThis as { queueMicrotask?: unknown }).queueMicrotask)).toBe('undefined'); // #29953710 bare queueMicrotask
  expect(await page.evaluate(() => typeof (Object as unknown as { fromEntries?: unknown }).fromEntries)).toBe('undefined'); // #29953710 Object.fromEntries
  expect(await page.evaluate(() => typeof (Symbol as unknown as { dispose?: unknown }).dispose)).toBe('symbol'); // #29953713 choke-point twin resurrects the well-known after boot
  expect(await page.evaluate(() => typeof (globalThis as { crypto?: { getRandomValues?: unknown } }).crypto?.getRandomValues)).toBe('undefined'); // #29953719 deleted pre-boot
  expect(await page.evaluate(() => Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'reason')?.get)).toBeUndefined(); // #29953721 reason getter deleted pre-boot
  await page.getByPlaceholder('Tank Commander').fill(prodRunName('Safari15', runTag()));
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  // #29953711: the page PAINTED (canvas visible above) with
  // AggregateError deleted pre-boot, and the global is a function
  // again now — that resurrection can only be the index.html
  // inline twin (the start()-time choke point cannot run before
  // the vendor chunk evaluates its `extends AggregateError` sites).
  expect(await page.evaluate(() => typeof (globalThis as { AggregateError?: unknown }).AggregateError)).toBe('function');
  expect(await page.evaluate(() => { const A = (globalThis as { AggregateError: new (e: Iterable<unknown>, m?: string) => Error & { errors: unknown[] } }).AggregateError; const e = new A([new Error('x')], 'probe'); return e.name === 'AggregateError' && e.message === 'probe' && e.errors.length === 1; })).toBe(true);
  // #29953719: after Start, the choke-point emergency fill is live:
  // a 32-byte fill succeeds (identify/keygen would be dead without it).
  expect(await page.evaluate(() => { const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto; if (!c || typeof c.getRandomValues !== 'function') return false; const a = new Uint8Array(32); c.getRandomValues(a); return a.some((x) => x !== 0); })).toBe(true);
  // #29953721: after Start the choke-point reason shim is live — a
  // custom abort reason round-trips verbatim through signal.reason
  // (the bundle's `return s.reason` helpers depend on identity), a
  // default abort() yields an AbortError, live signals read undefined.
  expect(await page.evaluate(() => { const c = new AbortController(); const liveOk = c.signal.reason === undefined; c.abort(); const defOk = (c.signal.reason as Error)?.name === 'AbortError'; const d = new AbortController(); const mine = new Error('probe-abort'); d.abort(mine); const customOk = d.signal.reason === mine; const dbg = `${liveOk}:${defOk}:${customOk}:${typeof Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'reason')?.get}:${String(d.signal.reason)}:${String(c.signal.reason)}`; if (!customOk || !defOk || !liveOk) console.log('REASON-PROBE', dbg); return liveOk && defOk && customOk; })).toBe(true);
  await expect.poll(async () => {
    const t = await page.getByTestId('p2p-status').innerText();
    return /^online:/.test(t) && t.includes('wss');
  }, { timeout: 90_000, message: `Safari<16-surface peer never came online via :8453 WSS\nSTART: ${startLines.join(' | ')}\nERRS: ${errs.join(' | ').slice(0, 1500)}` }).toBe(true);
  expect(startLines.some((l) => l.includes('dialOnly=no') && l.includes('specificCircuit=0')), startLines.join('\n')).toBe(true);
  expect(errs.filter((e) => /UnsupportedListenAddresses/.test(e)), errs.join('\n')).toEqual([]);
  expect(errs.filter((e) => /AbortSignal.*timeout|timeout is not a function|AbortSignal\.any|any is not a function|throwIfAborted is not a function|withResolvers is not a function|findLast is not a function|toSorted is not a function|toReversed is not a function|toSpliced is not a function|\.with is not a function|findLastIndex is not a function|Object\.hasOwn is not a function|\.at is not a function|Promise\.any is not a function|BroadcastChannel is not defined|DOMException is not defined|replaceAll is not a function|\.toHex is not a function|\.toBase64 is not a function|fromHex is not a function|fromBase64 is not a function|Float16Array is not defined|allSettled is not a function|queueMicrotask is not defined|fromEntries is not a function|AggregateError is not defined|Symbol\.dispose|Symbol\.asyncDispose|dispose is not a function|getRandomValues is not a function|crypto.*getRandomValues|Cannot read properties of undefined \(reading 'getRandomValues'\)|reading 'reason'|Illegal invocation.*reason/i.test(e)), errs.join('\n')).toEqual([]);
  const real = realE2eErrors(errs);
  expect(real, real.join('\n')).toEqual([]);
  await ctx.close().catch(() => undefined);
});

// #29953720: a hung/blocked IndexedDB open must not strand Helia.
// The old startIpfsSeed awaited blockstore.open()+datastore.open()
// unbounded; a never-settling open (Safari private-mode quota,
// second-tab version block, wedged IDB factory) meant Helia never
// mounted — no Bitswap handler, no seeding walk, pill stuck at
// `IPFS idle` while gameplay ran fine. This leg replaces
// `window.indexedDB` with a stub whose open() never settles
// BEFORE any app script runs, then loads the /ipfs/<CID>/ subpath:
// the node must still come online via :8453 WSS AND the IPFS pill
// must leave `idle` (in-memory fallback store seeded the page DAG;
// cid flips on walk start) within the seeded poll. Pre-fix the pill
// stayed `IPFS idle` forever (the discriminator).
test('hung IndexedDB open falls back to in-memory stores and still seeds (#29953720)', async ({ browser }) => {
  test.setTimeout(240_000);
  const WSS_ONLY = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await ctx.addInitScript(() => {
    // A request-shaped object whose success/error listeners NEVER
    // fire — the wedged-IDB shape (idb-keyval's wrap() awaits the
    // 'success' event; a bare object without addEventListener
    // throws synchronously instead, which the OLD catch already
    // handled — only a silent request strands the open).
    const hungReq = {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
      onblocked: null,
      onupgradeneeded: null,
    };
    const stub = {
      open: () => hungReq,
      deleteDatabase: () => hungReq,
      databases: async () => [],
    };
    try { Object.defineProperty(window, 'indexedDB', { value: stub, configurable: true }); } catch { /* fall through */ }
  });
  const page = await ctx.newPage();
  const errs: string[] = [];
  page.on('pageerror', (e) => errs.push(`pageerror: ${e.message} :: ${(e.stack ?? '').split('\n')[1]?.trim().slice(0, 200) ?? ''}`));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); });
  // The hermetic in-spec HTTPS server pattern (BUG-13 leg above):
  // plain `vite preview` 404s /ipfs/<CID>/ subpaths, which would
  // strand this leg at the HomeScreen. Serve dist under the fake
  // CID subpath so pageCidFromLocation flips seeded on walk start.
  const { createServer } = await import('node:https');
  const { readFile } = await import('node:fs/promises');
  const { existsSync } = await import('node:fs');
  const { extname, join } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const certDir = mkdtempSync(join(tmpdir(), 'tank2tank-idbhang-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', join(certDir, 'key.pem'), '-out', join(certDir, 'cert.pem'), '-days', '2', '-nodes', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'], { stdio: 'ignore' });
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml' };
  const httpsServer = createServer({ key: await readFile(join(certDir, 'key.pem')), cert: await readFile(join(certDir, 'cert.pem')) }, async (req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url ?? '/', 'https://x').pathname);
      if (p === '/ipfs' || p.startsWith('/ipfs/')) p = p.replace(/^\/ipfs\/[^/]+/, '') || '/';
      if (p.endsWith('/')) p += 'index.html';
      const file = join(process.cwd(), 'dist', p);
      if (!existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
      res.end(await readFile(file));
    } catch { res.writeHead(500); res.end('error'); }
  });
  await new Promise<void>((r) => httpsServer.listen(0, '127.0.0.1', r));
  const port = (httpsServer.address() as { port: number }).port;
  const base = `https://127.0.0.1:${port}`;
  try {
  await page.goto(`${base}/ipfs/bafybeife6ilqyshmcvp5qezsopz4hwyye3g52zuxgl5bnm3yksguwba4fe/?bootstrap=${encodeURIComponent(WSS_ONLY)}`);
  expect(await page.evaluate(() => typeof (window as unknown as { indexedDB?: { open?: unknown } }).indexedDB?.open)).toBe('function');
  // Stub-liveness probe (discriminator hygiene): the hung stub must
  // actually HANG or the leg passes vacuously on any build. A real
  // open() request fires 'success'; our stub never does.
  const stubHangs = await page.evaluate(async () => {
    const r = (window as unknown as { indexedDB: { open(n: string, v: number): { addEventListener(t: string, f: () => void): void } } }).indexedDB.open('probe', 1);
    return await Promise.race([
      new Promise<string>((res) => { r.addEventListener('success', () => res('resolved')); r.addEventListener('error', () => res('error')); }),
      new Promise<string>((res) => setTimeout(() => res('hung'), 400)),
    ]);
  });
  expect(stubHangs, 'IDB stub must hang (else this leg is vacuous)').toBe('hung');
  await page.getByPlaceholder('Tank Commander').fill(prodRunName('IdbHang', runTag()));
  await page.getByRole('button', { name: 'Start Game' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => {
    const t = await page.getByTestId('p2p-status').innerText();
    return /^online:/.test(t) && t.includes('wss');
  }, { timeout: 90_000, message: 'hung-IDB peer never came online via :8453 WSS' }).toBe(true);
  await expect.poll(async () => {
    const pill = await page.getByTestId('ipfs-status').innerText().catch(() => '');
    return pill.length > 0 && !pill.includes('idle');
  }, { timeout: 90_000, message: 'hung-IDB peer pill stayed at IPFS idle — Helia stranded behind the unbounded IDB open' }).toBe(true);
  const real = realE2eErrors(errs);
  expect(real, real.join('\n')).toEqual([]);
  await ctx.close().catch(() => undefined);
  } finally {
    await new Promise<void>((r) => httpsServer.close(() => r()));
  }
});
