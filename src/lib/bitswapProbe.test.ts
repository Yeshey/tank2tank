import { describe, expect, it } from 'vitest';
import { BITSWAP_ABORT_FAILFAST_MS, bitswapAbortStalled, gap1Verdict, gap1VerdictPaired, hasDirectWebrtcTransport, isDelegatedRoutingRequest, isFleetDnsaddrDohRequest, latestHopEvidence, nonFleetExternalRequests, normalizeKuboGateway, p2pStatusRelayPeersAtLeastOne, prodMeshNames, prodRunName, rosterContainsNames } from './bitswapProbe';

describe('bitswapAbortStalled (BUG-2 fail-fast classifier)', () => {
  it('fires only past the window with zero aborts', () => {
    expect(bitswapAbortStalled(BITSWAP_ABORT_FAILFAST_MS + 1, 0)).toBe(true);
    expect(bitswapAbortStalled(BITSWAP_ABORT_FAILFAST_MS, 0)).toBe(false);
    expect(bitswapAbortStalled(0, 0)).toBe(false);
  });

  it('never fires once the gateway-cut engaged (any abort at all)', () => {
    expect(bitswapAbortStalled(BITSWAP_ABORT_FAILFAST_MS + 60_000, 1)).toBe(false);
    expect(bitswapAbortStalled(BITSWAP_ABORT_FAILFAST_MS + 60_000, 27)).toBe(false);
  });

  it('invalid elapsed never classifies as stalled (broken clock ≠ dead cut)', () => {
    expect(bitswapAbortStalled(Number.NaN, 0)).toBe(false);
    expect(bitswapAbortStalled(Number.POSITIVE_INFINITY, 0)).toBe(false);
    expect(bitswapAbortStalled(Number.NEGATIVE_INFINITY, 0)).toBe(false);
  });

  it('window is generous vs the 300s seeded poll it guards', () => {
    expect(BITSWAP_ABORT_FAILFAST_MS).toBeGreaterThanOrEqual(60_000);
    expect(BITSWAP_ABORT_FAILFAST_MS).toBeLessThan(300_000);
  });
});

describe('normalizeKuboGateway (QA @002970d env-override nit)', () => {
  const FALLBACK = 'http://127.0.0.1:8181';

  it('defaults to Kubo :8181 for missing/empty input', () => {
    expect(normalizeKuboGateway(undefined)).toBe(FALLBACK);
    expect(normalizeKuboGateway('')).toBe(FALLBACK);
    expect(normalizeKuboGateway('   ')).toBe(FALLBACK);
  });

  it('accepts http/https overrides and strips trailing slashes', () => {
    expect(normalizeKuboGateway('https://skyloft.tailb6874b.ts.net:8452/')).toBe('https://skyloft.tailb6874b.ts.net:8452');
    expect(normalizeKuboGateway('http://127.0.0.1:8181//')).toBe(FALLBACK);
    expect(normalizeKuboGateway('  http://10.0.0.2:9999  ')).toBe('http://10.0.0.2:9999');
  });

  it('falls back for non-http(s) or unparseable input', () => {
    expect(normalizeKuboGateway('ftp://127.0.0.1:8181')).toBe(FALLBACK);
    expect(normalizeKuboGateway('not a url')).toBe(FALLBACK);
    expect(normalizeKuboGateway('127.0.0.1:8181')).toBe(FALLBACK);
  });
});

