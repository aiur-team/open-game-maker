import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { uploadAndVerify } from '../src/publish.js';
import { cdnTargetFromEnv, R2CdnTarget, signV4 } from '../src/r2.js';
import { FsCdnTarget } from '../src/target.js';
import { sha } from './helpers.js';

const CREDENTIALS = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };
type Stored = { bytes: Buffer; headers: Record<string, string> };

/**
 * An in-memory R2 that checks what R2 checks: the SigV4 signature, the signed payload hash and the SHA-256 checksum.
 * Like R2 it answers a text object compressed, without its size, unless the request refuses that.
 * `checksumOnHead: false` mimics an object HEAD that carries no checksum header.
 */
function fakeR2(options: { failStatus?: (method: string) => number | undefined; checksumOnHead?: boolean } = {}) {
  const objects = new Map<string, Stored>();
  const requests: { method: string; url: URL; headers: Record<string, string> }[] = [];
  const fetchImpl = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const headers = Object.fromEntries(Object.entries(init.headers as Record<string, string>));
    requests.push({ method, url, headers });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    // A proxy may rewrite accept-encoding on the way, so it must stay out of the signature.
    const { authorization, 'accept-encoding': encoding, ...signed } = headers;
    const query = Object.fromEntries(url.searchParams);
    const path = decodeURIComponent(url.pathname);
    const expected = signV4({
      method,
      path,
      query,
      headers: { ...signed, host: url.host },
      ...CREDENTIALS,
      region: 'auto',
      service: 's3',
    });
    if (authorization !== expected) return new Response('SignatureDoesNotMatch', { status: 403 });
    const failure = options.failStatus?.(method);
    if (failure) return new Response('', { status: failure });
    const key = path.split('/')[2] ?? '';
    if (method === 'PUT') {
      const body = Buffer.from(init.body as Uint8Array);
      const digest = createHash('sha256').update(body).digest();
      if (headers['x-amz-content-sha256'] !== digest.toString('hex')) return new Response('', { status: 400 });
      if (headers['x-amz-checksum-sha256'] !== digest.toString('base64')) return new Response('', { status: 400 });
      objects.set(key, { bytes: body, headers });
      return new Response(null, { status: 200 });
    }
    if (method === 'HEAD') {
      const object = objects.get(key);
      if (!object) return new Response(null, { status: 404 });
      const reply: Record<string, string> = {
        ...(encoding !== 'identity' && /\.(?:css|html|js|json|wasm)$/u.test(key)
          ? { 'content-encoding': 'gzip' }
          : { 'content-length': String(object.bytes.length) }),
        'x-amz-meta-sha256': object.headers['x-amz-meta-sha256']!,
      };
      if (options.checksumOnHead !== false && headers['x-amz-checksum-mode'] === 'ENABLED') {
        reply['x-amz-checksum-sha256'] = object.headers['x-amz-checksum-sha256']!;
      }
      return new Response(null, { status: 200, headers: reply });
    }
    if (method === 'DELETE') {
      objects.delete(key);
      return new Response(null, { status: 204 });
    }
    // ListObjectsV2, two keys a page, with a token that needs escaping in XML and encoding in the query.
    const keys = [...objects.keys(), 'notes.txt'].sort();
    const start = query['continuation-token'] ? Number(query['continuation-token'].split(' ')[1]) : 0;
    const page = keys.slice(start, start + 2);
    const more = start + 2 < keys.length;
    const contents = page.map(
      (name) => `<Contents><Key>${name}</Key><Size>${objects.get(name)?.bytes.length ?? 3}</Size></Contents>`,
    );
    const next = more ? `<NextContinuationToken>a&amp;b+/= ${start + 2}</NextContinuationToken>` : '';
    return new Response(
      `<ListBucketResult><IsTruncated>${more}</IsTruncated>${contents.join('')}${next}</ListBucketResult>`,
    );
  };
  return { objects, requests, fetch: fetchImpl as typeof fetch };
}

const target = (fake: ReturnType<typeof fakeR2>) =>
  new R2CdnTarget({
    accountId: 'acct',
    bucket: 'ogm-assets',
    ...CREDENTIALS,
    fetch: fake.fetch,
    retryDelaysMs: [0, 0, 0],
  });

const object = (text: string, extension = 'png') => {
  const bytes = Buffer.from(text);
  return { key: `${sha(bytes)}.${extension}`, sha256: sha(bytes), bytes: bytes.length, bytesValue: bytes };
};

describe('signV4', () => {
  it('matches the AWS S3 GetObject example signature', () => {
    // docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html, "GET Object".
    const header = signV4({
      method: 'GET',
      path: '/test.txt',
      query: {},
      headers: {
        host: 'examplebucket.s3.amazonaws.com',
        range: 'bytes=0-9',
        'x-amz-content-sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        'x-amz-date': '20130524T000000Z',
      },
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      service: 's3',
    });
    expect(header).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });
});

