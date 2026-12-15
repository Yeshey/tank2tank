# S2 spatial gate (#29953779, Lane 0, iteration #29953779) — density + position + conn-status fixes landed; 300-spatial still generator-bound FAIL; 1000-gate UNPROVEN

## What shipped (generator/test only — zero product/wire changes)
1. **Density-scaled spatial world** (`spatialWorldSide`): the fixed 5×5 world demanded
   ~228KB/s/client at 300 by construction (36% neighbourhood) — over the 50KB/s gate
   even if meshed. World side now `max(5, ceil(sqrt(n)))` shards (~1 peer/shard).
2. **Global-index positions**: `pos` used the shard-local index while
   `expectedNeighbours` used the global index — every worker collapsed onto the same
   ~25 shard positions. Fixed to global everywhere.
3. **Dead conn-status field (retry-storm root cause)**: worker read `c.stat?.status ===
   'OPEN'`; libp2p v3 has no `stat` field and status is lowercase `'open'` on
   `c.status`. Every dial read as failed → retries to cap (160 attempts/peer).
   `peer:connect` is now authoritative; post-dial check reads `c.status`.
4. **Spatial beacons + shard-aware dials** (`spatialShouldDial`): 1Hz shard beacons on
   the peer's own shard topic; known-neighbour dial-until-24, known-non-neighbour
   floor-4, unknown legacy hash+floor. Spatial discovery rebroadcast 2s→10s.
5. **Diagnostics**: `s2.diag` (discEmits/dialAttempts/dialled/dialOk/dialFail/
   beaconsLearned/openConns/subsGame/subsShard means) — gate logic untouched.

## Evidence (hyrulecastle, seed 42, go relay, ulimit -n 65535)
| Run | Shape | Result |
|---|---|---|
| `s2-go60-regress-29953779` | pubsub 60/3w | **PASS valid** — joins 60/60, isolated 0, 1.7KB/s/client, relay 64.4% CPU/45MiB/FD 68, denials 0, gameplay 0. |
| `s2-spatial120-29953779` | spatial 120/6w | **FAIL valid** — joins 120/120, lag p95 25ms, contact 49/120, isolated 71, 0KB/s; diag attempts 59.3/peer ok 7.9 fail 51.4, openConns 8.7, subsShard 2.6, beacons 0.4. Mesh leg works; dial success ~13%, beacons can't precede the mesh. |
| `s2-spatial300-29953779c` | spatial 300/10w | **FAIL + INVALID generator-bound** — lag p95 934ms, isolated 272, attempts 98.4/peer, subsShard 0.5; relay healthy (47% CPU, 95.9MiB, FD 310/65535, 300 reservations, denials 0). |
| `s2-spatial300-29953779` | spatial 300/10w (attempt-att4) | **FAIL + INVALID** — lag p95 869ms, isolated 277, joins 300/300 (pre conn-status fix). |
| `s2-spatial60-29953779c` | spatial 60/3w | **FAIL valid** — joins 60/60, isolated 18, contact 42, diag dialOk 7.5/openConns 8.5 (post field fix). Small-n spatial expected-neighbour sparsity dominates. |

## Honest read
- The pubsub mesh leg is healthy at HEAD (60/60 PASS, regression holds).
- Spatial-120 is the first VALID spatial run: the dial policy now functions
  (attempts down 160→59/peer, ok>0, openConns 8.7) but grafts don't converge in
  the hold window — beacons learned 0.4/peer means the position channel trails
  the mesh it is supposed to guide. At 300 the workers saturate (lag ~900ms)
  before convergence — generator-bound, not a relay partition (relay 47% CPU,
  0 denials throughout).
- **1000-client S2 gate remains UNPROVEN.** Next: 2-peer spatial probe (does a
  known-neighbour pair graft?) or two-host generator split. S3 NOT started.
  Prod kubo.nix/skyloft untouched. Unit 778/778, build+lint clean.
