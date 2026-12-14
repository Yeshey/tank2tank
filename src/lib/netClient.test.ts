import { describe, expect, it } from 'vitest';
import { parseBootstrapJson, usableBootstrap } from './netClient';

// QA BUG-1 (#6): on HTTPS origins the insecure ws:// bootstrap can never
// connect (Mixed Content) — it must be filtered out so the peer connects
// via WebTransport instead of sitting at 'connecting:0' forever.
describe('usableBootstrap', () => {
  const WT = '/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiA/p2p/12D3KooW';
  const WS = '/ip6/2603::1/tcp/4002/ws/p2p/12D3KooW';
  const WSS = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooW';

  it('drops ws:// addrs on https origins, keeps webtransport/wss', () => {
    expect(usableBootstrap([WT, WS, WSS], 'https:')).toEqual([WT, WSS]);
  });
  it('keeps ws:// addrs on http origins (loopback/preview)', () => {
    expect(usableBootstrap([WT, WS], 'http:')).toEqual([WT, WS]);
  });
  it('keeps everything when protocol unknown (SSR/unit)', () => {
    expect(usableBootstrap([WT, WS], undefined)).toEqual([WT, WS]);
  });
  it('never leaves an https page with no usable bootstrap when WT present', () => {
    const out = usableBootstrap([WS, WT], 'https:');
    expect(out).toContain(WT);
    expect(out.some((m) => m.includes('/ws/p2p/'))).toBe(false);
  });
});

describe('parseBootstrapJson (dynamic discovery, directive P1-4)', () => {
  const WT = '/ip6/2603::1/udp/4001/quic-v1/webtransport/certhash/uEiNEW/p2p/12D3KooW';
  const WSS = '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooW';
  const WRD = '/ip6/2603::1/udp/4001/webrtc-direct/certhash/uEiX/p2p/12D3KooW';

  it('parses live dashboard format (kuboMultiaddrs + tailscaleWssMultiaddr)', () => {
    const out = parseBootstrapJson({ kuboMultiaddrs: [WT, WRD, '/ip6/2603::1/tcp/4001/p2p/12D3KooW'], tailscaleWssMultiaddr: WSS });
    expect(out).toContain(WT);
    expect(out).toContain(WSS);
    expect(out).toContain(WRD);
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
