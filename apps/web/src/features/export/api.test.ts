import { afterEach, expect, it, vi } from 'vitest';

import { createExport, ExportError, getCompat } from './api';

const request = { target: 'miyoo-mini', mode: 'personal', firmware: 'spruce' } as const;

afterEach(() => vi.unstubAllGlobals());

it('decodes structured pack blockers from an authenticated archive request', async () => {
  const blockers = [{ kind: 'rights', pack: 'Retro Music', license: 'CC BY-NC 4.0', reason: 'No redistribution' }];
  const fetch = vi
    .fn()
    .mockResolvedValue(
      Response.json({ error: 'export_blocked', message: 'Blocked', details: { blockers } }, { status: 409 }),
    );
  vi.stubGlobal('fetch', fetch);

  await expect(createExport('game/one', request)).rejects.toMatchObject({
    name: 'ExportError',
    status: 409,
    code: 'export_blocked',
    blockers,
  });
  expect(fetch).toHaveBeenCalledWith(
    '/api/v1/games/game%2Fone/exports',
    expect.objectContaining({ method: 'POST', credentials: 'include', body: JSON.stringify(request) }),
  );
});

it('preserves the compat failure code without inventing blockers', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ error: 'no_playable_build' }, { status: 404 }));
  vi.stubGlobal('fetch', fetch);
  const signal = new AbortController().signal;

  const failure = getCompat('game/one', request.target, signal);
  await expect(failure).rejects.toBeInstanceOf(ExportError);
  await expect(failure).rejects.toMatchObject({ status: 404, code: 'no_playable_build', blockers: [] });
  expect(fetch).toHaveBeenCalledWith(
    '/api/v1/games/game%2Fone/exports/compat?target=miyoo-mini',
    expect.objectContaining({ signal, credentials: 'include' }),
  );
});
