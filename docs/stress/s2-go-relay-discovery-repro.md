# S2 go-relay discovery repro (#29953773, anti-thrash cap reached)

Three attempts to run the 60-peer pubsub gate against the go staging
relay all measured **0 KB/s/clients, isolated=60** despite 60/60 joins
and a valid generator. Minimal repro:

```sh
# on hyrulecastle slot (build x86_64 go binary in-slot: the remote
# runner rsyncs --delete, wiping any slot-local binary between runs;
# skyloft is aarch64, hyrulecastle x86_64 — never copy binaries across)
nix-shell -p go --run 'cd scripts/stress/relay-daemon && CGO_ENABLED=0 go build -o stress-relay .'
ulimit -n 65535
npx tsx scripts/stress/run.ts --go [--forwarder] --scenario ramp \
  --target 60 --workers 4 --profile pubsub --run-id s2-pubsub60-0XX --seed 42
```

| Run | Topology | Outcome |
|---|---|---|
| `s2-pubsub60-011go` | go relay, no gossipsub | 60/60 joins, relay CPU 1.9%, isolated 60 (discovery never propagates — no pubsub service) |
| `s2-pubsub60-012fwd` | + JS discovery-forwarder dialled into go relay | forwarder ready, still isolated 60 (forwarder's subscription has no pubsub endpoint on the relay to graft) |
| `s2-pubsub60-013goDisc` | go daemon + in-daemon discovery-only gossipsub (`WithFloodPublish(true)`, subscribed `_peer-discovery._p2p._pubsub` only) | still isolated 60 — go pubsub parameters/handshake vs js-libp2p workers unresolved within the 2-cycle cap |

Working contrast (same workers, same gate): the JS staging relay
(`scripts/stress/relay-server.mjs`, discovery-topic gossipsub +
circuit relay) meshes at 12 peers (`s2-pubsub12-008/009`: 10–12/12
heard gameplay, 11.9–16.1 KB/s after the #29953773 bounded-retry fix) —
so the blocker is specifically go↔js gossipsub interop/parameters on
the discovery leg, NOT the worker mesh leg.

Next investigator: add a 2-peer go-relay probe (reuse
`scripts/stress/s2-probe.ts` pointed at the go relay) and dump
`peer:discovery` events + `getSubscribers(DISCOVERY_TOPIC)` on both
sides before any 60-peer re-run. Do NOT re-run the 60-peer gate
against the go relay until a 2-peer probe meshes through it.
