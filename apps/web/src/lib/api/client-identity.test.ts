import { afterEach, expect, it, vi } from 'vitest';
import { api } from './client';

afterEach(() => vi.unstubAllGlobals());

it('rejects a successful response served to a different or unattested account', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      new Response('{"value":"private"}', {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-ogm-user-id': 'other' },
      }),
    )
    .mockResolvedValueOnce(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetch);
  await expect(api('/games/g/reviews', { expectedUserId: 'owner' })).rejects.toMatchObject({ status: 409 });
  await expect(api('/games/g/reviews', { expectedUserId: 'owner' })).rejects.toMatchObject({ status: 409 });
  expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get('x-ogm-expected-user-id')).toBe('owner');
});

it('accepts responses attested to the expected account', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        new Response('{}', { headers: { 'content-type': 'application/json', 'x-ogm-user-id': 'owner' } }),
      ),
  );
  await expect(api('/games/g/reviews', { expectedUserId: 'owner' })).resolves.toEqual({});
});
