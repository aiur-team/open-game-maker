import { createHash } from 'node:crypto';
import type { BlobHash } from '@ogm/blob-store';
import { Hono } from 'hono';
import { z } from 'zod';
import { HttpError } from '../app/errors.js';
import { sameSecret } from '../app/internal-auth.js';
import { requirePrincipal } from '../app/principal.js';
import { readBoundedBody } from '../app/read-body.js';
import type { ApiBindings } from '../app/types.js';
import { readBlob } from '../build-chat/attachments.js';
import { getNotifyRuntime } from '../notify/routes.js';
import { insertNotification } from '../notify/store.js';

export const prefix = '/';
const Input = z
  .object({
    packId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,100}$/),
    title: z.string().min(1).max(100),
    oldVersion: z.string().min(1).max(80),
    newVersion: z.string().min(1).max(80),
    text: z.string().min(1).max(4000),
    url: z.string().url().max(400),
    screenshot: z.string().max(2_000_000),
  })
  .strict();

function safeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const h = url.hostname.toLowerCase();
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      (h === 'itch.io' ||
        h.endsWith('.itch.io') ||
        [
          'kenney.nl',
          'www.kenney.nl',
          'fab.com',
          'www.fab.com',
          'assetstore.unity.com',
          'marketplace.unity.com',
          'syntystore.com',
          'www.syntystore.com',
          'humblebundle.com',
          'www.humblebundle.com',
          'cosmos.leartesstudios.com',
          'profantasy.com',
          'www.profantasy.com',
        ].includes(h))
    );
  } catch {
    return false;
  }
}

function versionKey(value: string): string {
  const normalized = value.trim().replace(/^v/i, '');
  if (!/^\d+(?:\.\d+)*$/.test(normalized)) return normalized;
  const parts = normalized.split('.').map((part) => part.replace(/^0+(?=\d)/, ''));
  while (parts.length > 1 && parts.at(-1) === '0') parts.pop();
  return parts.join('.');
}

export default new Hono<ApiBindings>()
  .post('/internal/asset-updates', async (c) => {
    const principal = requirePrincipal(c, ['service']);
    if (principal.service !== 'asset-watch') throw new HttpError(403, 'forbidden');
    const secret = c.get('deps').config.assetWatchToken;
    const given = c.req.header('x-ogm-asset-watch-key');
    if (!secret || !given || !sameSecret(given, secret)) throw new HttpError(403, 'forbidden');
    const bytes = await readBoundedBody(c.req.raw, 2_100_000, 'body_too_large');
    let input: z.infer<typeof Input>;
    try {
      input = Input.parse(JSON.parse(new TextDecoder().decode(bytes)));
    } catch {
      throw new HttpError(400, 'invalid_request');
    }
    if (!safeUrl(input.url)) throw new HttpError(400, 'invalid_url');
    const png = Buffer.from(input.screenshot, 'base64');
    if (png.length < 8 || !png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
      throw new HttpError(400, 'invalid_image');
    const deps = c.get('deps');
    const owner = deps.config.instanceOwnerId;
    if (!owner) throw new HttpError(503, 'owner_unavailable');
    const key = createHash('sha256')
      .update(JSON.stringify([input.packId, versionKey(input.newVersion)]))
      .digest('hex');
    const id = `n_${key.slice(0, 8)}-${key.slice(8, 12)}-${key.slice(12, 16)}-${key.slice(16, 20)}-${key.slice(20, 32)}`;
    if (deps.sqlite.prepare('SELECT 1 FROM notifications WHERE id = ?').get(id)) return c.json({ id }, 200);
    const image = await deps.blobStore.put(png, 'image/png');
    const notice = insertNotification(
      deps.sqlite,
      {
        userId: owner,
        kind: 'asset.update',
        title: `New version: ${input.title}`.slice(0, 120),
        body: `${input.oldVersion} → ${input.newVersion}`,
        data: { text: input.text, storeUrl: input.url, screenshot: image.hash },
      },
      { id },
    );
    await getNotifyRuntime(deps).deliverStored(notice);
    return c.json({ id }, 201);
  })
  .get('/api/v1/asset-updates/:id/screenshot', async (c) => {
    const user = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    if (!deps.config.instanceOwnerId || user.userId !== deps.config.instanceOwnerId)
      throw new HttpError(403, 'forbidden');
    const row = deps.sqlite
      .prepare("SELECT data_json AS data FROM notifications WHERE id = ? AND user_id = ? AND kind = 'asset.update'")
      .get(c.req.param('id'), user.userId) as { data: string } | undefined;
    if (!row) throw new HttpError(404, 'not_found');
    const hash: unknown = JSON.parse(row.data).screenshot;
    if (typeof hash !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(hash)) throw new HttpError(404, 'not_found');
    const image = await readBlob(deps.blobStore, hash as BlobHash);
    if (!image) throw new HttpError(404, 'not_found');
    return c.body(new Uint8Array(image), 200, {
      'content-type': 'image/png',
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=3600',
    });
  });
