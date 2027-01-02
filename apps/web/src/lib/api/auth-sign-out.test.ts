import { afterEach, describe, expect, it, vi } from 'vitest';

import { signOut } from './auth';

afterEach(() => vi.unstubAllGlobals());

describe('signing out with an unfinished New Game', () => {
  it.each([
    ['ends it with the maker’s last sign-in', 0, true],
    ['keeps it while another device is signed in', 1, false],
  ])('%s (#5135)', async (_case, others, ended) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) =>
      String(input).endsWith('/me/sign-ins')
        ? Response.json({ userId: 'kim', sessionId: 's1', others })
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
