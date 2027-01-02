import { Hono, type Context } from 'hono';
import { authorize } from '@ogm/policy';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { readBoundedBody } from '../app/read-body.js';
import { parseValue } from '../app/validate.js';
import {
  logoBytes,
  logoImageResponse,
  logoOptionsView,
  logoRequestBody,
  maxLogoImageBytes,
  ownedLogoRequest,
  requestLogoOptions,
  settleLogoOptions,
} from '../new-game/logos.js';

export const prefix = '/api/v1/new-game/logos';

function creator(c: Context<ApiBindings>) {
  const principal = requirePrincipal(c, ['user']);
  requireAuthorization(authorize(actorFromPrincipal(principal), 'game.create', {}));
  c.header('Cache-Control', 'private, no-store');
  return principal.userId;
}

export default new Hono<ApiBindings>()
  .post('/', async (c) => {
    const ownerId = creator(c);
    // A bounded read: the body may carry the creator's reference image.
    const body = await readBoundedBody(c.req.raw, maxLogoImageBytes * 1.4, 'logo_request_too_large');
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder().decode(body));
    } catch {
      throw new HttpError(400, 'invalid_json');
    }
    const input = parseValue(logoRequestBody, raw);
    const request = await requestLogoOptions(c.get('deps'), ownerId, input);
    return c.json(logoOptionsView(request), request.status === 'pending' ? 202 : 200);
  })
  .get('/:id', async (c) => {
    const ownerId = creator(c);
    const deps = c.get('deps');
    const request = ownedLogoRequest(deps, [ownerId], c.req.param('id'));
    return c.json(logoOptionsView(await settleLogoOptions(deps, request)));
  })
  .get('/:id/:file', async (c) => {
    const ownerId = creator(c);
    const deps = c.get('deps');
    const file = /^(\d)\.png$/u.exec(c.req.param('file'));
    if (!file) throw new HttpError(404, 'logo_not_found');
    const request = ownedLogoRequest(deps, [ownerId], c.req.param('id'));
    return logoImageResponse(await logoBytes(deps, request, Number(file[1])), c.req.header('if-none-match'));
  });
