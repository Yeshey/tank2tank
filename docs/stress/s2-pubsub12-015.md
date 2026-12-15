# S0 stress run s2-pubsub12-015 (ramp, relay-gossipsub-scale)

- valid: **true**
- seed 42, duration 18844ms, peers 9/12, joins 9/12
- generator: CPU 47% across 4 worker(s), event-loop lag p95 26ms
- relay 12D3KooWRxHAi1igG8P7LqnKizReWUUzDTm6j6uPHmxL1MTmERNd: CPU 36%, RSS 133.8MiB, FD 32/65535, reservations 9 (denials 0, NO_RESOURCES 0), 0Mbps in / 0Mbps out, gameplay bytes 0
- time-to-first-peer p50 -ms / p95 -ms; time-to-direct p50 -ms / p95 -ms; direct-upgrade rate 0.000
- per-client downstream 16.1KB/s; browser frame p95 -ms
- profile pubsub
- relay peak: 9 conns (9 inbound), FD 32 (0%), CPU 36%, RSS 133.8MiB, reservations 9
- relay end (post-drain): 0 conns, FD 23, reservations 9
- S2: measured downstream 16.1KB/s/client, isolated peers 0, gate: FAIL at 12 peers (16.1KB/s/client, isolated=0, joins=9/12)
- failures {"dialTimeout":0,"dialRefused":0,"reservationDenied":0,"noResources":0,"noiseHandshake":0,"yamuxReset":0,"other":3}
