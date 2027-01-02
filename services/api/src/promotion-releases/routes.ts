import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requireOperator } from '../app/internal-auth.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { FsBaseDocSource } from '../design/base-doc.js';
import { findGameBySlugOrId } from '../games/slug.js';
import { changeFurtherOwner } from '../operator/further-owner.js';
import { giveGame } from '../operator/give-game.js';
import { readBundle } from '../promotions/bundle.js';
import { verifiedManifest } from '../promotions/manifest.js';
import { promoteNow } from '../promotions/players.js';
import { listReleases } from '../releases/release-response.js';

export const prefix = '/internal/operator';

// What `gm promote` (#3321) reads on the studio: each release `gm publish` made, with the CDN manifest its build
// uploaded and HEAD-verified (#3307); everything prod needs to play one of them (#3723); and where it records the
// `promoted` stage of the edit turnaround clock (#3311). `gm games owner` (#4676) changes the owners here and on prod.

const BundleQuery = z.object({ version: z.string().min(1).max(64) }).strict();
const OwnerBody = z.object({ ownerId: z.string().min(1).max(128) }).strict();
const FurtherOwnerBody = z.object({ userId: z.string().min(1).max(128), owns: z.boolean() }).strict();
const PromotedBody = z.object({ ticket: z.number().int().positive(), version: z.string().min(1).max(64) }).strict();

function game(c: Context<ApiBindings>) {
  requireOperator(c);
  const row = findGameBySlugOrId(c.get('deps').db, c.req.param('ref') ?? '');
  if (!row) throw new HttpError(404, 'game_not_found');
  return row;
}

export default new Hono<ApiBindings>()
  .get('/games/:ref/promotion-releases', (c) => {
    const row = game(c);
    const deps = c.get('deps');
    const releases = listReleases(deps, row.id)
      .reverse()
      .map((release) => ({
        version: release.version,
        buildId: release.buildId,
        publishedAt: release.publishedAt,
        notes: [release.changelog.summary, ...release.changelog.items.map((item) => `- ${item.text}`)]
          .filter(Boolean)
          .join('\n')
          .slice(0, 4000),
        manifestSha: verifiedManifest(deps.config.gamesRoot, row.id, release.buildId),
      }));
    c.header('cache-control', 'no-store');
    return c.json({ gameId: row.id, releases });
  })
  .get('/games/:ref/promotion-bundle', async (c) => {
    const row = game(c);
    const { version } = parseQuery(c, BundleQuery);
    const deps = c.get('deps');
    c.header('cache-control', 'no-store');
    return c.json(await readBundle(deps, new FsBaseDocSource(deps.config.gamesRoot), row, version));
  })
  // The live version, now and by the one worker that promotes: a script that asks can't race with it (#4519).
  .post('/games/:ref/promote', async (c) => {
    const row = game(c);
    const deps = c.get('deps');
    const players = await promoteNow(deps, row.id);
    if (!players) throw new HttpError(409, 'promotion_not_configured');
    return c.json({ gameId: row.id, players });
  })
  .post('/games/:ref/owner', async (c) => {
    const row = game(c);
    const { ownerId } = await parseBody(c, OwnerBody);
    return c.json(await giveGame(c.get('deps'), row.id, ownerId));
  })
  .post('/games/:ref/further-owners', async (c) => {
    const row = game(c);
    const { userId, owns } = await parseBody(c, FurtherOwnerBody);
    return c.json(await changeFurtherOwner(c.get('deps'), row.id, userId, owns));
  })
  .post('/games/:ref/promotions/promoted', async (c) => {
    const row = game(c);
    const body = await parseBody(c, PromotedBody);
    if (!row.githubOwner || !row.githubRepo) throw new HttpError(409, 'game_has_no_repo');
    c.get('deps').events.emit('turnaround.stage', {
      repo: `${row.githubOwner}/${row.githubRepo}`.toLowerCase(),
      ticket: body.ticket,
      stage: 'promoted',
      at: new Date().toISOString(),
      ref: body.version,
    });
    return c.json({ recorded: true });
  });
