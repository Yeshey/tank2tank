#!/usr/bin/env bash
# tank2tank-pubsub-forward — keep skyloft's Kubo subscribed to the low-rate
# control + peer-discovery topics so browsers discover each other and signal
# direct WebRTC connections while skyloft carries ZERO gameplay traffic.
#
# WHY: Kubo's gossipsub only joins/forwards topics it has explicitly
# subscribed to. Keeping Kubo subscribed to `tank2tank/ctrl/v1` (greeter
# heartbeats, peer intros, signed upgrade manifests) and
# `_peer-discovery._p2p._pubsub` lets new browsers find nearby greeters /
# peers and upgrade to direct WebRTC; 20 Hz gameplay (`tank2tank/v1` +
# spatial shards `tank2tank/v1/s/*`) flows strictly browser-to-browser.
#
# Env: IPFS_API (default /dns4/127.0.0.1/tcp/5001)
# INCLUDE_GAMEPLAY=1: legacy fallback to also forward `tank2tank/v1`.
# DISCOVERY_ONLY=1: subscribe ONLY the discovery topic.
set -u
API="${IPFS_API:-/dns4/127.0.0.1/tcp/5001}"   # multiaddr form required by `ipfs --api`
if [ "${DISCOVERY_ONLY:-0}" = "1" ]; then
  TOPICS=("_peer-discovery._p2p._pubsub")
elif [ "${INCLUDE_GAMEPLAY:-0}" = "1" ]; then
  TOPICS=("tank2tank/ctrl/v1" "tank2tank/v1" "_peer-discovery._p2p._pubsub")
else
  TOPICS=("tank2tank/ctrl/v1" "_peer-discovery._p2p._pubsub")
fi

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