// #29953685 (QA BUG-37 lesson, Lane-1 smoke un-mask handed to Lane 0):
// the Lane-0 zero-error gates in p2p.spec/prod-kubo.spec used the same
// `/WebGL/` blanket Lane-1 removed from smoke — a shader-compile
// failure (`THREE.WebGLProgram: Shader Error … VALIDATE_STATUS false`
// + `WebGL: INVALID_OPERATION: useProgram`) sailed through. The pure
// predicate now filters ONLY named driver noise.
describe('realE2eErrors (BUG-37 un-mask: no /WebGL/ blanket)', () => {
  it('shader-compile failures survive the gate (never filtered)', async () => {
    const { realE2eErrors } = await import('./bitswapProbe');
    const shader = "THREE.WebGLProgram: Shader Error 422: 'diffuseColor' : undeclared identifier";
    const validate = 'WebGLProgram: VALIDATE_STATUS false: program not valid';
    const invalid = 'WebGL: INVALID_OPERATION: useProgram: program not valid';
    expect(realE2eErrors([shader, validate, invalid])).toEqual([shader, validate, invalid]);
  });

  it('named driver noise is filtered (context/renderer/SwiftShader/GT/GPU/favicon)', async () => {
    const { realE2eErrors, isFilteredE2eError } = await import('./bitswapProbe');
    const noise = [
      'WebGL context lost',
      'THREE.WebGLRenderer: context was restored',
      'WebGL warning: swapBuffers',
      'ANGLE (NVIDIA) via SwiftShader fallback',
      'software WebGL renderer',
      'GT-1234 GL driver banner',
      'GPU process exited',
      'favicon.ico 404',
    ];
    expect(realE2eErrors(noise)).toEqual([]);
    for (const n of noise) expect(isFilteredE2eError(n)).toBe(true);
  });

  it('plain app errors survive; per-spec extras filter only their own lines (never re-blanket /WebGL/)', async () => {
    const { realE2eErrors } = await import('./bitswapProbe');
    const shader = "THREE.WebGLProgram: Shader Error 422: 'diffuseColor' : undeclared identifier";
    expect(realE2eErrors(['TypeError: x is not a function', shader], [/RTCPeerConnection/i])).toEqual([
      'TypeError: x is not a function',
      shader,
    ]);
    expect(realE2eErrors(['RTCPeerConnection is not defined'], [/RTCPeerConnection is not defined/i])).toEqual([]);
    expect(realE2eErrors(['net::ERR_FAILED'], [/net::ERR_FAILED/i])).toEqual([]);
    expect(realE2eErrors([], [])).toEqual([]);
  });

  it('both Lane-0 specs consume the shared predicate (no blanket left)', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const p2p = readFileSync(resolve(process.cwd(), 'tests/p2p.spec.ts'), 'utf8');
    const prod = readFileSync(resolve(process.cwd(), 'tests/prod-kubo.spec.ts'), 'utf8');
    // The old blanket shape must be gone from both specs…
    expect(p2p).not.toContain('!/WebGL|');
    expect(prod).not.toContain('!/WebGL|');
    expect(p2p).not.toContain('!/WebGL');
    expect(prod).not.toContain('!/WebGL');
    // …and both gates route through realE2eErrors.
    expect(p2p).toContain('realE2eErrors(errorsA)');
    expect(p2p).toContain('realE2eErrors(errorsB)');
    expect(prod).toContain('realE2eErrors(errs)');
  });
});

