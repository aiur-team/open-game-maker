import { ImportRunClaimRequest, ImportRunReceiptUpdate } from '@ogm/contracts';
import { Hono } from 'hono';

import { requireOperator } from '../app/internal-auth.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { importId } from '../game-imports/params.js';
import { claimImport, importWork, updateImport } from '../game-imports/store.js';

const privateResponse = { 'Cache-Control': 'no-store' };

export const operatorGameImportRoutes = new Hono<ApiBindings>()
  .get('/:id', (c) => {
    requireOperator(c);
    return c.json(importWork(c.get('deps').db, importId(c.req.param('id'))), 200, privateResponse);
  })
  .post('/:id/claim', async (c) => {
    requireOperator(c);
    const id = importId(c.req.param('id'));
    const { revision } = await parseBody(c, ImportRunClaimRequest, 422);
    return c.json(claimImport(c.get('deps').db, id, revision), 200, privateResponse);
  })
  .post('/:id/receipts', async (c) => {
    requireOperator(c);
    const id = importId(c.req.param('id'));
    const update = await parseBody(c, ImportRunReceiptUpdate, 422);
    return c.json(updateImport(c.get('deps').db, id, update), 200, privateResponse);
  });
