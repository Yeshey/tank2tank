#!/usr/bin/env bash
# tank2tank-pubsub-forward — keep skyloft's Kubo subscribed to the game
# gossipsub topics so it relays/forwards browser-to-browser traffic.
#
# WHY: Kubo's gossipsub only joins/forwards topics it has explicitly
# subscribed to. Browsers dial Kubo and gossip fine, but without Kubo in the
# topic mesh nobody meshs (QA BUG-1 @ 8ab049d: remote-count=0 forever).
# `ipfs pubsub sub <topic>` holds a subscription; this supervisor restarts
# it forever (Kubo restarts kill the RPC stream). Zero-overload: these are
# two idle RPC subscriptions on the Kubo node skyloft already runs — no new
# server, no per-player load.
#
# Env: IPFS_API (default /dns4/127.0.0.1/tcp/5001)
set -u
API="${IPFS_API:-/dns4/127.0.0.1/tcp/5001}"   # multiaddr form required by `ipfs --api`
TOPICS=("tank2tank/v1" "_peer-discovery._p2p._pubsub")

for topic in "${TOPICS[@]}"; do
  (
    while true; do
      echo "[pubsub-forward] subscribing kubo to $topic via $API"
      ipfs --api "$API" pubsub sub "$topic" >/dev/null 2>&1
      echo "[pubsub-forward] sub stream for $topic ended; retrying in 2s"
      sleep 2
    done
  ) &
done
wait
