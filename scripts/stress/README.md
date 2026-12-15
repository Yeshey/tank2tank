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
the harness at it). `applyDefaultLimit: false` mirrors prod Kubo (the
128 KiB/2 min default killed Bitswap adoption in test-relay history).
Emits `RELAY_STATS` JSON every 2s (conns, FDs via `/proc`, CPU, RSS).
