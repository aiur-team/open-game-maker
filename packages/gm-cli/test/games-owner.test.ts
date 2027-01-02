import { afterEach, expect, it, vi } from 'vitest';

import { gm } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

const env = { OGM_INTERNAL_TOKEN: 'fixture-token-long-enough', OGM_API_PORT: '8000' };
const answer = (production: string, more: object = {}) => ({
  gameId: 'g-1',
  ownerId: 'u-new',
  previousOwnerId: 'u-old',
  changed: true,
  production,
  ...more,
});

function studio(body: object, status = 200) {
  const mock = vi.fn<typeof fetch>(async () => Response.json(body, { status }));
  vi.stubGlobal('fetch', mock);
  return mock;
}
const give = (...more: string[]) => gm(['games', 'owner', 'blobs', '--to', 'u-new', ...more], { env });

it('asks the studio for the change, names the way back and says that players have it', async () => {
  const mock = studio(answer('has_it'));
  const { code, out } = await give();
  expect(code).toBe(0);
  const [url, init] = mock.mock.calls[0]!;
  expect(String(url)).toBe('http://127.0.0.1:8000/internal/operator/games/blobs/owner');
  expect(init).toMatchObject({ method: 'POST', body: JSON.stringify({ ownerId: 'u-new' }) });
  expect(new Headers(init!.headers).get('x-ogm-internal')).toBe(env.OGM_INTERNAL_TOKEN);
  expect(out).toEqual([
    'blobs: the owner is now u-new (was u-old)',
    'back: gm games owner blobs --to u-old',
    'production has it',
  ]);
});

it('prints no way back when nothing changed, and says when production lacks the game', async () => {
  studio(answer('no_game', { changed: false, previousOwnerId: 'u-new' }));
  const { code, out } = await give();
  expect(code).toBe(0);
  expect(out).toEqual(['blobs: u-new is the owner already', 'production does not have this game']);
});

it('passes a refusal on, and needs an account', async () => {
  studio({ error: 'production_refused', message: '409 owner_not_maker' }, 409);
  const refused = await give();
  expect(refused.code).toBe(1);
  expect(refused.err.join('\n')).toContain('production_refused: 409 owner_not_maker');
  expect((await gm(['games', 'owner', 'blobs'], { env })).code).toBe(2);
});

it.each([
  ['--add', true, true, 'blobs: u-new is an owner now'],
  ['--add', true, false, 'blobs: u-new is an owner already'],
  ['--remove', false, true, 'blobs: u-new is no further owner any more'],
  ['--remove', false, false, 'blobs: u-new is no further owner'],
])('%s asks for the change of a further owner and says what came of it (%s, %s)', async (flag, owns, changed, line) => {
  const mock = studio({ gameId: 'g-1', userId: 'u-new', owns, changed, production: 'has_it' });
  const { code, out } = await gm(['games', 'owner', 'blobs', flag, 'u-new'], { env });
  expect(code).toBe(0);
  const [url, init] = mock.mock.calls[0]!;
  expect(String(url)).toBe('http://127.0.0.1:8000/internal/operator/games/blobs/further-owners');
  expect(init).toMatchObject({ method: 'POST', body: JSON.stringify({ userId: 'u-new', owns }) });
  expect(out).toEqual([line, 'production has it']);
});

it('takes one change at a time', async () => {
  const mock = studio(answer('has_it'));
  expect((await give('--add', 'u-other')).code).toBe(2);
  expect(mock).not.toHaveBeenCalled();
});
