# QA Report — Tank2Tank @ `2c5106e`

- **Tested Commit:** `2c5106ef2d9f8a1b59208b21df3b2313f02e98fd` (`2c5106e` merge of `74b954a` — TOP Safari residual: late-landing Helia-handle stop bounded, never leaks second Bitswap handler). Branch `t3/4a63cd2f`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-4a63cd2f-5d58650bc4978ec0` (protected via `/tmp/tank2tank-qa-wt.txt`, first command). Delta vs prior audit `65d5041`: netClient late-Helia-stop bound + 1 unit test (579→**580**). No visual/combat code changed.
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa2c-build`, `qa2c-visual`, `qa2c-p2p`, `qa2c-xhost`, `qa2c-hop`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK at start.
- **Pinned CID tested:** at audit start live `:8451/bootstrap.json` = **`2c5106e`**, CID `bafybeidjih4uy6ucd63wc2e32lik6xwvquwtebsjw43ycke4bwz4gpd7bm` (matches brief); `verify-pin --gateway` OK on that CID; `/ipfs/<CID>/` 200 with relative `./` assets. **Mid-audit events:** Kubo `ipfs.service` restarted ~14:06 CET (bootstrap briefly `kuboOnline:false`, gateway 502, then recovered); publisher advanced live `2c5106e`→`02abc2c` (13:03Z)→`6bc4f9d` (13:11Z, CID `bafybeih4ivi6ofib2p4xtjily25mktwu7a6e5763x3qdobjsmahgib7eu4`). Cross-host legs ran on the audited `2c5106e` CID fetched directly by URL (still pinned/servable, 200 after restart).
- **`/hop` state flip (7th-audit story):** absent at audit start (stop-only — 7th consecutive sighting, incl. the first prod-kubo batch this audit, correctly GAP-1-classified). **After the 14:06 Kubo restart `/hop` appeared** (`id` shows both `hop`+`stop`, still present at end). A strict rerun `prod-kubo.spec` test 1 in slot `qa2c-hop` then **passed in 6.3s with no GAP-1 log** — i.e. mesh + `upgraded` (or at minimum the paired-verdict pass) without host-no-hop classification. Durability unproven (AutoNAT can flip it back); see Defects.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (only file in `docs/reference/`; deleted close-up never referenced).
- **Screenshots (committed):** `latest-2c5106e.png` (smoke final frame, also `latest.png` churn reverted except the `-2c5106e` copies), `fps-2c5106e.png` + `fps-2c5106e-mobile.png` (hyrulecastle fps-probe frames).

## Verdict: **PARTIAL**

