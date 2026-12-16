# S2 spatial gate — freeze-branch attempts (2026-12-16 ~00:30–00:45 CET)

Branch `feat/s2-spatial-sharding` (off `6158c14`). Serialized on
hyrulecastle (no QA contention), guardrails on (≤8 min runs, ≥4 GB RAM
floor, process cleanup verified — no orphans, 12 GB free after).

## What passed
- **Unit: 826/826** (hysteresis directional dead-zone, regional topics,
  distance prune, spawn cell-cap pins). Build+lint clean.
- **Cross-cell E2E PASS** (`tests/spatial-cross-cell.spec.ts`, 58.1s):
  boundary pair (88u|104u across the 96u shard line) roster each other,
  far tank at 500u receives/roster ZERO gameplay traffic, crossing at
  the seam keeps sync. NOTE: this run also caught+fixed a real product
  bug — regional discovery topics computed once at node-create pin
  discovery to birth cells; the global discovery leg now always rides
  along (see netClient `spatialDiscoveryTopics` correction).
- **2-peer probe MESHED both arms** (`s2-probe-2026-12-16003506`, fresh
  go daemon): discovery separation works, limited-conn graft refused
  neither arm; relay gameplay bytes 0.

## What did NOT pass (honest, anti-thrash stopped)
| Run | Shape | Joins | Valid | Result |
|---|---|---|---|---|
| s2-spatial1000-freeze | 1000p/20w ramp, go relay (fresh binary) | 1000/1000 | ✅ gen 15%, lag p95 67ms | FAIL gate: downstream 0 KB/s, isolated 1000 — mesh never formed |
| s2-spatial120-freeze | 120p/20w ramp | 120/120 | ✅ gen 4% | FAIL gate: isolated 120 (same signature) |
| s2-spatial1000-freeze2 | 1000p/20w | — | — | ABORTED by harness RAM guardrail (available <4 GB) |
| s2-spatial1000-freeze3 | 1000p/12w | — | — | ABORTED by harness RAM guardrail (same) |

Root cause of the isolated=100% signature (bisected): the cached
`/tmp/tank2tank-s1-daemon-build/stress-relay` binary predates the
discovery-forwarder daemon (`DISC_RX` absent) — with a FRESH build the
2-peer probe meshes in both arms. The 1000/120 runs above used the
stale binary via the runner's rsync-delete trap (binary wiped between
invocations; `cp` from the old cache restored the stale one). The
freeze2/freeze3 retries built fresh in-call but hit the ≥4 GB RAM
floor during mesh convergence (generator-side memory: 1,000 libp2p
nodes + discovery tables) and aborted by design — no OOM, no orphans.

## Verdict
- **S2 1,000-client gate: UNPROVEN** (not failed on protocol grounds —
  never got a valid fresh-binary 1,000 run inside guardrails).
- **S3/S4: not started** (correctly gated).
- **Do NOT merge to main.** Product code is flag-gated OFF by default
  (VITE_SPATIAL_SHARDING + publisher-count unset ⇒ byte-identical
  behaviour), so the branch is safe to sit.

## Next (post-freeze, in order)
1. Fresh-binary 1,000 run with the RAM floor made honest for generator
   scale (raise worker heap headroom per process, more workers with
   fewer peers each, or accept a longer ramp at 12 workers) — the
   abort is generator memory, not relay (relay sat at 84 MiB / 0
   gameplay bytes throughout).
2. If valid: confirm ≤50 KB/s/client + zero partitions inside cells →
   S3 dialer-gate relaxation measurement.
3. S4 greeter spec lock (fan-in cap 20–30 + handoff) before any S4 code.
