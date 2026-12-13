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

// HTTPS-origin regression (QA BUG-1 @ 7eec1f3, fixed #6): peers served
// from an HTTPS origin must connect via the WebTransport bootstrap —
// the old sole ws:// addr is Mixed-Content blocked there. Hermetic by
// default: serves the CURRENT build (dist/, built by the preview
// webServer) over local HTTPS with a self-signed cert (browser context
// ignoreHTTPSErrors). Set TANK2TANK_HTTPS_URL to run against the real
// skyloft gateway + pinned CID instead.
test('two HTTPS-origin browsers mesh through real Kubo (webtransport bootstrap)', async ({ browser }) => {
  test.setTimeout(240_000);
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
    p.on('pageerror', (e) => errs.push(`${n} pageerror: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error') errs.push(`${n} console: ${m.text()}`); });
  }
  const join = async (p: import('@playwright/test').Page, name: string) => {
    await p.goto(base);
    await p.getByPlaceholder('Tank Commander').fill(name);
    await p.getByRole('button', { name: 'Start Game' }).click();
    await expect(p.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  };
  await join(pageA, 'HttpsAlpha');
  await join(pageB, 'HttpsBravo');

  // online via a secure transport (webtransport), never the blocked ws://
  for (const [p, n] of [[pageA, 'A'], [pageB, 'B']] as const) {
    await expect.poll(async () => {
      const t = await p.getByTestId('p2p-status').innerText();
      return /^online:/.test(t) && t.includes('webtransport');
    }, { timeout: 90_000, message: `${n} never came online via webtransport on HTTPS origin` }).toBe(true);
  }
  // mesh both ways through real Kubo
  await expect(pageA.getByTestId('remote-count')).toHaveText('1', { timeout: 90_000 });
  await expect(pageB.getByTestId('remote-count')).toHaveText('1', { timeout: 90_000 });
  // QA BUG-8: pill player count is topic-derived — must agree with remote-count
  for (const [p, n] of [[pageA, 'A'], [pageB, 'B']] as const) {
    await expect.poll(async () => {
      const t = await p.getByTestId('p2p-status').innerText();
      const players = t.split(':')[5];
      return players !== undefined && Number(players) >= 1;
    }, { timeout: 30_000, message: `${n} player count stuck at 0 in live match (BUG-8)` }).toBe(true);
  }
  const real = errs.filter((e) => !/WebGL|GT-|GPU|favicon/i.test(e));
  expect(real, real.join('\n')).toEqual([]);
  await ctxA.close().catch(() => undefined);
  await ctxB.close().catch(() => undefined);
  await new Promise<void>((r) => { httpsServer?.close(() => r()); if (!httpsServer) r(); });
});
