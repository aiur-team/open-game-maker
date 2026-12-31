import { afterEach, expect, it, vi } from 'vitest';

import { gm } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

const env = { OGM_INTERNAL_TOKEN: 'fixture-token-long-enough', OGM_API_PORT: '8000' };
const terms = { copies: 'forbidden', reason: 'no changed copies' };

function studio(body: object, status = 200) {
  const mock = vi.fn<typeof fetch>(async () => Response.json(body, { status }));
  vi.stubGlobal('fetch', mock);
  return mock;
}
const record = () => gm(['games', 'terms', 'lantern', '--copies', terms.copies, '--reason', terms.reason], { env });

it('records what the author says about copies on the studio', async () => {
  const mock = studio({ gameId: 'g-1', ...terms, before: null });
  const { code, out } = await record();
  expect(code).toBe(0);
  const [url, init] = mock.mock.calls[0]!;
  expect(String(url)).toBe('http://127.0.0.1:8000/internal/operator/games/lantern/terms');
  expect(init).toMatchObject({ method: 'PUT', body: JSON.stringify(terms) });
  expect(new Headers(init!.headers).get('x-ogm-internal')).toBe(env.OGM_INTERNAL_TOKEN);
  expect(out).toEqual(['lantern: copies are forbidden (no changed copies)']);
});

it('passes a refusal on, and needs an answer and a reason', async () => {
  studio({ error: 'game_not_found' }, 404);
  const refused = await record();
  expect(refused.code).toBe(1);
  expect(refused.err.join('\n')).toContain('game_not_found');
  for (const flags of [
    ['--copies', 'maybe', '--reason', 'x'],
    ['--copies', 'allowed'],
  ])
    expect((await gm(['games', 'terms', 'lantern', ...flags], { env })).code).toBe(2);
});
