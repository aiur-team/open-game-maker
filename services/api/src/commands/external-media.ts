import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Readable } from 'node:stream';

// An aiur Command can name its option media by an outside https URL. The browser used to load that URL as is, so the
// file was readable by anyone holding the link and the deck depended on the outside host (#1910). The API now copies it
// into the blob store once and signs it like every other review file. This fetch is the only door from the API to an
// address a worker chose, so it refuses anything that is not a public https host: private, loopback, link-local,
// tailnet (CGNAT) and other reserved addresses, checked on every resolved address at connect time (no DNS rebinding
// window) and again on every redirect hop.

export class ExternalMediaRefused extends Error {
  override name = 'ExternalMediaRefused';
}

export interface ExternalMediaPolicy {
  protocols: readonly string[];
  /** Allowed `URL.port` values; '' is the protocol's default port. Empty list allows any port (tests only). */
  ports: readonly string[];
  allowAddress: (address: string) => boolean;
}

// One list per family: a single BlockList matches IPv4 addresses against IPv4-mapped IPv6 rules, so `::ffff:0:0/96`
// would block every IPv4 address.
const blocked4 = new BlockList();
const blocked6 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked4.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['::', 127],
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  blocked6.addSubnet(network, prefix, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  return family === 4 ? !blocked4.check(address, 'ipv4') : !blocked6.check(address, 'ipv6');
}

export const PUBLIC_HTTPS: ExternalMediaPolicy = { protocols: ['https:'], ports: [''], allowAddress: isPublicAddress };

const MAX_REDIRECTS = 3;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

function vettedLookup(allow: (address: string) => boolean): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { family: options.family, hints: options.hints, all: true }, (error, found) => {
      if (error) return callback(error, '', 0);
      const addresses = found as unknown as LookupAddress[];
      if (addresses.length === 0 || addresses.some(({ address }) => !allow(address)))
        return callback(new ExternalMediaRefused('address not allowed'), '', 0);
      if (options.all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, addresses);
      return callback(null, addresses[0]!.address, addresses[0]!.family);
    });
  };
}

function vetUrl(url: URL, policy: ExternalMediaPolicy): void {
  if (!policy.protocols.includes(url.protocol)) throw new ExternalMediaRefused('protocol not allowed');
  if (url.username || url.password) throw new ExternalMediaRefused('credentials not allowed');
  if (policy.ports.length > 0 && !policy.ports.includes(url.port)) throw new ExternalMediaRefused('port not allowed');
  // An address literal never goes through the lookup, so it is checked here.
  const host = url.hostname.replace(/^\[|\]$/gu, '');
  if (isIP(host) !== 0 && !policy.allowAddress(host)) throw new ExternalMediaRefused('address not allowed');
}

function get(url: URL, policy: ExternalMediaPolicy, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
      url,
      {
        method: 'GET',
        agent: false,
        lookup: vettedLookup(policy.allowAddress),
        signal,
        headers: { accept: 'image/*, video/*, audio/*', 'user-agent': 'ogm-media-copy' },
      },
      resolve,
    );
    request.on('error', reject);
    request.end();
  });
}

/** Opens an outside media file for copying. `accept` lists the MIME prefixes the caller expects (`image/`); SVG is
 * never accepted, because a stored SVG could run script where the app serves it. */
export async function fetchExternalMedia(
  raw: string,
  options: { accept: readonly string[]; maxBytes: number; signal: AbortSignal },
  policy: ExternalMediaPolicy = PUBLIC_HTTPS,
): Promise<{ mime: string; body: ReadableStream<Uint8Array> }> {
  if (!URL.canParse(raw)) throw new ExternalMediaRefused('invalid url');
  let url = new URL(raw);
  for (let hop = 0; ; hop += 1) {
    vetUrl(url, policy);
    const response = await get(url, policy, options.signal);
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (REDIRECTS.has(status) && location) {
      response.destroy();
      if (hop >= MAX_REDIRECTS || !URL.canParse(location, url)) throw new ExternalMediaRefused('bad redirect');
      url = new URL(location, url);
      continue;
    }
    const mime = (response.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    const length = Number(response.headers['content-length']);
    const refusal =
      status !== 200
        ? `status ${status}`
        : !options.accept.some((prefix) => mime.startsWith(prefix)) || mime.includes('svg')
          ? 'type not allowed'
          : Number.isFinite(length) && length > options.maxBytes
            ? 'too large'
            : undefined;
    if (refusal) {
      response.destroy();
      throw new ExternalMediaRefused(refusal);
    }
    return { mime, body: Readable.toWeb(response) as ReadableStream<Uint8Array> };
  }
}
