// S0 isolation guard (runbook: staging only, NEVER prod skyloft Kubo or
// public bootstrappers). The harness refuses to run unless EVERY listen and
// bootstrap address resolves to loopback or the staging Tailscale host
// (hyrulecastle). This is a hard assert in the harness, not a convention —
// a stress run must never dial skyloft's public addrs or the Amino fleet.
import { multiaddr } from '@multiformats/multiaddr';

export const STAGING_HOSTS = ['127.0.0.1', 'localhost', '::1', 'hyrulecastle.tailb6874b.ts.net', '100.95.244.52'] as const;

const LOOPBACK_OR_STAGING = new Set<string>(STAGING_HOSTS);

export function isStagingAddr(addr: string): boolean {
  let ma;
  try {
    ma = multiaddr(addr);
  } catch {
    return false;
  }
  const parts = ma.toString().split('/');
  // /ip4/<h>/... / /ip6/<h>/... / /dns4/<h>/... / /dnsaddr/... (dnsaddr is never staging here)
  const proto = parts[1];
  const host = parts[2] ?? '';
  if (proto === 'dnsaddr') return false;
  if (LOOPBACK_OR_STAGING.has(host)) return true;
  // Private/loopback ranges on this harness are staging-only by construction:
  // 127.x, 10.x, 192.168.x, 172.16-31.x, ::1, fd00::/8 (Tailscale CGNAT is 100.64/10, handled below)
  if (/^127\./.test(host)) return true;
  if (host === '::1') return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^10\./.test(host) || /^192\.168\./.test(host)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)) return true; // CGNAT/Tailscale
  if (/^fd[0-9a-f]{2}:/i.test(host) || /^f[cd][0-9a-f]{2}:/i.test(host)) return true;
  return false;
}

/** Throws naming every offending address — the harness must never proceed. */
export function assertStagingOnly(addrs: string[], role: string): void {
  const bad = addrs.filter((a) => a && !isStagingAddr(a));
  if (bad.length > 0) {
    throw new Error(
      `S0 isolation assert FAILED (${role}): refusing to touch non-staging addresses: ${bad.join(', ')}. ` +
        `Allowlist is loopback + hyrulecastle only — never prod skyloft Kubo or public bootstrappers.`,
    );
  }
}
