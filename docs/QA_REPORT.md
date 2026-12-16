# QA Report — Tank2Tank @ `1784bac`

- **Tested commit:** `1784bacc38daabed74403773601c7684cae0f95c` (audit #11 `/tls/ws` secure-class sharpening). Delta since prior PASS `2002852`: Lane-0 netClient admission/gater audits #6–#11 only (`src/lib/netClient.ts` + `netClient.test.ts`; audits #6/#7/#8 rode the `7111f7a` lineage merged via `cfed1c3`, #9 `6a0802f`, #10 `32a44c7`, #11 `1784bac`). No `src/` gameplay/visual changes.
- **Hosts:** primary **hyrulecastle** (RTX 2060, 12t) via `tank2tank-run-remote.sh` slots `qa178-build/visual/p2p/mobile/pin/xcast/join2` (5 parallel); **skyloft** (`flock` + `nix develop` + `npm ci`) for sky cross-host leg. SSH castle OK (verified first, online).
- **Pinned CID tested:** built `1784bac` in `qa178-pin` slot, `scripts/pin.sh` (verify-pin OK) -> **`bafybeia4z54i4pugvcvf7llujny7y6f6jbb2wibl764elqpt525d7ppbwa`** announced via `ipfs provide once` (byte-identical to the CID in the task brief). Served 200 on `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/` (index + assets). Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, `kuboOnline` true. Note: live `:8451/bootstrap.json` rolled during audit to a newer commit/CID (`39a9662`/`bafybeiepo5j…`) by the fleet — brief CID and pinned `1784bac` CID both 200 throughout; cross-host legs ran on the `1784bac` CID explicitly.
- **Reference:** only `docs/reference/arena-view.jpg` (close-up deleted 2026-12-13, not used, not referenced).
- **Screenshots:** `latest-1784bac.png` (=`latest.png`, smoke end), `ref-pose-1784bac.png`, `fps-probe-1784bac.png`.

## Verdict: **PASS**

Third consecutive PASS. No P0/P1/P2 defects at `1784bac`. One E2E test failed once in a 5-slot parallel batch and passed isolated in 7.3s (classified flake, BUG-QA178-1 P3 below).

- Build/lint clean, **833/833 unit** (21 files; +6 vs `2002852`'s 827 — the audit #9–#11 netClient cases).
- Visual/combat/FPS **5/5**, zero page errors, **59.9 FPS** desktop+mobile (RTX 2060 ANGLE, median 16.7ms, 0 frames >20ms driving).
- Same-host P2P+IPFS batch **13/14 + 1 isolated PASS**: remote-hit direct webrtc (alignErr 0.025, hop=yes), spawn-near PASS, Bitswap strict (prod-kubo-bitswap incl. WSS-only/Safari-class/RTC-less/WebKit/hung-IDB/publics/delegated-routing), join-gate x2, join-diag x2.
- Mobile **31/31** single-slot (9.2m).
- Cross-host reciprocal **180s hold both legs** (HOLD>150s ROSTERED, lastLost=never, errors=0) — 120s relay cutoff survived on the `1784bac` CID.

### vs prior (`2002852` PASS)
No regressions; CF-1/19-1/19-2 stay closed. Audits #6 (quic-segmented webrtc-direct), #7 (3+-certhash WT), #8 (relayed Kubo-dead ip4-WT), #9 (host+udp run required), #10 (ipcidr/ip6zone heads survive), #11 (`/tls/ws/ws` + value-less `/tls/sni/ws` die insecure) now all live at this SHA and unit-green; the prior report's "(a gap: audit-#6 needs a live PASS on its lineage)" is closed — this audit ran `p2p.spec.ts` core (discovery/remote-hit/spawn-near/join-gate/diag) + prod-kubo bitswap green on exact `1784bac` bytes. Relay daemon/Caddy staged-unapplied by design (DEPLOY_TONIGHT) — not a defect. P3 visual shadow residual + AbortController shim nit carry. S2 stress UNPROVEN builder-tracked, outside matrix.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | PASS | hyrulecastle qa178-build: `npm run build` OK (24.4s, chunk-size warnings only), `eslint .` clean. Sky leg under real `nix develop` (node v24.22.3). |
| Unit tests | PASS (833/833) | hyrulecastle qa178-build, 21 files, 11.0s. |
| Visual fidelity vs arena-view.jpg | PASS w/ P3 residual | latest-1784bac.png: white grid floor, grey rounded maze slabs, simple rounded blue tank (barrel+mantlet+muzzle, charcoal tread band+road discs x5/side), tread marks, HUD pills+scoreboard+radar, soft shadows. Residual: shadows slightly lighter/softer than ref studio shadows — BUG-QA-615-1 carried, polish only. Sparse walls = human openness directive, not a defect. |
| Infinite maze | PASS | Units in 833; BUG-28 cross-peer agreement in p2p core (+3.7s phase). |
| Minimap/radar | PASS | Visible in latest/ref-pose/mobile frames; blips hold. |
| Combat | PASS | smoke (920ms 180° slew, 0 errors), combat-loop hit→kill→respawn, fpsdrive, p2p remote-hit alignErr=0.025 direct webrtc hop=yes (+24.7s), aimed shell seen by victim peer. |
| Mobile touch | PASS (31/31) | hyrulecastle qa178-mobile 9.2m single-slot, both orientations, screen-relative directions. |
| Performance | PASS | fps-probe 59.9 FPS both viewports (median 16.7ms, p95 16.7ms); drive probe 480 frames, 0 >20ms, 0 >33ms, shadowRefreshes 224 (28/s). RTX 2060 ANGLE confirmed in probe JSON. |
| IPFS fetch | PASS | Pinned `1784bac` CID `bafybeia…bwa` (verify-pin OK, announced), 200 on `:8452/ipfs/<CID>/` index+assets; both cross-host legs loaded it online, errors=0. |
| IPFS seeding | PASS | prod-kubo-bitswap strict in qa178-p2p batch (B seeded from A, gateway cut, blocksServed>0); publics/delegated-routing PASS in same batch. |
| Same-host P2P local | PASS | qa178-p2p: discovery, remote-hit direct webrtc, spawn-near (real+injected RTT), join-gate x2, join-diag x2; happy-path/sandbox/peers phases green. |
| Same-host P2P prod Kubo | PASS (in 13/14 batch) | Bitswap, mesh, HTTPS mesh, :8453 WSS-only, Safari-class, RTC/WT-less, WebKit, Safari<16, hung-IDB, publics, delegated — all in batch pass set. |
| Cross-host sky<->castle | PASS (180s reciprocal) | Sky QA178Sky (flock+nix develop, pinned CID): rostered +16.7s, evidence `[circuit-relay,webrtc] direct=true webrtc=true limited=true secLeft 30→…` then limited cleared, FINAL +185.9s rostered, `prune … removed=false reason=connected-deferred`, HOLD>150s, errors=0. Castle QA178Castle (RTX, same CID): rostered +17.8s, FINAL +183.5s, `limited=false secLeft=-`, HOLD>150s, errors=0. 120s cutoff survived both legs. |
| Maze agreement | PASS | BUG-28 phase in p2p core; reciprocal rostering on identical CID both hosts. |
| Maintainability | PASS (1 carried nit) | No patch-package/patches/overrides/forks; exact libp2p/Helia pins; upstream `FaultTolerance.NO_FATAL` + matcher-mirror predicates (live-probed against installed `@multiformats/multiaddr-matcher` 3.0.2 + `@libp2p/webtransport`/`webrtc` dialFilters, negative controls in tests). Hand-rolled predicates mirror upstream matchers because js-libp2p exposes no browser admission hook — documented per-audit in code; rust-libp2p WASM not warranted. Carried P3: `AbortController.prototype.abort` Safari shim in `src/lib/ipfsSeed.ts` (~L134–165) — app shim, not a node_modules patch; track upstream removal. |

## Defects

### No P0/P1/P2 at `1784bac`.

### BUG-QA178-1 (P3, test flake — no product fix required)
```text
tests/joining.spec.ts:32 "held join: stages + diagnostics live, sandbox drivable,
offline unlocks (desktop)" FAILED once in the qa178-p2p slot run under
5-way parallel load on hyrulecastle:
  expect(getByTestId('join-diagnostics')).toContainText('Peer ', 30s)
  Received: "node 12D3KooW…1X6qtransports wsbootstraps 1/1 connected
             bootstrap … (custom): connectedrelay reservation held …
             topic peers 1 · players 0direct webrtc peers 0page CID —…"
Repro: TANK2TANK_SLOT=qa178-p2p … npx playwright test tests/p2p.spec.ts
  tests/prod-kubo-bitswap.spec.ts tests/joining.spec.ts tests/public-bootstrap.spec.ts
  (concurrent with 4 other hyrulecastle slots). The diagnostics panel
  rendered live values but the literal "Peer " substring never appeared
  within 30s under load.
Isolated rerun (qa178-join2, single test, same SHA): PASSED in 7.3s.
Classification: load/timing flake consistent with prior 19-4 de-escalation,
NOT a defect in the audit-#9..#11 delta (joining UI untouched since
2002852; diagnostics content itself was correct and live in the failure).
Fix (optional, test-only): assert on the 'node 12D…' line or
'Topic players' first, or raise the 30s budget only for this assertion
under parallel load; do not loosen product code for it.
```

### BUG-QA-615-1 (P3 carried, polish only)
```text
latest-1784bac.png vs docs/reference/arena-view.jpg:
- HOLDING: white grid, grey slabs, blue hull, tread band+discs,
  barrel/mantlet/muzzle, tread marks, HUD+radar, soft shadows.
- STILL WEAK: shadows a touch lighter/softer than ref studio
  shadows. Sparse thin walls are the human openness directive — not counted.
```
Fix (optional): slightly stronger shadow opacity (lighting only); keep colliders/muzzle + FPS gate.

### Nit P3 carried — AbortController shim in `src/lib/ipfsSeed.ts` (~L134–165); works, track upstream removal.

### Closed/confirmed
- CF-1 unit red: closed, now 833/833.
- 19-1 spawn-near: closed, PASS in-batch this audit.
- 19-2 cross-host prune: closed, both legs HOLD>150s with live secLeft countdown + connected-deferred verdicts on `1784bac` CID.
- 19-4 mobile flakes: re-confirmed de-escalated (31/31 single-slot); BUG-QA178-1 is the same class in joining.spec under 5-way parallel load.
- Audit-#6 lineage gap from `2002852` report: closed — full p2p/prod-kubo batch green on exact `1784bac`.

## Prioritized Fixes for Builder
1. No P0/P1/P2. Ship-ready on this SHA; QA-PASS-on-exact-SHA gate satisfied for `1784bac`. Cloudflare flip still needs human secrets + DEPLOY_TONIGHT runbook (relay staged-unapplied by design).
2. P3 BUG-QA178-1 (optional, test-only): make the held-join diagnostics assertion load-tolerant; do not change product code.
3. P3 BUG-QA-615-1 optional shadow deepening (lighting only), re-verify FPS.
4. P3 track AbortController shim removal upstream.
5. Monitor: (a) future relay-only erosion — connEvidence+prune stamps capture it, escalate with transcript. (b) S2 120/1000 gates UNPROVEN builder-tracked, outside PASS. (c) Live `:8451/bootstrap.json` rolled to `39a9662` during this audit — ensure the fleet's published CID/commit pair stays verify-published-clean.
