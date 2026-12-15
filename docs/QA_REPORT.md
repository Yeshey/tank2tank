# QA Report — Tank2Tank @ `b1c3194`

- **Tested commit:** `b1c3194b0fa40491c94e38622833329c93d021f9` (branch `t3/318f0722`, merge of L0 `963880d`/`84d8cab`)
- **Hosts:** primary **`hyrulecastle`** (RTX 2060, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-b1c-build`, `qa-b1c-visual`, `qa-b1c-p2p`, `qa-b1c-visual2`, `qa-b1c-xcast2`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`, `npm ci` rc=0) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK throughout.
- **Pinned CID tested:** live `https://skyloft.tailb6874b.ts.net:8451/bootstrap.json` reports `commit: b1c3194`, CID `bafybeic4x65pqlkrkgfvkaba2chstjvd654uz2yd66m4nmbcvqmyi6ncbm` — matches HEAD. Served **200** on `:8181` and `:8452`. Kubo pin present (`pin/ls` recursive). `node scripts/verify-published.mjs --url …:8451/bootstrap.json --commit b1c3194 --check-delegated` → **OK** (delegated routing names skyloft Kubo `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`).
- **Kubo `/hop`:** p2p phase asserts `hop=yes late-start exactly-once` — present/effective this run (10th consecutive audit family; durability still AutoNAT-incidental, see watch below).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg`.
- **Screenshots (committed this run):** `latest-b1c3194.png` (= `fps-probe-1280x720.png`, desktop spawn/free-drive; byte-identical to HEAD copy — spawn frame unchanged since `src/` untouched), `p2p-b-b1c3194.png` (2-peer arena), `public-bootstrap-b1c3194.png`. Also refreshed by runner pullback: `p2p-a.png`, `fps-probe-390x844.png`, `latest.png` (smoke end-state, see nit).

## Verdict: **PARTIAL**

Delta `a324115..b1c3194` is **stress/CDN only** (`git diff --stat -- src/ tests/ package.json` empty): S0/S1 harness, go-libp2p staging relay daemon, CDN prep (Cloudflare `_headers` + guard-skipped workflow). Product surface is unchanged since the last PARTIAL, and every functional check re-passes at the new commit: build/lint/unit **732/732** (16 files, +15 stress `cve-pin`/`report` tests), visual batch **37/38 + solo re-run PASS** (the 1 failure is a parallel-load flake, see below), fps-probe **59.9 FPS / p95 16.7 ms** RTX 2060 desktop+mobile, P2P **19/19** (6/6 p2p heads incl. remote-hit alignErr 0.021 + direct `webrtc` + hop exactly-once; prod-kubo incl. Bitswap strict seeding; public-bootstrap 2/2), reciprocal cross-host on pinned CID (castle rostered sky +16.2s and held full 170s window rc=0; sky rostered castle +16.6s, direct `webrtc` both legs, 52/55 blocks, errors=0 both).

What keeps it from PASS — unchanged since `a324115`, all carried: **(1)** tank/wall/grid visual fidelity at spawn zoom still does not read like `arena-view.jpg` (human's #1 directive; tanks read as rotated boxes with white track panels, barrel/turret/corner-wheels illegible in-frame); **(2)** joining overlay+diagnostics are wired, but the **sandbox pen itself is still a label/stub**, and spawn-near-closest is still unwired into first spawn. New this commit: S1 2,000-reservation gate NOT met (generator-bound, relay idles —prep is honest about it) and CDN deploy is inert pending human Cloudflare secrets; neither blocks gameplay.

### vs prior audit (`a324115` PARTIAL)
- **New (this commit):** stress harness + staging go relay daemon committed with `go.sum` (reproducible offline builds), `go` in flake devShell; S0 baseline doc honest (JS-relay ~17-peer generator EOF ceiling); S1: go relay removes the EOF ceiling (52/52 @50, 187/200 @200 relay-idle), 2,000 gate generator-bound not relay-bound. Prod diff **prepared-unapplied** (`docs/stress/s1-prod-diff-prep.md`) — correctly not shipped without human approval. CDN: Cloudflare Pages chosen (GitHub Pages rejected on egress), `_headers` cache policy verified present in remote `dist/_headers`, deploy workflow guard-skipped until `vars.CLOUDFLARE_PAGES_ENABLED=true` + secrets — no red builds, IPFS remains source of truth.
- **Held:** unit 717→**732/732**; visual 38/38-equivalent (37 + solo re-run); FPS 59.9 both viewports; P2P 19/19 (remote-hit alignErr 0.021); Bitswap strict PASS; prod-kubo 10/10; public-bootstrap 2/2; delegated routing answers for live CID; `/hop` effective (10th audit); no js-libp2p patches.
- **Still open (carried):** tank silhouette read at spawn framing; sandbox pen; spawn-near wiring; smoke `latest.png` injected-error end-state; `@libp2p/ping ^3.1.20` caret pin.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa-b1c-build`: `tsc -b && vite build` (rapier 2102kB / libp2p 934kB / three 699kB / main 541kB chunk warnings only) + lint clean + unit **732/732** (16 files). **skyloft** `nix develop` OK (node 24.22.3, ipfs 0.43.2, `npm ci` rc=0) for cross-host sky leg. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL | `latest-b1c3194.png` (identical bytes to `a324115` frame — `src/` untouched): white grid floor, sparse slabs in mostly-open floor ✓, charcoal track band + white wheel panels + saturated blue hull legible ✓, circular radar + pill HUD ✓. Still fails human read: no readable barrel/muzzle/mantlet in spawn pose, turret flat not domed, corner wheels not visibly taller than middles, walls thick/tall vs slim reference slabs, grid coarse graph lines vs fine diamond tiles. |
| Infinite maze | ✅ PASS | Maze unit tests in 732; BUG-28 agreement phase PASS in p2p (`mesh+roster+BUG-28 agreement +3.7s`). Deterministic same-world both peers. |
| Minimap / radar | ✅ PASS | Radar visible desktop+mobile (`latest-b1c3194.png`, `fps-probe-390x844.png`); mobile-touch radar asserts PASS in visual batch. |
| Combat (local) | ✅ PASS | `combat-loop.spec.ts` + `smoke.spec.ts` PASS (mouse-slew 180°/917ms), zero page errors in passing legs (smoke injects BUG-34 error deliberately for hint phase). |
| Mobile touch | ✅ PASS (1 flake, solo PASS) | Batch 37/38: `mobile 390x844 stick-up … arbitrary heading (yaw~pi/2)` timed out its 15s yaw poll at 0.44 rad under 3-slot saturation, then **1 passed solo** on `qa-b1c-visual2` (quiet host, 1.8m). All other mobile specs (floating sticks, screen-relative directions, rotate, HUD caps) PASS. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop `{n:480, median 16.7ms, 59.9fps, p95 16.7ms, dpr 1.5}`, mobile 390×844 identical 59.9/p95 16.8. Meets ≥55fps / p95≤20ms. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8181` and `:8452` both 200 for CID `bafybeic…ncbm`; `:8451/bootstrap.json` commit=`b1c3194` matches HEAD (`verify-published --check-delegated` OK); Kubo pin recursive present; delegated routing returns skyloft provider. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS in 19/19 batch (B seeded from A alone, gateway cut). Cross-host legs fetched 52 (castle) / 55 (sky) blocks from pinned CID. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` 6/6: both-online +3.6s, mesh+roster+BUG-28 +3.7s, generic-fire +5.7s, avenue +35.8s, **remote-hit shot#1 alignErr 0.021 seen=true**, direct `webrtc`, `hop=yes late-start exactly-once +48.3s`; plus spawn-near-closest + join-gate + join-diag specs PASS. |
| Same-host P2P (prod Kubo) | ✅ PASS | `prod-kubo.spec.ts` 10/10 PASS incl. two-browser mesh, HTTPS mesh, `:8453` WSS-only, Safari-class, RTC-less+WT-less, WebKit, Safari<16, hung-IDB fallback, bootstrap.json zero-console-errors. |
| Public-fleet slice | ✅ PASS | `public-bootstrap.spec.ts` 2/2 PASS: skyloft REMOVED → publics mesh; delegated-routing providers in browser context PASS. |
| Joining gate + diagnostics | ✅ PASS (overlay) / ⚠️ PARTIAL (sandbox) | joining.spec 3/3 in visual batch (held desktop, happy ready, held mobile 390×844, zero errors) + join-diag specs in p2p batch. **Sandbox pen not implemented** — `constants.ts:3048` still says NEXT slice; "Play offline (sandbox)" only bypasses the gate. |
| Spawn-near-closest | ⚠️ PARTIAL (helpers only) | Unit + E2E-covered (`spawnNearPeers.test.ts`, p2p spawn-near spec PASS with real ping RTT), but **zero production consumers** (`grep spawnNearClosestPeer src/components src/hooks src/App.tsx` → 0). Real joiners still spawn at default. `@libp2p/ping ^3.1.20` still caret (only non-exact `@libp2p/*` pin). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (reciprocal, 6th pair) | Simultaneous `scripts/cross-host-probe.mjs` pair on pinned CID: `QACastleB1C` (hyrulecastle slot `qa-b1c-xcast2`) rostered sky **+16.2s**, direct `webrtc` by +76s, held rostered full 170s window **rc=0**, 52 blocks, errors=0 FINAL; `QASkyB1C` (skyloft flock) rostered castle **+16.6s**, `webtransport,wss,circuit-relay,webrtc` sustained, 55 blocks, errors=0 (rc=1 only because castle leg exited at +170s and sky pruned it before FINAL snapshot — reciprocal discovery + direct WebRTC on both legs is the PASS evidence). |
| Maze agreement between peers | ✅ PASS | BUG-28 phase in p2p + shared-seed unit tests + cross-host reciprocal rostering on same CID. |
| Maintainability audit | ✅ PASS (2 nits) | No `patch-package`/`patches/`/overrides/`file:` deps; upstream exact pins held (`libp2p 3.5.6`, `helia 7.2.1`) except `@libp2p/ping ^3.1.20` caret. Go relay daemon is upstream `go-libp2p v0.52` (`EnableRelayService`), no fork; stress harness is test-tooling, not shipped game code. Prod relay diff correctly prepared-unapplied; daemon per-IP/ASN caps default `MaxInt32` (loopback staging) — must be set before any prod exposure (documented in daemon + prep doc). CDN workflow guard-skipped, `actions/*@v4` major pins only (CI-only, acceptable). |

