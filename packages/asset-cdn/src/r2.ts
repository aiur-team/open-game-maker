import { createHash, createHmac } from 'node:crypto';
import { extname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { loadEnv } from '@ogm/config';

import { assertObjectKey, FsCdnTarget, OBJECT_KEY, type CdnTarget, type ObjectHead } from './target.js';

export type R2Config = {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Defaults to `https://<accountId>.r2.cloudflarestorage.com`. */
  endpoint?: string;
  timeoutMs?: number;
  /** The pause before each repeat of a HEAD or PUT the store did not answer properly. */
  retryDelaysMs?: readonly number[];
  fetch?: typeof fetch;
};

/** A publish asks the store about a thousand files, so one lost request must not cost it. */
const RETRY_DELAYS_MS = [500, 2_000, 8_000];
const EMPTY_SHA256 = createHash('sha256').digest('hex');
// Objects are immutable by hash, so the edge and browsers may keep them forever.
const CACHE_CONTROL = 'public, max-age=31536000, immutable';
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  avif: 'image/avif',
  css: 'text/css; charset=utf-8',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  html: 'text/html; charset=utf-8',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  js: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  ktx2: 'image/ktx2',
  m4a: 'audio/mp4',
  mjs: 'text/javascript; charset=utf-8',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  ogg: 'audio/ogg',
  png: 'image/png',
  svg: 'image/svg+xml',
  txt: 'text/plain; charset=utf-8',
  wasm: 'application/wasm',
  wav: 'audio/wav',
  webm: 'video/webm',
  webp: 'image/webp',
};

/** RFC 3986 encoding, as SigV4 canonical requests require. */
const encode = (value: string) =>
  encodeURIComponent(value).replace(/[!'()*]/gu, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
const canonicalQuery = (query: Record<string, string>) =>
  Object.keys(query)
    .sort()
    .map((name) => `${encode(name)}=${encode(query[name]!)}`)
    .join('&');
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest();

/**
 * AWS Signature Version 4 `Authorization` header for one request. `headers` holds every header to sign, including
 * `host`, `x-amz-date` and `x-amz-content-sha256`, with lower-case names.
 */
export function signV4(input: {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service: string;
}): string {
  const amzDate = input.headers['x-amz-date']!;
  const day = amzDate.slice(0, 8);
  const names = Object.keys(input.headers).sort();
  const canonical = [
    input.method,
    input.path.split('/').map(encode).join('/'),
    canonicalQuery(input.query),
    ...names.map((name) => `${name}:${input.headers[name]!.trim()}`),
    '',
    names.join(';'),
    input.headers['x-amz-content-sha256']!,
  ].join('\n');
  const scope = `${day}/${input.region}/${input.service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonical).digest('hex')].join('\n');
  let key = hmac(`AWS4${input.secretAccessKey}`, day);
  for (const part of [input.region, input.service, 'aws4_request']) key = hmac(key, part);
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
}

/**
 * Cloudflare R2 over its S3 API. A put sends the body's SHA-256 both as the signed payload hash and as
 * `x-amz-checksum-sha256`, so R2 refuses bytes that do not match; head reads that checksum back (or the
 * `x-amz-meta-sha256` the put also wrote, for an object stored without a checksum).
 */
export class R2CdnTarget implements CdnTarget {
  private readonly endpoint: string;
  private readonly fetch: typeof fetch;

  constructor(private readonly config: R2Config) {
    this.endpoint = (config.endpoint ?? `https://${config.accountId}.r2.cloudflarestorage.com`).replace(/\/+$/u, '');
    this.fetch = config.fetch ?? fetch;
  }

  async head(key: string): Promise<ObjectHead | null> {
    assertObjectKey(key);
    const response = await this.requestWithRetry('HEAD', key, {}, { 'x-amz-checksum-mode': 'ENABLED' });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`R2 HEAD ${key} failed with ${response.status}`);
    const checksum = response.headers.get('x-amz-checksum-sha256');
    const sha256 = checksum
      ? Buffer.from(checksum, 'base64').toString('hex')
      : (response.headers.get('x-amz-meta-sha256') ?? '');
    return { bytes: Number(response.headers.get('content-length')), sha256 };
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    assertObjectKey(key);
    const digest = createHash('sha256').update(bytes).digest();
    const response = await this.requestWithRetry(
      'PUT',
      key,
      {},
      {
        'cache-control': CACHE_CONTROL,
        'content-type': CONTENT_TYPES[extname(key).slice(1)] ?? 'application/octet-stream',
        'x-amz-checksum-sha256': digest.toString('base64'),
        'x-amz-meta-sha256': digest.toString('hex'),
      },
      bytes,
    );
    if (!response.ok) throw new Error(`R2 PUT ${key} failed with ${response.status}`);
  }

  async delete(key: string): Promise<void> {
    assertObjectKey(key);
    const response = await this.request('DELETE', key);
    if (!response.ok && response.status !== 404) throw new Error(`R2 DELETE ${key} failed with ${response.status}`);
  }

  async *list(): AsyncIterable<{ key: string; bytes: number }> {
    let token: string | undefined;
    do {
      const query: Record<string, string> = { 'list-type': '2', 'max-keys': '1000' };
      if (token) query['continuation-token'] = token;
      const response = await this.request('GET', '', query);
      if (!response.ok) throw new Error(`R2 list failed with ${response.status}`);
      const xml = await response.text();
      for (const [, body] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/gu)) {
        const key = /<Key>([^<]*)<\/Key>/u.exec(body!)?.[1];
        const size = /<Size>(\d+)<\/Size>/u.exec(body!)?.[1];
        if (key && size && OBJECT_KEY.test(key)) yield { key, bytes: Number(size) };
      }
      token = /<IsTruncated>true<\/IsTruncated>/u.test(xml)
        ? unescapeXml(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/u.exec(xml)?.[1] ?? '')
        : undefined;
      if (token === '') throw new Error('R2 list truncated without a continuation token');
    } while (token);
  }

  /** Repeats on a network error, 429 or 5xx: both HEAD and a PUT by hash give the same result however often they run. */
  private async requestWithRetry(...args: Parameters<R2CdnTarget['request']>): Promise<Response> {
    for (const delay of this.config.retryDelaysMs ?? RETRY_DELAYS_MS) {
      try {
        const response = await this.request(...args);
        if (response.status !== 429 && response.status < 500) return response;
      } catch {
        // The last try below reports it.
      }
      await sleep(delay);
    }
    return this.request(...args);
  }

  private async request(
    method: string,
    key: string,
    query: Record<string, string> = {},
    extra: Record<string, string> = {},
    body?: Uint8Array,
  ): Promise<Response> {
    const path = `/${this.config.bucket}${key ? `/${key}` : ''}`;
    const url = new URL(`${this.endpoint}${path}`);
    const headers: Record<string, string> = {
      ...extra,
      host: url.host,
      'x-amz-content-sha256': body ? createHash('sha256').update(body).digest('hex') : EMPTY_SHA256,
      'x-amz-date': new Date().toISOString().replace(/[-:]|\.\d{3}/gu, ''),
    };
    headers.authorization = signV4({
      method,
      path,
      query,
      headers,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
      region: 'auto',
      service: 's3',
    });
    // Sent exactly as signed: URLSearchParams would encode differently (a space as `+`, `~` as `%7E`).
    url.search = canonicalQuery(query);
    // fetch sets `host` itself, from the same URL.
    const sent = Object.fromEntries(Object.entries(headers).filter(([name]) => name !== 'host'));
    // fetch asks for gzip by default. R2 then compresses text objects and drops the content-length `head` reads as the
    // size. Unsigned, because a proxy on the way may rewrite it.
    sent['accept-encoding'] = 'identity';
    return this.fetch(url, {
      method,
      headers: sent,
      body: body as Uint8Array<ArrayBuffer> | undefined,
      // A put also gets a second per megabyte, so a large object on a slow uplink is not cut off.
      signal: AbortSignal.timeout((this.config.timeoutMs ?? 60_000) + (body ? Math.ceil(body.length / 1000) : 0)),
    });
  }
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&amp;/gu, '&');
}

