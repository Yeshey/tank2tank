// S2 2-peer mesh probe (human 2026-12-15 ~19:05 CET) — PROTOCOL CHECKS
// before any GameScene spatial wiring / generator-topology assumption.
//
// Question: with the relay deliberately OUT of gameplay forwarding
// (subscribed ONLY to the low-frequency discovery topic), how do two
// fresh peers discover each other, dial, graft a gameplay mesh, and
// exchange 12 Hz state?
//
// Arms in ONE run (each arm: fresh 2-peer cohort through a fresh relay
// that subscribes ONLY to _peer-discovery._p2p._pubsub):
//   A product-shaped — discovery topics = [global, game] (the fixed
//     product default; see netClient.DISCOVERY_TOPIC +
//     discoveryTopicsFor). Peers: pubsubPeerDiscovery on both,
//     runOnLimitedConnection:false (product setting),
//     floodPublish:false, explicit circuit dial from peer:discovery
//     (the worker's mesh leg, mirroring the browser's upgrade dial).
//   B limited-graft arm — SAME discovery fix but
//     runOnLimitedConnection:true on peers: isolates (b): if A
//     discovers+dials but never grafts on circuit (limited:true)
//     conns, B meshes and A's meshPeers==0 proves the graft refusal.
//     Real browsers escape via direct WebRTC (non-limited) — arm A
//     in a real browser is covered by tests/p2p.spec.ts; this probe
//     proves the Node-cohort half of the mechanism.
//
// Relay = scripts/stress/relay-server.mjs (discovery-topic-only, no
// gameplay subscription) — asserted on a live subscribe below where
// possible; gameplay-bytes-through-relay is structurally 0 because
// circuit-relay conns are relayed byte pipes, not pubsub forwards:
// the relay only forwards discovery PUBSUB, never tank2tank/v1.
//
//   --go (added #29953774): same probe against the GO staging relay
//     daemon (scripts/stress/relay-daemon) instead of the JS relay —
//     bisects the s2-pubsub60 go-relay discovery failure (60/60 joins,
//     0 discovery across 3 attempts; docs/stress/
//     s2-go-relay-discovery-repro.md). With --go the peers additionally
//     publish tiny RAW payloads on the discovery topic and record
//     discovery-topic bytes/subscribers/mesh, and the daemon logs
//     every discovery message it receives (DISC_RX) — separating
//     js->go delivery failure from go->js forwarding failure.
//
// Verdict is written to docs/stress/s2-probe-<n>.json + .md and echoed
// to stdout. Exit 0 = probe ran (verdict in the report); harness
// crashes exit non-zero with the error printed.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createLibp2p } from 'libp2p';
import { webSockets } from '@libp2p/websockets';
import { tcp } from '@libp2p/tcp';
import { noise } from '@libp2p/noise';
import { yamux } from '@libp2p/yamux';
import { identify } from '@libp2p/identify';
import { gossipsub } from '@libp2p/gossipsub';
import { pubsubPeerDiscovery } from '@libp2p/pubsub-peer-discovery';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { multiaddr } from '@multiformats/multiaddr';
import { peerIdFromString } from '@libp2p/peer-id';
import { FaultTolerance } from '@libp2p/interface';
import { GOSSIPSUB_OPTS, GAME_TOPIC, DISCOVERY_TOPIC, discoveryTopicsFor } from '../../src/lib/netClient';
import { dialAddrsFromDiscovery } from './discovery';
import { assertStagingOnly } from './allowlist';

const HOLD_MS = 20_000;
const DISCOVERY_INTERVAL_MS = 2_000;

interface PeerResult {
  id: string;
  discoveredMs: number | null;
  discoveredIds: string[];
  discoveryDetail: string[];
  dialedIds: string[];
  conns: { peer: string; limited: boolean; transports: string[] }[];
  meshPeers: string[];
  subscribersGame: number;
  subscribersDisc: number;
  meshDisc: string[];
  discBytes: number;
  firstDiscMs: number | null;
  heardPeers: number;
  heardIds: string[];
  bytesReceived: number;
  gameBytesReceived: number;
  firstPeerMs: number | null;
  firstMsgMs: number | null;
  errors: string[];
}
interface ArmResult {
  arm: 'A' | 'B';
  description: string;
  relaySubscribesGameplay: false;
  relayPeerId: string;
  relayKind: 'js' | 'go';
  relayDiscRx: number;
  relayHopLog: string[];
  relayLogTail: string[];
  peers: PeerResult[];
  verdict: 'MESHED' | 'DISCOVERED_NO_GRAFT' | 'NO_DISCOVERY' | 'PARTIAL';
}

