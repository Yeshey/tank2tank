# S2 spatial gate (#29953780, Lane 0, iteration #29953780) — beacon-before-mesh fix landed; mesh leg PROVEN at 120 (isolated 71→0, beacons 0.4→108/peer); gate still FAILs on joins 110/120; 1000-gate UNPROVEN

## What shipped (generator/test only — zero product/wire changes)
1. **Beacons on the global discovery topic** (`worker.ts`): spatial beacons now ride
   `DISCOVERY_TOPIC` (the relay-meshed control plane) IN ADDITION to the sender's shard
   topic. The shard-only leg (#29953779) could only be heard after the mesh it was meant
   to guide existed (beaconsLearned 0.4/peer at 120). The discovery-topic leg is handled
   BEFORE the gameplay-topic gate in the message listener (discovery is not gameplay —
   `heardPeers`/bytes accounting untouched) and populates the same beacon table.
2. **Neighbour dial grant** (`discovery.ts` `neighbourDialGrantForBeacon` +
   `NEIGHBOUR_BEACON_DIAL_GRANT=3`): on the unknown/non-neighbour→neighbour transition a
   peer gains +3 dial attempts beyond its per-peer cap (`dialCeilings`) and is queued
   immediately — the base 5-attempt budget was typically already spent on unknown/hash
   dials before any beacon arrived. Repeat neighbour beacons grant 0 (no inflation).
3. **peerStore.get latent-read fix** (`worker.ts` `storedAddrsFor`): libp2p v3's
   `peerStore.get` is ASYNC (Promise, rejects NotFoundError on a miss). The two
   pre-existing reads treated it as sync (`get(...)?.multiaddrs` off a Promise →
   always `[]`) — every discovery dial silently used the synthesized seed (works: one
   shared staging relay), while the unawaited rejection floated. Discovery-topic beacons
   triggered the drain path earlier/at higher rate and the floated rejection killed
   workers (Node `--unhandled-rejections=throw`). Fix: one awaited+caught accessor
   (reads real `addresses[].multiaddr` when identify has landed them, `[]` otherwise),
   async single-flight drain, awaited retry reads, plus a per-process
   `unhandledRejection` containment in the worker (log + count + continue — a generator
   shard must never die of a floated rejection; counted in `peer-stats.unhandledRejections`).
   NOTE: `netClient.ts` reads are already correct (awaited under
   `withPeerStoreGetDeadline`, `.addresses` shape) — product unaffected.

## Evidence (hyrulecastle, seed 42, go relay, ulimit -n 65535)
| Run | Shape | Result |
|---|---|---|
| `s2-spatial120-29953780` (final) | spatial 120/6w | **FAIL valid** — joins 110/120, isolated **0** (was 71), contact 110, 0.5KB/s/client, lag p95 53ms, 10× dialTimeout (last 2 peers in 2 workers, EncryptionFailedError) + relay 84% CPU/59MiB/FD 133/65535, 0 denials, gameplay 0. Diag: attempts 32.4/peer, ok 4.7, **beaconsLearned 108.3** (was 0.4), openConns 5.0, subsShard 11.1 (was 2.6). |
| `s2-spatial120-29953780` (rep 1) | spatial 120/6w | FAIL valid — joins 106/120, isolated 4, beacons 102.1 (pre-crash-fix shape, same mesh result). |
| (crash reps) | spatial 120/6w | Two reps crashed workers with NotFoundError (unawaited `peerStore.get`) — fixed by (3) above; anti-thrash: 2 fix cycles spent on the crash leg, joins leg recorded not retried. |

## Honest read
- **The mesh-formation leg is fixed.** Beacons precede the mesh (108 learned/peer),
  shard-aware dials steer grafts (subsShard 2.6→11.1), and NO peer with expected
  neighbours is isolated at 120 — the #29953779 "beacons can't precede the mesh"
  blocker is closed, with the generator VALID (lag p95 ~50ms, CPU 77%).
- **The gate still FAILs at 120 on joins, not partitions:** the last ~2 peers per
  some workers time out their relay RESERVATION dial (`dialTimeout` ×10,
  EncryptionFailedError) under serial-start contention while the relay runs at
  77-91% CPU doing hop handshakes. Anti-thrash cap (2 fix-retest cycles on the
  crash failure) spent — this leg is recorded, not retried this slice.
- Relay at 120 concurrent reservations is already at ~84% CPU — extrapolating to
  1000 concurrent on this daemon/CPU class needs a capacity check before any
  1000-client pass claim (unchanged from #29953779).
- **1000-client S2 gate remains UNPROVEN. S3 NOT started (S2 pass first, runbook
  order).** Next attempt needs: (a) joins leg — reservation-dial timeouts under
  contention (backoff/serial-settle tuning or relay CPU headroom), then (b) 300
  valid, then 1000 (hyrulecastle RAM binds ~10 workers; two-host split likely).
  Prod kubo.nix/skyloft untouched. Zero product/wire changes.