Everything at `2c5106e` reproduced cleanly on hyrulecastle: build/lint/unit **580/580**, visual batch **35/35** (combat + FPS 59.9/p95 16.8ms + mobile + smoke PASS), P2P batch **12/12** (p2p full incl. remote-hit shot#1 alignErr **0.018**, direct `webrtc`, hop=yes exactly-once via local relay; prod-kubo 10/10; Bitswap strict seeding PASS), cross-host PASS both ways on the pinned CID (castle rostered sky +5.9s, sky rostered castle +16.9s, held/re-rostered over 150–188s, errors=0). The new Safari-residual fix (bounded late Helia stop) is unit-covered and no regression appeared in prod-kubo Safari/WebKit/hung-IDB legs. Verdict stays PARTIAL, **not** for any product defect, but because the two standing confidence gaps remain: (1) prod-Kubo direct-WebRTC is still GAP-1-fragile — `/hop` flipped on only after an incidental host restart mid-audit, so durability is unproven (strict leg passed post-flip but a single 6.3s pass after a restart is not a durability guarantee); (2) smoke respawn is still single-run-per-audit (×5 stress owed since BUG-QA966-1; now 3 consecutive single-run greens incl. this audit).

### vs prior audit (`65d5041` PARTIAL)
- **Delta verified:** `74b954a` bounded late-landing Helia-handle stop (netClient call site, `withNodeStopDeadline`-style) + unit test; unit 579→580, nothing else moved. Safari legs (WT-undefined, WebKit, <16, hung-IDB) all PASS again in the 12/12 prod batch.
- **`/hop`: absent→present mid-audit** (Kubo restart ~14:06 CET). First prod batch: GAP-1 host-no-hop. Post-restart strict rerun: 1 passed (6.3s), no GAP-1 line. 7th-audit absence streak broken, durability TBD.
- Smoke respawn: PASS (3rd consecutive single-run green). FPS holding 59.9/16.7ms desktop+mobile.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa2c-build`: `npm ci --prefer-offline` + build (chunk-size warnings only) + lint clean + unit **580/580** (11 files). **skyloft** `nix develop` OK (node 24.22.3, chromium arm64 present). |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nits | `latest-2c5106e.png`: elevated iso overview, white fine diagonal grid, upright slab maze walls w/ soft shadows, blue rounded tank with charcoal treads/dark wheels, pill HUD + circular radar. Tank crop eyeballed: smooth rounded saturated-blue hull, domed turret, thick short centred barrel, dark continuous-looking tread pods with light road wheels. Nits carried from human directive (track band/wheel read at spawn zoom, walls still slightly thick/cream vs reference slim grey) — no delta this commit (net-only change); judge in Lane-1 remodel slices, not here. Zero console/page errors in passing legs. |
| Infinite maze | ✅ PASS | Maze unit tests in 580; BUG-28 agreement phase PASS in p2p (+4.4s). |
| Minimap / radar | ✅ PASS | Circular radar in desktop+mobile screenshots; mobile-touch radar asserts pass (incl. aim-stick spawn clear of radar). |
| Combat (local) | ✅ PASS | `combat-loop.spec.ts` PASS, `smoke.spec.ts` PASS (mouse-slew 180°/918ms) in 35/35 visual batch (4.9m). |
| Smoke (respawn cycle) | ✅ PASS 1/1 (low confidence) | PASS this run; 3rd consecutive single-run green (@70ff76c, @65d5041, @2c5106e). ×5 stress still required to close BUG-QA966-1. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop `{n=480, median 16.7ms, 59.9fps, p95 16.8ms, dpr 1.5}`; mobile 390×844 identical `{59.9fps, p95 16.8ms}` — meets ≥55fps / p95≤20ms. Renderer string confirms hardware ANGLE/RTX 2060. |
| Mobile touch | ✅ PASS | `mobile-touch.spec.ts` in 35/35 batch (31 tests incl. screen-relative sticks, floating origins, rotation, busy-arena caps, pill no-clip, bug34 hint). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeidjih4…7bm/` 200 (relative `./assets/...`); `verify-pin --gateway` OK on pinned CID (`verify-pin: OK — chunk carries BUG-37 fix markers`). Transient 502 only during the ~14:06 Kubo restart window (host event, recovered 200; not a product defect — see Defects). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS strict in 12/12 batch: B seeded from A alone (gateway cut), A `blocksServed>0`, zero errors. Cross-host: castle leg 50 blocks, sky leg 33 blocks fetched live. New bounded late-stop prevents a leaked second Bitswap handler on Safari-class slow starts (unit-pinned). |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` **full PASS**: both-online +4.4s, mesh+roster+BUG-28 +4.4s, generic-fire +6.5s, avenue +40.9s, **remote-hit shot#1 alignErr 0.018 seen=true** (`💥 Hit by Alpha!` notice), direct `webrtc`, hop=yes exactly-once +53.4s. |
| Same-host P2P (prod Kubo) | ⚠️ PARTIAL (host-dependent) | `prod-kubo.spec.ts` **10/10 PASS** in first batch with `[GAP-1] host-no-hop` (pre-restart, stop-only). **Post-restart strict rerun (slot `qa2c-hop`): test 1 PASS 6.3s, no GAP-1 line** — `/hop` present. PASS conditional on Host AutoNAT continuing to advertise hop; durability unproven. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous `cross-host-probe.mjs` pair on pinned CID `bafybei…7bm`: `QACastle2c` (hyrulecastle `qa2c-xhost`) rostered sky **+5.9s** (`online:1:webtransport`, 50 blocks), held rostered to FINAL +151.1s (one transient LOST/re-ROSTERED flap ~+51–66s, self-healed; also absorbed concurrent FPS-Probe tenants), **errors=0**. `QASky2c` (skyloft flock) rostered castle **+16.9s**, held to ~+163s (final LOST only because castle's 150s hold expired; sky fetched 33 blocks), **errors=0**. Note: brief `connecting:0` blip on sky leg ~+60s, self-recovered to online+rostered. |
| Maze agreement between peers | ✅ PASS | BUG-28 phase in p2p + shared-seed unit tests + cross-host reciprocal rostering (both legs see each other + Range dummies identically). |
| Maintainability audit | ✅ PASS | No `patch-package`/`patches/`/overrides/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`). Delta is a bounded-stop call-site guard around an upstream handle — no protocol fork, no js-libp2p patch. Safari capability gating (`FaultTolerance`, WT/RTC feature checks) remains upstream-API usage. |

## Defects (exact repro, prioritized)

