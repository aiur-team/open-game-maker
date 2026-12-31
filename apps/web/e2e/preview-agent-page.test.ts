// @vitest-environment node
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { createPreviewServer } from '../tools/preview-server.mjs';

const site = fileURLToPath(new URL('../public', import.meta.url));
const preview = createPreviewServer({ dir: site, api: 'http://127.0.0.1:9' });
beforeAll(() => new Promise<void>((done) => preview.listen(0, '127.0.0.1', done)));
afterAll(() => new Promise((done) => preview.close(done)));

// #4733: any agent reads the page with a plain request, so it must be text and not the app's page or a download.
it('answers /agent.md with the Markdown page itself', async () => {
  const page = await fetch(`http://127.0.0.1:${(preview.address() as AddressInfo).port}/agent.md`);
  expect([page.status, page.headers.get('content-type')]).toEqual([200, 'text/markdown; charset=utf-8']);
  expect(await page.text()).toBe(readFileSync(`${site}/agent.md`, 'utf8'));
});