const CDN_ENV = {
  OGM_ASSET_CDN_DIR: { kind: 'path', required: false },
  OGM_ASSET_CDN_R2_ACCOUNT_ID: { kind: 'string', required: false },
  OGM_ASSET_CDN_R2_BUCKET: { kind: 'string', required: false },
  OGM_ASSET_CDN_R2_ACCESS_KEY_ID: { kind: 'string', required: false },
  OGM_ASSET_CDN_R2_SECRET_ACCESS_KEY: { kind: 'secret', required: false },
} as const;

const R2_ENV_NAMES = [
  'OGM_ASSET_CDN_R2_ACCOUNT_ID',
  'OGM_ASSET_CDN_R2_BUCKET',
  'OGM_ASSET_CDN_R2_ACCESS_KEY_ID',
  'OGM_ASSET_CDN_R2_SECRET_ACCESS_KEY',
] as const;

/**
 * The configured store: the filesystem directory or R2, never both. Blank values count as unset (`ogm-env-init` writes
 * every name). Returns undefined when no store is configured; a partial R2 setup throws.
 */
export function cdnTargetFromEnv(service: string, source?: Record<string, string | undefined>): CdnTarget | undefined {
  const env: Readonly<Record<string, string | undefined>> = loadEnv(service, CDN_ENV, source);
  const dir = env.OGM_ASSET_CDN_DIR;
  const set = R2_ENV_NAMES.filter((name) => env[name]);
  if (set.length && set.length < R2_ENV_NAMES.length) {
    throw new Error(`asset CDN: set every R2 name (${R2_ENV_NAMES.filter((name) => !env[name]).join(', ')} missing)`);
  }
  if (set.length && dir) throw new Error('asset CDN: set OGM_ASSET_CDN_DIR or the R2 names, not both');
  if (dir) return new FsCdnTarget(dir);
  if (!set.length) return undefined;
  return new R2CdnTarget({
    accountId: env.OGM_ASSET_CDN_R2_ACCOUNT_ID!,
    bucket: env.OGM_ASSET_CDN_R2_BUCKET!,
    accessKeyId: env.OGM_ASSET_CDN_R2_ACCESS_KEY_ID!,
    secretAccessKey: env.OGM_ASSET_CDN_R2_SECRET_ACCESS_KEY!,
  });
}
