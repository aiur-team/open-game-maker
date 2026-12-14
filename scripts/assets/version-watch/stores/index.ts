import * as itch from './itch.ts';
import * as kenney from './kenney.ts';
import * as fab from './fab.ts';
import * as unity from './unity.ts';
import * as humble from './humble.ts';
import * as profantasy from './profantasy.ts';
import * as cosmos from './cosmos.ts';
import * as synty from './synty.ts';
import { compareVersion } from '../compare.ts';

const stores = { itch, kenney, fab, unity, humble, profantasy, cosmos, synty };
export type Store = keyof typeof stores;

/** Only public store hosts are fetched; reject credentials and nonstandard ports. */
export function storeForUrl(value: string): Store | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase();
    if (host === 'itch.io' || host.endsWith('.itch.io')) return 'itch';
    if (host === 'kenney.nl' || host === 'www.kenney.nl') return 'kenney';
    if (host === 'fab.com' || host === 'www.fab.com') return 'fab';
    if (host === 'assetstore.unity.com' || host === 'marketplace.unity.com') return 'unity';
    if (host === 'humblebundle.com' || host === 'www.humblebundle.com') return 'humble';
    if (host === 'syntystore.com' || host === 'www.syntystore.com') return 'synty';
    if (host === 'cosmos.leartesstudios.com') return 'cosmos';
    if (host === 'profantasy.com' || host === 'www.profantasy.com') return 'profantasy';
  } catch {
    /* Invalid URL. */
  }
  return null;
}

async function boundedText(response: Response): Promise<string> {
  const limit = 5_000_000;
  if (Number(response.headers.get('content-length')) > limit) throw new Error('store response too large');
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new Error('store response too large');
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

async function fetchStore(value: string): Promise<Response> {
  const origin = new URL(value).origin;
  let current = value;
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
      headers: { 'user-agent': 'OGM-asset-update-checker/1.0' },
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) throw new Error('store redirect has no location');
    const next = new URL(location, current);
    if (next.origin !== origin || !storeForUrl(next.href)) throw new Error('unsafe store redirect');
    await response.body?.cancel();
    current = next.href;
  }
  throw new Error('too many store redirects');
}

export async function checkPage(url: string) {
  const store = storeForUrl(url);
  if (!store) throw new Error('unsupported store URL');
  const product = new URL(url);
  const fabId = store === 'fab' ? /^\/listings\/([0-9a-f-]{36})\/?$/i.exec(product.pathname)?.[1] : undefined;
  const response = await fetchStore(fabId ? `${product.origin}/i/listings/${fabId}` : url);
  if (!response.ok) throw new Error(`store returned ${response.status}`);
  const body = await boundedText(response);
  const observation = stores[store].parse(body);
  if (store === 'profantasy') {
    // This public page describes the update process, but does not map releases to products.
    // Never attribute a site-wide version or date to a specific purchased pack.
    try {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const updates = await fetchStore('https://www.profantasy.com/pages/upgrades');
      if (updates.ok) {
        const summary = profantasy.parse(await boundedText(updates));
        if (!observation.text) observation.text = summary.text;
      }
    } catch {
      /* Keep the product observation if the public updates page is unavailable. */
    }
  }
  if (store === 'itch') {
    const feed = new URL(url);
    feed.pathname = `${feed.pathname.replace(/\/$/, '')}/devlog.rss`;
    feed.search = '';
    feed.hash = '';
    try {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const rss = await fetchStore(feed.href);
      if (rss.ok) {
        const xml = await boundedText(rss);
        const devlog = itch.parseDevlog(xml);
        const comparison = compareVersion(observation.version, devlog.version);
        const useDevlog = !observation.version || (comparison !== null && comparison >= 0);
        if (useDevlog && devlog.text) observation.text = devlog.text;
        if (useDevlog && devlog.version) observation.version = devlog.version;
        if (useDevlog && !observation.updated) observation.updated = devlog.updated;
      }
    } catch {
      /* A missing devlog does not invalidate the product page. */
    }
  }
  return observation;
}
