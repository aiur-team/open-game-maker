import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const chip = { id: 'chiptune', title: 'Chiptune', vendor: 'Abstraction' };
const combat = { id: 'fist', title: 'Fist & Fury Ultimate Fight' };
const echoes = { id: 'echoes', title: 'Zed Echoes' };
const tonePath = '/api/catalog/e2e-audio/tone.wav';

function track(id: string, title: string, kind: 'music' | 'sfx', pack: typeof chip | typeof combat, seconds: number) {
  return {
    id,
    title,
    kind,
    pack: { id: pack.id, title: pack.title },
    license: 'CC0',
    rights: { uses: ['in-game'], attribution: null },
    aiGenerated: false,
    previews: { source: tonePath },
    waveform: { peaks: [0.26, 0.46, 0.32, 0.74, 0.52, 0.86, 0.43, 0.95, 0.65, 0.54, 0.82, 0.33] },
    durationSeconds: seconds,
    usedIn: [],
  };
}

const songs = [
  track('e2e:hearts', 'Three Red Hearts Modern Bits', 'music', chip, 128),
  track('e2e:connected', 'Three Red Hearts Connected', 'music', chip, 96),
  track('e2e:sanctuary', 'Three Red Hearts Sanctuary', 'music', chip, 77),
];
const effects = [
  track('e2e:swoosh', 'Fire swoosh attack 4', 'sfx', combat, 0.8),
  track('e2e:spell', 'Shimmery spell cast 5', 'sfx', combat, 1.5),
  track('e2e:bell', 'A Bell', 'sfx', echoes, 0.4),
];

function sampleTone() {
  const rate = 8_000;
  const sampleCount = 5 * rate;
  const wav = Buffer.alloc(44 + sampleCount);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(sampleCount, 40);
  for (let sample = 0; sample < sampleCount; sample++) {
    wav[44 + sample] = 128 + Math.round(7 * Math.sin((2 * Math.PI * 220 * sample) / rate));
  }
  return wav;
}

async function installSoundRoutes(page: Page) {
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  const flow = await installNewRoutes(page);
  const requests: Array<{
    path: string[];
    q?: string;
    packs?: string[];
    cursor?: string;
    use?: string;
    sort?: 'az' | 'za';
  }> = [];
  const approvals = new Set<string>();
  const dislikes = new Map<string, { id: string; source: string; note?: string }>();
  const dislikeRequests: Array<{ ids: string[]; source: string; note?: string }> = [];
  const albumPage = Promise.withResolvers<void>();
  await page.route('**/api/v1/games/*/assets/allowlist', (route) => {
    const method = route.request().method();
    if (method === 'GET')
      return route.fulfill({
        json: { assets: [...approvals].map((id) => ({ id })), dislikes: [...dislikes.values()] },
      });
    const { ids } = route.request().postDataJSON() as { ids: string[] };
    flow.allowlistChanges.push({ method, ids });
    for (const id of ids) {
      if (method === 'POST') {
        approvals.add(id);
        dislikes.delete(id);
      } else approvals.delete(id);
    }
    return route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/v1/games/*/assets/allowlist/dislikes', (route) => {
    const { ids, source, note } = route.request().postDataJSON() as { ids: string[]; source: string; note?: string };
    dislikeRequests.push({ ids, source, note });
    for (const id of ids) {
      approvals.delete(id);
      if (!dislikes.has(id)) dislikes.set(id, { id, source, note });
    }
    return route.fulfill({ json: { ok: true } });
  });
  const category = (id: string, label: string, assets: typeof songs) => ({
    id,
    label,
    count: assets.length,
    packs: 1,
    samples: assets.slice(0, 1),
  });
  await page.route(/\/api\/catalog\/assets\/[^/?]+$/, (route) => {
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1) ?? '');
    const asset = [...songs, ...effects].find((item) => item.id === id);
    return asset ? route.fulfill({ json: asset }) : route.fallback();
  });
  await page.route('**/api/catalog/browser', async (route) => {
    const input = route.request().postDataJSON() as (typeof requests)[number];
    requests.push(input);
    const { path, q, cursor, packs, sort } = input;
    const type = path[1];
    const sets = type === 'music' ? songs : type === 'sfx' ? effects : [...songs, ...effects];
    const matches = sets.filter(
      ({ title, pack }) => (!q || title.toLowerCase().includes(q.toLowerCase())) && (!packs || packs.includes(pack.id)),
    );
    if (sort) matches.sort((a, b) => (sort === 'az' ? 1 : -1) * a.title.localeCompare(b.title));
    const categories = q
      ? []
      : path.length < 2
        ? [category('music', 'Music', songs), category('sfx', 'SFX', effects)]
        : path.length < 3
          ? [type === 'music' ? category('chip', 'Chiptune', songs) : category('combat', 'Combat', effects)]
          : [];
    const albumCounts = Object.fromEntries(
      [chip, combat, echoes].flatMap(({ id }) => {
        const count = matches.filter(({ pack }) => pack.id === id).length;
        return count ? [[id, count]] : [];
      }),
    );
    const pageSize = type === 'sfx' ? 3 : 2;
    const assets = categories.length ? [] : matches.slice(cursor ? pageSize : 0, cursor ? undefined : pageSize);
    if (cursor && packs?.includes(chip.id)) await albumPage.promise;
    return route.fulfill({
      json: {
        trail: path.map((id) => ({
          id,
          label: { audio: 'Audio', music: 'Music', sfx: 'SFX', chip: 'Chiptune', combat: 'Combat' }[id] ?? id,
        })),
        categories,
        packs: albumCounts,
        assets,
        nextCursor: !categories.length && !cursor && matches.length > pageSize ? 'next' : null,
      },
    });
  });
  await page.route('**/api/catalog/packs', (route) => route.fulfill({ json: { packs: [chip, combat, echoes] } }));
  const wav = sampleTone();
  await page.route(`**${tonePath}`, (route) => route.fulfill({ contentType: 'audio/wav', body: wav }));
  return { requests, flow, dislikeRequests, releaseAlbumPage: () => albumPage.resolve() };
}