## Defects (exact repro, prioritized)

### BUG-QA-B1C-1 (P1 visual, human's #1 directive, carried) — tank still doesn't read like reference at spawn zoom
```text
latest-b1c3194.png (hyrulecastle, byte-identical to a324115 frame; src/ untouched this commit)
vs docs/reference/arena-view.jpg:
- HOLDING: saturated blue hull + continuous dark track band + white wheel panels legible;
  sparse walls in mostly-open floor; circular radar fills disc; pill HUD.
- STILL FAILING: barrel/muzzle invisible in spawn pose (reference: short THICK barrel
  pointing screen-left with mantlet + flared muzzle); turret reads as flat blue slab,
  not low wide dome; corner wheels not visibly taller (1.4-1.7x) than middles — white
  side panel with small equal dots instead; silhouette still blobby squarish top-down.
- Walls: thick grey bars towering vs reference slim upright slabs (~1.2-1.6x tank height).
- Grid: coarse graph lines vs reference fine diamond tiles.
```
Fix is Lane-1 visual-only (silhouette at actual spawn framing, judged same-pose heading screen-left vs reference). Keep openness + FPS 59.9 + collider/muzzle math unchanged.

### GAP-QA-B1C-2 (P2 feature-incomplete, documented next slice) — sandbox pen + spawn-near unwired
```bash
grep -rn sandbox src/components src/lib   # label/stub only: JoiningOverlay.tsx:121 button,
                                          # constants.ts:3048 "sandbox pen is the NEXT slice"
grep -rn spawnNearClosestPeer src/components src/hooks src/App.tsx   # 0 hits
```
Joining overlay/diagnostics/input-lock PASS, but per human 16:35 directive the waiting room should be a *playable sealed sandbox pen* (drive/fire/upgrades/breakout/carry-over points) — today "Play offline (sandbox)" just drops you in the normal arena offline. And spawn-near-closest still has no first-spawn consumer (E2E proves the helper, production never calls it). Wire both; pin `@libp2p/ping` exactly.

