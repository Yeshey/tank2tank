# S2 gate attempt #7 (#29953782) — start barrier decoupled; still INVALID generator-bound at 120

- **Change (generator-only, zero product/wire changes):** per-shard start
  barrier (`createStartBarrier` in `scripts/stress/worker.ts`, passed as
  `startBarrier:true` by `run.ts` for pubsub/spatial only). Every peer
  waits after peer-up until all peers in its shard acquired reservations,
  then arms publish/hold together. 180s fail-open timeout. Hold window
  unchanged (`requiredHoldMs`); `barrierHoldMs()` (30s) pinned for the
  post-barrier shape. Unit: 788/788 (was 784; +4 barrier/guard pins),
  build+lint clean. Barrier does NOT defer discovery dials (mesh
  formation during the wait is the proven #29953780 behaviour).

- **Evidence (hyrulecastle, seed 42, go relay, 120 peers / 10 workers):**
  - `s2-spatial120-29953782`: joins 120/120, dialTimeout 0, contact 107,
    isolated 13, 0.4KB/s/client, INVALID generator-bound (workers CPU
    87.7-90%, lag p95 644-2617ms). Relay peak 120 conns, FD 128 (0.2%),
    RSS 30.2MiB, denials 0, gameplay 0. Castle was contended during the
    run (parallel Lane-1 slot: vite build 77% + Chromium GPU).
  - `s2-spatial120-29953782b` (retest after load subsided 6.4→2.6):
    joins 120/120, contact 111, isolated 9, 0.6KB/s/client, INVALID
    generator-bound (CPU 85-88.9%, lag p95 up to 2758ms). Diag: attempts
    15.5/peer, ok 3.9, fail 9.9, openConns 4.0, subsShard 10.1, beaconsLearned
    114. Relay peak 120 conns, FD 0.2%, denials 0, gameplay 0.
  - Anti-thrash: 2 cycles spent on the lag leg. Recorded, not retried.

- **Honest read:** the barrier removes the early-peer-expiry artefact
  (isolated 13/9 vs 6/25 fluctuating and never the 71-268 of pre-barrier
  attempts) but the mesh-convergence churn itself (discovery emits
  ~108/peer, dial attempts 15.5 with only ~25% success) still saturates
  worker event loops at 12 peers/process on a contended 12-thread host.
  The gate therefore remains **UNPROVEN at 120, let alone 1000** — not a
  relay partition (0 denials, 120 reservations, FD 0.2% throughout).
  **S3 NOT started (S2 pass first, runbook order).** Prod kubo.nix/
  skyloft untouched.

- **Next attempt needs** (either): (a) discovery/dial thinning during
  the ramp phase only (defer non-neighbour dials until barrier open —
  the barrier makes this safe: neighbours unknown until beacons flow,
  so deferral must be beacon-gated, not blanket), or (b) a quiet-host
  window / two-host generator split (skyloft + hyrulecastle) so the
  1000-client gate measures the relay, not shared-host contention.
  Relay CPU is no longer the story at 120 (sampled 0% in these peaks
  vs 51-84% in earlier slices — go daemon sampling variance noted;
  capacity check at 1000 still owed before any pass claim).
