import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  SKYLOFT_PEER_ID, JOIN_DIAG_MIN_INTERVAL_MS, bootstrapPeerIdOf, buildBootstrapDiag,
  buildReservationDiag, classifyBootstrapAddr, countDirectWebrtcPeers, emptyJoinDiag,
  formatBytes, formatJoinDiagLines, shortPeerId, shouldEmitDiagTick, type JoinDiag,
} from './joinDiag';

const SKY_WT = '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiAH8Dmnm8O74BFh1gLUZB3KTOu8FOGX1PR85b1yhg8MKA/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
const SKY_WSS = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
const SG1 = '/dnsaddr/sg1.bootstrap.libp2p.io/p2p/QmcZf59bWwK5XFi76CZX8cbJ4BhTzzA3gU1ZjYZcYW3dwt';
const EMPTY = { connectedPeerIds: [] as string[], inFlightAddrs: [] as string[], failedPeerIds: [] as string[] };

describe('joinDiag empty diag (honest zeros)', () => {
  it('reads all zeros with hop unknown and no reservation before any signal lands', () => {
    const d = emptyJoinDiag();
    expect(d.peerId).toBe('');
    expect(d.bootstraps).toEqual([]);
    expect(d.reservation).toEqual({ reserved: false, hop: 'unknown' });
    expect(d.topicPeers).toBe(0);
    expect(d.playerPeers).toBe(0);
    expect(d.directWebrtcPeers).toBe(0);
    expect(d.relayPeers).toBe(0);
    expect(d.transports).toEqual([]);
    expect(d.ipfs).toMatchObject({ cid: null, seeded: false, blocksSeeded: 0, walkIncomplete: false, blocksFetched: 0, bytesFetched: 0, blocksServed: 0, bytesServed: 0 });
    expect(d.ipfs.fetchedBySource).toEqual({ blocksGateway: 0, bytesGateway: 0, blocksBitswap: 0, bytesBitswap: 0 });
  });
});

describe('classifyBootstrapAddr / bootstrapPeerIdOf / shortPeerId', () => {
  it('classifies skyloft by host and by Kubo peer id (WT/WSS/WS trio)', () => {
    expect(classifyBootstrapAddr(SKY_WSS)).toEqual({ peerId: SKYLOFT_PEER_ID, kind: 'skyloft', label: 'skyloft' });
    expect(classifyBootstrapAddr(SKY_WT).kind).toBe('skyloft');
  });
  it('classifies /dnsaddr/ fleet addrs as public with the host label', () => {
    expect(classifyBootstrapAddr(SG1)).toEqual({ peerId: 'QmcZf59bWwK5XFi76CZX8cbJ4BhTzzA3gU1ZjYZcYW3dwt', kind: 'public', label: 'sg1.bootstrap.libp2p.io' });
  });
  it('classifies anything else as custom with a short id label', () => {
    const c = classifyBootstrapAddr('/ip4/127.0.0.1/tcp/9/wss/p2p/12D3KooWDeadBootstrapPeerForJoinGateTest0000000');
    expect(c.kind).toBe('custom');
    expect(c.label).toBe('12D3KooW…0000');
  });
  it('bootstrapPeerIdOf extracts the trailing /p2p/<id> and reads "" otherwise', () => {
    expect(bootstrapPeerIdOf(SKY_WSS)).toBe(SKYLOFT_PEER_ID);
    expect(bootstrapPeerIdOf('/webrtc')).toBe('');
    expect(bootstrapPeerIdOf('')).toBe('');
  });
  it('shortPeerId: empty reads as —, long ids elide, short ids pass through', () => {
    expect(shortPeerId('')).toBe('—');
    expect(shortPeerId('abc')).toBe('abc');
    expect(shortPeerId('12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ')).toBe('12D3KooW…wQWZ');
  });
});

