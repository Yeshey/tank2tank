import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CID } from 'multiformats/cid';
import { multiaddr } from '@multiformats/multiaddr';
import { WebRTCDirect as WebRTCDirectMatcher, WebSockets as WebSocketsMatcher, WebSocketsSecure, WebTransport as WebTransportMatcher } from '@multiformats/multiaddr-matcher';
import { peerIdFromString } from '@libp2p/peer-id';
import { addrString, connAddrString, connPeerIdString, DEFAULT_BOOTSTRAP, ADDRESS_DIAL_TIMEOUT_MS, BOOTSTRAP_DIAL_TIMEOUT_MS, MAX_REMEMBERED_FIRE_SEQS_PER_PEER, RELAY_HOP_PROTOCOL, __resetDynamicBootstrapCacheForTests, bindMessageToSender, browserTransports, canAttemptUpgrade, canDialWebRtcUpgrade, circuitListenAddrs, dialOnlyListenAddrs, circuitUpgradeAddr, abortSignalAnyAvailable, abortSignalReasonAvailable, installAbortSignalReasonShim, abortSignalTimeoutAvailable, claimFireSeq, claimHitSeq, claimLegacyHitSeq, claimWallHitSeq, claimWallDown, claimRamSeq, claimEntitySeq, claimFxSeq, type WallDownTracker, type EntitySeqTracker, claimUpgradeAttempt, claimUpgradeSlot, canAttemptUpgradeDialable, fetchDynamicBootstrap, refreshDynamicBootstrap, lastDynamicBootstrapProbeMs, claimDynamicBootstrapRefresh, mergeDynamicBootstrap, DYNAMIC_BOOTSTRAP_REFRESH_MS, type HitSeqTracker, isBrowserDialableBootstrapAddr, isKuboDeadIp4WebTransportAddr, isKuboDeadWebTransportAddr, isUnclaimableWebTransportAddr, isUnclaimableWebRtcDirectAddr, isUnclaimableWebSocketAddr, isPublicBootstrapAddr, isCircuitListenUnderlayDialable, isDirectUpgradeAddr, isDirectWebrtcConnAddr, isInsecureWsAddr, isUnsupportedListenError, nextBootstrapDialTargets, nodeListenAddrs, withBootstrapDialDeadline, BOOTSTRAP_HARD_DEADLINE_MS, withUpgradeDialDeadline, UPGRADE_DIAL_HARD_DEADLINE_MS, withPeerStoreGetDeadline, PEERSTORE_GET_HARD_DEADLINE_MS, withDeferredListenDeadline, DEFERRED_LISTEN_HARD_DEADLINE_MS, withPublishDeadline, PUBLISH_HARD_DEADLINE_MS, safePubsubWire, withDynamicBootstrapDeadline, DYNAMIC_BOOTSTRAP_HARD_GRACE_MS, relayAdvertisesHop, deferredListenLine, deferredLateStartLine, claimDeferredLateStart, deferredSpecificListenAddrs, hopEvidenceFromProtocols, startDiagnosticsLine, startupListenAddrs, parseBootstrapJson, playerPeerIds, scrubMessagePeerIds, shouldDenyDial, httpsOnlineTransport, shouldInitiateUpgrade, canDialWebRtcViaRelay, shouldStayOnlineAfterRelayRelease, parseBootstrapMeta, claimGreeterSeq, claimPeerIntroSeq, claimEntityAttestSeq, claimEntityChallengeSeq, claimUpgradeManifestSeq, claimEntityImpulseSeq, MAX_SEQ_HISTORY_PER_PEER, RELAY_RESERVATION_RENEW_GRACE_MS, RELAY_LIMIT_RESCUE_THRESHOLD_SEC, shouldRenewRelayReservation, selectPeersNeedingWebrtcUpgrade, shouldRescueRelayLimitedPeer, CTRL_TOPIC, safeTransportFactory, safeLibp2pStack, transportLabel, upgradeWaitLine, usableBootstrap, summarizeConnEvidence, withNodeStopDeadline, NODE_STOP_DEADLINE_MS, withNodeStartDeadline, NODE_START_DEADLINE_MS, allocateNodeStartSlot, measureOnePeerRtt, RTT_PING_DEADLINE_MS, GOSSIPSUB_OPTS, SPATIAL_SHARD_WORLD, spatialTopicFor, spatialTopicsFor, spatialSubscriptionDiff, spatialShardingEnabled, DISCOVERY_TOPIC, discoveryTopicsFor, GAME_TOPIC, type FireSeqTracker, type LegacyHitTracker, LEGACY_HIT_CLAIM_MIN_GAP_MS, DISCOVERY_BROADCAST_INTERVAL_MS, PEER_INTRO_COOLDOWN_MS, PEER_INTRO_MAP_CAP, shouldSendPeerIntro } from './netClient';
import { canonicalPeerId } from './peerId';
import { HELIA_STOP_DEADLINE_MS } from './ipfsSeed';
import type { NetMessage } from './protocol';
import {
  classifyLinkQuality, filterUpgradeDialAddrs, GOOD_LINK_MAX_RTT_MS, LOW_RELAY_LIMIT_SECONDS,
  shouldRouteToSpatialShard, shouldRouteExclusivelyToSpatialShard, shouldSendTopicStateBeacon, TOPIC_STATE_BEACON_INTERVAL_MS, shouldSendColdStartPresence, type PeerConnEvidence,
} from './netClient';