describe('gap1Verdict (GAP-1 host-state classifier, #29953688)', () => {
  const YES = '[netClient] specific circuit listens deferred until relay identify: yes';
  const NO = '[netClient] specific circuit listens deferred until relay identify: no';
  it('upgraded short-circuits regardless of evidence', () => {
    expect(gap1Verdict([], true)).toBe('upgraded');
    expect(gap1Verdict([NO, NO], true)).toBe('upgraded');
    expect(gap1Verdict([YES], true)).toBe('upgraded');
  });
  it('both peers no-hop (mesh held by caller) => host-no-hop, fast', () => {
    expect(gap1Verdict([NO], false)).toBe('keep-polling'); // one peer only: not yet provable
    expect(gap1Verdict([NO, NO], false)).toBe('host-no-hop');
    expect(gap1Verdict(['noise', NO, 'x', NO], false)).toBe('host-no-hop');
    expect(gap1Verdict([NO, NO, NO], false)).toBe('host-no-hop');
  });
  it('any hop=yes => strict leg (hop-yes-no-upgrade, never a pass)', () => {
    expect(gap1Verdict([YES], false)).toBe('hop-yes-no-upgrade');
    expect(gap1Verdict([YES, NO], false)).toBe('hop-yes-no-upgrade');
    expect(gap1Verdict([NO, YES, NO], false)).toBe('hop-yes-no-upgrade');
  });
  it('no/malformed evidence => keep-polling (absence is never a pass)', () => {
    expect(gap1Verdict([], false)).toBe('keep-polling');
    expect(gap1Verdict(['[netClient] start listens=2 dialOnly=no'], false)).toBe('keep-polling');
    expect(gap1Verdict(['specific circuit listens deferred until relay identify: unknown'], false)).toBe('keep-polling');
    expect(gap1Verdict(['specific circuit listens deferred until relay identify: nope'], false)).toBe('keep-polling');
  });
  // #29953689: the GAP-1 `upgraded` input must be an exact-token
  // check — a substring `includes('webrtc')` matches the
  // `webrtc-direct` token (browser<->Kubo), which would pass GAP-1
  // on a relay-only mesh that never upgraded.
  it('hasDirectWebrtcTransport: exact `webrtc` token only — webrtc-direct never counts (#29953689)', () => {
    expect(hasDirectWebrtcTransport('webrtc')).toBe(true);
    expect(hasDirectWebrtcTransport('webtransport,webrtc')).toBe(true);
    expect(hasDirectWebrtcTransport('circuit-relay, webrtc')).toBe(true); // trimmed
    expect(hasDirectWebrtcTransport('webrtc-direct')).toBe(false);
    expect(hasDirectWebrtcTransport('webtransport,webrtc-direct,wss')).toBe(false);
    expect(hasDirectWebrtcTransport('webtransport,wss')).toBe(false);
    expect(hasDirectWebrtcTransport('')).toBe(false);
    expect(hasDirectWebrtcTransport('xwebrtc')).toBe(false);
  });
  it('both net specs consume the exact-token check (no substring webrtc asserts left)', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    for (const spec of ['tests/prod-kubo.spec.ts', 'tests/p2p.spec.ts']) {
      const src = readFileSync(resolve(process.cwd(), spec), 'utf8');
      expect(src, spec).toContain('hasDirectWebrtcTransport(');
      expect(src, spec).not.toMatch(/\.includes\('webrtc'\)/);
    }
  });
  it('prod-kubo test 1 consumes the verdict (host-no-hop never silent)', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const prod = readFileSync(resolve(process.cwd(), 'tests/prod-kubo.spec.ts'), 'utf8');
    // #29953715: paired per-peer-latest verdict superseded the flat
    // pooled call — pin the paired wiring (and that the flat call is gone).
    expect(prod).toContain('gap1VerdictPaired(traceA, traceB, upgraded)');
    expect(prod).not.toContain('gap1Verdict([...traceA');
    expect(prod).toContain('TANK2TANK_REQUIRE_HOP');
    expect(prod).toContain('[GAP-1] host-no-hop');
  });
});

// BUG-39 (#29953694): missing transports field / missing log lines
// (status read before first emit) must read as "no direct transport
// proven" / keep-polling — never a throw.
describe('BUG-39: hasDirectWebrtcTransport/gap1Verdict tolerate undefined', () => {
  it('hasDirectWebrtcTransport(undefined/null) is false, settled values unchanged', () => {
    expect(hasDirectWebrtcTransport(undefined as unknown as string)).toBe(false);
    expect(hasDirectWebrtcTransport(null as unknown as string)).toBe(false);
    expect(hasDirectWebrtcTransport('webrtc')).toBe(true);
  });
  it('gap1Verdict(undefined) keeps polling; settled evidence still classifies', () => {
    expect(gap1Verdict(undefined as unknown as string[], false)).toBe('keep-polling');
    expect(gap1Verdict(undefined as unknown as string[], true)).toBe('upgraded');
    expect(gap1Verdict([undefined as unknown as string, 'x specific circuit listens deferred until relay identify: no', 'y specific circuit listens deferred until relay identify: no'], false)).toBe('host-no-hop');
  });
});

