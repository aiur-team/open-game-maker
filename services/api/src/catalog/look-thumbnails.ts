import { realpath } from 'node:fs/promises';
import { join } from 'node:path';

import { Hono } from 'hono';

import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { streamMedia } from './byte-range.js';
import { safeMediaFile } from './media.js';

// The creator-approved 2026-12-20 card contains licensed rendered scenes. Serve its fixed
// images from the host library to signed-in users, with the original review provenance intact.
const APPROVED_CARD = 'review/pr-looks/core-3042-looks-round';
const THUMBNAILS = new Map([
  ['isometric-2d', { file: 'look-isometric.png', aiGenerated: false }],
  ['pixel-art', { file: 'look-pixel-art.png', aiGenerated: false }],
  ['chunky-low-poly', { file: 'look-chunky-low-poly.png', aiGenerated: true }],
  ['detailed-low-poly', { file: 'look-detailed-low-poly.png', aiGenerated: true }],
  ['stylized-3d', { file: 'look-stylized-3d.png', aiGenerated: false }],
  ['photoreal', { file: 'look-realistic-3d.png', aiGenerated: false }],
  ['flat-cartoon', { file: 'look-flat-cartoon.png', aiGenerated: false }],
  ['sketch', { file: 'look-sketch.png', aiGenerated: false }],
]);

export function lookThumbnail(familyId: string): { url: string; aiGenerated: boolean } | undefined {
  const thumbnail = THUMBNAILS.get(familyId);
  return (
    thumbnail && {
      url: `/api/catalog/style-families/${familyId}/thumbnail`,
      aiGenerated: thumbnail.aiGenerated,
    }
  );
}

export function lookThumbnailRoutes(assetsRoot: string | undefined): Hono<ApiBindings> {
  return new Hono<ApiBindings>().get('/style-families/:familyId/thumbnail', async (c) => {
    requirePrincipal(c, ['user']);
    const thumbnail = THUMBNAILS.get(c.req.param('familyId'));
    if (!assetsRoot || !thumbnail) return c.json({ error: 'not_found' }, 404);
    const path = join(APPROVED_CARD, thumbnail.file);
    const root = await realpath(assetsRoot).catch(() => undefined);
    const file = root && (await safeMediaFile(root, path));
    // Reject redirected parent directories as well as symlinked files.
    if (!root || !file || file.path !== join(root, path)) return c.json({ error: 'not_found' }, 404);
    const response = streamMedia(file, c.req.header('range'));
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('Vary', 'Cookie, Authorization');
    return response;
  });
}
