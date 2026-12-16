# S0 stress run s2-spatial1000-freeze (ramp, relay-gossipsub-scale)

- valid: **true**
- seed 42, duration 74634ms, peers 1000/1000, joins 1000/1000
- generator: CPU 15% across 20 worker(s), event-loop lag p95 67.2ms
- relay 12D3KooWJjACLX4nGvQ8kJ19o8JYaARnZcQZBgxB2QGnUSDwY6D2: CPU 14.9%, RSS 83.6MiB, FD 1008/65535, reservations 1000 (denials 0, NO_RESOURCES 0), 0Mbps in / 0Mbps out, gameplay bytes 0
- time-to-first-peer p50 -ms / p95 -ms; time-to-direct p50 -ms / p95 -ms; direct-upgrade rate 0.000
- per-client downstream 0KB/s; browser frame p95 -ms
- profile spatial
- relay peak: 1000 conns (1000 inbound), FD 1008 (1.5%), CPU 14.9%, RSS 83.6MiB, reservations 0
- relay end (post-drain): 0 conns, FD 8, reservations 0
- S2: measured downstream 0KB/s/client, isolated peers 1000, gate: FAIL at 1000 peers (0KB/s/client, isolated=1000, joins=1000/1000)
- failures {"dialTimeout":0,"dialRefused":0,"reservationDenied":0,"noResources":0,"noiseHandshake":0,"yamuxReset":0,"other":0}