// #29953715: Kubo /hop flips with AutoNAT mid-run — the flat pooled
// verdict let ONE stale early `yes` mask a settled `no` on both
// peers for the whole 120s poll (and let stale `no`+fresh `no`
// fake host-no-hop while hop was back). Paired verdict: per-peer
// LATEST settled evidence decides; a flap reclassifies next poll.
describe('gap1VerdictPaired + latestHopEvidence (#29953715 per-peer latest)', () => {
  const YES = '[netClient] specific circuit listens deferred until relay identify: yes';
  const NO = '[netClient] specific circuit listens deferred until relay identify: no';
  it('latestHopEvidence takes the LAST settled line per peer; unsettled = null', () => {
    expect(latestHopEvidence([])).toBeNull();
    expect(latestHopEvidence(undefined)).toBeNull();
    expect(latestHopEvidence(['noise', 'specific circuit listens deferred until relay identify: unknown'])).toBeNull();
    expect(latestHopEvidence([YES])).toBe('yes');
    expect(latestHopEvidence([YES, NO])).toBe('no'); // flap yes->no: latest wins
    expect(latestHopEvidence([NO, YES])).toBe('yes'); // flap no->yes: latest wins
    expect(latestHopEvidence([YES, 'noise'])).toBe('yes');
    expect(latestHopEvidence([undefined as unknown as string, NO])).toBe('no');
  });
  it('both-latest-no => host-no-hop even when an early yes line exists (flat verdict masked this)', () => {
    expect(gap1VerdictPaired([YES, NO], [NO], false)).toBe('host-no-hop');
    expect(gap1VerdictPaired([NO, YES, NO], [YES, NO], false)).toBe('host-no-hop');
    // control: the legacy flat helper still misclassifies that shape
    expect(gap1Verdict([YES, NO, NO], false)).toBe('hop-yes-no-upgrade');
  });
  it('any latest-yes => strict; flap back to yes reclassifies within the poll', () => {
    expect(gap1VerdictPaired([YES], [NO], false)).toBe('hop-yes-no-upgrade');
    expect(gap1VerdictPaired([NO], [NO, YES], false)).toBe('hop-yes-no-upgrade');
    expect(gap1VerdictPaired([NO], [YES, NO], false)).toBe('host-no-hop'); // B flapped back to no: both latest no
  });
  it('missing/mixed latest => keep-polling (absence is never a pass); upgraded short-circuits', () => {
    expect(gap1VerdictPaired([], [], false)).toBe('keep-polling');
    expect(gap1VerdictPaired([NO], [], false)).toBe('keep-polling');
    expect(gap1VerdictPaired(undefined, undefined, false)).toBe('keep-polling');
    expect(gap1VerdictPaired([NO], [NO], true)).toBe('upgraded');
    expect(gap1VerdictPaired([], [], true)).toBe('upgraded');
    expect(gap1VerdictPaired([NO, YES], [YES, NO], false)).toBe('hop-yes-no-upgrade'); // A latest yes dominates
  });
});

// BUG-QA686-2 (#29953714): prod-Kubo roster asserts must be
// namespaced per run — parallel QA slots on the shared Kubo
// forwarder inflate remote-count to 3–5.
describe('BUG-QA686-2: prodMeshNames + rosterContainsNames', () => {
  it('namespaces A/B under the run tag, sanitised and within the 20-char input cap', () => {
    expect(prodMeshNames('abc123')).toEqual({ a: 'Pabc123A', b: 'Pabc123B' });
    expect(prodMeshNames('a-b_c!!def')).toEqual({ a: 'PabcdefA', b: 'PabcdefB' });
    expect(prodMeshNames('123456789012345678901234')).toEqual({ a: 'P12345678901234567A', b: 'P12345678901234567B' });
    expect(prodMeshNames(undefined)).toEqual({ a: 'PA', b: 'PB' });
    expect(prodMeshNames(null)).toEqual({ a: 'PA', b: 'PB' });
  });

  it('distinct run tags never collide; A and B always differ', () => {
    const x = prodMeshNames('run111');
    const y = prodMeshNames('run222');
    expect(x.a).not.toBe(y.a);
    expect(x.b).not.toBe(y.b);
    expect(x.a).not.toBe(x.b);
  });

  it('counts distinct requested names present in the scoreboard text', () => {
    const board = 'SCOREBOARD\nPabc123A 0💥\nPabc123B 1💥\nForeignTank 2💥';
    expect(rosterContainsNames(board, ['Pabc123B'])).toBe(1);
    expect(rosterContainsNames(board, ['Pabc123A', 'Pabc123B'])).toBe(2);
    expect(rosterContainsNames(board, ['NoSuchTank'])).toBe(0);
    expect(rosterContainsNames(board, ['Pabc123B', 'Pabc123B'])).toBe(1);
  });

  it('foreign tenants inflating the roster never break membership (the BUG-QA686-2 shape)', () => {
    const { a, b } = prodMeshNames('qa686x');
    // A sees itself + its partner + three foreign slot peers.
    const boardA = `SCOREBOARD ${a} 0💥 ${b} 0💥 OtherSlot1 0💥 OtherSlot2 1💥 QA699Tank 3💥`;
    expect(rosterContainsNames(boardA, [b])).toBe(1);
    // Partner not yet arrived: 0, never a throw.
    expect(rosterContainsNames(`SCOREBOARD ${a} 0💥`, [b])).toBe(0);
  });

  it('missing/non-string scoreboard text reads 0 — never a pass, never a throw', () => {
    expect(rosterContainsNames(undefined, ['PA'])).toBe(0);
    expect(rosterContainsNames(null, ['PA'])).toBe(0);
    expect(rosterContainsNames('', ['PA'])).toBe(0);
    expect(rosterContainsNames('SCOREBOARD PA', undefined)).toBe(0);
  });

  it('both prod-Kubo multi-peer legs consume the namespaced roster assert', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const prod = readFileSync(resolve(process.cwd(), 'tests/prod-kubo.spec.ts'), 'utf8');
    expect(prod).toContain('prodMeshNames(');
    expect(prod).toContain('rosterContainsNames(');
    // The BUG-QA686-2 shape must not come back: exact remote-count=1
    // asserts in the SHARED-Kubo legs (test 1 + HTTPS leg). Hermetic
    // local-relay p2p.spec keeps its exact-1.
    expect(prod).not.toContain("toHaveText('1'");
  });
});

