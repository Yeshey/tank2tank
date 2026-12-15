/**
 * Pure helpers for the BUG-2 live Bitswap proof
 * (`tests/prod-kubo-bitswap.spec.ts`), extracted so the spec's
 * fail-fast classification is unit-testable without importing the
 * Playwright spec (which registers tests on import).
 *
 * QA @002970d BUG-2 detail: peer B's page-load fetches were SEEN
 * (27 URL hits) but `abortedBlocks` stayed 0 and B's walk logs were
 * empty for the full 300s seeded poll — the gateway-cut abort route
 * never engaged on the fetches that matter, so the run burned its
 * whole budget proving nothing. B's walk starts on page load
 * (independent of mesh), so its first bare-CID block fetch must hit
 * the abort route within seconds; the generous window below leaves
 * ample room for a heavily loaded host before classifying the run
 * as fail-fast with a trace.
 */
export const BITSWAP_ABORT_FAILFAST_MS = 120_000;

/**
 * True when the gateway-cut has provably not engaged: no aborted
 * block fetch after more than the fail-fast window since B joined.
 * Invalid elapsed inputs (NaN / ±Infinity) never classify as
 * stalled — a broken clock must not fail a run that may be healthy.
 */
export function bitswapAbortStalled(elapsedMs: number, abortedBlocks: number): boolean {
  return abortedBlocks === 0 && Number.isFinite(elapsedMs) && elapsedMs > BITSWAP_ABORT_FAILFAST_MS;
}

/**
 * QA @002970d residual nit: the bitswap spec hard-coded gateway
 * `http://127.0.0.1:8181` with no override. Normalises an env-provided
 * gateway: trims whitespace + trailing slashes (route patterns and
 * URL joins stay exact), falls back to the Kubo :8181 default for
 * empty/invalid input.
 */
export function normalizeKuboGateway(raw: string | undefined): string {
  const fallback = 'http://127.0.0.1:8181';
  const v = (raw ?? '').trim().replace(/\/+$/, '');
  if (!v) return fallback;
  try {
    const u = new URL(v);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return fallback;
  } catch {
    return fallback;
  }
  return v;
}

/**
 * Zero-error gate predicate for the Lane-0 E2E specs (`p2p.spec.ts`,
 * `tests/prod-kubo.spec.ts`) — the Lane-1 smoke un-masking
 * (#29953681, QA BUG-37 lesson) applied to the net specs. Lane-1
 * handed this off explicitly: "Lane-0 `p2p.spec.ts` carries the same
 * `/WebGL/` blanket — handoff noted, not edited here (lane boundary)."
 *
 * The old blanket filter (`!/WebGL|GT-|GPU|favicon/i`) masked EVERY
 * WebGL-prefixed line, including a hard shader-compile failure —
 * `THREE.WebGLProgram: Shader Error … VALIDATE_STATUS false` and the
 * 257× `WebGL: INVALID_OPERATION: useProgram: program not valid`
 * follow-ons sailed through two audits (BUG-37). Now only NAMED
 * driver/process noise is filtered (context-loss notices, GPU
 * process warnings, SwiftShader/software-renderer chatter, GT-*
 * driver banners, favicon) — `Shader Error` / `VALIDATE_STATUS` /
 * `INVALID_OPERATION` lines are NEVER filtered and FAIL the gate.
 * Extra per-spec allowances (e.g. RTC-less `RTCPeerConnection is not
 * defined`, or the prod mesh leg's 404/ERR_FAILED/WebSocket ignore
 * set) are passed as regexes and ORed in — an extra allowance can
 * never re-blanket `/WebGL/`. Pure + unit-tested (the probe below
 * pins: shader lines survive, named noise is dropped, extras don't
 * blanket).
 */
const WEBGL_DRIVER_NOISE_FILTERS: readonly RegExp[] = [
  /WebGL.*(context|lost|warning|info|renderer|vendor)/i,
  /SwiftShader|software.*WebGL|ANGLE.*fallback/i,
];

export function isFilteredE2eError(error: string, extraFilters: readonly RegExp[] = []): boolean {
  if (/GT-|GPU|favicon/i.test(error)) return true;
  if (WEBGL_DRIVER_NOISE_FILTERS.some((re) => re.test(error))) return true;
  return extraFilters.some((re) => re.test(error));
}

export function realE2eErrors(errors: readonly string[], extraFilters: readonly RegExp[] = []): string[] {
  return errors.filter((e) => !isFilteredE2eError(e, extraFilters));
}

