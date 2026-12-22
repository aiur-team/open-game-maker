type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launchWebkit']>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
type Locator = ReturnType<Page['locator']>;

type BrowseAsset = {
  title: string;
  kind: string;
  pack: { id: string };
  previews: { thumb?: string; specimen?: string; diorama?: string; sheet?: string };
};
type BrowsePage = {
  categories: { id: string; label: string; count: number; samples: BrowseAsset[] }[];
  assets: BrowseAsset[];
  nextCursor: string | null;
};

const goblinId = 'synty-sidekick-goblin-fighters';
const goblin = /SIDEKICK\s*(?:[-–—:]\s*)?Goblin Fighters/i;
const categoryCards = '.asset-browser-body .asset-browser-category';
const modelPageLimit = 3;

export class CatalogueBrowseHttpError extends Error {
  constructor(
    label: string,
    readonly status: number,
  ) {
    super(`${label} returned HTTP ${status}`);
  }
}

function assetPreview({ previews }: BrowseAsset): string | undefined {
  return previews.thumb ?? previews.specimen ?? previews.diorama ?? previews.sheet;
}

function isRenderedGoblin(asset: BrowseAsset): boolean {
  return asset.kind === 'model' && asset.pack.id === goblinId && Boolean(assetPreview(asset));
}

/** Read the listing's result counts. Clearing the grid while a filter loads must not pass. */
function visibleAssetCount(cards: Element[]): number {
  return cards.reduce((sum, card) => sum + Number(card.querySelector('.asset-browser-child-count')?.textContent), 0);
}

async function requireImages(
  page: Page,
  card: Locator,
  images: Locator,
  statuses: Map<string, number>,
  label: string,
  timeout: number,
): Promise<string[]> {
  await card.scrollIntoViewIfNeeded({ timeout });
  try {
    await images.first().waitFor({ state: 'attached', timeout });
  } catch (error) {
    throw new Error(`${label}: no thumbnail image`, { cause: error });
  }
  const sources: string[] = [];
  for (const image of await images.all()) {
    const handle = await image.elementHandle({ timeout });
    try {
      await page.waitForFunction((img) => img instanceof HTMLImageElement && img.src && img.complete, handle, {
        timeout,
      });
      const { width, src } = await handle.evaluate((element) =>
        element instanceof HTMLImageElement
          ? { width: element.naturalWidth, src: element.currentSrc || element.src }
          : { width: 0, src: '' },
      );
      if (width > 0 && (await image.isVisible())) {
        sources.push(src);
        continue;
      }
      const status = statuses.get(src);
      if (status !== undefined && status >= 400) throw new CatalogueBrowseHttpError(label, status);
      throw new Error(`${label}: thumbnail did not load visibly`);
    } catch (error) {
      if (error instanceof CatalogueBrowseHttpError) throw error;
      throw new Error(`${label}: thumbnail did not load`, { cause: error });
    } finally {
      await handle.dispose();
    }
  }
  return sources;
}

