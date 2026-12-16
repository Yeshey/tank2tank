# S0 stress run s2-spatial120-freeze (ramp, relay-gossipsub-scale)

- valid: **true**
- seed 42, duration 40743ms, peers 120/120, joins 120/120
- generator: CPU 4% across 20 worker(s), event-loop lag p95 95.1ms
- relay 12D3KooWABf66tApit171vSsJsfaLMpjyhucH2TCR1d9tnfQtRED: CPU 23.5%, RSS 29.9MiB, FD 128/65535, reservations 120 (denials 0, NO_RESOURCES 0), 0Mbps in / 0Mbps out, gameplay bytes 0
- time-to-first-peer p50 -ms / p95 -ms; time-to-direct p50 -ms / p95 -ms; direct-upgrade rate 0.000
- per-client downstream 0KB/s; browser frame p95 -ms
- profile spatial
- relay peak: 120 conns (120 inbound), FD 128 (0.2%), CPU 23.5%, RSS 29.9MiB, reservations 0
- relay end (post-drain): 0 conns, FD 8, reservations 0
- S2: measured downstream 0KB/s/client, isolated peers 120, gate: FAIL at 120 peers (0KB/s/client, isolated=120, joins=120/120)
- failures {"dialTimeout":0,"dialRefused":0,"reservationDenied":0,"noResources":0,"noiseHandshake":0,"yamuxReset":0,"other":0}