/** BUG-QA94-1 (#29953753, QA @94eb238 P1): explicit decision on the
 *  fleet's DoH cost. QA's option (a), implemented NARROWLY: the
 *  `prod-kubo.spec.ts` zero-external-requests gate allowlists ONLY
 *  the three upstream js-libp2p dnsaddrResolver DoH endpoints
 *  (`cloudflare-dns.com/dns-query`, `dns.google/resolve`,
 *  `dns.dnsbycomodo.net/dns-query` — the resolver fallbacks in
 *  installed `@libp2p/utils` `dns.ts`: `[(cloudflare-dns,json),
 *  (dns.google,json),(dns.dnsbycomodo,doh)]`) AND only for the four
 *  fleet TXT names the shipped bootstrap legitimately resolves:
 *  `_dnsaddr.<{sg1,sv15,am6,ny5}>.bootstrap.libp2p.io` (the second
 *  hop of the dnsaddr walk; the first hop `_dnsaddr.bootstrap.
 *  libp2p.io` is likewise admitted so a resolver that walks the
 *  parent is covered). Any other URL on those hosts — a different
 *  name, a different type, a bare host hit — still FAILS the gate:
 *  this is a named, fleet-shaped allowlist, never a blanket host
 *  allow. (Option (b), gating `/dnsaddr/` behind skyloft failure,
 *  was rejected: the publics are deliberate discovery fallbacks
 *  racing alongside skyloft, and gating them would strand the
 *  fly-only leg (`public-bootstrap.spec.ts`) and delete the
 *  fleet's value when skyloft is slow-but-alive. Option (c) is
 *  satisfied by recording the leak here + MEMORY.md: every default
 *  join MAY issue ≤5 TXT lookups naming only the public fleet
 *  hosts — no game/CID/peer data — to the browser's DoH resolver
 *  chain.) Pure (URL string in, boolean out); non-string / garbage
 *  input never matches — never a throw, never a false allow. */
const FLEET_DNSADDR_TXT_NAMES: ReadonlySet<string> = new Set([
  '_dnsaddr.bootstrap.libp2p.io',
  '_dnsaddr.sg1.bootstrap.libp2p.io',
  '_dnsaddr.sv15.bootstrap.libp2p.io',
  '_dnsaddr.am6.bootstrap.libp2p.io',
  '_dnsaddr.ny5.bootstrap.libp2p.io',
]);
const FLEET_DOH_HOSTS: ReadonlySet<string> = new Set([
  'cloudflare-dns.com',
  'dns.google',
  'dns.dnsbycomodo.net',
]);

