# QA Report — Tank2Tank @ `85b07ea`

- **Tested Commit:** `85b07ea81183f716f1fb6cfb77ca8b2b6fe5e3eb` (merge of `922c781` Lane-0 seed-walk hard-deadline + `709d825`/`f0af5f7` Lane-1 CELL 9→12 openness + `cf47400` pin.sh announce). Branch/worktree = this QA worktree (`pwd > /tmp/tank2tank-qa-wt.txt` first command). Delta vs prior audit `94eb238` PARTIAL: maze CELL 12 / chunk 5×5=60u / boundary ≥4 / braid 0.85, `ipfs provide` once at pin time, seed-walk iterator legs hard-deadlined; unit 594→**599**.
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa85-build`, `qa85-visual`, `qa85-p2p`, `qa85-p2p2`, `qa85-x2`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK at start.
- **Pinned CID tested:** brief/live CID `bafybeievkuvmsomi5egewz5slpvcvwgiourboqexui4ktgnruxbmc45ihy` — `:8451/bootstrap.json` already at commit `85b07ea` with this CID (verify-published == HEAD gate holds); served 200 on `:8181` and `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/`, still pinned at audit end. Delegated routing (`https://delegated-ipfs.dev/routing/v1/providers/<CID>`) returns skyloft Kubo as provider — pin-time `ipfs provide` works.
- **Kubo `/hop`:** present in `Protocols` (`circuit/relay/0.2.0/hop`) at start and end (4th consecutive audit). Local-relay p2p proved `hop=yes` exactly-once + direct `webrtc`.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (only file in `docs/reference/`).
- **Screenshots (committed):** `latest-85b07ea.png` (smoke end-state — see nit), `fps-85b07ea.png` + `fps-85b07ea-mobile.png` (hyrulecastle fps-probe frames, synced back by runner).

## Verdict: **PARTIAL**

