import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';

/** Map the games host to its public DNS answer for Chromium on a tailnet node. */
export async function healthChromiumDns(
  gamesOrigin: string,
  resolve4: (hostname: string) => Promise<string[]> = publicResolve4,
): Promise<{ args: string[]; mapping?: { hostname: string; address: string } }> {
  const hostname = new URL(gamesOrigin).hostname;
  // Local fixtures do not use DNS. Reject private IP literals so they cannot produce a false public-path pass.
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1') return { args: [] };
  if (isIP(hostname)) {
    if (!isPublicIpv4(hostname)) throw new Error('games host is not a public IPv4 address');
    return { args: [], mapping: { hostname, address: hostname } };
  }
  const addresses = await resolve4(hostname);
  const address = addresses.find(isPublicIpv4);
  if (!address) throw new Error('games host has no public IPv4 DNS answer');
  return { args: [`--host-resolver-rules=MAP ${hostname} ${address}`], mapping: { hostname, address } };
}

async function publicResolve4(hostname: string): Promise<string[]> {
  const resolver = new Resolver();
  resolver.setServers(['1.1.1.1', '8.8.8.8']);
  return resolvePublicHost(hostname, resolver);
}

export async function resolvePublicHost(
  hostname: string,
  resolver: { resolve4(hostname: string): Promise<string[]>; cancel(): void },
  timeoutMs = 12_000,
): Promise<string[]> {
  const timer = setTimeout(() => resolver.cancel(), timeoutMs);
  try {
    return await resolver.resolve4(hostname);
  } finally {
    clearTimeout(timer);
  }
}

function isPublicIpv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number) as [number, number, number, number];
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}