describe('BUG-QA243-3: prodRunName (single-peer prod-Kubo legs namespaced)', () => {
  it('prefixes the readable leg name and appends the run tag within the 20-char cap', () => {
    expect(prodRunName('Boot', 'abc123')).toBe('Bootabc123');
    expect(prodRunName('SafariHttps', 'x9')).toBe('SafariHttpsx9');
    expect(prodRunName('RtcLess', '12345678901234567890')).toBe('RtcLess1234567890123'); // 7+13=20
    expect(prodRunName('Boot', '12345678901234567890')).toBe('Boot1234567890123456'); // 4+16=20
    expect(prodRunName('12345678901234567890', 'abc')).toBe('12345678901234567890'); // prefix fills cap: tag truncated to '' (still unique-by-prefix, never >20)
  });

  it('sanitises both halves and tolerates missing inputs — never throws, never empty-peers collide-safe for real prefixes', () => {
    expect(prodRunName('Saf-ari!', 'a-b_c!!d')).toBe('Safariabcd');
    expect(prodRunName(undefined, 'abc')).toBe('abc');
    expect(prodRunName(null, null)).toBe('');
    expect(prodRunName('Boot', undefined)).toBe('Boot');
    // distinct run tags ⇒ distinct names (the QA243-3 invariant)
    expect(prodRunName('Boot', 'run111')).not.toBe(prodRunName('Boot', 'run222'));
    expect(prodRunName('Boot', 'run111').length).toBeLessThanOrEqual(20);
  });

  it('source guard: zero fixed callsigns and zero remote-count==1 asserts survive in the prod-Kubo specs', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const prod = readFileSync(resolve(process.cwd(), 'tests/prod-kubo.spec.ts'), 'utf8');
    const bitswap = readFileSync(resolve(process.cwd(), 'tests/prod-kubo-bitswap.spec.ts'), 'utf8');
    for (const fixed of ['BootAlpha', 'WssAlpha', 'SafariAlpha', 'RtcLessAlpha', 'SafariHttps', 'WebKitAlpha', 'Safari15Alpha']) {
      // comments may name the old shape; the FILL (join) is what must be namespaced
      expect(prod, fixed).not.toContain(`fill('${fixed}')`);
    }
    expect(prod).toContain('prodRunName(');
    expect(bitswap).not.toContain("join(pageA, 'SeedAlpha')");
    expect(bitswap).not.toContain("join(pageB, 'SeedBravo')");
    expect(bitswap).toContain('prodMeshNames(');
    expect(bitswap).toContain('rosterContainsNames(');
    // the size-based assert that flaked under parallel slots must be gone
    // (the `=== '1'` on the remote-count element specifically)
    expect(bitswap).not.toContain("getByTestId('remote-count').innerText()) === '1'");
    expect(prod).not.toContain("toHaveText('1'");
  });
});

