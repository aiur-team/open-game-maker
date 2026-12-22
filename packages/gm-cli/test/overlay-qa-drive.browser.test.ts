import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

/* A signed-in app whose play page frames a published game; gm qa drive swaps the local build into that frame. */
const app = createServer((request, response) => {
  if (request.url === '/api/v1/me') {
    response.setHeader('content-type', 'application/json');
    response.end('{"user":{"id":"qa"}}');
  } else {
    response.setHeader('content-type', 'text/html');
    response.end('<iframe src="http://localhost:39999/g/lantern/build/index.html"></iframe>');
  }
});
beforeAll(() => new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve)));
afterAll(() => new Promise<void>((resolve) => app.close(() => resolve())));

/** An upstream project with a build of its own at the root, and the game in `ogm/`. */
function fork() {
  const root = tempDir('overlay-drive-');
  const page = (text: string) => `<!doctype html><h1>${text}</h1>`;
  for (const folder of ['dist', 'game/dist', 'ogm/dist']) mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, 'dist/index.html'), page('upstream build'));
  writeFileSync(join(root, 'game/dist/index.html'), page('upstream build'));
  writeFileSync(join(root, 'ogm/dist/index.html'), page('overlay game'));
  writeFileSync(join(root, 'ogm/gm.manifest.json'), '{}');
  writeFileSync(join(root, 'state.json'), '{"cookies":[],"origins":[]}');
  writeFileSync(join(root, 'solo.json'), '{"name":"solo","steps":[{"do":"expect","text":"overlay game"}]}');
  execFileSync('git', ['init', '-q', root]);
  return root;
}

it.each(['.', 'ogm', 'game'])(
  'gm qa drive plays the overlay build and reports into the overlay, from %s',
  async (place) => {
    const root = fork();
    const cwd = join(root, place);
    const url = `http://127.0.0.1:${(app.address() as AddressInfo).port}/play/lantern`;
    const files = ['--storage', join(root, 'state.json'), '--journey', join(root, 'solo.json')];
    const env = { GM_VERIFY_SOFTWARE_GL: process.env.GM_VERIFY_SOFTWARE_GL };
    const result = await gm(['qa', 'drive', '--app', url, ...files], { cwd, env });
    expect(result.err).toEqual([]);
    expect(result.code, result.out.join('\n')).toBe(0);
    const report = JSON.parse(readFileSync(join(root, 'ogm/shots/qa/solo/journey-result.json'), 'utf8')) as object;
    expect(report).toMatchObject({ verdict: 'pass' });
    expect(existsSync(join(root, 'shots'))).toBe(false);
  },
);
