import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { setOriginalsSetting } from '../src/asset-originals/policy.js';
import { agentFixture, EMAIL, errorOf, GAME, OTHERS_GAME } from './agents.fixture.js';

afterEach(() => vi.unstubAllGlobals());

const COMMIT = 'c'.repeat(40);
const change = {
  base: COMMIT,
  title: 'Open the gate',
  description: 'The gate now opens.',
  files: [{ path: 'src/main.js', content: 'dHdvCg==' }],
};
const accepted = { ok: true, sha: COMMIT, change: 12, ticket: 11 };

type Call = { path: string; method: string; body: unknown };

/** The app beside a commit service that answers `answer` and remembers what it was asked. */
async function fixture(answer: () => Response = () => Response.json(accepted)) {
  const agents = await agentFixture();
  Object.assign(agents.deps.config, { commitInternalUrl: 'http://commit.test', commitServiceToken: 'x'.repeat(32) });
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const url = new URL(input);
      if (url.host !== 'commit.test') throw new Error(`unexpected ${url.host}`);
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ path: url.pathname + url.search, method: init.method ?? 'GET', body });
      return answer();
    }),
  );
  const three = (game: string, headers: Record<string, string>) =>
    Promise.all([
      agents.send(`/games/${game}/source`, headers),
      agents.send(`/games/${game}/changes`, headers, change),
      agents.send(`/games/${game}/changes/12`, headers),
    ]);
  const access = (value: 'play' | 'edit') =>
    agents.deps.db
      .insert(schema.gameAccess)
      .values({
        ...{ gameId: OTHERS_GAME, email: EMAIL, access: value },
        ...{ updatedBy: agents.other.id, updatedAt: '2026-12-01T00:00:00.000Z' },
      })
      .run();
  return { ...agents, calls, three, access };
}
const statuses = (responses: Response[]) => responses.map(({ status }) => status);

describe('who may not open a source or hand in a change', () => {
  it('refuses the agent of a player, also of one who was a maker when it signed in', async () => {
    const { agent, role, three, calls, user } = await fixture();
    const { headers } = await agent();
    role(EMAIL, 'player');
    expect(statuses(await three(GAME, headers))).toEqual([403, 403, 403]);
    expect(statuses(await three(GAME, user.headers))).toEqual([403, 403, 403]);
    expect(calls).toEqual([]);
  });

  it('refuses everyone without edit rights, an agent as its owner', async () => {
    const { agent, three, access, calls, user } = await fixture();
    const { headers } = await agent();
    expect(statuses(await three(GAME, {}))).toEqual([401, 401, 401]);
    expect(statuses(await three(OTHERS_GAME, headers))).toEqual([404, 404, 404]);
    access('play');
    expect(statuses(await three(OTHERS_GAME, headers))).toEqual([403, 403, 403]);
    expect(statuses(await three(OTHERS_GAME, user.headers))).toEqual([403, 403, 403]);
    expect(calls).toEqual([]);
  });

  it('refuses a request that is not a change before the commit service hears of it', async () => {
    const { send, user, calls } = await fixture();
    for (const body of [{ ...change, base: 'main' }, { ...change, files: [] }, { ...change, gameId: OTHERS_GAME }, {}])
      expect(await errorOf(await send(`/games/${GAME}/changes`, user.headers, body))).toEqual([400, 'invalid_request']);
    expect(statuses([await send(`/games/${GAME}/changes/..%2F..`, user.headers)])).toEqual([404]);
    expect(calls).toEqual([]);
  });
});

