# S2 gate attempt #8 (#29953783) — beacon-gated pre-barrier deferral; still INVALID generator-bound at 120

- **Change (generator-only, zero product/wire changes):** spatial
  pre-barrier dial deferral gated on beacon knowledge (the #29953782
  named next step). While a shard's start barrier is closed, unknown
  candidates dial only as 2-conn hash-kept ballast
  (`shouldDialUnknownPreBarrier`, discovery.ts) and known non-neighbours
  never dial; beacon-proven neighbours keep the normal dial-until-24
  leg. Rejected candidates are PARKED (`deferredDiscovered`) and the
  barrier-open drain (`createStartBarrier.onOpen`) re-evaluates them
  under the full legacy policy — deferral, never a drop. Post-barrier
  behaviour is bit-identical to #29953782 (park removed by the drain's
  post-open check; pubsub profile untouched). Diag: additive
  `preBarrierDeferred` on peer-stats → `s2.diag.preBarrierDeferredMean`.
- **Unit:** 789/789 (+1 ballast/barrier-open pin), build+lint clean.
- **Evidence (hyrulecastle, seed 42, go relay, 120 peers / 10 workers):**
  - `s2-spatial120-29953783`: joins 120/120, dialTimeout 0, contact 117,
    isolated 3, 0.6KB/s/client, **INVALID generator-bound** — all 10
    workers CPU 88-99% > 85%, lag p95 247-2666ms > 100ms. Diag:
    discEmits 112.8, dialAttempts 16.8 (ok 5.1 / fail 10.6), openConns
    6.2, subsShard 11.7, beaconsLearned 116.9, preBarrierDeferred 40.7.
  - `s2-spatial120-29953783r` (retest, 2/2 cycles spent): joins 120/120,
    contact 107, isolated 13, 0.4KB/s, **INVALID generator-bound** — 8/10
    workers CPU >85%, all 10 lag p95 >100ms (max 2588ms). Diag mirrors
    run 1 (attempts 17.5, deferred 37.8). Relay healthy throughout
    (120 conns, FD 0.2%, RSS ~36MiB, denials 0, gameplay 0).
- **Honest read:** the deferral WORKED as designed (preBarrierDeferred
  ~38-41 distinct peers parked per node; isolated fell 9→3 on run 1) —
  but the lag leg is NOT in the pre-barrier discovery dials. Attempts
  total barely moved (15.5 → 16.8/17.5): the post-barrier drain +
  graft convergence + 1Hz dual-topic beacons saturate the same 12-peer
  worker loops. The #29953782 hypothesis ("load is in discovery/dial
  churn during JOIN") is therefore REFUTED for this slice: the churn is
  in convergence AFTER the open. Anti-thrash 2/2 spent. **1000-gate
  UNPROVEN. S3 NOT started (S2 pass first, runbook order).** Prod
  kubo.nix/skyloft untouched.
- **Next attempt needs** (pick one, don't re-try deferral variants):
  (a) profile a worker under convergence — which libp2p service burns
  the event loop (gossipsub heartbeat/graft churn vs discovery-topic
  flood at 120 subscribers vs 12Hz×12 publish fans) before touching
  policy again; or (b) two-host generator split (skyloft + hyrulecastle,
  6+6 workers) so the gate measures the relay, not shared-host
  contention; or (c) quiet-host window. Relay capacity at 1000 still
  owed a check before any pass claim.