// BUG-QA94-1 (#29953753): explicit DoH decision — the fleet slice's
// dnsaddr TXT lookups are admitted, everything else on those hosts fails.
describe('BUG-QA94-1: isFleetDnsaddrDohRequest (narrow fleet-DoH allowlist)', () => {
  const CF = 'https://cloudflare-dns.com/dns-query';
  const GG = 'https://dns.google/resolve';

  it('admits the shipped fleet TXT lookups on the upstream resolver chain', () => {
    for (const h of ['sg1', 'sv15', 'am6', 'ny5']) {
      expect(isFleetDnsaddrDohRequest(`${CF}?name=_dnsaddr.${h}.bootstrap.libp2p.io&type=TXT`), h).toBe(true);
      expect(isFleetDnsaddrDohRequest(`${GG}?name=_dnsaddr.${h}.bootstrap.libp2p.io&type=TXT`), h).toBe(true);
    }
    expect(isFleetDnsaddrDohRequest(`${CF}?name=_dnsaddr.bootstrap.libp2p.io&type=TXT`)).toBe(true);
    expect(isFleetDnsaddrDohRequest('https://dns.dnsbycomodo.net/dns-query?name=_dnsaddr.sg1.bootstrap.libp2p.io&type=TXT')).toBe(true);
    // case-insensitive name/type; type omitted = resolver default TXT walk
    expect(isFleetDnsaddrDohRequest(`${CF}?name=_DNSADDR.SG1.BOOTSTRAP.LIBP2P.IO&type=txt`)).toBe(true);
    expect(isFleetDnsaddrDohRequest(`${CF}?name=_dnsaddr.ny5.bootstrap.libp2p.io`)).toBe(true);
  });

  it('decodes the wire-format (base64url path) form back to the fleet name', () => {
    // _dnsaddr.sg1.bootstrap.libp2p.io as a DNS wire query (16=TXT,1=IN)
    expect(isFleetDnsaddrDohRequest('https://cloudflare-dns.com/dns-query/AAEAAAABAAAAAAAACF9kbnNhZGRyA3NnMQlib290c3RyYXAGbGlicDJwAmlvAAAQAAE')).toBe(true);
    expect(isFleetDnsaddrDohRequest('https://cloudflare-dns.com/dns-query/AAEAAAABAAAAAAAACF9kbnNhZGRyBGV2aWwHZXhhbXBsZQNjb20AABAAAQ')).toBe(false);
  });

  it('rejects every non-fleet shape on the same hosts (no blanket host allow)', () => {
    expect(isFleetDnsaddrDohRequest(`${CF}?name=example.com&type=TXT`)).toBe(false);
    expect(isFleetDnsaddrDohRequest(`${CF}?name=_dnsaddr.sg1.bootstrap.libp2p.io&type=A`)).toBe(false);
    expect(isFleetDnsaddrDohRequest(`${CF}?name=_dnsaddr.xx9.bootstrap.libp2p.io&type=TXT`)).toBe(false);
    expect(isFleetDnsaddrDohRequest(`${CF}?name=_dnsaddr.sg1.bootstrap.libp2p.io.evil.com&type=TXT`)).toBe(false);
    expect(isFleetDnsaddrDohRequest(`${CF}/`)).toBe(false);
    expect(isFleetDnsaddrDohRequest(`${GG}?name=_dnsaddr.am6.bootstrap.libp2p.io&type=AAAA`)).toBe(false);
    // right name, wrong host = not the resolver chain
    expect(isFleetDnsaddrDohRequest('https://evil-doh.example/dns-query?name=_dnsaddr.sg1.bootstrap.libp2p.io&type=TXT')).toBe(false);
    expect(isFleetDnsaddrDohRequest('https://cloudflare-dns.com.evil.example/dns-query?name=_dnsaddr.sg1.bootstrap.libp2p.io&type=TXT')).toBe(false);
  });

  it('never throws / never admits on garbage input', () => {
    expect(isFleetDnsaddrDohRequest(undefined)).toBe(false);
    expect(isFleetDnsaddrDohRequest(null)).toBe(false);
    expect(isFleetDnsaddrDohRequest('')).toBe(false);
    expect(isFleetDnsaddrDohRequest('not a url')).toBe(false);
    expect(isFleetDnsaddrDohRequest(42)).toBe(false);
  });

  it('nonFleetExternalRequests strips only the fleet class (the QA94-1 shape passes, abuse still fails)', () => {
    const qaShape = [
      'https://cloudflare-dns.com/dns-query?name=_dnsaddr.sg1.bootstrap.libp2p.io&type=TXT',
      'https://cloudflare-dns.com/dns-query?name=_dnsaddr.sv15.bootstrap.libp2p.io&type=TXT',
      'https://dns.google/resolve?name=_dnsaddr.am6.bootstrap.libp2p.io&type=TXT',
      'https://dns.google/resolve?name=_dnsaddr.ny5.bootstrap.libp2p.io&type=TXT',
    ];
    expect(nonFleetExternalRequests(qaShape)).toEqual([]);
    expect(nonFleetExternalRequests([...qaShape, 'https://tracker.example/pixel.gif'])).toEqual(['https://tracker.example/pixel.gif']);
    expect(nonFleetExternalRequests(undefined)).toEqual([]);
    expect(nonFleetExternalRequests(null)).toEqual([]);
  });

  it('source guard: prod-kubo gate consumes the predicate (the allowlist cannot silently rot)', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const prod = readFileSync(resolve(process.cwd(), 'tests/prod-kubo.spec.ts'), 'utf8');
    expect(prod).toContain('nonFleetExternalRequests(');
    expect(prod).not.toContain("!u.includes('cloudflare-dns.com')");
    expect(prod).not.toContain("!u.includes('dns.google')");
  });
});

