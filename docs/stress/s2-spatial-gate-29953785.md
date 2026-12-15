# S2 gate attempt #10 (#29953785) — discovery-beacon throttle landed; mesh leg PASSes at 120 (isolated 0, contact 120) but run still INVALID generator-bound; hold CPU now mesh fan-out, not discovery

- **Change (generator-only, zero product/wire changes):** the
  #29953784 gate doc's named option (a) — throttle the DISCOVERY_TOPIC
  spatial-beacon leg once the position table saturates. New pure
  `shouldThrottleDiscoveryBeacon` (`scripts/stress/discovery.ts`):
  throttle when `tableSize >= max(16, ceil(0.6 * cohort))`; the worker
  publishes the discovery leg at most once per
  `BEACON_THROTTLE_INTERVAL_MS` (10s) once throttled. The shard-topic
  leg stays 1Hz; pubsubPeerDiscovery rebroadcasts unchanged (10s
  spatial); pubsub profile untouched. +3 unit tests (discovery.test;
  full unit **797/797**, +3 vs #29953784's 794).
- **Run (`s2-spatial120-29953785`, hyrulecastle seed 42, 120/10w, go
  relay):** joins **120/120**, **isolated 0** (was 9/18), contact
  120/120, **S2 gate line PASS at 120** (1.5KB/s/client ≤ 50, relay
  gameplay 0) — but **valid:false INVALID generator-bound** (workers
  CPU 86.8-92.3%, lag p95 up to 3303ms; relay healthy: 120 conns,
  FD 0.2%, RSS 42MiB, denials 0, gameplay 0). Host had a parallel
  Lane-1 Chromium during the run (load 12.9 at end) — noted, not
  claimed as sole cause (same INVALID shape on quieter windows in
  #29953784).
- **Profiler verdict (the attempt worked AS DESIGNED, and refutes the
  next guess):** pubBeaconDiscovery **15.7 → 5.6/peer** (publish leg
  actually throttled); msgDiscovery received 1460 → **825/peer**;
  beaconsLearned 118.6 (saturated, unchanged); ramp innocent again
  (lag p95 60.5ms). BUT gameplay received **119 → 426/peer** and
  downstream 0.4 → 1.5KB/s: the mesh genuinely formed this run
  (isolated 9→0), so hold CPU (88.7%, lag 3303ms) is now dominated by
  REAL mesh fan-out + shard-beacon handling, not discovery flood.
  Discovery is still the bigger bucket (825 vs 426) — its remainder is
  the unchanged 10s pubsubPeerDiscovery rebroadcasts fanned out over
  the 120-subscriber mesh, which this slice deliberately did not touch.
- **Anti-thrash:** 1 fix + 1 gate run this slice (the failed `--go`
  build leg was infra, fixed via the store Go path, no repeat run
  spent on it). Per #29953784's rule, do NOT stack a second policy
  variant blind on this run. **Next attempt (measured, pick one):**
  (a) throttle the pubsubPeerDiscovery rebroadcast in the spatial
  profile too (10s → table-gated, same signal) — attacks the residual
  825; (b) two-host generator split (skyloft+hyrulecastle) so worker
  CPU stops being the measured ceiling — at 120 peers/10 workers the
  VALID bar (≤85% CPU AND lag p95 ≤100ms per worker) is what fails,
  and a formed mesh at 12Hz×12 nodes/process may simply exceed one
  core on this host class; (c) stack-sample inside libp2p during hold
  (gossipsub forward vs message handling) before any further cut.
  **1000-client S2 gate UNPROVEN. S3 NOT started (S2 pass first).**
  Prod kubo.nix/skyloft untouched. Feature branch
  `feat/l0-s2-beacon-throttle-29953785`.
