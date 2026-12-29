import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { admin } from '../admin/authorization.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { ORIGINALS_SETTINGS, originalsSetting, setOriginalsSetting } from './policy.js';

// The instance-wide setting for original asset files. Only an instance admin reads or changes it.
export const prefix = '/api/v1/admin/assets';

const PatchBody = z.object({ originals: z.enum(ORIGINALS_SETTINGS) }).strict();

const answer = (c: Context<ApiBindings>) => c.json({ originals: originalsSetting(c.get('deps').db) });

export default new Hono<ApiBindings>()
  .get('/', (c) => {
    admin(c, 'admin.settings.set');
    return answer(c);
  })
  .patch('/', async (c) => {
    const { userId } = admin(c, 'admin.settings.set');
    const { originals } = await parseBody(c, PatchBody);
    const deps = c.get('deps');
    setOriginalsSetting(deps.db, originals);
    deps.log({ event: 'asset_originals_set', userId, originals });
    return answer(c);
  });
