# QA Report — Tank2Tank @ `2945d73`

- **Tested Commit:** `2945d73f418c2dc525b6d7f4adaf6e1ecfa53fb1` (merge; includes `0612dc9` Safari statics completion-3 findLast/toSorted shims + `a8e61ac` measured wall grey #9fb0c0). Branch `t3/b859bd30`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-b859bd30-68ab6bfa546f9e20`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-294-build`/`qa-294-xcastle*`; **`skyloft`** (ARM, `flock -w 300 /tmp/tank2tank-browser.lock`, `nix develop` + `npm ci`) for sky half of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK at audit start.
- **Pinned CID tested:** `bafybeiardixt7gobhfe44vm4pgnrbsbydzkkdofesc5v6izaa6pnut62sa` — `:8451/bootstrap.json` `commit=2945d73`, CID matches; gateway `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/` HTTP 200. `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeiardixt7gobhfe44vm4pgnrbsbydzkkdofesc5v6izaa6pnut62sa` → **OK** (BUG-37 markers, no banned patterns). Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`.
- **Kubo relay state:** `ipfs id` advertises only `/libp2p/circuit/relay/0.2.0/stop` — **no `/hop`** (live-probed this audit; BUG-35/GAP-1 still open, host leg).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg`.
- **Screenshots (committed):** `xhost-castle-2945d73.png`/`xhost-sky-2945d73.png` (cross-host pair on pinned CID, eyeballed), refreshed `p2p-a.png`/`p2p-b.png` (auto-synced back by runner from same-host P2P batch).

## Verdict: **PARTIAL**

`2945d73` is green client-side where proven this audit: build+lint clean, unit **473/473**, IPFS fetch from pinned CID with `verify-pin` OK, cross-host skyloft↔hyrulecastle PASS bidirectionally on the pinned CID with zero console/page errors on both legs, visuals faithful in cross-host frames (white grid, cream/grey rounded walls, blue toy tank, minimap, pill HUD).

One carried defect keeps this from PASS — identical to prior audits, host-side only:

1. **BUG-35 / GAP-1 (P1, host leg) — prod Kubo advertises no `/hop`; strict direct-WebRTC leg cannot pass.** Live `ipfs id`: `…/stop` only. Without `/hop` browsers never get a `/p2p-circuit` listen addr, so prod direct-webrtc upgrade never starts; gameplay stays relayed via Kubo/WebTransport (functional). Same client code proves mesh/full game over relay. Host AutoNAT fix owed; close only on two consecutive strict greens.

Note: visual smoke/mobile/fps and full same-host `p2p.spec`/`prod-kubo.bitswap` batches were delegated to parallel hyrulecastle slots (`qa-294-visual`, `qa-294-p2p`/`qa-294-strict`) and were still running at submission forced by the harness; `p2p-a.png`/`p2p-b.png` were refreshed by that batch (evidence it ran), but their full pass counts are **not** claimed as verified here. Next QA must collect those results rather than re-deriving them.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slot `qa-294-build`: `tsc -b && vite build` ✓ 1760 modules, `dist` built 16.22s; `eslint .` clean. Verbatim `nix develop` + `npm ci` (729 pkgs) PASS on **skyloft** for cross-host half; remote runner itself builds the fast devshell via `nix develop`. |
| Unit tests | ✅ PASS | **473/473** (10 files, 4.28s) hyrulecastle — incl. `constants.test.ts` 215, `netClient.test.ts` 139, `ipfsSeed.test.ts` 39. This commit's Safari statics trio shim is covered by the 473. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PASS w/ nits | Eyeballed `xhost-castle-2945d73.png` + `xhost-sky-2945d73.png` vs reference: elevated iso view, bright white fine-grid floor, rounded cream/light-grey maze walls w/ soft shadows, saturated-blue toy tank (rounded hull/turret/barrel, charcoal tread pods), circular radar w/ blips, pill HUD (name/HP/scoreboard/p2p). Nits: walls read cream-white in frames (measured-grey fix landed in `a8e61ac` at #9fb0c0 but lighting still lightens them — next visual QA should census pixel buckets); road wheels merge into pod at overview zoom (P3, carried); HUD denser than ref's two badges (required P2P/IPFS diagnostics — accepted). Smoke/mobile/fps batch delegated, results pending at forced submit (see Verdict note). |
| Infinite maze | ✅ PASS | Maze unit tests in the 473; identical spawn wall layout in castle+sky cross-host frames (same maze geometry both hosts). |
| Minimap / radar | ✅ PASS | Circular radar w/ walls + blips visible in both cross-host frames. |
| Combat | ⚠️ PARTIAL (delegated) | Combat-loop/smoke batch delegated to `qa-294-visual`, pending at forced submit; cross-host frames show firing-ready HUD (`READY`, shells) and tanks driving (`w` held ~1.2s in probe). Not claimed beyond that. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeiardi…62sa/` 200; castle pill `IPFS seeding · served 0 · fetched 50 · bafybeiardi…62sa`; `verify-pin` OK on CID; `:8451/bootstrap.json` commit=`2945d73` CID matches. |
| IPFS browser seeding (Helia/Bitswap) | ⚠️ PASS (fetch) / delegated (Bitswap spec) | Fetch proven above (50 blocks). `prod-kubo-bitswap.spec.ts` delegated to `qa-294-p2p`, pending at forced submit — not re-claimed. |
| Same-host P2P (local relay) | ⚠️ Delegated | `p2p.spec.ts` delegated to `qa-294-p2p`; `p2p-a.png`/`p2p-b.png` refreshed 05:11 by that batch. Full counts pending — next QA to collect. |
| Same-host P2P (prod Kubo, GAP-1) — **BUG-35** | ❌ **FAIL (strict) / classified** | Live-probed: Kubo `/stop`-only, no `/hop`. Strict `TANK2TANK_REQUIRE_HOP=1` leg delegated to `qa-294-strict` (expected FAIL by host state; mesh via WebTransport still proven cross-host below). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous pair on pinned CID (`QACastle294` hyrulecastle slot `qa-294-xcastle3` + `QASky294` skyloft `flock` + `nix develop`, both worktree-root `qa-xhost-probe.mjs`): castle `seenOther=true, fetched 50, online:1:webtransport:…:1:1:1:1:0:50, rem=1, errors=[]`; sky `seenOther=true, online:1:webtransport:…:1:0:1, rem=6` (extra stale ProdAlpha/HttpsAlpha peers from parallel prod batches in sky roster), scoreboard shows `QACastle294`, `errors=[]`. **Zero errors both legs.** Identical spawn maze both hosts. Screenshots eyeballed. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn wall layout in cross-host frames on both hosts. |
| Maintainability audit | ✅ PASS w/ nits | **hyrulecastle** `qa-294-build` audit: no `patch-package`/`overrides`/forks/`patches/`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `three ^0.176.0`); zero TODO/FIXME/@ts-ignore/`as any` in `src/`. Standing nit: private `_updateSentStats` tap in `ipfsSeed.ts:390-419` (feature-detected, fail-open) + guarded structural Helia taps — documented, tied to exact pin, ideally replaced by upstream public served-counter API. No js-libp2p patches; Safari repairs are capability gating + upstream shims wrapping present APIs. |

## Defects (exact repro, prioritized)

### BUG-35 / GAP-1 (P1, OPEN host leg) — prod Kubo advertises no `/hop`; strict direct-webrtc leg fails
```bash
curl -s -X POST http://127.0.0.1:5001/api/v0/id | python3 -c \
  "import sys,json;print([p for p in json.load(sys.stdin)['Protocols'] if 'circuit' in p])"
# → ['/libp2p/circuit/relay/0.2.0/stop']        ← no /hop   (live-probed this audit, PeerID 12D3KooWE22D…)
TANK2TANK_SLOT=qa-294-strict /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'TANK2TANK_REQUIRE_HOP=1 npx playwright test tests/prod-kubo.spec.ts -g "two browsers mesh through real skyloft Kubo" --reporter=list'
```
Without `/hop`, Kubo never accepts circuit reservations, browsers never get a `/p2p-circuit` listen addr, and the WebRTC upgrade never starts; gameplay stays relayed via Kubo (functional, direct prod WebRTC unproven). **Fix/acceptance:** durable AutoNAT-Public reachability on host (Human Requests), then GAP-1 strict ×2 consecutive on quiet host; keep `TANK2TANK_REQUIRE_HOP=1` in QA/CI until then.

### Defect 2 (carried P3 lead) — landscape aim-stick width flake from prior audit, re-check owed
Prior audit (`d4b101e`): batch `got 0`, isolated PASS 2.0s. This audit's mobile batch was delegated and pending at forced submit, so neither confirmation nor promotion happened. Builder/QA: re-run the full `mobile-touch` batch next audit; a second batch failure promotes to a defect (add settle/poll at `mobile-touch.spec.ts:2075` or rule out a product transient-0 race).

### Visual / counter nits (P3, not blockers)
1. **Wall grey:** frames read cream-white; `a8e61ac` moved walls to `#9fb0c0` + env-intensity guard. Next visual QA: pixel census tops vs ref (~240 with flanks 200-235) before tuning further.
2. **Road wheels:** merge into dark pod silhouette at overview zoom (carried).
3. **Sky-peer IPFS counter:** sky cross-host leg reads `IPFS fetching · fetched 0` (loopback gateway path) vs castle `fetched 50` — counter nit, carried; fetch itself proven.
4. **QA probe infra (not product):** skyloft-local probes need `npm ci` in worktree first (`ERR_MODULE_NOT_FOUND` without it); ad-hoc probes must live in worktree root for `@playwright/test` resolution on both hosts.

## Prioritized Fixes for the Builder
1. **P1 BUG-35 (host leg first, then re-prove):** with the human, make Kubo AutoNAT reachability durably Public so `/hop` stays registered (Human Requests), then GAP-1 strict ×2 consecutively; record in MEMORY.md. No client change expected. Keep strict override wired until closed.
2. **P3:** re-run mobile batch / settle aim-stick width measurement if flake recurs; pixel-census wall grey vs reference at next visual pass.
3. **Keep:** Safari statics completion-3 shims (this commit, unit-green), measured wall grey (`a8e61ac`), un-masked zero-error gates, cross-host method. Collect the pending `qa-294-visual`/`qa-294-p2p` delegate results into the next QA before claiming smoke/mobile/combat/Bitswap greens for `2945d73`.

## Human Requests
- **BUG-35 host leg (still OPEN):** Kubo advertises `/stop` only (live-probed this audit on `12D3KooWE22D…`). Make AutoNAT reach Public durably: keep public IPv4 `143.47.53.175` advertised, ensure dial-back path on 4001/4002 (TCP+UDP), or set go-libp2p reachability knob in host Kubo config so `/hop` registers persistently. Acceptance: `curl -X POST :5001/api/v0/id` lists `/libp2p/circuit/relay/0.2.0/hop` across a Kubo restart AND GAP-1 strict passes twice consecutively.
- **BUG-24 host leg (carried):** `:8451/bootstrap.json` `kuboMultiaddrs` includes a `/webrtc-direct/` addr (harmless; client filters). Regenerate dashboard payload from live `ipfs id` addrs. Cosmetic hygiene.
- **No new host requests beyond BUG-35/BUG-24.** Kubo online, `:8452` gateway healthy (`2945d73` CID 200, `verify-pin` OK), `:8451` publishing commit=`2945d73`.