// DELEGATED-R1 (#29953757): #29953750 wired delegated routing as a
// fallback Helia router, so default joins legitimately query it —
// the zero-external gate must admit exactly that class, narrowly.
describe('DELEGATED-R1: isDelegatedRoutingRequest (narrow delegated-routing allowlist)', () => {
  const LIVE = 'bafybeia6pcbzkazo5hpactre75roqcgclxr7kneyl24h62b5acl2byvwna';
  it('admits the shipped providers/<CID> query shape (live CID + public CID)', () => {
    expect(isDelegatedRoutingRequest(`https://delegated-ipfs.dev/routing/v1/providers/${LIVE}`)).toBe(true);
    expect(isDelegatedRoutingRequest('https://delegated-ipfs.dev/routing/v1/providers/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi')).toBe(true);
  });
  it('admits a CIDv0-shaped provider segment', () => {
    expect(isDelegatedRoutingRequest('https://delegated-ipfs.dev/routing/v1/providers/QmUNLLsPACCz1vLxQVkXqqLX5R1X345qqfHbsf67hvA3Nn')).toBe(true);
  });
  it('rejects every non-providers shape on the same host (no blanket host allow)', () => {
    expect(isDelegatedRoutingRequest('https://delegated-ipfs.dev/')).toBe(false);
    expect(isDelegatedRoutingRequest('https://delegated-ipfs.dev/routing/v1')).toBe(false);
    expect(isDelegatedRoutingRequest('https://delegated-ipfs.dev/routing/v1/providers/')).toBe(false);
    expect(isDelegatedRoutingRequest(`https://delegated-ipfs.dev/routing/v1/providers/${LIVE}/extra`)).toBe(false);
    expect(isDelegatedRoutingRequest('https://delegated-ipfs.dev/routing/v1/peers/QmUNLLsPACCz1vLxQVkXqqLX5R1X345qqfHbsf67hvA3Nn')).toBe(false);
    expect(isDelegatedRoutingRequest('https://delegated-ipfs.dev/routing/v1/providers/not-a-cid!!')).toBe(false);
    expect(isDelegatedRoutingRequest('https://delegated-ipfs.dev/routing/v1/providers/')).toBe(false);
  });
  it('rejects downgrade + lookalike hosts', () => {
    expect(isDelegatedRoutingRequest(`http://delegated-ipfs.dev/routing/v1/providers/${LIVE}`)).toBe(false);
    expect(isDelegatedRoutingRequest(`https://delegated-ipfs.dev.evil.example/routing/v1/providers/${LIVE}`)).toBe(false);
    expect(isDelegatedRoutingRequest(`https://evil-delegated-ipfs.dev/routing/v1/providers/${LIVE}`)).toBe(false);
  });
  it('never throws / never admits on garbage', () => {
    for (const g of [undefined, null, '', 'not a url', 42]) expect(isDelegatedRoutingRequest(g)).toBe(false);
  });
  it('nonFleetExternalRequests strips delegated class too, abuse still fails', () => {
    const delegated = [`https://delegated-ipfs.dev/routing/v1/providers/${LIVE}`];
    expect(nonFleetExternalRequests(delegated)).toEqual([]);
    expect(nonFleetExternalRequests([...delegated, 'https://delegated-ipfs.dev/other/pixel'])).toEqual(['https://delegated-ipfs.dev/other/pixel']);
  });
  it('source guard: gate consumes nonFleetExternalRequests and ipfsSeed wires the router', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const prod = readFileSync(resolve(process.cwd(), 'tests/prod-kubo.spec.ts'), 'utf8');
    expect(prod).toContain('nonFleetExternalRequests(');
    const seed = readFileSync(resolve(process.cwd(), 'src/lib/ipfsSeed.ts'), 'utf8');
    expect(seed).toContain("delegatedRouters: ['https://delegated-ipfs.dev']");
  });
});

