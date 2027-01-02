// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { createPreviewServer } from '../tools/preview-server.mjs';

const servers: Server[] = [];
const scratch = mkdtempSync(join(tmpdir(), 'ogm-preview-builds-'));
const [served, players] = ['a'.repeat(40), 'c'.repeat(40)];
let base = '';

const listen = async (server: Server) => {
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

beforeAll(async () => {
  for (const sha of [served, players]) {
    const dir = join(scratch, `build.${sha.slice(0, 12)}.kept`);
    mkdirSync(dir);
    writeFileSync(join(dir, 'index.html'), `app ${sha}`);
    writeFileSync(join(dir, 'ogm-build.json'), JSON.stringify({ sha }));
  }
  symlinkSync(`build.${served.slice(0, 12)}.kept`, join(scratch, 'current'));
  const api = await listen(createServer((_, res) => res.writeHead(204).end()));
  base = await listen(createPreviewServer({ dir: join(scratch, 'current'), api }));
});

afterAll(() => {
  servers.forEach((server) => server.close());
  rmSync(scratch, { recursive: true, force: true });
});

it('serves another kept build, as a whole, to a request that names its commit (#5052)', async () => {
  const ask = (path: string, commit: string) =>
    fetch(`${base}${path}`, { headers: { cookie: `session=1; ogm-preview-build=${commit}` } });
  for (const path of ['/', '/g/abc']) expect(await (await ask(path, players)).text()).toBe(`app ${players}`);
  expect(await (await ask('/ogm-build.json', players)).json()).toEqual({ sha: players });
  expect(await (await fetch(`${base}/`)).text()).toBe(`app ${served}`);
  for (const unknown of ['d'.repeat(40), '../current', '']) expect((await ask('/', unknown)).status).toBe(503);
});
