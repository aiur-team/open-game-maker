type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launchWebkit']>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
type Locator = ReturnType<Page['locator']>;

export class CatalogueBrowseHttpError extends Error {
  constructor(
    label: string,
    readonly status: number,
  ) {
    super(`${label} returned HTTP ${status}`);
  }
}

export async function requireImages(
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

/** The catalogue's first page shows line icons, not pictures (Kevin, #2538). Every page below it shows pictures. */
export async function requireCategoryIcon(card: Locator, label: string, timeout: number): Promise<void> {
  const icon = card.locator('svg').first();
  await icon.waitFor({ timeout }).catch((error: unknown) => {
    throw new Error(`${label}: no category icon`, { cause: error });
  });
  if (await card.locator('img').count()) throw new Error(`${label}: a picture instead of the category icon`);
}
