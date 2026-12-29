import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';

import { waitForInputCheck } from '../src/input-check-host.js';
import { publishVerdict } from '../src/publish-verdict.js';

const servers: ReturnType<typeof createServer>[] = [];
afterEach(() => servers.splice(0).forEach((server) => server.close()));

/** An API that gives these answers about the build's input check, the last one for good; undefined is one without it. */
async function verdict(answers: (object | undefined)[], upload: object = { publishResult: 'pending' }) {
  const server = createServer((request, response) => {
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    response.writeHead(answer && request.url?.endsWith('/builds/build_1/input-check') ? 200 : 404);
    response.end(JSON.stringify(answer ?? {}));
  }).listen(0, '127.0.0.1');
  servers.push(server);
  await new Promise((resolve) => server.once('listening', resolve));
  const lines: string[] = [];
  const build = {
    ...{ api: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token: 't', env: {} },
    ...{ coreRoot: '/nonexistent', gameId: 'g_1', buildId: 'build_1' },
  };
  const result = await publishVerdict({ err: (line) => lines.push(line) }, upload, build);
  return { ...result, said: lines.join('\n') };
}

it('is published once the API has played the build and made the release', async () => {
  const { answer } = await verdict([{ state: 'passed', results: [], publishResult: 'published' }]);
  expect(answer.publishResult).toBe('published');
});

const failed = {
  state: 'failed',
  results: [{ id: 'mouse', verdict: 'fail', reason: '"New Game" is still on the screen' }],
  publishResult: 'failed',
};
it('says which way of playing failed', async () => {
  const { answer, refusal, said } = await verdict([failed]);
  expect(answer.publishResult).toBe('failed');
  expect(refusal('blobs')).toBe('input check failed for blobs build build_1');
  expect(said).toContain('fail mouse: "New Game" is still on the screen');
});

/* A private game has no release, so its publish looked fine while its players could not start it. */
it('fails a private game as well', async () => {
  const { answer } = await verdict([failed], { publishResult: 'skipped', skipReason: 'private' });
  expect(answer.publishResult).toBe('failed');
});

it('stays pending when the host could not play it, or an older API knows no such check', async () => {
  expect((await verdict([{ state: 'not_playable_here', publishResult: 'pending' }])).answer.publishResult).toBe(
    'pending',
  );
  expect((await verdict([undefined])).answer.publishResult).toBe('pending');
});

it('says once why the check has not started', async () => {
  const answers = [
    { state: 'waiting', reason: 'busy: load 47' },
    { state: 'waiting', reason: 'busy: load 46' },
  ];
  const server = createServer((_request, response) =>
    response.end(JSON.stringify(answers.shift() ?? { state: 'passed', publishResult: null })),
  ).listen(0, '127.0.0.1');
  servers.push(server);
  await new Promise((resolve) => server.once('listening', resolve));
  const said: string[] = [];
  const host = { api: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token: 't' };
  const say = (line: string) => void said.push(line);
  expect((await waitForInputCheck(host, 'g_1', 'build_1', { pollMs: 1, say })).state).toBe('passed');
  expect(said).toEqual(['waiting: busy: load 47']);
});
