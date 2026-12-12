import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { fileResponse } from '../src/devices/download.js';

const bytes = Buffer.alloc(1_000_000);
for (let index = 0; index < bytes.length; index++) bytes[index] = index % 251;
const sha256 = createHash('sha256').update(bytes).digest('hex');
const etag = `"${sha256}"`;
let path: string;

beforeAll(async () => {
  path = join(testTempDir('ogm-device-download-'), 'sample.ogmpak');
  await writeFile(path, bytes);
});

function response(headers: HeadersInit = {}, method = 'GET', file = path) {
  const request = new Request('https://api.example.test/api/v1/devices/me/files/games/game/build', { method, headers });
  return fileResponse(request, { path: file, sha256, bytes: bytes.length });
}

describe('device artifact downloads', () => {
  it.each([
    ['bytes=1234-', 1234, 999_999],
    ['bytes=0-99', 0, 99],
    ['bytes=-100', 999_900, 999_999],
    ['bytes=999900-1000100', 999_900, 999_999],
  ])('serves %s with the exact requested bytes', async (range, start, end) => {
    const result = response({ range, 'if-range': etag });
    expect(result.status).toBe(206);
    expect(result.headers.get('content-range')).toBe(`bytes ${start}-${end}/${bytes.length}`);
    expect(result.headers.get('content-length')).toBe(String(end - start + 1));
    expect(result.headers.get('content-type')).toBe('application/octet-stream');
    expect(result.headers.get('etag')).toBe(etag);
    expect(Buffer.from(await result.arrayBuffer())).toEqual(bytes.subarray(start, end + 1));
  });

  it('returns the full file for multi-range and mismatched If-Range', async () => {
    for (const headers of [
      { range: 'bytes=0-10,100-110' },
      { range: 'bytes=1234-', 'if-range': '"older"' },
      { range: 'bytes=1234-', 'if-range': `W/${etag}` },
    ] as HeadersInit[]) {
      const result = response(headers);
      expect(result.status).toBe(200);
      expect(result.headers.get('content-range')).toBeNull();
      expect(Buffer.from(await result.arrayBuffer())).toEqual(bytes);
    }
  });

  it('reports an unsatisfiable range with the complete length', async () => {
    const result = response({ range: 'bytes=1000000-' });
    expect(result.status).toBe(416);
    expect(result.headers.get('content-range')).toBe(`bytes */${bytes.length}`);
    expect(await result.text()).toBe('');
  });

  it('provides full metadata for HEAD without opening a file stream', async () => {
    const result = response({ range: 'bytes=0-99' }, 'HEAD', `${path}.missing`);
    expect(result.status).toBe(200);
    expect(result.headers.get('content-length')).toBe(String(bytes.length));
    expect(result.headers.get('accept-ranges')).toBe('bytes');
    expect(result.headers.get('cache-control')).toBe('private, max-age=0');
    expect(result.headers.get('etag')).toBe(etag);
    expect(result.body).toBeNull();
  });

  it('answers a matching cache validator before deciding a range', async () => {
    const result = response({ range: 'bytes=0-9', 'if-none-match': `"other", W/${etag}` }, 'GET', `${path}.missing`);
    expect(result.status).toBe(304);
    expect(result.headers.get('etag')).toBe(etag);
    expect(result.body).toBeNull();
  });
});