Product behaviour at `85b07ea` is strong: build/lint/unit **599/599**, visual batch **36/36** (FPS 59.9 / p95 16.7–16.8 ms desktop+mobile on RTX 2060, combat, mobile-touch, smoke), P2P batch **13/14** (p2p full incl. remote-hit shot#1 alignErr **0.001**, direct `webrtc`, hop=yes exactly-once; prod-kubo-bitswap strict seeding PASS; public-bootstrap 2/2 PASS), and a **clean reciprocal cross-host pair** skyloft↔hyrulecastle on the pinned CID (castle rostered sky +10.9s, sky rostered castle +15.4s, both held to FINAL +241/+246s, direct `webrtc` observed, errors=0 both legs). Two items keep this from PASS: **BUG-QA85-1** — `prod-kubo.spec.ts` "two browsers mesh through real skyloft Kubo" fails its relay poll (`relayPeers === '1'` exact) under the now-default multi-relay fleet: the failure snapshot shows the mesh itself worked (both peers rostered each other, `P2P ONLINE 1 player · 5 relay`), so this is a brittle test predicate newly exposed by the Amino publics (peers now connect to >1 relay), not a mesh failure — but a red gate is a red gate, and it masks the downstream GAP-1/DoH/external-request assertions (prior BUG-QA94-1's DoH-allowlist question therefore remains **unreached/undecided**, not cleared). Also the smoke `latest.png` end-state again shows the injected BUG-34 error pill (carried nit). Visuals: CELL-12 openness landed (spawn frame is open slabs, long sightlines) but the tank still reads small/pale at spawn zoom vs the reference's saturated chunky toy tank — carried Lane-1 nit, not a blocker.

### vs prior audit (`94eb238` PARTIAL)
- **Delta verified:** CELL 12 openness (unit + spawn screenshots), pin-time announce (delegated providers = skyloft for the live CID), seed-walk hard-deadline unit tests in the 599, Bitswap strict seeding still PASS, p2p full PASS, public-bootstrap 2/2 PASS, cross-host reciprocal clean, `/hop` present (4th audit).
- **Changed failure:** prior sole failure was the DoH external-requests assertion at `prod-kubo.spec.ts:156` (mesh completed). This audit the same test fails *earlier* at the `relayPeers===1` poll (60s) — because with `/dnsaddr/` publics in the default list a browser legitimately holds 5 relay connections. The test needs both fixes: `>=1` relay predicate + the still-pending DoH allowlist/gating decision.
- **Tooling noise (not product):** first cross-host pair ran concurrently with the visual/P2P batches — sky leg page-crashed under load and castle roster flapped as foreign test peers churned on the shared forwarder; clean sequential rerun (below) passed flawlessly. Runner fresh-slot `tsc: command not found` recurred (slot without `npm ci`) — rerun with the `npm ci` prefix passed.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa85-build`: `npm ci` + build (chunk-size warnings only) + lint clean + unit **599/599** (11 files). **skyloft** `nix develop` OK (node 24.22.3) for cross-host sky leg. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nits | `fps-85b07ea.png`: elevated iso overview, white fine grid, sparse upright slabs w/ soft shadows (CELL-12 openness ✓ — most of frame is open floor), pill HUD + circular radar, blue tank w/ dark tracks. Nits: tank still small/pale-blue at spawn zoom vs reference saturated chunky toy tank (domed turret, thick short barrel, tall corner wheels in continuous band read weakly at ~8–10% frame height); walls still grey-cream/thick vs reference slim slabs. `latest-85b07ea.png` end-state shows injected BUG-34 `UnsupportedListenAddressesError` pill (test injection overwrites beauty shot). Zero console/page errors in passing legs. |
| Infinite maze | ✅ PASS | Maze unit tests in 599; BUG-28 agreement phase PASS in p2p (+3.9s). CELL 12 / braid 0.85 / boundary ≥4 preserved connectivity. |
| Minimap / radar | ✅ PASS | Circular radar in desktop+mobile screenshots; mobile-touch radar asserts pass in 36/36. |
| Combat (local) | ✅ PASS | `combat-loop.spec.ts` + `smoke.spec.ts` (mouse-slew 180°/918ms) in 36/36 visual batch, zero page errors. |
| Smoke (respawn cycle) | ✅ PASS | In 36/36 batch. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop `{median 16.7ms, 59.9fps, p95 16.8ms, dpr 1.5, ANGLE RTX 2060}`; mobile 390×844 `{59.9fps, p95 16.7ms}`; drive-probe 59.9fps. Meets ≥55fps / p95≤20ms. |
| Mobile touch | ✅ PASS | `mobile-touch.spec.ts` in 36/36 (screen-relative floating sticks, rotation, busy-arena caps, pill no-clip, bug34 hint). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8181` and `:8452` both 200 (3592B index, relative `./assets/...`); CID still pinned at audit end; delegated routing returns skyloft provider for this CID. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS: B seeded from A alone (gateway cut), A `blocksServed>0`, zero errors. Cross-host castle leg: 51 blocks fetched. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` full PASS: both-online +3.9s, mesh+roster+BUG-28 +3.9s, generic-fire +5.9s, avenue +13.5s, **remote-hit shot#1 alignErr 0.001 seen=true**, direct `webrtc`, hop=yes exactly-once +38.0s. |
| Same-host P2P (prod Kubo) | ❌ FAIL (test predicate, mesh OK) | `prod-kubo.spec.ts` "two browsers mesh" FAIL ×2 runs (batch + isolated rerun): `B never connected to Kubo relay` at line 84 — poll requires `relayPeers==='1'`; failure snapshot shows `P2P ONLINE 1 player · 5 relay · webtransport + wss + circuit-relay` and both callsigns rostered. Other 9/10 prod-kubo legs PASS (HTTPS-origin, bootstrap.json BUG-13, WSS-only, Safari/WebKit/hung-IDB). See BUG-QA85-1. |
| Public-fleet slice | ✅ PASS | `public-bootstrap.spec.ts` 2/2 PASS: skyloft REMOVED → publics entry meshes; delegated-routing providers in browser context. Live delegated query for audited CID = skyloft. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (reciprocal, clean rerun) | Simultaneous `cross-host-probe.mjs` pair on pinned CID, 240s hold, **no concurrent batches**: `QACastle85b` rostered `QASky85b` **+10.9s**, held to FINAL +241.1s (rostered=true, 51 blocks, errors=0, rc=0); `QASky85b` rostered castle **+15.4s**, held to FINAL +246.5s (direct `webrtc`, errors=0). First pair (concurrent with other batches) flapped/crashed sky leg — load/tooling artefact, superseded by clean rerun. |
| Maze agreement between peers | ✅ PASS | BUG-28 phase in p2p + shared-seed unit tests + cross-host reciprocal rostering. |
| Maintainability audit | ✅ PASS | No `patch-package`/`patches/`/overrides/`file:` deps (checked `package.json`); exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/*` exact). Fleet uses upstream surfaces only (libp2p dnsaddrResolver, `@helia/http` delegatedRouters). No js-libp2p patch. Seed-walk deadlines are guards around upstream calls, not protocol forks. |

## Defects (exact repro, prioritized)

