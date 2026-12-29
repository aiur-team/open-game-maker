import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import type { ChangeStatus } from '@ogm/contracts';
import { expect, it, onTestFinished } from 'vitest';

import { gm, tempDir } from './helpers.js';

const COMMIT = 'c'.repeat(40);
const MERGED = 'e'.repeat(40);
const release = (seq: number, version: string) => ({
  ...{ id: `rel_${seq}`, gameId: 'g1', seq, version, buildId: `b_${seq}`, snapshotId: 's', gitTag: `v${version}` },
  ...{ kind: 'publish', publishedBy: 'u1', publishedAt: '2026-12-01T00:00:00.000Z' },
  changelog: { summary: `What ${version} brings`, items: [] },
});

/** An app with one change of one game, as `services/api/src/game-source/routes.ts` answers. */
async function app(over: Partial<ChangeStatus> = {}) {
  const status: ChangeStatus = {
    ...{ change: 7, state: 'open', title: 'Open the gate', commit: COMMIT },
    checks: [{ name: 'required', state: 'passed' }],
    build: { commit: COMMIT, state: 'ready', preview: '/g/g1/review-play-test?build=preview-1&preview=3' },
    ...over,
  };
  const calls: string[] = [];
  const next = { publish: { commit: MERGED, state: 'waiting' } as ChangeStatus['publish'], refuses: '' };
  const token = `oga1.agt_01KDN0000000000000000000A1.${randomBytes(32).toString('base64url')}`;
  const server = createServer((request, response) => {
    let text = '';
    request.on('data', (chunk) => (text += chunk));
    request.on('end', () => {
      const line = `${request.method} ${request.url!.replace('/api/v1/games/', '')}`;
      if (request.method === 'POST') calls.push(`${line} ${text}`);
      const send = (code: number, body: unknown) => {
        response.writeHead(code, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body));
      };
      if (request.headers.authorization !== `Bearer ${token}`) return send(401, { error: 'agent_credential_invalid' });
      if (line === 'GET resolve/star-garden') return send(200, { game: { id: 'g1' } });
      if (line === 'GET g1/changes/7') return send(200, status);
      if (line === 'GET g1/changes/7/pictures/mouse-failed.png') return response.end('picture');
      if (line === 'POST g1/changes/7/publish') {
        if (next.refuses) return send(409, { error: next.refuses, message: 'required: waiting' });
        status.publish = next.publish;
        return send(202, status);
      }
      if (line === 'POST g1/publish') {
        status.publish = { ...status.publish!, state: 'published', version: '1.1.0' };
        return send(201, {});
      }
      if (line === 'GET g1/releases') return send(200, { releases: [release(1, '1.0.0'), release(2, '1.1.0')] });
      if (line === 'POST g1/rollback') return send(201, {});
      return send(404, { error: 'game_not_found' });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => void (server.closeAllConnections(), server.close()));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const cwd = tempDir('gm-change-cwd-');
  const run = (...argv: string[]) =>
    gm(argv, { cwd, home: tempDir('gm-change-home-'), env: { OGM_AGENT_TOKEN: token, OGM_APP_ORIGIN: origin } });
  return { status, calls, next, run, cwd, origin };
}

it('shows the preview, and publishes only the commit that was shown', async () => {
  const { run, calls, origin, status } = await app();
  const look = await run('publish', 'star-garden', '--change', '7', '--dry-run');
  expect(look).toEqual({
    code: 0,
    err: [],
    out: [`preview: ${origin}/g/g1/review-play-test?build=preview-1&preview=3`],
  });
  expect(calls).toEqual([]);
  const first = await run('publish', 'star-garden', '--change', '7');
  expect([first.code, first.out.at(-1)]).toEqual([75, 'the version for the players is waiting']);
  expect(calls).toEqual([`POST g1/changes/7/publish {"commit":"${COMMIT}"}`]);
  status.publish = { commit: MERGED, state: 'built', buildId: 'b_9' };
  const last = await run('publish', 'star-garden', '--change', '7');
  expect([last.code, last.out.at(-1)]).toEqual([0, 'published as 1.1.0']);
  expect(calls.at(-1)).toBe('POST g1/publish {"buildId":"b_9"}');
});

it('waits while the studio builds, and asks for nothing', async () => {
  const { run, calls } = await app({ build: { commit: COMMIT, state: 'checking' } });
  expect(await run('publish', 'star-garden', '--change', '7')).toEqual({
    ...{ code: 75, err: [], out: ['the preview is checking'] },
  });
  expect(calls).toEqual([]);
});

it('names the check that refused a preview and keeps its picture', async () => {
  const refusal = { check: 'input check', detail: 'mouse: nothing moved', pictures: ['mouse-failed.png', '../x.png'] };
  const { run, calls, cwd } = await app({ build: { commit: COMMIT, state: 'failed', refusal } });
  const { code, err } = await run('publish', 'star-garden', '--change', '7');
  expect(code).toBe(1);
  expect(err).toEqual([
    'refused by the check "input check"',
    '  mouse: nothing moved',
    `  picture: ${join('.gm', 'change-7', 'mouse-failed.png')}`,
  ]);
  expect(readFileSync(join(cwd, '.gm/change-7/mouse-failed.png'), 'utf8')).toBe('picture');
  expect(calls).toEqual([]);
});

it('has a build that broke made again, but not one that a check refused', async () => {
  const publish = { commit: MERGED, state: 'failed' as const, refusal: { check: 'studio build' } };
  const { run, calls, status } = await app({ publish });
  expect((await run('publish', 'star-garden', '--change', '7')).code).toBe(75);
  expect(calls).toHaveLength(1);
  status.publish = { ...publish, buildId: 'b_9', refusal: { check: 'input check' } };
  expect((await run('publish', 'star-garden', '--change', '7')).code).toBe(1);
  expect(calls).toHaveLength(1);
});

it('passes on why the app refuses', async () => {
  const { run, next } = await app();
  next.refuses = 'change_checks';
  const { code, err } = await run('publish', 'star-garden', '--change', '7');
  expect(code).toBe(1);
  expect(err.join('\n')).toContain('change_checks: required: waiting');
});

it('lists the versions newest first and goes back to one of them', async () => {
  const { run, calls } = await app();
  expect((await run('versions', 'star-garden')).out).toEqual([
    '1.1.0  2026-12-01  publish  What 1.1.0 brings',
    '1.0.0  2026-12-01  publish  What 1.0.0 brings',
  ]);
  expect((await run('rollback', 'star-garden', '9.9.9')).code).toBe(2);
  expect(calls).toEqual([]);
  expect(await run('rollback', 'star-garden', '1.0.0')).toEqual({ code: 0, err: [], out: ['players get 1.0.0 again'] });
  expect(calls).toEqual(['POST g1/rollback {"releaseId":"rel_1"}']);
});
