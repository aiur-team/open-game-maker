import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SoundReview } from '../../components/asset-browser/use-asset-ratings';
import { saveSoundDislikes } from './sound-review';

const dislike = (id: string): SoundReview => ({
  id,
  name: id,
  item: { id, name: id },
  kind: 'avoid',
  note: 'Too sharp',
  at: '2026-12-12T00:00:00Z',
  pending: true,
});

afterEach(() => vi.unstubAllGlobals());

describe('saveSoundDislikes', () => {
  it('keeps valid dislikes when a track in the batch has left the catalogue', async () => {
    const saved: string[] = [];
    const request = vi.fn(async (_path: string, init: RequestInit) => {
      const { ids, note } = JSON.parse(String(init.body)) as { ids: string[]; note: string };
      expect(note).toBe('Too sharp');
      if (ids.includes('removed')) return Response.json({ error: 'unknown_asset' }, { status: 400 });
      saved.push(...ids);
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', request);

    const settled = new Set<string>();
    const ratings = { removed: dislike('removed'), available: dislike('available') };
    await saveSoundDislikes('g_1', ratings, settled);
    await saveSoundDislikes('g_1', ratings, settled);

    expect(saved).toEqual(['available']);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('saves the dislike without its note when the repository refuses the note', async () => {
    const request = vi.fn(async (_path: string, init: RequestInit) => {
      const { note } = JSON.parse(String(init.body)) as { note?: string };
      return note
        ? Response.json({ ok: false, verdict: { allowed: false, reasons: [{ code: 'pii' }] } }, { status: 403 })
        : Response.json({ ok: true });
    });
    vi.stubGlobal('fetch', request);
    const settled = new Set<string>();
    const ratings = { street: { ...dislike('street'), note: 'Sounds like 12 Rainy Lane' } };

    await saveSoundDislikes('g_1', ratings, settled);

    expect(settled).toEqual(new Set(['street']));
    expect(JSON.parse(String(request.mock.calls.at(-1)![1].body))).toEqual({ ids: ['street'], source: 'New Game' });
  });

  it('stops when the creator may not change this game, with or without a note', async () => {
    const request = vi.fn(async () => Response.json({ error: 'forbidden' }, { status: 403 }));
    vi.stubGlobal('fetch', request);

    await expect(saveSoundDislikes('g_1', { a: dislike('a') }, new Set())).rejects.toMatchObject({ status: 403 });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('retries the unconfirmed batch after a transient error', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ error: 'catalog_unavailable' }, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', request);
    const settled = new Set<string>();
    const ratings = { first: dislike('first'), second: { ...dislike('second'), note: 'Too loud' } };

    await expect(saveSoundDislikes('g_1', ratings, settled)).rejects.toMatchObject({ status: 503 });
    await saveSoundDislikes('g_1', ratings, settled);

    expect(request.mock.calls.map(([, { body }]) => JSON.parse(body).ids)).toEqual([['first'], ['second'], ['second']]);
  });
});
