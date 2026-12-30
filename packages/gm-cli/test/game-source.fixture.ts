import { readFileSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';

import { SourceChangeRequestSchema, type CommitResult } from '@ogm/contracts';
import { expect } from 'vitest';

import { createCommitApp } from '../../../services/commit/src/server.js';
import { changeFixture } from '../../../services/commit/test/change-fixture.js';
import { fakeApp } from './account.fixture.js';
import { gm, tempDir } from './helpers.js';

const SERVICE = 't'.repeat(32);
const GAMES = { lantern: 'g_lantern', harbour: 'g_harbour' };
type Name = keyof typeof GAMES;

/** An app whose two games lie in real git repositories behind the real commit service, and an agent signed in at it. */
export async function studio() {
  const fixture = changeFixture();
  const { origin, state } = await fakeApp();
  const token = `oga1.agt_01KDN0000000000000000000A1.${'s'.repeat(43)}`;
  state.live.add(token);
  state.games = Object.entries(GAMES).map(([slug, id]) => ({ id, slug, title: slug, abilities: ['play', 'edit'] }));
  const { repos, ...operations } = fixture.context;
  const service = createCommitApp({
    ...{ serviceToken: SERVICE, operations, repos, audit: { append: async () => {} } },
    remoteAddress: () => '127.0.0.1',
  });
  const forward = (path: string) => (response: ServerResponse) =>
    void (async () => {
      const answer = await service.request(`/internal${path}`, { headers: { authorization: `Bearer ${SERVICE}` } });
      response.writeHead(answer.status, { 'content-type': answer.headers.get('content-type')! });
      response.end(Buffer.from(await answer.arrayBuffer()));
    })();
  const submitted: unknown[] = [];
  const accept = (response: ServerResponse, id: string, body: unknown) =>
    void (async () => {
      const change = SourceChangeRequestSchema.parse(body);
      submitted.push(change);
      const result: CommitResult = await fixture.run({ kind: 'submit_change', gameId: id, ...change });
      const send = (status: number, answer: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(answer));
      };
      /* As `services/api/src/game-source/routes.ts` answers. */
      if (result.ok) return send(201, { change: result.change, ticket: result.ticket, commit: result.sha });
      if (result.moved) return send(409, { error: 'main_moved', details: { base: change.base, ...result.moved } });
      return send(422, { error: 'change_refused', details: { reasons: result.verdict.reasons } });
    })();
  for (const id of Object.values(GAMES)) {
    const at = `/api/v1/games/${id}`;
    state.raw[`GET ${at}/source`] = forward(`/games/${id}/source?originals=free`);
    state.raw[`POST ${at}/changes`] = (response) => accept(response, id, state.requests.at(-1)!.body);
    for (let number = 101; number < 110; number += 1)
      state.raw[`GET ${at}/changes/${number}`] = forward(`/games/${id}/changes/${number}`);
  }
  const home = tempDir('gm-source-home-');
  const env = { PATH: process.env.PATH, OGM_AGENT_TOKEN: token, OGM_APP_ORIGIN: origin };
  const agent =
    (cwd: string) =>
    async (...argv: string[]) => {
      const result = await gm(argv, { cwd, home, env });
      return { ...result, text: [...result.out, ...result.err].join('\n') };
    };
  /** Opens the game in a new folder, as another agent on another computer would. */
  const open = async (name: Name) => {
    const cwd = tempDir('gm-source-');
    const opened = await agent(cwd)('game', 'open', name);
    expect(opened.err).toEqual([]);
    const root = join(cwd, name, name === 'lantern' ? 'games/lantern' : '.');
    const write = (path: string, text: string) => writeFileSync(join(root, path), text);
    const read = (path: string) => readFileSync(join(root, path), 'utf8');
    return { cwd, root, opened, run: agent(root), outsideOf: agent(cwd), write, read };
  };
  const repository = (name: Name) => (name === 'lantern' ? fixture.shared : fixture.own);
  const inRepository = (name: Name, path: string) => (name === 'lantern' ? `games/lantern/${path}` : path);
  const push = (name: Name, files: Record<string, string>) =>
    repository(name).commit(
      Object.fromEntries(Object.entries(files).map(([path, text]) => [inRepository(name, path), text])),
    );
  const merged = (name: Name) => {
    const { git, pulls } = repository(name);
    const pull = pulls.at(-1)!;
    git(['merge', '-q', '--squash', pull.head.ref]);
    git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'merged']);
    Object.assign(pull, { state: 'closed', merged: true });
  };
  return { ...{ fixture, state, token, env, home, agent, open, repository, inRepository, push, merged, submitted } };
}
