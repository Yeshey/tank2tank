# S0 stress run s2-pubsub60-006 (ramp, relay-gossipsub-scale)

- valid: **true**
- seed 42, duration 26422ms, peers 39/60, joins 39/60
- generator: CPU 7% across 4 worker(s), event-loop lag p95 20.8ms
- relay 12D3KooWJEDBH5jytNCk2chQYWawH9EMDGTvNgBP1oJjyp2BiJbm: CPU 11.5%, RSS 136.8MiB, FD 62/65535, reservations 39 (denials 0, NO_RESOURCES 0), 0Mbps in / 0Mbps out, gameplay bytes 0
- time-to-first-peer p50 -ms / p95 -ms; time-to-direct p50 -ms / p95 -ms; direct-upgrade rate 0.000
- per-client downstream 0KB/s; browser frame p95 -ms
- profile pubsub
- relay peak: 39 conns (39 inbound), FD 62 (0.1%), CPU 11.5%, RSS 136.8MiB, reservations 39
- relay end (post-drain): 5 conns, FD 28, reservations 39
- S2: measured downstream 0KB/s/client, isolated peers 39, gate: FAIL at 60 peers (0KB/s/client, isolated=39)
- failures {"dialTimeout":0,"dialRefused":0,"reservationDenied":0,"noResources":0,"noiseHandshake":0,"yamuxReset":0,"other":21}
