import { ImportIdempotencyKey, ImportRequest } from '@ogm/contracts';
import { Hono } from 'hono';
import { z } from 'zod';

import type { ApiBindings } from '../app/types.js';
import { parseBody, parseValue } from '../app/validate.js';
import { importId } from '../game-imports/params.js';
import { admitImport, cancelImport, importWork } from '../game-imports/store.js';
import { admin } from './authorization.js';

const idempotencyHeader = z.object({ 'Idempotency-Key': ImportIdempotencyKey });
const cancelBody = z.strictObject({});
const privateResponse = { 'Cache-Control': 'no-store' };

export const gameImportRoutes = new Hono<ApiBindings>()
  .post('/', async (c) => {
    const { userId } = admin(c, 'admin.game_import.manage');
    const key = parseValue(idempotencyHeader, { 'Idempotency-Key': c.req.header('Idempotency-Key') }, 422);
    const body = await parseBody(c, ImportRequest, 422);
    return c.json(admitImport(c.get('deps').db, userId, key['Idempotency-Key'], body), 202, privateResponse);
  })
  .get('/:id', (c) => {
    admin(c, 'admin.game_import.manage');
    const { run } = importWork(c.get('deps').db, importId(c.req.param('id')));
    return c.json(run, 200, privateResponse);
  })
  .post('/:id/cancel', async (c) => {
    admin(c, 'admin.game_import.manage');
    const id = importId(c.req.param('id'));
    if (c.req.raw.body) await parseBody(c, cancelBody, 422);
    return c.json(cancelImport(c.get('deps').db, id), 200, privateResponse);
  });