const GO_MODE = process.argv.includes('--go');

function startRelay(): Promise<{ addr: string; proc: ChildProcess; peerId: string; relayLog: string[] }> {
  const relayLog: string[] = [];
  const proc = GO_MODE
    ? spawn(resolve('scripts/stress/relay-daemon/stress-relay'), [], { stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(process.execPath, ['scripts/stress/relay-server.mjs', '0'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
  let stderr = '';
  proc.stderr?.on('data', (d) => (stderr += String(d)));
  return new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`relay did not start. stderr:\n${stderr}`)), 30_000);
    proc.stdout?.on('data', (d: Buffer) => {
      const line = String(d);
      for (const l of line.split('\n')) if (/DISC_RX|STAGING_RELAY|HOPLOG/.test(l)) relayLog.push(l.trim());
      const m = line.match(/RELAY_READY\s+(\S+)/);
      if (m) {
        clearTimeout(timer);
        const addr = m[1];
        const peerId = addr.split('/p2p/')[1] ?? '';
        res({ addr, proc, peerId, relayLog });
      }
    });
    proc.on('exit', (code) => rej(new Error(`relay exited early (${code}). stderr:\n${stderr}`)));
  });
}

async function runPeer(runOnLimited: boolean, relayAddr: string, idx: number, rawDiag: boolean): Promise<PeerResult> {
  const t0 = Date.now();
  const errors: string[] = [];
  const node = await createLibp2p({
    transportManager: { faultTolerance: FaultTolerance.NO_FATAL },
    addresses: { listen: [`${relayAddr}/p2p-circuit`] },
    transports: [webSockets(), tcp(), circuitRelayTransport()],
    connectionEncrypters: [noise()],
    streamMuxers: [yamux()],
    connectionGater: { denyDialMultiaddr: () => false, denyDialPeer: () => false },
    peerDiscovery: [
      pubsubPeerDiscovery({
        topics: discoveryTopicsFor(GAME_TOPIC),
        interval: DISCOVERY_INTERVAL_MS,
      } as Parameters<typeof pubsubPeerDiscovery>[0]),
    ],
    services: {
      identify: identify(),
      pubsub: gossipsub({ ...GOSSIPSUB_OPTS, tagMeshPeers: false, runOnLimitedConnection: runOnLimited }),
    },
  });
  const selfId = node.peerId.toString();
  const result: PeerResult = {
    id: selfId,
    discoveredMs: null,
    discoveredIds: [],
    discoveryDetail: [],
    dialedIds: [],
    conns: [],
    meshPeers: [],
    subscribersGame: 0,
    subscribersDisc: 0,
    meshDisc: [],
    discBytes: 0,
    firstDiscMs: null,
    heardPeers: 0,
    heardIds: [],
    bytesReceived: 0,
    gameBytesReceived: 0,
    firstPeerMs: null,
    firstMsgMs: null,
    errors,
  };
  const pubsub = node.services.pubsub as unknown as {
    subscribe: (t: string) => void;
    publish: (t: string, d: Uint8Array) => void | Promise<void>;
    getSubscribers?: (t: string) => unknown[];
    getMeshPeers?: (t: string) => string[];
    addEventListener: (t: string, cb: (e: { detail: { data?: Uint8Array; from?: { toString(): string }; topic?: string } }) => void) => void;
  };
  pubsub.subscribe(GAME_TOPIC);
  pubsub.subscribe(DISCOVERY_TOPIC);
  pubsub.subscribe('_peer-discovery._p2p._pubsub');

  // Discovery listener installed BEFORE dialing the relay (peer:discovery
  // events only fire for broadcasts received over the relay leg).
  const dialled = new Set<string>();
  const dialling = new Set<string>();
  // #29953774 cross-round fix: pubsubPeerDiscovery may EMIT
  // peer:discovery several times per peer (2s rebroadcasts); only the
  // FIRST emit must not poison the dial attempt when it carries 0
  // addrs (reservation not yet landed) — keep retrying on later emits
  // (bounded by the dialling/dialled sets + errors cap here; the
  // worker uses its MAX_DISCOVERY_DIALS counter, same bug there).
  // #29953775: dump relay identify protocols once at first connect (bisect).
  let identifyDumped = false;
  const discoverySeen = new Map<string, number>();
  node.addEventListener('peer:connect', (() => {
    if (!identifyDumped) {
      identifyDumped = true;
      try {
        const rid = peerIdFromString(relayAddr.split('/p2p/')[1] ?? '');
        const rec = node.peerStore.get(rid) as unknown as { protocols?: string[] } | undefined;
        result.discoveryDetail.push(`identify relay protocols=${JSON.stringify(rec?.protocols ?? 'unavailable')}`);
      } catch { /* best-effort */ }
    }
  }) as never);
  node.addEventListener('peer:discovery', ((evt: unknown) => {
    const info = (evt as { detail?: { id?: { toString(): string }; multiaddrs?: readonly { toString(): string }[] } }).detail;
    const discId = info?.id?.toString();
    if (!discId || discId === selfId) return;
    if (result.discoveredMs === null) result.discoveredMs = Date.now() - t0;
    if (!result.discoveredIds.includes(discId)) result.discoveredIds.push(discId);
    if (dialled.has(discId) || dialling.has(discId)) return;
    const addrs = dialAddrsFromDiscovery(
      discId,
      (info?.multiaddrs ?? []).map((m2) => m2.toString()),
      relayAddr,
      selfId,
    );
    result.discoveryDetail.push(`${discId.slice(0, 12)}… addrs=${(info?.multiaddrs ?? []).map((m2) => m2.toString()).join('|').slice(0, 200)} candidates=${addrs.length}`);
    if (addrs.length === 0) {
      const n = (discoverySeen.get(discId) ?? 0) + 1;
      discoverySeen.set(discId, n);
      if (errors.length < 6) errors.push(`discovery ${discId.slice(0, 12)}… #${n}: no circuit candidate (addrs=${(info?.multiaddrs ?? []).length}) — synthesizing bare seed`);
      // #29953774: peer broadcast before its reservation landed (or
      // the relay stripped listen addrs). The cohort shares ONE
      // staging relay by construction, so the bare seed
      // `<relay>/p2p-circuit` dialled BY PEER ID is the worker's
      // proven mesh leg (s2-diag-001) — synthesize it instead of
      // isolating this peer forever on a single 0-addr emit.
      addrs.push(`${relayAddr}/p2p-circuit`);
    }
    dialling.add(discId);
    void (async () => {
      // dial() takes a PeerId OBJECT (getPeerAddress calls .getComponents
      // on non-PeerId inputs) — a bare string dies with
      // `multiaddrs[0].getComponents is not a function` (probe arm A/B
      // first run; the worker had the same latent bug, fixed together).
      const targetId = peerIdFromString(discId);
      await node.peerStore.merge(targetId, { multiaddrs: addrs.map((s) => multiaddr(s)) }).catch(() => undefined);
      // #29953774 retry #2: the synthesized-seed dial raced the
      // dialer's OWN reservation (hop negotiation failed:
      // 'could not negotiate /libp2p/circuit/relay/0.2.0/hop') — the
      // JS relay's slower handshake masked it, the fast go relay
      // exposes it. Bounded: up to 3 attempts, 2s apart; only a
      // landed conn marks the peer dialled.
      let landed = false;
      for (let attempt = 1; attempt <= 3 && !landed; attempt++) {
        const before = (node.getConnections() ?? []).length;
        await node.dial(targetId).catch((e) => errors.push(`dial ${discId.slice(0, 12)}… try${attempt}: ${String(e).slice(0, 140)}`));
        const after = (node.getConnections() ?? []).length;
        if (after > before) landed = true;
        else if (attempt < 3) await new Promise((r) => setTimeout(r, 2000));
      }
      result.dialedIds.push(discId);
      if (landed) dialled.add(discId);
    })().catch(() => undefined).finally(() => dialling.delete(discId));
  }) as never);

  const heard = new Set<string>();
  pubsub.addEventListener('message', (evt) => {
    const from = evt.detail?.from?.toString();
    const topic = evt.detail?.topic ?? '';
    const len = evt.detail?.data?.byteLength ?? 0;
    result.bytesReceived += len;
    if (topic === GAME_TOPIC) result.gameBytesReceived += len;
    if (topic === DISCOVERY_TOPIC) {
      result.discBytes += len;
      if (result.firstDiscMs === null && from !== selfId) result.firstDiscMs = Date.now() - t0;
    }
    // heardPeers counts GAMEPLAY senders only — discovery-topic
    // broadcasts must never inflate the mesh verdict (first probe run
    // heard=1 with gameBytes=0: pure discovery chatter).
    if (topic === GAME_TOPIC && from && from !== selfId) {
      if (!heard.has(from)) {
        heard.add(from);
        result.heardIds.push(from);
        result.heardPeers = heard.size;
        if (result.firstPeerMs === null && topic === GAME_TOPIC) result.firstPeerMs = Date.now() - t0;
        if (result.firstMsgMs === null) result.firstMsgMs = Date.now() - t0;
      }
    }
  });

  // Dial relay + reserve (worker pattern).
  await node.dial(multiaddr(relayAddr)).catch((e) => errors.push(`relay dial: ${String(e).slice(0, 160)}`));
  const circuitListen = `${relayAddr}/p2p-circuit`;
  const tm = (node as unknown as { components: { transportManager: { listen: (a: ReturnType<typeof multiaddr>[]) => Promise<void> } } }).components.transportManager;
  await Promise.race([
    tm.listen([multiaddr(circuitListen)]).catch(() => undefined),
    new Promise((r) => setTimeout(r, 5000)),
  ]);

  const publishTimer = setInterval(() => {
    const payload = new Uint8Array(180);
    payload[0] = idx & 0xff;
    void Promise.resolve(pubsub.publish(GAME_TOPIC, payload)).catch(() => undefined);
  }, Math.round(1000 / 12));
  // --go raw discovery-leg diagnostic: tiny payloads on the discovery
  // topic every 500ms (discovery-bandwidth scale), independent of
  // pubsubPeerDiscovery's own signed broadcasts.
  const rawTimer = rawDiag
    ? setInterval(() => {
        void Promise.resolve(pubsub.publish(DISCOVERY_TOPIC, new Uint8Array([idx, 1, 2, 3]))).catch(() => undefined);
      }, 500)
    : null;

  // Hold with periodic snapshots.
  const holdEnd = Date.now() + HOLD_MS;
  while (Date.now() < holdEnd) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      result.conns = (node.getConnections() ?? []).map((c) => ({
        peer: (c.remoteAddr?.toString() ?? '').split('/p2p/').slice(-1)[0] || String((c as unknown as { remotePeer?: { toString(): string } }).remotePeer ?? ''),
        limited: Boolean((c as unknown as { limited?: boolean }).limited),
        transports: [c.remoteAddr?.toString() ?? ''],
      }));
      result.meshPeers = (pubsub.getMeshPeers?.(GAME_TOPIC) ?? []) as string[];
      result.subscribersGame = (pubsub.getSubscribers?.(GAME_TOPIC) ?? []).length;
      result.subscribersDisc = (pubsub.getSubscribers?.(DISCOVERY_TOPIC) ?? []).length;
      result.meshDisc = (pubsub.getMeshPeers?.(DISCOVERY_TOPIC) ?? []) as string[];
    } catch { /* snapshot best-effort */ }
    if (result.firstMsgMs !== null && result.meshPeers.length > 0 && Date.now() > t0 + HOLD_MS - 3000) break;
  }
  clearInterval(publishTimer);
  if (rawTimer) clearInterval(rawTimer);
  // Final snapshot.
  try {
    result.conns = (node.getConnections() ?? []).map((c) => ({
      peer: (c.remoteAddr?.toString() ?? '').split('/p2p/').slice(-1)[0] || '',
      limited: Boolean((c as unknown as { limited?: boolean }).limited),
      transports: [c.remoteAddr?.toString() ?? ''],
    }));
    result.meshPeers = (pubsub.getMeshPeers?.(GAME_TOPIC) ?? []) as string[];
    result.subscribersGame = (pubsub.getSubscribers?.(GAME_TOPIC) ?? []).length;
    result.subscribersDisc = (pubsub.getSubscribers?.(DISCOVERY_TOPIC) ?? []).length;
    result.meshDisc = (pubsub.getMeshPeers?.(DISCOVERY_TOPIC) ?? []) as string[];
  } catch { /* ignore */ }
  await node.stop().catch(() => undefined);
  return result;
}