test('floats the phone Sound actions over a scrollable list without hiding the last track', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'phone Sound acceptance');
  await page.setViewportSize({ width: 390, height: 500 });
  const { flow } = await installSoundRoutes(page);
  await page.goto('/new?step=sound');
  await page.getByRole('button', { name: 'Music, 3 assets' }).click();
  await page.getByRole('button', { name: 'Chiptune, 3 assets' }).click();

  const list = page.locator('.asset-browser-body');
  const next = page.getByRole('button', { name: 'Next', exact: true });
  await expect(next).toHaveCSS('box-shadow', /0px 12px 30px -10px/);
  const button = await next.boundingBox();
  const listBounds = await list.boundingBox();
  expect(button).not.toBeNull();
  expect(listBounds).not.toBeNull();
  expect(button!.y + button!.height).toBeCloseTo(474, 0);
  expect(listBounds!.y + listBounds!.height).toBeCloseTo(500, 0);

  const scrollToEnd = () => list.evaluate((element) => (element.scrollTop = element.scrollHeight));
  await scrollToEnd();
  await page.getByRole('button', { name: 'Load more', exact: true }).click();
  const lastTrack = page.getByRole('button', { name: 'Select Three Red Hearts Sanctuary' });
  await expect(lastTrack).toBeVisible();
  await scrollToEnd();
  expect(await next.boundingBox()).toEqual(button);
  await expect
    .poll(async () => {
      const bounds = await lastTrack.boundingBox();
      return bounds ? bounds.y + bounds.height : Number.POSITIVE_INFINITY;
    })
    .toBeLessThan(button!.y);

  await lastTrack.click();
  const selection = page.getByRole('group', { name: 'Asset selection' });
  await expect(selection).toBeVisible();
  await expect(selection).toContainText('1 selected');
  const selectionBounds = await selection.boundingBox();
  expect(selectionBounds!.y + selectionBounds!.height).toBeLessThan(button!.y);
  await scrollToEnd();
  await expect
    .poll(async () => {
      const bounds = await lastTrack.boundingBox();
      return bounds ? bounds.y + bounds.height : Number.POSITIVE_INFINITY;
    })
    .toBeLessThan(selectionBounds!.y);
  await selection.getByRole('button', { name: 'Add a note to the selection' }).click();
  await page.getByRole('dialog', { name: '1 selected', exact: true }).getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Talk it through' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Message the builder' }).fill('Try this track.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => flow.scopeMessages).toEqual(['Asset IDs: ["e2e:sanctuary"]\n\nTry this track.']);
});

