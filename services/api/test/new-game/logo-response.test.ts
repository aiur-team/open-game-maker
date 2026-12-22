import { expect, it } from 'vitest';

import { logoImageResponse } from '../../src/new-game/logos.js';

it('sends a logo once, then answers "unchanged" without its bytes', async () => {
  const bytes = Buffer.from('a picture');
  const first = logoImageResponse(bytes);
  expect([first.status, first.headers.get('content-type')]).toEqual([200, 'image/png']);
  /* The browser may keep it but has to ask, so the route checks access every time. */
  expect(first.headers.get('cache-control')).toBe('private, no-cache');
  const etag = first.headers.get('etag')!;
  for (const tag of [etag, `W/${etag}`]) {
    const again = logoImageResponse(bytes, tag);
    expect([again.status, again.headers.get('etag'), (await again.arrayBuffer()).byteLength]).toEqual([304, etag, 0]);
  }
  expect(logoImageResponse(Buffer.from('another picture'), etag).status).toBe(200);
});