describe('the source', () => {
  it('goes out without originals to an agent and with them to a person who may edit', async () => {
    const { agent, send, user, calls } = await fixture(
      () => new Response('archive', { headers: { 'content-type': 'application/gzip', 'x-repo': 'studio/games' } }),
    );
    const { headers } = await agent();
    const response = await send(`/games/${GAME}/source`, headers);
    expect([response.status, await response.text()]).toEqual([200, 'archive']);
    expect(response.headers.get('content-type')).toBe('application/gzip');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.has('x-repo')).toBe(false);
    await send(`/games/${GAME}/source`, user.headers);
    expect(calls.map(({ path }) => path)).toEqual([
      `/internal/games/${GAME}/source?originals=free`,
      `/internal/games/${GAME}/source?originals=all`,
    ]);
  });

  it('keeps originals out of the archive of an agent under either setting, as it may hold quarantined ones', async () => {
    const { agent, send, deps, calls } = await fixture(() => new Response('archive'));
    const { headers } = await agent();
    setOriginalsSetting(deps.db, 'members');
    expect((await send(`/games/${GAME}/source`, headers)).status).toBe(200);
    expect(calls.map(({ path }) => path)).toEqual([`/internal/games/${GAME}/source?originals=free`]);
  });

  it('does not prepare an archive that nobody reads', async () => {
    const { send, user, calls } = await fixture();
    expect((await send(`/games/${GAME}/source`, user.headers, undefined, 'HEAD')).status).toBe(200);
    expect(calls).toEqual([]);
  });

  it('is open to an editor whom the owner invited, and to the agent of one', async () => {
    const { agent, access, three } = await fixture();
    access('edit');
    const { headers } = await agent();
    const [source, handed] = await three(OTHERS_GAME, headers);
    expect(statuses([source!, handed!])).toEqual([200, 201]);
  });

  it('passes on that it is too large or busy, and nothing else of a failure', async () => {
    for (const [status, body, expected] of [
      [413, { error: 'source_too_large', message: 'the source is larger than 256 MiB' }, [413, 'source_too_large']],
      [503, { error: 'source_busy' }, [503, 'source_busy']],
      [500, { error: 'studio/games' }, [503, 'source_unavailable']],
    ] as const) {
      const { send, user } = await fixture(() => Response.json(body, { status }));
      expect(await errorOf(await send(`/games/${GAME}/source`, user.headers))).toEqual(expected);
    }
  });
});

describe('a change', () => {
  it('goes to the commit service for this game and answers with its pull request', async () => {
    const { agent, send, calls } = await fixture();
    const { headers } = await agent();
    const response = await send(`/games/${GAME}/changes`, headers, change);
    expect([response.status, await response.json()]).toEqual([201, { change: 12, commit: COMMIT, ticket: 11 }]);
    expect(calls).toEqual([
      { path: '/internal/commit', method: 'POST', body: { kind: 'submit_change', gameId: GAME, ...change } },
    ]);
  });

  it('answers with what to do when main has moved', async () => {
    const moved = { head: 'd'.repeat(40), changed: ['src/main.js'] };
    const reasons = [{ code: 'path', detail: 'the game on main changed' }];
    const { send, user } = await fixture(() =>
      Response.json({ ok: false, verdict: { allowed: false, reasons }, moved }),
    );
    const response = await send(`/games/${GAME}/changes`, user.headers, change);
    expect([response.status, await response.json()]).toEqual([
      409,
      { error: 'main_moved', message: 'the game on main changed', details: { base: COMMIT, ...moved } },
    ]);
  });

  it('answers with the reasons of the checks, and tells a refusal from GitHub being busy', async () => {
    const refusal = (reasons: object[]) => () => Response.json({ ok: false, verdict: { allowed: false, reasons } });
    const reasons = [{ code: 'secret', detail: 'a token', path: 'games/agent-game/src/main.js' }];
    const refused = await fixture(refusal(reasons));
    const response = await refused.send(`/games/${GAME}/changes`, refused.user.headers, change);
    expect([response.status, await response.json()]).toEqual([422, { error: 'change_refused', details: { reasons } }]);
    const busy = await fixture(refusal([{ code: 'denylist', detail: 'github rate limited' }]));
    expect(await errorOf(await busy.send(`/games/${GAME}/changes`, busy.user.headers, change))).toEqual([
      503,
      'change_unavailable',
    ]);
  });

  it('gives its state, and 404 for one that the game does not have', async () => {
    const state = { change: 12, state: 'open', title: 'Gate', commit: COMMIT, checks: [] };
    const found = await fixture(() => Response.json(state));
    const response = await found.send(`/games/${GAME}/changes/12`, found.user.headers);
    expect([response.status, await response.json()]).toEqual([200, state]);
    expect(found.calls[0]!.path).toBe(`/internal/games/${GAME}/changes/12`);
    const none = await fixture(() => Response.json({ error: 'change_not_found' }, { status: 404 }));
    expect(await errorOf(await none.send(`/games/${GAME}/changes/12`, none.user.headers))).toEqual([
      404,
      'change_not_found',
    ]);
  });

  it('is unavailable where no commit service is', async () => {
    const { deps, three, user } = await fixture();
    Object.assign(deps.config, { commitInternalUrl: undefined, commitServiceToken: undefined });
    expect(statuses(await three(GAME, user.headers))).toEqual([503, 503, 503]);
  });
});