### BUG-QA85-1 (P1 test) — prod-kubo relay poll requires exactly 1 relay; fleet peers hold 5
```bash
TANK2TANK_SLOT=qa85-p2p /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npm run test -- --run && \
           TANK2TANK_E2E_PORT=41786 npx playwright test tests/p2p.spec.ts tests/prod-kubo.spec.ts tests/prod-kubo-bitswap.spec.ts tests/public-bootstrap.spec.ts'
# 13 passed, 1 failed: tests/prod-kubo.spec.ts:34 'two browsers mesh through real skyloft Kubo'
#   Error: A never connected to Kubo relay (batch) / B never connected (isolated rerun, qa85-p2p2)
#   at tests/prod-kubo.spec.ts:80/84 — predicate: /^online:/ && t.split(':')[4] === '1'  (60s poll)
# Failure snapshot (page B): 'P2P ONLINE 1 player · 5 relay · webtransport + wss + circuit-relay',
#   scoreboard lists BOTH namespaced callsigns → mesh+roster succeeded; relayPeers was 5, not 1.
```
Root cause: `DEFAULT_BOOTSTRAP` now includes skyloft WT/WS **plus** 4 Amino `/dnsaddr/` publics; `refreshPeers` (`src/lib/netClient.ts:2261`) counts every bootstrap-peer connection as a relay, so `relayPeers` legitimately reads 5. The test's exact-`'1'` predicate (written pre-fleet) can never pass once publics connect — and because it throws first, the GAP-1 direct-webrtc leg and the external-requests (DoH) assertion at line ~156 never run in this test. **Fix:** change predicate to `>= 1` (parse int) at lines 80/84, then re-decide BUG-QA94-1 (narrow DoH allowlist vs gated publics) so the tail assertions actually execute. Note the HUD honesty point is fine — "5 relay" is truthful; only the test is wrong.

### Watch (P2 host/tooling) — runner slots still need `npm ci` before build
Fresh slot `qa85-p2p2` rerun without `npm ci` died `sh: line 1: tsc: command not found`; with prefix it ran. Same class as prior audits. Runner-side fix: always `npm ci` in-slot or document loudly. Not product.

### Watch (P2 host) — `/hop` durability still config-unproven
`/hop` present at start and end (4th consecutive audit) but still incidental (AutoNAT), not config-pinned. Keep human watcher request open. Not blocking: prod mesh + cross-host pass via WebTransport/WSS even in no-hop case (host-no-hop classification path exists).

### Nit (P3, carried) — smoke `latest.png` end-state is the injected-error pill
`tests/smoke.spec.ts:969` screenshots `latest.png` after BUG-34 injection (`UnsupportedListenAddressesError` pill, HP 66/100, "Hit by E2E!"). Assertion behaviour correct; screenshot timing wrong for visual judgment. Fix: capture clean arena earlier / clear error + re-shot. Judge visuals from `fps-85b07ea.png`.

### Nit (P3, carried) — tank silhouette vs reference at spawn zoom
Openness now matches reference (sparse slabs). Remaining vs `arena-view.jpg`: tank reads pale/small at spawn zoom (reference: saturated medium-blue, chunky, domed turret, thick short barrel, tall corner wheels filling continuous charcoal band); walls still cream/thick vs slim grey reference slabs. Lane-1 spawn-zoom remodel slice, not a blocker.

## Cleared / holding since `94eb238`
- ✅ CELL-12 openness verified (unit 599 incl. maze spacing tests + screenshots); pin-time announce live (delegated providers = skyloft for `85b07ea` CID); seed-walk hard-deadline tests green; Bitswap strict PASS; p2p full PASS (alignErr 0.001); public-bootstrap 2/2; FPS 59.9 both viewports; cross-host reciprocal clean (240s both legs); `/hop` present (4th audit).
- ⚠️ DoH/external-requests question (BUG-QA94-1) **not cleared** — the prod-kubo test now fails earlier at BUG-QA85-1 before reaching it. Fix BUG-QA85-1 first, then decide QA94-1 explicitly.

## Prioritized Fixes for the Builder
1. **BUG-QA85-1:** relax prod-kubo relay poll to `relayPeers >= 1` (lines 80/84) — mesh works, predicate predates the fleet. Then re-run to expose/decide the DoH external-requests assertion (BUG-QA94-1, still open).
2. **Smoke screenshot timing (nit):** clean `latest.png` before BUG-34 injection.
3. **Host/Kubo watcher (human):** make AutoNAT Public + `/hop` config-durable (watch item, 4th audit).
4. **Runner tooling:** fold `npm ci` into fresh-slot path in `tank2tank-run-remote.sh`.
5. **Lane 1:** tank silhouette at spawn zoom (saturated blue, domed turret, corner-wheel/band read) + slimmer/greyer walls; keep CELL-12 openness.
6. **Keep (regression-guard):** fps asserts; `verify-published`==HEAD gate — live pointer already at `85b07ea`.

## Human Requests
- **Lane 0:** BUG-QA85-1 predicate fix (`relayPeers>=1`), then the still-open BUG-QA94-1 DoH policy decision — every default join leaks dnsaddr TXT lookups to Cloudflare/Google DoH; pick intended behaviour explicitly once the gate can reach that assertion again.
- **Host/Kubo watcher:** `/hop` held 4th consecutive audit — make it config-durable across restarts.
- **Runner owner:** fresh slots need `npm ci` before build (`tsc: command not found` recurred) — fold into runner or document the prefix.
- **Lane 1:** smoke `latest.png` timing nit + tank/wall silhouette vs `arena-view.jpg` at spawn zoom (openness now correct, keep it).
