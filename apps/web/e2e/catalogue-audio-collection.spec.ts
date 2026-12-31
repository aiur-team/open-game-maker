import { expect, test, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

// A playlist or sound pack card has no sound of its own: its page plays the pack's first sound, never "Preview
// unavailable" (the catalogue check could not open "Pixabay curated music playlists" for this reason).
test.use({ serviceWorkers: 'block' });

const base = {
  kind: 'music',
  pack: { id: 'playlists', title: 'Curated playlists' },
  license: 'CC0',
  rights: { uses: ['game'], attribution: null },
  aiGenerated: false,
  usedIn: [],
  clips: [],
};
const COLLECTION = {
  ...base,
  id: 't1:playlists@1',
  title: 'Curated music playlists',
  cardType: 'collection',
  previews: {},
};
const track = (n: number) => ({
  ...base,
  id: `t1:playlists/track-${n}@1`,
  title: `Track ${n}`,
  previews: { clip: `/api/catalog/assets/track-${n}/media/clip` },
});

/** Half a second of a 440 Hz tone as 16-bit mono WAV. */
function tone(): Buffer {
  const rate = 8000;
  const samples = rate / 2;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++)
    wav.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return wav;
}

test('an audio collection page plays its pack sounds', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  const json = (route: Route, body: unknown) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/catalog/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/media/clip')) return route.fulfill({ contentType: 'audio/wav', body: tone() });
    if (url.pathname === '/api/catalog/assets') {
      const assets = url.searchParams.get('pack') === 'playlists' ? [COLLECTION, track(1), track(2)] : [];
      return json(route, { assets, facets: {}, nextCursor: null });
    }
    return json(route, COLLECTION);
  });
  await page.goto(`/all/catalogue/asset/${encodeURIComponent(COLLECTION.id)}`);
  await expect(page.locator('.ogm-audio-track strong').first()).toHaveText('Track 1');
  await expect(page.getByText('Preview unavailable')).toHaveCount(0);
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await expect(play).toBeEnabled();
  await play.click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('collection.png') });
});
