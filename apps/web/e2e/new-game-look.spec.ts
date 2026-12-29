import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';

type RegistryFamily = {
  id: string;
  label: string;
  dimension: string;
  views: string[];
  creation_choice: boolean;
  packs: { primary: string[]; extras: string[] };
  sets: { id: string; label: string; creation_choice?: boolean; picker_families?: string[]; packs: { id: string }[] }[];
};

const approved = [
  { id: 'isometric-2d', label: 'Isometric', file: 'look-isometric.png', count: 53 },
  { id: 'pixel-art', label: 'Pixel art', file: 'look-pixel-art.png', count: 60 },
  { id: 'chunky-low-poly', label: 'Chunky low poly', file: 'look-chunky-low-poly.png', count: 80, aiGenerated: true },
  {
    id: 'detailed-low-poly',
    label: 'Detailed low poly',
    file: 'look-detailed-low-poly.png',
    count: 14,
    aiGenerated: true,
  },
  { id: 'stylized-3d', label: 'Stylized 3D', file: 'look-stylized-3d.png', count: 13 },
  { id: 'photoreal', label: 'Realistic 3D', file: 'look-realistic-3d.png', count: 28 },
  { id: 'flat-cartoon', label: 'Flat cartoon', file: 'look-flat-cartoon.png', count: 100 },
  { id: 'sketch', label: 'Sketch', file: 'look-sketch.png', count: 6 },
];

function thumbnailUrl(id: string) {
  return `/api/catalog/style-families/${id}/thumbnail`;
}

/** Use the registered pack classifications even when the test API is stubbed. */
function familyRecords() {
  const families = JSON.parse(
    readFileSync(new URL('../../../packages/asset-cards/data/style-families.json', import.meta.url), 'utf8'),
  ) as RegistryFamily[];
  const pack = (id: string) => ({ id, name: id, thumbnailId: null, aiGenerated: false });
  return families.map((family) => ({
    ...family,
    creationChoice: family.creation_choice,
    thumbnail: {
      url: thumbnailUrl(family.id),
      aiGenerated: !!approved.find(({ id }) => id === family.id)?.aiGenerated,
    },
    packs: [
      ...family.packs.primary,
      ...family.packs.extras,
      ...family.sets.flatMap((set) => set.packs.map(({ id }) => id)),
    ].map(pack),
    sets: family.sets.map((set) => ({
      ...set,
      creationChoice: set.creation_choice,
      pickerFamilies: set.picker_families ?? [],
      traits: {},
      packs: set.packs.map(({ id }) => pack(id)),
    })),
  }));
}

