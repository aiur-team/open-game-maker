import { afterEach, expect, it, vi } from 'vitest';

import { installOfflineResources, OFFLINE_CONTENT_ORIGIN } from './offline-frame.js';

afterEach(() => {
  document.head.replaceChildren();
  vi.unstubAllGlobals();
});

it('uses native fetch for local object URLs while serving packaged URLs in memory', async () => {
  const base = document.createElement('base');
  base.href = `${OFFLINE_CONTENT_ORIGIN}/`;
  document.head.append(base);
  const nativeFetch = vi.fn(async () => new Response('object bytes'));
  vi.stubGlobal('fetch', nativeFetch);
  installOfflineResources({
    '/asset.txt': { contentType: 'text/plain', base64: btoa('archive bytes') },
    '/assets/my module.wasm': { contentType: 'application/wasm', base64: btoa('module bytes') },
  });

  expect(await (await window.fetch('asset.txt')).text()).toBe('archive bytes');
  expect(await (await window.fetch('assets/my%20module.wasm')).text()).toBe('module bytes');
  expect((await window.fetch('assets/%xx.wasm')).status).toBe(404);
  const objectUrl = 'blob:null/local-object';
  expect(await (await window.fetch(objectUrl)).text()).toBe('object bytes');
  await expect(window.fetch('https://example.invalid/asset.txt')).rejects.toThrow('Offline export cannot load');
  await expect(window.fetch(objectUrl, { method: 'POST' })).rejects.toThrow('Offline export cannot load');
  expect(nativeFetch).toHaveBeenCalledExactlyOnceWith(objectUrl, undefined);
});