### BUG-QA82D-2 (P1 host, GAP-1 ×7 audits, now intermittent) — Kubo `/hop` durability
```bash
curl -s -X POST http://127.0.0.1:5001/api/v0/id   # pre-14:06 restart: stop-only (7th audit)
# post-restart: ['/libp2p/circuit/relay/0.2.0/hop', '/libp2p/circuit/relay/0.2.0/stop']
# prod-kubo.spec test 1 pre-restart logs: [GAP-1] host-no-hop … AutoNAT Private
# post-restart rerun (qa2c-hop): 1 passed (6.3s), no GAP-1 line
```
App-side correct both ways (local-relay p2p proves hop=yes + direct WebRTC; prod mesh/state sync carry over WebTransport/gossipsub even without hop; cross-host PASS). The flip coincided with an incidental `ipfs.service` restart, not a config fix — AutoNAT reachability can presumably flip it back. Make AutoNAT Public + hop **durable in host config** and re-probe `ipfs id` before the next audit; until a config-level fix holds across a restart, prod direct-WebRTC remains intermittently unprovable. This is the sole PASS blocker.

### Watch (P2 host) — Kubo restart / publisher churn mid-audit
At ~14:06 CET `ipfs.service` restarted (14:06:34, PID 3946989): `:8451/bootstrap.json` briefly reported `kuboOnline:false`/empty multiaddrs, `:8452` gateway returned 502 for ~1–2 min, first cross-host pair attempt failed both legs with `ERR_HTTP_RESPONSE_CODE_FAILURE` (both logs show JOIN FAILED at the gateway URL). Publisher concurrently advanced `2c5106e`→`02abc2c`→`6bc4f9d`. Everything recovered unaided (gateway 200, bootstrap republished) and the rerun pair passed — but a mid-audit restart means the `2c5106e` CID's post-restart servability was re-verified only by the cross-host legs (which were on that CID) — fine. Host watcher: note why ipfs restarted (OOM? manual? publisher pin.sh bounce?) — repeated mid-audit restarts burn QA cycles. Not a product defect.

### Watch (P2) — smoke respawn 3 audits green, ×5 stress still owed
No respawn code changed in this delta. Three consecutive single-run PASSes (@70ff76c, @65d5041, @2c5106e) are encouraging but not closure of BUG-QA966-1. Lane 1: ×5 full-smoke stress before closing it.

### Nit (P3) — cross-host roster flap (self-healing)
Castle leg LOST `QASky2c` at +50.9s and re-ROSTERED +65.9s; sky leg dropped to `connecting:0` ~+59.7s and re-rostered +79.2s. Both self-healed with errors=0 and held to window end. Likely transport churn around the Kubo restart/WT rotation; watch if it recurs without a host event. Not blocking.

## Cleared / holding since `65d5041`
- ✅ Delta fix verified: bounded late Helia stop; Safari/WebKit/hung-IDB legs green; unit 579→580.
- ✅ Unit 580/580, smoke/combat/mobile 35/35 batch, FPS 59.9/16.7ms, p2p full (alignErr 0.018), prod-kubo 10/10 + post-restart strict test-1 pass, Bitswap strict, cross-host both ways, pin gateway OK.
- ⚠️ `/hop` present post-restart but durability unproven (7-audit absence, flipped by restart not config).
- ⚠️ Smoke respawn ×5 stress still owed (3/3 single-run greens).

## Prioritized Fixes for the Builder
1. **Host/Kubo watcher (human):** make AutoNAT Public + `/hop` durable in config (survive restart); investigate the ~14:06 ipfs restart cause; re-probe `ipfs id` before next audit so the strict prod-hop leg runs first-try.
2. **Lane 1:** smoke respawn ×5 stress (close-or-reopen BUG-QA966-1). Visual remodel per human directive (continuous track band + taller corner wheels) judged at spawn zoom — no delta this audit.
3. **Keep (regression-guard):** bounded late-stop chain (node start/stop, Helia handle, dynamic-bootstrap deadline); testAim stall detector; Safari family via `:8453`; fps asserts; `verify-published`==HEAD gate at publish time (live pointer already at `6bc4f9d` — next audit should target that commit or later, not `2c5106e`).

## Human Requests
- **Host/Kubo watcher:** `/hop` appeared only after the ~14:06 ipfs restart (absent 7 consecutive audits incl. this audit's first batch) — make AutoNAT public durable across restarts and say what restarted Kubo mid-audit; gateway 502'd ~1–2 min and the first cross-host pair JOIN FAILED on both legs (rerun passed). Publisher advanced `2c5106e`→`02abc2c`→`6bc4f9d` during the audit (healthy).
- **Lane 1:** smoke respawn ×5 stress to close-or-reopen BUG-QA966-1 (3 consecutive single-run greens, no respawn code change).
- **Lane 0:** nothing net-side (p2p/prod-kubo/bitswap/cross-host all green; Safari residual fix verified, no regression).