async function installLookRoutes(page: Page, hasArt: () => boolean) {
  await page.route('**/api/catalog/style-families', (route) => route.fulfill({ json: familyRecords() }));
  await page.route('**/api/catalog/taxonomy/thumbnails', (route) => route.fulfill({ status: 503 }));
  await page.route('**/api/catalog/style-families/*/thumbnail', (route) => {
    const path = new URL(route.request().url()).pathname;
    const entry = approved.find(({ id }) => thumbnailUrl(id) === path);
    if (!entry || !hasArt()) return route.fulfill({ status: 404 });
    const approvedFile = fileURLToPath(
      new URL(`../../../assets-local/review/pr-looks/core-3042-looks-round/${entry.file}`, import.meta.url),
    );
    // Local visual evidence uses the exact approved files. CI has no private assets-local library.
    return existsSync(approvedFile)
      ? route.fulfill({ path: approvedFile, contentType: 'image/png' })
      : route.fallback();
  });
}

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`Look shows eight approved scenes and family pack counts at ${viewport.width}x${viewport.height}`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'this test sets the viewport');
    await page.setViewportSize(viewport);
    await page.route('**/*', (route) => {
      const hostname = new URL(route.request().url()).hostname;
      return hostname === '127.0.0.1' || hostname === 'localhost' ? route.fallback() : route.abort();
    });
    await installAuthRoutes(page, { signedIn: true, github: 'kim' });
    await installNewRoutes(page);
    let available = true;
    await installLookRoutes(page, () => available);
    await page.goto('/new?step=family');
    await expect(page.getByRole('heading', { name: 'Look' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back' })).toBeVisible();
    const tiles = page.locator('[data-style-family]');
    await expect(tiles).toHaveCount(approved.length);
    await expect(tiles.locator('.nm')).toHaveText(approved.map(({ label }) => label));
    await expect(tiles.locator('img')).toHaveCount(approved.length);
    await expect
      .poll(() =>
        tiles
          .locator('img')
          .evaluateAll((images) => images.every((image) => (image as HTMLImageElement).naturalWidth > 0)),
      )
      .toBe(true);
    for (const entry of approved) {
      const tile = page.getByRole('button', { name: entry.label, exact: true });
      await expect(tile.locator('img')).toHaveAttribute('src', thumbnailUrl(entry.id));
      await expect(tile.locator('img')).toHaveCSS('object-fit', 'cover');
      await expect(tile.locator('img')).toHaveCSS('padding', '0px');
      await expect(tile).toHaveAccessibleDescription(`${entry.count} packs`);
      await expect(tile.getByLabel(`${entry.count} packs`)).toHaveClass('ngames');
      await expect(tile.locator('.ngames')).toHaveCount(1);
    }
    await expect(page.getByRole('switch', { name: /AI-generated/i })).toHaveCount(0);
    await expect(page.getByLabel('AI-generated')).toHaveCount(0);
    await info.attach(`look-art-${viewport.width}x${viewport.height}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.locator('.new-game-body').evaluate((body) => {
      body.scrollTop = body.scrollHeight;
    });
    await info.attach(`look-art-scrolled-${viewport.width}x${viewport.height}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    const iso = page.getByRole('button', { name: 'Isometric' });
    await iso.click();
    await page.getByRole('button', { name: 'SmallScaleInt', exact: true }).click();
    await page.getByRole('button', { name: 'Select SmallScaleInt' }).click();
    await expect(iso).toHaveAttribute('aria-pressed', 'true');
    await info.attach(`look-selected-${viewport.width}x${viewport.height}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    available = false;
    await page.reload();
    await expect(tiles).toHaveCount(approved.length);
    await expect(tiles.locator('img')).toHaveCount(0);
    await expect(tiles.locator('.im > .icon')).toHaveCount(approved.length);
    await expect(iso).toHaveAccessibleDescription('53 packs');
  });
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 820, height: 1180 },
  { width: 1440, height: 900 },
]) {
  test(`Look names packs without a picture and keeps the opened pack's header at ${viewport.width}x${viewport.height}`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'this test sets the viewport');
    await page.setViewportSize(viewport);
    await installAuthRoutes(page, { signedIn: true, github: 'kim' });
    await installNewRoutes(page);
    await installLookRoutes(page, () => false);
    const hash = (digit: string) => `sha256:${digit.repeat(64)}`;
    const thumbnails: Record<string, string> = { drawn: hash('a'), broken: hash('b'), slow: hash('c') };
    const labels = ['Drawn', 'Broken', 'Slow', 'Bare'];
    await page.route('**/api/catalog/style-families', (route) =>
      route.fulfill({
        json: familyRecords().map((family) =>
          family.id !== 'pixel-art'
            ? { ...family, sets: family.sets.map((set) => ({ ...set, pickerFamilies: [] })) }
            : {
                ...family,
                sets: labels.map((label) => {
                  const id = label.toLowerCase();
                  const pack = { id, name: label, thumbnailId: thumbnails[id] ?? null, aiGenerated: false };
                  return {
                    id,
                    label,
                    creationChoice: true,
                    pickerFamilies: [],
                    vendors: [],
                    traits: {},
                    packs: [pack],
                  };
                }),
              },
        ),
      }),
    );
    let finishSlow = () => {};
    const slow = new Promise<void>((resolve) => (finishSlow = resolve));
    await page.route(`**/blobs/sha256/${'b'.repeat(64)}*`, (route) => route.fulfill({ status: 404 }));
    await page.route(`**/blobs/sha256/${'c'.repeat(64)}*`, async (route) => {
      await slow;
      await route.fallback();
    });

    await page.goto('/new?step=family');
    await page.getByRole('button', { name: 'Pixel art' }).click();
    const tile = (name: string) => page.getByRole('button', { name, exact: true });
    await expect(tile('Drawn')).toHaveText('');
    await expect(tile('Broken')).toHaveText('BrokenNo picture');
    await expect(tile('Bare')).toHaveText('BareNo picture');
    await expect(tile('Slow')).toHaveText('Loading…');
    await info.attach(`look-packs-${viewport.width}x${viewport.height}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    finishSlow();
    await expect(tile('Slow')).toHaveText('');

    await tile('Bare').click();
    const detail = page.getByRole('region', { name: 'Bare' });
    await expect(detail.getByText('No picture')).toBeInViewport({ ratio: 1 });
    const title = page.getByRole('heading', { name: 'Look' });
    const back = page.getByRole('button', { name: 'Back', exact: true });
    await expect(title).toBeInViewport({ ratio: 1 });
    await expect(back).toBeInViewport({ ratio: 1 });
    const [titleBox, backBox, frame] = await Promise.all([
      title.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect().toJSON() as DOMRect;
      }),
      back.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect),
      detail.locator('.new-style-still').evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect),
    ]);
    expect(titleBox.left).toBeGreaterThanOrEqual(backBox.right);
    for (const box of [titleBox, backBox])
      expect(box.bottom <= frame.top || box.right <= frame.left, JSON.stringify({ box, frame })).toBe(true);
    const [name, previous, next] = await Promise.all([
      detail.getByText('Bare', { exact: true }).boundingBox(),
      page.getByRole('button', { name: 'Previous style' }).boundingBox(),
      page.getByRole('button', { name: 'Next style' }).boundingBox(),
    ]);
    expect(name!.x).toBeGreaterThanOrEqual(previous!.x + previous!.width);
    expect(name!.x + name!.width).toBeLessThanOrEqual(next!.x);
    await info.attach(`look-opened-pack-${viewport.width}x${viewport.height}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
}
