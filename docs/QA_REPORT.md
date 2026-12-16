# QA Report — Tank2Tank @ `2002852`

- **Tested commit:** `20028524a4da32286aa757561f5666382cee8187` (merge `2002852`). Product delta since prior PASS `6158c14`: Lane-0 netClient admission/gater audits #2-#5 (`54ac192` `/tls/ws` secure class, `b2fbf9c` relay WT@4101 + unpinned-ip6 drop, `bea3512` unpinned WT/WRD drop, `714a1ab` Kubo-dead ip4-WT gater predicate, `1ba518b` quic-v1-less WT + `/tls/sni/<host>/ws`); Lane-1 `d31ca15` prune connEvidence stamp, `6c5a5d0` mover-aware spawn-near spec. Audit-#6 quic-segmented webrtc-direct (`7fb2df2` on `7111f7a` child) verified absent at this SHA - not counted against it.
- **Hosts:** primary **hyrulecastle** (RTX 2060, 12t) via `tank2tank-run-remote.sh` slots `qa200-build/visual/p2p/mobile/pin/xcast` (4 parallel); **skyloft** (`flock` + `nix develop`) for sky cross-host leg. SSH castle OK.
- **Pinned CID tested:** built `2002852` in `qa200-pin` slot, `scripts/pin.sh` (verify-pin OK) -> **`bafybeiectnt5hi2t4r5w67bxnvom6jbbps34wgt6nskt3uujps3k5bcwvu`** announced via `ipfs provide once`. Served 200 on `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/` with relative assets. Live `:8451/bootstrap.json` rolled forward during audit (`7111f7a`->later); brief CID and live CID both 200. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, kuboOnline true.
- **Reference:** only `docs/reference/arena-view.jpg` (close-up deleted 2026-12-13, not used).
- **Screenshots:** `latest-2002852.png` (ref-pose spawn frame), `latest-smoke-end-2002852.png`, `fps-probe-2002852.png`.

## Verdict: **PASS**

Second consecutive PASS, on exact post-`6158c14` hardening lineage. No P0/P1/P2 defects.

- Build/lint clean, **827/827 unit** (21 files, netClient 197).
- Visual/combat/FPS 5/5, zero page errors, **59.9 FPS** desktop+mobile (RTX 2060 ANGLE, median 16.7ms).
- Same-host P2P+IPFS **24/24**: remote-hit direct webrtc (alignErr 0.020, hop=yes), spawn-near PASS in-batch, Bitswap strict (B seeded from A, gateway cut, blocksServed>0), prod-Kubo incl WSS-only/Safari/RTC-less/WebKit/Safari<16/hung-IDB/publics/delegated-routing.
- Mobile **31/31** single-slot.
- Cross-host reciprocal **180s hold both legs** (HOLD>150s ROSTERED, lastLost=never, exit 0/0, errors=0) with 120s relay countdown instrumented.