describe('buildBootstrapDiag', () => {
  it('collapses the skyloft trio to ONE row; publics stay distinct', () => {
    const rows = buildBootstrapDiag([SKY_WT, SKY_WSS, SG1], EMPTY);
    expect(rows.map((r) => [r.label, r.kind, r.state])).toEqual([
      ['skyloft', 'skyloft', 'pending'],
      ['sg1.bootstrap.libp2p.io', 'public', 'pending'],
    ]);
  });
  it('connected wins over in-flight and failed (best evidence across addrs)', () => {
    const rows = buildBootstrapDiag([SKY_WT, SKY_WSS], {
      connectedPeerIds: [SKYLOFT_PEER_ID], inFlightAddrs: [SKY_WSS], failedPeerIds: [SKYLOFT_PEER_ID],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe('connected');
  });
  it('in-flight beats failed (a retry in progress reads pending, not the stale failure)', () => {
    const rows = buildBootstrapDiag([SKY_WSS], { connectedPeerIds: [], inFlightAddrs: [SKY_WSS], failedPeerIds: [SKYLOFT_PEER_ID] });
    expect(rows[0].state).toBe('pending');
  });
  it('failed when the peer last dial failed and nothing is in flight/connected', () => {
    const rows = buildBootstrapDiag([SKY_WSS], { connectedPeerIds: [], inFlightAddrs: [], failedPeerIds: [SKYLOFT_PEER_ID] });
    expect(rows[0].state).toBe('failed');
  });
  it('never-attempted reads pending (honest: unknown is not failed)', () => {
    expect(buildBootstrapDiag([SG1], EMPTY)[0].state).toBe('pending');
  });
  it('addrs without a peer id key by addr (never silently dropped)', () => {
    const rows = buildBootstrapDiag(['/webrtc', '/webrtc'], EMPTY);
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe('pending');
  });
  it('published DEFAULT_BOOTSTRAP yields one skyloft (Kubo, all addrs incl. udp/4101+:443) + 4 publics (fleet drift guard)', async () => {
    const { DEFAULT_BOOTSTRAP } = await import('./netClient');
    const rows = buildBootstrapDiag(DEFAULT_BOOTSTRAP, EMPTY);
    expect(rows.map((r) => r.kind)).toEqual(['skyloft', 'public', 'public', 'public', 'public']);
    expect(rows[0].peerId).toBe(SKYLOFT_PEER_ID);
    expect(rows[1].label).toBe('sg1.bootstrap.libp2p.io');
  });
});

describe('buildReservationDiag', () => {
  it('reserved=false until a /p2p-circuit listen addr exists', () => {
    expect(buildReservationDiag(['/webrtc', '/p2p/12D3KooX'], []).reserved).toBe(false);
    expect(buildReservationDiag(['/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ/p2p-circuit/webrtc/p2p/12D3KooWselfselfselfselfself00000'], []).reserved).toBe(true);
  });
  it('hop precedence: any yes > any no > unknown (empty evidence = identify not landed)', () => {
    expect(buildReservationDiag([], []).hop).toBe('unknown');
    expect(buildReservationDiag([], ['no']).hop).toBe('no');
    expect(buildReservationDiag([], ['no', 'yes']).hop).toBe('yes');
    expect(buildReservationDiag([], ['yes', 'no']).hop).toBe('yes');
    expect(buildReservationDiag([], ['unknown']).hop).toBe('unknown');
  });
});

describe('countDirectWebrtcPeers', () => {
  it('counts distinct direct peers once; relayed/non-direct never count', () => {
    expect(countDirectWebrtcPeers([
      { peerId: 'p1', direct: true }, { peerId: 'p1', direct: true },
      { peerId: 'p2', direct: false }, { peerId: 'p3', direct: true }, { peerId: '', direct: true },
    ])).toBe(2);
    expect(countDirectWebrtcPeers([])).toBe(0);
  });
});

describe('shouldEmitDiagTick (≤4 Hz emission gate)', () => {
  it('emits at most once per 250 ms; the boundary itself is due', () => {
    expect(JOIN_DIAG_MIN_INTERVAL_MS).toBe(250);
    expect(shouldEmitDiagTick(1000, 1000)).toBe(false);
    expect(shouldEmitDiagTick(1000, 1249)).toBe(false);
    expect(shouldEmitDiagTick(1000, 1250)).toBe(true);
    expect(shouldEmitDiagTick(1000, 5000)).toBe(true);
  });
  it('non-finite / backwards clocks read as due (never wedge the panel)', () => {
    expect(shouldEmitDiagTick(-Infinity, 0)).toBe(true);
    expect(shouldEmitDiagTick(NaN, 100)).toBe(true);
    expect(shouldEmitDiagTick(1000, NaN)).toBe(true);
    expect(shouldEmitDiagTick(1000, 500)).toBe(true);
  });
});

describe('formatBytes / formatJoinDiagLines', () => {
  it('formatBytes: honest units, garbage reads as 0 B', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
    expect(formatBytes(NaN)).toBe('0 B');
    expect(formatBytes(-5)).toBe('0 B');
    expect(formatBytes(Infinity)).toBe('0 B');
  });
  it('formats the full panel from a populated diag (stable substrings)', () => {
    const diag: JoinDiag = {
      peerId: SKYLOFT_PEER_ID,
      bootstraps: [
        { peerId: SKYLOFT_PEER_ID, label: 'skyloft', kind: 'skyloft', state: 'connected', addr: SKY_WSS },
        { peerId: 'QmcZf59bWwK5XFi76CZX8cbJ4BhTzzA3gU1ZjYZcYW3dwt', label: 'sg1.bootstrap.libp2p.io', kind: 'public', state: 'pending', addr: SG1 },
      ],
      reservation: { reserved: true, hop: 'yes' },
      topicPeers: 3, playerPeers: 2, directWebrtcPeers: 1, relayPeers: 2,
      transports: ['wss', 'webrtc'],
      ipfs: { cid: 'bafyTestCid', seeded: true, blocksSeeded: 12, walkIncomplete: false, blocksFetched: 12, bytesFetched: 4096, blocksServed: 3, bytesServed: 1024, fetchedBySource: { blocksGateway: 10, bytesGateway: 3072, blocksBitswap: 2, bytesBitswap: 1024 } },
    };
    const lines = formatJoinDiagLines(diag);
    expect(lines).toContain('node 12D3KooW…wQWZ');
    expect(lines).toContain('transports wss, webrtc');
    expect(lines).toContain('bootstraps 1/2 connected');
    expect(lines).toContain('bootstrap skyloft (skyloft): connected');
    expect(lines).toContain('bootstrap sg1.bootstrap.libp2p.io (public): pending');
    expect(lines).toContain('relay reservation held · hop yes · relay peers 2');
    expect(lines).toContain('topic peers 3 · players 2');
    expect(lines).toContain('direct webrtc peers 1');
    expect(lines).toContain('page CID bafyTestCid');
    expect(lines).toContain('seeded yes · blocks seeded 12');
    expect(lines).toContain('fetched 12 blocks (4.0 KB) — gateway 10 (3.0 KB) · bitswap 2 (1.0 KB)');
    expect(lines).toContain('served 3 blocks (1.0 KB) via bitswap');
  });
  it('formats honest zeros for null/undefined/empty diag (no NaN, no undefined)', () => {
    for (const lines of [formatJoinDiagLines(null), formatJoinDiagLines(undefined), formatJoinDiagLines(emptyJoinDiag())]) {
      expect(lines.join('\n')).not.toContain('NaN');
      expect(lines.join('\n')).not.toContain('undefined');
      expect(lines).toContain('node —');
      expect(lines).toContain('bootstraps 0/0 connected');
      expect(lines).toContain('relay reservation pending · hop unknown · relay peers 0');
      expect(lines).toContain('fetched 0 blocks (0 B) — gateway 0 (0 B) · bitswap 0 (0 B)');
    }
  });
  it('flags an incomplete walk on the seeded line', () => {
    const d = emptyJoinDiag();
    d.ipfs.walkIncomplete = true;
    expect(formatJoinDiagLines(d)).toContain('seeded no · blocks seeded 0 (walk incomplete)');
  });
});

describe('joinDiag wiring guards (netClient status surface)', () => {
  const src = () => readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
  it('NetStatus carries the additive joinDiag; refreshPeers rebuilds it ≤4 Hz', () => {
    const s = src();
    expect(s).toContain('joinDiag?: JoinDiag');
    expect(s).toMatch(/shouldEmitDiagTick\(lastDiagEmitMs, nowMs\)/);
    expect(s).toContain('buildBootstrapDiag(bootstrapList');
    expect(s).toContain('buildReservationDiag(node.getMultiaddrs()');
    expect(s).toContain('countDirectWebrtcPeers(directWebrtcConns)');
    expect(s).toContain('fetchedBySource: {');
  });
  it('the SKYLOFT_PEER_ID literal matches netClient KUBO_PEER_ID', () => {
    expect(src()).toContain(`const KUBO_PEER_ID = '${SKYLOFT_PEER_ID}'`);
  });
});
