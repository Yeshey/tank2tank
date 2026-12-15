# S2 spatial gate (#29953778, Lane 0, iteration #29953778) — hold-window + discovery-cadence fix landed; 300-spatial STILL FAILS (generator-bound); 1000-client gate remains OPEN

## What shipped (this slice)
1. **Hold-outlives-serial-start:** `requiredHoldMs(ppw) = ppw*600ms + 30s` in
   `scripts/stress/run.ts` (pure, unit-pinned in `run-guard.test.ts`).
   Pubsub/spatial profiles now hold `max(15s, requiredHoldMs(ppw))` instead
   of the flat 15s that expired BEFORE the last serial peer (30×600ms=18s)
   even joined in #29953777. Reserve/burst/smoke shapes unchanged.
2. **Spatial discovery back to product 2s:** the #29953777 10s spatial
   rebroadcast combined with the 15s hold gave late joiners ≤1 tick.
   `worker.ts` now uses 2000ms for ALL pubsub profiles (the product
   shape the gate is supposed to measure). Flood cost is judged by the
   generator-validity rule — a saturated run reads INVALID, never PASS.
3. **Report extras (additive, gate logic untouched):** `s2.measuredContactPeers`
   (count of peer-stats with heard>0) + `s2.relayPeak` (daemon peak conns/
   reservations/FDs/CPU/RSS) in `report.ts`. Legacy reports omit them;
   `renderSummary` unchanged.
4. **Topic constants:** worker now imports `GAME_TOPIC` from netClient
   instead of literal `'tank2tank/v1'` (3 sites) — same single-sourcing
   discipline as the product code.

## Evidence (hyrulecastle, seed 42, go relay, ulimit -n 65535)
| Run | Shape | Result |
|---|---|---|
| `s2-go60-29953778b` | pubsub 60/3w | **PASS valid** — joins 60/60, contact 60/60, isolated 0, 2.0KB/s/client, relay 59.9% CPU 47.4MiB FD 68, denials 0, gameplay 0. Window fix proven harmless at small n (hold 42s). |
| `s2-spatial300-29953778` (≈3 reps, 10w) | spatial 300/10w | **FAIL + INVALID generator-bound** — joins 290-297/300, isolated 158-174, 0.1-0.2KB/s, worker CPU 83-94%, lag p95 0.93-1.79s; relay healthy (CPU 54-67%, RSS ~95MiB, FD ~314/65535, denials 0, gameplay 0). Two of ~5 reps additionally RAM-aborted at the 4GB MemAvailable floor. |
| `s2-spatial1000/600` | — | **NOT RUN** — anti-thrash: the 300 shape already fails generator validity; scaling a generator-bound shape to 1000 only burns host RAM (the #29953777 floor aborts). |

## Honest read (what changed vs #29953777, what did not)
- The hold-window artefact is FIXED as a mechanism: pubsub-60 with the new
  42s hold passes cleanly and every peer proved contact (60/60). At 300 the
  mesh still does not form — but now for a DIFFERENT, measurable reason:
  **generator CPU-bound** (91-94% per worker, lag >1s). With 2s discovery
  + bounded dials, 30 libp2p nodes/process on a 12-thread host saturate
  before gossipsub grafts converge; late peers' dials time out under
  contention (dialTimeout 3-10/rep, all at peers 22-29). The relay itself
  is healthy throughout (54-67% CPU, zero denials) — this is NOT a relay
  partition and NOT evidence the product mesh fails.
- What the gate still owes (in order): (a) a generator that stays VALID at
  300+ (more workers/processes — host RAM floor binds at ~10 workers on
  hyrulecastle; two-host split per #29953777 note), or (b) shard-aware dial
  preference (position in the discovery payload). Until a *valid* 300-spatial
  run exists, the 1000-client gate (≤50KB/s/client, relay gameplay ~0, zero
  partitions) is **UNPROVEN** — downstream at 300 (0.1-0.2KB/s) is measured
  against a mesh that never formed, so it proves nothing either way.
- Runner note (learned this slice): `tank2tank-run-remote.sh` rsyncs with
  `--delete` — artifacts written in the slot during run N are GONE by run
  N+1 unless scp'd out or bundled into the same invocation. The reports
  embedded in this doc are from slot-side files scp'd directly; the
  `s2-spatial300b-29953778.md` summary text is quoted verbatim above.

Prod kubo.nix/skyloft untouched. S3 NOT started (requires S2 pass).