### vs prior (`6158c14` PASS)
No regressions; CF-1/19-1/19-2 stay closed. NetClient gates now mirror upstream dialFilter per-form (relay WT@4101 + /tls/ws + /tls/sni admitted/reserved; unpinned/quic-less WT + Kubo-dead ip4-WT die at admission+gater). Relay daemon/Caddy staged-unapplied by design (DEPLOY_TONIGHT) - not a defect. P3 visual residual carries. S2 stress UNPROVEN builder-tracked, outside matrix.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | PASS | hyrulecastle qa200-build: build OK 22.8s (chunk warnings only), lint 0. Sky leg under real nix develop. First 4-slot launch hit runner rsync 255 contention; isolated re-run clean (infra). |
| Unit tests | PASS (827/827) | hyrulecastle qa200-build, 21 files. |
| Visual fidelity vs arena-view.jpg | PASS w/ P3 residual | latest-2002852.png: white grid, grey slabs, blue rounded tank, barrel+mantlet+muzzle, charcoal tread band+discs, tread marks, HUD+radar, soft shadows. Residual: shadows slightly lighter/softer than ref; corner step modest. Sparse walls per openness directive - not defect. |
| Infinite maze | PASS | Units in 827; BUG-28 agreement in p2p core. |
| Minimap/radar | PASS | Visible spawn/mobile; blips hold. |
| Combat | PASS | smoke (918ms 180 slew, 0 errors), combat-loop hit-kill-respawn, fpsdrive, p2p remote-hit alignErr=0.020 direct webrtc hop=yes +53.5s. |
| Mobile touch | PASS (31/31) | hyrulecastle qa200-mobile 8.4m, both orientations, shipped -PI/4 directions. |
| Performance | PASS | fps-probe 59.9 both viewports, median 16.7ms p95 16.7/16.8, drive 0 frames >20ms posterior. |
| IPFS fetch | PASS | Audit CID bafybeie...wvu 200 on :8452, verify-pin OK; both xhost legs loaded it online errors=0. |
| IPFS seeding | PASS | prod-kubo-bitswap strict; pin announced; publics delegated-routing PASS. |
| Same-host P2P local | PASS | qa200-p2p in 24/24: discovery, remote-hit, spawn-near, join-gate x2, join-diag x2. |
| Same-host P2P prod Kubo | PASS (13) | Bitswap, mesh, HTTPS mesh, BUG-13 zero errors, :8453 WSS-only, Safari-class, RTC/WT-less, WebKit, Safari<16, hung-IDB, publics, delegated. |
| Cross-host sky<->castle | PASS (180s reciprocal) | Sky QASky200 flock+nix develop: rostered +11.6s, webrtc +17.5s, relay secLeft 117->9 then limited=false +132.1s, FINAL +182.9s rostered lastLost=never prune connected-deferred errors=0 exit0. Castle QACastle200 RTX: rostered +13.7s, FINAL +184.3s same, exit0. 120s cutoff survived. |
| Maze agreement | PASS | BUG-28 + reciprocal rostering same CID. |
| Maintainability | PASS (1 nit) | No patch-package/patches/overrides; exact libp2p/Helia pins; upstream FaultTolerance.NO_FATAL + dial-only retry; spatialPubDisc wraps upstream. Audit predicates mirror pinned upstream dialFilter with live-matcher probes + NCs. Carried P3 AbortController.prototype.abort Safari shim in src/lib/ipfsSeed.ts - documented app shim, not node_modules patch. No js-libp2p forks; rust-libp2p WASM not warranted. |

## Defects

### No P0/P1/P2 at `2002852`.

### BUG-QA-615-1 (P3 carried, polish only)
```text
latest-2002852.png vs docs/reference/arena-view.jpg:
- HOLDING: white grid, grey slabs, blue hull, tread band+discs,
  barrel/mantlet/muzzle, tread marks, HUD+radar, soft shadows.
- STILL WEAK: shadows a touch lighter/softer than ref studio
  shadows; corner-disc step modest at 100%. Sparse thin walls are
  human openness directive - not counted.
```
Fix (optional): slightly stronger shadow opacity (lighting, corner factor already max 1.7x); keep colliders/muzzle + FPS gate.

### Nit P3 carried - AbortController shim in src/lib/ipfsSeed.ts (~L134-165); works, track upstream removal.

### Closed/confirmed
- CF-1 unit red: closed, now 827/827.
- 19-1 spawn-near: closed, PASS in-batch mover-aware this audit.
- 19-2 cross-host prune: closed, both legs HOLD>150s with live secLeft countdown + connected-deferred verdicts.
- F36-1/F36-2: hold (mobile 31/31, Safari<16 PASS).
- 19-4 mobile flakes: de-escalated, third clean single-slot 31/31.

## Prioritized Fixes for Builder
1. No P0/P1/P2. Ship-ready on this SHA; QA-PASS-on-exact-SHA gate satisfied for 2002852 lineage. Cloudflare flip still needs human secrets + DEPLOY_TONIGHT runbook (relay staged-unapplied by design).
2. P3 BUG-QA-615-1 optional shadow deepening (lighting only), re-verify FPS.
3. P3 track AbortController shim removal upstream.
4. Monitor: (a) audit-#6 on 7111f7a lineage needs one live p2p-core PASS before PASS on that SHA - absent/unneeded at 2002852 verified only. (b) Future relay-only erosion: connEvidence+prune stamps capture it, escalate with transcript. (c) S2 120/1000 gates UNPROVEN builder-tracked, outside PASS.