// BUG-QA85-1 (#29953756, QA @85b07ea P1): the prod-Kubo mesh leg pinned
// relayPeers === '1' exactly; the #29953750 public fleet makes a default
// join dial skyloft + 4 Amino bootstrappers, so the field legitimately
// reads 5 (QA snapshot `P2P ONLINE 1 player · 5 relay`, mesh succeeded,
// poll still timed out and masked GAP-1 + the DoH/external gate).
// AT-LEAST-ONE is the leg's real requirement.
describe('BUG-QA85-1: p2pStatusRelayPeersAtLeastOne (relayPeers>=1, not ===1)', () => {
  // state:peers:transports:peerId:relayPeers:playerPeers:topicPeers:seeded:served:fetched
  const snap = (relay: string, state = 'online') =>
    `${state}:6:webrtc-direct,webtransport:12D3KooWpeer:${relay}:1:3:1:42:3`;

  it('admits the QA failure shape and every count >= 1 (fleet, not sole-Kubo)', () => {
    expect(p2pStatusRelayPeersAtLeastOne(snap('5'))).toBe(true); // QA @85b07ea exact snapshot shape
    expect(p2pStatusRelayPeersAtLeastOne(snap('1'))).toBe(true); // pre-fleet sole-bootstrap shape still passes
    expect(p2pStatusRelayPeersAtLeastOne(snap('2'))).toBe(true);
    expect(p2pStatusRelayPeersAtLeastOne(snap('17'))).toBe(true);
  });

  it('rejects zero / negative / non-integer field-4 (0 relay = leg not met)', () => {
    expect(p2pStatusRelayPeersAtLeastOne(snap('0'))).toBe(false);
    expect(p2pStatusRelayPeersAtLeastOne(snap('-1'))).toBe(false);
    expect(p2pStatusRelayPeersAtLeastOne(snap('1x'))).toBe(false);
    expect(p2pStatusRelayPeersAtLeastOne(snap('1e3'))).toBe(false);
    expect(p2pStatusRelayPeersAtLeastOne(snap('0x10'))).toBe(false);
    expect(p2pStatusRelayPeersAtLeastOne(snap('team'))).toBe(false);
    expect(p2pStatusRelayPeersAtLeastOne(snap(''))).toBe(false);
    expect(p2pStatusRelayPeersAtLeastOne(snap(' 5'))).toBe(false);
  });

  it('reads only field 4 — a >=1 count elsewhere never passes', () => {
    // peers=9, players=9, served=9 but relayPeers (field 4) = 0
    expect(p2pStatusRelayPeersAtLeastOne('online:9:webrtc:peer:0:9:9:1:9:9')).toBe(false);
    expect(p2pStatusRelayPeersAtLeastOne('online:9:webrtc:peer:9:0:0:0:0:0')).toBe(true);
  });

  it('never throws / never passes on garbage or short input', () => {
    expect(p2pStatusRelayPeersAtLeastOne(undefined)).toBe(false);
    expect(p2pStatusRelayPeersAtLeastOne(null)).toBe(false);
    expect(p2pStatusRelayPeersAtLeastOne('')).toBe(false);
    expect(p2pStatusRelayPeersAtLeastOne('not a status')).toBe(false);
    expect(p2pStatusRelayPeersAtLeastOne('online:6:webrtc')).toBe(false);
    expect(p2pStatusRelayPeersAtLeastOne('online:6:webrtc:peer')).toBe(false);
  });

  it('source guard: prod-kubo consumes the predicate, exact-\'1\' pin cannot return', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const prod = readFileSync(resolve(process.cwd(), 'tests/prod-kubo.spec.ts'), 'utf8');
    expect(prod).toContain('p2pStatusRelayPeersAtLeastOne(t)');
    expect(prod).not.toContain("t.split(':')[4] === '1'");
    // the hermetic p2p.spec keeps its own (sole local relay) exactness untouched
    const p2p = readFileSync(resolve(process.cwd(), 'tests/p2p.spec.ts'), 'utf8');
    expect(p2p).not.toContain('p2pStatusRelayPeersAtLeastOne');
  });
});