### GAP-QA-B1C-3 (P2 scale, this commit's own gate) — S1 2,000-reservation gate not yet proven
```text
docs/stress/s1-ramp2000-001: 561/2000 joins, generator-bound (ErrorEvent x1443,
12 JS workers saturated) while go relay idles (187 conns, FD 195, CPU 5.4%).
docs/stress/s1-prod-diff-prep.md: NOT APPLIED — do not approve prod on ramp200 alone.
```
Honest prep, not a shipped defect: the go daemon removes the JS-relay ceiling and relay headroom is ~10×, but the gate needs a leaner/more-sharded (or Go) generator before prod approval. Also set real per-IP/ASN caps before exposure (staging defaults are `MaxInt32`).

### Nit (P3, carried) — smoke `latest.png` end-state is still the injected-error pill
`latest.png`: ERROR pill `UnsupportedListenAddressesError…` + joining "Connection failed" overlay over tanks. Assertions correct (smoke PASS); screenshot timing wrong for visual judgment. Fix: capture clean arena earlier / re-shot after injection (QA used the fps-probe frame as `latest-b1c3194.png` again this run).

### Flake note (P3 test/runner, not product) — parallel-slot yaw poll timeout
Visual batch under 3 simultaneous QA slots: `mobile-touch.spec.ts:1758` arbitrary-heading test hit its 15s poll timeout (0.44 rad vs <0.25 target) + 120s test timeout; **solo re-run on quiet host PASS (1.8m)**. Same family as prior audits' loaded-host flakes. Consider raising yaw tolerance / poll budget when runner slots are saturated, or serialising the arbitrary-heading spec. Not a product defect at `b1c3194` (`src/` unchanged since `a324115`, where this spec passed in-batch).

