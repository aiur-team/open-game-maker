import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { storeForUrl } from './stores/index.ts';
import { compareVersion } from './compare.ts';

export type OwnedPack = {
  id: string;
  title: string;
  folder: string | null;
  ownedVersion: string | null;
  store: string | null;
  productUrl: string | null;
};

type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as ObjectValue) : {};
const string = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
function publicPage(value: unknown): string | null {
  const raw = string(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      /\/(?:download|purchase)(?:\/|$)/i.test(url.pathname)
    )
      return null;
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

async function readJson(path: string): Promise<ObjectValue> {
  try {
    return object(JSON.parse(await readFile(path, 'utf8')));
  } catch {
    return {};
  }
}

/** Inventory lives in memory: callers must keep the resulting registry private. */
export async function inventory(packsDir: string, bundleRoot?: string, inspirationRoot?: string): Promise<OwnedPack[]> {
  const names = await readdir(packsDir, { withFileTypes: true });
  const packPages = await readJson(fileURLToPath(new URL('./pack-pages.json', import.meta.url)));
  const packs: OwnedPack[] = [];
  let hasHivemindVoucher = false;
  let hasLeartesVoucher = false;
  const installedProducts = new Set<string>();
  for (const entry of names) {
    if (!entry.isDirectory()) continue;
    const folder = join(packsDir, entry.name);
    const manifest = await readJson(join(folder, 'pack.json'));
    const id = string(manifest.id) ?? entry.name;
    if (!id || !/^[a-z0-9][a-z0-9-]{0,100}$/.test(id)) continue;
    const card = await readJson(join(folder, 'collection.card.json'));
    const current = string(manifest.current);
    const version = object(object(manifest.versions)[current ?? '']);
    const source = object(manifest.source);
    if (
      id.startsWith('leartes-') &&
      /ultimate cyber november game dev bundle/i.test(string(source.via) ?? '') &&
      /cosmos codes redeemed/i.test(string(source.via) ?? '')
    )
      hasLeartesVoucher = true;
    if (
      id.startsWith('hivemind-') &&
      /world builder.s mega bundle/i.test(string(source.via) ?? '') &&
      /voucher redeemed/i.test(string(source.via) ?? '')
    )
      hasHivemindVoucher = true;
    const product = string(source.product);
    if (product) installedProducts.add(product);
    const versionSource = object(version.source);
    const cardSource = object(card.source);
    const productUrl =
      publicPage(versionSource.official) ?? publicPage(source.url) ?? publicPage(cardSource.url) ?? publicPage(packPages[id]);
    packs.push({
      id,
      title: string(manifest.title) ?? string(card.title) ?? id,
      folder: entry.name,
      ownedVersion: current ?? string(object(card.collection_info).version),
      store:
        (productUrl && storeForUrl(productUrl)) ??
        string(source.store) ??
        string(versionSource.store) ??
        string(cardSource.store),
      productUrl,
    });
  }
  // The public catalog is only an entitlement source when the private library records the redeemed voucher.
  if (hasHivemindVoucher) {
    const catalog = await readJson(fileURLToPath(new URL('./hivemind-catalog.json', import.meta.url)));
    for (const entry of Array.isArray(catalog.products) ? catalog.products : []) {
      const item = object(entry);
      const title = string(item.title);
      const productUrl = publicPage(item.productUrl);
      if (!title) continue;
      const productId = productUrl ? /-(\d+)$/.exec(new URL(productUrl).pathname)?.[1] : undefined;
      if (productId && installedProducts.has(productId)) continue;
      const suffix =
        productId ??
        title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 70);
      const id = `hivemind-unity-${suffix}`;
      if (packs.some((pack) => pack.id === id)) continue;
      packs.push({ id, title, folder: null, ownedVersion: null, store: 'unity', productUrl });
    }
  }
  if (hasLeartesVoucher) {
    const catalog = await readJson(fileURLToPath(new URL('./leartes-catalog.json', import.meta.url)));
    const normalize = (value: string) =>
      value
        .toLowerCase()
        .replace(/^leartes\s+/, '')
        .replace(/[^a-z0-9]/g, '');
    const installed = new Set(
      packs.filter((pack) => pack.id.startsWith('leartes-')).map((pack) => normalize(pack.title)),
    );
    for (const entry of Array.isArray(catalog.products) ? catalog.products : []) {
      const title = string(object(entry).title);
      if (!title || installed.has(normalize(title))) continue;
      const suffix = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 70);
      const id = `leartes-cosmos-${suffix}`;
      if (packs.some((pack) => pack.id === id)) continue;
      packs.push({ id, title, folder: null, ownedVersion: null, store: 'cosmos', productUrl: null });
    }
  }
  // Bundle manifests live separately from packs, sometimes under a version directory.
  const bundlePages: Record<string, { title: string; url: string }> = {
    'kaykit-complete': { title: 'The Complete KayKit', url: 'https://kaylousberg.itch.io/kaykit-complete' },
    'kenney-all-in-1': { title: 'Kenney Game Assets All-in-1', url: 'https://kenney.itch.io/kenney-game-assets' },
  };
  let bundles: import('node:fs').Dirent[] = [];
  try {
    if (bundleRoot) bundles = await readdir(bundleRoot, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  for (const entry of bundles) {
    if (!entry.isDirectory()) continue;
    const path = join(bundleRoot!, entry.name);
    let data = await readJson(join(path, 'bundle.json'));
    if (!string(data.id)) {
      const versions = await readdir(path, { withFileTypes: true }).catch(() => []);
      const manifests = await Promise.all(
        versions.filter((v) => v.isDirectory()).map((v) => readJson(join(path, v.name, 'bundle.json'))),
      );
      const known = manifests.filter((m) => string(m.id));
      if (known.length === 1) data = known[0]!;
      else if (known.length > 1 && known.every((m) => m.id === known[0]!.id)) {
        let newest = known[0]!;
        let comparable = true;
        for (const candidate of known.slice(1)) {
          const order = compareVersion(
            string(newest.current) ?? string(newest.version),
            string(candidate.current) ?? string(candidate.version),
          );
          if (order === null) {
            comparable = false;
            break;
          }
          if (order > 0) newest = candidate;
        }
        data = comparable ? newest : { id: known[0]!.id };
      } else data = { id: entry.name };
    }
    const id = string(data.id);
    if (!id) continue;
    const seed = bundlePages[id];
    packs.push({
      id,
      title: string(data.title) ?? seed?.title ?? id,
      folder: `../bundles/${entry.name}`,
      ownedVersion: string(data.current) ?? string(data.version),
      store: seed ? 'itch' : null,
      productUrl: publicPage(object(data.source).url) ?? seed?.url ?? null,
    });
  }
  let inspirations: import('node:fs').Dirent[] = [];
  try {
    if (inspirationRoot) inspirations = await readdir(inspirationRoot, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  for (const entry of inspirations) {
    if (!entry.isDirectory() || !/^[a-z0-9][a-z0-9-]{0,100}$/.test(entry.name)) continue;
    const card = await readJson(join(inspirationRoot!, entry.name, 'collection.card.json'));
    const info = object(card.collection_info);
    if (info.origin !== 'vendor-pack' || packs.some((pack) => pack.id === entry.name)) continue;
    const productUrl = publicPage(object(card.source).url);
    packs.push({
      id: entry.name,
      title: string(card.title) ?? entry.name,
      folder: `../inspiration/${entry.name}`,
      ownedVersion: null,
      store: (productUrl && storeForUrl(productUrl)) ?? string(info.vendor),
      productUrl,
    });
  }
  return packs.sort((a, b) => a.id.localeCompare(b.id));
}
