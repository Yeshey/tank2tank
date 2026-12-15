# S2 gate attempt #11 (#29953786) — pubsubPeerDiscovery rebroadcast throttle landed + PROVEN firing (gate 2→1/peer) but hold CPU still generator-bound; mesh leg PASSes (isolated 0 in run a/b); 1000-gate UNPROVEN, S3 not started

- **Change (generator-only, zero product/wire changes):** the
  #29953785 gate doc's named option (a) — table-gate the spatial
  profile's `pubsubPeerDiscovery` rebroadcast on the SAME saturation
  signal as the #29953785 beacon throttle. New pure
  `shouldBroadcastPubDisc` + `PUBDISC_THROTTLE_INTERVAL_MS` (30s)
  (`scripts/stress/discovery.ts`): below saturation the leg broadcasts
  at its configured 10s interval (mesh-formation rate unchanged); at/
  above saturation (`shouldThrottleDiscoveryBeacon`) it trickles to
  ≤1/30s. The upstream module has no throttle knob (`_broadcast` skips
  only on zero subscribers, never true in a meshed cohort), so the
  worker wraps `_broadcast` on the instance. +4 unit tests; full unit
  **801/801**, build+lint clean. Branch
  `feat/l0-s2-beacon-pubdisc-throttle-29953786`.
- **Wrap-install bug chain (3 runs, honest record):** run a
  (`s2-spatial120-29953786`) wrapped via `node.peerDiscovery` — that
  property does not exist in libp2p v3, wrap never installed
  (pubDiscGate 0/peer, msgDiscovery 871 unchanged). Run b
  (`…120b…`) scanned `node.components` — still 0/peer (the pinned
  components bag read found nothing; never asserted). Run c
  (`…120c…`) installs via the LIBRARY ENTRY factory
  (`pubsubPeerDiscovery(init)` wrapped by `spatialPubDiscFactory`,
  captured synchronously inside `createLibp2p`, lazy-armed after
  `beaconState` exists) — **PROVEN firing: pubDiscGate 2/peer,
  pubDiscReal 1/peer** (2 gate ticks in the ~39s hold: first tick
  broadcasts, second suppressed inside the 30s window). The lesson is
  load-bearing for the next attempt: an instance-capture that can
  silently miss WILL silently miss twice; capture at construction.
- **Runs (hyrulecastle seed 42, 120/10w, go relay), all three:**
  joins **120/120**, failures all-zero, relay healthy (120 conns,
  FD 0.2%, ~36MiB, denials 0, gameplay 0). Gate line: run a **PASS**
  (isolated 0, 2.1KB/s), run b **PASS** (isolated 0, 1.1KB/s), run c
  FAIL-by-1 (isolated 1, 2.2KB/s — one peer heard 0 gameplay senders
  with expectedNeighbours>0; contact 119/120, beaconsLearned 118.3,
  subsShard 15.1 — mesh formed without that peer). All three
  **INVALID generator-bound** (hold CPU 85.5-91.5%, lag p95
  2026-3303ms; ramp innocent again, lag p95 ≤61ms). Profiler: run c
  msgDiscovery 801/peer (vs 825 attempt #10 — the pubdisc leg is now
  ~1 real broadcast/peer/hold, so the residual discovery bucket is
  the throttled beacon leg fanned out over the 120-subscriber mesh +
  gossipsub control traffic), msgGameplay 568/peer (mesh formed),
  pubBeaconDiscovery 5.9, pubDiscGate 2 / pubDiscReal 1.
- **2-peer probe re-verified at HEAD (`s2-probe-2026-12-15221414`,
  `--go`): Arm A + Arm B both MESHED** — fifth consecutive passing
  run. Discovery separation + limited-conn answers unchanged; relay
  gameplay bytes structurally 0.
- **Anti-thrash:** 1 fix + 3 gate runs this slice (runs a/b were the
  wrap-install diagnostics — each spent run named the next install
  path; run c is the measured attempt). Per the #29953784/#29953785
  rule, do NOT stack another throttle variant blind on this run.
  **Next attempt (measured, pick one):** (a) two-host generator split
  (skyloft+hyrulecastle) — at 12 peers/process the VALID bar
  (≤85% CPU AND lag p95 ≤100ms/worker) fails on a formed mesh even
  with both discovery legs throttled (hold CPU 85-92% is gossipsub
  validation/forward of ~800 discovery + ~570 gameplay msgs/peer);
  (b) in-libp2p stack sample during hold (gossipsub forward vs
  message handling vs discovery-topic mesh maintenance) before any
  further cut; (c) quiet-host window (runs a-c shared the host with
  parallel lane work at load ~3-5).
  **1000-client S2 gate UNPROVEN. S3 NOT started (S2 pass first).**
  Prod kubo.nix/skyloft untouched.
- **Lesson (don't re-derive):** a wrap installed by post-hoc bag
  reads (`node.peerDiscovery`, then `node.components`) missed silently
  TWICE — both times the run still "passed the gate line" while the
  throttle never existed. Capture upstream instances at construction
  (factory wrap) and assert a firing counter in the profiler; a
  counter that reads 0 is a failed install, not a quiet mesh. And
  when both discovery legs are throttled and hold CPU still sits at
  85-92%, the bottleneck is the mesh itself — stop cutting discovery
  legs and split the generator or profile the stack.