// Live skyloft Kubo udp/4101 + Caddy :443 addrs (2026-12-16: dedicated
// go-libp2p relay daemon retired; Kubo's own relay service tuned in
// kubo.nix). Kept verbatim so the mirrored-source drift tests pin the
// live six addresses — same Kubo PeerID + swarm certhashes as udp/4001.
const KUBO4101_PEER_ID = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
const KUBO4101_TLS_WS4 = `/ip4/143.47.53.175/tcp/443/tls/ws/p2p/${KUBO4101_PEER_ID}`;
const KUBO4101_TLS_WS6 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/ws/p2p/${KUBO4101_PEER_ID}`;
const KUBO4101_WT4 = `/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/p2p/${KUBO4101_PEER_ID}`;
const KUBO4101_WRD4 = `/ip4/143.47.53.175/udp/4101/webrtc-direct/certhash/uEiBR29lUhoJiwZXdl0hza1epM_QGRItm7uRlTx2T6wjMxg/p2p/${KUBO4101_PEER_ID}`;
const KUBO4101_WT6 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/p2p/${KUBO4101_PEER_ID}`;
const KUBO4101_WRD6 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/webrtc-direct/certhash/uEiBR29lUhoJiwZXdl0hza1epM_QGRItm7uRlTx2T6wjMxg/p2p/${KUBO4101_PEER_ID}`;
const KUBO4101_ADDRS = [KUBO4101_TLS_WS4, KUBO4101_TLS_WS6, KUBO4101_WT4, KUBO4101_WRD4, KUBO4101_WT6, KUBO4101_WRD6];
const KUBO4101_CIRCUITS = [`${KUBO4101_TLS_WS4}/p2p-circuit`, `${KUBO4101_TLS_WS6}/p2p-circuit`];
const KUBO4101_SAFARI_USABLE = [KUBO4101_TLS_WS4, KUBO4101_TLS_WS6, KUBO4101_WRD4, KUBO4101_WRD6];

// QA BUG-11 regression: a gossipsub/state message whose peerId arrives
// in CID/base32 spelling must be scrubbed to the bare form — otherwise
// RemoteWorld stores the same peer twice and counts ghosts.
describe('scrubMessagePeerIds (BUG-11)', () => {
  const BARE = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const CID_FORM = CID.createV1(0x72, peerIdFromString(BARE).toMultihash()).toString();

  it('canonicalises a CID-form state peerId', () => {
    const m: NetMessage = { kind: 'state', peerId: CID_FORM, seq: 1, t: 0, name: 'X', color: '#fff', x: 0, z: 0, hullYaw: 0, turretYaw: 0, speed: 0, hp: 100, alive: true };
    const out = scrubMessagePeerIds(m);
    expect(out.kind).toBe('state');
    if (out.kind === 'state') expect(out.peerId).toBe(BARE);
    expect(m.kind === 'state' && m.peerId).toBe(CID_FORM); // original untouched
  });

  it('canonicalises ram victim/attacker (#29953764), leaves other fields alone', () => {
    const m: NetMessage = { kind: 'ram', victim: CID_FORM, attacker: `z${BARE}`, attackerName: 'X', damage: 12, relativeSpeed: 6, t: 1 };
    expect(scrubMessagePeerIds(m)).toEqual({ kind: 'ram', victim: BARE, attacker: BARE, attackerName: 'X', damage: 12, relativeSpeed: 6, t: 1 });
  });

  it('canonicalises hit victim/shooter, leaves other fields alone', () => {
    const m: NetMessage = { kind: 'hit', victim: CID_FORM, shooter: `z${BARE}`, shooterName: 'X', damage: 25 };
    const out = scrubMessagePeerIds(m);
    expect(out).toEqual({ kind: 'hit', victim: BARE, shooter: BARE, shooterName: 'X', damage: 25 });
  });

  it('is a no-op (identity) when ids are already canonical or non-peer fixtures', () => {
    const m: NetMessage = { kind: 'bye', peerId: BARE };
    expect(scrubMessagePeerIds(m)).toBe(m);
    const fixture: NetMessage = { kind: 'bye', peerId: 'peer-a' };
    expect(scrubMessagePeerIds(fixture)).toBe(fixture);
  });
});

// #29953661: the payload's claimed peer/shooter must match the
// gossipsub-authenticated sender (`from`). A peer could previously
// publish state/fire claiming a victim's peerId (pose hijack +
// seq lockout) or a hit claiming anyone as shooter (kill-feed /
// score spoof applied by the victim app). Legit publishers always
// claim their own id; relayed traffic keeps `from` = original
// signed publisher through Kubo forwarding, so it still binds.
describe('bindMessageToSender (#29953661 sender binding)', () => {
  const BARE = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const OTHER = '12D3KooWQ9fGcS3xV5mN7pR2tY8wZ4aB6cD1eF3gH5jK7mN9pQ2rS4tU';
  const RELAY = '12D3KooWRelayPeerIdForTestsOnly000000000000000000000001';
  const RELAYS = new Set([canonicalPeerId(RELAY)]); // relay set is canonicalised at construction in netClient
  const state = (peerId: string): NetMessage => ({ kind: 'state', peerId, seq: 1, t: 0, name: 'X', color: '#fff', x: 0, z: 0, hullYaw: 0, turretYaw: 0, speed: 0, hp: 100, alive: true });
  const fire = (peerId: string): NetMessage => ({ kind: 'fire', peerId, name: 'X', seq: 1, t: 0, from: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: -1 } });

  it('admits a self-consistent state/fire/hit/bye (legit publisher)', () => {
    expect(bindMessageToSender(state(BARE), BARE, RELAYS).admitted).toBe(true);
    expect(bindMessageToSender(fire(BARE), BARE, RELAYS).admitted).toBe(true);
    expect(bindMessageToSender({ kind: 'hit', victim: OTHER, shooter: BARE, shooterName: 'X', damage: 34 }, BARE, RELAYS).admitted).toBe(true);
    expect(bindMessageToSender({ kind: 'bye', peerId: BARE }, BARE, RELAYS).admitted).toBe(true);
  });

  it('rejects impersonation: sender != claimed peer/shooter', () => {
    expect(bindMessageToSender(state(OTHER), BARE, RELAYS).admitted).toBe(false); // pose hijack
    expect(bindMessageToSender(fire(OTHER), BARE, RELAYS).admitted).toBe(false); // shell spoof
    expect(bindMessageToSender({ kind: 'hit', victim: OTHER, shooter: OTHER, shooterName: 'Y', damage: 34 }, BARE, RELAYS).admitted).toBe(false); // kill-feed spoof
    expect(bindMessageToSender({ kind: 'bye', peerId: OTHER }, BARE, RELAYS).admitted).toBe(false); // forced-leave spoof
  });

  // Expansion kinds (#29953764): the claiming peer/authority must be
  // the signed sender — a wallHit claiming another shooter, a ram
  // claiming another attacker, or an entity snapshot from a
  // non-authority peer is a spoof and drops at the boundary.
  it('binds expansion kinds to the sender (wallHit/wallDown/entity/fx/ram)', () => {
    const wallHit = (peerId: string): NetMessage => ({ kind: 'wallHit', peerId, wallId: 'w:0,0:h:6:0', seq: 1, t: 0, damage: 34, at: { x: 0, y: 0, z: 0 } });
    const wallDown = (peerId: string): NetMessage => ({ kind: 'wallDown', peerId, wallId: 'w:0,0:h:6:0', seq: 1, t: 0 });
    const ram = (attacker: string): NetMessage => ({ kind: 'ram', victim: OTHER, attacker, attackerName: 'X', damage: 12, relativeSpeed: 6, t: 0 });
    const entity = (peerId: string): NetMessage => ({ kind: 'entity', peerId, entityId: 'boss-1', entityKind: 'boss', name: 'B', seq: 1, t: 0, x: 0, z: 0, hullYaw: 0, turretYaw: 0, speed: 0, hp: 100, maxHp: 100, alive: true, level: 1, scale: 2, value: 100 });
    const fx = (peerId: string): NetMessage => ({ kind: 'fx', peerId, fx: 'impact', targetId: 'w:0,0:h:6:0', seq: 1, t: 0, at: { x: 0, y: 0, z: 0 } });
    for (const m of [wallHit(BARE), wallDown(BARE), ram(BARE), entity(BARE), fx(BARE)])
      expect(bindMessageToSender(m, BARE, RELAYS).admitted).toBe(true);
    for (const m of [wallHit(OTHER), wallDown(OTHER), ram(OTHER), entity(OTHER), fx(OTHER)])
      expect(bindMessageToSender(m, BARE, RELAYS).admitted).toBe(false); // claim != sender: spoof
    for (const m of [wallHit(OTHER), wallDown(OTHER), ram(OTHER), entity(OTHER), fx(OTHER)])
      expect(bindMessageToSender(m, RELAY, RELAYS).admitted).toBe(true); // relay re-publish exemption (same residual as hit)
    for (const m of [wallHit(BARE), wallDown(BARE), ram(BARE), entity(BARE), fx(BARE)])
      expect(bindMessageToSender(m, '', RELAYS).admitted).toBe(false); // empty from: fail closed
  });

  it('binds across spellings (CID-form claim vs bare sender)', () => {
    const cidForm = CID.createV1(0x72, peerIdFromString(BARE).toMultihash()).toString();
    expect(bindMessageToSender(state(cidForm), BARE, RELAYS).admitted).toBe(true);
    expect(bindMessageToSender(state(BARE), cidForm, RELAYS).admitted).toBe(true);
  });

  it('admits only via the relay-itself exemption; empty from fails closed', () => {
    expect(bindMessageToSender(state(OTHER), RELAY, RELAYS).admitted).toBe(true); // sender IS Kubo
    expect(bindMessageToSender(state(BARE), '', RELAYS).admitted).toBe(false);
    expect(bindMessageToSender(fire(BARE), '', RELAYS).admitted).toBe(false);
    expect(bindMessageToSender({ kind: 'hit', victim: OTHER, shooter: BARE, shooterName: 'X', damage: 34 }, '', RELAYS).admitted).toBe(false);
    expect(bindMessageToSender({ kind: 'bye', peerId: BARE }, '', RELAYS).admitted).toBe(false);
  });
});

// #29953663: gossipsub has no exactly-once delivery — the same fire
// arriving via the direct WebRTC leg AND the Kubo relay leg spawned
// two shells (and two hit claims) in GameScene, which had no seq
// check. claimFireSeq is the boundary dedup keyed by the publisher's
// monotonic shot seq (its shellId) under its claimed peerId.
describe('claimFireSeq (#29953663 duplicate-fire dedup)', () => {
  const BARE = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const OTHER = '12D3KooWQ9fGcS3xV5mN7pR2tY8wZ4aB6cD1eF3gH5jK7mN9pQ2rS4tU';

  it('first delivery claims; exact duplicate is dropped, distinct seqs admitted', () => {
    const seen: FireSeqTracker = new Map();
    expect(claimFireSeq(seen, BARE, 7)).toBe(true);
    expect(claimFireSeq(seen, BARE, 7)).toBe(false); // relay re-delivery of the same shot
    expect(claimFireSeq(seen, BARE, 8)).toBe(true); // next legitimate shot
    expect(claimFireSeq(seen, BARE, 8)).toBe(false);
  });

  it('admits a distinct seq arriving out of order (reordered mesh delivery)', () => {
    // Live-proven shape (#29953663): the publisher's shellId counter
    // is shared with received remote shells (monotonic but gappy)
    // and a mesh can deliver shot 10 before shot 9 — a high-water
    // mark dropped the genuine late shot and tests/p2p.spec.ts'
    // remote-fire receipt read 1 -> -1. Exact-match dedup admits
    // both distinct shots, drops only true repeats.
    const seen: FireSeqTracker = new Map();
    expect(claimFireSeq(seen, BARE, 10)).toBe(true);
    expect(claimFireSeq(seen, BARE, 9)).toBe(true); // late-arriving distinct shot, not a duplicate
    expect(claimFireSeq(seen, BARE, 9)).toBe(false); // its own repeat still drops
    expect(claimFireSeq(seen, BARE, 10)).toBe(false);
    expect(claimFireSeq(seen, BARE, 11)).toBe(true);
  });

  it('tracks peers independently (one peer\'s seq never blocks another\'s)', () => {
    const seen: FireSeqTracker = new Map();
    expect(claimFireSeq(seen, BARE, 100)).toBe(true);
    expect(claimFireSeq(seen, OTHER, 1)).toBe(true); // every publisher restarts shellId at 1
    expect(claimFireSeq(seen, OTHER, 1)).toBe(false);
    expect(claimFireSeq(seen, BARE, 100)).toBe(false);
  });

  it('canonicalises the peer id (CID-form duplicate still dedupes)', () => {
    const seen: FireSeqTracker = new Map();
    const cidForm = CID.createV1(0x72, peerIdFromString(BARE).toMultihash()).toString();
    expect(claimFireSeq(seen, cidForm, 3)).toBe(true);
    expect(claimFireSeq(seen, BARE, 3)).toBe(false);
    expect(claimFireSeq(seen, `z${BARE}`, 3)).toBe(false);
  });

  it('fails closed on empty/garbage peer ids and non-finite seqs', () => {
    const seen: FireSeqTracker = new Map();
    expect(claimFireSeq(seen, '', 1)).toBe(false);
    expect(claimFireSeq(seen, BARE, NaN)).toBe(false);
    expect(claimFireSeq(seen, BARE, Infinity)).toBe(false);
    expect(seen.size).toBe(0); // nothing claimed by a rejected delivery
    expect(claimFireSeq(seen, BARE, 1)).toBe(true); // a later valid shot still lands
  });

  it('bounds remembered seqs per peer (oldest evicted past the cap)', () => {
    const seen: FireSeqTracker = new Map();
    for (let s = 1; s <= MAX_REMEMBERED_FIRE_SEQS_PER_PEER + 5; s++) {
      expect(claimFireSeq(seen, BARE, s)).toBe(true);
    }
    expect(seen.get(canonicalPeerId(BARE))?.size).toBe(MAX_REMEMBERED_FIRE_SEQS_PER_PEER);
    // the newest seq is still deduped; the evicted oldest may re-claim
    // (accepted residual: a >cap-late duplicate's shell is long expired)
    expect(claimFireSeq(seen, BARE, MAX_REMEMBERED_FIRE_SEQS_PER_PEER + 5)).toBe(false);
    expect(claimFireSeq(seen, BARE, 1)).toBe(true);
  });
});

// #29953665: the hit-CLAIM leg had no dedup while the fire leg did
// (#29953663) — one shot's claim delivered over both the direct and
// relay legs applied 2xSHELL_DAMAGE on the victim (100 -> 32,
// live-proven in tests/p2p.spec.ts). Claims carry the shot seq;
// claimHitSeq is the boundary dedup keyed by (shooter, victim, seq).
describe('claimHitSeq (#29953665 duplicate-hit-claim dedup)', () => {
  const SHOOTER = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const VICTIM = '12D3KooWQ9fGcS3xV5mN7pR2tY8wZ4aB6cD1eF3gH5jK7mN9pQ2rS4tU';
  const OTHER_VICTIM = '12D3KooWOtherVictimForTestsOnly000000000000000000000002';

  it('first delivery claims; exact duplicate dropped, distinct seqs admitted', () => {
    const seen: HitSeqTracker = new Map();
    expect(claimHitSeq(seen, SHOOTER, VICTIM, 7)).toBe(true);
    expect(claimHitSeq(seen, SHOOTER, VICTIM, 7)).toBe(false); // relay-leg re-delivery of the same claim
    expect(claimHitSeq(seen, SHOOTER, VICTIM, 8)).toBe(true); // next legitimate shot's claim
    expect(claimHitSeq(seen, SHOOTER, VICTIM, 8)).toBe(false);
  });

  it('admits a distinct seq out of order and separates victims/shooters', () => {
    const seen: HitSeqTracker = new Map();
    expect(claimHitSeq(seen, SHOOTER, VICTIM, 10)).toBe(true);
    expect(claimHitSeq(seen, SHOOTER, VICTIM, 9)).toBe(true); // late-arriving distinct shot
    expect(claimHitSeq(seen, SHOOTER, OTHER_VICTIM, 10)).toBe(true); // different victim, same seq: distinct claim
    expect(claimHitSeq(seen, VICTIM, SHOOTER, 10)).toBe(true); // reversed roles: distinct claim
  });

  it('legacy unstamped claims (seq undefined) stay admitted here, stamped dups still drop', () => {
    // claimHitSeq itself has no identity for an unstamped claim, so it
    // admits unconditionally; the BOUNDARY routes undefined seq to
    // claimLegacyHitSeq (windowed) — pinned in the block below. This
    // pin keeps the stamped path honest when the two are mixed.
    const seen: HitSeqTracker = new Map();
    expect(claimHitSeq(seen, SHOOTER, VICTIM, undefined)).toBe(true);
    expect(claimHitSeq(seen, SHOOTER, VICTIM, undefined)).toBe(true); // no identity to dedup on (see claimLegacyHitSeq)
    expect(claimHitSeq(seen, SHOOTER, VICTIM, 3)).toBe(true);
    expect(claimHitSeq(seen, SHOOTER, VICTIM, 3)).toBe(false);
  });

  it('canonicalises ids (CID-form duplicate still dedupes) and fails closed on garbage', () => {
    const seen: HitSeqTracker = new Map();
    const cidForm = CID.createV1(0x72, peerIdFromString(SHOOTER).toMultihash()).toString();
    expect(claimHitSeq(seen, cidForm, VICTIM, 3)).toBe(true);
    expect(claimHitSeq(seen, SHOOTER, VICTIM, 3)).toBe(false);
    expect(claimHitSeq(seen, '', VICTIM, 4)).toBe(false);
    expect(claimHitSeq(seen, SHOOTER, '', 4)).toBe(false);
    expect(claimHitSeq(seen, SHOOTER, VICTIM, NaN)).toBe(false);
    expect(claimHitSeq(seen, SHOOTER, VICTIM, Infinity)).toBe(false);
    expect(claimHitSeq(seen, SHOOTER, VICTIM, 4)).toBe(true); // garbage never claimed the slot
  });

  it('bounds remembered seqs per (shooter,victim) pair', () => {
    const seen: HitSeqTracker = new Map();
    for (let s = 1; s <= MAX_REMEMBERED_FIRE_SEQS_PER_PEER + 3; s++) {
      expect(claimHitSeq(seen, SHOOTER, VICTIM, s)).toBe(true);
    }
    const key = `${canonicalPeerId(SHOOTER)}\u0000${canonicalPeerId(VICTIM)}`;
    expect(seen.get(key)?.size).toBe(MAX_REMEMBERED_FIRE_SEQS_PER_PEER);
    expect(claimHitSeq(seen, SHOOTER, VICTIM, MAX_REMEMBERED_FIRE_SEQS_PER_PEER + 3)).toBe(false);
  });
});

// Current GameScene publishers emit NO seq on hit claims (the impact-
// site stamp is a Lane-1 change that never landed), so the exact seq
// dedup above was a dead letter live: one shot delivered over both
// legs dealt 2xSHELL_DAMAGE (100 -> 32, firstHitDelta=68 reproduced at
// HEAD by tests/p2p.spec.ts). claimLegacyHitSeq windows unstamped
// claims by time: a publisher cannot land a second distinct shot
// inside its 0.38s cooldown, so a repeat inside the window cannot be
// a distinct shot. Default gap 1000ms (>2.6x cooldown, < 2.2s shell life).
describe('claimLegacyHitSeq (#29953666 unstamped-claim window dedup)', () => {
  const SHOOTER = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const VICTIM = '12D3KooWQ9fGcS3xV5mN7pR2tY8wZ4aB6cD1eF3gH5jK7mN9pQ2rS4tU';
  const OTHER_VICTIM = '12D3KooWOtherVictimForTestsOnly000000000000000000000002';

  it('pins the window: >2.6x the 0.38s fire cooldown, below the 2.2s shell life', () => {
    expect(LEGACY_HIT_CLAIM_MIN_GAP_MS).toBeGreaterThan(380 * 2.6);
    expect(LEGACY_HIT_CLAIM_MIN_GAP_MS).toBeLessThan(2200);
  });

  it('first claim admitted; immediate re-delivery dropped; next legitimate shot admitted', () => {
    const seen: LegacyHitTracker = new Map();
    expect(claimLegacyHitSeq(seen, SHOOTER, VICTIM, 10_000)).toBe(true);
    expect(claimLegacyHitSeq(seen, SHOOTER, VICTIM, 10_300)).toBe(false); // relay-leg duplicate of the same claim
    expect(claimLegacyHitSeq(seen, SHOOTER, VICTIM, 10_999)).toBe(false); // still inside the window
    expect(claimLegacyHitSeq(seen, SHOOTER, VICTIM, 11_000)).toBe(true); // next distinct shot (>cooldown + flight)
    expect(claimLegacyHitSeq(seen, SHOOTER, VICTIM, 11_050)).toBe(false); // its duplicate drops too
  });

  it('window is per (shooter, victim) and anchored to ADMITTED claims only', () => {
    const seen: LegacyHitTracker = new Map();
    expect(claimLegacyHitSeq(seen, SHOOTER, VICTIM, 0)).toBe(true);
    expect(claimLegacyHitSeq(seen, SHOOTER, OTHER_VICTIM, 100)).toBe(true); // different victim: distinct claim
    expect(claimLegacyHitSeq(seen, VICTIM, SHOOTER, 100)).toBe(true); // reversed roles: distinct claim
    expect(claimLegacyHitSeq(seen, SHOOTER, VICTIM, 500)).toBe(false); // dropped: does NOT re-anchor the window
    expect(claimLegacyHitSeq(seen, SHOOTER, VICTIM, 1000)).toBe(true); // 1000ms after the ADMITTED claim at t=0
  });

  it('canonicalises ids and fails closed on garbage clock/ids/gap', () => {
    const seen: LegacyHitTracker = new Map();
    const cidForm = CID.createV1(0x72, peerIdFromString(SHOOTER).toMultihash()).toString();
    expect(claimLegacyHitSeq(seen, cidForm, VICTIM, 5_000)).toBe(true);
    expect(claimLegacyHitSeq(seen, SHOOTER, VICTIM, 5_100)).toBe(false); // CID duplicate still dedupes
    expect(claimLegacyHitSeq(seen, '', VICTIM, 9_000)).toBe(false);
    expect(claimLegacyHitSeq(seen, SHOOTER, '', 9_000)).toBe(false);
    expect(claimLegacyHitSeq(seen, SHOOTER, VICTIM, NaN)).toBe(false);
    expect(claimLegacyHitSeq(seen, SHOOTER, VICTIM, Infinity)).toBe(false);
    expect(claimLegacyHitSeq(seen, SHOOTER, VICTIM, 9_000, -1)).toBe(false);
    expect(claimLegacyHitSeq(seen, SHOOTER, OTHER_VICTIM, 9_000)).toBe(true); // garbage never claimed a slot
  });
});

// QA BUG-1 (#6): on HTTPS origins the insecure ws:// bootstrap can never
// connect (Mixed Content) — it must be filtered out so the peer connects
// via WebTransport instead of sitting at 'connecting:0' forever.
describe('usableBootstrap', () => {
  const WT = '/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiA/p2p/12D3KooW';
  const WS = '/ip6/2603::1/tcp/4002/ws/p2p/12D3KooW';
  const WSS = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooW';
  const WRD = '/ip6/2603::1/udp/4001/webrtc-direct/certhash/uEiX/p2p/12D3KooW';
  // Explicit WT-present caps: the historical expectations below were
  // written against the pre-capability 2-arg signature; pin them so
  // the matrix is deterministic under Node (no WebTransport global).
  const FULL = { webTransport: true, rtcPeerConnection: true };
  const NO_WT = { webTransport: false, rtcPeerConnection: true };
  const NO_RTC = { webTransport: true, rtcPeerConnection: false };

  it('drops ws:// addrs on https origins, keeps webtransport/wss', () => {
    expect(usableBootstrap([WT, WS, WSS], 'https:', FULL)).toEqual([WT, WSS]);
  });
  // #29956390 (TLS lock): /ip4|/ip6/tcp/443/tls/ws must survive the
  // https choke point (all caps sets) — otherwise the relay wiring
  // slice pasting Caddy addrs into DEFAULT_BOOTSTRAP loses them.
  it('keeps /ip4 + /ip6 /tcp/443/tls/ws on https under every caps set (#29956390)', () => {
    const TLS_WS4 = '/ip4/143.47.53.175/tcp/443/tls/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const TLS_WS6 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    expect(usableBootstrap([TLS_WS4, TLS_WS6], 'https:', FULL)).toEqual([TLS_WS4, TLS_WS6]);
    expect(usableBootstrap([TLS_WS4, TLS_WS6], 'https:', NO_WT)).toEqual([TLS_WS4, TLS_WS6]);
    expect(usableBootstrap([TLS_WS4, TLS_WS6], 'https:', NO_RTC)).toEqual([TLS_WS4, TLS_WS6]);
    expect(usableBootstrap([TLS_WS4, WS], 'https:', FULL)).toEqual([TLS_WS4]); // plain ws still dropped
  });
  it('keeps ws:// addrs on http origins (loopback/preview)', () => {
    expect(usableBootstrap([WT, WS], 'http:', FULL)).toEqual([WT, WS]);
  });
  it('keeps everything when protocol unknown and WT present (SSR/unit)', () => {
    expect(usableBootstrap([WT, WS], undefined, FULL)).toEqual([WT, WS]);
  });
  it('never leaves an https page with no usable bootstrap when WT present', () => {
    const out = usableBootstrap([WS, WT], 'https:', FULL);
    expect(out).toContain(WT);
    expect(out.some((m) => m.includes('/ws/p2p/'))).toBe(false);
  });
  // #29953668: WT-absent browsers must never DIAL the WT bootstrap
  // (no transport registered → guaranteed failed dials + error state
  // flicker while :8453 WSS carries the node online).
  it('Safari-class (no WebTransport): WT bootstrap dropped on https AND http; :8453 WSS alone remains', () => {
    expect(usableBootstrap([WT, WSS], 'https:', NO_WT)).toEqual([WSS]);
    // #29953750: publics (entries 3-6) survive EVERY caps set — the
    // dnsaddrResolver TXT walk resolves them per-dial and the gater
    // filters the RESOLVED addrs; dropping the dnsaddr form for a
    // WT-less page would delete its wss leg.
    expect(usableBootstrap(DEFAULT_BOOTSTRAP, 'https:', NO_WT)).toEqual([DEFAULT_BOOTSTRAP[1], ...KUBO4101_SAFARI_USABLE, ...DEFAULT_BOOTSTRAP.slice(9)]);
    expect(usableBootstrap([WT, WS], 'http:', NO_WT)).toEqual([WS]);
    expect(usableBootstrap([WT, WSS], 'https:', FULL)).toEqual([WT, WSS]); // WT present: unchanged
  });
  it('webrtc-direct dropped without RTCPeerConnection; ws/wss unaffected', () => {
    expect(usableBootstrap([WRD, WSS], 'https:', NO_RTC)).toEqual([WSS]);
    expect(usableBootstrap([WRD], 'https:', { webTransport: false, rtcPeerConnection: false })).toEqual([]);
  });
  it('omitted caps default to real globals (Node: WT dropped, like circuitListenAddrs)', () => {
    expect(usableBootstrap([WT, WSS], 'https:')).toEqual([WSS]);
  });
  // #29953686: the dynamic ./bootstrap.json path gated browser-dialability
  // in parseBootstrapJson, but usableBootstrap (the single choke point for
  // DEFAULT_BOOTSTRAP / ?bootstrap= / caller lists) did not — a swarm addr
  // (raw TCP, plain QUIC, destination-less) reached dialBootstrap() verbatim.
  // #29956391 (QUICK CHECK #1 downstream audit): the relay ip4-WT
  // primary (udp/4101 + certhash, DEPLOY_TONIGHT Step 2) must survive
  // EVERY dial gate — usableBootstrap (WT present only), the gater
  // (shouldDenyDial), and nextBootstrapDialTargets — while the Kubo
  // dead ip4 WT (same host, udp/4001) dies at the first gate and the
  // ip6 WT twin without a certhash pin dies too (upstream dialFilter
  // requires certhashes.length>0 on BOTH families — live-probed
  // multiaddr-matcher WebTransport.exactMatch on installed deps).
  it('relay ip4/ip6 WT@4101+certhash survive usable+gater+targets; Kubo ip4 WT@4001 + unpinned ip6 WT die (#29956391)', () => {
    const RELAY_WT4 = '/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiRelayCertHashGoesHere000000000000000000000/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const RELAY_WT6 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v1/webtransport/certhash/uEiRelayCertHashGoesHere000000000000000000000/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const KUBO_WT4 = '/ip4/143.47.53.175/udp/4001/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const WT6_NO_HASH = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v1/webtransport/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    expect(isBrowserDialableBootstrapAddr(RELAY_WT4)).toBe(true);
    expect(isBrowserDialableBootstrapAddr(RELAY_WT6)).toBe(true);
    expect(isBrowserDialableBootstrapAddr(KUBO_WT4)).toBe(false);
    expect(isBrowserDialableBootstrapAddr(WT6_NO_HASH)).toBe(false);
    // usableBootstrap: both relay WT twins kept when the global exists
    expect(usableBootstrap([RELAY_WT4, RELAY_WT6, KUBO_WT4], 'https:', FULL)).toEqual([RELAY_WT4, RELAY_WT6]);
    expect(usableBootstrap([RELAY_WT6, WT6_NO_HASH], 'https:', FULL)).toEqual([RELAY_WT6]);
    // WT-less browsers still drop them (capability leg, unchanged)
    expect(usableBootstrap([RELAY_WT4, RELAY_WT6], 'https:', NO_WT)).toEqual([]);
    // gater: relay WT twins never denied on https when WT present
    expect(shouldDenyDial(RELAY_WT4, 'https:', FULL)).toBe(false);
    expect(shouldDenyDial(RELAY_WT6, 'https:', FULL)).toBe(false);
    expect(shouldDenyDial(RELAY_WT4, 'https:', NO_WT)).toBe(true); // no transport registered
    // dial targets: single-flight claim admits the relay primaries
    const inFlight = new Set<string>();
    expect(nextBootstrapDialTargets([RELAY_WT4, RELAY_WT6], inFlight)).toEqual([RELAY_WT4, RELAY_WT6]);
    expect(nextBootstrapDialTargets([KUBO_WT4], inFlight)).toEqual([KUBO_WT4]); // claim layer is agnostic; the dialable gate already dropped it upstream
  });
  // #29956392 (QUICK CHECK #1 downstream audit #3): the certhash-pin rule
  // is host-agnostic WE/WRD-wide — unpinned forms die at admission AND at
  // the gater, pinned forms survive every caps/origin leg. Upstream
  // (pinned tarballs @libp2p/webtransport@6.0.50 + @libp2p/webrtc@8.0.2 +
  // @multiformats/multiaddr-matcher@3.0.2): WT dialFilter =
  // exactMatch && certhashes.length>0 (`_QUIC_V1` rides `_IP_OR_DOMAIN`,
  // so dns4 WT exact-matches too); webrtc-direct dialFilter claims the
  // addr but connect -> sdp.certhash(ma) throws without a /certhash/
  // component. Relay forms (DEPLOY_TONIGHT Step 2, go daemon emits all
  // four udp/4101 pinned forms) are the positive control; Kubo ip4
  // WT@4001 stays dropped by host+port, Kubo ip6 WT@4001 pinned stays.
  it('unpinned WT/WRD die at admission+gater on every host; pinned relay forms survive (#29956392)', () => {
    const RELAY_WT4 = '/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const RELAY_WT6 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const RELAY_WRD4 = '/ip4/143.47.53.175/udp/4101/webrtc-direct/certhash/uEiRelayHash/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const RELAY_WRD6 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/webrtc-direct/certhash/uEiRelayHash/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const KUBO_WT6_PINNED = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiKuboHash/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const TLS_WS4 = '/ip4/143.47.53.175/tcp/443/tls/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const TLS_WS6 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const DNS_WT_NO_PIN = '/dns4/skyloft.tailb6874b.ts.net/udp/4101/quic-v1/webtransport/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const IP4_WRD_NO_PIN = '/ip4/143.47.53.175/udp/4101/webrtc-direct/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const IP6_WRD_NO_PIN = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/webrtc-direct/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    // pinned relay primaries + Kubo ip6 WT + both /tls/ws survive admission
    for (const a of [RELAY_WT4, RELAY_WT6, RELAY_WRD4, RELAY_WRD6, KUBO_WT6_PINNED, TLS_WS4, TLS_WS6]) {
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
    }
    // unpinned WT (incl. dns host) + unpinned webrtc-direct (both families) die
    for (const a of [DNS_WT_NO_PIN, IP4_WRD_NO_PIN, IP6_WRD_NO_PIN]) {
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(parseBootstrapJson({ bootstrap: [a] }), a).toEqual([]);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
      expect(shouldDenyDial(a, 'http:', FULL), a).toBe(true);
    }
    // gater keeps pinned relay twins + the /tls/ws pair (FULL caps, https)
    for (const a of [RELAY_WT4, RELAY_WT6, RELAY_WRD4, RELAY_WRD6, TLS_WS4, TLS_WS6]) {
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    // usable set keeps the pinned four + tls pair, drops the unpinned trio
    expect(usableBootstrap([RELAY_WT4, RELAY_WRD4, TLS_WS4, DNS_WT_NO_PIN, IP4_WRD_NO_PIN], 'https:', FULL)).toEqual([RELAY_WT4, RELAY_WRD4, TLS_WS4]);
    // capability legs unchanged: WT-less still drops pinned WT (transport
    // absent), RTCD pinned still survives WT-less caps
    expect(usableBootstrap([RELAY_WT4], 'https:', NO_WT)).toEqual([]);
    expect(usableBootstrap([RELAY_WRD4], 'https:', NO_WT)).toEqual([RELAY_WRD4]);
  });
  // #29956393 (QUICK CHECK #1 downstream audit #4): the Kubo dead
  // ip4-WT drop was admission-only — `shouldDenyDial` (the gater every
  // dial path consults, incl. peerstore/identify-resolved forms)
  // never learned it, so Kubo's own advertised ip4 WT@4001 addr kept
  // burning full dial rounds. The shared predicate scopes the drop
  // to Kubo host+udp/4001 ONLY: relay ip4 WT@4101 (incl. relayed
  // underlay forms), ip4 webrtc-direct@4001, ip6/ip4 /tls/ws stay
  // admitted at admission AND gater on every origin/caps set (WT
  // caps leg aside). Pins the host/port boundary both ways.
  it('Kubo dead ip4 WT dies at the gater too; relay ip4 WT/ip4 WRD/tls-ws survive (#29956393)', () => {
    const KUBO_WT4 = '/ip4/143.47.53.175/udp/4001/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const KUBO_WT4_OTHER_PEER = '/ip4/143.47.53.175/udp/4001/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const RELAY_WT4 = '/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const RELAY_WT4_RELAYED = `${RELAY_WT4}/p2p-circuit/webrtc/p2p/12D3KooWpeer`;
    const KUBO_WRD4 = '/ip4/143.47.53.175/udp/4001/webrtc-direct/certhash/uEiBR29lUhoJiwZXdl0hza1epM_QGRItm7uRlTx2T6wjMxg/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ'; // live Kubo form (no quic segment — #29956395 audit #6)
    const TLS_WS4 = '/ip4/143.47.53.175/tcp/443/tls/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const TLS_WS6 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const OTHER_HOST_WT4_4001 = '/ip4/203.0.113.7/udp/4001/quic-v1/webtransport/certhash/uEiOtherHash/p2p/12D3KooWOtherPeerIdGoesHere000000000';
    // shared predicate: host+port scoped, transport scoped
    expect(isKuboDeadIp4WebTransportAddr(KUBO_WT4)).toBe(true);
    expect(isKuboDeadIp4WebTransportAddr(KUBO_WT4_OTHER_PEER)).toBe(true); // peer-id independent
    for (const a of [RELAY_WT4, KUBO_WRD4, TLS_WS4, TLS_WS6, OTHER_HOST_WT4_4001]) {
      expect(isKuboDeadIp4WebTransportAddr(a), a).toBe(false);
    }
    expect(isKuboDeadIp4WebTransportAddr(null)).toBe(false);
    expect(isKuboDeadIp4WebTransportAddr(42)).toBe(false);
    expect(isKuboDeadIp4WebTransportAddr('')).toBe(false);
    // admission + gater agree: dead leg dies on https AND http (network-dead)
    for (const a of [KUBO_WT4, KUBO_WT4_OTHER_PEER]) {
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(parseBootstrapJson({ kuboMultiaddrs: [a] }), a).toEqual([]);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(usableBootstrap([a], 'http:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
      expect(shouldDenyDial(a, 'http:', FULL), a).toBe(true);
    }
    // relay ip4 WT@4101 (same host!) + relayed form + ip4 WRD + both
    // /tls/ws survive admission + gater under FULL caps
    for (const a of [RELAY_WT4, RELAY_WT4_RELAYED, KUBO_WRD4, TLS_WS4, TLS_WS6, OTHER_HOST_WT4_4001]) {
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    for (const a of [RELAY_WT4, KUBO_WRD4, TLS_WS4, TLS_WS6]) {
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
    }
    expect(usableBootstrap([KUBO_WT4, RELAY_WT4, TLS_WS4], 'https:', FULL)).toEqual([RELAY_WT4, TLS_WS4]);
  });
  // #29956394 (QUICK CHECK #1 downstream audit #5): two remaining
  // asymmetries, both upstream-verified in the pinned tarballs.
  // (A) pinned WT WITHOUT /quic-v1/ (or quic-v0): upstream
  // `@libp2p/webtransport@6.0.50` dialFilter = exactMatch &&
  // certhashes.length>0 and the matcher requires `/quic-v1/` before
  // `/webtransport/` — the certhash leg alone admitted these
  // stillborn forms. Shared predicate now drops them at admission
  // AND gater; relay WT@4101 WITH quic-v1 + pin (live form) and the
  // Kubo ip6 WT@4001 stay admitted.
  // (B) `/tls/sni/<host>/ws` is the second upstream WebSocketsSecure
  // shape (matcher `and(_WEB, tls, optional(sni), ws)` — Caddy
  // shortlived-IP per-IP blocks present exactly this); the bare
  // prev-segment rule read it insecure so usable/gater/circuit-
  // listen all dropped it. Now secure-class everywhere; dangling
  // `/sni/` and stray `/sni/…/ws` without `/tls` stay insecure.
  it('unclaimable WT (no quic-v1) dies; /tls/sni/<host>/ws is secure (#29956394)', () => {
    const WT_NOQUIC = '/ip4/143.47.53.175/udp/4101/webtransport/certhash/uEiRelayHash/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const WT_QUICV0 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v0/webtransport/certhash/uEiRelayHash/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const RELAY_WT4 = '/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const RELAY_WT6 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiA/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const TLS_SNI4 = '/ip4/143.47.53.175/tcp/443/tls/sni/skyloft.tailb6874b.ts.net/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const TLS_SNI6 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/sni/skyloft.tailb6874b.ts.net/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const TLS_SNI_DANGLING = '/ip4/143.47.53.175/tcp/443/tls/sni/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000'; // sni value missing
    const SNI_NO_TLS = '/ip4/143.47.53.175/tcp/443/sni/skyloft.tailb6874b.ts.net/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    // (A) shared predicate + both gates agree
    for (const a of [WT_NOQUIC, WT_QUICV0]) {
      expect(isUnclaimableWebTransportAddr(a), a).toBe(true);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
      expect(shouldDenyDial(a, 'http:', FULL), a).toBe(true);
    }
    for (const a of [RELAY_WT4, RELAY_WT6]) {
      expect(isUnclaimableWebTransportAddr(a), a).toBe(false);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    expect(isUnclaimableWebTransportAddr(null)).toBe(false);
    expect(isUnclaimableWebTransportAddr('/ip4/1.2.3.4/tcp/443/tls/ws/p2p/X')).toBe(false);
    // WRD pinned ip4@4101 (no quic-v1 needed upstream: _UDP+webrtc-
    // direct matcher, exactMatch live-probed true) stays admitted.
    const RELAY_WRD4 = '/ip4/143.47.53.175/udp/4101/webrtc-direct/certhash/uEiRelayHash/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    expect(isBrowserDialableBootstrapAddr(RELAY_WRD4)).toBe(true);
    expect(shouldDenyDial(RELAY_WRD4, 'https:', FULL)).toBe(false);
    // (B) SNI secure class: admission + https gates + circuit listen + label
    for (const a of [TLS_SNI4, TLS_SNI6]) {
      expect(isInsecureWsAddr(a), a).toBe(false);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([a]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
      expect(circuitListenAddrs([a], 'https:', FULL), a).toEqual([`${a}/p2p-circuit`]);
      expect(transportLabel([{ toString: () => a }]), a).toEqual(['wss']);
    }
    for (const a of [TLS_SNI_DANGLING, SNI_NO_TLS]) {
      expect(isInsecureWsAddr(a), a).toBe(true);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
    }
  });
  // #29956395 (QUICK CHECK #1 downstream audit #6): the WRD mirror of
  // the #29956394 WT rule — upstream `_WebRTCDirect = and(_UDP,
  // webrtc-direct, optional(certhash) x2, optional(p2p))` has NO quic
  // segment (live-probed installed matcher + live Kubo `id` payload:
  // `/udp/4001/webrtc-direct/certhash/…` true, the quic-v1-segmented
  // twin false). Two of our own #29956393/#29953673 fixtures used the
  // quic-v1 form and admission admitted it — stillborn at the pinned
  // `@libp2p/webrtc@8.0.2` browser dialFilter (`WebRTCDirect.exactMatch`).
  // Shared predicate now drops quic-segmented WRD + 3+-certhash forms
  // at admission AND gater; plain pinned Kubo/relay WRD survives.
  it('quic-segmented / 3+-certhash WRD dies at admission+gater; plain pinned WRD survives (#29956395)', () => {
    const P = '/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const WRD_QUIC4 = `/ip4/143.47.53.175/udp/4001/quic-v1/webrtc-direct/certhash/uEiBR29lUhoJiwZXdl0hza1epM_QGRItm7uRlTx2T6wjMxg${P}`; // the #29956393 fixture shape
    const WRD_QUIC6 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v1/webrtc-direct/certhash/uEiRelayHash${P}`;
    const WRD_QUIC0 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v0/webrtc-direct/certhash/uEiRelayHash${P}`;
    const WRD_3HASH = `/ip4/143.47.53.175/udp/4101/webrtc-direct/certhash/a/certhash/b/certhash/c${P}`;
    const KUBO_WRD4 = `/ip4/143.47.53.175/udp/4001/webrtc-direct/certhash/uEiBR29lUhoJiwZXdl0hza1epM_QGRItm7uRlTx2T6wjMxg${P}`; // live Kubo form
    const RELAY_WRD4 = `/ip4/143.47.53.175/udp/4101/webrtc-direct/certhash/uEiRelayHash${P}`;
    const RELAY_WRD6 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/webrtc-direct/certhash/uEiRelayHash${P}`;
    const WRD_2HASH = `/ip4/143.47.53.175/udp/4001/webrtc-direct/certhash/a/certhash/b${P}`;
    for (const a of [WRD_QUIC4, WRD_QUIC6, WRD_QUIC0, WRD_3HASH]) {
      expect(isUnclaimableWebRtcDirectAddr(a), a).toBe(true);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(usableBootstrap([a], 'http:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
      expect(shouldDenyDial(a, 'http:', FULL), a).toBe(true);
    }
    for (const a of [KUBO_WRD4, RELAY_WRD4, RELAY_WRD6, WRD_2HASH]) {
      expect(isUnclaimableWebRtcDirectAddr(a), a).toBe(false);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([a]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    expect(isUnclaimableWebRtcDirectAddr(null)).toBe(false);
    expect(isUnclaimableWebRtcDirectAddr(42)).toBe(false);
    expect(isUnclaimableWebRtcDirectAddr('/ip4/1.2.3.4/tcp/443/tls/ws/p2p/X')).toBe(false);
    // capability leg unchanged: RTC-less still denies plain pinned WRD,
    // WRD pinned still survives WT-less caps (Safari-class)
    expect(shouldDenyDial(RELAY_WRD4, 'https:', { webTransport: true, rtcPeerConnection: false })).toBe(true);
    expect(usableBootstrap([RELAY_WRD4], 'https:', NO_WT)).toEqual([RELAY_WRD4]);
  });
  // #29956396 (QUICK CHECK #1 downstream audit #7): the WT twin of the
  // #29956395 WRD ≤2-certhash rule — upstream `_WebTransport` allows
  // at most 2 `optional(certhash)` (live-probed installed matcher:
  // 1-hash true, 2-hash true, 3-hash false). Audit #6 left 3+-hash WT
  // admitted as the known residual; it now dies at admission+gater via
  // the shared predicate. QUICK CHECK #1 scope must not regress: Kubo
  // dead ip4-WT host+4001 still dropped (even 2-hash), relay ip4-WT
  // @4101 1+2-hash admitted, ip4/ip6 /tcp/443/tls/ws admitted, ip4
  // webrtc-direct pinned admitted (both hashes).
  it('3+-certhash WT dies at admission+gater; relay ip4-WT@4101 (1+2 hash) + tls/ws + ip4 WRD survive (#29956396)', () => {
    const P = '/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const RELAY_WT4_1 = `/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${P}`;
    const RELAY_WT4_2 = `/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiA/certhash/uEiB${P}`;
    const RELAY_WT6_2 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v1/webtransport/certhash/uEiA/certhash/uEiB${P}`;
    const KUBO_WT6_2 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiA/certhash/uEiB/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`;
    const WT4_3 = `/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/a/certhash/b/certhash/c${P}`;
    const WT6_3 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v1/webtransport/certhash/a/certhash/b/certhash/c${P}`;
    const WT4_4 = `/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/a/certhash/b/certhash/c/certhash/d${P}`;
    const KUBO_WT4_2 = `/ip4/143.47.53.175/udp/4001/quic-v1/webtransport/certhash/uEiA/certhash/uEiB/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`;
    const TLS_WS4 = `/ip4/143.47.53.175/tcp/443/tls/ws${P}`;
    const TLS_WS6 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/ws${P}`;
    const RELAY_WRD4_2 = `/ip4/143.47.53.175/udp/4101/webrtc-direct/certhash/a/certhash/b${P}`;
    // 3+ hash WT: unclaimable-shared-predicate + every dial gate, both families
    for (const a of [WT4_3, WT6_3, WT4_4]) {
      expect(isUnclaimableWebTransportAddr(a), a).toBe(true);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(parseBootstrapJson({ bootstrap: [a] }), a).toEqual([]);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(usableBootstrap([a], 'http:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
      expect(shouldDenyDial(a, 'http:', FULL), a).toBe(true);
    }
    // QUICK CHECK #1 positive pins unchanged: relay ip4-WT@4101 (1+2 hash),
    // Kubo ip6 WT@4001 (2 hash), both /tcp/443/tls/ws, ip4 WRD pinned
    for (const a of [RELAY_WT4_1, RELAY_WT4_2, RELAY_WT6_2, KUBO_WT6_2, TLS_WS4, TLS_WS6, RELAY_WRD4_2]) {
      expect(isUnclaimableWebTransportAddr(a), a).toBe(false);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([a]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    // Kubo dead ip4-WT host+4001 still dropped even at 2 hashes (host scope, not hash count)
    expect(isKuboDeadIp4WebTransportAddr(KUBO_WT4_2)).toBe(true);
    expect(isBrowserDialableBootstrapAddr(KUBO_WT4_2)).toBe(false);
    expect(shouldDenyDial(KUBO_WT4_2, 'https:', FULL)).toBe(true);
    expect(parseBootstrapJson({ kuboMultiaddrs: [KUBO_WT4_2, RELAY_WT4_2] })).toEqual([RELAY_WT4_2]);
    // relayed-underlay 3-hash form (peerstore-resolved) dies at the gater too
    expect(shouldDenyDial(`${WT4_3}/p2p-circuit/webrtc/p2p/12D3KooWpeer`, 'https:', FULL)).toBe(true);
    expect(shouldDenyDial(`${RELAY_WT4_2}/p2p-circuit/webrtc/p2p/12D3KooWpeer`, 'https:', FULL)).toBe(false);
  });
  // #29956397 (QUICK CHECK #1 downstream audit #8): QUICK CHECK #1's
  // Kubo drop was PREFIX-only (`^/ip4/143.47.53.175/udp/4001/…`) — a
  // peerstore/identify-resolved RELAYED form burying the dead Kubo
  // ip4-WT underlay mid-string (`…/p2p-circuit/webrtc/p2p/<player>`
  // suffix) was admitted at BOTH gates and burned DCUtR redial rounds
  // on a leg OCI never answers (#29956393 class, one prefix over; its
  // relayed positive control was relay@4101, the Kubo twin unpinned).
  // Shared `isKuboDeadWebTransportAddr` adds clause 2: the dead
  // underlay anywhere in the addr AND the `/p2p/<id>` immediately
  // following `/webtransport/` must be KUBO's own id (a lookalike
  // player-id form stays admitted — only the real Kubo relay form
  // is network-dead). QUICK CHECK #1 pins unchanged: relay ip4-WT
  // @4101 admitted, Kubo ip4-WT prefix dropped, ip4/ip6
  // /tcp/443/tls/ws + ip4 webrtc-direct admitted.
  it('relayed Kubo dead ip4-WT dies at admission+gater; dns relayed WT + lookalike player id survive (#29956397)', () => {
    const KUBO_ID = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const RELAY_ID = '12D3KooWRelayPeerIdGoesHere00000000000';
    const PLAYER = '12D3KooWplayerPeerIdGoesHere000000000000';
    const KUBO_WT4_2 = `/ip4/143.47.53.175/udp/4001/quic-v1/webtransport/certhash/uEiA/certhash/uEiB/p2p/${KUBO_ID}`;
    const KUBO_WT4_RELAYED = `${KUBO_WT4_2}/p2p-circuit/webrtc/p2p/${PLAYER}`;
    const ENCAP_KUBO_WT4_RELAYED = `/webrtc/p2p/${PLAYER}/ip4/143.47.53.175/udp/4001/quic-v1/webtransport/certhash/uEiA/certhash/uEiB/p2p/${KUBO_ID}/p2p-circuit/webrtc/p2p/${PLAYER}`;
    const LOOKALIKE_PLAYER = `/webrtc/p2p/${PLAYER}/ip4/143.47.53.175/udp/4001/quic-v1/webtransport/certhash/uEiA/certhash/uEiB/p2p/${PLAYER}`;
    const DNS_RELAYED = `/dns4/skyloft.tailb6874b.ts.net/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash/p2p/${RELAY_ID}/p2p-circuit/webrtc/p2p/${PLAYER}`;
    const RELAY_WT4_RELAYED = `/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash/p2p/${RELAY_ID}/p2p-circuit/webrtc/p2p/${PLAYER}`;
    const TLS_WS4 = `/ip4/143.47.53.175/tcp/443/tls/ws/p2p/${RELAY_ID}`;
    const TLS_WS6 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/ws/p2p/${RELAY_ID}`;
    const RELAY_WRD4 = `/ip4/143.47.53.175/udp/4101/webrtc-direct/certhash/uEiRelayHash/p2p/${RELAY_ID}`;
    // clause 1 (prefix, peer-independent) + clause 2 (relayed/encap, Kubo id) die at admission AND gater
    for (const a of [KUBO_WT4_2, KUBO_WT4_RELAYED, ENCAP_KUBO_WT4_RELAYED]) {
      expect(isKuboDeadWebTransportAddr(a), a).toBe(true);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
      expect(shouldDenyDial(a, 'http:', FULL), a).toBe(true);
    }
    expect(parseBootstrapJson({ bootstrap: [KUBO_WT4_RELAYED, RELAY_WT4_RELAYED] })).toEqual([RELAY_WT4_RELAYED]);
    // positive controls: QUICK CHECK #1 relay ip4-WT@4101 (plain + -relayed),
    // dns-host relayed WT pin, /tls/ws pair, ip4 webrtc-direct — every
    // dial gate admits under FULL caps. (The lookalike player-id form
    // is NOT a positive control any more: #29956403 audit #14 — it is
    // an encap form no upstream transport claims; it dies at the
    // shared predicate below. Its BUG-23 scope pin — NOT Kubo-dead —
    // is unchanged.)
    for (const a of [RELAY_WT4_RELAYED, DNS_RELAYED, TLS_WS4, TLS_WS6, RELAY_WRD4]) {
      expect(isKuboDeadWebTransportAddr(a), a).toBe(false);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    for (const a of [RELAY_WT4_RELAYED, DNS_RELAYED, TLS_WS4, TLS_WS6, RELAY_WRD4]) {
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([a]);
    }
    expect(isKuboDeadWebTransportAddr(LOOKALIKE_PLAYER), LOOKALIKE_PLAYER).toBe(false);
    // usable set keeps the relay + dns relayed, drops the Kubo relayed
    expect(usableBootstrap([KUBO_WT4_RELAYED, RELAY_WT4_RELAYED, DNS_RELAYED], 'https:', FULL)).toEqual([RELAY_WT4_RELAYED, DNS_RELAYED]);
    expect(isKuboDeadWebTransportAddr(null)).toBe(false);
    expect(isKuboDeadWebTransportAddr(42)).toBe(false);
    expect(isKuboDeadWebTransportAddr('')).toBe(false);
  });
  // #29956398 (QUICK CHECK #1 downstream audit #9): the upstream
  // matchers ride `_UDP` — `_WebTransport = and(_QUIC_V1=_UDP+quic-v1,
  // webtransport, …)` and `_WebRTCDirect = and(_UDP, webrtc-direct, …)`
  // (installed `@multiformats/multiaddr-matcher@3.0.2` source), so a
  // WT addr with quic-v1 but NO `/udp/<port>/` run, or a WRD addr over
  // `/tcp/` (or port-less), exact-matches NO transport (live-probed:
  // all false) yet passed our tail-only quic/hash legs. Both shared
  // predicates now require the contiguous udp-port run. QUICK CHECK
  // #1 pins unchanged: relay ip4-WT@4101 + ip4/ip6 /tcp/443/tls/ws +
  // ip4 webrtc-direct pinned admitted, Kubo ip4-WT@4001 dropped.
  it('WT/WRD without the /udp/<port>/ run dies at admission+gater; relay udp@4101 forms survive (#29956398)', () => {
    const P = '/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const RELAY_P = '/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const WT_NOPORT = `/ip4/143.47.53.175/quic-v1/webtransport/certhash/uEiRelayHash${RELAY_P}`;
    const WT_TCP = `/ip4/143.47.53.175/tcp/4101/quic-v1/webtransport/certhash/uEiRelayHash${RELAY_P}`;
    const WT_HOSTLESS = `/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${RELAY_P}`;
    const WRD_TCP = `/ip4/143.47.53.175/tcp/4101/webrtc-direct/certhash/uEiRelayHash${RELAY_P}`;
    const WRD_NOPORT = `/ip4/143.47.53.175/webrtc-direct/certhash/uEiRelayHash${RELAY_P}`;
    const WRD_HOSTLESS = `/udp/4101/webrtc-direct/certhash/uEiRelayHash${RELAY_P}`;
    for (const a of [WT_NOPORT, WT_TCP, WT_HOSTLESS]) {
      expect(isUnclaimableWebTransportAddr(a), a).toBe(true);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(usableBootstrap([a], 'http:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
      expect(shouldDenyDial(a, 'http:', FULL), a).toBe(true);
    }
    for (const a of [WRD_TCP, WRD_NOPORT, WRD_HOSTLESS]) {
      expect(isUnclaimableWebRtcDirectAddr(a), a).toBe(true);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(usableBootstrap([a], 'http:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
      expect(shouldDenyDial(a, 'http:', FULL), a).toBe(true);
    }
    // positive controls (QUICK CHECK #1 + audits #2-#8 unchanged):
    // relay WT/WRD@4101 pinned both families, Kubo ip6 WT@4001,
    // ip4+ip6 /tcp/443/tls/ws, ip4 WRD@4001 pinned — every dial gate
    const OK = [
      `/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${RELAY_P}`,
      `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v1/webtransport/certhash/uEiA/certhash/uEiB${RELAY_P}`,
      `/dns4/skyloft.tailb6874b.ts.net/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${RELAY_P}`,
      `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiA/certhash/uEiB${P}`,
      `/ip4/143.47.53.175/udp/4101/webrtc-direct/certhash/uEiRelayHash${RELAY_P}`,
      `/ip4/143.47.53.175/udp/4001/webrtc-direct/certhash/uEiRelayHash${P}`,
      `/ip4/143.47.53.175/tcp/443/tls/ws${RELAY_P}`,
      `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/ws${RELAY_P}`,
    ];
    for (const a of OK) {
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([a]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    // relayed-underlay twins die at the gater too (peerstore forms)
    expect(shouldDenyDial(`${WT_NOPORT}/p2p-circuit/webrtc/p2p/QmPlayer`, 'https:', FULL)).toBe(true);
    expect(shouldDenyDial(`${WRD_TCP}/p2p-circuit/webrtc/p2p/QmPlayer`, 'https:', FULL)).toBe(true);
    expect(shouldDenyDial(`/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${RELAY_P}/p2p-circuit/webrtc/p2p/QmPlayer`, 'https:', FULL)).toBe(false);
  });
  // #29956399 (QUICK CHECK #1 downstream audit #10): the upstream
  // `_IP4`/`_IP6` matchers carry an OPTIONAL `/ipcidr/<v>` after the
  // IP host (installed @multiformats/multiaddr-matcher@3.0.2 `_IP4 =
  // and(ip4, optional(ipcidr))`, `_IP6 = and(optional(ip6zone), ip6,
  // optional(ipcidr))`; the `_IP_OR_DOMAIN` dns legs carry none) —
  // live-probed installed exactMatch: ip4+ipcidr, ip6+ipcidr,
  // ip6zone-prefixed WT/WRD forms TRUE; dns4+ipcidr FALSE. The
  // #29956398 host-run regex required `/udp/` immediately after the
  // host value, so ipcidr-annotated ip4/ip6 forms were dropped as
  // unclaimable though upstream claims them (peerstore/identify
  // forms — the QUICK CHECK #1 mirror-image). Both shared predicates
  // now allow the optional ipcidr in the ip4/ip6 branch ONLY
  // (segment-search already covers a leading `/ip6zone/<z>/`), and
  // the Kubo-dead predicates gain the same optional segment so a
  // dead-underlay ipcidr embedding cannot slip the BUG-23 drop.
  // QUICK CHECK #1 pins unchanged: relay ip4-WT@4101 admitted, Kubo
  // ip4-WT@4001 dropped, ip4+ip6 /tcp/443/tls/ws admitted, ip4
  // webrtc-direct pinned kept.
  it('ipcidr/ip6zone-headed WT/WRD claimed upstream survive; dns+ipcidr + ipcidr-without-udp die; Kubo ipcidr dead still dropped (#29956399)', () => {
    const P = '/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const RELAY_P = '/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const WT_CIDR4 = `/ip4/143.47.53.175/ipcidr/32/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${RELAY_P}`;
    const WT_CIDR6 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/ipcidr/64/udp/4101/quic-v1/webtransport/certhash/uEiA/certhash/uEiB${RELAY_P}`;
    const WT_ZONE6 = `/ip6zone/eth0/ip6/fe80::1/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${RELAY_P}`;
    const WT_ZONE_CIDR6 = `/ip6zone/eth0/ip6/fe80::1/ipcidr/64/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${RELAY_P}`;
    const WRD_CIDR4 = `/ip4/143.47.53.175/ipcidr/32/udp/4101/webrtc-direct/certhash/uEiRelayHash${RELAY_P}`;
    const WRD_ZONE6 = `/ip6zone/eth0/ip6/fe80::1/udp/4101/webrtc-direct/certhash/uEiRelayHash${RELAY_P}`;
    for (const a of [WT_CIDR4, WT_CIDR6, WT_ZONE6, WT_ZONE_CIDR6]) {
      expect(isUnclaimableWebTransportAddr(a), a).toBe(false);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([a]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    for (const a of [WRD_CIDR4, WRD_ZONE6]) {
      expect(isUnclaimableWebRtcDirectAddr(a), a).toBe(false);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([a]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    // dns-host + ipcidr exact-matches NOTHING upstream (no ipcidr leg
    // on the dns matchers) — stays unclaimable both transports
    const WT_DNS_CIDR = `/dns4/skyloft.tailb6874b.ts.net/ipcidr/32/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${RELAY_P}`;
    const WRD_DNS_CIDR = `/dns4/skyloft.tailb6874b.ts.net/ipcidr/32/udp/4101/webrtc-direct/certhash/uEiRelayHash${RELAY_P}`;
    expect(isUnclaimableWebTransportAddr(WT_DNS_CIDR), WT_DNS_CIDR).toBe(true);
    expect(isUnclaimableWebRtcDirectAddr(WRD_DNS_CIDR), WRD_DNS_CIDR).toBe(true);
    for (const a of [WT_DNS_CIDR, WRD_DNS_CIDR]) {
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
    }
    // ipcidr without the udp run (or over tcp) still dies — #29956398
    const WT_CIDR_NOPORT = `/ip4/143.47.53.175/ipcidr/32/quic-v1/webtransport/certhash/uEiRelayHash${RELAY_P}`;
    const WRD_CIDR_TCP = `/ip4/143.47.53.175/ipcidr/32/tcp/4101/webrtc-direct/certhash/uEiRelayHash${RELAY_P}`;
    expect(isUnclaimableWebTransportAddr(WT_CIDR_NOPORT), WT_CIDR_NOPORT).toBe(true);
    expect(isUnclaimableWebRtcDirectAddr(WRD_CIDR_TCP), WRD_CIDR_TCP).toBe(true);
    expect(shouldDenyDial(WT_CIDR_NOPORT, 'https:', FULL)).toBe(true);
    expect(shouldDenyDial(WRD_CIDR_TCP, 'https:', FULL)).toBe(true);
    // Kubo dead host+udp/4001 with the cidr embedding still drops at
    // BOTH gates (prefix + relayed clause) — the #29956397 scope
    // gains the optional ipcidr segment, peer-id rules unchanged
    const KUBO_CIDR = `/ip4/143.47.53.175/ipcidr/32/udp/4001/quic-v1/webtransport/certhash/uEiA/certhash/uEiB${P}`;
    const KUBO_CIDR_RELAYED = `${KUBO_CIDR}/p2p-circuit/webrtc/p2p/12D3KooWplayerPeerIdGoesHere000000000000`;
    const KUBO_CIDR_ENCAP = `/webrtc/p2p/12D3KooWplayerPeerIdGoesHere000000000000${KUBO_CIDR}/p2p-circuit/webrtc/p2p/12D3KooWplayerPeerIdGoesHere000000000000`;
    for (const a of [KUBO_CIDR, KUBO_CIDR_RELAYED, KUBO_CIDR_ENCAP]) {
      expect(isKuboDeadWebTransportAddr(a), a).toBe(true);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
    }
    expect(isKuboDeadIp4WebTransportAddr(KUBO_CIDR)).toBe(true);
    // relay cidr forms (same host, udp/4101) never read Kubo-dead
    for (const a of [WT_CIDR4, WRD_CIDR4]) {
      expect(isKuboDeadWebTransportAddr(a), a).toBe(false);
    }
    // relayed cidr underlay survives the gater (peerstore form)
    expect(shouldDenyDial(`${WT_CIDR4}/p2p-circuit/webrtc/p2p/QmPlayer`, 'https:', FULL)).toBe(false);
  });
  // Lane 0 #29956400 (QUICK CHECK #1 downstream audit #11 + TLS-lock
  // pin): live-probe the INSTALLED upstream matchers
  // (@multiformats/multiaddr-matcher@3.0.2, the exact package
  // @libp2p/websockets@10.1.29 / @libp2p/webtransport@6.0.50 /
  // @libp2p/webrtc@8.0.2 dialFilters consult) against our gates.
  // QUICK CHECK #1 pins re-verified with upstream evidence: relay
  // ip4-WT@4101 exact-matches WebTransport (admitted), Kubo ip4-WT
  // @4001 ALSO exact-matches upstream (dropped ONLY by our scoped
  // BUG-23 predicate — keep that pin), ip4/ip6 /tcp/443/tls/ws AND
  // /tls/sni/<host>/ws AND /wss all exact-match WebSocketsSecure
  // (admitted everywhere). Residual fixed here: `/tls/ws/ws` +
  // value-less `/tls/sni/ws` exact-match NOTHING upstream but the
  // prev-segment secure rule passed them on https — now insecure
  // (dropped at usable/gater), while a relayed `/tls/ws/.../
  // p2p-circuit` form (single claimed ws underlay) stays secure.
  it('upstream matchers claim relay ip4-WT@4101 + ip4/ip6 tls/ws (QUICK CHECK #1 pins); double-ws/value-less-sni die (#29956400)', () => {
    const P = '/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const KUBO_P = '/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const claimed = [
      `/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${P}`,
      `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${P}`,
      `/ip4/143.47.53.175/udp/4101/webrtc-direct/certhash/uEiRelayHash${P}`,
      `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/webrtc-direct/certhash/uEiRelayHash${P}`,
      `/ip4/143.47.53.175/tcp/443/tls/ws${P}`,
      `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/ws${P}`,
      `/ip4/143.47.53.175/tcp/443/tls/sni/skyloft.example.com/ws${P}`,
      `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/sni/skyloft.example.com/ws${P}`,
      `/ip4/143.47.53.175/tcp/443/wss${P}`,
      `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/wss${P}`,
    ];
    for (const a of claimed) {
      const ma = multiaddr(a);
      expect(WebTransportMatcher.exactMatch(ma) || WebRTCDirectMatcher.exactMatch(ma) || WebSocketsSecure.exactMatch(ma) || WebSocketsMatcher.exactMatch(ma), a).toBe(true);
      expect(isInsecureWsAddr(a), a).toBe(false);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([a]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    // Kubo ip4 WT@4001: upstream-claimable, dropped ONLY by the
    // scoped BUG-23 predicate (host+udp/4001) — the pin that must
    // never regress into an ip4 blanket drop again.
    const KUBO_WT4 = `/ip4/143.47.53.175/udp/4001/quic-v1/webtransport/certhash/uEiA/certhash/uEiB${KUBO_P}`;
    expect(WebTransportMatcher.exactMatch(multiaddr(KUBO_WT4))).toBe(true);
    expect(isKuboDeadWebTransportAddr(KUBO_WT4)).toBe(true);
    expect(isBrowserDialableBootstrapAddr(KUBO_WT4)).toBe(false);
    expect(shouldDenyDial(KUBO_WT4, 'https:', FULL)).toBe(true);
    // double-ws / value-less-sni: exact-match NOTHING upstream and
    // insecure here — dropped on https at both gates.
    for (const a of [`/ip4/143.47.53.175/tcp/443/tls/ws/ws${P}`, `/ip4/143.47.53.175/tcp/443/tls/sni/ws${P}`]) {
      const ma = multiaddr(a);
      expect(WebSocketsSecure.exactMatch(ma) || WebSocketsMatcher.exactMatch(ma), a).toBe(false);
      expect(isInsecureWsAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
    }
    // relayed single-ws underlay stays secure (circuit form), never
    // claims a bare matcher (circuit encapsulates it) — gater-pass.
    const relayed = `/ip4/143.47.53.175/tcp/443/tls/ws${P}/p2p-circuit/webrtc/p2p/QmPlayer`;
    expect(WebSocketsSecure.exactMatch(multiaddr(relayed))).toBe(false);
    expect(isInsecureWsAddr(relayed)).toBe(false);
    expect(shouldDenyDial(relayed, 'https:', FULL)).toBe(false);
    expect(usableBootstrap([relayed], 'https:', FULL)).toEqual([relayed]);
  });
  // Lane 0 #29956401 (QUICK CHECK #1 downstream audit #12): repeated
  // `/tls` + stray `/sni/<v>/` segments exact-match NOTHING upstream
  // (matcher `/tls` is a single optional segment directly before the
  // optional sni/ws tail) yet the prev-segment secure rule read them
  // secure — live-probed installed matcher all `none`. Fix: exactly
  // one `/tls` segment AND no stray `/sni` (not at tls+1 with ws at
  // tls+3) in `isInsecureWsAddr`. Positive controls incl. cidr/zone
  // heads + relayed single-tls forms (upstream-true bare, gater-pass
  // relayed) — QUICK CHECK #1 ip4-WT@4101/ipcidir pins unchanged.
  it('repeated-tls / stray-sni ws forms die insecure; cidr/zone tls/ws heads + relay ip4-WT@4101 stay secure-admitted (#29956401)', () => {
    const P = '/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const dead = [
      `/ip4/143.47.53.175/tcp/443/tls/tls/ws${P}`,
      `/ip4/143.47.53.175/tcp/443/tls/sni/skyloft.example.com/tls/ws${P}`,
      `/ip4/143.47.53.175/tcp/443/sni/skyloft.example.com/tls/ws${P}`,
      `/ip4/143.47.53.175/tcp/443/sni/x/tls/sni/skyloft.example.com/ws${P}`,
      `/ip4/143.47.53.175/tcp/443/tls/ws/tls${P}`,
    ];
    for (const a of dead) {
      const ma = multiaddr(a);
      expect(WebSocketsSecure.exactMatch(ma) || WebSocketsMatcher.exactMatch(ma), a).toBe(false);
      expect(isInsecureWsAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
      expect(circuitListenAddrs([a], 'https:', FULL), a).toEqual([]);
    }
    const alive = [
      `/ip4/143.47.53.175/ipcidr/32/tcp/443/tls/ws${P}`,
      `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/ipcidr/64/tcp/443/tls/ws${P}`,
      `/ip6zone/eth0/ip6/fe80::1/tcp/443/tls/ws${P}`,
      `/ip4/143.47.53.175/ipcidr/32/tcp/443/tls/sni/skyloft.example.com/ws${P}`,
      `/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${P}`,
      `/ip4/143.47.53.175/ipcidr/32/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${P}`,
    ];
    for (const a of alive) {
      expect(isInsecureWsAddr(a), a).toBe(false);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([a]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    for (const a of alive.slice(0, 4)) {
      expect(WebSocketsSecure.exactMatch(multiaddr(a)), a).toBe(true);
      expect(circuitListenAddrs([a], 'https:', FULL), a).toEqual([`${a}/p2p-circuit`]);
    }
    expect(WebTransportMatcher.exactMatch(multiaddr(alive[4]))).toBe(true);
    expect(WebTransportMatcher.exactMatch(multiaddr(alive[5]))).toBe(true);
    // Kubo ip4-WT@4001 still dropped ONLY by the scoped BUG-23 predicate.
    const KUBO_WT4 = `/ip4/143.47.53.175/udp/4001/quic-v1/webtransport/certhash/uEiA/certhash/uEiB/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`;
    expect(WebTransportMatcher.exactMatch(multiaddr(KUBO_WT4))).toBe(true);
    expect(isKuboDeadWebTransportAddr(KUBO_WT4)).toBe(true);
    expect(isBrowserDialableBootstrapAddr(KUBO_WT4)).toBe(false);
    expect(shouldDenyDial(KUBO_WT4, 'https:', FULL)).toBe(true);
    // relayed single-tls forms stay secure + admitted (circuit form).
    const relayed = `/ip4/143.47.53.175/tcp/443/tls/ws${P}/p2p-circuit/webrtc/p2p/QmPlayer`;
    expect(isInsecureWsAddr(relayed)).toBe(false);
    expect(shouldDenyDial(relayed, 'https:', FULL)).toBe(false);
    expect(usableBootstrap([relayed], 'https:', FULL)).toEqual([relayed]);
  });
  // Lane 0 #29956402 (QUICK CHECK #1 downstream audit #13): live-
  // probed installed matcher 3.0.2 (probe-audit13.mjs) — wss-segment
  // games (`/wss/wss`, `/tls/wss`, `/tls/ws/wss`, `/wss/tls/ws`,
  // stray-sni-wss, `/ws/wss`, `/wss/ws`), WT/WRD doubled transport/
  // udp/quic segments, certhash-after-`/p2p/` and double-`/p2p/`
  // tails ALL exact-match NOTHING upstream, yet passed our gates
  // (`/wss/wss` + `/tls/wss` even on https — no `/ws` segment for
  // `isInsecureWsAddr` to catch). Mirrored via multiplicity +
  // position legs in the three shared predicates (+ the new
  // `isUnclaimableWebSocketAddr`, wired admission/gater/circuit-
  // listen). Relayed forms keep their single pre-circuit tail.
  it('wss-games + doubled-segment/certhash-position WT/WRD forms die at all gates; relayed + live forms stay admitted (#29956402)', () => {
    const P = '/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const P2 = '/p2p/12D3KooWSecondPeerIdGoesHere00000000';
    const H4 = '/ip4/143.47.53.175';
    const H6 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f';
    const deadWs = [
      `${H4}/tcp/443/wss/wss${P}`,
      `${H6}/tcp/443/wss/wss${P}`,
      `${H4}/tcp/443/tls/wss${P}`,
      `${H4}/tcp/443/tls/ws/wss${P}`,
      `${H4}/tcp/443/wss/tls/ws${P}`,
      `${H4}/tcp/443/sni/skyloft.example.com/wss${P}`,
      `${H4}/tcp/443/tls/sni/skyloft.example.com/wss${P}`,
      `${H4}/tcp/443/ws/wss${P}`,
      `${H4}/tcp/443/wss/ws${P}`,
    ];
    for (const a of deadWs) {
      const ma = multiaddr(a);
      expect(WebSocketsSecure.exactMatch(ma) || WebSocketsMatcher.exactMatch(ma), a).toBe(false);
      expect(isUnclaimableWebSocketAddr(a), a).toBe(true);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(usableBootstrap([a], 'http:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
      expect(shouldDenyDial(a, 'http:', FULL), a).toBe(true);
      expect(circuitListenAddrs([a], 'https:', FULL), a).toEqual([]);
    }
    const deadWt = [
      `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA${P}/certhash/uEiB`,
      `${H4}/udp/4101/quic-v1/webtransport${P}/certhash/uEiA`,
      `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA/webtransport/certhash/uEiB${P}`,
      `${H4}/udp/4101/quic-v1/quic-v1/webtransport/certhash/uEiA${P}`,
      `${H4}/udp/4101/udp/4101/quic-v1/webtransport/certhash/uEiA${P}`,
      `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA${P}${P2}`,
    ];
    for (const a of deadWt) {
      expect(WebTransportMatcher.exactMatch(multiaddr(a)), a).toBe(false);
      expect(isUnclaimableWebTransportAddr(a), a).toBe(true);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
    }
    const deadWrd = [
      `${H4}/udp/4101/webrtc-direct/certhash/uEiA${P}/certhash/uEiB`,
      `${H4}/udp/4101/webrtc-direct${P}/certhash/uEiA`,
      `${H4}/udp/4101/webrtc-direct/certhash/uEiA/webrtc-direct/certhash/uEiB${P}`,
      `${H4}/udp/4101/udp/4101/webrtc-direct/certhash/uEiA${P}`,
      `${H4}/udp/4101/webrtc-direct/certhash/uEiA${P}${P2}`,
    ];
    for (const a of deadWrd) {
      expect(WebRTCDirectMatcher.exactMatch(multiaddr(a)), a).toBe(false);
      expect(isUnclaimableWebRtcDirectAddr(a), a).toBe(true);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
    }
    // bare double-`/p2p/` ws/wss tails die (matcher NONE; the WS
    // predicate's tail-count leg — admission's trailing-p2p alone
    // admitted them)
    for (const a of [`/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss${P}${P2}`, `${H4}/tcp/443/tls/ws${P}${P2}`]) {
      expect(WebSocketsSecure.exactMatch(multiaddr(a)) || WebSocketsMatcher.exactMatch(multiaddr(a)), a).toBe(false);
      expect(isUnclaimableWebSocketAddr(a), a).toBe(true);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
    }
    // alive controls stay admitted everywhere (QUICK CHECK #1 pins
    // re-verified: relay ip4-WT@4101, 1+2 certhash, ip4 WT, ip6 WRD,
    // lone wss, /tls/ws, plain http ws) + their upstream claim
    const alive = [
      `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA${P}`,
      `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA/certhash/uEiB${P}`,
      `${H4}/udp/4101/webrtc-direct/certhash/uEiA${P}`,
      `${H6}/udp/4101/webrtc-direct/certhash/uEiA${P}`,
      `${H4}/tcp/443/tls/ws${P}`,
      `${H4}/tcp/443/wss${P}`,
    ];
    for (const a of alive) {
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([a]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    expect(WebTransportMatcher.exactMatch(multiaddr(alive[0]))).toBe(true);
    expect(WebTransportMatcher.exactMatch(multiaddr(alive[1]))).toBe(true);
    expect(WebRTCDirectMatcher.exactMatch(multiaddr(alive[2]))).toBe(true);
    expect(WebRTCDirectMatcher.exactMatch(multiaddr(alive[3]))).toBe(true);
    expect(WebSocketsSecure.exactMatch(multiaddr(alive[4]))).toBe(true);
    expect(WebSocketsSecure.exactMatch(multiaddr(alive[5]))).toBe(true);
    const PLAIN_WS = `${H4}/tcp/14001/ws${P}`;
    expect(isUnclaimableWebSocketAddr(PLAIN_WS)).toBe(false);
    expect(usableBootstrap([PLAIN_WS], 'http:', FULL)).toEqual([PLAIN_WS]);
    expect(usableBootstrap([PLAIN_WS], 'https:', FULL)).toEqual([]); // https leg unchanged (Mixed Content)
    // relayed forms (single pre-circuit underlay tail) stay admitted
    const relayedWt = `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA${P}/p2p-circuit/webrtc/p2p/QmPlayer`;
    expect(isUnclaimableWebTransportAddr(relayedWt)).toBe(false);
    expect(isBrowserDialableBootstrapAddr(relayedWt)).toBe(true);
    expect(shouldDenyDial(relayedWt, 'https:', FULL)).toBe(false);
    const relayedWrd = `${H4}/udp/4101/webrtc-direct/certhash/uEiA${P}/p2p-circuit/webrtc/p2p/QmPlayer`;
    expect(isUnclaimableWebRtcDirectAddr(relayedWrd)).toBe(false);
    expect(shouldDenyDial(relayedWrd, 'https:', FULL)).toBe(false);
    const relayedWs = `${H4}/tcp/443/tls/ws${P}/p2p-circuit/webrtc/p2p/QmPlayer`;
    expect(isUnclaimableWebSocketAddr(relayedWs)).toBe(false);
    expect(shouldDenyDial(relayedWs, 'https:', FULL)).toBe(false);
    expect(usableBootstrap([relayedWs], 'https:', FULL)).toEqual([relayedWs]);
    expect(circuitListenAddrs([relayedWs], 'https:', FULL)).toEqual([`${relayedWs}/p2p-circuit`]);
    // Kubo ip4-WT@4001 still dropped ONLY by the scoped BUG-23
    // predicate (claimable shape, dead network leg) — unchanged
    const KUBO_WT4 = `${H4}/udp/4001/quic-v1/webtransport/certhash/uEiA/certhash/uEiB/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`;
    expect(WebTransportMatcher.exactMatch(multiaddr(KUBO_WT4))).toBe(true);
    expect(isUnclaimableWebTransportAddr(KUBO_WT4)).toBe(false);
    expect(isKuboDeadWebTransportAddr(KUBO_WT4)).toBe(true);
    expect(isBrowserDialableBootstrapAddr(KUBO_WT4)).toBe(false);
    expect(shouldDenyDial(KUBO_WT4, 'https:', FULL)).toBe(true);
  });
  it('interposed-segment tail forms die at all gates; live + relayed tails stay admitted (#29956404)', () => {
    const P = '/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const H4 = '/ip4/143.47.53.175';
    const dead = [
      // valid-segment interposes between transport/hash run and `/p2p/`
      `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA/sni/x${P}`,
      `${H4}/udp/4101/webrtc-direct/certhash/uEiA/ws${P}`,
      `${H4}/tcp/443/tls/ws/certhash/uEiA${P}`,
      `${H4}/tcp/443/tls/ws/sni/x${P}`,
      `${H4}/tcp/443/ws/certhash/uEiA${P}`,
      `${H4}/tcp/443/wss/sni/x${P}`,
      // segments trailing the destination `/p2p/<id>`
      `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA${P}/sni/x`,
      `${H4}/udp/4101/webrtc-direct/certhash/uEiA${P}/ws`,
      `${H4}/tcp/443/tls/ws${P}/certhash/uEiA`,
      `${H4}/tcp/443/wss${P}/sni/x`,
      // doubled `/udp/` after the pin (audit-#13 multiplicity leg scoped
      // before the transport; the tail leg owns this position)
      `${H4}/udp/4101/webrtc-direct/certhash/uEiA/udp/4102${P}`,
      `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA/udp/4102${P}`,
    ];
    for (const a of dead) {
      const ma = multiaddr(a);
      expect(WebTransportMatcher.exactMatch(ma) || WebRTCDirectMatcher.exactMatch(ma) || WebSocketsSecure.exactMatch(ma) || WebSocketsMatcher.exactMatch(ma), a).toBe(false);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
      expect(shouldDenyDial(a, 'http:', FULL), a).toBe(true);
      expect(circuitListenAddrs([a], 'https:', FULL), a).toEqual([]);
    }
    // plain-ws interpose also dies on http (unclaimable on every origin)
    const plainDead = `${H4}/tcp/443/ws/certhash/uEiA${P}`;
    expect(usableBootstrap([plainDead], 'http:', FULL)).toEqual([]);
    // alive tails untouched: bare (destination-less forms keep their
    // pre-existing admission shape — WT/WRD unpinned drops own those),
    // 1-hash, 2-hash, relayed single-underlay
    const alive = [
      `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA/certhash/uEiB${P}`,
      `${H4}/udp/4101/webrtc-direct/certhash/uEiA${P}`,
      `${H4}/tcp/443/tls/ws${P}`,
      `${H4}/tcp/443/tls/sni/skyloft.example.com/ws${P}`,
      `${H4}/tcp/443/wss${P}`,
      `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA${P}/p2p-circuit/webrtc/p2p/QmPlayer`,
      `${H4}/tcp/443/tls/ws${P}/p2p-circuit/webrtc/p2p/QmPlayer`,
    ];
    for (const a of alive) {
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([a]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    const PLAIN_WS = `${H4}/tcp/14001/ws${P}`;
    expect(usableBootstrap([PLAIN_WS], 'http:', FULL)).toEqual([PLAIN_WS]);
    // QUICK CHECK #1 pins re-verified at this HEAD: relay ip4-WT@4101
    // admitted, Kubo ip4-WT@4001 still scoped-dropped (BUG-23), ip4 WRD
    // pinned admitted
    const KUBO_WT4 = `${H4}/udp/4001/quic-v1/webtransport/certhash/uEiA/certhash/uEiB/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`;
    expect(isBrowserDialableBootstrapAddr(KUBO_WT4)).toBe(false);
    expect(shouldDenyDial(KUBO_WT4, 'https:', FULL)).toBe(true);
  });
  it('drops swarm-only addrs on every source (raw TCP / plain QUIC / no destination) — browser transports kept', () => {
    const TCP = '/ip4/143.47.53.175/tcp/4001/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const QUIC = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const NO_DEST = '/ip4/143.47.53.175/tcp/4002/ws';
    const LOCAL_WS = '/ip4/127.0.0.1/tcp/14001/ws/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    // Safari-class + https: only the :8453 WSS survives; every swarm form dies.
    expect(usableBootstrap([TCP, QUIC, NO_DEST, WT, WSS], 'https:', NO_WT)).toEqual([WSS]);
    // WT-present + http: browser transports (incl. loopback test relay ws) kept, swarm dropped.
    expect(usableBootstrap([TCP, QUIC, WT, LOCAL_WS], 'http:', FULL)).toEqual([WT, LOCAL_WS]);
    // Omitted caps (Node globals): still drops swarm addrs.
    expect(usableBootstrap([TCP, WSS], 'https:')).toEqual([WSS]);
  });
  it('source guard: start() feeds bootstrapList through usableBootstrap on BOTH paths (construction + dynamic merge)', () => {
    const src = readFileSync(new URL('./netClient.ts', import.meta.url), 'utf8');
    // Construction path: rawBootstrap (defaults / ?bootstrap= / caller list).
    expect(src).toContain('let bootstrapList = usableBootstrap(rawBootstrap, pageProtocol, browserCaps);');
    // Dynamic ./bootstrap.json merge path re-filters through the same choke point.
    expect(src).toContain('bootstrapList = mergeDynamicBootstrap(bootstrapList, dyn, pageProtocol, browserCaps);');
    // The gate itself: browser-dialability is the first filter leg.
    expect(src).toContain('if (!isBrowserDialableBootstrapAddr(ma)) return false;');
  });
});

// QA BUG-19 (@23f5bdc): usableBootstrap only filtered the BOOTSTRAP list;
// Kubo's plain-ws swarm addrs still reached the dial queue via the
// peerstore/identify on HTTPS gateway pages → Mixed Content console
// errors every session. The fix gates EVERY dial (component gater in
// netClient.start) via shouldDenyDial/isInsecureWsAddr.
describe('isInsecureWsAddr / shouldDenyDial (BUG-19)', () => {
  const WS4 = '/ip4/143.47.53.175/tcp/4002/ws/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const WS6 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/4002/ws/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const WSS = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const WT = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiA/certhash/uEiB/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const RELAY_WS = '/ip4/127.0.0.1/tcp/14001/ws/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const RTC = `${RELAY_WS}/p2p-circuit/webrtc/p2p/12D3KooWpeer`;

  it('matches plain ws:// addrs (v4, v6, trailing /ws, via-relay forms)', () => {
    expect(isInsecureWsAddr(WS4)).toBe(true);
    expect(isInsecureWsAddr(WS6)).toBe(true);
    expect(isInsecureWsAddr('/ip4/1.2.3.4/tcp/4002/ws')).toBe(true);
    expect(isInsecureWsAddr(RTC)).toBe(true); // relay itself reached over ws://
  });
  it('never matches wss / webtransport / webrtc / bare addrs', () => {
    expect(isInsecureWsAddr(WSS)).toBe(false);
    expect(isInsecureWsAddr(WT)).toBe(false);
    expect(isInsecureWsAddr('/webrtc')).toBe(false);
    expect(isInsecureWsAddr('/ip4/1.2.3.4/tcp/4001')).toBe(false);
    expect(isInsecureWsAddr('')).toBe(false);
  });
  // #29956390: `/tls/ws` is WebSocketsSecure (wss://) — upstream
  // @libp2p/websockets admits /ip4|/ip6/tcp/443/tls/ws (coordinator-
  // verified) and the Caddy shortlived-IP relay leg rides it. The old
  // bare `/ws`-segment scan read it INSECURE, so usableBootstrap +
  // shouldDenyDial + circuitListenAddrs all dropped it on https despite
  // QUICK CHECK #1 (b249486) admitting it at isBrowserDialableBootstrapAddr.
  it('/tls/ws (Caddy :443 WebSocketsSecure) is SECURE on both IP forms; plain/ws-relayed stays insecure (#29956390)', () => {
    const TLS_WS4 = '/ip4/143.47.53.175/tcp/443/tls/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const TLS_WS6 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    expect(isInsecureWsAddr(TLS_WS4)).toBe(false);
    expect(isInsecureWsAddr(TLS_WS6)).toBe(false);
    expect(isInsecureWsAddr(`${TLS_WS4}/p2p-circuit/webrtc/p2p/12D3KooWpeer`)).toBe(false); // relayed over secure underlay
    expect(isInsecureWsAddr('/ip4/1.2.3.4/tcp/443/tls')).toBe(false);
    expect(isInsecureWsAddr('/ip4/1.2.3.4/tcp/4002/ws/tls/p2p/X')).toBe(true); // /ws/tls is not a secure form
  });
  const FULL = { webTransport: true, rtcPeerConnection: true };
  const NO_WT = { webTransport: false, rtcPeerConnection: true };
  it('shouldDenyDial denies insecure ws ONLY on https origins', () => {
    expect(shouldDenyDial(WS4, 'https:', FULL)).toBe(true);
    expect(shouldDenyDial(WS6, 'https:', FULL)).toBe(true);
    expect(shouldDenyDial(RTC, 'https:', FULL)).toBe(true);
    expect(shouldDenyDial(WSS, 'https:', FULL)).toBe(false);
    expect(shouldDenyDial(WT, 'https:', FULL)).toBe(false);
    // #29956390: Caddy /tls/ws — admitted at dial gate + gater on https
    expect(shouldDenyDial('/ip4/143.47.53.175/tcp/443/tls/ws/p2p/12D3KooWRelay', 'https:', FULL)).toBe(false);
    expect(shouldDenyDial('/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/ws/p2p/12D3KooWRelay', 'https:', FULL)).toBe(false);
  });
  it('shouldDenyDial allows everything on http / unknown origins (preview + tests)', () => {
    expect(shouldDenyDial(RELAY_WS, 'http:', FULL)).toBe(false);
    expect(shouldDenyDial(WS4, undefined, FULL)).toBe(false);
  });
  // #29953668: peerstore WT addrs on WT-less browsers are undialable
  // — deny at the gater (every origin) so no dial path burns a round.
  // /webrtc stays ALLOWED on RTC-present browsers (incl. WT-less
  // Safari — the DCUtR upgrade depends on it there); #29953681:
  // /webrtc is denied iff RTCPeerConnection is absent.
  it('shouldDenyDial denies WT addrs iff no WebTransport capability; webrtc/circuit stay allowed', () => {
    expect(shouldDenyDial(WT, 'https:', NO_WT)).toBe(true);
    expect(shouldDenyDial(WT, 'http:', NO_WT)).toBe(true);
    expect(shouldDenyDial(WT, 'https:', FULL)).toBe(false);
    expect(shouldDenyDial('/webrtc', 'https:', NO_WT)).toBe(false);
    expect(shouldDenyDial(`${WSS}/p2p-circuit/webrtc/p2p/12D3KooWpeer`, 'https:', NO_WT)).toBe(false);
    const WRD = '/ip6/2603::1/udp/4001/webrtc-direct/certhash/uEiX/p2p/12D3KooW';
    expect(shouldDenyDial(WRD, 'https:', { webTransport: true, rtcPeerConnection: false })).toBe(true);
    expect(shouldDenyDial(WRD, 'https:', FULL)).toBe(false);
    // omitted caps = real globals (Node: no WT global → denied)
    expect(shouldDenyDial(WT, 'https:')).toBe(true);
  });
  it('shouldDenyDial denies /webrtc iff no RTCPeerConnection; /p2p-circuit + wss stay allowed (#29953681)', () => {
    const NO_RTC = { webTransport: true, rtcPeerConnection: false };
    const NO_BOTH = { webTransport: false, rtcPeerConnection: false };
    expect(shouldDenyDial('/webrtc', 'https:', NO_RTC)).toBe(true);
    expect(shouldDenyDial('/webrtc', 'https:', NO_WT)).toBe(false); // RTC present (Safari-class): kept
    expect(shouldDenyDial('/webrtc', 'https:', FULL)).toBe(false);
    expect(shouldDenyDial(`${WSS}/p2p-circuit/webrtc/p2p/12D3KooWpeer`, 'https:', NO_RTC)).toBe(true); // relayed webrtc form needs RTC too
    expect(shouldDenyDial(`${WSS}/p2p-circuit/webrtc/p2p/12D3KooWpeer`, 'https:', NO_WT)).toBe(false);
    expect(shouldDenyDial(WSS, 'https:', NO_BOTH)).toBe(false); // wss bootstrap dial unaffected
    expect(shouldDenyDial('/p2p-circuit', 'https:', NO_BOTH)).toBe(false); // bare circuit listen/dial leg unaffected
    expect(shouldDenyDial('/webrtc', 'http:', NO_RTC)).toBe(true); // every origin, like the WT leg
  });
  it('usableBootstrap keeps the same /ws boundary (trailing /ws dropped, /wss kept)', () => {
    expect(usableBootstrap(['/ip4/1.2.3.4/tcp/4002/ws', WSS], 'https:', FULL)).toEqual([WSS]);
  });
});

describe('parseBootstrapJson (dynamic discovery, directive P1-4)', () => {
  const WT = '/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiNEW/p2p/12D3KooW';
  const WSS = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooW';
  const WRD = '/ip6/2603::1/udp/4001/webrtc-direct/certhash/uEiX/p2p/12D3KooW';

  it('parses live dashboard format (kuboMultiaddrs only — raw TCP swarm addr dropped)', () => {
    const out = parseBootstrapJson({ kuboMultiaddrs: [WT, WRD, '/ip6/2603::1/tcp/4001/p2p/12D3KooW'] });
    expect(out).toEqual([WT, WRD]);
  });
  // #29953651: earlier slices dropped the dashboard's
  // `tailscaleWssMultiaddr` (:8453 WSS) believing it dead, based on
  // plain-GET 404 probes — but 404 on plain GET is NORMAL for a
  // WebSocket-upgrade endpoint (the human directive warns of exactly
  // this). Live-probed 2026-12-15: WS upgrade -> 101 Switching
  // Protocols + `/multistream/1.0.0`, and a real js-libp2p dial to
  // Kubo over :8453-only succeeds in 352ms. The field is therefore
  // read again (through the same browser-dialable gate as the lists)
  // and :8453 is restored in DEFAULT_BOOTSTRAP as the zero-expiry
  // fallback behind WebTransport.
  it('honours tailscaleWssMultiaddr from the live dashboard shape (live-probed :8453)', () => {
    const live8451Shape = {
      kuboMultiaddrs: [WT, '/ip4/143.47.53.175/tcp/4001/p2p/12D3KooW', '/ip6/2603::1/udp/4001/quic-v1/p2p/12D3KooW'],
      tailscaleWssMultiaddr: WSS,
    };
    expect(parseBootstrapJson(live8451Shape)).toEqual([WT, WSS]);
    expect(parseBootstrapJson({ tailscaleWssMultiaddr: WSS })).toEqual([WSS]);
    // still gated: a non-WSS / undialable value in that field is dropped
    expect(parseBootstrapJson({ tailscaleWssMultiaddr: '/ip6/2603::1/tcp/4001/p2p/12D3KooW' })).toEqual([]);
    expect(parseBootstrapJson({ tailscaleWssMultiaddr: 42 })).toEqual([]);
  });
  it('DEFAULT_BOOTSTRAP carries :8453 WSS second (zero-expiry WT fallback, live-probed)', () => {
    expect(DEFAULT_BOOTSTRAP[1]).toBe('/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ');
    expect(DEFAULT_BOOTSTRAP[0]).toContain('/webtransport/');
    // survives on HTTPS origins (unlike the plain-ws fallback); pin
    // WT-present caps — the 2-arg default (real globals) is WT-less
    // under Node and drops the WT addr (see usableBootstrap matrix).
    expect(usableBootstrap(DEFAULT_BOOTSTRAP, 'https:', { webTransport: true, rtcPeerConnection: true })).toContain(DEFAULT_BOOTSTRAP[1]);
  });
  it('honours the same WSS addr when it arrives via an authoritative list', () => {
    expect(parseBootstrapJson({ bootstrap: [WSS] })).toEqual([WSS]);
    expect(parseBootstrapJson({ kuboMultiaddrs: [WSS] })).toEqual([WSS]);
  });
  it('drops plain QUIC / raw TCP / destination-less addrs (BUG-23 undialable class)', () => {
    expect(parseBootstrapJson({ kuboMultiaddrs: [
      '/ip4/143.47.53.175/udp/4001/quic-v1/p2p/12D3KooW',
      '/ip4/143.47.53.175/tcp/4001/p2p/12D3KooW',
      '/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiX', // no /p2p/<id>
    ] })).toEqual([]);
  });
  it('isBrowserDialableBootstrapAddr: browser transports yes, swarm-only no', () => {
    const yes = [WT, WRD, WSS,
      '/ip6/2603::1/tcp/4002/ws/p2p/12D3KooW',
      '/ip4/143.47.53.175/tcp/4002/ws/p2p/12D3KooW'];
    for (const a of yes) expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
    const no = ['/ip6/2603::1/tcp/4001/p2p/12D3KooW',
      '/ip4/143.47.53.175/udp/4001/quic-v1/p2p/12D3KooW',
      '/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiX',
      '/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiX/p2p/',
      'not-an-addr', '', 42, null];
    for (const a of no) expect(isBrowserDialableBootstrapAddr(a), String(a)).toBe(false);
  });
  // BUG-23 (live-probed #29953650) + QUICK CHECKS 2026-12-15 ~23:45 CET:
  // the IPv4-WT death is Kubo-host-specific (OCI has no IPv4 ingress
  // on Kubo udp/4001) — the drop is scoped to that exact host+port.
  // Kubo's udp/4101 primary addr is the SAME host on
  // udp/4101 with a certhash pin and MUST be admitted (the old blanket
  // ip4+webtransport prefix rule silently dropped it). ip4 ws/wss/
  // webrtc-direct stay admitted; ip4 WT without a certhash pin drops
  // (a browser WT dial cannot validate an unpinned cert); the Caddy
  // TLS-locked forms /ip4|/ip6/<addr>/tcp/443/tls/ws pass too.
  it('drops only Kubo dead ip4 WT (host+4001), admits relay ip4 WT + ip4/ip6 tls/ws (BUG-23 scoped)', () => {
    const WT4 = '/ip4/143.47.53.175/udp/4001/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const WS4 = '/ip4/143.47.53.175/tcp/4002/ws/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const WRD4 = '/ip4/143.47.53.175/udp/4001/webrtc-direct/certhash/uEiBR29lUhoJiwZXdl0hza1epM_QGRItm7uRlTx2T6wjMxg/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const RELAY_WT4 = '/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiRelayCertHashGoesHere000000000000000000000/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const TLS_WS4 = '/ip4/143.47.53.175/tcp/443/tls/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const TLS_WS6 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/ws/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    const WT4_NO_HASH = '/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
    // live :8451 dashboard shape (2026-12-15): Kubo ip4 WT dropped, ip6 kept
    expect(parseBootstrapJson({ kuboMultiaddrs: [WT4, WT6()] })).toEqual([WT6()]);
    expect(parseBootstrapJson({ kuboMultiaddrs: [WT4] })).toEqual([]);
    expect(isBrowserDialableBootstrapAddr(WT4)).toBe(false);
    // Kubo 4101 primary (same host, udp/4101 + certhash): admitted
    expect(isBrowserDialableBootstrapAddr(RELAY_WT4)).toBe(true);
    expect(parseBootstrapJson({ bootstrap: [WT4, RELAY_WT4] })).toEqual([RELAY_WT4]);
    // ip4 WT with NO certhash pin: dropped (cannot validate in browser)
    expect(isBrowserDialableBootstrapAddr(WT4_NO_HASH)).toBe(false);
    // Caddy shortlived-cert TLS lock: both IP forms of /tcp/443/tls/ws
    expect(isBrowserDialableBootstrapAddr(TLS_WS4)).toBe(true);
    expect(isBrowserDialableBootstrapAddr(TLS_WS6)).toBe(true);
    expect(parseBootstrapJson({ bootstrap: [TLS_WS4, TLS_WS6] })).toEqual([TLS_WS4, TLS_WS6]);
    // untouched neighbours: ip4 ws (loopback/lan fallback), ip4 webrtc-direct
    expect(isBrowserDialableBootstrapAddr(WS4)).toBe(true);
    expect(isBrowserDialableBootstrapAddr(WRD4)).toBe(true);
    expect(parseBootstrapJson({ bootstrap: [WS4, WT4] })).toEqual([WS4]);
    function WT6() { return '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ'; }
  });
  it('parses docs/deploy format (bootstrap[]) and dedupes', () => {
    expect(parseBootstrapJson({ bootstrap: [WT, WT] })).toEqual([WT]);
  });
  it('ignores garbage / non-dialable addrs', () => {
    expect(parseBootstrapJson(null)).toEqual([]);
    expect(parseBootstrapJson('x')).toEqual([]);
    expect(parseBootstrapJson({ kuboMultiaddrs: ['not-an-addr', 42] })).toEqual([]);
  });
});

// QA BUG-13 (gate-blocking): bootstrap.json was absent from the CID, so
// every gateway peer logged 404+400 console errors and failed the strict
// zero-console E2E gate. It now ships in public/ (vite copies it into
// dist/ → the pin) and must mirror DEFAULT_BOOTSTRAP exactly, or the
// dynamic path silently diverges from the hardcoded fallback.
describe('public/bootstrap.json (BUG-13: shipped discovery file)', () => {
  const shipped = JSON.parse(readFileSync(resolve(process.cwd(), 'public/bootstrap.json'), 'utf8')) as { bootstrap?: string[] };
  it('mirrors DEFAULT_BOOTSTRAP exactly (no drift)', () => {
    expect(shipped.bootstrap).toEqual(DEFAULT_BOOTSTRAP);
  });
  it('parses through the same path the client uses, https-usable addrs survive', () => {
    const parsed = parseBootstrapJson(shipped);
    expect(parsed).toEqual(DEFAULT_BOOTSTRAP);
    const usable = usableBootstrap(parsed, 'https:', { webTransport: true, rtcPeerConnection: true });
    expect(usable.some((m) => m.includes('/webtransport/'))).toBe(true);
    expect(usable.some((m) => m.includes('/tcp/4002/ws/p2p/'))).toBe(false); // insecure plain-ws fallback dropped on https; /tls/ws relay legs stay
  });
});

// QA BUG-21 (@b425b33): docs/deploy/bootstrap.json had DRIFTED from the
// other two sources. All three now carry [WebTransport, :8453 WSS,
// ws-fallback] (:8453 restored #29953651 — live-probed working; an
// earlier removal rested on plain-GET 404s, which are normal for WS
// endpoints). This guard keeps all three sources byte-equal on the
// addr list so they can never drift again.
describe('docs/deploy/bootstrap.json (BUG-21: third source, no drift)', () => {
  const shipped = JSON.parse(readFileSync(resolve(process.cwd(), 'docs/deploy/bootstrap.json'), 'utf8')) as { bootstrap?: string[]; kuboPeerId?: string };
  it('mirrors DEFAULT_BOOTSTRAP exactly (no drift)', () => {
    expect(shipped.bootstrap).toEqual(DEFAULT_BOOTSTRAP);
  });
  it('parses through the same path the client uses', () => {
    expect(parseBootstrapJson(shipped)).toEqual(DEFAULT_BOOTSTRAP);
  });
  it('kuboPeerId matches every Kubo/SKYLOFT addr incl. the udp/4101+:443 six (publics are dnsaddr fleet forms, #29953750)', () => {
    expect(shipped.kuboPeerId).toBeTruthy();
    for (const ma of DEFAULT_BOOTSTRAP.filter((a) => !isPublicBootstrapAddr(a))) expect(ma.endsWith(`/p2p/${shipped.kuboPeerId}`)).toBe(true);
    expect(DEFAULT_BOOTSTRAP.slice(3, 9)).toEqual(KUBO4101_ADDRS);
    for (const ma of DEFAULT_BOOTSTRAP.filter((a) => isPublicBootstrapAddr(a))) expect(ma).toMatch(/^\/dnsaddr\/[^/]+\.bootstrap\.libp2p\.io\/p2p\/[^/]+$/);
  });
});

// QA BUG-12 (live-proven #29953635): the direct-WebRTC upgrade dial
// addr must put /p2p-circuit BEFORE the relay's trailing /p2p/<id>.
// The old append (`${ma}/p2p-circuit/...`) dropped the relay PeerID
// where circuitRelayTransport requires it and every upgrade dial
// failed instantly; a node-level probe with the correct shape dials
// a direct /webrtc DataChannel in seconds.
describe('circuitUpgradeAddr (BUG-12: relay + destination PeerIDs)', () => {
  const RELAY_ID = '12D3KooWRelayPeerIdExample00000000000000000000000';
  const PEER = '12D3KooWPlayerPeerIdExample0000000000000000000000';
  it('inserts /p2p-circuit/webrtc before the trailing relay PeerID', () => {
    const base = `/ip4/127.0.0.1/tcp/14001/ws/p2p/${RELAY_ID}`;
    expect(circuitUpgradeAddr(base, PEER)).toBe(`${base}/p2p-circuit/webrtc/p2p/${PEER}`);
  });
  it('works for webtransport-style bootstrap addrs (trailing /p2p/<id>)', () => {
    const base = `/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiX/p2p/${RELAY_ID}`;
    const out = circuitUpgradeAddr(base, PEER);
    expect(out).toBe(`${base}/p2p-circuit/webrtc/p2p/${PEER}`);
    // both PeerIDs present, in order
    expect(out!.indexOf(RELAY_ID)).toBeLessThan(out!.indexOf('/p2p-circuit'));
  });
  it('appends the relay PeerID when the base lacks a trailing one', () => {
    const base = `/ip4/127.0.0.1/tcp/14001/ws/p2p/${RELAY_ID}/extra`;
    expect(circuitUpgradeAddr(base, PEER)).toBe(`${base}/p2p/${RELAY_ID}/p2p-circuit/webrtc/p2p/${PEER}`);
  });
  it('returns null when no relay PeerID exists anywhere in the base', () => {
    expect(circuitUpgradeAddr('/ip4/127.0.0.1/tcp/14001/ws', PEER)).toBeNull();
  });
});

// BUG-12 (#29953638, live-diag proven): peerstore addrs include the
// peer's reservation ADVERTISEMENTS (`…/p2p-circuit/p2p/<peer>`, bare
// `…/p2p-circuit/webrtc`) — dialling those targets the relay itself
// and burns the timeout. Only complete destination addrs dial.
describe('isDirectUpgradeAddr (BUG-12: destination-suffix filter)', () => {
  const RELAY_ID = '12D3KooWRelayPeerIdExample00000000000000000000000';
  // real (valid base58) ids — canonicalisation parses them
  const PEER = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const viaRelay = `/ip4/127.0.0.1/tcp/44101/ws/p2p/${RELAY_ID}/p2p-circuit/webrtc/p2p/${PEER}`;
  const RTC_FULL = { webTransport: true, rtcPeerConnection: true };
  it('accepts the complete circuit+webrtc destination form', () => {
    expect(isDirectUpgradeAddr(viaRelay, PEER, RTC_FULL)).toBe(true);
  });
  it('accepts a plain webrtc destination addr', () => {
    expect(isDirectUpgradeAddr(`/webrtc/p2p/${PEER}`, PEER, RTC_FULL)).toBe(true);
  });
  it('accepts a CID-form destination suffix (canonicalised both sides)', () => {
    const cidForm = CID.createV1(0x72, peerIdFromString(PEER).toMultihash()).toString();
    expect(isDirectUpgradeAddr(`/webrtc/p2p/${cidForm}`, PEER, RTC_FULL)).toBe(true);
    expect(isDirectUpgradeAddr(viaRelay, cidForm, RTC_FULL)).toBe(true);
  });
  it('rejects the reservation advertisement (no /webrtc)', () => {
    expect(isDirectUpgradeAddr(`/ip4/127.0.0.1/tcp/44101/ws/p2p/${RELAY_ID}/p2p-circuit/p2p/${PEER}`, PEER)).toBe(false);
  });
  it('rejects the bare circuit-webrtc advertisement (no destination)', () => {
    expect(isDirectUpgradeAddr(`/ip4/127.0.0.1/tcp/44101/ws/p2p/${RELAY_ID}/p2p-circuit/webrtc`, PEER)).toBe(false);
  });
  it('rejects addrs for a different peer and non-webrtc addrs', () => {
    expect(isDirectUpgradeAddr(viaRelay, RELAY_ID)).toBe(false);
    expect(isDirectUpgradeAddr(`/ip4/127.0.0.1/tcp/4001/ws/p2p/${PEER}`, PEER)).toBe(false);
    expect(isDirectUpgradeAddr('/ip4/127.0.0.1/tcp/4001/ws', PEER)).toBe(false);
  });
  // #29953669 (Safari residual): a WT-capable peer advertises its
  // reservation in WT-underlay form; a WT-less browser dialling it
  // burns a 75s slot per addr. The upgrade-target filter must drop
  // circuit addrs whose underlay this browser cannot dial, exactly
  // like the listen builder — while ws/wss-underlay and bare
  // `/webrtc` targets stay admitted on every browser.
  it('Safari-class (no WebTransport): WT-underlay circuit upgrade rejected; wss + bare webrtc kept', () => {
    const NO_WT = { webTransport: false, rtcPeerConnection: true };
    const FULL = { webTransport: true, rtcPeerConnection: true };
    const wtCircuit = `/ip6/2603:c027:8700:c37e::1/udp/4001/quic-v1/webtransport/certhash/uEiX/p2p/${RELAY_ID}/p2p-circuit/webrtc/p2p/${PEER}`;
    const wssCircuit = `/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/${RELAY_ID}/p2p-circuit/webrtc/p2p/${PEER}`;
    expect(isDirectUpgradeAddr(wtCircuit, PEER, NO_WT)).toBe(false);
    expect(isDirectUpgradeAddr(wtCircuit, PEER, FULL)).toBe(false); // #29953673: WT-underlay circuit dials NEVER admitted (browser WT dialFilter claims 0 addrs)
    expect(isDirectUpgradeAddr(wssCircuit, PEER, NO_WT)).toBe(true);
    expect(isDirectUpgradeAddr(`/webrtc/p2p/${PEER}`, PEER, NO_WT)).toBe(true);
    // Omitted caps read real globals (Node/vitest = WT-absent).
    expect(isDirectUpgradeAddr(wtCircuit, PEER)).toBe(false);
  });
  // #29953678 (Safari residual): the underlay gate covered only
  // `/p2p-circuit` addrs, so a NON-circuit WT-underlay `/webrtc` form
  // (a WT peer's direct-addr advertisement) still became an upgrade
  // target on WT-less browsers — the gater denied it downstream but
  // the doomed dial churned the error pill every attempt. Same for
  // webrtc-direct-underlay forms on RTC-less browsers.
  it('Safari-class: non-circuit WT/RTCDIRECT-underlay webrtc forms rejected; bare/ws kept', () => {
    const NO_WT = { webTransport: false, rtcPeerConnection: true };
    const FULL = { webTransport: true, rtcPeerConnection: true };
    const NO_RTC = { webTransport: true, rtcPeerConnection: false };
    const wtDirect = `/ip6/2603:c027:8700:c37e::1/udp/4001/quic-v1/webtransport/certhash/uEiX/p2p/${RELAY_ID}/webrtc/p2p/${PEER}`;
    const rtcDirect = `/ip6/2603:c027:8700:c37e::1/udp/4001/webrtc-direct/certhash/uEiX/p2p/${RELAY_ID}/webrtc/p2p/${PEER}`;
    expect(isDirectUpgradeAddr(wtDirect, PEER, NO_WT)).toBe(false);
    expect(isDirectUpgradeAddr(wtDirect, PEER, FULL)).toBe(false); // WT-underlay excluded unconditionally (#29953673)
    expect(isDirectUpgradeAddr(rtcDirect, PEER, NO_RTC)).toBe(false);
    expect(isDirectUpgradeAddr(rtcDirect, PEER, FULL)).toBe(false); // webrtc-direct-underlay excluded unconditionally
    expect(isDirectUpgradeAddr(`/webrtc/p2p/${PEER}`, PEER, NO_WT)).toBe(true);
    expect(isDirectUpgradeAddr(`/ip4/127.0.0.1/tcp/44101/ws/p2p/${RELAY_ID}/webrtc/p2p/${PEER}`, PEER, NO_WT)).toBe(true);
  });
  // #29953683 (Safari-chain completion): EVERY webrtc form presupposes
  // an RTCPeerConnection — on an RTC-less browser the webRTC transport
  // is not even registered (#29953682), so no form may become an
  // upgrade dial target (the trigger gate `canDialWebRtcUpgrade`
  // stops the dial entirely; this is the peerstore-leg twin).
  it('RTC-less: every webrtc form rejected (no webRTC transport registered)', () => {
    const NO_RTC = { webTransport: true, rtcPeerConnection: false };
    const NO_BOTH = { webTransport: false, rtcPeerConnection: false };
    expect(isDirectUpgradeAddr(`/webrtc/p2p/${PEER}`, PEER, NO_RTC)).toBe(false);
    expect(isDirectUpgradeAddr(viaRelay, PEER, NO_RTC)).toBe(false);
    expect(isDirectUpgradeAddr(`/webrtc/p2p/${PEER}`, PEER, NO_BOTH)).toBe(false);
    expect(isDirectUpgradeAddr(viaRelay, PEER, NO_BOTH)).toBe(false);
    // RTC-present (incl. Safari-class WT-less) keeps both forms exactly.
    expect(isDirectUpgradeAddr(`/webrtc/p2p/${PEER}`, PEER, { webTransport: false, rtcPeerConnection: true })).toBe(true);
    expect(isDirectUpgradeAddr(viaRelay, PEER, { webTransport: false, rtcPeerConnection: true })).toBe(true);
    // Omitted caps read real globals (Node/vitest = RTC-absent).
    expect(isDirectUpgradeAddr(`/webrtc/p2p/${PEER}`, PEER)).toBe(false);
  });
});

describe('isUnsupportedListenError (#29953669 start-failure fallback predicate)', () => {
  it('matches by name or message; rejects everything else', () => {
    const named = new Error('nope');
    named.name = 'UnsupportedListenAddressesError';
    expect(isUnsupportedListenError(named)).toBe(true);
    expect(isUnsupportedListenError(new Error('Some configured addresses failed… UnsupportedListenAddressesError: [/p2p-circuit]'))).toBe(true);
    expect(isUnsupportedListenError(new Error('bootstrap dial failed: signal timed out'))).toBe(false);
    expect(isUnsupportedListenError(new TypeError('x is not a function'))).toBe(false);
    expect(isUnsupportedListenError('UnsupportedListenAddressesError')).toBe(false);
    expect(isUnsupportedListenError(null)).toBe(false);
    expect(isUnsupportedListenError(undefined)).toBe(false);
  });
  // QA BUG-35 probe (#29953674): one startup line classifies a dead
  // GAP-1 reservation in a single run — specific WSS circuit present +
  // dialOnly=no ⇒ host-no-hop; dialOnly=yes ⇒ client rebuild dropped
  // the specific listens; wssCircuit=no ⇒ listen builder regressed.
  it('startDiagnosticsLine pins the BUG-35 classification (specific/wss/bare/dialOnly)', () => {
    const httpsWss = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ/p2p-circuit';
    const line = startDiagnosticsLine(nodeListenAddrs([httpsWss.replace('/p2p-circuit', '')], 'https:', { webTransport: false, rtcPeerConnection: true }), false);
    expect(line).toContain('[netClient] start listens=3 bareCircuit=1 specificCircuit=1 wssCircuit=yes dialOnly=no');
    expect(line).toContain(httpsWss);
    expect(startDiagnosticsLine(['/webrtc'], true)).toContain('listens=1 bareCircuit=0 specificCircuit=0 wssCircuit=no dialOnly=yes');
    expect(startDiagnosticsLine([], false)).toContain('listens=0 bareCircuit=0 specificCircuit=0 wssCircuit=no dialOnly=no');
    const wt = startDiagnosticsLine(['/webrtc', '/p2p-circuit', '/ip4/1.2.3.4/udp/4001/quic-v1/webtransport/certhash/x/p2p/QmRelay/p2p-circuit'], false);
    expect(wt).toContain('specificCircuit=1 wssCircuit=no');
  });
  // BUG-35 (#29953675): the upgrade-wait bail must CLASSIFY hop=no
  // (host: prod Kubo AutoNAT-Private, no /hop — a retry can only
  // poison the relay in circuit-relay-v2's cuckoo filter) vs
  // hop=yes/unknown (retry live). Pure predicates + source guard
  // (negative control: stashing the product fails exactly these).
  it('relayAdvertisesHop/upgradeWaitLine pin the BUG-35 classification', () => {
    expect(RELAY_HOP_PROTOCOL).toBe('/libp2p/circuit/relay/0.2.0/hop');
    expect(relayAdvertisesHop(['/libp2p/circuit/relay/0.2.0/stop', RELAY_HOP_PROTOCOL])).toBe(true);
    expect(relayAdvertisesHop(['/libp2p/circuit/relay/0.2.0/stop'])).toBe(false);
    expect(relayAdvertisesHop(undefined)).toBe(false);
    expect(relayAdvertisesHop([])).toBe(false);
    expect(upgradeWaitLine(true, false)).toContain('hop=no');
    expect(upgradeWaitLine(true, true)).toContain('hop=yes');
    expect(upgradeWaitLine(true, true)).not.toContain('hop=no');
    expect(upgradeWaitLine(false, false)).toContain('hop=unknown');
    expect(upgradeWaitLine(false, false)).toContain('upgrade waiting for relay reservation');
  });
  it('hopEvidenceFromProtocols: empty/undefined = unknown (identify not landed), non-empty no-hop = no, hop = yes (#29953679)', () => {
    expect(hopEvidenceFromProtocols(undefined)).toBe('unknown');
    expect(hopEvidenceFromProtocols([])).toBe('unknown');
    expect(hopEvidenceFromProtocols(['/libp2p/circuit/relay/0.2.0/stop'])).toBe('no');
    expect(hopEvidenceFromProtocols(['/libp2p/circuit/relay/0.2.0/stop', RELAY_HOP_PROTOCOL])).toBe('yes');
    expect(hopEvidenceFromProtocols([RELAY_HOP_PROTOCOL])).toBe('yes');
  });
  it('claimDeferredLateStart: exactly-once per relay, independent across relays (#29953680)', () => {
    const claimed = new Set<string>();
    expect(claimDeferredLateStart(claimed, 'relay-a')).toBe(true);
    expect(claimDeferredLateStart(claimed, 'relay-a')).toBe(false); // repeat peer:update must not re-listen (no dedupe upstream)
    expect(claimDeferredLateStart(claimed, 'relay-b')).toBe(true);
    expect(claimDeferredLateStart(claimed, '')).toBe(true); // empty key claims like any other — callers gate on bootstrapPeerIds first
  });
  it('deferredLateStartLine names the late-started specific addrs (#29953680)', () => {
    const line = deferredLateStartLine(['/dns4/relay.example/tcp/8453/wss/p2p/RELAY/p2p-circuit']);
    expect(line).toContain('specific circuit listens late-started after hop proven:');
    expect(line).toContain('/p2p/RELAY/p2p-circuit');
  });
  it('deferredListenLine names the evidence once per relay (#29953679)', () => {
    expect(deferredListenLine('yes')).toContain('specific circuit listens deferred until relay identify: yes');
    expect(deferredListenLine('no')).toContain('specific circuit listens deferred until relay identify: no');
  });
  it('startupListenAddrs: bare legs only at boot on every origin/caps — specifics deferred, never at startup (#29953679)', () => {
    const RELAY_ID = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const WSS = `/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/${RELAY_ID}`;
    const WT_DEFAULT = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/p2p/' + RELAY_ID;
    const FULL = { webTransport: true, rtcPeerConnection: true };
    const NO_WT = { webTransport: false, rtcPeerConnection: true };
    expect(startupListenAddrs(DEFAULT_BOOTSTRAP, 'https:', NO_WT)).toEqual(['/webrtc', '/p2p-circuit']);
    expect(startupListenAddrs(DEFAULT_BOOTSTRAP, 'https:', FULL)).toEqual(['/webrtc', '/p2p-circuit']);
    expect(startupListenAddrs([WSS, WT_DEFAULT], undefined, FULL)).toEqual(['/webrtc', '/p2p-circuit']);
    expect(startupListenAddrs([], 'http:', NO_WT)).toEqual(['/webrtc', '/p2p-circuit']);
  });
  // #29953682: the PRIMARY boot set is RTC-gated too — an RTC-less
  // browser must never be handed a stillborn `/webrtc` listen (the
  // gate previously existed only on the dial-only RETRY path). The
  // bare `/p2p-circuit` discovery leg stays unconditional.
  it('startupListenAddrs: RTC-absent → bare /p2p-circuit only, never a stillborn /webrtc (#29953682)', () => {
    const NO_RTC = { webTransport: true, rtcPeerConnection: false };
    const NO_BOTH = { webTransport: false, rtcPeerConnection: false };
    expect(startupListenAddrs(DEFAULT_BOOTSTRAP, 'https:', NO_RTC)).toEqual(['/p2p-circuit']);
    expect(startupListenAddrs(DEFAULT_BOOTSTRAP, 'https:', NO_BOTH)).toEqual(['/p2p-circuit']); // Safari-class × RTC-less
    expect(startupListenAddrs([], undefined, NO_BOTH)).toEqual(['/p2p-circuit']);
    // omitted caps = real globals (Node is RTC-less) → same floor
    expect(startupListenAddrs(DEFAULT_BOOTSTRAP, 'https:')).toEqual(['/p2p-circuit']);
  });
  it('startupListenAddrs deferral: the deferred specifics remain circuitListenAddrs (unchanged matrix)', () => {
    const RELAY_ID = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const WSS = `/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/${RELAY_ID}`;
    const FULL = { webTransport: true, rtcPeerConnection: true };
    expect(circuitListenAddrs([WSS], 'https:', FULL)).toEqual([`${WSS}/p2p-circuit`]);
  });
  it('source guard: upgrade-wait bail reads relay identify protocols (hop classify, fail-open)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('hopEvidenceFromProtocols([...(peer.protocols');
    expect(src).toContain('peerStore.get(parsedRelay)');
    expect(src).toContain('.catch(() => logWait(false, false))');
  });
  it('source guard: specific listens deferred until identify (peer:update -> transportManager.listen, once per relay)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('listen: startupListenAddrs(bootstrapList, pageProtocol, browserCaps),');
    // #29953680: evidence comes from peer:identify (full merged set) —
    // peer:update carries the [/ipfs/id/1.0.0] stream-open record first.
    expect(src).toContain("node.addEventListener('peer:identify'");
    expect(src).not.toContain("node.addEventListener('peer:update', (evt) => {");
    expect(src).toContain('hopEvidenceFromProtocols(protocols)');
    expect(src).toContain('deferredListenLine(evidence)');
    expect(src).toContain('transportManager.listen');
    // #29953680: the late-start attempt is claimed exactly-once and logged
    // with its addrs before the call (NO_FATAL listen() resolves silently).
    expect(src).toContain('claimDeferredLateStart(deferredStarted, relayIdStr)');
    expect(src).toContain('console.info(deferredLateStartLine(specifics))');
    // #29953680: read-back after subscribing — a fast relay's identify can
    // land before the listener registers and never re-fire (peerstore
    // `updated` gate); without it the hop=yes late-start never fires.
    expect(src).toContain('for (const relayIdStr of bootstrapPeerIds)');
    expect(src).toContain('maybeStartDeferredListens(relayIdStr, [...(peer.protocols ?? [])])');
    expect(src).toContain('relayHopEvidence.set(relayIdStr, evidence)');
    expect(src).toContain('relayHopEvidence.get(relayId)');
  });
  it('source guard: BUG-35 start line fires on BOTH start paths (normal + dial-only)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src.match(/startDiagnosticsLine\(/g)?.length).toBeGreaterThanOrEqual(2); // def + 1 call site covering both paths via dialOnlyStart
    expect(src).toContain('dialOnlyStart ? ');
    expect(src).toContain('startupListenAddrs(bootstrapList, pageProtocol, browserCaps), dialOnlyStart');
  });
  it('source guard: start() retries exactly once, dial-only, on that error only', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('isUnsupportedListenError(e)');
    expect(src).toContain('retrying dial-only');
    // #29953681: the retry listen set is the pure capability-gated
    // builder (RTC-present → ['/webrtc'], RTC-absent → []), never a
    // hardcoded stillborn `/webrtc` on RTC-less browsers.
    expect(src).toContain('addresses: { listen: dialOnlyListenAddrs(browserCaps) }');
    expect(src).not.toContain("addresses: { listen: ['/webrtc'] }");
    expect(src).toContain('faultTolerance: FaultTolerance.NO_FATAL');
  });
  // #29953681: dialOnlyListenAddrs matrix — RTC-present keeps the bare
  // /webrtc leg; RTC-absent retries with ZERO listens (legal dial-only
  // under NO_FATAL; a /webrtc listen can never succeed without
  // RTCPeerConnection). Omitted caps = real globals (Node = RTC-less).
  it('dialOnlyListenAddrs: RTC present → [/webrtc], RTC absent → [] (https × WT present/absent)', () => {
    expect(dialOnlyListenAddrs({ webTransport: true, rtcPeerConnection: true })).toEqual(['/webrtc']);
    expect(dialOnlyListenAddrs({ webTransport: false, rtcPeerConnection: true })).toEqual(['/webrtc']); // Safari-class
    expect(dialOnlyListenAddrs({ webTransport: false, rtcPeerConnection: false })).toEqual([]);
    expect(dialOnlyListenAddrs({ webTransport: true, rtcPeerConnection: false })).toEqual([]);
    expect(dialOnlyListenAddrs()).toEqual([]); // Node has no RTCPeerConnection global
    // the start-diagnostics dialOnly branch reads the SAME builder, so
    // the trace names the listens actually started on both paths
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('dialOnlyStart ? dialOnlyListenAddrs(browserCaps) : startupListenAddrs(bootstrapList, pageProtocol, browserCaps)');
  });
  // #29953670: the node-start config itself must stay capability-gated —
  // listens built via circuitListenAddrs (never the raw bootstrap list),
  // transports via browserTransports, AND every upgrade-dial target leg
  // gated by isCircuitListenUnderlayDialable. A revert to FATAL_ALL
  // defaults or an ungated own-reservation target passes the pure
  // predicate tests above, so pin the wiring.
  it('source guard: node-start listens/transports and ALL upgrade legs are capability-gated (Safari nodes start dial-only-safe)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('listen: startupListenAddrs(bootstrapList, pageProtocol, browserCaps),');
    // The builder itself must never emit a WT-underlay circuit listen
    // on a WT-less browser — pinned behaviourally by the nodeListenAddrs
    // matrix below (https × WT absent) and by Safari-class E2E.
    expect(src).toContain('transports: browserTransports({');
    expect(src).toContain('}, browserCaps),');
    expect(src).toContain('transportManager: { faultTolerance: FaultTolerance.NO_FATAL }');
    // Exactly THREE upgrade-target gates (constructed bootstrap targets,
    // own-reservation targets, peerstore targets via isDirectUpgradeAddr)
    // — the own-reservation leg was the last ungated one.
    expect(src.match(/isCircuitListenUnderlayDialable\(ma, browserCaps\)/g)?.length).toBe(1);
    expect(src.match(/isCircuitListenUnderlayDialable\(s, browserCaps\)/g)?.length).toBe(1);
    expect(src.match(/isDirectUpgradeAddr\(s, peerIdStr, browserCaps\)/g)?.length).toBe(1);
    // And the WT-underlay circuit listen must never be emitted even when
    // WebTransport IS present against our pinned circuit-relay build?
    // No: decoder implements [/p2p/<id>, /p2p-circuit] exactMatch over
    // ANY prefix, so the gated builder keeps WT when capable (live
    // desktop path); the Safari leg (WT absent) drops it — pinned above.
    expect(circuitListenAddrs([DEFAULT_BOOTSTRAP[0]], 'https:', { webTransport: false, rtcPeerConnection: true })).toEqual([]);
  });
});

// BUG-12 (#29953638): the cooldown must be claimed SYNCHRONOUSLY — the
// old async stamp let every 12Hz `state` message queue a parallel
// dial batch before the first stamp landed.
describe('claimUpgradeAttempt (BUG-12: synchronous cooldown claim)', () => {
  it('first caller wins, repeats inside the cooldown lose, expiry wins again', () => {
    const attempts = new Map<string, number>();
    const t0 = 1_000_000;
    expect(claimUpgradeAttempt(attempts, 'peer-a', t0)).toBe(true);
    expect(claimUpgradeAttempt(attempts, 'peer-a', t0 + 100)).toBe(false);
    expect(claimUpgradeAttempt(attempts, 'peer-a', t0 + 7_900)).toBe(false);
    expect(claimUpgradeAttempt(attempts, 'peer-a', t0 + 8_000)).toBe(true);
  });
  it('stamps immediately (a second claim in the same tick loses)', () => {
    const attempts = new Map<string, number>();
    const t0 = 1_000_000;
    expect(claimUpgradeAttempt(attempts, 'peer-a', t0)).toBe(true);
    expect(attempts.get('peer-a')).toBe(t0);
    expect(claimUpgradeAttempt(attempts, 'peer-a', t0)).toBe(false);
  });
  it('tracks peers independently', () => {
    const attempts = new Map<string, number>();
    const t0 = 1_000_000;
    expect(claimUpgradeAttempt(attempts, 'peer-a', t0)).toBe(true);
    expect(claimUpgradeAttempt(attempts, 'peer-b', t0)).toBe(true);
  });
});

// BUG-12 (#29953644): a dial batch (up to 3 addrs × 45s) outlives
// the 8s cooldown, so a second batch could start mid-batch and
// the two parallel DCUtR handshakes reset each other's signaling
// streams (live trace: `The stream has been reset` on both peers).
describe('claimUpgradeSlot (BUG-12: single-flight dial batches)', () => {
  it('first claim wins, overlapping claims lose until released', () => {
    const inFlight = new Set<string>();
    expect(claimUpgradeSlot(inFlight, 'peer-a')).toBe(true);
    expect(claimUpgradeSlot(inFlight, 'peer-a')).toBe(false);
    inFlight.delete('peer-a'); // batch finally
    expect(claimUpgradeSlot(inFlight, 'peer-a')).toBe(true);
  });
  it('tracks peers independently', () => {
    const inFlight = new Set<string>();
    expect(claimUpgradeSlot(inFlight, 'peer-a')).toBe(true);
    expect(claimUpgradeSlot(inFlight, 'peer-b')).toBe(true);
    expect(inFlight.size).toBe(2);
  });
});

// BUG-12 (#29953638): DCUtR needs OUR live relay connection —
// splitAddr in @libp2p/webrtc re-dials the circuit portion when
// absent, which starved the handshake in the live diag.
// BUG-12 glare (#29953638): simultaneous initiation from both
// sides aborts handshakes (Remote sent GoAway in the live diag).
// Only the smaller canonical PeerId initiates; the larger side
// accepts and takes over initiating after the takeover window.
describe('nextBootstrapDialTargets (BUG-26: single-flight bootstrap dials)', () => {
  const A = '/ip4/127.0.0.1/tcp/14001/ws/p2p/12D3KooWRelay';
  const B = '/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiA/p2p/12D3KooWKubo';

  it('claims every not-in-flight addr once; overlapping rounds get nothing', () => {
    const inFlight = new Set<string>();
    expect(nextBootstrapDialTargets([A, B], inFlight)).toEqual([A, B]);
    expect([...inFlight]).toEqual([A, B]);
    // the old dialBootstrap fired a fresh round every 5s tick while
    // the previous round's 15s dials were still pending — those
    // rounds now claim zero targets until a dial settles+releases.
    expect(nextBootstrapDialTargets([A, B], inFlight)).toEqual([]);
  });

  it('released addrs are claimable again (post-settle retry round)', () => {
    const inFlight = new Set<string>();
    nextBootstrapDialTargets([A, B], inFlight);
    inFlight.delete(A); // A's dial settled (caller finally)
    expect(nextBootstrapDialTargets([A, B], inFlight)).toEqual([A]);
    expect(inFlight.has(A)).toBe(true);
    expect(inFlight.has(B)).toBe(true); // B still flying, untouched
  });

  it('skips empty entries and is a no-op on an empty list', () => {
    const inFlight = new Set<string>();
    expect(nextBootstrapDialTargets([], inFlight)).toEqual([]);
    expect(nextBootstrapDialTargets(['', A], inFlight)).toEqual([A]);
  });

  it('timeout budget gives one dial time to finish under load (was 15s)', () => {
    expect(BOOTSTRAP_DIAL_TIMEOUT_MS).toBeGreaterThan(15_000);
  });

  // #29953731 (dial leg): a signal-ignoring dial never settles, so the
  // slot release in dialBootstrap's `finally` never ran and the 5s
  // retry could never re-dial :8453 WSS (node CONNECTING forever, zero
  // errors). The dial now races a hard deadline: healthy dials pass
  // through, in-time rejections propagate unchanged, a hung dial
  // rejects named at the deadline so the finally releases the slot.
  it('withBootstrapDialDeadline: fast settle passes, reject propagates, hung dial bounds (#29953731)', async () => {
    await expect(withBootstrapDialDeadline(async () => 'conn', 1000)).resolves.toBe('conn');
    const err = new Error('all transports failed');
    await expect(withBootstrapDialDeadline(async () => { throw err; }, 1000)).rejects.toBe(err);
    const t0 = Date.now();
    await expect(withBootstrapDialDeadline(() => new Promise(() => undefined), 40))
      .rejects.toMatchObject({ name: 'BootstrapDialHardTimeoutError' });
    expect(Date.now() - t0).toBeLessThan(2000); // bounded, not stranded
    expect(BOOTSTRAP_HARD_DEADLINE_MS).toBeGreaterThanOrEqual(BOOTSTRAP_DIAL_TIMEOUT_MS);
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('await withBootstrapDialDeadline(() => node!.dial(');
    expect(src).toContain('bootstrap dial hard deadline exceeded after');
  });

  // #29953734 (upgrade-dial leg): the same slot-latch class
  // #29953731 closed for bootstrap, deliberately deferred there
  // ("wrapping would abandon a live handshake"). Re-examined:
  // the batch `finally` is the only `upgradeInFlight` release and
  // the per-leg 75s signal was its only bound — a signal-ignoring
  // leg latched the slot forever and claimUpgradeSlot refused
  // every later trigger, killing direct-WebRTC upgrade for that
  // peer with zero errors. The fix races each leg at 90s (75s
  // signal + 15s grace) so slow-but-alive handshakes are never
  // abandoned early; expiry surfaces through the existing
  // `webrtc upgrade dial failed` catch and the batch moves on.
  // Deliberately NOT the bootstrap helper (its 60s default sits
  // inside this leg's healthy 75s budget).
  it('withUpgradeDialDeadline: fast settle passes, reject propagates, hung leg bounds (#29953734)', async () => {
    await expect(withUpgradeDialDeadline(async () => 'conn', 1000)).resolves.toBe('conn');
    const err = new Error('Remote sent GoAway');
    await expect(withUpgradeDialDeadline(async () => { throw err; }, 1000)).rejects.toBe(err);
    const t0 = Date.now();
    await expect(withUpgradeDialDeadline(() => new Promise(() => undefined), 40))
      .rejects.toMatchObject({ name: 'UpgradeDialHardTimeoutError' });
    expect(Date.now() - t0).toBeLessThan(2000); // bounded, not stranded
    // Healthy-budget ordering: the hard race must sit beyond the
    // leg's own 75s signal (never abandon a live handshake the
    // receiver may still complete) and beyond the bootstrap dial
    // budget (why this is not withBootstrapDialDeadline's 60s).
    expect(UPGRADE_DIAL_HARD_DEADLINE_MS).toBeGreaterThan(75_000);
    expect(UPGRADE_DIAL_HARD_DEADLINE_MS).toBeGreaterThan(BOOTSTRAP_HARD_DEADLINE_MS);
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('await withUpgradeDialDeadline(() => node!.dial(');
    expect(src).toContain('webrtc upgrade dial hard deadline exceeded after');
    // The single-flight release stays the batch finally — the wrap
    // must not come with a parallel/unconditional slot delete.
    expect(src).toContain('upgradeInFlight.delete(peerIdStr);');
  });

  // #29953735 (peerstore leg): every peerStore.get raced at a 5s hard
  // deadline so a wedged datastore read degrades to the known peerstore-
  // miss path instead of latching state. The load-bearing site is the
  // upgrade batch: its dials hang behind `.finally(doDial)` — a hung get
  // never ran doDial (constructed circuitUpgradeAddr targets never
  // dialled) and latched upgradeInFlight forever. The hop-evidence bail
  // fallback and the deferred-listen read-back get the same race.
  it('withPeerStoreGetDeadline: fast settle passes, reject propagates, hung get bounds (#29953735)', async () => {
    await expect(withPeerStoreGetDeadline(async () => 'peer', 1000)).resolves.toBe('peer');
    const err = new Error('peer not found');
    await expect(withPeerStoreGetDeadline(async () => { throw err; }, 1000)).rejects.toBe(err);
    const t0 = Date.now();
    await expect(withPeerStoreGetDeadline(() => new Promise(() => undefined), 40))
      .rejects.toMatchObject({ name: 'PeerStoreGetTimeoutError' });
    expect(Date.now() - t0).toBeLessThan(2000); // bounded, not stranded
    expect(PEERSTORE_GET_HARD_DEADLINE_MS).toBeGreaterThan(0);
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    // All three get sites wired through the race; no raw peerStore.get left.
    expect(src.match(/withPeerStoreGetDeadline\(\(\) => node!\.peerStore\.get\(/g)?.length).toBe(3);
    expect(src).not.toContain('void node.peerStore.get(parsedRelay)');
    expect(src).not.toContain('? node.peerStore.get(parsedPeerId)');
    expect(src).toContain('peerStore.get hard deadline exceeded after');
    // The batch contract is untouched: doDial still runs via finally,
    // so a raced (rejected) get lands in the same .catch miss path.
    expect(src).toContain('.finally(doDial)');
  });

  // #29953744 (deferred-listen leg): the hop=yes late-start raced at a
  // 30s hard deadline so a wedged transportManager.listen leg cannot
  // strand the refreshPeers() that surfaces the reserved
  // /p2p-circuit addr. The exactly-once claim is already taken, so no
  // later identify update re-fires the refresh either — the trace
  // just goes silent (upgrade wait stuck) with zero errors.
  it('withDeferredListenDeadline: fast settle passes, reject propagates, hung listen bounds (#29953744)', async () => {
    await expect(withDeferredListenDeadline(async () => 'listened', 1000)).resolves.toBe('listened');
    const err = new Error('listen failed');
    await expect(withDeferredListenDeadline(async () => { throw err; }, 1000)).rejects.toBe(err);
    const t0 = Date.now();
    await expect(withDeferredListenDeadline(() => new Promise(() => undefined), 40))
      .rejects.toMatchObject({ name: 'DeferredListenTimeoutError' });
    expect(Date.now() - t0).toBeLessThan(2000); // bounded, not stranded
    expect(DEFERRED_LISTEN_HARD_DEADLINE_MS).toBeGreaterThan(0);
    expect(DEFERRED_LISTEN_HARD_DEADLINE_MS).toBeGreaterThanOrEqual(BOOTSTRAP_DIAL_TIMEOUT_MS); // never inside healthy dial budget band alone? 30s == per-addr budget
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src.match(/withDeferredListenDeadline\(\(\) => tm\.listen/g)?.length).toBe(1);
    expect(src).not.toContain('void tm.listen(specifics.map((a) => multiaddr(a)))');
    expect(src).toContain('deferred listen hard deadline exceeded after');
    expect(src).toContain('DeferredListenTimeoutError: transportManager.listen did not settle');
  });

  // #29953746 (publish leg): the LAST bare await in netClient --
  // publish() awaited pubsub.publish unbounded at ~12 Hz. A wedged
  // gossipsub publish leaked one never-settling promise per tick
  // (unbounded growth, silent dark player). Now raced at 5s: fast
  // settle passes, rejection degrades to undefined (caller already
  // catches), hung publish resolves undefined (dropped tick) with
  // late rejections swallowed, and the warn is throttled 1/30s.
  it('withPublishDeadline: fast settle passes, reject degrades, hung publish bounds + throttled warn (#29953746)', async () => {
    await expect(withPublishDeadline(async () => 'sent', 1000)).resolves.toBe('sent');
    const err = new Error('topic has no peers yet');
    await expect(withPublishDeadline(async () => { throw err; }, 1000)).resolves.toBeUndefined();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const t0 = Date.now();
      await expect(withPublishDeadline(() => new Promise(() => undefined), 40)).resolves.toBeUndefined();
      expect(Date.now() - t0).toBeLessThan(2000); // bounded, not stranded
      // Throttle: a second hung publish inside 30s must NOT warn again.
      const warnsAfterFirst = warnSpy.mock.calls.filter((c) => String(c[0]).includes('publish hard deadline')).length;
      await withPublishDeadline(() => new Promise(() => undefined), 40);
      const warnsAfterSecond = warnSpy.mock.calls.filter((c) => String(c[0]).includes('publish hard deadline')).length;
      // First call in this test process may have been throttled by a
      // prior warn only if some other test fired it -- none does, so
      // exactly one warn across the two hung publishes.
      expect(warnsAfterFirst).toBeLessThanOrEqual(1);
      expect(warnsAfterSecond).toBe(warnsAfterFirst);
    } finally { warnSpy.mockRestore(); }
    expect(PUBLISH_HARD_DEADLINE_MS).toBeGreaterThan(0);
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('await withPublishDeadline(async () => { await pubsub.publish(targetTopic, encodeMessageBinary(msg)); })'); // #29953770: routed topic (plain default, shard for state+oracle)
    expect(src).not.toContain('await pubsub?.publish?.(topic, encodeMessage(msg));');
    expect(src).toContain('publish hard deadline exceeded after');
  });

  // QA BUG-26 (#29953648): the per-address signal is the real cap.
  // DialQueue wraps each address in AbortSignal.timeout(
  // addressDialTimeout) (upstream default 6s) merged with our
  // outer 30s signal — a 6s-killed address surfaces as
  // `signal timed out` while the outer signal is still live.
  // Repro (load 3): both peers connecting:0, bootstrap dials
  // timing out at 30s while a node probe dials in 152ms.
  it('per-address dial timeout covers the outer dial budget (upstream default 6s starves the WS handshake)', () => {
    expect(ADDRESS_DIAL_TIMEOUT_MS).toBeGreaterThan(6_000);
    expect(ADDRESS_DIAL_TIMEOUT_MS).toBeGreaterThanOrEqual(BOOTSTRAP_DIAL_TIMEOUT_MS);
  });
});

describe('shouldInitiateUpgrade (BUG-12: glare tie-break)', () => {
  const A = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const B = '12D3KooWGSzc4bHy3ugnJ5CGjTyAyaNxt1Tk1UG4PSHRKK18uyRi';
  it('exactly one side initiates (smaller canonical id)', () => {
    expect(shouldInitiateUpgrade(A, B)).toBe(A < B);
    expect(shouldInitiateUpgrade(B, A)).toBe(B < A);
    expect(shouldInitiateUpgrade(A, B)).not.toBe(shouldInitiateUpgrade(B, A));
  });
  it('waiter takeover flips the larger side to initiating', () => {
    const larger = A < B ? B : A;
    const smallerPeer = A < B ? A : B;
    expect(shouldInitiateUpgrade(larger, smallerPeer)).toBe(false);
    expect(shouldInitiateUpgrade(larger, smallerPeer, true)).toBe(true);
  });
  it('self / garbage ids never initiate', () => {
    expect(shouldInitiateUpgrade(A, A)).toBe(false);
    expect(shouldInitiateUpgrade(A, '')).toBe(false);
    expect(shouldInitiateUpgrade('', B)).toBe(false);
  });
});

// GAP-1/BUG-31 (#29953656): bare '/p2p-circuit' listen only starts
// DHT random-walk relay discovery — without peer routing it finds
// 0 relays forever, so prod-Kubo peers never held a reservation and
// every direct-WebRTC upgrade bailed at the canAttemptUpgrade gate
// (zero '[netClient] upgrade dial' lines, QA BUG-31). The fix is
// specific listen addrs '<relay>/p2p/<id>/p2p-circuit' (direct
// reservation, probe-proven vs local relay + real Kubo :8453).
describe('circuitListenAddrs (GAP-1/BUG-31: specific relay reservations)', () => {
  const RELAY_ID = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const WSS = `/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/${RELAY_ID}`;
  const WT6 = `/ip6/2603:c027:8700:c37e::1/udp/4001/quic-v1/webtransport/certhash/uEiX/p2p/${RELAY_ID}`;
  // DEFAULT_BOOTSTRAP shape (WT first, :8453 WSS second) — the exact
  // list a Safari-class browser (no WebTransport global) boots with.
  const WT_DEFAULT = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/p2p/' + RELAY_ID;
  // Explicit capability sets (the builder's 3rd arg) — WT-present vs
  // Safari-class WT-absent. Omitting the arg reads real globals
  // (Node: neither — the two-arg calls below pin WT-present here via
  // the historical expectations, so pass caps explicitly everywhere
  // the WT addr is asserted).
  const FULL = { webTransport: true, rtcPeerConnection: true };
  const NO_WT = { webTransport: false, rtcPeerConnection: true };
  const NO_RTC = { webTransport: true, rtcPeerConnection: false };
  const BARE = { webTransport: false, rtcPeerConnection: false };
  it('appends /p2p-circuit to browser-dialable bootstrap relays (trailing /p2p/<id>)', () => {
    expect(circuitListenAddrs([WSS], 'https:', FULL)).toEqual([`${WSS}/p2p-circuit`]);
    expect(circuitListenAddrs([WT6], 'https:', FULL)).toEqual([]); // #29953673: WT-underlay never a browser circuit listen
    expect(circuitListenAddrs(['/ip4/127.0.0.1/tcp/14001/ws/p2p/' + RELAY_ID], 'http:', FULL)).toEqual([`/ip4/127.0.0.1/tcp/14001/ws/p2p/${RELAY_ID}/p2p-circuit`]);
  });
  // #29956390: the Caddy relay leg reserves over /tls/ws on https
  // (both IP forms) — it must emit a specific circuit listen like
  // the :8453 WSS leg, or the relay never takes a reservation.
  it('emits /p2p-circuit reservations for /ip4 + /ip6 /tcp/443/tls/ws on https (#29956390)', () => {
    const TLS_WS4 = `/ip4/143.47.53.175/tcp/443/tls/ws/p2p/${RELAY_ID}`;
    const TLS_WS6 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/ws/p2p/${RELAY_ID}`;
    expect(circuitListenAddrs([TLS_WS4], 'https:', FULL)).toEqual([`${TLS_WS4}/p2p-circuit`]);
    expect(circuitListenAddrs([TLS_WS6], 'https:', NO_WT)).toEqual([`${TLS_WS6}/p2p-circuit`]);
    expect(isCircuitListenUnderlayDialable(TLS_WS4, BARE)).toBe(true);
    expect(isCircuitListenUnderlayDialable(TLS_WS6, BARE)).toBe(true);
  });
  // #29956391 (QUICK CHECK #1 downstream audit): the relay's WT
  // primaries (udp/4101, both families) are DIAL-ONLY legs — by
  // design (#29953673) they never emit a WT-underlay circuit
  // listen (browser listenFilter=[]), so the reservation rides
  // the /tls/ws + :8453 WSS specifics and bare /p2p-circuit. Pin
  // both halves so a future edit cannot silently re-admit the
  // WT-underlay listen OR drop the dial admission.
  it('relay WT@4101 underlays never emit circuit listens; /tls/ws specifics carry the reservation (#29956391)', () => {
    const RELAY_WT4 = `/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash/p2p/${RELAY_ID}`;
    const RELAY_WT6 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash/p2p/${RELAY_ID}`;
    const TLS_WS4 = `/ip4/143.47.53.175/tcp/443/tls/ws/p2p/${RELAY_ID}`;
    expect(isCircuitListenUnderlayDialable(RELAY_WT4, FULL)).toBe(false);
    expect(isCircuitListenUnderlayDialable(RELAY_WT6, FULL)).toBe(false);
    expect(circuitListenAddrs([RELAY_WT4, RELAY_WT6, TLS_WS4], 'https:', FULL)).toEqual([`${TLS_WS4}/p2p-circuit`]);
    expect(nodeListenAddrs([RELAY_WT4, RELAY_WT6, TLS_WS4], 'https:', FULL)).toContain(`${TLS_WS4}/p2p-circuit`);
    expect(nodeListenAddrs([RELAY_WT4], 'https:', FULL)).toEqual(['/webrtc', '/p2p-circuit']); // bare legs only
  });
  it('drops insecure ws:// relays on https: (mixed-content can never reserve there)', () => {
    expect(circuitListenAddrs(['/ip4/127.0.0.1/tcp/14001/ws/p2p/' + RELAY_ID], 'https:', FULL)).toEqual([]);
  });
  it('drops addrs without a trailing relay PeerID and non-browser-dialable addrs', () => {
    expect(circuitListenAddrs(['/ip4/127.0.0.1/tcp/4001/p2p/' + RELAY_ID], 'http:', FULL)).toEqual([]); // raw TCP
    expect(circuitListenAddrs(['/ip4/143.47.53.175/udp/4001/quic-v1/webtransport/certhash/uEiX/p2p/' + RELAY_ID], 'https:', FULL)).toEqual([]); // ip4 WT (BUG-23)
    expect(circuitListenAddrs(['/ip4/127.0.0.1/tcp/14001/ws'], 'http:', FULL)).toEqual([]); // no /p2p/<id>
    expect(circuitListenAddrs(['', 'garbage'], 'http:', FULL)).toEqual([]);
  });
  it('dedupes and preserves order', () => {
    expect(circuitListenAddrs([WSS, WT6, WSS], 'https:', FULL)).toEqual([`${WSS}/p2p-circuit`]); // #29953673: WT leg dropped
  });
  // Human mobile report 2026-12-14 (~20:15 CET): Safari has NO
  // WebTransport global. The old builder emitted
  // `…/webtransport/…/p2p/<relay>/p2p-circuit` anyway; its circuit-
  // relay listener then tried to reserve over a WT underlay that
  // cannot be dialed (WT dialFilter=[] without the global), the
  // listen failed, and under FATAL_ALL the whole node threw
  // UnsupportedListenAddressesError when no listen succeeded.
  it('Safari-class (no WebTransport): WT circuit listen is NEVER emitted — :8453 WSS alone (https)', () => {
    expect(circuitListenAddrs([WT_DEFAULT, WSS], 'https:', NO_WT)).toEqual([`${WSS}/p2p-circuit`]);
    expect(circuitListenAddrs([WT6], 'https:', NO_WT)).toEqual([]);
    expect(circuitListenAddrs([WSS], 'https:', NO_WT)).toEqual([`${WSS}/p2p-circuit`]);
  });
  it('#29953673: WT present STILL never emits a WT-underlay circuit listen (browser WT dialFilter claims 0 addrs — live-probed; listenFilter=[] by design)', () => {
    expect(circuitListenAddrs([WT_DEFAULT, WSS], 'https:', FULL)).toEqual([`${WSS}/p2p-circuit`]);
    expect(circuitListenAddrs([WT_DEFAULT], 'https:', FULL)).toEqual([]);
  });
  it('#29953673: webrtc-direct underlay NEVER a circuit listen in-browser (listenFilter=[] by design — dial-only transport); ws/wss always dialable', () => {
    const WRTCD = `/ip4/143.47.53.175/udp/4001/webrtc-direct/certhash/uEiX/p2p/${RELAY_ID}`; // live Kubo form (no quic segment — #29956395 audit #6)
    expect(circuitListenAddrs([WRTCD], 'https:', FULL)).toEqual([]);
    expect(circuitListenAddrs([WRTCD], 'https:', NO_RTC)).toEqual([]);
    expect(isCircuitListenUnderlayDialable(WSS, BARE)).toBe(true);
    expect(isCircuitListenUnderlayDialable('/dns4/x/tcp/443/ws/p2p/' + RELAY_ID, BARE)).toBe(true);
    expect(isCircuitListenUnderlayDialable(WT6, BARE)).toBe(false);
    expect(isCircuitListenUnderlayDialable(WT6, FULL)).toBe(false); // #29953673: global present ≠ dialable
    expect(isCircuitListenUnderlayDialable('/ip4/127.0.0.1/tcp/4001/p2p/' + RELAY_ID, FULL)).toBe(false);
  });
  it('omitted caps default to the real globals (Node/vitest: no WebTransport global → WT dropped)', () => {
    // vitest runs in Node where globalThis.WebTransport is undefined,
    // so the default-capability call must behave like Safari-class.
    expect(circuitListenAddrs([WT6, WSS], 'https:')).toEqual([`${WSS}/p2p-circuit`]);
  });
});


// #29953750 (human directive 2026-12-15 ~14:25 CET — tap the public
// fleet, skyloft-first): the four /dnsaddr/ Amino bootstrappers ride
// AFTER skyloft in all three mirrored sources as discovery fallbacks.
// Admission + every capability leg + the reservation bans are pinned
// here; live re-resolution evidence is in MEMORY.md.
describe('public Amino fleet fallbacks (#29953750)', () => {
  const SG1 = '/dnsaddr/sg1.bootstrap.libp2p.io/p2p/QmcZf59bWwK5XFi76CZX8cbJ4BhTzzA3gU1ZjYZcYW3dwt';
  const SV15 = '/dnsaddr/sv15.bootstrap.libp2p.io/p2p/QmNnooDu7bfjPFoTZYxMNLWUQJyrVwtbZg5gBMjTezGAJN';
  const AM6 = '/dnsaddr/am6.bootstrap.libp2p.io/p2p/QmbLHAnMoJPWSCR5Zhtx6BHJX9KiKNN6tpvbUcqanj75Nb';
  const NY5 = '/dnsaddr/ny5.bootstrap.libp2p.io/p2p/QmQCU2EcMqAqQPR2i9bChDtGNJchTbq5TbXJJ16u19uLTa';
  const PUBLICS = [SG1, SV15, AM6, NY5];
  const FULL = { webTransport: true, rtcPeerConnection: true };
  const NO_BOTH = { webTransport: false, rtcPeerConnection: false };
  it('DEFAULT_BOOTSTRAP: skyloft Kubo first (WT/WSS/ws), then the six live Kubo udp/4101+:443 addrs, then the four dnsaddr publics — exact live-resolved set', () => {
    expect(DEFAULT_BOOTSTRAP.slice(3, 9)).toEqual(KUBO4101_ADDRS);
    expect(DEFAULT_BOOTSTRAP.slice(9)).toEqual(PUBLICS);
    expect(DEFAULT_BOOTSTRAP.slice(0, 9).some((a) => isPublicBootstrapAddr(a))).toBe(false);
    for (const a of PUBLICS) expect(a).toMatch(/^\/dnsaddr\/[a-z0-9]+\.bootstrap\.libp2p\.io\/p2p\/(Qm|12D3KooW)[^/]+$/);
  });
  it('isPublicBootstrapAddr: dnsaddr forms only, non-strings never', () => {
    for (const a of PUBLICS) expect(isPublicBootstrapAddr(a)).toBe(true);
    expect(isPublicBootstrapAddr(DEFAULT_BOOTSTRAP[1])).toBe(false);
    expect(isPublicBootstrapAddr('/dns4/x.bootstrap.libp2p.io/tcp/4001/p2p/QmX')).toBe(false);
    expect(isPublicBootstrapAddr(undefined)).toBe(false);
    expect(isPublicBootstrapAddr(42)).toBe(false);
  });
  it('admission: isBrowserDialableBootstrapAddr admits the exact fleet shape, rejects bare/destination-less dnsaddr', () => {
    for (const a of PUBLICS) expect(isBrowserDialableBootstrapAddr(a)).toBe(true);
    expect(isBrowserDialableBootstrapAddr('/dnsaddr/bootstrap.libp2p.io')).toBe(false); // no destination peer
    expect(isBrowserDialableBootstrapAddr('/dnsaddr/sg1.bootstrap.libp2p.io')).toBe(false);
    expect(isBrowserDialableBootstrapAddr('/dnsaddr/sg1.bootstrap.libp2p.io/p2p/')).toBe(false);
    expect(isBrowserDialableBootstrapAddr('/dnsaddr/sg1.bootstrap.libp2p.io/tcp/4001/p2p/QmX')).toBe(false); // not the exact published shape
  });
  it('usableBootstrap: publics survive EVERY origin × caps set (resolved addrs are filtered downstream by the gater)', () => {
    for (const proto of ['https:', 'http:', undefined]) {
      for (const caps of [FULL, NO_BOTH]) {
        expect(usableBootstrap(PUBLICS, proto, caps)).toEqual(PUBLICS);
      }
    }
    // omitted caps (real globals) too:
    expect(usableBootstrap(PUBLICS, 'https:')).toEqual(PUBLICS);
    // mixed lists keep skyloft-first order with publics trailing:
    const mixed = usableBootstrap([SG1, DEFAULT_BOOTSTRAP[1], NY5], 'https:', NO_BOTH);
    expect(mixed).toEqual([SG1, DEFAULT_BOOTSTRAP[1], NY5]);
  });
  it('shouldDenyDial: /dnsaddr/ never denied (resolver replaces it with concrete addrs before any dial)', () => {
    for (const a of PUBLICS) {
      expect(shouldDenyDial(a, 'https:', NO_BOTH)).toBe(false);
      expect(shouldDenyDial(a, 'https:', FULL)).toBe(false);
    }
  });
  it('RESERVATION BAN: circuitListenAddrs/nodeListenAddrs NEVER emit a /dnsaddr/ listen (publics are not our relays)', () => {
    expect(circuitListenAddrs(PUBLICS, 'https:', FULL)).toEqual([]);
    // Only ws/wss-underlay relays reserve: Kubo :8453 + the two Caddy /tls/ws Kubo addrs.
    // Kubo's WT/WebRTC-Direct legs are dial-only (no circuit listen).
    expect(circuitListenAddrs(DEFAULT_BOOTSTRAP, 'https:', FULL)).toEqual([`${DEFAULT_BOOTSTRAP[1]}/p2p-circuit`, ...KUBO4101_CIRCUITS]);
    const listens = nodeListenAddrs(DEFAULT_BOOTSTRAP, 'https:', FULL);
    expect(listens.some((a) => a.includes('/dnsaddr/'))).toBe(false);
    expect(listens).toEqual(['/webrtc', '/p2p-circuit', `${DEFAULT_BOOTSTRAP[1]}/p2p-circuit`, ...KUBO4101_CIRCUITS]);
  });
  it('parseBootstrapJson round-trips the shipped lists (publics in, bare dnsaddr out)', () => {
    expect(parseBootstrapJson({ bootstrap: DEFAULT_BOOTSTRAP })).toEqual(DEFAULT_BOOTSTRAP);
    expect(parseBootstrapJson({ bootstrap: ['/dnsaddr/bootstrap.libp2p.io', SG1] })).toEqual([SG1]);
  });
  it('source guards: publics excluded at BOTH reservation call sites (listen builder + upgrade target-1)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('./netClient.ts', import.meta.url), 'utf8');
    // circuitListenAddrs skips publics before any listen is built:
    expect(src).toContain('if (isPublicBootstrapAddr(ma)) continue;');
    // upgrade target-1 (constructed relay addr) skips publics:
    expect(src).toContain('if (isPublicBootstrapAddr(ma)) continue;\n      if (isCircuitListenUnderlayDialable(ma, browserCaps)) pushAddr(circuitUpgradeAddr(ma, peerIdStr));');
  });
});

describe('nodeListenAddrs (the full createLibp2p listen set, #29953671)', () => {
  const RELAY_ID = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const WSS = `/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/${RELAY_ID}`;
  const WT_DEFAULT = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/p2p/' + RELAY_ID;
  const WS6 = `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/4002/ws/p2p/${RELAY_ID}`;
  const FULL = { webTransport: true, rtcPeerConnection: true };
  const NO_WT = { webTransport: false, rtcPeerConnection: true };
  it('https × WT absent (Safari): bare legs + Kubo/Go-relay WSS circuit specifics — no WT-underlay listen anywhere', () => {
    const listens = nodeListenAddrs(DEFAULT_BOOTSTRAP, 'https:', NO_WT);
    expect(listens).toEqual(['/webrtc', '/p2p-circuit', `${WSS}/p2p-circuit`, ...KUBO4101_CIRCUITS]);
    expect(listens.some((a) => a.includes('/webtransport/'))).toBe(false);
    expect(listens.some((a) => a.includes('/4002/ws'))).toBe(false); // https drops insecure ws too
  });
  // #29953682: RTC-absent (and WT-absent) → the bare `/webrtc` leg
  // is dropped on the full-set builder too; the WSS circuit listen
  // (a ws/wss-underlay reservation, never an RTC leg) stays.
  it('#29953682: https × WT absent × RTC absent → [bare /p2p-circuit + WSS circuits] — no /webrtc anywhere', () => {
    const NO_BOTH = { webTransport: false, rtcPeerConnection: false };
    const listens = nodeListenAddrs(DEFAULT_BOOTSTRAP, 'https:', NO_BOTH);
    expect(listens).toEqual(['/p2p-circuit', `${WSS}/p2p-circuit`, ...KUBO4101_CIRCUITS]);
    expect(listens).not.toContain('/webrtc');
    expect(listens.some((a) => a.includes('/webtransport/'))).toBe(false);
  });
  it('#29953673: https × WT present (desktop default): WT circuit listen NEVER emitted — ws/wss underlays are the only specific reservations (live GAP-1 trace: WT-underlay listen never landed, upgrade gate never opened)', () => {
    const listens = nodeListenAddrs(DEFAULT_BOOTSTRAP, 'https:', FULL);
    expect(listens).toEqual(['/webrtc', '/p2p-circuit', `${WSS}/p2p-circuit`, ...KUBO4101_CIRCUITS]);
    expect(listens.some((a) => a.includes('/webtransport/'))).toBe(false);
  });
  it('http × WT absent: ws circuit listen kept (plain-ws relay is dialable on http origins)', () => {
    expect(nodeListenAddrs([WS6], 'http:', NO_WT)).toEqual(['/webrtc', '/p2p-circuit', `${WS6}/p2p-circuit`]);
  });
  it('empty/unusable bootstrap: bare legs only (dial-only-safe under NO_FATAL)', () => {
    expect(nodeListenAddrs([], 'https:', NO_WT)).toEqual(['/webrtc', '/p2p-circuit']);
    expect(nodeListenAddrs(['garbage', '/ip4/127.0.0.1/tcp/4001/p2p/' + RELAY_ID], 'https:', FULL)).toEqual(['/webrtc', '/p2p-circuit']);
  });
  it('omitted caps default to real globals (Node: WT-less AND RTC-less → no bare /webrtc leg, #29953682)', () => {
    expect(nodeListenAddrs([WT_DEFAULT, WSS], 'https:')).toEqual(['/p2p-circuit', `${WSS}/p2p-circuit`]);
  });
});

describe('browserTransports (capability-gated registration)', () => {
  const factories = {
    webSockets: () => 'ws' as const,
    webRTC: () => 'webrtc' as const,
    webRTCDirect: () => 'direct' as const,
    webTransport: () => 'wt' as const,
    circuitRelay: () => 'circuit' as const,
  };
  it('full-capability browser registers every transport', () => {
    // #29953682 order: ws, webrtc+direct (RTC pair), circuit, wt.
    expect(browserTransports(factories, { webTransport: true, rtcPeerConnection: true })).toEqual(['ws', 'webrtc', 'direct', 'circuit', 'wt']);
  });
  it('Safari-class (no WebTransport, RTC present): no WT transport, direct kept', () => {
    expect(browserTransports(factories, { webTransport: false, rtcPeerConnection: true })).toEqual(['ws', 'webrtc', 'direct', 'circuit']);
  });
  it('no RTCPeerConnection (× no WebTransport): ws + circuit only — webrtc AND webrtc-direct both withheld (#29953682)', () => {
    expect(browserTransports(factories, { webTransport: false, rtcPeerConnection: false })).toEqual(['ws', 'circuit']);
  });
  it('#29953682: RTC absent × WT present → direct/webrtc withheld, WT kept', () => {
    expect(browserTransports(factories, { webTransport: true, rtcPeerConnection: false })).toEqual(['ws', 'circuit', 'wt']);
  });
  // #29953733: caps prove the global EXISTS, not that constructing
  // the transport succeeds — a present-but-throwing constructor
  // (exotic/stripped engine) must drop ONLY that transport (named
  // warn), never abort createLibp2p. #29953738 extends the same
  // guard to the formerly bare ws/circuit legs (see below).
  it('#29953733: throwing gated factories drop only their leg (warn named)', () => {
    const lines: string[] = [];
    const warn = (l: string) => lines.push(l);
    // safeTransportFactory in isolation: success passes through,
    // throw resolves undefined with a named warn.
    expect(safeTransportFactory(() => 'wt' as const, 'webtransport', warn)).toBe('wt');
    expect(safeTransportFactory(() => { throw new TypeError('WebTransport is not a constructor'); }, 'webtransport', warn)).toBeUndefined();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('[netClient] webtransport transport unavailable');
    expect(lines[0]).toContain('WebTransport is not a constructor');
    // browserTransports composition: WT factory throws → ws/webrtc/
    // direct/circuit only (NO_FATAL still covers the listen set).
    const wtThrows = { ...factories, webTransport: () => { throw new Error('no WT slot'); } };
    expect(browserTransports(wtThrows, { webTransport: true, rtcPeerConnection: true })).toEqual(['ws', 'webrtc', 'direct', 'circuit']);
    // RTC pair throws → ws/circuit (+wt iff present).
    const rtcThrows = { ...factories, webRTC: () => { throw new Error('no RTC'); }, webRTCDirect: () => { throw new Error('no RTC'); } };
    expect(browserTransports(rtcThrows, { webTransport: true, rtcPeerConnection: true })).toEqual(['ws', 'circuit', 'wt']);
    expect(browserTransports(rtcThrows, { webTransport: false, rtcPeerConnection: true })).toEqual(['ws', 'circuit']);
    // Wiring: start() registers transports through browserTransports
    // (the single safeTransportFactory consumer) — no raw gated
    // factory reaches createLibp2p unguarded.
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('const wt = safeTransportFactory(factories.webTransport');
    expect(src).toContain('const webrtc = safeTransportFactory(factories.webRTC');
    expect(src).toContain('const direct = safeTransportFactory(factories.webRTCDirect');
  });
  // #29953738 (TOP Safari residual): the ws/circuit factories were
  // invoked BARE before this slice — a throw there aborted
  // createLibp2p before NO_FATAL (fault tolerance covers LISTEN
  // failures only, not factory throws), the same node-never-starts
  // class as the WT circuit-listen bug one frame up. Now all five
  // legs guard: throwing ws/circuit drop only their leg (named
  // warn), surviving transports still register. NC: pre-fix both
  // expectations threw out of browserTransports.
  it('#29953738: throwing ws/circuit factories drop only their leg (never abort createLibp2p); all five legs safe-wrapped', () => {
    const lines: string[] = [];
    const origInfo = console.info;
    console.info = (l: string) => lines.push(l);
    try {
      const wsThrows = { ...factories, webSockets: () => { throw new Error('ws boom'); } };
      expect(browserTransports(wsThrows, { webTransport: true, rtcPeerConnection: true })).toEqual(['webrtc', 'direct', 'circuit', 'wt']);
      const circuitThrows = { ...factories, circuitRelay: () => { throw new Error('circuit boom'); } };
      expect(browserTransports(circuitThrows, { webTransport: false, rtcPeerConnection: false })).toEqual(['ws']);
      // Every factory throws → empty transport list (createLibp2p
      // still constructs a dial-less node surface instead of dying
      // at factory invocation; NO_FATAL + gated listens carry boot).
      const allThrow = {
        webSockets: () => { throw new Error('ws boom'); },
        webRTC: () => { throw new Error('rtc boom'); },
        webRTCDirect: () => { throw new Error('direct boom'); },
        webTransport: () => { throw new Error('wt boom'); },
        circuitRelay: () => { throw new Error('circuit boom'); },
      };
      expect(browserTransports(allThrow, { webTransport: true, rtcPeerConnection: true })).toEqual([]);
    } finally { console.info = origInfo; }
    expect(lines.some((l) => l.includes('[netClient] websockets transport unavailable') && l.includes('ws boom'))).toBe(true);
    expect(lines.some((l) => l.includes('[netClient] circuit-relay transport unavailable') && l.includes('circuit boom'))).toBe(true);
    // Source guard: no bare factory invocation remains in the builder.
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('const ws = safeTransportFactory(factories.webSockets');
    expect(src).toContain('const circuit = safeTransportFactory(factories.circuitRelay');
    expect(src).not.toContain('const out: T[] = [factories.webSockets()]');
    expect(src).not.toContain('out.push(factories.circuitRelay())');
  });
  // #29953733: the COMPOSED Safari boot set through the real
  // DEFAULT_BOOTSTRAP — WT-less https pages drop the WT legs and keep
  // Kubo :8453 WSS + the Kubo /tls/ws + WRD legs + 4 dnsaddr publics;
  // startup listens stay bare, and deferred specifics for Kubo are its
  // three WSS-underlay reservations (:8453 + Caddy :443 v4/v6 — same
  // Kubo peer since the Go relay retirement; publics never listen).
  it('#29953733: composed Safari boot set through real DEFAULT_BOOTSTRAP (WT-less × https ⇒ WSS/relay + publics)', () => {
    const NO_WT = { webTransport: false, rtcPeerConnection: true };
    const usable = usableBootstrap(DEFAULT_BOOTSTRAP, 'https:', NO_WT);
    // #29953750: usable now ALSO carries the 4 dnsaddr publics
    // (discovery fallbacks, every caps set) — but the RESERVATION
    // set below is unchanged: publics never become circuit listens.
    expect(usable).toEqual([DEFAULT_BOOTSTRAP[1], ...KUBO4101_SAFARI_USABLE, ...DEFAULT_BOOTSTRAP.slice(9)]);
    expect(startupListenAddrs(usable, 'https:', NO_WT)).toEqual(['/webrtc', '/p2p-circuit']);
    expect(deferredSpecificListenAddrs(circuitListenAddrs(usable, 'https:', NO_WT), '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ', NO_WT)).toEqual([`${DEFAULT_BOOTSTRAP[1]}/p2p-circuit`, ...KUBO4101_CIRCUITS]);
    expect(dialOnlyListenAddrs(NO_WT)).toEqual(['/webrtc']);
  });
});

describe('canAttemptUpgrade (BUG-12: reservation gate)', () => {
  it('true only when we hold a circuit (reservation) multiaddr', () => {
    expect(canAttemptUpgrade(['/webrtc', '/p2p-circuit/p2p/us'])).toBe(true);
    expect(canAttemptUpgrade(['/ip4/127.0.0.1/tcp/44101/ws/p2p/relay/p2p-circuit/p2p/us'])).toBe(true);
    expect(canAttemptUpgrade(['/webrtc'])).toBe(false);
    expect(canAttemptUpgrade([])).toBe(false);
  });
  // #29953690 (Safari-chain completion): the reservation gate must
  // be satisfiable by an addr this browser can SIGNAL over. A
  // WT-underlay reservation form (…/webtransport/…/p2p-circuit)
  // satisfies bare canAttemptUpgrade yet every upgrade target built
  // from it is excluded by isCircuitListenUnderlayDialable
  // (#29953673) — tryUpgrade would pass the gate, build zero
  // targets, and silently no-op instead of logging the hop-classified
  // upgrade-wait bail. WS/WSS forms + bare /p2p-circuit satisfy the
  // dialable gate on every browser; WT/RTCDIRECT forms never do.
  it('canAttemptUpgradeDialable: WT/RTCDIRECT-underlay reservations never satisfy the gate; ws/wss + bare do (#29953690)', () => {
    const RELAY = '12D3KooWRelayPeerIdExample00000000000000000000000';
    const US = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const wtRes = `/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiX/p2p/${RELAY}/p2p-circuit/p2p/${US}`;
    const rtcRes = `/ip6/2603::1/udp/4001/webrtc-direct/certhash/uEiX/p2p/${RELAY}/p2p-circuit/p2p/${US}`;
    const wssRes = `/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/${RELAY}/p2p-circuit/p2p/${US}`;
    const wsRes = `/ip4/127.0.0.1/tcp/14001/ws/p2p/${RELAY}/p2p-circuit/p2p/${US}`;
    const FULL = { webTransport: true, rtcPeerConnection: true };
    const NO_WT = { webTransport: false, rtcPeerConnection: true };
    // WT-underlay-only: bare gate passes (shape exists), dialable gate refuses — on every caps matrix
    expect(canAttemptUpgrade([wtRes])).toBe(true);
    expect(canAttemptUpgradeDialable([wtRes], NO_WT)).toBe(false);
    expect(canAttemptUpgradeDialable([wtRes], FULL)).toBe(false); // #29953673: WT-underlay excluded unconditionally
    expect(canAttemptUpgradeDialable([rtcRes], FULL)).toBe(false);
    // ws/wss-underlay reservations satisfy it on every browser
    expect(canAttemptUpgradeDialable([wssRes], NO_WT)).toBe(true);
    expect(canAttemptUpgradeDialable([wssRes], FULL)).toBe(true);
    expect(canAttemptUpgradeDialable([wsRes], NO_WT)).toBe(true);
    // bare RelayDiscovery leg: no underlay segment — passes every caps matrix
    expect(canAttemptUpgradeDialable(['/p2p-circuit'], NO_WT)).toBe(true);
    expect(canAttemptUpgradeDialable(['/p2p-circuit'], { webTransport: false, rtcPeerConnection: false })).toBe(true);
    // mixed sets: any dialable reservation satisfies; trash never does
    expect(canAttemptUpgradeDialable([wtRes, wssRes], NO_WT)).toBe(true);
    expect(canAttemptUpgradeDialable(['/webrtc'], FULL)).toBe(false);
    expect(canAttemptUpgradeDialable([], FULL)).toBe(false);
    // omitted caps (Node globals) behave like the listen builder default
    expect(canAttemptUpgradeDialable([wtRes])).toBe(false);
    expect(canAttemptUpgradeDialable([wssRes])).toBe(true);
  });
  it('source guard: bootstrap/upgrade dials use shared timeoutSignal — no unguarded AbortSignal.timeout (#29953692)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('{ signal: timeoutSignal(BOOTSTRAP_DIAL_TIMEOUT_MS) }');
    expect(src).toContain('{ signal: timeoutSignal(75_000) }');
    // The raw static may only appear inside the feature-detect (native
    // fast-path) — never at a dial site, where Safari <16 throws sync.
    const dialSites = src.slice(src.indexOf('const dialBootstrap'), src.indexOf('const tryUpgradeToWebRTC'));
    expect(dialSites).not.toContain('AbortSignal.timeout(');
  });
  // #29953693 (Safari-chain completion): the remaining RAW static in
  // netClient.ts lived in fetchDynamicBootstrap's own inline ternary
  // (the #29953690 discovery leg) — feature-detected, but a second
  // call-site copy of the shared builder. Now every site routes
  // through timeoutSignal; the raw static survives ONLY inside the
  // feature-detect in ipfsSeed.ts (the native fast-path), and the
  // whole-file guard below fails if any call site reintroduces it.
  it('source guard: NO raw AbortSignal.timeout( call site remains in netClient.ts — shared timeoutSignal everywhere (#29953693)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    // Strip comments + string literals so doc mentions don't count.
    const code = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
      .replace(/'(?:[^'\\]|\\.)*'/g, "''")
      .replace(/"(?:[^"\\]|\\.)*"/g, '""')
      .replace(/`(?:[^`\\]|\\.)*`/g, '``');
    expect(code).not.toContain('AbortSignal.timeout(');
    expect(src).toContain('const signal = timeoutSignal(timeoutMs);');
  });
  // #29953693: upstream libp2p internals call AbortSignal.timeout too —
  // the shim must be installed BEFORE createLibp2p in start() (both the
  // primary and the dial-only retry ride it; the retry reuses the same
  // options object built before the install, so install once, early).
  it('source guard: start() installs the AbortSignal.timeout shim before createLibp2p (#29953693)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    const installAt = src.indexOf('installAbortSignalTimeoutShim();');
    const createAt = src.indexOf('withNodeStartDeadline(() => createLibp2p(libp2pOptions))');
    expect(installAt).toBeGreaterThan(-1);
    expect(createAt).toBeGreaterThan(installAt);
  });
  it('source guard: start() installs the Uint8Array base64/hex shim at the one choke point before createLibp2p (#29953708)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('installUint8ArrayBase64HexShim'); // imported + re-exported
    expect(src).toContain('uint8ArrayBase64HexAvailable');
    expect(src).not.toContain('.toHex(');
    expect(src).not.toContain('.toBase64(');
    expect(src).not.toContain('Uint8Array.fromHex(');
    expect(src).not.toContain('Uint8Array.fromBase64(');
  });
  it('source guard: tryUpgradeToWebRTC gates on the dialable reservation predicate (#29953690)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    // Phase-1 S3: the trigger uses the relaxed relay gate scoped to
    // non-public bootstrap relays (original predicate still gates inside
    // it + stays exported unchanged).
    expect(src).toContain('if (!canDialWebRtcViaRelay(node.getMultiaddrs().map((ma) => ma.toString()), connectedOwnRelays.size, browserCaps))');
    expect(src).toContain('canAttemptUpgradeDialable(ownAddrs, caps)');
  });
  // #29953683: the DCUtR trigger gate — RTC-less browsers must never
  // dial (webRTC transport unregistered since #29953682); RTC-present
  // browsers (every default browser incl. Safari-class) unchanged.
  it('canDialWebRtcUpgrade: RTC present → true (any WT), RTC absent → false (#29953683)', () => {
    expect(canDialWebRtcUpgrade({ webTransport: true, rtcPeerConnection: true })).toBe(true);
    expect(canDialWebRtcUpgrade({ webTransport: false, rtcPeerConnection: true })).toBe(true); // Safari-class
    expect(canDialWebRtcUpgrade({ webTransport: true, rtcPeerConnection: false })).toBe(false);
    expect(canDialWebRtcUpgrade({ webTransport: false, rtcPeerConnection: false })).toBe(false);
    expect(canDialWebRtcUpgrade()).toBe(false); // Node has no RTCPeerConnection global
  });
  it('source guard: tryUpgradeToWebRTC early-returns on RTC-less browsers before any claim (#29953683)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('if (!canDialWebRtcUpgrade(browserCaps)) return;');
    // The gate sits at the trigger head — before the cooldown claim —
    // so an RTC-less browser stamps nothing and dials nothing.
    const trigger = src.indexOf('const tryUpgradeToWebRTC');
    const gate = src.indexOf('if (!canDialWebRtcUpgrade(browserCaps)) return;', trigger);
    const claim = src.indexOf('claimUpgradeAttempt(upgradeAttempts, peerIdStr, Date.now(), 4_000)', trigger);
    expect(gate).toBeGreaterThan(trigger);
    expect(claim).toBeGreaterThan(gate);
  });
  // #29953684: teardown must stop the SHARED libp2p node even when
  // Helia is mounted — Helia never stops a BYO node (we pass
  // `libp2pRouting(node)`, not withLibp2pLight's mixin), so the old
  // if/else left transports/listeners/gossipsub running after
  // unmount: a ghost peer behind every remount. Pin: node.stop()
  // is unconditional in stop(), in a finally after the Helia stop,
  // and the old else-branch shape is gone.
  it('source guard: stop() always stops the shared node (Helia stop cannot strand it) (#29953684)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    const stopAt = src.indexOf('async stop()');
    expect(stopAt).toBeGreaterThan(-1);
    const body = src.slice(stopAt);
    // #29953728: the node stop is now bounded by withNodeStopDeadline
    // (a hung libp2p stop stranded teardown/remount exactly like the
    // Helia leg #29953727 bounded) — pin the bounded call.
    expect(body).toContain('await withNodeStopDeadline(() => Promise.resolve(node!.stop()));');
    // Anchor on the EXECUTABLE statements (the comment above them
    // also mentions both — first-mention games would be brittle).
    // #29953742: the Helia leg is stopped through withHeliaStopDeadline
    // at this call site (a handle whose own stop() never settles must
    // not strand the finally's node stop) — pin the bounded shape.
    expect(body).toContain('await withHeliaStopDeadline(() => Promise.resolve(handle.stop()));');
    expect(body.indexOf('await withHeliaStopDeadline(() => Promise.resolve(handle.stop()));')).toBeLessThan(body.indexOf('await withNodeStopDeadline'));
    expect(body).not.toContain('await ipfsHandleRef.current.stop().catch(() => undefined);');
    expect(body).toContain('} finally {');
    expect(body).not.toContain('} else {\n          await Promise.resolve(node.stop()).catch(() => undefined);');
    expect(body).not.toContain('await Promise.resolve(node.stop()).catch(() => undefined);');
  });

  // #29953728: the node-stop race itself — fast settle passes through,
  // rejections/sync-throws resolve (legacy swallow semantics), and a
  // never-settling stop resolves at the deadline so teardown proceeds.
  it('withNodeStopDeadline: resolves on fast settle, swallows reject/throw, bounds a hung stop (#29953728)', async () => {
    const calls: string[] = [];
    await expect(withNodeStopDeadline(async () => { calls.push('ok'); }, 1000)).resolves.toBeUndefined();
    await expect(withNodeStopDeadline(async () => { throw new Error('wedged listener'); }, 1000)).resolves.toBeUndefined();
    await expect(withNodeStopDeadline(() => { throw new Error('sync boom'); }, 1000)).resolves.toBeUndefined();
    expect(calls).toEqual(['ok']);
    const hung = () => new Promise<void>(() => undefined);
    const t0 = Date.now();
    await expect(withNodeStopDeadline(hung, 40)).resolves.toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(2000); // bounded, not stranded
    expect(NODE_STOP_DEADLINE_MS).toBe(10_000);
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('libp2p node stop timed out after');
    expect(src).toContain('await withNodeStopDeadline(() => Promise.resolve(node!.stop()));');
  });

  // #29953765: ONE shared per-peer RTT budget across ping attempts.
  // The old shape raced EACH attempt at the full 2s with no AbortSignal:
  // a wedged first ping leaked its stream and the addr fallback only
  // started after 2s (4s/peer before unmeasured). Shared budget: a fast
  // first failure still gets the fallback inside the budget; a hang
  // eats the whole budget, aborts its signal, and starts no fallback.
  it('measureOnePeerRtt: fast success, fast-fail fallback, invalid values (#29953765)', async () => {
    let second = 0;
    await expect(measureOnePeerRtt([async () => 42, async () => { second++; return 1; }], 1000)).resolves.toBe(42);
    expect(second).toBe(0);
    await expect(measureOnePeerRtt([async () => { throw new Error('wedged'); }, async () => 7], 1000)).resolves.toBe(7);
    await expect(measureOnePeerRtt([() => { throw new Error('sync'); }, async () => 9], 1000)).resolves.toBe(9);
    await expect(measureOnePeerRtt([async () => Number.NaN, async () => -1, async () => Infinity, async () => 3], 1000)).resolves.toBe(3);
    await expect(measureOnePeerRtt([async () => Number.NaN], 1000)).resolves.toBeNull();
    await expect(measureOnePeerRtt([], 1000)).resolves.toBeNull();
    const called: string[] = [];
    for (const bad of [0, -5, Number.NaN, Infinity]) {
      await expect(measureOnePeerRtt([async () => { called.push('x'); return 1; }], bad)).resolves.toBeNull();
    }
    expect(called).toEqual([]); // invalid deadline fails closed: no attempt at all
    expect(RTT_PING_DEADLINE_MS).toBe(2_000);
  });

  it('measureOnePeerRtt: a signal-ignoring hang is bounded by the TOTAL budget and aborted (#29953765)', async () => {
    const signals: AbortSignal[] = [];
    const hang = (sig: AbortSignal) => { signals.push(sig); return new Promise<number>(() => undefined); };
    const t0 = Date.now();
    await expect(measureOnePeerRtt([hang], 120)).resolves.toBeNull();
    expect(Date.now() - t0).toBeLessThan(1500); // ~120ms budget, not a full retry window
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true); // wedged stream actually cancelled, not just raced
    // Fast-fail then hanging fallback: fallback gets only the REMAINDER.
    const signals2: AbortSignal[] = [];
    const t1 = Date.now();
    await expect(measureOnePeerRtt([
      async () => { throw new Error('fast fail'); },
      (sig: AbortSignal) => { signals2.push(sig); return new Promise<number>(() => undefined); },
    ], 150)).resolves.toBeNull();
    expect(Date.now() - t1).toBeLessThan(1500);
    expect(signals2).toHaveLength(1);
    expect(signals2[0].aborted).toBe(true);
  });

  it('#29953765 source guard: measurePeerRtts uses the shared-budget helper with signals', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('await measureOnePeerRtt(attempts)');
    expect(src).toContain('pingSvc.ping!(pid, { signal })');
    expect(src).toContain('pingSvc.ping!(multiaddr(addr0), { signal })');
    // Old shape gone: per-attempt full-budget race, no signal passed.
    expect(src).not.toContain('await race(Promise.resolve().then(() => pingSvc.ping!');
    expect(src).not.toContain('pingSvc.ping!(pid)));');
  });

  // #29953742: the Helia-handle stop leg in netClient.stop() is raced
  // with the Helia deadline AT THE CALL SITE — the handle's own stop()
  // wrapping (#29953727) does not bound a handle whose stop() itself
  // never settles, and that await sat BEFORE the finally's node stop
  // (ghost peer behind every remount). Bounded here: fast settle passes
  // through, reject/throw resolve, hung handle resolves at deadline.
  it('#29953742: Helia handle stop bounded at netClient call site (never strands node stop)', async () => {
    const { withHeliaStopDeadline: race } = await import('./ipfsSeed');
    await expect(race(async () => undefined, 1000)).resolves.toBeUndefined();
    await expect(race(async () => { throw new Error('handle wedged'); }, 1000)).resolves.toBeUndefined();
    await expect(race(() => { throw new Error('sync boom'); }, 1000)).resolves.toBeUndefined();
    const hung = () => new Promise<void>(() => undefined);
    const t0 = Date.now();
    await expect(race(hung, 40)).resolves.toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(HELIA_STOP_DEADLINE_MS).toBe(10_000);
    expect(HELIA_STOP_DEADLINE_MS).toBeLessThan(NODE_STOP_DEADLINE_MS + 10_000);
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('await withHeliaStopDeadline(() => Promise.resolve(handle.stop()));');
    expect(src).not.toContain('await ipfsHandleRef.current.stop().catch(() => undefined);');
    // #29953743 (TOP Safari residual): the mount-landed-after-stop
    // late-handle stop is raced at the same deadline (bounded sibling
    // of the stop() call site above) — a bare late stop leaks a second
    // Bitswap handler on the shared node behind every remount.
    expect(src).toContain('void withHeliaStopDeadline(() => Promise.resolve(handle.stop())).catch(() => undefined);');
    expect(src).not.toContain('void handle.stop().catch(() => undefined);');
  });

  // #29953729 (boot leg): createLibp2p raced against NODE_START_DEADLINE_MS —
  // fast settle passes through, create rejections propagate UNCHANGED (the
  // UnsupportedListenAddressesError dial-only retry depends on them), a hung
  // create rejects with the named timeout (start-failure path, not a silent
  // strand), and the late-landing node is stopped so it cannot ghost-squat.
  it('withNodeStartDeadline: fast settle passes, reject propagates, hung create bounds + stops late node (#29953729)', async () => {
    const fakeNode = { stop: async () => { calls.push('stop'); } };
    const calls: string[] = [];
    const err = new Error('UnsupportedListenAddressesError: dial-only retry bait');
    err.name = 'UnsupportedListenAddressesError';
    await expect(withNodeStartDeadline(async () => fakeNode, 1000)).resolves.toBe(fakeNode);
    await expect(withNodeStartDeadline(async () => { throw err; }, 1000)).rejects.toBe(err);
    let lateStop = false;
    let release!: (v: { stop(): Promise<void> }) => void;
    const lateP = new Promise<{ stop(): Promise<void> }>((res) => { release = res; });
    const hung = withNodeStartDeadline(() => lateP, 40);
    await expect(hung).rejects.toMatchObject({ name: 'NodeStartTimeoutError' });
    release({ stop: async () => { lateStop = true; } });
    // late-landing cleanup: flush microtasks + the bounded stop race
    await new Promise((r) => setTimeout(r, 60));
    expect(lateStop).toBe(true);
    expect(NODE_START_DEADLINE_MS).toBe(45_000);
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('withNodeStartDeadline(() => createLibp2p(libp2pOptions))');
    expect(src).toMatch(/withNodeStartDeadline\(\(\) => createLibp2p\(\{/);
    expect(src).not.toContain('node = await createLibp2p(');
    expect(src).toContain('libp2p node start timed out after');
  });

  // #29953745 (stop-during-create leg): stop() only tore down `node`
  // when assigned — an unmount during the 0.1–3s create resolved
  // stop() with node===null, then the create landed, got assigned,
  // and start() wired listeners/pubsub/retryTimer on a zombie nobody
  // stops (ghost peer + uncleared interval per remount, #29953684
  // class one frame earlier). The slot claim makes whoever runs
  // first win: stop claims 'stopped' synchronously; a later create
  // settle is surplus (bounded-stopped + thrown by the caller).
  it('allocateNodeStartSlot + stop claims synchronously so a late create can never wire a ghost (#29953745)', async () => {
    const slot: { current: { stop(): Promise<void> } | 'stopped' | null } = { current: null };
    const fake = { stop: async () => undefined };
    expect(allocateNodeStartSlot(slot, fake)).toBe(fake);
    expect(allocateNodeStartSlot(slot, fake)).toBeNull(); // second claim loses
    const slot2: { current: { stop(): Promise<void> } | 'stopped' | null } = { current: null };
    expect(allocateNodeStartSlot(slot2, 'stopped')).toBe('stopped');
    expect(allocateNodeStartSlot(slot2, fake)).toBeNull(); // create after stop loses
    // Both create sites claim-or-discard; no bare assignment remains.
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src.match(/allocateNodeStartSlot<Libp2p \| 'stopped'>\(nodeStartSlot, /g)?.length).toBe(3); // 2 start sites + stop
    expect(src).toContain("allocateNodeStartSlot<Libp2p | 'stopped'>(nodeStartSlot, 'stopped')");
    expect(src).toContain('netClient start superseded (stop() ran during node creation)');
    expect(src).not.toContain('node = await withNodeStartDeadline(');
    // stop() claims BEFORE its first await (sync slot win): the claim
    // sits immediately after `stopped = true;` in stop().
    const stopAt = src.indexOf('async stop()');
    const body = src.slice(stopAt);
    expect(body.indexOf("allocateNodeStartSlot<Libp2p | 'stopped'>(nodeStartSlot, 'stopped')")).toBeLessThan(body.indexOf('await withHeliaStopDeadline'));
  });
});

// QA BUG-13: fetchDynamicBootstrap must probe ./bootstrap.json ONCE per
// session (never ../bootstrap.json, never repeatedly) — a failed fetch
// logs a browser console error, which is exactly what broke the gate.
describe('fetchDynamicBootstrap (BUG-13: single same-origin probe, session-cached)', () => {
  afterEach(() => {
    __resetDynamicBootstrapCacheForTests();
    vi.unstubAllGlobals();
  });
  const stubWindow = (href: string) => vi.stubGlobal('window', { location: { href } });

  it('fetches only ./bootstrap.json and caches the result for the session', async () => {
    const WT = '/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiNEW/p2p/12D3KooW';
    const urls: string[] = [];
    stubWindow('https://127.0.0.1:9/ipfs/bafyCID/');
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      urls.push(String(u));
      return { ok: true, json: async () => ({ bootstrap: [WT] }) };
    }));
    expect(await fetchDynamicBootstrap()).toEqual([WT]);
    expect(await fetchDynamicBootstrap()).toEqual([WT]); // cached: no second probe
    expect(urls).toEqual(['https://127.0.0.1:9/ipfs/bafyCID/bootstrap.json']);
  });

  // #29953690 (Safari-chain): AbortSignal.timeout is absent on
  // Safari <16 — the discovery fetch must feature-detect it and
  // degrade to AbortController instead of throwing synchronously
  // and losing ./bootstrap.json discovery for the whole session.
  it('AbortSignal.timeout absent (Safari <16 surface) → fetch still probes ./bootstrap.json via AbortController fallback', async () => {
    const WT = '/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiNEW/p2p/12D3KooW';
    const urls: string[] = [];
    stubWindow('https://127.0.0.1:9/ipfs/bafyCID/');
    const origTimeout = AbortSignal.timeout;
    // delete the static (Safari <16 has no AbortSignal.timeout)
    (AbortSignal as unknown as { timeout?: unknown }).timeout = undefined;
    try {
      expect(abortSignalTimeoutAvailable()).toBe(false);
      let sawAbortSignal = false;
      vi.stubGlobal('fetch', vi.fn(async (u: string, init?: { signal?: AbortSignal }) => {
        urls.push(String(u));
        if (init?.signal && typeof init.signal === 'object' && 'aborted' in init.signal) sawAbortSignal = true;
        return { ok: true, json: async () => ({ bootstrap: [WT] }) };
      }));
      expect(await fetchDynamicBootstrap()).toEqual([WT]);
      expect(urls).toEqual(['https://127.0.0.1:9/ipfs/bafyCID/bootstrap.json']);
      expect(sawAbortSignal).toBe(true); // fallback signal still passed (timeout semantics retained)
    } finally {
      (AbortSignal as unknown as { timeout?: unknown }).timeout = origTimeout;
    }
  });
  it('abortSignalTimeoutAvailable reads the real global shape', () => {
    // Node/vitest: real AbortSignal.timeout exists
    expect(abortSignalTimeoutAvailable()).toBe(typeof AbortSignal.timeout === 'function');
    const origTimeout = AbortSignal.timeout;
    (AbortSignal as unknown as { timeout?: unknown }).timeout = undefined;
    try { expect(abortSignalTimeoutAvailable()).toBe(false); } finally { (AbortSignal as unknown as { timeout?: unknown }).timeout = origTimeout; }
    expect(abortSignalTimeoutAvailable()).toBe(true);
  });
  it('abortSignalAnyAvailable reads the real global shape (#29953695)', () => {
    const sigAny = AbortSignal as unknown as { any?: unknown };
    expect(abortSignalAnyAvailable()).toBe(typeof sigAny.any === 'function');
    const origAny = sigAny.any;
    try { sigAny.any = undefined; expect(abortSignalAnyAvailable()).toBe(false); } finally { sigAny.any = origAny; }
    expect(abortSignalAnyAvailable()).toBe(true);
  });
  it('a 404 resolves [] and is negative-cached (one probe per session, never ../)', async () => {
    const urls: string[] = [];
    stubWindow('https://127.0.0.1:9/ipfs/bafyCID/');
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { urls.push(String(u)); return { ok: false, json: async () => ({}) }; }));
    expect(await fetchDynamicBootstrap()).toEqual([]);
    expect(await fetchDynamicBootstrap()).toEqual([]);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('/ipfs/bafyCID/bootstrap.json');
    expect(urls[0]).not.toContain('/ipfs/bootstrap.json');
  });

  // Lane-0 #29953712 (continuous rediscovery): a forced refresh
  // bypasses the session cache and REPLACES it, so rotated WT
  // certhashes are picked up without a page reload; the plain
  // fetch stays cached afterwards (no probe storm).
  it('refreshDynamicBootstrap forces a fresh probe and replaces the cache', async () => {
    const OLD = '/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiOLD/p2p/12D3KooW';
    const NEW = '/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiNEW/p2p/12D3KooW';
    const urls: string[] = [];
    stubWindow('https://127.0.0.1:9/ipfs/bafyCID/');
    let payload: unknown = { bootstrap: [OLD] };
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { urls.push(String(u)); return { ok: true, json: async () => payload }; }));
    expect(await fetchDynamicBootstrap()).toEqual([OLD]);
    expect(await fetchDynamicBootstrap()).toEqual([OLD]); // cached
    payload = { bootstrap: [NEW] };
    expect(await refreshDynamicBootstrap()).toEqual([NEW]);
    expect(await fetchDynamicBootstrap()).toEqual([NEW]); // cache replaced, no third probe
    expect(urls).toHaveLength(2);
    expect(lastDynamicBootstrapProbeMs()).not.toBeNull();
  });

  it('a rejected fetch resolves [] instead of throwing', async () => {
    stubWindow('https://127.0.0.1:9/');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    await expect(fetchDynamicBootstrap()).resolves.toEqual([]);
  });

  // #29953732 (discovery leg): start() awaits fetchDynamicBootstrap
  // BEFORE createLibp2p and the probe's only bound was the fetch
  // AbortSignal — a signal-ignoring fetch/res.json() strands boot at
  // CONNECTING forever (session cache stays pending, no node). The
  // probe now races a hard deadline (healthy timeout + grace):
  // in-time results pass through, expiry resolves [] so boot proceeds
  // on DEFAULT_BOOTSTRAP (:8453 WSS), and the wired sites are pinned.
  it('withDynamicBootstrapDeadline: in-time passes, hung probe bounds to [] (#29953732)', async () => {
    await expect(withDynamicBootstrapDeadline(async () => ['/wss'], 1000)).resolves.toEqual(['/wss']);
    const t0 = Date.now();
    await expect(withDynamicBootstrapDeadline(() => new Promise<string[]>(() => undefined), 2500, 40))
      .resolves.toEqual([]);
    expect(Date.now() - t0).toBeLessThan(2000); // bounded, not stranded
    expect(DYNAMIC_BOOTSTRAP_HARD_GRACE_MS).toBeGreaterThan(0);
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src.split('dynamicBootstrapCache = withDynamicBootstrapDeadline(() => probeDynamicBootstrap(timeoutMs), timeoutMs)').length - 1).toBe(2); // fetch + refresh sites
    expect(src).toContain('dynamic bootstrap probe hard deadline exceeded after');
  });

  it('a signal-ignoring fetch (hung res.json) resolves [] and caches [] (#29953732)', async () => {
    stubWindow('https://127.0.0.1:9/');
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: () => new Promise(() => undefined), // ignores abort signal forever
    })));
    const t0 = Date.now();
    await expect(fetchDynamicBootstrap(40)).resolves.toEqual([]);
    expect(Date.now() - t0).toBeLessThan(2000); // boot not stranded
    // Session cache settled [] like any failed probe — no re-probe storm.
    await expect(fetchDynamicBootstrap(40)).resolves.toEqual([]);
  });
});

// QA BUG-28 (#29953652): the pill player count is DERIVED inside
// refreshPeers from (roster ∪ direct-conns ∪ mesh/subscribers).
// Under SwiftShader/Kubo-forwarding load the transport sets can
// transiently read EMPTY while state messages keep flowing into the
// roster — QA @7138a09 captured the pill at CONNECTING/0 players/0
// relay in the same frame the scoreboard listed both tanks. The
// roster is reported by the app layer from signed `state` receipts
// and only shrinks via an explicit report, so it is the FLOOR
// (`playerPeerIds` unions; refreshPeers never replaces).
describe('playerPeerIds (BUG-28: roster is a floor, never erasable by transport sets)', () => {
  const ROSTER = '12D3KooWrosterPeer0000000000000000';
  const TRANSPORT = '12D3KooWtransportPeer00000000000';

  it('empty transport sets cannot erase a live roster (the QA error-context frame)', () => {
    expect(playerPeerIds([ROSTER], []).size).toBe(1);
    expect(playerPeerIds([ROSTER], new Set<string>()).size).toBe(1);
  });

  it('unions roster + transport, dedupes overlap, drops empties', () => {
    expect(playerPeerIds([ROSTER], [ROSTER, TRANSPORT, '']).size).toBe(2);
    expect(playerPeerIds([], [TRANSPORT]).size).toBe(1);
    expect(playerPeerIds([], []).size).toBe(0);
    expect(playerPeerIds([''], ['']).size).toBe(0);
  });

  it('an explicit empty roster report is the ONLY way the floor drops', () => {
    // Bye/prune paths call reportPlayers([]) — the count then honestly
    // falls to the transport-evidence remainder (also empty here).
    expect(playerPeerIds([], []).size).toBe(0);
  });
});

describe('classifyLinkQuality', () => {
  const liveRelay = { playerPeers: 1, liveStatePeers: 1, directWebrtcPeers: 0 };
  const relayEvidence: PeerConnEvidence = {
    peerId: 'player', transports: ['circuit-relay'], direct: false, directWebrtc: false,
    limited: true, limitSecondsLeft: LOW_RELAY_LIMIT_SECONDS, limitBytesLeft: null,
  };

  it('distinguishes an empty arena, unverified relayed peers, and simultaneous direct WebRTC joiners', () => {
    expect(classifyLinkQuality({ playerPeers: 0, liveStatePeers: 0, directWebrtcPeers: 0 })).toBe('none');
    // Relayed/ctrl-only peer with zero live gameplay state stays 'connecting'.
    expect(classifyLinkQuality({ playerPeers: 1, liveStatePeers: 0, directWebrtcPeers: 0 })).toBe('connecting');
    // Direct WebRTC established with acceptable RTT is playable even before first state frame (simultaneous joiners).
    expect(classifyLinkQuality({ playerPeers: 1, liveStatePeers: 0, directWebrtcPeers: 1, bestPeerRttMs: 40 })).toBe('good');
    expect(classifyLinkQuality({ playerPeers: 1, liveStatePeers: 0, directWebrtcPeers: 1, bestPeerRttMs: null })).toBe('good');
    // High RTT degrades even a direct link to 'poor'.
    expect(classifyLinkQuality({ playerPeers: 1, liveStatePeers: 0, directWebrtcPeers: 1, bestPeerRttMs: 500 })).toBe('poor');
  });

  it('uses the 250ms finite RTT boundary before checking for direct WebRTC', () => {
    expect(GOOD_LINK_MAX_RTT_MS).toBe(250);
    expect(classifyLinkQuality({ ...liveRelay, directWebrtcPeers: 1, bestPeerRttMs: 251 })).toBe('poor');
    for (const bestPeerRttMs of [250, null, NaN, Infinity]) {
      expect(classifyLinkQuality({ ...liveRelay, directWebrtcPeers: 1, bestPeerRttMs, connEvidence: [relayEvidence] })).toBe('good');
    }
  });

  it('flags live relayed gameplay only when a limited leg is at or below 25s or RTT is high', () => {
    expect(LOW_RELAY_LIMIT_SECONDS).toBe(25);
    expect(classifyLinkQuality({ ...liveRelay, connEvidence: [relayEvidence] })).toBe('poor');
    expect(classifyLinkQuality({ ...liveRelay, bestPeerRttMs: 251 })).toBe('poor');
    expect(classifyLinkQuality({ ...liveRelay, connEvidence: null })).toBe('good');
    for (const evidence of [
      { ...relayEvidence, limitSecondsLeft: 26 },
      { ...relayEvidence, limitSecondsLeft: null },
      { ...relayEvidence, limited: false },
      { ...relayEvidence, directWebrtc: true },
    ]) {
      expect(classifyLinkQuality({ ...liveRelay, connEvidence: [evidence] })).toBe('good');
    }
  });
});

describe('httpsOnlineTransport + transportLabel (BUG-36: HTTPS secure-transport contract)', () => {
  const ma = (s: string) => ({ toString: () => s });
  it('labels: circuit-relay wins over webrtc (BUG-12), WT/wss/ws distinct', () => {
    expect(transportLabel([ma('/dns4/x/tcp/8453/wss/p2p/ABC')])).toEqual(['wss']);
    expect(transportLabel([ma('/ip6/x/udp/4001/quic-v1/webtransport/certhash/aa/p2p/ABC')])).toEqual(['webtransport']);
    expect(transportLabel([ma('/ip6/x/tcp/4002/ws/p2p/ABC')])).toEqual(['ws']);
    expect(transportLabel([ma('/dns4/x/tcp/8453/wss/p2p/ABC/p2p-circuit/webrtc/p2p/DEF')])).toEqual(['circuit-relay']);
    expect(transportLabel([])).toEqual([]);
  });
  // #29956390: /tls/ws reads as secure `wss` (httpsOnlineTransport
  // accepts it) — labelling it bare `ws` would fail a relay-only
  // secure mesh on https pages.
  it('labels: /tls/ws is `wss`, plain /ws stays `ws` (#29956390)', () => {
    expect(transportLabel([ma('/ip4/143.47.53.175/tcp/443/tls/ws/p2p/ABC')])).toEqual(['wss']);
    expect(transportLabel([ma('/ip6/2603::1/tcp/443/tls/ws/p2p/ABC')])).toEqual(['wss']);
    expect(httpsOnlineTransport('wss')).toBe(true);
  });
  // #29953689: a webrtc-direct conn to Kubo (browser<->relay) carries
  // the full `…/webrtc-direct/certhash/…/p2p/<relay>` addr and contains
  // the `/webrtc` substring — the old label/readers counted it as a
  // proven direct browser<->browser DataChannel, so the pill + GAP-1
  // could read `webrtc` with zero player upgrade. Direct DCUtR conns
  // are `/webrtc/p2p/<peer>` (receiver) / `…/p2p-circuit/webrtc/p2p/…`
  // dial-form (dialer, labelled circuit-relay) — never webrtc-direct.
  it('labels: webrtc-direct is its own token, never `webrtc` (#29953689)', () => {
    const WRD = '/ip4/143.47.53.175/udp/4001/webrtc-direct/certhash/uEiX/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    expect(transportLabel([ma(WRD)])).toEqual(['webrtc-direct']);
    expect(transportLabel([ma(WRD), ma('/webrtc/p2p/DEF')])).toEqual(['webrtc-direct', 'webrtc']);
    expect(transportLabel([ma('/webrtc/p2p/DEF')])).toEqual(['webrtc']);
  });
  it('isDirectWebrtcConnAddr: DCUtR forms true; webrtc-direct/relayed/wss/WT false (#29953689)', () => {
    expect(isDirectWebrtcConnAddr('/webrtc/p2p/DEF')).toBe(true); // receiver form
    expect(isDirectWebrtcConnAddr('/webrtc')).toBe(true); // bare leg
    expect(isDirectWebrtcConnAddr('/ip4/143.47.53.175/udp/4001/webrtc-direct/certhash/uEiX/p2p/ABC')).toBe(false); // to Kubo
    expect(isDirectWebrtcConnAddr('/dns4/x/tcp/8453/wss/p2p/ABC/p2p-circuit/webrtc/p2p/DEF')).toBe(false); // relayed
    expect(isDirectWebrtcConnAddr('/dns4/x/tcp/8453/wss/p2p/ABC')).toBe(false);
    expect(isDirectWebrtcConnAddr('/ip6/x/udp/4001/quic-v1/webtransport/certhash/aa/p2p/ABC')).toBe(false);
    expect(isDirectWebrtcConnAddr('')).toBe(false);
    // the upgrade-completion readers route through the same predicate
    // via the BUG-39 safe accessors (never an unguarded .toString() scan)
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src.match(/isDirectWebrtcConnAddr\(connAddrString\(c\)\)/g)?.length).toBe(5); // +1: #29953767 diag collection; +2 Phase-1: currentDirectPeerIds + vicinity-evict scan (same BUG-39 safe accessor); summarizeConnEvidence reads via a local addr var (addrString path)
    expect(src).not.toMatch(/remoteAddr\.toString\(\)/);
    expect(src).not.toMatch(/remotePeer\.toString\(\)/);
  });
  // 120s-relay-limit diagnosis (#29953790): upstream Connection has
  // `direct` + `limits{seconds,bytes}` — NO `.limited`/`.transient`.
  // The summarizer pins: relayed+limited reads the live countdown;
  // direct WebRTC reads proven-direct WITHOUT limited; junk limits
  // (negative/NaN/string/bigint-negative) read null, never throw;
  // min-across-conns wins; unparseable peer ids are skipped; the
  // window probe + client method + status field exist (source pins).
  it('summarizeConnEvidence: relayed-limited countdown, direct-webrtc, junk limits (120s clue)', () => {
    const P1 = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const P2 = '12D3KooWQ9fGcS3xV5mN7pR2tY8wZ4aB6cD1eF3gH5jK7mN9pQ2rS4tU';
    const relayed = { remotePeer: P1, remoteAddr: `/dns4/x/tcp/8453/wss/p2p/ABC/p2p-circuit/webrtc/p2p/${P1}`, direct: false, limits: { seconds: 42, bytes: 1024n } };
    const relayedLate = { remotePeer: P1, remoteAddr: `/dns4/x/tcp/8453/wss/p2p/ABC/p2p-circuit/webrtc/p2p/${P1}`, direct: false, limits: { seconds: 3, bytes: 512n } };
    const directWrtc = { remotePeer: P2, remoteAddr: `/webrtc/p2p/${P2}`, direct: true };
    const out = summarizeConnEvidence([relayed, relayedLate, directWrtc]);
    expect(out).toHaveLength(2);
    const e1 = out.find((e) => e.peerId === canonicalPeerId(P1))!;
    expect(e1.transports).toEqual(['circuit-relay']);
    expect(e1.direct).toBe(false);
    expect(e1.directWebrtc).toBe(false);
    expect(e1.limited).toBe(true);
    expect(e1.limitSecondsLeft).toBe(3); // min countdown across conns (the leg about to die at the 120s cutoff)
    expect(e1.limitBytesLeft).toBe(512);
    const e2 = out.find((e) => e.peerId === canonicalPeerId(P2))!;
    expect(e2.direct).toBe(true);
    expect(e2.directWebrtc).toBe(true);
    expect(e2.limited).toBe(false);
    expect(e2.limitSecondsLeft).toBeNull();
    expect(e2.limitBytesLeft).toBeNull();
    // junk never throws, never fabricates a countdown
    const junk = summarizeConnEvidence([
      { remotePeer: P1, remoteAddr: '/webrtc', direct: 'yes', limits: { seconds: -5, bytes: -1n } },
      { remotePeer: P1, remoteAddr: '/webrtc', limits: { seconds: Number.NaN, bytes: 'lots' } },
      // canonicalPeerId passes unparseable ids through unchanged ('not-a-peer'
      // stays its own row — callers filter self/relay; the summarizer never drops)
      { remotePeer: 'not-a-peer', remoteAddr: '/webrtc' },
      { remoteAddr: '/webrtc' }, // no remotePeer → '' → skipped (the only drop)
    ] as never);
    expect(junk).toHaveLength(2);
    expect(junk[0].peerId).toBe(canonicalPeerId(P1));
    expect(junk[1].peerId).toBe('not-a-peer'); // pass-through spelling, never dropped
    expect(junk[0].direct).toBe(false); // 'yes' is not upstream true
    expect(junk[0].limited).toBe(true); // limits object present…
    expect(junk[0].limitSecondsLeft).toBeNull(); // …but unreadable values read null
    expect(junk[0].limitBytesLeft).toBeNull();
    expect(summarizeConnEvidence(null)).toEqual([]);
    expect(summarizeConnEvidence(undefined)).toEqual([]);
    expect(summarizeConnEvidence([])).toEqual([]);
    // wiring pins: status field + client method + window probe + stop cleanup
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('connEvidence?: PeerConnEvidence[]');
    expect(src).toContain('connEvidence(): PeerConnEvidence[]');
    expect(src).toContain('__tank2tankConnEvidence');
    expect(src).toContain('if (w.__tank2tankConnEvidence === probeConnEvidence) delete w.__tank2tankConnEvidence;');
    expect(src).toContain('export function summarizeConnEvidence');
  });
  it('accepts webtransport OR wss (either secure transport), rejects bare ws/circuit-relay/empty', () => {
    expect(httpsOnlineTransport('webtransport')).toBe(true);
    expect(httpsOnlineTransport('wss')).toBe(true);
    expect(httpsOnlineTransport('webtransport,wss')).toBe(true);
    expect(httpsOnlineTransport('circuit-relay,wss')).toBe(true);
    expect(httpsOnlineTransport('ws')).toBe(false);
    expect(httpsOnlineTransport('circuit-relay')).toBe(false);
    expect(httpsOnlineTransport('webrtc')).toBe(false);
    expect(httpsOnlineTransport('')).toBe(false);
  });
});

// BUG-39 (#29953694, QA @f2e9080 P2): the sky gateway peer logged
// `Cannot read properties of undefined (reading 'includes')` x2 during
// join — an uncaught pageerror that breaks the zero-error contract.
// Root cause class: join-time scans read libp2p values that settle
// AFTER the scan (an unset conn `remoteAddr`/`remotePeer`, a
// `status.transports` before first emit, an unsettled peerstore addr).
// Every pure predicate below must answer false/[]/null on the exact
// undefined/null inputs instead of throwing.
describe('BUG-39: undefined-safe addr/transports scans (never throw on unsettled values)', () => {
  const U = undefined as unknown as string;
  const N = null as unknown as string;
  it('addrString/connAddrString/connPeerIdString: unsettled -> "", settled -> string form', () => {
    expect(addrString(U)).toBe('');
    expect(addrString(N)).toBe('');
    expect(addrString('/webrtc/p2p/X')).toBe('/webrtc/p2p/X');
    expect(addrString({ toString: () => '/wss/p2p/Y' })).toBe('/wss/p2p/Y');
    expect(connAddrString(undefined)).toBe('');
    expect(connAddrString(null)).toBe('');
    expect(connAddrString({})).toBe('');
    expect(connAddrString({ remoteAddr: { toString: () => '/webrtc/p2p/Z' } })).toBe('/webrtc/p2p/Z');
    expect(connPeerIdString({})).toBe('');
    expect(connPeerIdString({ remotePeer: '12D3KooWABC' })).toBe('12D3KooWABC');
  });
  it('every pure addr predicate answers false/[]/null on undefined/null — never throws', () => {
    expect(isDirectWebrtcConnAddr(U)).toBe(false);
    expect(isDirectWebrtcConnAddr(N)).toBe(false);
    expect(transportLabel(undefined as unknown as never)).toEqual([]);
    expect(transportLabel([undefined as unknown as never])).toEqual([]);
    expect(httpsOnlineTransport(U)).toBe(false);
    expect(httpsOnlineTransport(N)).toBe(false);
    expect(isDirectUpgradeAddr(U, 'peer-a')).toBe(false);
    expect(isDirectUpgradeAddr(N, 'peer-a')).toBe(false);
    expect(circuitUpgradeAddr(U, 'peer-a')).toBeNull();
    expect(canAttemptUpgrade(undefined as unknown as never)).toBe(false);
    expect(canAttemptUpgradeDialable(undefined as unknown as never)).toBe(false);
    expect(canAttemptUpgrade([undefined as unknown as string])).toBe(false);
    expect(isCircuitListenUnderlayDialable(U, { webTransport: true, rtcPeerConnection: true })).toBe(false);
    expect(isInsecureWsAddr(U)).toBe(false);
    expect(shouldDenyDial(U, 'https:')).toBe(true); // unsettled addr is never dialled
    expect(usableBootstrap(undefined as unknown as never, 'https:')).toEqual([]);
    // settled values still classify exactly as before
    expect(isDirectWebrtcConnAddr('/webrtc/p2p/X')).toBe(true);
    expect(transportLabel([{ toString: () => '/webrtc/p2p/X' }])).toEqual(['webrtc']);
    expect(httpsOnlineTransport('wss')).toBe(true);
  });
  it('source guard: no unguarded .includes(/.split( receiver left in netClient.ts', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    // every `.includes(` receiver must be a guarded local: `s` (addrString-
    // coerced), `addr`/`v` (typeof-guarded), `labels`/`out` (module-built arrays),
    // `(ownAddrs ?? [])`, `protocols?.`, or an explicit `addrString(...)`
    // call — never a raw libp2p/status value. (The retry timer's old
    // `(status.transports ?? [])` scan was replaced by per-peer
    // selectPeersNeedingWebrtcUpgrade in the long-session fix.)
    for (const m of src.matchAll(/(\w+)\.includes\(/g)) {
      expect(['s', 'v', 'labels', 'out', 'addr'].includes(m[1]) || m[0].startsWith('addrString') || m[0].startsWith('protocols'), m[0]).toBe(true);
    }
    expect(src).not.toMatch(/\.remoteAddr\.toString|\.remotePeer\.toString/);
    expect(src).not.toContain('(status.transports ?? [])');
    expect(src).toContain('selectPeersNeedingWebrtcUpgrade(upgradeCandidates(), currentDirectPeerIds())');
    expect(src).not.toMatch(/transportsField\.split\(/);
    expect(src).not.toMatch(/\.remoteAddr\.toString\(/);
    expect(src).not.toMatch(/\.remotePeer\.toString\(/);
  });
});

// #29953696 (brief re-derivation proof): the Safari listen set must never carry
describe('Safari listen invariant sweep (#29953696: cross-product no-dead-listen)', () => {
  const RELAY_ID = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const mixed: readonly string[] = [
    DEFAULT_BOOTSTRAP[0],
    '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/' + RELAY_ID,
    '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/4002/ws/p2p/' + RELAY_ID,
    '/ip4/143.47.53.175/udp/4001/webrtc-direct/certhash/uEiX/p2p/' + RELAY_ID,
    `/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiX/p2p/${RELAY_ID}`,
    '/ip4/127.0.0.1/tcp/4001/p2p/' + RELAY_ID,
    'garbage',
    '',
  ];
  const matrix: ReadonlyArray<{ webTransport: boolean; rtcPeerConnection: boolean }> = [
    { webTransport: true, rtcPeerConnection: true },
    { webTransport: false, rtcPeerConnection: true },
    { webTransport: true, rtcPeerConnection: false },
    { webTransport: false, rtcPeerConnection: false },
  ];
  it('no builder ever emits a listen whose underlay this browser cannot open', () => {
    for (const caps of matrix) {
      for (const protocol of ['https:', 'http:', undefined] as const) {
        const sets = [
          nodeListenAddrs(mixed, protocol, caps),
          startupListenAddrs(mixed, protocol, caps),
          dialOnlyListenAddrs(caps),
          circuitListenAddrs(mixed, protocol, caps),
        ];
        for (const set of sets) {
          for (const a of set) {
            expect(a, `${a} caps=${JSON.stringify(caps)} proto=${protocol}`).not.toMatch(/\/webtransport(\/|$)/);
            expect(a, `${a} caps=${JSON.stringify(caps)} proto=${protocol}`).not.toMatch(/\/webrtc-direct(\/|$)/);
            if (!caps.rtcPeerConnection) expect(a).not.toBe('/webrtc');
            if (a.endsWith('/p2p-circuit') && a !== '/p2p-circuit') {
              expect(isCircuitListenUnderlayDialable(a, caps)).toBe(true);
            }
          }
          // Lane-0 #29953723: the hop=yes LATE-START selection (the
          // second listen path — hands addrs to transportManager.
          // listen) obeys the same invariant: no WT/RTCDIRECT
          // underlay anywhere in the matrix, and WT-absent×https
          // emits ONLY the :8453 WSS specific for Kubo.
          const deferred = [deferredSpecificListenAddrs(sets[3], RELAY_ID, caps), deferredSpecificListenAddrs(sets[0], RELAY_ID, caps)];
          for (const set of deferred) {
            for (const a of set) {
              expect(a).not.toMatch(/\/webtransport(\/|$)/);
              expect(a).not.toMatch(/\/webrtc-direct(\/|$)/);
              expect(isCircuitListenUnderlayDialable(a, caps)).toBe(true);
            }
          }
          if (!caps.webTransport && protocol === 'https:') {
            expect(deferredSpecificListenAddrs(sets[3], RELAY_ID, caps)).toEqual([
              '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/' + RELAY_ID + '/p2p-circuit',
            ]);
          }
        }
        // WT is never REQUIRED: with WT absent on https the only
        // specific reservation is the :8453 WSS one (and here the
        // ws:// leg is https-dropped, so exactly that WSS leg).
        if (!caps.webTransport && protocol === 'https:') {
          expect(circuitListenAddrs(mixed, 'https:', caps)).toEqual([
            '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/' + RELAY_ID + '/p2p-circuit',
          ]);
        }
      }
    }
  });
  // Lane-0 #29953712 (continuous rediscovery): the retry loop
  // re-probes the LIVE ./bootstrap.json (throttled) only while no
  // relay is connected, merging fresh addrs ahead of the current
  // list — rotated WT certhashes refresh without a page reload,
  // while explicit ?bootstrap= lists are never widened.
  it('dynamic bootstrap refresh: throttle predicate + merge semantics + wiring guard', () => {
    const WT_NEW = '/ip6/2603::9/udp/4001/quic-v1/webtransport/certhash/uEiNEW9/p2p/12D3KooW';
    const WSS = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooW';
    const WS = '/ip6/2603::1/tcp/4002/ws/p2p/12D3KooW';
    const FULL = { webTransport: true, rtcPeerConnection: true };
    const NO_WT = { webTransport: false, rtcPeerConnection: true };
    // Throttle: never-probed is always due; interval gates re-probes.
    expect(DYNAMIC_BOOTSTRAP_REFRESH_MS).toBe(600_000);
    expect(claimDynamicBootstrapRefresh(null, 1_000_000)).toBe(true);
    expect(claimDynamicBootstrapRefresh(undefined, 1_000_000)).toBe(true);
    expect(claimDynamicBootstrapRefresh(1_000_000, 1_000_000 + DYNAMIC_BOOTSTRAP_REFRESH_MS - 1)).toBe(false);
    expect(claimDynamicBootstrapRefresh(1_000_000, 1_000_000 + DYNAMIC_BOOTSTRAP_REFRESH_MS)).toBe(true);
    expect(claimDynamicBootstrapRefresh(Number.NaN, 1_000_000)).toBe(true);
    // Merge: fresh addrs ahead, deduped, re-filtered through the one
    // choke point (https drops ws; WT-absent drops WT; empty = unchanged).
    expect(mergeDynamicBootstrap([WSS], [WT_NEW, WSS], 'https:', FULL)).toEqual([WT_NEW, WSS]);
    expect(mergeDynamicBootstrap([WSS], [WT_NEW], 'https:', NO_WT)).toEqual([WSS]);
    expect(mergeDynamicBootstrap([WSS], [WS], 'https:', FULL)).toEqual([WSS]);
    expect(mergeDynamicBootstrap([WSS], [], 'https:', FULL)).toEqual([WSS]);
    expect(mergeDynamicBootstrap([WSS], null, 'https:', FULL)).toEqual([WSS]);
    expect(mergeDynamicBootstrap([WSS], [''], 'https:', FULL)).toEqual([WSS]);
    // Wiring: retry loop refreshes ONLY behind the relayPeers===0 gate
    // and the explicit-bootstrap guard, via the throttled claim.
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('claimDynamicBootstrapRefresh(lastDynamicBootstrapProbeMs(), Date.now())');
    expect(src).toContain('if (!explicitBootstrap && claimDynamicBootstrapRefresh');
    expect(src).toContain('const merged = mergeDynamicBootstrap(bootstrapList, fresh, pageProtocol, browserCaps);');
    expect(src).toContain('bootstrapList = mergeDynamicBootstrap(bootstrapList, dyn, pageProtocol, browserCaps);');
  });
  it('AbortSignal.reason shim re-export (#29953721): native getter is a strict no-op', () => {
    expect(abortSignalReasonAvailable()).toBe(true);
    const before = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'reason')?.get;
    expect(installAbortSignalReasonShim()).toBe(true);
    expect(Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'reason')?.get).toBe(before);
  });
  it('deferredSpecificListenAddrs (#29953723): relay match canonical, underlay re-checked, bare/garbage never emit', () => {
    const RELAY = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const OTHER = '12D3KooWQ9fGcS3xV5mN7pR2tY8wZ4aB6cD1eF3gH5jK7mN9pQ2rS4tU';
    const WSS = `/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/${RELAY}`;
    const WT = `/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiX/p2p/${RELAY}`;
    const WRTCD = `/ip6/2603::1/udp/4001/webrtc-direct/certhash/uEiX/p2p/${RELAY}`;
    const FULL = { webTransport: true, rtcPeerConnection: true };
    const NO_WT = { webTransport: false, rtcPeerConnection: true };
    const cidForm = CID.createV1(0x72, peerIdFromString(RELAY).toMultihash()).toString();
    // WSS specific for THIS relay emits on every caps matrix; CID-form
    // relayId collapses to the same relay (BUG-11 spelling class).
    for (const caps of [FULL, NO_WT, { webTransport: true, rtcPeerConnection: false }, { webTransport: false, rtcPeerConnection: false }]) {
      expect(deferredSpecificListenAddrs([`${WSS}/p2p-circuit`], RELAY, caps)).toEqual([`${WSS}/p2p-circuit`]);
      expect(deferredSpecificListenAddrs([`${WSS}/p2p-circuit`], cidForm, caps)).toEqual([`${WSS}/p2p-circuit`]);
    }
    // Defence in depth: faculty WT/RTCDIRECT specifics are refused
    // even when the global exists (builder regression cannot leak
    // a dead-underlay late-start listen through this selector).
    expect(deferredSpecificListenAddrs([`${WT}/p2p-circuit`], RELAY, FULL)).toEqual([]);
    expect(deferredSpecificListenAddrs([`${WRTCD}/p2p-circuit`], RELAY, FULL)).toEqual([]);
    expect(deferredSpecificListenAddrs([`${WT}/p2p-circuit`], RELAY, NO_WT)).toEqual([]);
    // Wrong relay / bare discovery / garbage / unsettled never emit.
    expect(deferredSpecificListenAddrs([`${WSS}/p2p-circuit`], OTHER, FULL)).toEqual([]);
    expect(deferredSpecificListenAddrs(['/p2p-circuit'], RELAY, FULL)).toEqual([]);
    expect(deferredSpecificListenAddrs(['', 'garbage', undefined as never], RELAY, FULL)).toEqual([]);
    expect(deferredSpecificListenAddrs(null, RELAY, FULL)).toEqual([]);
    expect(deferredSpecificListenAddrs([`${WSS}/p2p-circuit`], '', FULL)).toEqual([]);
    // Dedup + mixed https user shape (WT-first defaults): WT-absent
    // keeps exactly the :8453 WSS specific.
    expect(deferredSpecificListenAddrs([`${WT}/p2p-circuit`, `${WSS}/p2p-circuit`, `${WSS}/p2p-circuit`], RELAY, NO_WT)).toEqual([`${WSS}/p2p-circuit`]);
    // Wiring: start() late-starts through THIS selector, never an
    // inline regex filter (the pre-#29953723 shape).
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('deferredSpecificListenAddrs(circuitListenAddrs(bootstrapList, pageProtocol, browserCaps), relayIdStr, browserCaps)');
    // exactly one late-start call site (the selector body is the only
    // relay-id regex — the pre-#29953723 inline `.filter` is gone)
    expect(src.match(/deferredSpecificListenAddrs\(circuitListenAddrs/g)?.length).toBe(1);
  });
  it('source guard: NO_FATAL + capability-gated registration on BOTH createLibp2p calls', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src.match(/faultTolerance: FaultTolerance\.NO_FATAL/g)?.length).toBe(2);
    expect(src.match(/createLibp2p\(/g)?.length).toBe(2);
    expect(src).toContain('listen: startupListenAddrs(bootstrapList, pageProtocol, browserCaps)');
    expect(src).toContain('transports: browserTransports({');
    expect(src).toContain('addresses: { listen: dialOnlyListenAddrs(browserCaps) }');
    expect(src).not.toContain('addresses: { listen: bootstrapList');
  });
  // #29953739 (TOP Safari residual — last ungated leg): the
  // non-transport stack (noise/yamux/discovery/identify/gossipsub)
  // was built BARE around createLibp2p — a throwing factory there
  // aborted node creation before NO_FATAL (listen failures only)
  // could apply, the same node-never-starts class one frame out.
  // safeLibp2pStack drops only the throwing leg (named warn);
  // start()'s post-start pubsub wiring is optional-chained so a
  // dropped gossipsub leg cannot crash the started node.
  it('#29953739: safeLibp2pStack drops only throwing legs, never aborts createLibp2p', () => {
    const lines: string[] = [];
    const warn = (l: string) => lines.push(l);
    const ok = safeLibp2pStack({
      connectionEncrypters: () => 'noise' as const,
      streamMuxers: () => 'yamux' as const,
      peerDiscovery: () => ['boot', 'ppd'] as const as unknown as string[],
      services: { identify: () => 'id' as const, pubsub: () => 'gs' as const },
    }, warn);
    expect(ok.connectionEncrypters).toEqual(['noise']);
    expect(ok.streamMuxers).toEqual(['yamux']);
    expect(ok.peerDiscovery).toEqual(['boot', 'ppd']);
    expect(ok.services).toEqual({ identify: 'id', pubsub: 'gs' });
    expect(lines).toHaveLength(0);
    const bad = safeLibp2pStack({
      connectionEncrypters: () => { throw new Error('noise boom'); },
      streamMuxers: () => 'yamux' as const,
      peerDiscovery: () => { throw new Error('disc boom'); },
      services: { identify: () => 'id' as const, pubsub: () => { throw new Error('gs boom'); } },
    }, warn);
    expect(bad.connectionEncrypters).toEqual([]);
    expect(bad.streamMuxers).toEqual(['yamux']);
    expect(bad.peerDiscovery).toEqual([]);
    expect(bad.services).toEqual({ identify: 'id' });
    expect(lines.some((l) => l.includes('[netClient] noise transport unavailable') && l.includes('noise boom'))).toBe(true);
    expect(lines.some((l) => l.includes('[netClient] peer-discovery transport unavailable') && l.includes('disc boom'))).toBe(true);
    expect(lines.some((l) => l.includes('[netClient] pubsub transport unavailable') && l.includes('gs boom'))).toBe(true);
    // Every leg throws → empty stack surfaces (libp2p still builds a
    // dial-less node surface instead of dying at construction).
    const allBad = safeLibp2pStack({
      connectionEncrypters: () => { throw new Error('x'); },
      streamMuxers: () => { throw new Error('x'); },
      peerDiscovery: () => { throw new Error('x'); },
      services: { identify: () => { throw new Error('x'); }, pubsub: () => { throw new Error('x'); } },
    }, warn);
    expect(allBad).toEqual({ connectionEncrypters: [], streamMuxers: [], peerDiscovery: [], services: {} });
    // Wiring: start() builds the stack through safeLibp2pStack and
    // consumes it — no bare factory invocation remains on the
    // construction path.
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('const stack = safeLibp2pStack({');
    expect(src).not.toContain('connectionEncrypters: [noise()]');
    expect(src).not.toContain('streamMuxers: [yamux()]');
    expect(src).not.toContain('identify: identify(),');
    expect(src).not.toContain('pubsubPeerDiscoveryFactory');
    expect(src).toContain("pubsub?.subscribe?.(topic)");
    // #29953740: the POST-start wiring must optional-chain the
    // service read itself — a gossipsub leg dropped by
    // safeLibp2pStack makes node.services.pubsub undefined, and the
    // old bare `pubsub.addEventListener?.(...)` (only the METHOD was
    // optional-chained) threw synchronously inside start() AFTER
    // createLibp2p succeeded, recreating the node-never-starts
    // shape on exactly the exotic-engine surface #29953739 saves.
    // Every pubsub deref is now pubsub?.… and no bare read remains.
    expect(src).toContain("pubsub?.addEventListener?.('message'");
    expect(src).not.toContain("pubsub.addEventListener?.('message'");
    expect(src).not.toContain('pubsub.getSubscribers?.');
    expect(src).not.toContain('pubsub.getMeshPeers?.');
    expect(src).not.toContain('pubsub.unsubscribe(topic)');
    expect(src).toContain('pubsub?.unsubscribe?.(topic)');
    expect(src).toContain('pubsub?.getSubscribers?.(topic)');
    expect(src).toContain('pubsub?.getMeshPeers?.(topic)');
    // #29953746: publish read stays optional-chained; the call itself
    // is raced (see withPublishDeadline test) so no bare await remains.
    expect(src).toContain('if (pubsub?.publish)');
    expect(src).toContain('await withPublishDeadline(async () => { await pubsub.publish(targetTopic, encodeMessageBinary(msg)); })'); // #29953770: routed topic (plain default, shard for state+oracle)
  });
  // #29953749 (TOP Safari residual, post-start pubsub leg): the
  // #29953740 `?.` chains guard a MISSING pubsub, but the PRESENT
  // service was invoked bare synchronously inside start() AFTER
  // createLibp2p succeeded — a synchronously-throwing subscribe /
  // addEventListener on an exotic engine threw out of start() with
  // the node live, recreating the node-never-starts shape one frame
  // in. Every wiring leg now routes through safePubsubWire.
  it('#29953749: safePubsubWire drops only the throwing leg, never throws out of start()', () => {
    const lines: string[] = [];
    const warn = (l: string) => lines.push(l);
    let ran = false;
    expect(safePubsubWire('subscribe', () => { ran = true; }, warn)).toBe(true);
    expect(ran).toBe(true);
    expect(lines).toHaveLength(0);
    expect(safePubsubWire('subscribe', () => { throw new Error('subscribe boom'); }, warn)).toBe(false);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('[netClient] pubsub wiring subscribe failed');
    expect(lines[0]).toContain('subscribe boom');
    expect(lines[0]).toContain('continuing dial-only');
    // Non-Error throws are stringified, never re-thrown.
    expect(safePubsubWire('addEventListener(message)', () => { throw 'raw string throw'; }, warn)).toBe(false);
    expect(lines[1]).toContain('raw string throw');
    // Siblings survive a throwing leg: each call is independent.
    const done: string[] = [];
    expect(safePubsubWire('subscribe', () => { throw new Error('x'); }, warn)).toBe(false);
    expect(safePubsubWire('addEventListener(message)', () => { done.push('msg'); }, warn)).toBe(true);
    expect(done).toEqual(['msg']);
    // Wiring: all post-create legs (5 + 2 spatial, #29953770) route through the guard and
    // no bare invocation remains in start().
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain("safePubsubWire('subscribe', () => pubsub?.subscribe?.(topic))");
    expect(src).toContain("safePubsubWire('addEventListener(message)', () => pubsub?.addEventListener?.('message'");
    expect(src).toContain("safePubsubWire('addEventListener(subscription-change)'");
    expect(src).toContain("safePubsubWire('addEventListener(gossipsub:graft)'");
    expect(src).toContain("safePubsubWire('addEventListener(gossipsub:prune)'");
    // exactly eight call sites: the five post-create legs above + the two
    // spatial sync legs (#29953770) + the Phase-1 CTRL_TOPIC subscribe
    expect(src.match(/safePubsubWire\('/g)?.length).toBe(8);
    expect(src).not.toContain("\n      pubsub?.subscribe?.(topic);");
    expect(src).not.toContain("\n      pubsub?.addEventListener?.('message'");
  });
});

// Expansion-kind dedup (#29953764 Lane 0): claim-at-boundary rules per
// kind — wallHit/fx (peerId, seq), wallDown (once per wallId), ram
// (attacker, victim, seq under the ram: keyspace; unstamped → windowed
// legacy claim), entity (authority, entityId monotonic seq).
describe('expansion dedup (#29953764: wallHit/wallDown/ram/entity/fx)', () => {
  const A = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const B = '12D3KooWQ9fGcS3xV5mN7pR2tY8wZ4aB6cD1eF3gH5jK7mN9pQ2rS4tU';

  it('claimWallHitSeq / claimFxSeq dedupe (peerId, seq) and fail closed', () => {
    const wh: Map<string, Set<number>> = new Map();
    expect(claimWallHitSeq(wh, A, 7)).toBe(true);
    expect(claimWallHitSeq(wh, A, 7)).toBe(false); // relay re-delivery of the same shell impact
    expect(claimWallHitSeq(wh, A, 8)).toBe(true); // next shot
    expect(claimWallHitSeq(wh, B, 7)).toBe(true); // other shooter, same counter value
    expect(claimWallHitSeq(wh, '', 9)).toBe(false);
    expect(claimWallHitSeq(wh, A, NaN)).toBe(false);
    const fx: Map<string, Set<number>> = new Map();
    expect(claimFxSeq(fx, A, 1)).toBe(true);
    expect(claimFxSeq(fx, A, 1)).toBe(false);
    expect(claimFxSeq(fx, A, Infinity)).toBe(false);
  });

  it('claimWallDown admits once per wallId, drops every repeat, fails closed', () => {
    const seen: WallDownTracker = new Set();
    expect(claimWallDown(seen, 'w:0,0:h:6:0')).toBe(true);
    expect(claimWallDown(seen, 'w:0,0:h:6:0')).toBe(false); // direct + relay legs
    expect(claimWallDown(seen, 'w:0,0:v:6:3')).toBe(true); // different segment
    expect(claimWallDown(seen, '')).toBe(false);
    expect(claimWallDown(seen, 'x'.repeat(257))).toBe(false);
    expect(claimWallDown(seen, 42 as unknown as string)).toBe(false);
  });

  it('claimRamSeq separates the ram keyspace from hit seqs', () => {
    const hits: HitSeqTracker = new Map();
    const rams: HitSeqTracker = new Map();
    expect(claimHitSeq(hits, A, B, 10)).toBe(true);
    expect(claimRamSeq(rams, A, B, 10)).toBe(true); // same seq value, different claim kind
    expect(claimRamSeq(rams, A, B, 10)).toBe(false); // duplicate ram claim
    expect(claimRamSeq(rams, A, B, 11)).toBe(true);
    expect(claimRamSeq(rams, B, A, 10)).toBe(true); // reversed roles
    expect(claimRamSeq(rams, A, B, undefined)).toBe(true); // legacy: boundary windowed claim owns it
    // windowed legacy leg (what the boundary routes unstamped rams to):
    const legacy: LegacyHitTracker = new Map();
    expect(claimLegacyHitSeq(legacy, `ram:${A}`, B, 1000)).toBe(true);
    expect(claimLegacyHitSeq(legacy, `ram:${A}`, B, 1200)).toBe(false); // inside window: DUPLICATE leg delivery
    expect(claimLegacyHitSeq(legacy, `ram:${A}`, B, 2500)).toBe(true); // a genuinely later ram
    expect(claimLegacyHitSeq(legacy, A, B, 1100)).toBe(true); // hit keyspace untouched by the ram window
  });

  it('claimEntitySeq is monotonic per (authority, entityId), order-independent across entities', () => {
    const seen: EntitySeqTracker = new Map();
    expect(claimEntitySeq(seen, A, 'boss-1', 5)).toBe(true);
    expect(claimEntitySeq(seen, A, 'boss-1', 5)).toBe(false); // duplicate snapshot
    expect(claimEntitySeq(seen, A, 'boss-1', 4)).toBe(false); // stale (delayed) snapshot must not rewind
    expect(claimEntitySeq(seen, A, 'boss-1', 6)).toBe(true);
    expect(claimEntitySeq(seen, A, 'boss-2', 1)).toBe(true); // own ladder per entity
    expect(claimEntitySeq(seen, B, 'boss-1', 1)).toBe(true); // second authority starts its own ladder (transfer)
    expect(claimEntitySeq(seen, '', 'boss-1', 9)).toBe(false);
    expect(claimEntitySeq(seen, A, '', 9)).toBe(false);
    expect(claimEntitySeq(seen, A, 'boss-1', NaN)).toBe(false);
    expect(claimEntitySeq(seen, A, 'boss-1', -1)).toBe(false);
    expect(claimEntitySeq(seen, A, 'boss-1', 7)).toBe(true); // garbage never claimed a slot
  });
});

// Lane-0 #29953770 (S2 leg 1): flood→mesh flip + spatial sharding infra.
// Product gossipsub opts are ONE pinned constant (floodPublish:false —
// O(topic) fan-out per publish at 1,000 clients was the S2 gate risk);
// spatial routing is OPT-IN via NetClientOptions.spatialPosition and
// defaults to today's single-topic behaviour.
describe('S2 gossipsub commute (#29953770): GOSSIPSUB_OPTS + spatial sharding', () => {
  it('GOSSIPSUB_OPTS pins floodPublish:false + bounded mesh degrees', () => {
    expect(GOSSIPSUB_OPTS.floodPublish).toBe(false);
    expect(GOSSIPSUB_OPTS.allowPublishToZeroTopicPeers).toBe(true);
    expect(GOSSIPSUB_OPTS.emitSelf).toBe(false);
    expect(GOSSIPSUB_OPTS.doPX).toBe(false);
    // Mesh degrees: D within [Dlo, Dhi], Dout < Dlo (upstream invariants).
    expect(GOSSIPSUB_OPTS.D).toBe(6);
    expect(GOSSIPSUB_OPTS.Dlo).toBeLessThanOrEqual(GOSSIPSUB_OPTS.D);
    expect(GOSSIPSUB_OPTS.D).toBeLessThanOrEqual(GOSSIPSUB_OPTS.Dhi);
    expect(GOSSIPSUB_OPTS.Dout).toBeLessThan(GOSSIPSUB_OPTS.Dlo);
    expect(GOSSIPSUB_OPTS.Dhi).toBe(12);
    expect(GOSSIPSUB_OPTS.Dlazy).toBe(6);
  });

  it('spatialTopicFor / spatialTopicsFor: deterministic shards + 3x3 neighbourhood', () => {
    expect(SPATIAL_SHARD_WORLD).toBe(96);
    expect(spatialTopicFor(0, 0)).toBe('tank2tank/v1/s/0,0');
    expect(spatialTopicFor(95.9, -0.1)).toBe('tank2tank/v1/s/0,-1');
    expect(spatialTopicFor(96, 96)).toBe('tank2tank/v1/s/1,1');
    expect(spatialTopicFor(-96, -97)).toBe('tank2tank/v1/s/-1,-2');
    // invalid coords fall back to shard 0,0 (never a throw / NaN topic)
    expect(spatialTopicFor(NaN, Infinity)).toBe('tank2tank/v1/s/0,0');
    // every peer in a shard computes the same topic (agreement)
    expect(spatialTopicFor(10, 10)).toBe(spatialTopicFor(90, 90));
    const nb = spatialTopicsFor(100, 100);
    expect(nb).toHaveLength(9);
    expect(nb).toContain('tank2tank/v1/s/1,1'); // centre
    expect(nb).toContain('tank2tank/v1/s/0,0'); // corners included
    expect(nb).toContain('tank2tank/v1/s/2,2');
    expect(new Set(nb).size).toBe(9);
    // symmetry: a peer in the neighbouring shard subscribes BACK to ours
    expect(spatialTopicsFor(150, 100)).toContain('tank2tank/v1/s/1,1');
  });

  it('spatialSubscriptionDiff adds only new, removes only departed', () => {
    const cur = new Set(['a', 'b', 'c']);
    expect(spatialSubscriptionDiff(cur, ['b', 'c', 'd'])).toEqual({ add: ['d'], remove: ['a'] });
    expect(spatialSubscriptionDiff(cur, ['a', 'b', 'c'])).toEqual({ add: [], remove: [] });
    expect(spatialSubscriptionDiff(new Set<string>(), ['x'])).toEqual({ add: ['x'], remove: [] });
    expect(spatialSubscriptionDiff(cur, [])).toEqual({ add: [], remove: ['a', 'b', 'c'] });
  });

  it('wiring: start() builds pubsub from GOSSIPSUB_OPTS (no bare floodPublish remains)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('...GOSSIPSUB_OPTS,');
    expect(src).toContain('floodPublish: false,');
    expect(src).not.toContain('floodPublish: true');
  });

  it('wiring: spatial routing is cold-start-safe (shard only once meshed, plain-topic fallback)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    // option + oracle guards
    expect(src).toContain('spatialPosition?:');
    expect(src).toContain('} else if (spatialPosition) {');
    // Shard subscribers can appear before GossipSub grafts the mesh.
    expect(src).toContain('const shardTopic = spatialTopicFor(pos.x, pos.z, spatialShardWorld);');
    expect(src).not.toContain('getSubscribers?.(shardTopic)');
    // First-join one-way visibility: `state` switches to the shard ONLY
    // via shouldRouteExclusivelyToSpatialShard (all known players
    // direct + live-state confirmed); event kinds keep the legacy
    // mesh>0 gate, and a low-rate plain-topic beacon mirrors state
    // while the shard mesh covers fewer peers than we know.
    expect(src).toContain('const exclusiveShard = shouldRouteExclusivelyToSpatialShard({');
    expect(src).toContain('} else if (shouldRouteToSpatialShard(pubsub?.getMeshPeers?.(shardTopic)?.length ?? 0)) targetTopic = shardTopic;');
    expect(src).toContain('if (shardMeshPeers < status.playerPeers && shouldSendTopicStateBeacon(lastTopicStateBeaconMs, nowMs))');
    expect(src).toContain('beaconTopic = topic;');
    expect(src).not.toContain('msg.kind === \'state\' && shouldRouteToSpatialShard');
    // control kinds → CTRL_TOPIC, bye → plain topic, binary encoding on publish
    expect(src).toContain("msg.kind === 'greeter' || msg.kind === 'peerIntro' || msg.kind === 'upgradeManifest'");
    expect(src).toContain('targetTopic = CTRL_TOPIC;');
    expect(src).toContain("msg.kind === 'bye'");
    expect(src).toContain('await pubsub.publish(targetTopic, encodeMessageBinary(msg))');
    expect(src).toContain('encodeMessageBinary');
    // subscriptions sync on start + 1Hz timer, cleared on stop
    expect(src).toContain('syncSpatialSubscriptions(pubsub)');
    expect(src).toContain('clearInterval(spatialTimer)');
    // topicJoined stays the plain-topic subscribe verdict (join gate unchanged)
    expect(src).toContain('topicJoined: topicWired');
    // CTRL_TOPIC subscribed alongside the game topic, unsubscribed on stop
    expect(src).toContain("safePubsubWire('subscribe(ctrl)', () => pubsub?.subscribe?.(CTRL_TOPIC))");
    expect(src).toContain('pubsub?.unsubscribe?.(CTRL_TOPIC)');
    // Ctrl-only Kubo compatibility: CTRL_TOPIC contributes to topicPeers
    // and discovered/CTRL peers feed WebRTC upgrade retries before any
    // gameplay `state` crosses Kubo.
    expect(src).toContain('pubsub?.getSubscribers?.(CTRL_TOPIC)');
    // Long-session fix: the retry loop now selects per-peer via
    // selectPeersNeedingWebrtcUpgrade (the old transports-wide
    // `!includes('webrtc')` gate latched off once ANY peer went
    // direct, stranding later joiners) — the loop shape is pinned
    // in the long-session describe below.
    expect(src).toContain('selectPeersNeedingWebrtcUpgrade(upgradeCandidates(), currentDirectPeerIds())');
  });

  it('uses the game topic until the shard has a mesh peer', () => {
    expect(shouldRouteToSpatialShard(0)).toBe(false);
    expect(shouldRouteToSpatialShard(1)).toBe(true);
  });

  // First-join one-way visibility ("I could see him, he couldn't see
  // me"): a veteran must NOT switch `state` exclusively to its shard
  // topic while any known player is still Kubo-relayed / unconfirmed
  // — Kubo forwards `tank2tank/v1` but NOT shard topics, so switching
  // early made the veteran invisible to the newcomer until rejoin.
  describe('shouldRouteExclusivelyToSpatialShard (first-join one-way visibility)', () => {
    const ALL_DIRECT = { shardMeshPeers: 2, playerPeers: 2, directWebrtcPeers: 2, liveStatePeers: 2 };

    it('allows the exclusive shard switch only when shard-meshed + every player peer direct + live-state confirmed', () => {
      expect(shouldRouteExclusivelyToSpatialShard(ALL_DIRECT)).toBe(true);
      // counts may EXCEED playerPeers (extra direct/live evidence) — still true
      expect(shouldRouteExclusivelyToSpatialShard({ shardMeshPeers: 5, playerPeers: 2, directWebrtcPeers: 3, liveStatePeers: 4 })).toBe(true);
      expect(shouldRouteExclusivelyToSpatialShard({ shardMeshPeers: 1, playerPeers: 1, directWebrtcPeers: 1, liveStatePeers: 1 })).toBe(true);
    });

    it('a relayed peer blocks the switch (directWebrtcPeers < playerPeers) — the core one-way bug', () => {
      // Veteran A is shard-meshed, newcomer B is still relayed via Kubo:
      // A must keep publishing on tank2tank/v1 so B can see A.
      expect(shouldRouteExclusivelyToSpatialShard({ shardMeshPeers: 1, playerPeers: 1, directWebrtcPeers: 0, liveStatePeers: 1 })).toBe(false);
      expect(shouldRouteExclusivelyToSpatialShard({ shardMeshPeers: 3, playerPeers: 3, directWebrtcPeers: 2, liveStatePeers: 3 })).toBe(false);
    });

    it('unconfirmed live state blocks the switch (liveStatePeers < playerPeers)', () => {
      expect(shouldRouteExclusivelyToSpatialShard({ shardMeshPeers: 2, playerPeers: 2, directWebrtcPeers: 2, liveStatePeers: 1 })).toBe(false);
      expect(shouldRouteExclusivelyToSpatialShard({ shardMeshPeers: 2, playerPeers: 2, directWebrtcPeers: 2, liveStatePeers: 0 })).toBe(false);
    });

    it('no shard mesh (or no known players) blocks the switch', () => {
      expect(shouldRouteExclusivelyToSpatialShard({ shardMeshPeers: 0, playerPeers: 2, directWebrtcPeers: 2, liveStatePeers: 2 })).toBe(false);
      expect(shouldRouteExclusivelyToSpatialShard({ shardMeshPeers: 1, playerPeers: 0, directWebrtcPeers: 0, liveStatePeers: 0 })).toBe(false);
      expect(shouldRouteExclusivelyToSpatialShard({ shardMeshPeers: 0, playerPeers: 0, directWebrtcPeers: 0, liveStatePeers: 0 })).toBe(false);
    });

    it('invalid / negative / non-finite inputs fail closed (keep plain-topic publishing)', () => {
      const bad: unknown[] = [
        { ...ALL_DIRECT, shardMeshPeers: -1 },
        { ...ALL_DIRECT, playerPeers: -2 },
        { ...ALL_DIRECT, directWebrtcPeers: -1 },
        { ...ALL_DIRECT, liveStatePeers: -1 },
        { ...ALL_DIRECT, shardMeshPeers: NaN },
        { ...ALL_DIRECT, playerPeers: Infinity },
        { ...ALL_DIRECT, directWebrtcPeers: NaN },
        { ...ALL_DIRECT, liveStatePeers: Infinity },
        { shardMeshPeers: 1, playerPeers: 1, directWebrtcPeers: 1 }, // liveStatePeers missing
        { shardMeshPeers: 1 }, {}, null, undefined, 42, 'x', [],
      ];
      for (const input of bad) {
        expect(shouldRouteExclusivelyToSpatialShard(input as never), String(input)).toBe(false);
      }
      // a neighbouring valid input still passes — junk never poisoned anything
      expect(shouldRouteExclusivelyToSpatialShard(ALL_DIRECT)).toBe(true);
    });
  });

  describe('shouldSendTopicStateBeacon (plain-topic state mirror)', () => {
    it('pins the default interval at 2s (max one beacon per 2_000ms)', () => {
      expect(TOPIC_STATE_BEACON_INTERVAL_MS).toBe(2_000);
    });

    it('first beacon (never sent) is due immediately; repeats are rate-limited', () => {
      expect(shouldSendTopicStateBeacon(-Infinity, 0)).toBe(true);
      expect(shouldSendTopicStateBeacon(1_000, 1_000)).toBe(false);
      expect(shouldSendTopicStateBeacon(1_000, 2_999)).toBe(false);
      expect(shouldSendTopicStateBeacon(1_000, 3_000)).toBe(true);
      expect(shouldSendTopicStateBeacon(1_000, 60_000)).toBe(true);
    });

    it('honours an explicit interval and fails closed on junk clocks / backwards time', () => {
      expect(shouldSendTopicStateBeacon(1_000, 1_500, 500)).toBe(true);
      expect(shouldSendTopicStateBeacon(1_000, 1_499, 500)).toBe(false);
      expect(shouldSendTopicStateBeacon(NaN, 10_000)).toBe(false);
      expect(shouldSendTopicStateBeacon(1_000, NaN)).toBe(false);
      expect(shouldSendTopicStateBeacon(1_000, Infinity)).toBe(false);
      expect(shouldSendTopicStateBeacon(1_000, 5_000, -1)).toBe(false);
      expect(shouldSendTopicStateBeacon(1_000, 5_000, NaN)).toBe(false);
      expect(shouldSendTopicStateBeacon(5_000, 1_000)).toBe(false); // clock went backwards: never spam
    });
  });

  it('wiring: immediate shard sync on player peer:connect + CTRL presence warm for late joiners', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    // peer:connect — non-bootstrap player → syncSpatialSubscriptions now
    expect(src).toContain("node.addEventListener('peer:connect', (evt) => {");
    expect(src).toContain('if (spatialPosition && peerId && !bootstrapPeerIds.has(peerId) && node) {');
    // peer:discovery newcomer (<3 direct, cooldown-gated) → CTRL presence
    expect(src).toContain('shouldSendColdStartPresence(lastColdStartPresenceMs, Date.now())');
    expect(src).toContain('currentDirectPeerIds().length < 3 && shouldSendColdStartPresence(lastColdStartPresenceMs, Date.now())');
    // greeter-triggered twin (any case, not only the initiator leg)
    expect(src).toContain("if (bound.msg.kind === 'greeter') {");
  });

  // Phase-1: spatial sharding DEFAULT ON. Only the explicit kill
  // switch (VITE_SPATIAL_SHARDING='0'|'false') disables it — unset or
  // malformed values stay enabled (cold-start-safe routing makes
  // default-on partition-free).
  it('spatialShardingEnabled: default ON, explicit 0/false kill switch only', () => {
    expect(spatialShardingEnabled({})).toBe(true); // unset ⇒ on
    expect(spatialShardingEnabled({ VITE_SPATIAL_SHARDING: '1' })).toBe(true);
    expect(spatialShardingEnabled({ VITE_SPATIAL_SHARDING: 'true' })).toBe(true);
    expect(spatialShardingEnabled({ VITE_SPATIAL_SHARDING: '0' })).toBe(false);
    expect(spatialShardingEnabled({ VITE_SPATIAL_SHARDING: 'false' })).toBe(false);
    expect(spatialShardingEnabled({ VITE_SPATIAL_SHARDING_PUBLISHER_COUNT: '1000' })).toBe(true);
    expect(spatialShardingEnabled({ VITE_SPATIAL_SHARDING: '1', VITE_SPATIAL_SHARDING_PUBLISHER_COUNT: 'abc' })).toBe(true);
    expect(spatialShardingEnabled(undefined as never)).toBe(true);
    expect(spatialShardingEnabled(null as never)).toBe(true);
    expect(spatialShardingEnabled()).toBe(true); // default env (test/import.meta) unset ⇒ on
  });

  it('wiring: GameEngine passes an oracle ONLY behind the two-factor gate', () => {
    const ge = readFileSync(resolve(process.cwd(), 'src/engine/gameEngine.ts'), 'utf8');
    expect(ge).toContain('spatialShardingEnabled()');
    expect(ge).toContain('{ spatialPosition }');
    const arm = ge.indexOf('const spatialPosition = spatialShardingEnabled()');
    expect(arm).toBeGreaterThan(-1);
    expect(ge.slice(arm, arm + 600)).toContain(': undefined');
  });
});

// Lane-0 #29953772 (S2 probe): discovery must ride a SEPARATE
// low-frequency channel the relay forwards, not only the 12 Hz game
// topic — pubsubPeerDiscovery skips topics with 0 subscribers, and the
// S2 relay does not subscribe to tank2tank/v1.
describe('S2 discovery separation (#29953772): DISCOVERY_TOPIC + discoveryTopicsFor', () => {
  it('pins the global discovery topic and [global, game] order', () => {
    expect(DISCOVERY_TOPIC).toBe('_peer-discovery._p2p._pubsub');
    expect(discoveryTopicsFor()).toEqual(['_peer-discovery._p2p._pubsub', 'tank2tank/v1']);
    expect(discoveryTopicsFor('tank2tank/v1')).toEqual(['_peer-discovery._p2p._pubsub', 'tank2tank/v1']);
    expect(discoveryTopicsFor(GAME_TOPIC)).toEqual([DISCOVERY_TOPIC, GAME_TOPIC]);
  });

  it('dedupes when game topic IS the discovery topic; invalid input falls back to GAME_TOPIC pair', () => {
    expect(discoveryTopicsFor(DISCOVERY_TOPIC)).toEqual([DISCOVERY_TOPIC]);
    expect(discoveryTopicsFor('')).toEqual([DISCOVERY_TOPIC, GAME_TOPIC]);
    expect(discoveryTopicsFor(undefined as unknown as string)).toEqual([DISCOVERY_TOPIC, GAME_TOPIC]);
  });

  it('wiring: start() defaults pubsubPeerDiscovery to discoveryTopicsFor(topic), override still wins', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('topics: options.discoveryTopics ?? discoveryTopicsFor(topic)');
    expect(src).not.toContain('?? [topic]');
    // product gossipsub stays floodPublish:false — discovery separation
    // must not smuggle the flood back in
    expect(GOSSIPSUB_OPTS.floodPublish).toBe(false);
  });
});

// #29956403 (QUICK CHECK #1 downstream audit #14): the upstream
// matchers anchor at the addr START (`_WebTransport`/`_WebRTCDirect`
// ride host-first `_UDP`; `_WebSockets`/`WebSocketsSecure` ride
// host-first `_WEB`) — live-probed installed matcher 3.0.2: the plain
// relay form exact-matches TRUE, the same form encapsulated behind
// `/webrtc/p2p/<player>/…` exact-matches FALSE. Our segment-search
// legs (host-run regex, multiplicity counts, position checks) all
// admitted the encap form — a peerstore/identify encap payload
// (`<encap>/ip4/143.47.53.175/udp/4101/…/webtransport/…/p2p/<relay>
// /p2p-circuit/webrtc/p2p/<player>`) burned a stillborn dial round at
// admission + gater on EVERY transport twin (the #29956397 class, one
// prefix over, host-relayed twins included). Shared
// `hasP2pBeforeTransport` leg in all three unclaimable predicates:
// a `/p2p/<v>` before the transport run dies; a relayed form whose
// head STARTS with the host run is untouched. QUICK CHECK #1 pins
// unchanged: relay ip4-WT@4101 admitted, Kubo ip4-WT@4001 still
// scoped-dropped (BUG-23 predicate, not this one), ip4+ip6
// /tcp/443/tls/ws admitted, ip4 webrtc-direct admitted. The circuit-
// relay transport's own `Circuit.exactMatch` claims only the
// `/<relay>/p2p-circuit[/webrtc]/p2p/<dest>` split (host-first
// `_Circuit` in matcher 3.0.2) — an encap-prefixed circuit form
// matches NO transport at all, direct or relayed.
describe('encap-prefixed WT/WRD/WS forms die at all gates (#29956403 audit #14)', () => {
  const FULL = { webTransport: true, rtcPeerConnection: true };
  const P = '/p2p/12D3KooWRelayPeerIdGoesHere00000000000';
  const PL = '/p2p/12D3KooWplayerPeerIdGoesHere000000000000';
  const H4 = '/ip4/143.47.53.175';
  const H6 = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f';
  const ENC = '/webrtc/p2p/12D3KooWplayerPeerIdGoesHere000000000000';
  it('encap WT/WRD/WS (plain + circuit-relayed) die at admission+gater+usable+circuit-listen; no upstream claim', () => {
    const dead = [
      `${ENC}${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA${P}`,
      `${ENC}${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA${P}/p2p-circuit/webrtc${PL}`,
      `${ENC}${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA/certhash/uEiB${P}`,
      `${ENC}${H6}/udp/4101/quic-v1/webtransport/certhash/uEiA${P}`,
      `${ENC}${H4}/udp/4101/webrtc-direct/certhash/uEiA${P}`,
      `${ENC}${H4}/udp/4101/webrtc-direct/certhash/uEiA${P}/p2p-circuit/webrtc${PL}`,
      `${ENC}${H4}/tcp/443/tls/ws${P}`,
      `${ENC}${H4}/tcp/443/tls/ws${P}/p2p-circuit/webrtc${PL}`,
      `${ENC}${H4}/tcp/443/wss${P}`,
      `${ENC}${H4}/tcp/4002/ws${P}`,
    ];
    for (const a of dead) {
      const ma = multiaddr(a);
      expect(WebTransportMatcher.exactMatch(ma) || WebRTCDirectMatcher.exactMatch(ma) || WebSocketsSecure.exactMatch(ma) || WebSocketsMatcher.exactMatch(ma), a).toBe(false);
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(false);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([]);
      expect(usableBootstrap([a], 'http:', FULL), a).toEqual([]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(true);
      expect(shouldDenyDial(a, 'http:', FULL), a).toBe(true);
      expect(circuitListenAddrs([a], 'https:', FULL), a).toEqual([]);
    }
    // shared predicates fire (WT/WRD/WS legs), the third twin stays quiet per-form
    expect(isUnclaimableWebTransportAddr(dead[1])).toBe(true);
    expect(isUnclaimableWebRtcDirectAddr(dead[5])).toBe(true);
    expect(isUnclaimableWebSocketAddr(dead[7])).toBe(true);
    expect(isUnclaimableWebSocketAddr(dead[9])).toBe(true); // plain-ws encap dies too (https AND http)
  });
  it('host-first forms survive every gate (QUICK CHECK #1 pins): relay ip4-WT@4101 + ip4/ip6 /tls/ws + ip4 WRD; Kubo ip4-WT@4001 still scoped-dropped', () => {
    const alive = [
      `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiRelayHash${P}`,
      `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA/certhash/uEiB${P}`,
      `${H6}/udp/4101/quic-v1/webtransport/certhash/uEiA${P}`,
      `${H4}/udp/4101/quic-v1/webtransport/certhash/uEiA${P}/p2p-circuit/webrtc${PL}`,
      `${H4}/udp/4101/webrtc-direct/certhash/uEiRelayHash${P}`,
      `${H4}/udp/4001/webrtc-direct/certhash/uEiA${P}`,
      `${H4}/udp/4101/webrtc-direct/certhash/uEiA${P}/p2p-circuit/webrtc${PL}`,
      `${H4}/tcp/443/tls/ws${P}`,
      `${H6}/tcp/443/tls/ws${P}`,
      `${H4}/tcp/443/tls/ws${P}/p2p-circuit/webrtc${PL}`,
      `${H4}/tcp/443/wss${P}`,
      `/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss${P}`,
    ];
    for (const a of alive) {
      expect(isBrowserDialableBootstrapAddr(a), a).toBe(true);
      expect(usableBootstrap([a], 'https:', FULL), a).toEqual([a]);
      expect(shouldDenyDial(a, 'https:', FULL), a).toBe(false);
    }
    // upstream claims the bare host-first relay primaries (evidence)
    expect(WebTransportMatcher.exactMatch(multiaddr(alive[0]))).toBe(true);
    expect(WebSocketsSecure.exactMatch(multiaddr(alive[7]))).toBe(true);
    expect(WebRTCDirectMatcher.exactMatch(multiaddr(alive[4]))).toBe(true);
    // relayed host-first /tls/ws keeps its pinned circuit-listen emission
    expect(circuitListenAddrs([alive[9]], 'https:', FULL)).toEqual([`${alive[9]}/p2p-circuit`]);
    // Kubo dead leg: still dropped ONLY by the scoped BUG-23 predicate
    const KUBO_WT4 = `${H4}/udp/4001/quic-v1/webtransport/certhash/uEiA/certhash/uEiB/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`;
    expect(WebTransportMatcher.exactMatch(multiaddr(KUBO_WT4))).toBe(true);
    expect(isUnclaimableWebTransportAddr(KUBO_WT4)).toBe(false);
    expect(isKuboDeadWebTransportAddr(KUBO_WT4)).toBe(true);
    expect(isBrowserDialableBootstrapAddr(KUBO_WT4)).toBe(false);
    expect(shouldDenyDial(KUBO_WT4, 'https:', FULL)).toBe(true);
  });
});

// --- Phase-1 integration (2026-12-21): S3 fast-connect gate, Phase-1
// sender-binding + dedup, bootstrap meta, ephemeral-relay online
// preservation, CTRL_TOPIC + vicinity/greeter wiring pins. ---
describe('Phase-1 integration: S3 gate + binding/dedup + meta + relay release', () => {
  const BARE = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const OTHER = '12D3KooWQ9fGcS3xV5mN7pR2tY8wZ4aB6cD1eF3gH5jK7mN9pQ2rS4tU';
  const RELAY = '12D3KooWRelayPeerIdForTestsOnly000000000000000000000001';
  const RELAYS = new Set([canonicalPeerId(RELAY)]);
  const FULL = { webTransport: true, rtcPeerConnection: true };
  const NO_RTC = { webTransport: true, rtcPeerConnection: false };

  it('canDialWebRtcViaRelay: reservation OR (RTC + relayPeers>0); RTC-absent never dials', () => {
    const wssRes = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWRelayPeerIdExample00000000000000000000000/p2p-circuit/p2p/us';
    // own-reservation leg (unchanged predicate) passes even with 0 relay peers
    expect(canDialWebRtcViaRelay([wssRes], 0, FULL)).toBe(true);
    expect(canDialWebRtcViaRelay([wssRes], 0, NO_RTC)).toBe(true); // dialable reservation (bare/ws legs pass sans RTC in the old gate)
    // S3 relaxation: no reservation yet, but RTC + a live relay peer ⇒ dial now
    expect(canDialWebRtcViaRelay([], 1, FULL)).toBe(true);
    expect(canDialWebRtcViaRelay(['/webrtc'], 2, FULL)).toBe(true);
    expect(canDialWebRtcViaRelay(null, 1, FULL)).toBe(true);
    // no relay peer and no reservation ⇒ wait
    expect(canDialWebRtcViaRelay([], 0, FULL)).toBe(false);
    expect(canDialWebRtcViaRelay([], -1, FULL)).toBe(false);
    expect(canDialWebRtcViaRelay([], NaN, FULL)).toBe(false);
    // RTC-absent browsers never take the relay leg (no transport registered)
    expect(canDialWebRtcViaRelay([], 5, NO_RTC)).toBe(false);
    expect(canDialWebRtcViaRelay(undefined, 5, NO_RTC)).toBe(false);
  });

  it('bindMessageToSender + scrub: all 5 Phase-1 kinds bind to sender, spoofs drop, relay admits', () => {
    const mk = (peerId: string): NetMessage[] => [
      { kind: 'greeter', peerId, region: 'r:0,0', seq: 1, t: 0, directPeers: 1, maxFanIn: 25, draining: false, multiaddrs: [] },
      { kind: 'peerIntro', peerId, targetPeerId: OTHER, introducedPeerId: OTHER, seq: 1, t: 0, multiaddrs: ['/webrtc/p2p/x'] },
      { kind: 'entityAttest', peerId, entityId: 'boss-1', epoch: 1, tick: 2, event: 'kill', winnerPeerId: OTHER, stateHash: 'h', seq: 1, t: 0 },
      { kind: 'entityChallenge', peerId, accusedPeerId: OTHER, entityId: 'boss-1', epoch: 1, tick: 2, reason: 'r', expectedHash: 'a', observedHash: 'b', seq: 1, t: 0 },
      { kind: 'upgradeManifest', peerId, version: '0.2.0', rootCid: 'bafy-test', minProtocol: 1, rolloutWindowS: 60, issuedAt: 1, sig: 'sig', seq: 1, t: 0 },
    ];
    for (const m of mk(BARE)) expect(bindMessageToSender(m, BARE, RELAYS).admitted).toBe(true);
    for (const m of mk(OTHER)) expect(bindMessageToSender(m, BARE, RELAYS).admitted).toBe(false); // claim != sender
    for (const m of mk(OTHER)) expect(bindMessageToSender(m, RELAY, RELAYS).admitted).toBe(true); // relay exemption
    for (const m of mk(BARE)) expect(bindMessageToSender(m, '', RELAYS).admitted).toBe(false); // fail closed
    // scrub canonicalizes the extra peer-id fields on the new kinds
    const cidForm = CID.createV1(0x72, peerIdFromString(BARE).toMultihash()).toString();
    const intro = scrubMessagePeerIds({ kind: 'peerIntro', peerId: cidForm, targetPeerId: cidForm, introducedPeerId: cidForm, seq: 1, t: 0, multiaddrs: ['/webrtc/p2p/x'] });
    expect(intro.kind).toBe('peerIntro');
    if (intro.kind === 'peerIntro') {
      expect(intro.peerId).toBe(BARE);
      expect(intro.targetPeerId).toBe(BARE);
      expect(intro.introducedPeerId).toBe(BARE);
    }
    const attest = scrubMessagePeerIds({ kind: 'entityAttest', peerId: BARE, entityId: 'e', epoch: 1, tick: 1, event: 'kill', winnerPeerId: cidForm, stateHash: 'h', seq: 1, t: 0 });
    if (attest.kind === 'entityAttest') expect(attest.winnerPeerId).toBe(BARE);
    const chal = scrubMessagePeerIds({ kind: 'entityChallenge', peerId: BARE, accusedPeerId: cidForm, entityId: 'e', epoch: 1, tick: 1, reason: 'r', expectedHash: 'a', observedHash: 'b', seq: 1, t: 0 });
    if (chal.kind === 'entityChallenge') expect(chal.accusedPeerId).toBe(BARE);
  });

  it('Phase-1 seq dedup: first delivery wins per kind, repeats (direct+relay) drop', () => {
    const claimers = [claimGreeterSeq, claimPeerIntroSeq, claimEntityAttestSeq, claimEntityChallengeSeq, claimUpgradeManifestSeq];
    for (const claim of claimers) {
      const seen: Map<string, Set<number>> = new Map();
      expect(claim(seen, BARE, 7)).toBe(true);
      expect(claim(seen, BARE, 7)).toBe(false); // re-delivery
      expect(claim(seen, BARE, 8)).toBe(true);
      expect(claim(seen, OTHER, 7)).toBe(true); // per-peer keyspace
      expect(claim(seen, '', 1)).toBe(false);
      expect(claim(seen, BARE, NaN)).toBe(false);
    }
    // wiring pin: handler claims all 5 before delivery
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    for (const frag of ['claimGreeterSeq(admittedGreeterSeqs', 'claimPeerIntroSeq(admittedPeerIntroSeqs', 'claimEntityAttestSeq(admittedEntityAttestSeqs', 'claimEntityChallengeSeq(admittedEntityChallengeSeqs', 'claimUpgradeManifestSeq(admittedUpgradeManifestSeqs']) {
      expect(src).toContain(frag);
    }
  });

  it('parseBootstrapMeta: cid + version + bootstrap extracted, junk dropped, parseBootstrapJson unchanged', () => {
    const WSS = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const meta = parseBootstrapMeta({ bootstrap: [WSS], cid: 'bafyrea-test-cid', version: '0.2.0' });
    expect(meta.bootstrap).toEqual([WSS]);
    expect(meta.cid).toBe('bafyrea-test-cid');
    expect(meta.version).toBe('0.2.0');
    expect(parseBootstrapMeta({ bootstrap: [WSS] })).toEqual({ bootstrap: [WSS] });
    expect(parseBootstrapMeta({ bootstrap: [WSS], cid: 42, version: '' }).bootstrap).toEqual([WSS]);
    expect(parseBootstrapMeta({ bootstrap: [WSS], cid: '  ', version: ' 0.2.0 ' }).version).toBe('0.2.0');
    expect(parseBootstrapMeta(null)).toEqual({ bootstrap: [] });
    expect(parseBootstrapMeta('x')).toEqual({ bootstrap: [] });
    // shipped files carry version 0.2.0 and keep the exact bootstrap list
    for (const rel of ['public/bootstrap.json', 'docs/deploy/bootstrap.json']) {
      const shipped = JSON.parse(readFileSync(resolve(process.cwd(), rel), 'utf8')) as Record<string, unknown>;
      expect(shipped.version, rel).toBe('0.2.0');
      const m = parseBootstrapMeta(shipped);
      expect(m.version, rel).toBe('0.2.0');
      expect(m.bootstrap, rel).toEqual(DEFAULT_BOOTSTRAP);
    }
  });

  it('ephemeral relay: relayReleased + direct peers stays online; without direct peers it does not', () => {
    expect(shouldStayOnlineAfterRelayRelease(true, 3)).toBe(true);
    expect(shouldStayOnlineAfterRelayRelease(true, 1)).toBe(true);
    expect(shouldStayOnlineAfterRelayRelease(true, 0)).toBe(false);
    expect(shouldStayOnlineAfterRelayRelease(false, 3)).toBe(false);
    expect(shouldStayOnlineAfterRelayRelease(true, NaN)).toBe(false);
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('shouldStayOnlineAfterRelayRelease(relayReleased, directWebrtcNow)');
    expect(src).toContain('maxConnections: 48');
    expect(src).toContain('vicinityMesh.shouldUpgradeToDirect(peerIdStr, currentDirectPeerIds())');
    expect(src).toContain('vicinityMesh.pruneStalePositions(Date.now())');
    expect(src).toContain('vicinityMesh.selectPeersToDisconnect(directNow)');
    expect(src).toContain('vicinityMesh.updatePeerPosition(from, bound.msg.x, bound.msg.z, Date.now())');
    expect(src).toContain('vicinityMesh.removePeer(bound.msg.peerId)');
    expect(src).toContain('Date.now() - firstSeenAt > 15_000');
    expect(src).toContain('claimUpgradeAttempt(upgradeAttempts, peerIdStr, Date.now(), 4_000)');
    expect(src).toContain('new VicinityMesh()');
    expect(src).toContain('new GreeterPool()');
    expect(src).toContain('greeterPool.evaluateRole(');
    expect(src).toContain("decision.relayAction === 'release-relay'");
    expect(src).toContain("decision.relayAction === 'hold-self-heal'");
    expect(src).toContain('resolveSeedCid(window.location');
    expect(src).toContain('prefetchUpgradeCid(ipfsHandleRef.current?.helia, m.rootCid)');
    expect(src).toContain('verifyManifestSignature(manifest, authorityPubkey)');
    expect(CTRL_TOPIC).toBe('tank2tank/ctrl/v1');
  });
});

// Round-2 control-plane scaling: the 2s global pubsub-peer-discovery
// flood on the skyloft Kubo forwarder is throttled to 15s (join stays
// instant — upstream broadcasts on afterStart), and active greeters
// now publish real peerIntro introductions for newcomers.
describe('cold-start presence', () => {
  it('allows the first send and suppresses connect and reservation flaps for three seconds', () => {
    expect(shouldSendColdStartPresence(-Infinity, 0)).toBe(true);
    expect(shouldSendColdStartPresence(1_000, 1_000)).toBe(false);
    expect(shouldSendColdStartPresence(1_000, 3_999)).toBe(false);
    expect(shouldSendColdStartPresence(1_000, 4_000)).toBe(true);
    expect(shouldSendColdStartPresence(1_000, 1_500, 500)).toBe(true);
  });

  it('wires relay connect and reservation events to control presence and lets the designated newcomer dial', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('scheduleColdStartPresence(500)');
    expect(src).toContain("if (ownAddrs.some((addr) => addr.includes('/p2p-circuit'))) {");
    expect(src).toContain('lastColdStartPresenceMs = now;');
    expect(src).toContain('recordDiscoveredPlayer(bound.msg.peerId);');
    expect(src).toContain('rememberAdvertisedAddrs(bound.msg.peerId, bound.msg.multiaddrs);');
    expect(src).toContain('shouldInitiateUpgrade(bound.msg.peerId, node.peerId.toString())');
  });
});

describe('filterUpgradeDialAddrs', () => {
  const forPlayer = (relay: string) => `${relay}/p2p/${KUBO4101_PEER_ID}/p2p-circuit/webrtc/p2p/player`;
  const insecure4 = forPlayer('/ip4/143.47.53.175/tcp/4002/ws');
  const insecure6 = forPlayer('/ip6/2603:c027:8700:c37e::1/tcp/4002/ws');
  const secure = forPlayer('/ip4/143.47.53.175/tcp/443/tls/ws');
  const wss = forPlayer('/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss');
  const relayWt = forPlayer('/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiA');
  const deadWt = forPlayer('/ip4/143.47.53.175/udp/4001/quic-v1/webtransport/certhash/uEiA');
  const caps = { webTransport: true, rtcPeerConnection: true };

  it('drops denied, empty and duplicate targets on HTTPS, putting public relays ahead of Tailscale-only addrs', () => {
    const candidates = [insecure4, insecure6, deadWt, wss, secure, relayWt, secure, '', ' ', null as unknown as string];
    expect(filterUpgradeDialAddrs(candidates, 'https:', caps)).toEqual([secure, relayWt, wss]);
    expect(filterUpgradeDialAddrs(candidates, 'https:', { ...caps, webTransport: false })).toEqual([secure, wss]);
    expect(filterUpgradeDialAddrs(candidates, 'https:', { ...caps, rtcPeerConnection: false })).toEqual([]);
  });

  it('keeps public secure targets ahead of Tailscale-only WSS and plain WebSockets on HTTP', () => {
    expect(filterUpgradeDialAddrs([insecure4, wss, insecure6, relayWt, secure, deadWt], 'http:', caps))
      .toEqual([relayWt, secure, wss, insecure4, insecure6]);
  });
});

describe('Round-2 discovery throttle + active greeter peerIntro (scaling)', () => {
  it('pins DISCOVERY_BROADCAST_INTERVAL_MS = 15_000 and PEER_INTRO_COOLDOWN_MS = 10_000', () => {
    expect(DISCOVERY_BROADCAST_INTERVAL_MS).toBe(15_000);
    expect(PEER_INTRO_COOLDOWN_MS).toBe(10_000);
    expect(PEER_INTRO_MAP_CAP).toBe(256);
  });

  it('shouldSendPeerIntro: first call true, within cooldown false, after cooldown true', () => {
    const sent = new Map<string, number>();
    expect(shouldSendPeerIntro(sent, 'peer-a', 1_000)).toBe(true);
    expect(sent.get('peer-a')).toBe(1_000);
    expect(shouldSendPeerIntro(sent, 'peer-a', 1_001)).toBe(false); // within cooldown
    expect(shouldSendPeerIntro(sent, 'peer-a', 1_000 + PEER_INTRO_COOLDOWN_MS - 1)).toBe(false);
    expect(sent.get('peer-a')).toBe(1_000); // blocked calls never re-stamp
    expect(shouldSendPeerIntro(sent, 'peer-a', 1_000 + PEER_INTRO_COOLDOWN_MS)).toBe(true); // boundary: cooldown elapsed
    expect(sent.get('peer-a')).toBe(11_000);
    expect(shouldSendPeerIntro(sent, 'peer-b', 11_001)).toBe(true); // per-target independence
    expect(shouldSendPeerIntro(sent, 'peer-b', 11_002, 5)).toBe(false); // explicit short cooldown honoured
    expect(shouldSendPeerIntro(sent, 'peer-b', 11_010, 5)).toBe(true);
  });

  it('shouldSendPeerIntro: fails closed on junk, and caps the map (oldest evicted)', () => {
    const sent = new Map<string, number>();
    expect(shouldSendPeerIntro(sent, '', 1_000)).toBe(false);
    expect(shouldSendPeerIntro(sent, 'peer-a', NaN)).toBe(false);
    expect(shouldSendPeerIntro(sent, 'peer-a', Infinity)).toBe(false);
    expect(shouldSendPeerIntro(sent, 'peer-a', 1_000, -1)).toBe(false);
    expect(sent.size).toBe(0); // junk never stamps
    for (let i = 0; i < PEER_INTRO_MAP_CAP + 5; i++) {
      expect(shouldSendPeerIntro(sent, `peer-${i}`, 10_000 + i)).toBe(true);
    }
    expect(sent.size).toBeLessThanOrEqual(PEER_INTRO_MAP_CAP);
    expect(sent.has('peer-0')).toBe(false); // oldest evicted
    expect(sent.has(`peer-${PEER_INTRO_MAP_CAP + 4}`)).toBe(true); // newest retained
  });

  it('wiring guards: pubsubPeerDiscovery uses DISCOVERY_BROADCAST_INTERVAL_MS, never interval: 2000', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('interval: DISCOVERY_BROADCAST_INTERVAL_MS');
    expect(src).not.toContain('interval: 2000');
    expect(src).toContain('export const DISCOVERY_BROADCAST_INTERVAL_MS = 15_000');
    expect(src).toContain('pubsubPeerDiscovery({');
  });

  it('wiring guards: active greeter peerIntro publishing is wired (picker, helpers, all three call sites)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    expect(src).toContain('pickPeerIntroCandidates');
    expect(src).toContain("kind: 'peerIntro'");
    expect(src).toContain('export const shouldSendPeerIntro');
    expect(src).toContain('export const PEER_INTRO_COOLDOWN_MS = 10_000');
    expect(src).toContain('const peerIntroSentAt = new Map<string, number>()');
    expect(src).toContain('peerIntroSeqCounter');
    expect(src).toContain('shouldSendPeerIntro(peerIntroSentAt, targetPeerId, Date.now())');
    expect(src).toContain('const maybeIntroduceNewcomer = (targetPeerIdRaw: string)');
    // peer:discovery listener introduces the newly discovered peer
    expect(src).toContain('maybeIntroduceNewcomer(canonDisc)');
    // incoming state handler introduces the live sender
    expect(src).toContain('maybeIntroduceNewcomer(from)');
    // incoming greeter handler introduces the announcing peer
    expect(src).toContain('maybeIntroduceNewcomer(bound.msg.peerId)');
    // gated on the greeter role at every call site / inside the helper
    expect(src).toContain("greeterPool.currentRole === 'greeter-active'");
    expect(src).toContain('bootstrapPeerIds.has(targetPeerId)');
    // stop() clears the rate-limit state
    expect(src).toContain('peerIntroSentAt.clear()');
    // BUG-39 guard stays intact alongside the new wiring (no unguarded
    // receiver introduced by maybeIntroduceNewcomer)
    for (const m of src.matchAll(/(\w+)\.includes\(/g)) {
      expect(['s', 'v', 'labels', 'out', 'addr'].includes(m[1]) || m[0].startsWith('addrString') || m[0].startsWith('protocols'), m[0]).toBe(true);
    }
  });
});

// Long-session P2P fixes: (1) circuit-relay reservations renew
// after relay disconnect/release/expiry (deferredStarted was a
// session latch), (2) every non-direct peer keeps being offered a
// WebRTC upgrade (the transports-wide gate latched off once ONE
// peer went direct), (3) a still-relayed peer under 30s of relay
// limit is rescued BEFORE Kubo's 120s cutoff, (4) seq trackers are
// hard-bounded per peer so multi-hour sessions never leak.
describe('long-session relay reservation renewal + per-peer WebRTC upgrades', () => {
  const BARE = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
  const OTHER = '12D3KooWNJW7ioZS8T7k81TU5xKuiM6kfs52LEeP7AyGyW6mTB3s';
  const cidForm = (bare: string) => CID.createV1(0x72, peerIdFromString(bare).toMultihash()).toString();
  const evidence = (peerId: string, over: Partial<PeerConnEvidence>): PeerConnEvidence => ({
    peerId,
    transports: ['webrtc'],
    direct: false,
    directWebrtc: false,
    limited: false,
    limitSecondsLeft: null,
    limitBytesLeft: null,
    ...over,
  });

  describe('shouldRenewRelayReservation', () => {
    const base = {
      ownAddrs: ['/ip4/127.0.0.1/tcp/4001/ws/p2p/abc'],
      relayPeers: 1,
      relayReleased: false,
      dialOnlyStart: false,
      lastListenAttemptMs: 1_000,
      nowMs: 1_000 + RELAY_RESERVATION_RENEW_GRACE_MS + 1,
    };

    it('is false while a /p2p-circuit address is present (reservation alive)', () => {
      expect(shouldRenewRelayReservation({ ...base, ownAddrs: [`/ip4/127.0.0.1/tcp/4001/ws/p2p/${BARE}/p2p-circuit/webrtc/p2p/${OTHER}`] })).toBe(false);
      expect(shouldRenewRelayReservation({ ...base, ownAddrs: ['/webrtc', `/ws/p2p/${BARE}/p2p-circuit`] })).toBe(false);
    });

    it('is false when the relay was intentionally released or the start was dial-only', () => {
      expect(shouldRenewRelayReservation({ ...base, relayReleased: true })).toBe(false);
      expect(shouldRenewRelayReservation({ ...base, dialOnlyStart: true })).toBe(false);
    });

    it('is false with no connected relay', () => {
      expect(shouldRenewRelayReservation({ ...base, relayPeers: 0 })).toBe(false);
      expect(shouldRenewRelayReservation({ ...base, relayPeers: NaN })).toBe(false);
    });

    it('is false inside the grace window (listen still in flight) and when never attempted', () => {
      expect(shouldRenewRelayReservation({ ...base, nowMs: base.lastListenAttemptMs + RELAY_RESERVATION_RENEW_GRACE_MS - 1 })).toBe(false);
      expect(shouldRenewRelayReservation({ ...base, lastListenAttemptMs: 0 })).toBe(false);
      expect(shouldRenewRelayReservation({ ...base, lastListenAttemptMs: NaN })).toBe(false);
    });

    it('is true once connected to the relay with NO circuit addr past the grace window', () => {
      expect(shouldRenewRelayReservation(base)).toBe(true);
      expect(RELAY_RESERVATION_RENEW_GRACE_MS).toBe(15_000);
      // boundary: exactly at grace expiry renews; custom grace honoured
      expect(shouldRenewRelayReservation({ ...base, nowMs: base.lastListenAttemptMs + RELAY_RESERVATION_RENEW_GRACE_MS })).toBe(true);
      expect(shouldRenewRelayReservation({ ...base, graceMs: 60_000 })).toBe(false);
      // missing addrs list reads as "no circuit addr"
      expect(shouldRenewRelayReservation({ ...base, ownAddrs: undefined })).toBe(true);
      expect(shouldRenewRelayReservation({ ...base, ownAddrs: null })).toBe(true);
    });
  });

  describe('selectPeersNeedingWebrtcUpgrade', () => {
    const PEER_B = '12D3KooWLWkBnCZWsned8m3KvVSkvePBBFw7Ff3yr4d9Si6Ffe6d';
    const PEER_C = '12D3KooWASxSwYdiTFpWu5TRY1SPDr3HPvb28D1QfQsLmbL1XwUd';
    const PEER_D = '12D3KooWRwssrBe541UCQ74iL1wFuQKnFhSmocXV3NgrEszqMH3b';

    it('keeps offering Peer C & D even when Peer B is already direct (the latched-gate bug)', () => {
      // Regression pin: old gate `!transports.includes('webrtc')` was
      // false FOREVER once B went direct, so C/D were never retried.
      expect(selectPeersNeedingWebrtcUpgrade([PEER_B, PEER_C, PEER_D], [PEER_B])).toEqual([canonicalPeerId(PEER_C), canonicalPeerId(PEER_D)]);
    });

    it('excludes direct peers and empty/junk ids, collapses duplicates', () => {
      expect(selectPeersNeedingWebrtcUpgrade([PEER_B, PEER_C], [PEER_B, PEER_C])).toEqual([]);
      expect(selectPeersNeedingWebrtcUpgrade(['', PEER_C, PEER_C], [])).toEqual([canonicalPeerId(PEER_C)]);
      expect(selectPeersNeedingWebrtcUpgrade([], [PEER_B])).toEqual([]);
      expect(selectPeersNeedingWebrtcUpgrade(null, null)).toEqual([]);
      expect(selectPeersNeedingWebrtcUpgrade(undefined, undefined)).toEqual([]);
    });

    it('respects the maxPerTick cap (default 2) in first-seen order', () => {
      const many = [PEER_B, PEER_C, PEER_D, BARE, '12D3KooWHhE4f1ZZrTcZ1J8j3xb6VnCbVuavdQb626ad8DB9DFiF'];
      expect(selectPeersNeedingWebrtcUpgrade(many, [])).toHaveLength(2);
      expect(selectPeersNeedingWebrtcUpgrade(many, [], 2)).toEqual([canonicalPeerId(PEER_B), canonicalPeerId(PEER_C)]);
      expect(selectPeersNeedingWebrtcUpgrade(many, [], 3)).toHaveLength(3);
      expect(selectPeersNeedingWebrtcUpgrade(many, [], 10)).toHaveLength(5);
      expect(selectPeersNeedingWebrtcUpgrade(many, [], 0)).toEqual([]);
    });

    it('canonicalizes peer IDs (CID/`z` spellings match a bare direct id)', () => {
      const cidB = cidForm(PEER_B);
      // direct list in bare form still excludes the CID-form candidate
      expect(selectPeersNeedingWebrtcUpgrade([cidB, PEER_C], [PEER_B])).toEqual([canonicalPeerId(PEER_C)]);
      // candidate emitted canonical even when offered in CID form
      expect(selectPeersNeedingWebrtcUpgrade([cidForm(PEER_C)], [])).toEqual([canonicalPeerId(PEER_C)]);
      expect(selectPeersNeedingWebrtcUpgrade([`z${PEER_C}`], [cidForm(PEER_C)])).toEqual([]);
    });
  });

  describe('shouldRescueRelayLimitedPeer (pre-120s rescue)', () => {
    it('fires for a non-direct limited peer under the threshold, not otherwise', () => {
      expect(RELAY_LIMIT_RESCUE_THRESHOLD_SEC).toBe(30);
      expect(shouldRescueRelayLimitedPeer([evidence(PEER_C_FOR_RESCUE(), { limited: true, limitSecondsLeft: 29 })])).toBe(true);
      expect(shouldRescueRelayLimitedPeer([evidence(PEER_C_FOR_RESCUE(), { limited: true, limitSecondsLeft: 30 })])).toBe(false);
      expect(shouldRescueRelayLimitedPeer([evidence(PEER_C_FOR_RESCUE(), { limited: true, limitSecondsLeft: 120 })])).toBe(false);
      expect(shouldRescueRelayLimitedPeer([evidence(PEER_C_FOR_RESCUE(), { limited: true, limitSecondsLeft: null })])).toBe(false);
      expect(shouldRescueRelayLimitedPeer([evidence(PEER_C_FOR_RESCUE(), { limited: false, limitSecondsLeft: 5 })])).toBe(false);
      expect(shouldRescueRelayLimitedPeer([evidence(PEER_C_FOR_RESCUE(), { direct: true, limited: true, limitSecondsLeft: 5 })])).toBe(false);
      expect(shouldRescueRelayLimitedPeer([])).toBe(false);
      expect(shouldRescueRelayLimitedPeer(null)).toBe(false);
      expect(shouldRescueRelayLimitedPeer(undefined)).toBe(false);
      // one expiring peer among healthy ones still fires
      expect(shouldRescueRelayLimitedPeer([
        evidence(PEER_C_FOR_RESCUE(), { limited: true, limitSecondsLeft: 90 }),
        evidence(BARE, { limited: true, limitSecondsLeft: 3 }),
      ])).toBe(true);
    });
    function PEER_C_FOR_RESCUE(): string {
      return '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    }
  });

  describe('long-session seq trackers stay bounded while deduping recent seqs', () => {
    it('MAX_SEQ_HISTORY_PER_PEER is the 2048 cap shared with the fire tracker', () => {
      expect(MAX_SEQ_HISTORY_PER_PEER).toBe(2048);
      expect(MAX_SEQ_HISTORY_PER_PEER).toBe(MAX_REMEMBERED_FIRE_SEQS_PER_PEER);
    });

    it('claimFireSeq: size never exceeds the cap over thousands of shots; recent seqs still dedupe', () => {
      const seen: FireSeqTracker = new Map();
      const key = canonicalPeerId(BARE);
      for (let s = 1; s <= MAX_SEQ_HISTORY_PER_PEER * 3; s++) {
        expect(claimFireSeq(seen, BARE, s)).toBe(true);
        expect(seen.get(key)?.size).toBeLessThanOrEqual(MAX_SEQ_HISTORY_PER_PEER);
      }
      // the most recent shots are still remembered (deduped)…
      expect(claimFireSeq(seen, BARE, MAX_SEQ_HISTORY_PER_PEER * 3)).toBe(false);
      expect(claimFireSeq(seen, BARE, MAX_SEQ_HISTORY_PER_PEER * 3 - 100)).toBe(false);
      // …while a seq evicted past the cap may re-claim (accepted
      // residual: its shell is long expired) — memory stays bounded.
      expect(claimFireSeq(seen, BARE, 1)).toBe(true);
      expect(seen.get(key)?.size).toBe(MAX_SEQ_HISTORY_PER_PEER);
    });

    it('claimHitSeq / wallHit / fx / entityImpulse trackers inherit the same bound via their claim fns', () => {
      const hits: HitSeqTracker = new Map();
      const walls: FireSeqTracker = new Map();
      const fxs: FireSeqTracker = new Map();
      const impulses: FireSeqTracker = new Map();
      const N = MAX_SEQ_HISTORY_PER_PEER + 7;
      for (let s = 1; s <= N; s++) {
        expect(claimHitSeq(hits, BARE, OTHER, s)).toBe(true);
        expect(claimWallHitSeq(walls, BARE, s)).toBe(true);
        expect(claimFxSeq(fxs, BARE, s)).toBe(true);
        expect(claimEntityImpulseSeq(impulses, BARE, s)).toBe(true);
      }
      const hitKey = `${canonicalPeerId(BARE)}\u0000${canonicalPeerId(OTHER)}`;
      expect(hits.get(hitKey)?.size).toBe(MAX_SEQ_HISTORY_PER_PEER);
      expect(walls.get(canonicalPeerId(BARE))?.size).toBe(MAX_SEQ_HISTORY_PER_PEER);
      expect(fxs.get(canonicalPeerId(BARE))?.size).toBe(MAX_SEQ_HISTORY_PER_PEER);
      expect(impulses.get(canonicalPeerId(BARE))?.size).toBe(MAX_SEQ_HISTORY_PER_PEER);
      // newest seqs still dedupe in every tracker
      expect(claimHitSeq(hits, BARE, OTHER, N)).toBe(false);
      expect(claimWallHitSeq(walls, BARE, N)).toBe(false);
      expect(claimFxSeq(fxs, BARE, N)).toBe(false);
      expect(claimEntityImpulseSeq(impulses, BARE, N)).toBe(false);
    });
  });

  it('source guards: disconnect/hold-self-heal clear the claim, retryTimer renews + upgrades every non-direct peer + rescues', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
    // (1) relay disconnect clears the deferred-listen latch so the
    // reconnect re-runs tm.listen(specifics)
    expect(src).toContain("node.addEventListener('peer:disconnect', (evt) => {");
    expect(src).toContain('deferredStarted.delete(goneId)');
    expect(src).toContain('deferredLoggedNo.delete(goneId)');
    // hold-self-heal (relayReleased true -> false) clears every claim
    expect(src).toContain("decision.relayAction === 'hold-self-heal'");
    expect(src).toContain('for (const rid of [...bootstrapPeerIds])');
    // retry-timer renewal leg driven by the pure predicate
    expect(src).toContain('renewRelayReservationIfNeeded()');
    expect(src).toContain('shouldRenewRelayReservation({');
    expect(src).toContain('lastListenAttemptMs: lastDeferredListenAttemptMs');
    expect(src).toContain('lastDeferredListenAttemptMs = Date.now()');
    expect(src).toContain("maybeStartDeferredListens(relayIdStr, [RELAY_HOP_PROTOCOL])");
    // (2) upgrade selection runs on every tick, NOT gated on the
    // transports-wide webrtc latch
    expect(src).toContain('selectPeersNeedingWebrtcUpgrade(upgradeCandidates(), currentDirectPeerIds())');
    expect(src).not.toContain("if (!(status.transports ?? []).includes('webrtc')) {");
    // (3) pre-120s rescue: connEvidence inspected, stale cooldown reset
    expect(src).toContain('client.connEvidence()');
    expect(src).toContain('shouldRescueRelayLimitedPeer(evidence)');
    expect(src).toContain('upgradeAttempts.delete(cid)');
    expect(src).toContain('remaining < RELAY_LIMIT_RESCUE_THRESHOLD_SEC');
    // (4) bounded FIFO cap wired into both core claim fns
    expect(src).toContain('export const MAX_SEQ_HISTORY_PER_PEER');
    expect(src).toContain('while (seen.size >= MAX_SEQ_HISTORY_PER_PEER)');
  });
});
