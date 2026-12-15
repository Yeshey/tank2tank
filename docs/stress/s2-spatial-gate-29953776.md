# S2 1000-client gate attempt (#29953776) — BLOCKED by generator RAM floor; GameScene spatial wired behind two-factor gate

## Probe (Step 1, done first)
`s2-probe-2026-12-15195653` (hyrulecastle, `--go`, seed 42): **Arm A MESHED + Arm B MESHED** —
3rd consecutive passing run (after `…194142` #29953775, `02efd9d` original). Discovery
separation + limited-conn behaviour confirmed at HEAD; relay gameplay bytes structurally 0.

## 1000-client gate attempts (runbook ≤8min, ≥4GB free, ≤2 fix-retest cycles)
| Attempt | Shape | Outcome |
|---|---|---|
| 1 | `--target 1000 --workers 20 --profile spatial` | Aborted: free RAM <4GB floor (~4.15GB) mid-ramp; generator dialTimeouts (contention), relay unaffected |
| 2 | `--target 600 --workers 12 --profile spatial` | Aborted: free RAM <4GB floor (~4.16GB) |
| 3 (re-measure) | `--target 300 --workers 10 --profile spatial` | Ran to completion: joins 300/300, relay healthy (CPU 73%, RSS 80MiB, FD 191/65535, denials 0, gameplay 0) but **INVALID generator-bound** (workers 90-95% CPU, lag p95 1.2-1.6s) |

Anti-thrash cap (2 fix-retest cycles/failure) spent on scaling. **The 1000-client gate is NOT
claimed.** Relay CPU 71-73% at 300 concurrent reservations extrapolates to saturation before
1000 on this host class — a capacity check is owed before any pass claim.

## Harness bug fixed in this slice
Spatial isolation counted peers in EMPTY shards (heard 0 by construction) as partitions
(221/300 in run 3). Fix: worker reports `expectedNeighbours` from the deterministic
5×5×96u seeded world (`spatialPosFor`/`expectedSpatialNeighbours`, exported + unit-pinned in
`scripts/stress/spatial-gate.test.ts`); parent counts isolated only when
`heard==0 && expectedNeighbours>0` (pubsub keeps the strict rule).

## GameScene spatial wiring (behind gate, default OFF)
`spatialShardingEnabled()` in netClient requires BOTH `VITE_SPATIAL_SHARDING=1` AND
`VITE_SPATIAL_SHARDING_PUBLISHER_COUNT=<int>`; GameScene passes the position oracle only then.
Default ⇒ no oracle ⇒ plain single-topic path byte-identical (smoke E2E green). Flip both
build vars only after the 1000 gate + QA pass. S3 not started (runbook: S2 pass first).

## Next for S2
Leaner generator (more peers per process without the RAM blowup) or a two-host split;
relay-CPU capacity extrapolation @1000 before claiming the gate.
