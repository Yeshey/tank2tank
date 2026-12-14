# QA Report — Tank2Tank @ `67a5f49`

- **Tested Commit:** `67a5f49` (`67a5f49 Merge commit 'refs/tank2tank-sprint/build-0a27402aee50c24a56e5dddf3a2adc69'`, branch `t3/b67a4d4d`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-b67a4d4d-cb0cf8b390f65cfe`)
- **Headline changes since prior QA (`eb795a2`):** BUG-32 single-damage remote hits (`d2c7262`, guard in `combat.ts`/`GameScene.tsx` + smoke surface); mouse turret slew π/2→π rad/s for BUG-33 (`24202ab`); BUG-33 `p2p.spec` closed-loop aim + isSpawnClear avenue + in-loop latch (`38facdd`, `a7a29c5` class); gossipsub wire hardening — strict shape (`a7a29c5`), semantic ranges (`cbc4cb8`), sender binding (`3596e20`), stale-seq gate (`64f60f6`), fire dedup by `(peer,seq)` (`02e5e82`); mobile floating sticks/FIRE/quadratic caps + arbitrary-heading screen-relative proofs, scoreboard-row keying, README runbook.
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa67-build`/`qa67-p2p`/`qa67-xhost`/`qa67-xhost2` (parallel sub-agents); **`skyloft`** (ARM, `flock -w 300 /tmp/tank2tank-browser.lock`, `nix develop` + `npm ci`) for the skyloft half of cross-host. `hyrulecastle` SSH probe OK (online, RTX 2060, 12 threads).
- **Pinned CID tested:** `bafybeigeamy7uop7coku6wfuqhc2rsbzekwkcgmlav5ouoyosgywtwo3sq` — Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ` (kubo/0.43.2); `:8451/bootstrap.json` advertises commit `67a5f49` + this CID; gateway `:8181` 200, in-CID `bootstrap.json` 200.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (deleted close-up forgotten entirely).
- **Screenshots:** `latest-67a5f49.png` (= `latest.png`, hyrulecastle smoke), `xhost-sky-67a5f49.png`, `xhost-castle-67a5f49.png`, `noWT-castle-67a5f49.png` (defect repro).

## Verdict: **PARTIAL**

Desktop Chromium is green across the board and the two prior P1s are fixed in product code: BUG-32's double-damage guard is in place (remote hit registers exactly once — B showed "Hit by Alpha!", no 100→32), and BUG-33's aim loop now lands the shot on try #1 in the local-relay spec. Prod-Kubo mesh, GAP-1 direct-WebRTC upgrade, HTTPS/WebTransport, `:8453` WSS-only, and Bitswap seeding all pass; **cross-host `skyloft`↔`hyrulecastle` P2P proven live on this CID with direct `webrtc` on both peers**.

Two defects keep this from PASS — one is a live, user-reported product blocker newly reproduced by QA this run:

1. **BUG-34 (P0/P1, NEW repro, product) — no-WebTransport browsers (Safari/WebKit-class, most mobile) can never start the libp2p node.** With `window.WebTransport` deleted before app scripts (the Safari condition), the peer pins at `error:0` and the game shows its red error overlay with `UnsupportedListenAddressesError … /ip6/…/webtransport/certhash/…/p2p/<KUBO>/p2p-circuit` — even though a perfectly good zero-expiry `:8453` WSS bootstrap is right there in the list. This is exactly the human's mobile report (steering directive 2026-12-14 ~20:15), still **unfixed at `67a5f49`**: `circuitListenAddrs` happily builds `<WT-bootstrap>/p2p-circuit` listens, no `FaultTolerance.NO_FATAL`, no capability gating of `webTransport()` registration. Desktop Chromium masks it (WebTransport present → `/webrtc`+`/p2p-circuit` listens succeed). **A Safari/mobile player gets a dead game.**
2. **BUG-33 (P1 test, narrowed) — `p2p.spec.ts` still burns its full 600s budget and fails by timeout after the hit has already landed.** Shot #1 aligned (`alignErr=0.035`, shell seen), B's notice read "💥 Hit by Alpha!" — but the in-loop hp poll never observed `victimHp < 100` on its read (diag then showed Bravo hp=100 on A's roster), the post-loop counter read returned `now=-1` (page B's counters gone — page restarted by the timeout), and the test died at the 600s cap before its exact-66 assert, direct-webrtc poll, screenshots, or zero-error gate. The product legs work; the spec's receipt reads still race the global timeout. Because of this, **the exact-66 BUG-32 regression assert is still not proven green by the committed spec** (smoke's injected-surface phase + code guard cover single-damage by construction — see below).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Build + lint (`npm run build && npm run lint`) | ✅ PASS | hyrulecastle slot `qa67-build`, exit 0 (`tsc -b && vite build` 7.9s, eslint clean). Chunk-size warning only (rapier 2.1 MB / libp2p 925 kB / three 697 kB). |
| Unit tests | ✅ PASS | **279/279** (9 files, 1.45s) hyrulecastle: constants 128, netClient 70, ipfsSeed 28, protocol 14, combat 11, peerId 8, bitswapProbe 7, maze 7, remoteWorld 6. |
| Smoke E2E + visuals | ✅ PASS | hyrulecastle `smoke.spec.ts` 1/1 incl. BUG-29 heading guard, mouse-slew guard (180° in 923ms), BUG-32 injected-surface phase (remote-shell sim leaves hp=100; one claim → 66). Zero uncaught page errors. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nits | `latest-67a5f49.png` + cross-host shots inspected: diagonal iso view, white fine-grid floor, thick rounded light-gray maze walls, soft shadows, sky-blue rounded tank/turret/dark barrel, treads visible (5 wheels/side read small at zoom), circular radar, pill HUDs, remote nameplates. Nits: wall corners squarer than ref, tank ~8–10% frame height (deliberate), HUD denser than ref, `latest.png` caught mid-hit (red flash + "Hit by E2E!"). |
| Mobile (390×844 + landscape + rotate + entry) | ✅ PASS (Chromium) | hyrulecastle `mobile-touch.spec.ts` **24/24**, zero errors: screen-relative 8-point stick matrix incl. arbitrary-heading, floating origins, FIRE ≥96px, HUD non-overlap/caps, duplicate-callsign keying. ⚠️ Chromium only — the no-WebTransport/Safari-class path is BUG-34 below. |
| Combat loop (hit→kill→respawn) | ✅ PASS | `combat-loop.spec.ts` 1/1 hyrulecastle (BUG-29 fix holds). |
| Infinite maze | ✅ PASS | 7/7 maze unit tests; deterministic shared-seed generation; smoke/p2p/cross-host peers render the same arena (both cross-host screenshots show identical wall layout around spawn). Long-drive soak not run. |
| Minimap / radar | ✅ PASS | Disc + walls + heading wedge + blips visible in smoke + cross-host screenshots; remote peer appears on radar in castle shot. Contrast nit only. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | Gateway `:8181` 200, HTTPS `:8452` 200, in-CID `bootstrap.json` 200 with WebTransport + `:8453` WSS + IPv6 WS. Castle peer fetched **50 blocks** via Helia from the CID gateway in every run. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | hyrulecastle `prod-kubo-bitswap.spec.ts` passed: B seeded from A with gateway cut, A `blocksServed>0`. Cross-host: castle pill `served 7 · fetched 50` after contact with sky peer. |
| Same-host P2P (local relay) | ⚠️ PARTIAL (BUG-33) | Mesh + state + remote hit proven in-log (`Hit by Alpha!`, shot #1). Committed `p2p.spec.ts` still fails by 600s timeout before its exact-66 / direct-webrtc / zero-error asserts complete. |
| Same-host P2P (prod Kubo) | ✅ PASS | hyrulecastle `prod-kubo.spec.ts` **3/3**: mesh through real Kubo incl. GAP-1 direct-`webrtc` upgrade, HTTPS-origin WebTransport mesh + BUG-28 pill-agreement, BUG-13 zero-console, `:8453`-only WSS online. |
| No-WebTransport (Safari-class) start | ❌ **FAIL (BUG-34)** | hyrulecastle Chromium, `QA_NO_WT=1` probe: `status=error:0` + red `UnsupportedListenAddressesError` overlay (`noWT-castle-67a5f49.png`). Never reaches `:8453` WSS. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ **PASS** | Simultaneous peers on pinned CID via `https://skyloft.tailb6874b.ts.net:8452/ipfs/bafybeigea…/`: skyloft peer (flock) `online:2:webtransport,webrtc:…:1:1:2:1:0:30 remote=1 errs=[]`, drove 10.2u, fetched 32 blocks; hyrulecastle peer `online:2:webtransport,circuit-relay:…:1:1:2:1:2:50 remote=1 errs=[]`, `served 7 · fetched 50`, direct-`webrtc` seen mid-run. Both scoreboards list each other; identical maze geometry in both screenshots. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + byte-identical wall layout around spawn in both cross-host screenshots; both peers' poses agree (spawn-adjacent staging). No pixel-diff assert. |
| Maintainability audit | ✅ PASS w/ standing nit | No `patch-package`/overrides/fork patches; exact pins (`helia 7.2.1`, `@helia/bitswap 4.0.22`, `libp2p 3.5.6`); zero `TODO/FIXME/HACK/as any/@ts-ignore` in `src/` (grep clean; only false-positive "overrides" comments). Standing nit unchanged: private tap in `ipfsSeed.ts:123–130` (`_updateSentStats` wrap), feature-detected/fail-open/unit-tested. New gossipsub sender-binding/range/seq/dedup hardening (`3596e20`/`cbc4cb8`/`64f60f6`/`02e5e82`) is pure-code at the protocol boundary — acceptable, no hand-rolled transport hacks. |

## Defects (exact repro, prioritized)

### BUG-34 (P0/P1, NEW repro) — `UnsupportedListenAddressesError` kills node start where WebTransport is absent (Safari/mobile)
```bash
# QA probe (deleted after run): Chromium on hyrulecastle, load pinned CID gateway,
# addInitScript deletes window.WebTransport before app scripts, enter arena.
QA67PROBE name=CastleNoWT noWT=true status=error:0:::0:0:0:0:0:0 remote=0 poseBefore=null errs=[]
# Screenshot: red overlay "UnsupportedListenAddressesError: Some configured addresses
# failed to be listened on: [/ip6/.../udp/4001/quic-v1/webtransport/certhash/...\
# /p2p/12D3KooWE22D…/p2p-circuit] …" (docs/screenshots/noWT-castle-67a5f49.png)
```
Code path (`src/lib/netClient.ts:998`): listen = `['/webrtc','/p2p-circuit', ...circuitListenAddrs(bootstrapList, protocol)]` and `circuitListenAddrs` (`:636`) emits `<bootstrap>/p2p-circuit` for **every** browser-dialable bootstrap incl. WebTransport ones — `netClient.test.ts:543` even pins `circuitListenAddrs([WT6],'https:')` → `[WT6/p2p-circuit]`. `@libp2p/circuit-relay-v2`'s listener requires trailing `…/p2p/<relayId>/p2p-circuit` *as the last two tuples over a dialable underlay*; a WT-underlay circuit listen matches no transport where WT is absent (and `@libp2p/webtransport` `listenFilter()` is `[]` in browsers by design), while libp2p@3.5.6's transport-manager throws when zero listens succeed. **Fix (steering directive, verbatim):** (a) only generate `<relay>/p2p-circuit` listens for underlays dialable here (ws/wss always; WT only if `globalThis.WebTransport != null` *and* circuit-relay supports WT-underlay listen — else exclude), (b) `transportManager: { faultTolerance: FaultTolerance.NO_FATAL }` (`import { FaultTolerance } from 'libp2p'`) so one bad listen can never kill the node, (c) feature-gate `webTransport()`/`webRTCDirect()` registration behind `WebTransport`/`RTCPeerConnection` checks. **Guard:** unit tests for the listen-addr builder (https × {WT present, WT absent} × bootstrap mixes — note the current WT-circuit expectation at `netClient.test.ts:543` must flip) + a permanent Playwright leg reproducing this probe (init-script deletes `WebTransport`; assert `online` over `:8453` WSS alone, zero pageerrors). Until fixed, **every Safari/WebKit-class player is hard-blocked** — treat as the top lane priority.

### BUG-33 (P1 test, narrowed) — `p2p.spec.ts` hits, then still burns 600s and dies on receipt reads
```bash
TANK2TANK_SLOT=qa67-p2p /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/p2p.spec.ts tests/prod-kubo.spec.ts tests/prod-kubo-bitswap.spec.ts'
# [p2p remote-hit] shot=1 alignErr=0.035 aimedShells=2 seen=true px=557,183 pb=0.0,0.0
# [p2p remote-hit diag] {"noticeB":"💥 Hit by Alpha!",…,"bravoOnA":{"hp":"100",…},…}
# [p2p remote-fire] B count base=1 (latch base=-1 seen=false) now=-1
# ✘ Test timeout of 600000ms exceeded (1 failed / 5 passed, 13.7m)
```
Product legs now proven in-log (aligned shot #1, B's sim registered the hit, no 100→32 double — BUG-32 fix works live). What still fails is receipt plumbing in the spec: the in-loop `hpB()` poll read ≥100 through its whole window while B's own notice showed the hit and A's roster still showed Bravo hp=100 (state-publish lag vs local hp — the diag frame is self-contradictory, so at least one read path is racing), then post-loop reads hit a restarted page (`now=-1`), and the 600s global cap fired before the exact-66 assert / direct-webrtc poll / error gate. **Fix:** (a) widen/repair the in-loop hp observation (poll B's local `hp-value` *and* notice text; the notice is the earliest victim-side receipt), (b) treat the in-loop latch as authoritative and read counters *before* any long poll (the `#29953663` comment already intends this — the latch read itself returned `base=-1`, i.e. the latch was never installed on B in this run; find why), (c) budget the post-hit phases inside the 600s cap with margin, or split the remote-hit leg into its own test with its own timeout. Keep the exact-`66` and `remoteShellSeen` asserts strict — they are the BUG-32/33 regression guards.

### Standing nit (not a defect) — `ipfsSeed.ts` private-API tap
`_updateSentStats` wrap (`src/lib/ipfsSeed.ts:123–130`) feature-detects and fails open; unit-tested. Risk bounded to an upstream rename silently zeroing `blocksServed` telemetry at a future pin bump. No action required beyond keeping the unit tests.

## Prioritized Fixes for the Builder
1. **P0 BUG-34:** Safari/no-WebTransport node start — capability-gate WT circuit listens + `FaultTolerance.NO_FATAL` + feature-gated transport registration; flip the `netClient.test.ts:543` WT-circuit expectation; add the no-WT E2E leg (online over `:8453` WSS alone). This is the user-reported mobile blocker; nothing else on mobile matters until a Safari-class browser can join.
2. **P1 BUG-33 (test):** repair `p2p.spec` receipt reads (in-loop hp/notice poll, latch installation, budget split) so the committed spec goes green end-to-end and its exact-66 assert actually executes. Product hit path needs no change.
3. **Keep:** BUG-32 guard + smoke injected-surface phase, gossipsub sender/range/seq/dedup hardening, prod-Kubo GAP-1/bitswap/:8453 specs, cross-host method (two hosts loading the `67a5f49` HTTPS CID gateway — re-proven this run, now with direct `webrtc` cross-host). Consider committing the QA cross-host + no-WT probes as scripted checks (`scripts/` or `tests/`).

## Human Requests
- BUG-34 is live on mobile/Safari today: a no-WebTransport browser shows only the `UnsupportedListenAddressesError` overlay and can never join, despite the `:8453` WSS fallback being healthy. Lane 0 should land the capability-gating fix next slice (steering directive already specifies it); QA can re-verify with the same init-script probe in minutes once fixed.
- Confirm durable `tank2tank-pubsub-forward.service` remains enabled at boot on skyloft (prod mesh + cross-host depend on it; was live during this audit).
- (No NixOS changes made or needed by QA.)
