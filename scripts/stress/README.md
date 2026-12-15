# S0 Stress Lane — staging relay load harness (runbook Step 1)

Two generator modes, **recorded separately, never confused**:

- **(a) Relay/GossipSub scale** (`run.ts` + `worker.ts` + `relay-server.mjs`):
  sharded Node worker processes, WS/WT/TCP only, **no node-datachannel
  WebRTC in bulk workers**. Measures concurrent reservations/connections +
  12 Hz pubsub against the staging relay.
- **(b) Real WebRTC**: Playwright Chromium pool on hyrulecastle (+ a small
  Node WebRTC cohort ≤32) measuring `/webrtc-signaling/0.0.1` latency,
  direct-upgrade rate and browser frame/CPU. *Not yet built — lands with
  the S1 gate run; mode (a) reports `timeToDirectMs: null` and
  `frameP95Ms: null` honestly until then.*

## Validity rule (the whole point)

Every report records **generator CPU + event-loop lag**. If the generator
saturates first (CPU >85% aggregate or lag p95 >100ms — see `report.ts`),
the run is **invalid**: fix sharding/batching and re-run once so the
baseline measures the relay ceiling, not the generator.

## Isolation (hard assert, not convention)

`allowlist.ts` refuses any listen/bootstrap address that is not loopback
or hyrulecastle staging. Prod skyloft Kubo addrs and the public Amino
fleet are refused by construction — a unit test pins both directions.

## CVE-2026-103936 pin test

`cve-pin.ts` + `cve-pin.test.ts`: every installed `@libp2p/webrtc` copy in
`package-lock.json` must be ≥6.0.28 (our pins: 8.0.2 direct, 7.0.6 nested
under `@helia/libp2p` — both patched). Runs in the normal unit suite.

## Run

```sh
npx tsx scripts/stress/run.ts --scenario smoke --target 2 --workers 1
npx tsx scripts/stress/run.ts --scenario steady-churn --target 200 --workers 8
```

Guardrails baked in: ≤8 min hard ceiling (process-group kill), ≥4 GB
free-RAM floor (abort, never OOM hyrulecastle), full cleanup on
exit/SIGINT/SIGTERM. Output: `docs/stress/<run>.json` + `<run>.md`,
seeded (`--seed`) and diffable.

## S1 gate run (validated 2026-12-15 #29953769)

Generator shards are **real child processes** (`vite-node worker.ts` —
`tsx` is NOT in our lockfile; vite-node is a vitest transitive dep and
always installed). One process per shard; `worker_threads` shared one
OS thread pool/heap and saturated ~170 nodes/process. A shard that
dies at spawn counts **invalid + named** (cpuPercent=999 sentinel),
never valid-with-zeros.

Profiles: `--profile pubsub` (full mode (a): gossipsub + 12Hz publish)
and `--profile reserve` (no gossipsub service — reservation gate
isolated from pubsub fan-out; S2 owns the pubsub leg).

Relay stats are piped to the parent (`RELAY_STATS` every 2s) for both
the JS relay and the go daemon (`--go` spawns
`scripts/stress/relay-daemon/stress-relay`; build it with
`cd scripts/stress/relay-daemon && CGO_ENABLED=0 go build -o stress-relay .`).
Reports carry peak + end snapshots and FD% (`fdLimit=65535` — the
daemon inherits the shell's `ulimit -n`, so rais
e it before a run:
hyrulecastle's default soft limit is 1024 and would otherwise be the
measured ceiling).

Daemon tunables that matter (the 187-conn cliff, #29953769): ConnMgr
lowWater (default 200 trims new inbound conns) and ResourceMgr
System.ConnsInbound (v0.52 default 576). Both are env-tunable in the
daemon and sized for the 2000 gate by default.

```sh
# S1 gate (reserve profile, true concurrent peak via steady-churn):
ulimit -n 65535
npx tsx scripts/stress/run.ts --go --scenario steady-churn --target 2000 --workers 8 --profile reserve --run-id s1-churn2000-001 --seed 42
```

## Scenarios

| Scenario | Shape |
|---|---|
| `smoke` | 2 peers hold 15s — harness self-check |
| `ramp` | sequential batches toward `--target` @ 12 Hz publish |
| `steady-churn` | hold 60s, each peer drops+rejoins once jittered (leak watch: relay FD/conns) |
| `burst` | short 5s hold, all-at-once join shape (backoff is the *peer's* job; the harness records the failure taxonomy) |

## Relay server

`relay-server.mjs`: js-libp2p Circuit Relay v2 + identify **only** — no
DHT, no Bitswap, **not subscribed to gameplay** (the S1 go-libp2p daemon
keeps the same no-gameplay-forwarding contract; `--relay <addr>` points
the harness at it, `--go` spawns the daemon). `applyDefaultLimit: false`
mirrors prod Kubo (the 128 KiB/2 min default killed Bitswap adoption in
test-relay history). Emits `RELAY_STATS` JSON every 2s (conns, FDs via
`/proc`, CPU, RSS). The go daemon emits the same shape (plus goroutines)
and is the S1/S2 measurement relay; the JS relay remains the S0
baseline comparator (its ~17-peer EOF ceiling is the known js-relay
limit).

## S2 gate shape (#29953787)

Attempts #7–#11 (120 peers / 10 workers = 12 per process) were all
INVALID generator-bound in hold (CPU 85–92%, lag p95 0.6–3.3s) even
after both discovery legs were throttled and proven firing — the
residual load is the formed mesh itself (gossipsub validation/
forwarding of ~800 discovery + ~570 gameplay msgs/peer/hold), so
per-process load scales with peers-per-worker. The S0 lever for that
is sharding: more workers, fewer peers per process, and a quiet host.
#29953787 tries 120/20w (6 peers/process) on hyrulecastle at HEAD
plus the mandatory 2-peer probe re-verification; the 1000-client gate
still needs a two-host generator split (20+ worker processes on a
12-thread host oversubscribe the scheduler), which is recorded
rather than faked.

```sh
npx tsx scripts/stress/run.ts --go --profile spatial --scenario ramp \
  --target 120 --workers 20 --seed 42 --run-id s2-spatial120-29953787
```

## Two-host generator (#29953788)

`--two-host` splits shards across this host and a remote staging host
(default skyloft via ssh-from-hyrulecastle) so no host exceeds ~6
worker processes — attempt #12 proved process count against the host
thread count, not CPU, invalidates the lag leg. Relay binds the
Tailscale IP:port; remote shards run `remote-worker.mjs` (ssh stdin,
cfg via `STRESS_REMOTE_CFG`, `REMOTE_LINE` wrappers). **Known defect
(#29953788):** the relay-host's OWN shards dial the Tailscale addr and
ws-error (joins 8/120 deterministic) — per-host dial addrs (loopback
local / Tailscale remote) are the named fix; prove with a 2-peer
two-host smoke before the 120-gate. Single-host shapes unaffected.
