# S0 stress run s2-pubsub12-007 (ramp, relay-gossipsub-scale)

- valid: **true**
- seed 42, duration 21357ms, peers 12/12, joins 12/12
- generator: CPU 6% across 2 worker(s), event-loop lag p95 21ms
- relay 12D3KooWSQW3gECT3pjRieExffG1xSsBwTZ83VufWGzDSgPk1nLx: CPU 5.5%, RSS 129.5MiB, FD 35/65535, reservations 12 (denials 0, NO_RESOURCES 0), 0Mbps in / 0Mbps out, gameplay bytes 0
- time-to-first-peer p50 -ms / p95 -ms; time-to-direct p50 -ms / p95 -ms; direct-upgrade rate 0.000
- per-client downstream 0KB/s; browser frame p95 -ms
- profile pubsub
- relay peak: 12 conns (12 inbound), FD 35 (0.1%), CPU 5.5%, RSS 129.5MiB, reservations 12
- relay end (post-drain): 0 conns, FD 23, reservations 12
- S2: measured downstream 0KB/s/client, isolated peers 12, gate: FAIL at 12 peers (0KB/s/client, isolated=12)
- failures {"dialTimeout":0,"dialRefused":0,"reservationDenied":0,"noResources":0,"noiseHandshake":0,"yamuxReset":0,"other":0}