### Watch (P2 host) — `/hop` durability still config-unproven (10th audit)
`/hop` effective this run (`hop=yes exactly-once`) but still incidental (AutoNAT), not config-pinned. Keep human watcher request open. Not blocking: prod mesh + cross-host pass via WebTransport/WSS/WebRTC even in no-hop case.

## Cleared / holding since `a324115`
- ✅ Unit 717→**732/732** (+stress cve-pin/report); visual batch 37/38 + solo PASS; FPS 59.9 both viewports; `dist/_headers` CDN policy ships in build.
- ✅ P2P 19/19 (remote-hit alignErr 0.021, direct webrtc, hop exactly-once); Bitswap strict PASS; prod-kubo 10/10; public-bootstrap 2/2; delegated routing answers for live CID; `verify-published`==HEAD gate OK.
- ✅ Cross-host reciprocal pair #6 (direct webrtc both legs, 52/55 blocks, errors=0, castle full-hold rc=0); `/hop` effective (10th audit); no js-libp2p patches; go relay daemon upstream, prod diff unapplied-by-design.
- ⚠️ Tank silhouette read, sandbox pen, spawn-near wiring, smoke `latest.png` timing, `@libp2p/ping` caret, S1 2,000 gate — carried/new (see defects).

## Prioritized Fixes for the Builder
1. **Lane 1 (human #1):** tank silhouette at spawn framing — readable thick barrel+mantlet in spawn pose, domed turret, visibly taller corner wheels inside continuous track; slim walls toward ~1.2–1.6× tank height; finer grid. Judge same-pose vs `arena-view.jpg`. (Unchanged by this commit — `src/` untouched, frame byte-identical.)
2. **Lane 1 (finish joining):** sandbox pen (sealed destructible pen, drive/fire/upgrades/breakout, carry-over points, offline==sandbox labelled) per 16:35 directive; wire `spawnNearClosestPeer`/`measurePeerRtts` into GameScene first-spawn; pin `@libp2p/ping` exactly.
3. **Lane 0 (S1 gate):** leaner/sharded generator to prove 2,000 reservations end-to-end against go relay; set real per-IP/ASN caps in daemon before any prod exposure; only then apply `s1-prod-diff-prep.md` with human approval.
4. **Smoke screenshot timing (nit):** clean `latest.png` before BUG-34 injection; consider yaw tolerance under parallel load.
5. **Host/Kubo watcher (human):** make AutoNAT Public + `/hop` config-durable across restarts (10th audit); Cloudflare Pages project + secrets if CDN rollout is wanted (workflow is ready + guard-skipped).
6. **Keep (regression-guard):** fps asserts (59.9/p95 16.7); unit 732; `verify-published`==HEAD gate — live pointer already at `b1c3194`.

## Human Requests
- **Lane 1:** execute the remaining tank-silhouette read at spawn zoom (thick barrel legible in pose, domed turret, tall corner wheels); openness/track-band progress is real — keep it.
- **Lane 1:** ship the sandbox pen (playable waiting room + breakout + carry-over) and wire spawn-near-closest into first spawn; prove both live.
- **Lane 0:** prove the S1 2,000-reservation gate with a leaner generator, then set per-IP/ASN caps and seek approval for the prepared prod diff — do not expose the daemon with `MaxInt32` caps.
- **Host/Kubo watcher:** `/hop` effective 10th consecutive audit — make it config-durable across restarts.
- **Human (CDN):** create Cloudflare Pages project `tank2tank` + repo secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, var `CLOUDFLARE_PAGES_ENABLED=true`) if the CDN offload rollout is wanted; workflow stays inert until then.
- **Lane 0:** pin `@libp2p/ping` exactly like the rest of the `@libp2p/*` fleet (currently `^3.1.20`).