describe('R2CdnTarget', () => {
  it.each(['js', 'json', 'css', 'html', 'wasm'])('verifies the size of a stored .%s object', async (extension) => {
    const fake = fakeR2();
    const text = object('const answer = 42;', extension);
    await target(fake).put(text.key, text.bytesValue);
    expect(await target(fake).head(text.key)).toEqual({ bytes: text.bytes, sha256: text.sha256 });
  });

  it('stores an object with its checked SHA-256, type and immutable cache header, and HEADs it back', async () => {
    const fake = fakeR2();
    const store = target(fake);
    const stored = object('already there');
    await store.put(stored.key, stored.bytesValue);

    const head = await store.head(stored.key);
    expect(head).toEqual({ bytes: stored.bytes, sha256: stored.sha256 });
    const put = fake.objects.get(stored.key)!.headers;
    // Immutable by hash: served with a year-long immutable cache and its real type, or browsers refuse modules.
    expect(put['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(put['content-type']).toBe('image/png');
    expect(fake.requests.every(({ url }) => url.host === 'acct.r2.cloudflarestorage.com')).toBe(true);
  });

  it('reports a missing object as absent and a stored one by its checksum, or its metadata without one', async () => {
    const withChecksum = target(fakeR2());
    const missing = object('missing');
    expect(await withChecksum.head(missing.key)).toBeNull();

    const fake = fakeR2({ checksumOnHead: false });
    const store = target(fake);
    await store.put(missing.key, missing.bytesValue);
    expect(await store.head(missing.key)).toEqual({ bytes: missing.bytes, sha256: missing.sha256 });
  });

  it.each([429, 500, 503, 'network error'])('repeats a HEAD and a PUT that end in %s', async (fault) => {
    const stored = object('one lost request must not cost a publish');
    let lost = 0;
    const fake = fakeR2({
      failStatus: () => {
        if (lost++ % 4 === 3) return undefined;
        if (typeof fault === 'number') return fault;
        throw new TypeError('fetch failed');
      },
    });
    const store = target(fake);
    await store.put(stored.key, stored.bytesValue);
    expect(await store.head(stored.key)).toEqual({ bytes: stored.bytes, sha256: stored.sha256 });
    expect(fake.requests.map(({ method }) => method)).toEqual([...Array(4).fill('PUT'), ...Array(4).fill('HEAD')]);
  });

  it('gives up after three repeats, and does not repeat an answer that will not change', async () => {
    const stored = object('refused');
    const down = fakeR2({ failStatus: () => 503 });
    await expect(target(down).head(stored.key)).rejects.toThrow('503');
    expect(down.requests).toHaveLength(4);
    const refused = fakeR2({ failStatus: () => 403 });
    await expect(target(refused).put(stored.key, stored.bytesValue)).rejects.toThrow('403');
    expect(refused.requests).toHaveLength(1);
    const empty = fakeR2();
    expect(await target(empty).head(stored.key)).toBeNull();
    expect(empty.requests).toHaveLength(1);
  });

  it('reports an upload or a HEAD that R2 keeps refusing', async () => {
    const entry = object('asset');
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const dir = await mkdtemp(`${(await import('node:os')).tmpdir()}/r2-`);
    await writeFile(`${dir}/${entry.key}`, entry.bytesValue);
    const objects = [{ key: entry.key, sha256: entry.sha256, bytes: entry.bytes, files: [`${dir}/${entry.key}`] }];

    const putFails = target(fakeR2({ failStatus: (method) => (method === 'PUT' ? 500 : undefined) }));
    await expect(uploadAndVerify(putFails, objects)).rejects.toMatchObject({ code: 'upload_failed' });
    const headFails = target(fakeR2({ failStatus: (method) => (method === 'HEAD' ? 503 : undefined) }));
    await expect(uploadAndVerify(headFails, objects)).rejects.toMatchObject({ code: 'head_failed' });

    const fake = fakeR2();
    expect((await uploadAndVerify(target(fake), objects)).uploaded).toEqual([entry.key]);
    expect((await uploadAndVerify(target(fake), objects)).uploaded).toEqual([]);
  });

  it('lists every stored object across pages and deletes one', async () => {
    const fake = fakeR2();
    const store = target(fake);
    const keys = ['one', 'two', 'three'].map((text) => object(text));
    for (const { key, bytesValue } of keys) await store.put(key, bytesValue);

    const listed: { key: string; bytes: number }[] = [];
    for await (const item of store.list()) listed.push(item);
    expect(listed.map(({ key }) => key)).toEqual(keys.map(({ key }) => key).sort());
    expect(fake.requests.filter(({ method }) => method === 'GET')).toHaveLength(2);

    await store.delete(keys[0]!.key);
    await store.delete(keys[0]!.key);
    expect(fake.objects.has(keys[0]!.key)).toBe(false);
  });
});

describe('cdnTargetFromEnv', () => {
  const r2 = {
    OGM_ASSET_CDN_R2_ACCOUNT_ID: 'acct',
    OGM_ASSET_CDN_R2_BUCKET: 'ogm-assets',
    OGM_ASSET_CDN_R2_ACCESS_KEY_ID: 'id',
    OGM_ASSET_CDN_R2_SECRET_ACCESS_KEY: 'secret-secret-secret',
  };

  it('picks the configured store and treats blank names as unset', () => {
    expect(cdnTargetFromEnv('test', { OGM_ASSET_CDN_DIR: '' })).toBeUndefined();
    expect(cdnTargetFromEnv('test', { OGM_ASSET_CDN_DIR: '/tmp/cdn' })).toBeInstanceOf(FsCdnTarget);
    expect(cdnTargetFromEnv('test', { ...r2, OGM_ASSET_CDN_DIR: '' })).toBeInstanceOf(R2CdnTarget);
  });

  it('refuses a partial R2 setup or two stores, rather than publishing without the CDN', () => {
    expect(() => cdnTargetFromEnv('test', { ...r2, OGM_ASSET_CDN_R2_BUCKET: '' })).toThrow(
      /OGM_ASSET_CDN_R2_BUCKET missing/u,
    );
    expect(() => cdnTargetFromEnv('test', { ...r2, OGM_ASSET_CDN_DIR: '/tmp/cdn' })).toThrow(/not both/u);
  });
});
