import { afterEach, describe, expect, it, vi } from 'vitest';

import { signOut } from './auth';

afterEach(() => vi.unstubAllGlobals());

describe('signing out with an unfinished New Game', () => {
  const sessionHere = { id: 's1', userId: 'kim' };
  it.each([
    ['ends it with the maker’s last sign-in', [sessionHere], true],
    ['keeps it while another device is signed in', [sessionHere, { id: 's2', userId: 'kim' }], false],
  ])('%s (#5135)', async (_case, sessions, ended) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) =>
      String(input).includes('list-sessions')
        ? Response.json(sessions)
        : Response.json({ success: true }, { headers: { 'x-ogm-user-id': 'kim' } }),
    );
    vi.stubGlobal('fetch', fetch);
    await signOut('s1');
    const calls = fetch.mock.calls.map(
      ([input, init]) => `${init?.method} ${new URL(String(input), window.location.origin).pathname}`,
    );
    expect(calls.includes('DELETE /api/v1/new-game/unfinished')).toBe(ended);
    expect(calls.at(-1)).toBe('POST /auth/sign-out');
  });
});
