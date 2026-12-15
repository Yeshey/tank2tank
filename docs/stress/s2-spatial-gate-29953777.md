# S2 spatial gate (#29953777, Lane 0) — generator anti-O(n²) + RAM-guard fix landed; 1000-client gate STILL BLOCKED (2/2 scaling retries spent)

## What shipped (this slice)
1. **Bounded discovery dials (worker anti-O(n²)):** `shouldDialDiscovered` +
   `peerHash01` in `scripts/stress/discovery.ts` (pure, unit-pinned).
   Worker keeps a deterministic hash-kept subset
   (`keep = clamp(12/n, 0.02, 1)`) plus a 12-connection bootstrap floor,
   caps concurrent discovery dials at 8/node with deferral (not drops).
   Before: dial-every-discovered-peer ⇒ O(n²) circuit conns (~90k dials
   at n=300; relay 71-73% CPU, 31% noise handshakes; workers saturated).
2. **RAM guard MemAvailable fix:** harness sampled `os.freemem()` =
   MemFree (<1GB permanently on cache-rich Linux: hyrulecastle MemFree
   0.95GB vs MemAvailable 13.5GB at rest) and aborted #29953776 healthy
   runs. `availableRamBytes()` now parses `/proc/meminfo` MemAvailable
   (freemem fallback off-Linux); pure parser unit-pinned in
   `scripts/stress/run-guard.test.ts`.
3. **Preflight per-worker cap:** pubsub/spatial shapes above
   100 peers/worker are refused up front with the named fix
   (workers ≥ ceil(target/100)) instead of burning an 8-min run.
4. **Relay hop economy:** `MaxCircuits` 64 → env-tunable default 16
   (upstream per-peer default) in `relay-daemon/main.go`;
   `GeneratorProfile` type now includes `'spatial'` (was cast through).

## Evidence (hyrulecastle, seed 42, go relay)
| Run | Shape | Result |
|---|---|---|
| `s2-go60-29953777` | pubsub 60/3w | **PASS valid** — joins 60/60, isolated 0, 7.7KB/s/client, relay CPU 49.9% (was 57.9% #29953775 / 73% @300 unbounded), FD 68, denials 0, gameplay 0 |
| `s2-spatial1000-29953777` (+retry b) | spatial 1000/20w | **ABORTED** at RAM floor mid-ramp (~4.05GB avail; 20 workers × libp2p ≈ host RAM). Anti-thrash 2/2 spent. |
| `s2-spatial600-29953777` | spatial 600/12w | ABORTED same floor (~4.2GB). |
| `s2-spatial300-29953777` | spatial 300/10w | Completed joins 300/300, denials 0, relay healthy (CPU 62.9%, FD 231) but **INVALID generator-bound** (lag p95 649ms all workers) AND **mesh did not form**: isolated=268, downstream 0KB/s. |

## Honest read of the 300 run
Bounded dials fixed the relay/worker saturation shape (joins 300/300,
denials 0, no dialTimeout storm) but at 300 the spatial cohort still
does not mesh: with a discovery-only relay, mesh formation needs
direct circuit dials between shard-neighbours, and the hash subset +
10s discovery interval leaves most peers with <floor useful grafts
inside the 15s hold (2 serial-start waves × 600ms apart ⇒ late peers
barely rebroadcast before hold ends). The 60-peer pubsub regression
PASS proves the policy doesn't break meshing at small n; the spatial
300 FAIL is a HOLD-WINDOW/discovery-cadence artefact of the generator,
not a relay partition — but it is NOT a gate pass, and per anti-thrash
(2 scaling retries spent) this slice does not retry. **S2 1000-client
gate remains OPEN.**

## Next (S2 gate attempt #3, needs human/host capacity decision)
- Longer hold (60s) + discovery interval back to 2s for spatial at
  n≥300, or shard-aware dial preference (dial discovered peers whose
  advertised position is in my 3×3 neighbourhood FIRST — needs position
  in discovery payload, currently absent: worker positions are local).
- RAM: 1000 peers needs either fewer/co-located leaner workers
  (connection-shared peers) or a two-host split (hyrulecastle 500 +
  skyloft-side generator against the staging relay — relay stays on
  hyrulecastle, loopback-only constraint lifted for the generator leg).
- Relay CPU @300 concurrent reservations still 62.9% — capacity check
  @1000 owed before any pass claim (extrapolation is not evidence).

Prod kubo.nix/skyloft untouched. S3 NOT started (requires S2 pass).
