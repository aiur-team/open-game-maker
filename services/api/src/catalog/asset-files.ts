import { stat } from 'node:fs/promises';

import { readPublishedCards } from '@ogm/asset-cards/id-lookup';
import { libraryLockEntry, librarySources } from '@ogm/asset-cards/lock-entry';
import { Hono } from 'hono';
import sharp from 'sharp';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import {
  isClosed,
  libraryOriginal,
  originalRefusal,
  originalsSetting,
  requireOriginal,
} from '../asset-originals/policy.js';
import { streamMedia } from './byte-range.js';

/** The current card and collection of an asset; a card that changed since the last index is not trusted. */
async function currentCard(assetsRoot: string | undefined, id: string) {
  if (!assetsRoot) throw new HttpError(404, 'not_found');
  const index = await readPublishedCards(assetsRoot, { ids: [id], requireCurrentSources: true });
  if (!index) throw new HttpError(503, 'catalog_unavailable');
  const card = index.cards.find((candidate) => candidate.id === id);
  if (card?.card_type !== 'asset') throw new HttpError(404, 'not_found');
  const collection = card.collection === undefined ? undefined : index.collections[card.collection];
  return { assetsRoot, index, card, collection, asset: libraryOriginal(card, index.collections) };
}

/** The size of a picture: a stand-in for an original that stays here has the same. Other files have none. */
async function imageSize(path: string) {
  const { width, height } = await sharp(path)
    .metadata()
    .catch(() => ({ width: undefined, height: undefined }));
  return width && height ? { image: { width, height } } : {};
}

/** What `gm assets use` needs on a machine without the library: the lock entry, and each file this caller may have. */
export function catalogAssetFileRoutes(root: string | undefined): Hono<ApiBindings> {
  return new Hono<ApiBindings>()
    .get('/assets/:id/lock', async (c) => {
      const principal = requirePrincipal(c, ['user']);
      const id = c.req.param('id');
      const { assetsRoot, index, card, collection, asset } = await currentCard(root, id);
      if (isClosed(asset.statuses)) throw new HttpError(403, 'asset_closed');
      const built = await libraryLockEntry(assetsRoot, index, id, new Date().toISOString().slice(0, 10));
      if ('refusal' in built) {
        const { rule, detail } = built.refusal;
        return c.json({ error: 'asset_not_usable', rule, detail }, 409);
      }
      const original = !originalRefusal(originalsSetting(c.get('deps').db), principal, asset);
      const { files } = await librarySources(assetsRoot, card, collection!);
      c.header('Cache-Control', 'private, no-store');
      return c.json({
        entry: built.entry,
        original,
        files: await Promise.all(
          files.map(async ({ path, absolute, sha256 }) => ({
            path,
            sha256,
            bytes: (await stat(absolute)).size,
            ...(await imageSize(absolute)),
            ...(original ? { url: `/api/catalog/assets/${encodeURIComponent(id)}/files/${sha256}` } : {}),
          })),
        ),
      });
    })
    .get('/assets/:id/files/:sha256', async (c) => {
      requirePrincipal(c, ['user']);
      const { assetsRoot, card, collection, asset } = await currentCard(root, c.req.param('id'));
      requireOriginal(c, asset);
      // A file for a game: one that games may not use is no more to be had here than through `gm assets use`.
      const files =
        collection && card.resolved.rights.uses.includes('in-game')
          ? (await librarySources(assetsRoot, card, collection)).files
          : [];
      const file = files.find(({ sha256 }) => sha256 === c.req.param('sha256'));
      if (!file) throw new HttpError(404, 'not_found');
      const { size: bytes } = await stat(file.absolute);
      const response = streamMedia(
        { path: file.absolute, bytes, mime: 'application/octet-stream' },
        c.req.header('range'),
      );
      response.headers.set('Cache-Control', 'private, no-store');
      response.headers.set('Content-Disposition', 'attachment');
      response.headers.set('X-Content-Type-Options', 'nosniff');
      return response;
    });
}