test('plays, searches, selects an album and preserves the reviews sent before skipping Sound', async ({
  page,
  isMobile,
}, testInfo) => {
  test.skip(!isMobile, 'phone Sound acceptance');
  testInfo.setTimeout(120_000);
  const { requests, flow, dislikeRequests, releaseAlbumPage } = await installSoundRoutes(page);
  await page.goto('/new?step=sound');
  await page.getByRole('button', { name: 'Music, 3 assets' }).click();
  await page.getByRole('button', { name: 'Chiptune, 3 assets' }).click();
  const album = page.getByRole('group', { name: 'Chiptune' });
  await expect(album).toBeVisible();
  await expect(album.getByText('Abstraction')).toBeVisible();
  const player = album.getByRole('button', { name: 'Play Three Red Hearts Modern Bits' });
  await player.click();
  const pause = album.getByRole('button', { name: 'Pause Three Red Hearts Modern Bits' });
  await expect(pause).toBeVisible();
  await expect.poll(() => page.locator('audio').evaluate((audio) => audio.currentTime)).toBeGreaterThan(0);
  await pause.click();

  const albumReview = album.getByRole('button', { name: 'Review Chiptune' });
  const albumDialog = page.getByRole('dialog', { name: 'Chiptune' });
  const albumToggle = albumDialog.getByRole('button', { name: 'Select all of Chiptune' });
  await album.getByRole('button', { name: 'Select Three Red Hearts Connected' }).click();
  await albumReview.click();
  await expect(albumToggle).toHaveAttribute('aria-pressed', 'mixed');
  await albumDialog.getByRole('textbox', { name: 'Note' }).fill('Draft album note');
  await albumToggle.click();
  await expect(albumDialog.locator('form')).toHaveAttribute('aria-busy', 'true');
  releaseAlbumPage();
  await expect(albumToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(albumDialog.getByRole('textbox', { name: 'Note' })).toHaveValue('Draft album note');
  await page.keyboard.press('Escape');
  await expect(albumDialog).toHaveCount(0);
  await expect(albumReview).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Asset selection' })).toContainText('3');
  expect(requests).toContainEqual(expect.objectContaining({ packs: [chip.id], cursor: 'next', use: 'in-game' }));
  await testInfo.attach('music-phone', { body: await page.screenshot(), contentType: 'image/png' });
  await albumReview.click();
  await albumToggle.click();
  await expect(albumToggle).toHaveAttribute('aria-pressed', 'false');
  await albumDialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('group', { name: 'Asset selection' })).toHaveCount(0);

  await album.getByRole('button', { name: 'Review Three Red Hearts Modern Bits' }).click();
  const firstReview = page.getByRole('dialog', { name: 'Three Red Hearts Modern Bits' });
  await firstReview.getByRole('button', { name: 'Thumbs up' }).click();
  await firstReview.getByRole('button', { name: 'Done' }).click();
  await expect(album.getByRole('button', { name: 'Select Three Red Hearts Modern Bits, Allowed' })).toBeVisible();
  await album.getByRole('button', { name: 'Select Three Red Hearts Connected' }).click();
  await expect(page.getByRole('status', { name: 'So far: 1 thumbs up, 0 thumbs down' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send 1 review to Talk' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Dislike the selection' }).click();
  await expect(album.getByRole('button', { name: 'Three Red Hearts Connected, disliked' })).toBeVisible();
  await album.getByRole('button', { name: 'Review Three Red Hearts Connected' }).click();
  const secondReview = page.getByRole('dialog', { name: 'Three Red Hearts Connected' });
  await expect(secondReview.getByRole('button', { name: 'Thumbs down' })).toHaveAttribute('aria-pressed', 'true');
  await secondReview.getByRole('textbox', { name: 'Note' }).fill('Too sharp for this scene.');
  await secondReview.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('group', { name: 'Sound reviews' }).getByRole('status')).toHaveAccessibleName(
    '1 thumbs up, 1 thumbs down, 1 note',
  );
  await page.getByRole('button', { name: 'Send 2 reviews to Talk' }).click();

  await page.getByRole('textbox', { name: 'Search music and sound effects' }).fill('Sanctuary');
  await expect(album.getByRole('button', { name: 'Play Three Red Hearts Sanctuary' })).toBeVisible();
  await expect(player).toHaveCount(0);
  expect(requests).toContainEqual(expect.objectContaining({ q: 'Sanctuary', use: 'in-game' }));
  await album.getByRole('button', { name: 'Select Three Red Hearts Sanctuary' }).click();
  const totals = page.getByRole('status', { name: 'So far: 1 thumbs up, 1 thumbs down' });
  const selected = page.getByRole('group', { name: 'Asset selection' });
  await expect(totals).toBeVisible();
  const totalsBounds = await totals.boundingBox();
  const selectedBounds = await selected.boundingBox();
  expect(totalsBounds!.x + totalsBounds!.width).toBeLessThan(selectedBounds!.x);
  const nextBounds = (await page.getByRole('button', { name: 'Next', exact: true }).boundingBox())!;
  await selected.getByRole('button', { name: 'Add a note to the selection' }).click();
  const note = page.getByRole('dialog', { name: '1 selected', exact: true });
  await expect(note).toBeVisible();
  const nextIsCovered = await page.evaluate(({ x, y, width, height }) => {
    const next = document.querySelector('.new-sound-actions [aria-label="Next"]');
    const hit = document.elementFromPoint(x + width / 2, y + height / 2);
    return !!next && !!hit && !next.contains(hit);
  }, nextBounds);
  expect(nextIsCovered).toBe(true);
  await note.getByRole('textbox', { name: 'Note' }).fill('Try this in the quiet areas.');
  await note.getByRole('button', { name: 'Done', exact: true }).click();
  await selected.getByRole('button', { name: 'Clear the selection' }).click();
  await page.getByRole('button', { name: 'Send 1 review to Talk' }).click();
  await album.getByRole('button', { name: /^Review Three Red Hearts Sanctuary/ }).click();
  const unsent = page.getByRole('dialog', { name: 'Three Red Hearts Sanctuary' });
  await unsent.getByRole('textbox', { name: 'Note' }).fill('');
  await unsent.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Send 1 review to Talk' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Talk it through' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Message the builder' }).fill('Use a lively soundtrack.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect
    .poll(() => flow.scopeMessages)
    .toEqual([
      'Asset IDs: ["e2e:hearts","e2e:connected","e2e:sanctuary"]\nAsset notes: [{"id":"e2e:connected","note":"Too sharp for this scene."},{"id":"e2e:sanctuary","note":"Try this in the quiet areas."}]\nAsset reviews: [{"id":"e2e:hearts","review":"want"},{"id":"e2e:connected","review":"avoid"}]\n\nUse a lively soundtrack.',
    ]);
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Queue for the reset' })).toBeVisible();
  expect(flow.allowlistChanges).toEqual([{ method: 'POST', ids: ['e2e:hearts'] }]);
  await page.getByRole('button', { name: 'Queue for the reset' }).click();
  await expect(page).toHaveURL(/\/all\?spotlight=g_/);
  expect(flow.admissions.map(({ start }) => start)).toEqual(['now', 'at_reset']);
  const savedReview = { ids: ['e2e:connected'], source: 'New Game', note: 'Too sharp for this scene.' };
  expect(dislikeRequests).toEqual([savedReview]);
  const persisted = await page.evaluate(async (gameId) => {
    const response = await fetch(`/api/v1/games/${gameId}/assets/allowlist`);
    return response.json();
  }, flow.draftAttachments[0]?.gameId);
  expect(persisted).toEqual({
    assets: [{ id: 'e2e:hearts' }],
    dislikes: [{ id: 'e2e:connected', source: 'New Game', note: 'Too sharp for this scene.' }],
  });
});

