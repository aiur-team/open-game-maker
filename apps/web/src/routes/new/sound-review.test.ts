import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SoundRatings, SoundReview } from '../../components/asset-browser/AssetBrowser';
import { saveSoundDislikes, soundPacksOf, updatedSoundRatings } from './sound-review';

const dislike = (id: string): SoundReview => ({
  id,
  name: id,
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

// A rated album is looked up by its pack, not track by track, and a refresh brings back only the ratings (#3257).
it('keeps the pack of each rated sound with its rating', () => {
  const album = ['hum', 'drip'].map((id) => ({ id, name: id, pack: 'Caves', packId: 'caves' }));
  const kept = JSON.parse(JSON.stringify(updatedSoundRatings({}, album, 'want'))) as SoundRatings;
  expect([...soundPacksOf(kept)]).toEqual([
    ['hum', 'caves'],
    ['drip', 'caves'],
  ]);
});
