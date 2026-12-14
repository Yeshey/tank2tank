# QA Report — Tank2Tank @ `23ef819`

- **Tested Commit:** `23ef819dc85fb4e496ff60f736fa5ee236aadbcd` (branch `t3/8d4c556c`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-8d4c556c-6fc5943bc6bc6a4b`). Headline since prior QA (`67a5f49`): BUG-34 Safari fix `c98d89d` — capability-gated circuit listens + `FaultTolerance.NO_FATAL` + feature-gated WebTransport registration in `src/lib/netClient.ts`, + new committed E2E `Safari-class browser (no WebTransport global) comes online via :8453 WSS alone` in `tests/prod-kubo.spec.ts`. No product changes since `c98d89d` except the merge.
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa23-build`/`qa23-visual`/`qa23-p2p`/`qa23-xhost2` (parallel where independent); **`skyloft`** (ARM, `flock -w 300 /tmp/tank2tank-browser.lock`, `nix develop` + `npm ci`) for the skyloft half of cross-host. `hyrulecastle` SSH probe OK (online, RTX 2060, 12 threads).
- **Pinned CID tested:** `bafybeidcchmedwe3fc4pxniovxv37vobhr2seocyn3khd7xpckm554pbrq` — Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ` (kubo/0.43.2); `:8451/bootstrap.json` advertises commit `23ef819` + this CID; gateway `:8181` 200, HTTPS `:8452` 200, in-CID `bootstrap.json` 200 (WebTransport + `:8453` WSS + IPv6 WS). Kubo `pubsub/ls` shows `tank2tank/v1` + `_peer-discovery._p2p._pubsub` (forwarder running).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (deleted close-up forgotten entirely, never referenced).
- **Screenshots:** `latest-23ef819.png` (= `latest.png`, hyrulecastle smoke), `xhost-sky-23ef819.png`, `xhost-castle-23ef819.png`.

## Verdict: **PARTIAL**

Everything the prior QA flagged at product level is now fixed and green: **BUG-34 is fixed** — the committed no-WebTransport E2E passes (node comes `online` over `:8453` WSS alone with `window.WebTransport` deleted, zero errors), unit suite grew 279→**286/286** with the capability-gating pins. Build+lint clean, smoke/mobile/combat **26/26**, prod-Kubo mesh + GAP-1 direct-webrtc + HTTPS/WebTransport + `:8453`-only + Bitswap seeding all pass, and **cross-host `skyloft`↔`hyrulecastle` P2P proven live on this CID** (`remote=1` both ways simultaneously, each peer in the other's scoreboard, identical maze).

The sole remaining defect is the same test-harness bug from last QA, unchanged:

1. **BUG-33 (P1 test, still open) — `p2p.spec.ts` still burns its full 600s budget and fails by timeout after the hit has already landed.** Identical frame to `67a5f49`: shot #1 aligned (`alignErr=0.029`, shell seen), B's notice read "💥 Hit by Alpha!" — but the in-loop hp poll never observed `victimHp < 100` (diag then showed Bravo hp=100 on A's roster), the post-loop counter read returned `now=-1` (latch `base=-1 seen=false`), and the test died at the 600s cap before its exact-66 assert, direct-webrtc poll, screenshots, or zero-error gate. Product legs work; the spec's receipt reads race the global timeout. Because of this, **the exact-66 BUG-32 regression assert is still not proven green by the committed spec** (smoke's injected-surface phase covers single-damage by construction — see below).

No other defects found. This is a test-only blocker to a clean PASS, not a player-facing one.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Build + lint (`npm run build && npm run lint`) | ✅ PASS | hyrulecastle slot `qa23-build`, exit 0 (`tsc -b && vite build` ~10s, eslint clean). Chunk-size warning only (rapier 2.1 MB / libp2p 925 kB / three 697 kB). Also `nix develop` + `npm ci --prefer-offline` on skyloft for cross-host probe ✓. |
| Unit tests | ✅ PASS | **286/286** (9 files) hyrulecastle slot `qa23-build`. netClient 77 (was 70 — BUG-34 capability-gating pins), constants 128, ipfsSeed 28, protocol 14, combat 11, peerId 8, bitswapProbe 7, maze 7, remoteWorld 6. |
| Smoke E2E + visuals | ✅ PASS | hyrulecastle `smoke.spec.ts` 1/1 incl. BUG-29 heading guard, mouse-slew guard (180° in 919ms), BUG-32 injected-surface phase (remote-shell sim leaves hp=100; one claim → 66). Zero uncaught page errors. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nits | `latest-23ef819.png`: diagonal iso view, white fine-grid floor, thick rounded light-gray maze walls, soft shadows, sky-blue rounded tank/turret/dark barrel, treads (wheels read small at zoom), circular radar bottom-right, pill HUDs, HP 66/100 + READY bar, scoreboard top-right. Nits unchanged: wall corners squarer than ref, tank small (~8% frame height, deliberate), HUD denser than ref (P2P pill + IPFS readout — functional, honest), `latest.png` caught mid-hit (red vignette + "Hit by E2E!"). |
| Mobile (390×844 + landscape + rotate + entry) | ✅ PASS (Chromium) | hyrulecastle `mobile-touch.spec.ts` **24/24** as part of 26/26 run, zero errors: screen-relative 8-point stick matrix incl. arbitrary-heading, floating origins, FIRE ≥96px, HUD non-overlap/caps, duplicate-callsign keying. Safari-class path now covered by BUG-34 fix (next row). |
| Combat loop (hit→kill→respawn) | ✅ PASS | `combat-loop.spec.ts` 1/1 hyrulecastle (BUG-29 fix holds). |
| Infinite maze | ✅ PASS | 7/7 maze unit tests; deterministic shared-seed generation; smoke/cross-host peers render the same arena (identical wall layout around spawn in both cross-host screenshots). Long-drive soak not run. |
| Minimap / radar | ✅ PASS | Disc + walls + heading wedge + blips visible in smoke + cross-host screenshots. Contrast nit only. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | Gateway `:8181` 200, HTTPS `:8452` 200, in-CID `bootstrap.json` 200. Both cross-host peers fetched blocks via Helia from the CID gateway (castle `fetched 50`, sky `fetched 30`/`partial seed (28 blocks)` in sequential probes). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | hyrulecastle `prod-kubo-bitswap.spec.ts` passed in the `qa23-p2p` run: B seeded from A with gateway cut, A `blocksServed>0`. |
| Same-host P2P (local relay) | ⚠️ PARTIAL (BUG-33) | Mesh + state + remote hit proven in-log (`Hit by Alpha!`, shot #1 aligned). Committed `p2p.spec.ts` still fails by 600s timeout before its exact-66 / direct-webrtc / zero-error asserts complete. |
| Same-host P2P (prod Kubo) | ✅ PASS | hyrulecastle `prod-kubo.spec.ts` tests 1–5 all passed in the `qa23-p2p` run (5 passed alongside bitswap; only `p2p.spec.ts` failed): mesh through real Kubo incl. GAP-1 direct-`webrtc` upgrade, HTTPS-origin WebTransport mesh + BUG-28 pill-agreement, BUG-13 zero-console, `:8453`-only WSS online. |
| No-WebTransport (Safari-class) start — BUG-34 | ✅ **PASS (fixed)** | hyrulecastle committed E2E `Safari-class browser (no WebTransport global) comes online via :8453 WSS alone` — **passed** in `qa23-p2p` run. Code verified: capability-gated `/p2p-circuit` listens (`circuitListenAddrs` only for dialable underlays), `transportManager: { faultTolerance: FaultTolerance.NO_FATAL }` (`@libp2p/interface`), `webTransport()`/`webRTCDirect()` feature-gated behind `WebTransport`/`RTCPeerConnection` globals. Prior QA repro (`status=error:0` + red `UnsupportedListenAddressesError` overlay) no longer occurs. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ **PASS** | Simultaneous peers on pinned CID via `https://skyloft.tailb6874b.ts.net:8452/ipfs/bafybeid…/`: skyloft peer (flock, `QASky2`) `online:1:webtransport`, `remote=1` at break; hyrulecastle peer (`QACastle2`) `online:2:webtransport,circuit-relay`, `remote=1`, pill `P2P ONLINE 1 player · 1 relay`. Castle screenshot scoreboard lists `QASky2`; sky screenshot shows the remote green tank + `fetched 30`. Both zero page errors. Note: sky pill still read `RELAY ONLY 0 players` at the exact screenshot instant (roster lagging remote-count by one poll) — cosmetic, BUG-28 class, self-corrects. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical wall layout around spawn in both cross-host screenshots; both peers spawn-adjacent staging agrees. No pixel-diff assert. |
| Maintainability audit | ✅ PASS w/ standing nit | No `patch-package`/overrides/fork patches; exact pins (`helia 7.2.1`, `@helia/bitswap 4.0.22`, `libp2p 3.5.6`, `@libp2p/*` split pkgs); grep clean for `TODO/FIXME/as any/@ts-ignore` in `src/`. BUG-34 fix uses upstream `@libp2p/interface` `FaultTolerance` + capability feature-detection — maintained-upstream pattern, no hand-rolled transport hacks. Standing nit unchanged: private tap in `ipfsSeed.ts` (`_updateSentStats` wrap), feature-detected/fail-open/unit-tested. |

## Defects (exact repro, prioritized)

### BUG-33 (P1 test, carried over unchanged) — `p2p.spec.ts` hits, then still burns 600s and dies on receipt reads
```bash
TANK2TANK_SLOT=qa23-p2p /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/p2p.spec.ts tests/prod-kubo.spec.ts tests/prod-kubo-bitswap.spec.ts'
# [p2p remote-hit] shot=1 alignErr=0.029 aimedShells=2 seen=true px=515,140 pb=0.0,0.0
# [p2p remote-hit diag] {"noticeB":"💥 Hit by Alpha!",…,"bravoOnA":{"hp":"100",…},…}
# [p2p remote-fire] B count base=1 (latch base=-1 seen=false) now=-1
# ✘ Test timeout of 600000ms exceeded (1 failed / 6 passed, 10.8m)
# (prod-kubo 5/5 + bitswap 1/1 passed in the same run, incl. the new BUG-34 no-WT spec)
```
Product legs proven in-log (aligned shot #1, B's sim registered the hit, no 100→32 double — BUG-32 fix works live). What still fails is receipt plumbing in the spec: the in-loop `hpB()` poll read ≥100 through its whole window while B's own notice showed the hit and A's roster still showed Bravo hp=100 (state-publish lag vs local hp — the diag frame is self-contradictory, so at least one read path is racing), the latch was never installed on B (`base=-1 seen=false`) so the post-loop read returned `now=-1`, and the 600s global cap fired before the exact-66 assert / direct-webrtc poll / error gate. **Fix (unchanged from prior QA):** (a) widen/repair the in-loop hp observation (poll B's local `hp-value` *and* notice text; the notice is the earliest victim-side receipt), (b) find why the latch never installs on B and read counters *before* any long poll, (c) budget the post-hit phases inside the 600s cap with margin, or split the remote-hit leg into its own test with its own timeout. Keep the exact-`66` and `remoteShellSeen` asserts strict — they are the BUG-32/33 regression guards.

### Standing nit (not a defect) — `ipfsSeed.ts` private-API tap
`_updateSentStats` wrap feature-detects and fails open; unit-tested. Risk bounded to an upstream rename silently zeroing `blocksServed` telemetry at a future pin bump. No action required beyond keeping the unit tests.

### Cosmetic nit (new, trivial) — cross-host sky pill lag
In `xhost-sky-23ef819.png` the sky peer's pill reads `P2P RELAY ONLY 0 players` in the same instant its `remote-count`-equivalent roster already shows the peer (scoreboard had not yet listed QACastle2 either). Castle peer correctly read `P2P ONLINE 1 player`. One-poll roster lag at break instant; BUG-28's roster-floor fix prevents regression to CONNECTING/0 but the pill can still trail the roster by a tick. No action required unless it recurs persistently.

## Prioritized Fixes for the Builder
1. **P1 BUG-33 (test only):** repair `p2p.spec` receipt reads (in-loop hp/notice poll, latch installation, budget split) so the committed spec goes green end-to-end and its exact-66 assert actually executes. This is now the **only** blocker between `PARTIAL` and `PASS` — product hit path needs no change. Suggested probe-first approach: add trace-classified polls (like prod-kubo's) around the hp read so the next QA run gets a classified frame instead of a 600s silent burn.
2. **Keep:** BUG-34 capability-gating + NO_FATAL + committed no-WT E2E (re-verified green this run — the mobile/Safari blocker is closed at product level), BUG-32 guard + smoke injected-surface phase, gossipsub sender/range/seq/dedup hardening, prod-Kubo GAP-1/bitswap/:8453 specs, cross-host method (two hosts loading the pinned HTTPS CID gateway — re-proven this run). Consider committing the QA cross-host probe as a scripted check (`scripts/`).

## Human Requests
- BUG-34 is **fixed** — no human action needed there; a Safari-class browser can now join over `:8453` WSS alone. Lane 0's remaining QA blocker is test-only (BUG-33 above).
- Confirm durable `tank2tank-pubsub-forward.service` remains enabled at boot on skyloft (prod mesh + cross-host depend on it; was live during this audit — `pubsub/ls` showed both topics).
- (No NixOS changes made or needed by QA.)