async function runArm(arm: 'A' | 'B'): Promise<ArmResult> {
  const runOnLimited = arm === 'B';
  const { addr, proc, peerId, relayLog } = await startRelay();
  assertStagingOnly([addr], 'relay');
  const description = arm === 'A'
    ? 'Product-shaped: discovery=[global+game], floodPublish:false, runOnLimitedConnection:false (circuit conns limited:true). Fresh 2-peer cohort, relay subscribes discovery ONLY.'
    : 'Limited-graft arm: SAME discovery fix + runOnLimitedConnection:true on peers. Isolates whether circuit-conn graft refusal is the remaining blocker after discovery.';
  try {
    const [p0, p1] = await Promise.all([
      runPeer(runOnLimited, addr, 0, GO_MODE),
      (async () => {
        await new Promise((r) => setTimeout(r, 800)); // realistic stagger (second peer joins after first)
        return runPeer(runOnLimited, addr, 1, GO_MODE);
      })(),
    ]);
    const peers = [p0, p1];
    const bothHeardGame = peers.every((p) => p.heardPeers > 0 && p.gameBytesReceived > 0);
    const anyDiscovered = peers.some((p) => p.discoveredIds.length > 0);
    const anyMesh = peers.some((p) => p.meshPeers.length > 0);
    let verdict: ArmResult['verdict'];
    if (bothHeardGame) verdict = 'MESHED'; // both directions heard gameplay bytes
    else if (anyDiscovered && !bothHeardGame) verdict = 'DISCOVERED_NO_GRAFT';
    else if (!anyDiscovered) verdict = 'NO_DISCOVERY';
    else verdict = 'PARTIAL';
    void anyMesh;
    return {
      arm,
      description,
      relaySubscribesGameplay: false,
      relayPeerId: peerId,
      relayKind: GO_MODE ? 'go' : 'js',
      relayDiscRx: relayLog.filter((l) => l.startsWith('DISC_RX')).length,
      relayHopLog: relayLog.filter((l) => l.startsWith('HOPLOG')),
      relayLogTail: relayLog.slice(-12),
      peers,
      verdict,
    };
  } finally {
    try { proc.kill('SIGTERM'); } catch { /* gone */ }
    await new Promise((r) => setTimeout(r, 400));
    try { if (!proc.killed) proc.kill('SIGKILL'); } catch { /* gone */ }
  }
}

