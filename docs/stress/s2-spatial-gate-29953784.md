# S2 gate attempt #9 (#29953784) — worker profiler landed; game-topic discovery leg REFUTED; flood is on DISCOVERY_TOPIC itself

- **Change:** (1) New generator profiler (`scripts/stress/worker.ts`, additive,
  gate untouched): process CPU split ramp(start→barrier-open) vs hold, hold-phase
  lag, received messages by bucket (discovery/gameplay/other) + publishes by leg.
  Pure helpers `messageBucket`/`phaseCpuPercent` unit-pinned
  (`scripts/stress/profile.test.ts`, +5 tests; full unit 794/794).
  (2) One profile-driven generator fix: spatial peers no longer broadcast
  pubsub-peer-discovery on GAME_TOPIC (every spatial peer subscribes to it, so
  those broadcasts flood the mesh while reaching nobody as discovery) — spatial
  broadcasts stay on DISCOVERY_TOPIC only. Pubsub profile keeps the product shape.
  Zero product/wire changes.
- **Run 1 `s2-spatial120-29953784` (hyrulecastle, seed 42, 120/10w, go relay):**
  INVALID generator-bound (CPU 87%, lag p95 2674ms, joins 120/120, isolated 9).
  **Profiler verdict:** ramp is INNOCENT (mean wall 0.95s, ramp lag p95 93ms);
  the 40s hold burns 87% CPU receiving **1460 discovery msgs/peer vs 119
  gameplay** (+66 other). Pubs: game 49.4, beacons 15.7×2 legs. Relay healthy
  (120 conns, FD 0.2%, RSS 35MiB, denials 0, gameplay 0).
- **Run 2 `s2-spatial120-29953784b` (the fix):** still INVALID (CPU 77%, lag
  p95 3410ms, joins 120/120, isolated 18). Discovery received **1488.7/peer —
  UNCHANGED**, gameplay 142.9, other 0.0 (the game-topic leg was indeed removed:
  'other' 66→0). **Refuted:** the flood rides DISCOVERY_TOPIC itself — every
  peer subscribes to it and publishes a 1Hz beacon + 10s discovery rebroadcast;
  at 120 subscribers mesh fan-out delivers ~1490 msgs/peer over the 40s hold
  (~37/s/peer ≈ every peer's beacon+rebroadcast relayed). The CPU drop
  (87→77%) is within run noise and lag got worse — not claimed as progress.
- **Anti-thrash:** 2 cycles spent (profile run + fix run). Per #29953783's own
  rule, do NOT try a third policy variant blind. **Next attempt (measured, pick
  one):** (a) throttle the discovery-topic beacon leg itself — e.g. beacon on
  DISCOVERY_TOPIC only until first neighbour graft, then shard-topic only, or
  1Hz→0.2Hz after mesh forms (beaconsLearned already 116-118/peer: the table
  saturates early, later beacons carry no new information); (b) profile inside
  libp2p (gossipsub heartbeat/forward vs message handling) with a stack sample
  during hold; (c) two-host generator split (skyloft+hyrulecastle) so worker CPU
  stops being the measured ceiling. Relay capacity at 1000 still owed.
  **1000-client S2 gate UNPROVEN. S3 NOT started (S2 pass first, runbook order).**
  Prod kubo.nix/skyloft untouched. Feature branch `feat/l0-s2-profile-29953784`.