/** Use the approved, style-first path and a real filter tap in the signed-in phone browser. */
export async function checkCatalogueBrowse(page: Page, app: string, timeout = 60_000) {
  const imageStatuses = new Map<string, number>();
  page.on('response', (response) => {
    if (response.request().resourceType() === 'image') imageStatuses.set(response.url(), response.status());
  });
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumbs' });
  const cards = page.locator(categoryCards);
  const missingCovers: string[] = [];
  const card = (name: string | RegExp) =>
    cards.and(page.getByRole('button', { name: name instanceof RegExp ? name : new RegExp(`^${escape(name)},`, 'i') }));
  const browse = async (
    path: string[],
    action: () => Promise<void>,
    { packs, cursor }: { packs?: string[]; cursor?: string } = {},
  ): Promise<BrowsePage> => {
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) => {
          const request = response.request();
          if (request.method() !== 'POST' || response.url() !== `${app}/api/catalog/browser`) return false;
          const input = request.postDataJSON() as {
            path?: unknown;
            packs?: unknown;
            cursor?: unknown;
            facetsOnly?: unknown;
          } | null;
          return (
            input?.cursor === cursor &&
            !input?.facetsOnly &&
            // The filter's own pack pictures ask for the same path and pack.
            !(input && 'includeWaveforms' in input) &&
            JSON.stringify(input?.path) === JSON.stringify(path) &&
            (!packs || JSON.stringify(input?.packs) === JSON.stringify(packs))
          );
        },
        { timeout },
      ),
      action(),
    ]);
    if (!response.ok()) throw new CatalogueBrowseHttpError('catalogue browse', response.status());
    return response.json() as Promise<BrowsePage>;
  };
  const open = async (label: string | RegExp, path: string[], imageLabel?: string): Promise<BrowsePage> => {
    const tile = card(label);
    if (imageLabel) {
      const sources = await requireImages(page, tile, tile.locator('img'), imageStatuses, imageLabel, timeout);
      // Both generated densities use a content digest. Stock artwork and sample collages use other routes.
      const generated = sources.some((src) => {
        const url = new URL(src);
        return url.origin === app && /^\/api\/.*\/taxonomy\/thumbnails\/[a-f0-9]{64}$/u.test(url.pathname);
      });
      if (!generated) missingCovers.push(imageLabel);
    }
    return browse(path, () => tile.tap({ timeout }));
  };

  await browse([], async () => {
    const opened = await page.goto(`${app}/all/catalogue`, { waitUntil: 'domcontentloaded', timeout });
    if (!opened) throw new Error('could not open the catalogue');
    if (!opened.ok()) throw new CatalogueBrowseHttpError('catalogue page', opened.status());
  });
  await crumbs.getByRole('button', { name: 'Assets', exact: true }).waitFor({ timeout });
  // The first page shows line icons, not pictures (Kevin, #2538). Every page below it shows pictures.
  const first = card('Visual');
  await first
    .locator('svg')
    .first()
    .waitFor({ timeout })
    .catch((error: unknown) => {
      throw new Error('Visual: no category icon', { cause: error });
    });
  if (await first.locator('img').count()) throw new Error('Visual: a picture instead of the category icon');
  await open('Visual', ['visual']);
  const lowPolyPath = ['visual', 'lowpoly'];
  await open('Low Poly', lowPolyPath, 'Low Poly');
  await crumbs.getByRole('button', { name: 'Low Poly', exact: true }).waitFor({ timeout });
  await card(goblin).waitFor({ timeout });
  const before = await cards.evaluateAll(visibleAssetCount);
  const filter = page.getByRole('button', { name: /^Filter/ });
  await filter.tap({ timeout });
  const sheet = page.getByRole('dialog', { name: 'Filter' });
  await sheet.getByRole('checkbox', { name: goblin }).check({ timeout });
  const apply = sheet.getByRole('button', { name: 'Apply filters' });
  const filtered = await browse(lowPolyPath, () => apply.tap({ timeout }), { packs: [goblinId] });
  await sheet.waitFor({ state: 'hidden', timeout });
  const [goblinCategory] = filtered.categories;
  if (
    filtered.categories.length !== 1 ||
    goblinCategory?.id !== goblinId ||
    !(goblinCategory.count > 0 && goblinCategory.count < before)
  )
    throw new Error('SIDEKICK Goblin Fighters: pack filter did not narrow the asset count to the selected pack');
  const after = goblinCategory.count;
  try {
    const narrowed = await page.waitForFunction(
      ({ selector, label, count }) => {
        const results = document.querySelectorAll(selector);
        const card = results[0];
        return (
          results.length === 1 &&
          card?.getAttribute('aria-label') === `${label}, ${count} assets` &&
          Number(card.querySelector('.asset-browser-child-count')?.textContent) === count
        );
      },
      { selector: categoryCards, label: goblinCategory.label, count: after },
      { timeout },
    );
    await narrowed.dispose();
  } catch (error) {
    throw new Error('SIDEKICK Goblin Fighters: filtered grid did not show the selected pack count', { cause: error });
  }

  const packPath = [...lowPolyPath, goblinId];
  const pack = await open(goblin, packPath, 'SIDEKICK Goblin Fighters');
  const packCrumb = crumbs.getByRole('button', { name: goblin });
  await packCrumb.waitFor({ timeout });
  const sampleModels = async (first: BrowsePage, path: string[]): Promise<BrowseAsset[]> => {
    let listing = first;
    let models = listing.assets.filter(isRenderedGoblin);
    for (let visited = 1; !models.length && listing.nextCursor && visited < modelPageLimit; visited++) {
      listing = await browse(
        path,
        () => page.getByRole('button', { name: 'Load more', exact: true }).tap({ timeout }),
        {
          cursor: listing.nextCursor,
        },
      );
      models = listing.assets.filter(isRenderedGoblin);
    }
    return models.slice(0, 3);
  };
  // Representative previews are chosen for the category, so a sprite sample can still lead to rendered models.
  const categories = [...pack.categories].sort(
    (a, b) => Number(b.samples.some(isRenderedGoblin)) - Number(a.samples.some(isRenderedGoblin)),
  );
  let models = await sampleModels(pack, packPath);
  for (const [index, category] of categories.entries()) {
    if (models.length) break;
    if (index > 0) await packCrumb.tap({ timeout });
    const path = [...packPath, category.id];
    models = await sampleModels(await open(category.label, path), path);
  }
  if (!models.length) throw new Error('SIDEKICK Goblin Fighters: no models with an intake render in sampled pages');
  for (const model of models) {
    const preview = assetPreview(model)!;
    const expected = page.locator(`img[src=${JSON.stringify(preview)}]`);
    const tiles = page
      .locator('.asset-browser-asset')
      .and(page.getByRole('button', { name: `Review ${model.title}`, exact: true }));
    const tile = tiles.filter({ has: expected }).first();
    const sources = await requireImages(
      page,
      tile,
      tile.locator(expected),
      imageStatuses,
      'SIDEKICK Goblin model thumbnail',
      timeout,
    );
    if (!sources.includes(new URL(preview, app).href))
      throw new Error('SIDEKICK Goblin model thumbnail did not load its listed preview');
  }
  return { before, after, models: models.length, missingCovers };
}

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