export function isFleetDnsaddrDohRequest(url: unknown): boolean {
  if (typeof url !== 'string' || !url) return false;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  if (!FLEET_DOH_HOSTS.has(parsed.hostname.toLowerCase())) return false;
  // DoH JSON: ?name=<n>&type=TXT · DoH wire: /dns-query/<base64url>
  // (the name rides base64url-encoded in the path — decode it back
  // rather than regexing the encoded blob).
  const name = parsed.searchParams.get('name');
  if (name !== null) {
    const type = parsed.searchParams.get('type');
    return (type === null || type.toUpperCase() === 'TXT') && FLEET_DNSADDR_TXT_NAMES.has(name.toLowerCase());
  }
  const wire = /^\/dns-query\/([A-Za-z0-9_-]+)$/.exec(parsed.pathname)?.[1];
  if (wire) {
    try {
      const bytes = Uint8Array.from(atob(wire.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      const text = new TextDecoder().decode(bytes);
      // DNS wire format after the 12-byte header: length-prefixed labels.
      let i = 12;
      let host = '';
      while (i < bytes.length && bytes[i] !== 0) {
        const len = bytes[i];
        host += `${host ? '.' : ''}${text.slice(i + 1, i + 1 + len)}`;
        i += 1 + len;
      }
      return FLEET_DNSADDR_TXT_NAMES.has(host.toLowerCase());
    } catch { return false; }
  }
  return false;
}

/** DELEGATED-R1 (#29953757): the second admitted fleet class.
 *  #29953750 wired `https://delegated-ipfs.dev` as a fallback Helia
 *  router (`delegatedRouters` in ipfsSeed.ts, via upstream
 *  `@helia/delegated-routing-v1-http-api-client`), so a DEFAULT-boot
 *  join legitimately issues routing/v1 provider queries there —
 *  the prod-kubo zero-external gate must admit exactly that class
 *  or the mesh leg reds itself (BUG-QA85-1's masking class, now on
 *  the external-requests axis). NARROW like the DoH allowlist: host
 *  exactly `delegated-ipfs.dev`, https only, pathname exactly
 *  `/routing/v1/providers/<CID>` (one non-empty segment, base32/
 *  base58 CIDv0 `Qm…` or CIDv1 `bafy…`/`bafk…` shape — the segment
 *  is a content address, never arbitrary path). Every other
 *  delegated-ipfs.dev URL (root, other routing verbs, lookalike
 *  hosts, http downgrade, extra path segments) still FAILS the
 *  gate. Note: this ADMITS the category for the test gate — the
 *  product wiring (deadline-gated fallback router, skyloft-first)
 *  lives in ipfsSeed.ts and is pinned there. Pure; never throws,
 *  never a false allow on garbage. */
export function isDelegatedRoutingRequest(url: unknown): boolean {
  if (typeof url !== 'string' || !url) return false;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.hostname.toLowerCase() !== 'delegated-ipfs.dev') return false;
  const m = /^\/routing\/v1\/providers\/([A-Za-z0-9]+)$/.exec(parsed.pathname);
  if (!m) return false;
  const cid = m[1];
  return /^Qm[1-9A-HJ-NP-Za-km-z]{44,}$/.test(cid) || /^baf[ky][a-z2-7]+$/.test(cid);
}

/** The subset of observed external request URLs that is NOT admitted
 *  fleet traffic — deliberately-named public-fleet discovery only:
 *  the dnsaddr DoH class (BUG-QA94-1) and the delegated-routing
 *  provider-query class (DELEGATED-R1, #29953757). What the
 *  `prod-kubo.spec.ts` zero-external gate asserts empty. Skyloft
 *  URLs stay admitted by the caller (its existing filter); this
 *  helper only removes the two fleet classes above. Pure +
 *  unit-pinned. */
export function nonFleetExternalRequests(urls: readonly string[] | null | undefined): string[] {
  return (urls ?? []).filter((u) => !isFleetDnsaddrDohRequest(u) && !isDelegatedRoutingRequest(u));
}

/** GAP-1 / BUG-35 (#29953688): host-state-aware verdict for the
 *  prod-Kubo direct-WebRTC leg of `tests/prod-kubo.spec.ts` test 1.
 *  Skyloft Kubo's `/libp2p/circuit/relay/0.2.0/hop` registration
 *  FLIPS with AutoNAT reachability (live-probed: present in
 *  #29953685, `/stop`-only again in #29953686/#29953688) — on a
 *  no-hop relay NO browser client can obtain a reservation or
 *  DCUtR-signal, so the old unconditional 120s `webrtc`-label poll
 *  burned its full budget then failed with a look-alike
 *  client-bug message. This pure classifier reads the harvested
 *  `[netClient] specific circuit listens deferred …: yes|no`
 *  identify-evidence lines (both peers):
 *  - either peer says `yes` → hop is proven → the strict
 *    direct-webrtc assertion applies (pass requires the label);
 *  - BOTH peers say `no` AND mesh held (`remote-count=1` both
 *    ways, asserted before this verdict) → host-no-hop: the leg
 *    is classified host-blocked INSTEAD of failing (the caller
 *    logs it loudly + REQUIRES `TANK2TANK_REQUIRE_HOP=1` to force
 *    the strict failure, so CI/QA can still demand hop).
 *  - anything else (no evidence yet, mixed/missing lines) → keep
 *    polling: evidence absence is never a pass.
 *  Pure (log lines in, verdict out) + unit-pinned; the spec feeds
 *  it the trace arrays it already harvests. */
/** GAP-1/#29953689: exact-token direct-webrtc check on a p2p-status
 *  transports field (`webtransport,webrtc-direct,…`). A substring
 *  `includes('webrtc')` would match the `webrtc-direct` token — a
 *  browser<->Kubo conn, NOT a browser<->browser DCUtR upgrade —
 *  silently passing the GAP-1 assertion on a relay-only mesh.
 *  Tokens are comma-separated (`transportLabel` emits exact labels);
 *  only the exact `webrtc` token counts. Pure (string in, boolean
 *  out) + unit-pinned; both net specs consume it. */
/** BUG-QA686-2 (#29953714): per-run namespaced callsigns for the
 *  prod-Kubo multi-peer legs. QA ran parallel slots against the
 *  SHARED skyloft Kubo pubsub forwarder — each slot's peers
 *  announced into every other slot's roster, so the old exact
 *  `remote-count === '1'` asserts timed out at remote=3–5 through
 *  no fault of the client under test. Pairing a unique run tag
 *  into both callsigns of one test and then asserting roster
 *  MEMBERSHIP (below) instead of roster SIZE makes the legs
 *  immune to foreign peers: a test only ever looks for its own
 *  two names, and foreign tenants are simply not its business.
 *  Names respect the HomeScreen 20-char input cap; the run tag is
 *  sanitised to alphanumerics and truncated so the A/B suffix
 *  always survives (distinct peers ⇒ distinct names). */
export function prodMeshNames(runTag: string | null | undefined): { a: string; b: string } {
  const core = (typeof runTag === 'string' ? runTag : '').replace(/[^A-Za-z0-9]/g, '').slice(0, 17);
  return { a: `P${core}A`.slice(0, 20), b: `P${core}B`.slice(0, 20) };
}

/** BUG-QA243-3 (#29953717): per-run namespaced callsign for a
 *  SINGLE-peer prod-Kubo leg (the Safari/HTTPS/WebKit/WSS legs).
 *  The multi-peer legs got `prodMeshNames` (#29953714) but the seven
 *  single-peer legs still joined the SHARED Kubo forwarder with
 *  FIXED callsigns (`BootAlpha`, `WssAlpha`, `SafariAlpha`, …) — QA
 *  @243d33e observed exactly those names accumulating as stale
 *  roster tenants (`Pmxodx…`, `BootAlpha`, `WssAlpha`,
 *  `SafariAlpha`, …) in every parallel slot's scoreboard. A fixed
 *  name is a shared identity across runs/slots: two concurrent
 *  `BootAlpha` peers are indistinguishable in a roster, and a
 *  leftover `BootAlpha` from a dead slot reads as a live tenant.
 *  Suffixing the leg's readable prefix with the run tag (same
 *  sanitisation + 20-char HomeScreen cap as `prodMeshNames`) keeps
 *  the name recognisable in traces while making every run's peer
 *  unique — foreign-tenancy noise can no longer be confused with
 *  (or collide with) this run's peer. Pure + unit-pinned. */
export function prodRunName(prefix: string | null | undefined, runTag: string | null | undefined): string {
  const p = typeof prefix === 'string' ? prefix.replace(/[^A-Za-z0-9]/g, '') : '';
  const core = (typeof runTag === 'string' ? runTag : '').replace(/[^A-Za-z0-9]/g, '');
  const room = Math.max(0, 20 - p.length);
  return `${p}${core.slice(0, room)}`.slice(0, 20);
}

/** How many of `names` appear in a scoreboard text snapshot
 *  (`innerText` of the `data-testid="scoreboard"` div, whose rows
 *  carry each fighter's callsign). BUG-QA686-2: the prod-Kubo
 *  multi-peer legs assert THIS (===1 for the partner name, on
 *  each peer) instead of `remote-count === '1'`, which foreign
 *  tenants on the shared Kubo forwarder break at 3–5. Counting
 *  distinct requested names (not occurrences) so a duplicated
 *  row cannot inflate the result; missing/non-string text = 0 —
 *  never a throw, never a false pass. */
export function rosterContainsNames(scoreboardText: unknown, names: readonly string[] | null | undefined): number {
  if (typeof scoreboardText !== 'string' || !scoreboardText) return 0;
  const wanted = [...new Set((names ?? []).filter((n) => typeof n === 'string' && n.length > 0))];
  return wanted.filter((n) => scoreboardText.includes(n)).length;
}

/** BUG-QA85-1 (#29953756, QA @85b07ea P1): `relayPeers>=1` check on a
 *  `p2p-status` snapshot
 *  (`state:peers:transports:peerId:relayPeers:playerPeers:…`, the
 *  hidden span in GameScene.tsx — field 4, 0-based `[4]`, is
 *  relayPeers). The prod-Kubo mesh leg pinned the EXACT string
 *  `'1'`, which only held while skyloft was the sole bootstrap: the
 *  #29953750 public fleet made a default join dial the 4 Amino
 *  bootstrappers too, so the field legitimately reads `5`
 *  (QA snapshot: `P2P ONLINE 1 player · 5 relay` while both peers
 *  rostered each other) and the poll burned its full 60 s after
 *  the mesh had already succeeded — masking every downstream
 *  assertion (GAP-1, the DoH/external gate, the zero-error gate)
 *  behind a red leg. Membership past the first is not this test's
 *  business: the leg NEEDS "at least one bootstrap/relay
 *  connection", i.e. field-4 integer >= 1. Garbage / missing /
 *  non-integer fields read 0 — never a throw, never a (>=1) pass;
 *  a suffixed token (`1x`) is not an integer count and reads 0
 *  (Number('1x') would be NaN anyway; explicit regex keeps `1e3`/
 *  `0x10` from parsing as counts). The `online:` prefix is pinned
 *  separately by the caller (unchanged) so a connecting snapshot
 *  with a stale relay count can never satisfy the leg. Pure + unit-
 *  pinned; `p2p.spec`'s hermetic local-relay leg keeps its exact
 *  asserts (its relay is sole-bootstrap by construction). */
export function p2pStatusRelayPeersAtLeastOne(statusText: string | null | undefined): boolean {
  if (typeof statusText !== 'string') return false;
  const field = statusText.split(':')[4];
  if (field === undefined || !/^-?\d+$/.test(field)) return false;
  return Number(field) >= 1;
}

export function hasDirectWebrtcTransport(transportsField: string | null | undefined): boolean {
  // BUG-39 (#29953694): a status read before first emit hands back
  // undefined; missing field = no direct transport proven, never a throw.
  return (typeof transportsField === 'string' ? transportsField : '').split(',').map((s) => s.trim()).includes('webrtc');
}

export type Gap1Verdict = 'upgraded' | 'host-no-hop' | 'keep-polling' | 'hop-yes-no-upgrade';
/** Latest settled hop evidence in ONE peer's trace (its LAST
 *  `deferred …: yes|no` line), or null when none settled yet.
 *  Kubo's `/hop` FLIPS with AutoNAT, so a peer that first identifies
 *  hop=yes can later identify hop=no (and the reverse) — pooling
 *  every line ever seen (the pre-#29953715 flat `includes('yes')`)
 *  lets ONE stale early `yes` mask a settled `no` on both peers
 *  forever (the whole 120s poll then burns as a fake client
 *  failure), and one stale `no` + one fresh `no` faked host-no-hop
 *  while hop was actually back. Per-peer LATEST is the current
 *  host state. Pure + unit-pinned. */
export function latestHopEvidence(lines: readonly string[] | null | undefined): 'yes' | 'no' | null {
  let latest: 'yes' | 'no' | null = null;
  for (const l of lines ?? []) {
    if (typeof l !== 'string') continue;
    const m = /specific circuit listens deferred until relay identify: (yes|no)\b/.exec(l)?.[1];
    if (m === 'yes' || m === 'no') latest = m;
  }
  return latest;
}

export function gap1Verdict(lines: readonly string[] | null | undefined, upgraded: boolean): Gap1Verdict {
  if (upgraded) return 'upgraded';
  const evidences = (lines ?? []).filter((l) => typeof l === 'string')
    .map((l) => /specific circuit listens deferred until relay identify: (yes|no)\b/.exec(l)?.[1])
    .filter((v): v is string => v === 'yes' || v === 'no');
  if (evidences.includes('yes')) return 'hop-yes-no-upgrade';
  if (evidences.length >= 2 && evidences.every((v) => v === 'no')) return 'host-no-hop';
  return 'keep-polling';
}

/** GAP-1 per-peer verdict (#29953715): `gap1Verdict` over PAIRED
 *  traces, classifying each peer by its LATEST settled evidence
 *  (`latestHopEvidence`). Both-latest-`no` → host-no-hop (fast
 *  classify, mesh already asserted by the caller); any
 *  latest-`yes` → strict (hop-yes-no-upgrade); anything else
 *  (no settled evidence on some peer, mixed latest) → keep
 *  polling — absence/disagreement is never a pass. A relay flap
 *  mid-poll therefore reclassifies within one poll interval
 *  instead of being masked by the first line each peer logged. */
export function gap1VerdictPaired(linesA: readonly string[] | null | undefined, linesB: readonly string[] | null | undefined, upgraded: boolean): Gap1Verdict {
  if (upgraded) return 'upgraded';
  const latest = [latestHopEvidence(linesA), latestHopEvidence(linesB)];
  if (latest.includes('yes')) return 'hop-yes-no-upgrade';
  if (latest[0] === 'no' && latest[1] === 'no') return 'host-no-hop';
  return 'keep-polling';
}

