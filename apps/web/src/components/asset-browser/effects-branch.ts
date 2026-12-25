import { browserPage, type BrowseParams, type BrowserPage } from './data';

const effects = { id: 'vfx', label: 'VFX' };

/** New Game opens one look under Visual. Effects have a branch of their own, so that is the second place it may go. */
export function browserPlace(home: readonly string[], path: readonly string[]) {
  const rootPath = home[0] === 'visual' && path[0] === effects.id ? [effects.id] : home;
  return { rootPath, path: rootPath.every((id, index) => path[index] === id) ? path : rootPath };
}

/** A page of the browser; where New Game starts, it also lists the effects branch. */
export async function branchPage(
  home: readonly string[],
  input: BrowseParams,
  cursor?: string,
  signal?: AbortSignal,
): Promise<BrowserPage> {
  const page = browserPage(input, cursor, signal);
  const start = home[0] === 'visual' && input.path.join('/') === home.join('/');
  if (!start || cursor || input.results) return page;
  // The branch itself has a saved summary; the top of the catalogue would count every asset for these kinds.
  const branch = await browserPage({ ...input, path: [effects.id] }, undefined, signal).catch(() => undefined);
  const count = branch?.categories.reduce((sum, category) => sum + category.count, 0);
  const first = await page;
  if (!branch || !count) return first;
  const packs = Object.keys(branch.packs).length;
  return { ...first, categories: [...first.categories, { ...effects, count, packs, samples: [] }] };
}