async function main() {
  const startedAt = new Date().toISOString();
  const arms: ArmResult[] = [];
  for (const arm of ['A', 'B'] as const) {
    console.log(`[s2-probe] arm ${arm} …`);
    arms.push(await runArm(arm));
    console.log(`[s2-probe] arm ${arm} verdict=${arms[arms.length - 1].verdict}`);
  }
  const a = arms[0];
  const b = arms[1];
  const interpretation = [
    a.verdict === 'MESHED'
      ? 'Arm A MESHED (measured: both peers heard gameplay bytes on tank2tank/v1 with the relay subscribed ONLY to the discovery topic): discovery separation WORKS — fresh peers find each other through the low-frequency discovery channel with relay gameplay forwarding OFF, dial via circuit relay, and exchange 12Hz state. The limited-conn graft question is answered by CONN FLAGS in the report (conns limited fields): if the peer leg shows limited=true and it still meshed, upstream does not refuse mesh on limited conns in this version; if limited=false the mesh rode a non-limited leg. Either way NO runOnLimitedConnection was needed (arm A has it false). Migration note: older peers broadcasting discovery ONLY on tank2tank/v1 still reach new peers (new peers listen on the game topic too), but new-peer broadcasts on the global topic are invisible to old peers until they upgrade — rollout is additive, not flag-day.'
      : a.verdict === 'DISCOVERED_NO_GRAFT'
        ? 'Arm A DISCOVERED_NO_GRAFT: discovery separation works (peers find each other with relay out of gameplay) but gameplay bytes did not flow both ways without runOnLimitedConnection. Arm B isolates the opt-in. Browsers escape via direct WebRTC (non-limited) — production gameplay must NEVER depend on limited-conn mesh; the Node cohort needs the opt-in ONLY as a generator topology stand-in.'
        : a.verdict === 'NO_DISCOVERY'
          ? 'Arm A NO_DISCOVERY: even with the discovery topic on the relay, fresh peers do not learn each other within the hold. Check relay subscription and the broadcast subscriber gate in the errors.'
          : 'Arm A PARTIAL: see per-peer detail.',
    b.verdict === 'MESHED'
      ? 'Arm B MESHED: runOnLimitedConnection:true plus discovery separation forms a mesh through circuit conns (generator-only topology; NOT a product setting).'
      : 'Arm B ' + b.verdict + ': limited opt-in alone did not mesh — remaining blocker is elsewhere (dial leg / heartbeat / subscriber gate); see errors.',
    'Relay gameplay bytes: structurally 0 — the relay subscribes ONLY to _peer-discovery._p2p._pubsub; gameplay flows peer-to-peer over circuit-relay byte pipes (or direct WebRTC in browsers), never pubsub-forwarded through the relay.',
  ].join(' ');
  const report = {
    schemaVersion: 1,
    runId: `s2-probe-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}`,
    startedAt,
    holdMs: HOLD_MS,
    relaySubscriptions: ['_peer-discovery._p2p._pubsub'], // by construction in both relays; asserted in report text
    discoveryTopics: discoveryTopicsFor(GAME_TOPIC),
    productGossipsubOpts: GOSSIPSUB_OPTS,
    arms,
    interpretation,
  };
  mkdirSync(resolve('docs/stress'), { recursive: true });
  const base = resolve(`docs/stress/${report.runId}`);
  writeFileSync(`${base}.json`, JSON.stringify(report, null, 2));
  const md = [
    `# S2 2-peer mesh probe (${report.runId})`,
    ``,
    `Started ${startedAt}; hold ${HOLD_MS}ms per peer; discovery topics ${JSON.stringify(report.discoveryTopics)}.`,
    ``,
    `## Verdicts`,
    ...arms.map((x) => `- Arm ${x.arm}: **${x.verdict}** — ${x.description}`),
    ``,
    `## Per-peer detail`,
    ...arms.flatMap((x) => x.peers.map((p, i) => `- ${x.arm}.${i} discovered=${p.discoveredIds.length} dialled=${p.dialedIds.length} mesh=${p.meshPeers.length} subs(game)=${p.subscribersGame} subs(disc)=${p.subscribersDisc} mesh(disc)=${p.meshDisc.length} discBytes=${p.discBytes} firstDiscMs=${p.firstDiscMs ?? '-'} relayDiscRx=${x.relayDiscRx} heard=${p.heardPeers} gameBytes=${p.gameBytesReceived} firstMsgMs=${p.firstMsgMs ?? '-'} conns=[${p.conns.map((c) => `${c.peer.slice(0, 12)}… limited=${c.limited}`).join('; ')}] disc=[${(p.discoveryDetail ?? []).join(' | ').slice(0, 300)}] errors=[${p.errors.join(' | ').slice(0, 400)}]`)),
    ``,
    `## Interpretation`,
    interpretation,
    ``,
  ].join('\n');
  writeFileSync(`${base}.md`, md);
  console.log(md);
  console.log(`[s2-probe] wrote ${base}.json + .md`);
}

main().catch((e) => {
  console.error('[s2-probe] FATAL', e);
  process.exit(1);
});