test('shows the sound effects list and working filters on a short landscape viewport', async ({
  page,
  isMobile,
}, testInfo) => {
  test.skip(isMobile, 'landscape Sound acceptance');
  await page.setViewportSize({ width: 844, height: 390 });
  const { requests } = await installSoundRoutes(page);
  await page.goto('/new?step=sound');
  const next = page.getByRole('button', { name: 'Next', exact: true });
  await expect(next).toHaveCSS('box-shadow', /0px 12px 30px -10px/);
  await expect(next.locator('svg')).toHaveCSS('width', '20px');
  await page.getByRole('button', { name: 'SFX, 3 assets' }).click();
  await page.getByRole('button', { name: 'Combat, 3 assets' }).click();
  const album = page.getByRole('group', { name: combat.title });
  await expect(album.getByRole('button', { name: 'Play Fire swoosh attack 4' })).toBeVisible();
  const filters = page.getByRole('complementary', { name: 'Sound filters' });
  await expect(filters).toBeVisible();
  await filters.getByRole('button', { name: 'Z–A' }).click();
  await expect(page.locator('.asset-browser-album').first()).toHaveAccessibleName(echoes.title);
  await filters.getByRole('button', { name: 'A–Z' }).click();
  await expect.poll(() => requests.some(({ sort }) => sort === 'az')).toBe(true);
  await expect(page.locator('.asset-browser-album').first()).toHaveAccessibleName(combat.title);
  await filters.getByRole('checkbox', { name: combat.title }).check();
  await expect.poll(() => requests.some(({ packs }) => packs?.includes(combat.id))).toBe(true);
  await expect(album.getByRole('button', { name: 'Select Fire swoosh attack 4' })).toBeVisible();
  await album.getByRole('button', { name: 'Select Fire swoosh attack 4' }).click();
  await expect(page.getByRole('group', { name: 'Asset selection' })).toBeVisible();
  await testInfo.attach('effects-landscape', { body: await page.screenshot(), contentType: 'image/png' });
  await next.click();
  await expect(page.getByRole('heading', { name: 'Talk it through' })).toBeVisible();
});
