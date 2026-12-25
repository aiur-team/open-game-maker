import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { MANIFEST_FILE } from '@ogm/asset-cdn';
import { buildDir } from '@ogm/games-host/layout';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requireOperator } from '../app/internal-auth.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { FsBaseDocSource } from '../design/base-doc.js';
import { findGameBySlugOrId } from '../games/slug.js';
import { readBundle } from '../promotions/bundle.js';
import { listReleases } from '../releases/release-response.js';

export const prefix = '/internal/operator';

// What `gm promote` (#3321) reads on the studio: each release `gm publish` made, with the CDN manifest its build
// uploaded and HEAD-verified (#3307); everything prod needs to play one of them (#3723); and where it records the
// `promoted` stage of the edit turnaround clock (#3311).

const BundleQuery = z.object({ version: z.string().min(1).max(64) }).strict();
const PromotedBody = z.object({ ticket: z.number().int().positive(), version: z.string().min(1).max(64) }).strict();

function game(c: Context<ApiBindings>) {
  requireOperator(c);
  const row = findGameBySlugOrId(c.get('deps').db, c.req.param('ref') ?? '');
  if (!row) throw new HttpError(404, 'game_not_found');
  return row;
}

/** The verified manifest's sha256: publish writes the build's manifest key only after every object HEAD-checked. */
export function verifiedManifest(gamesRoot: string, gameId: string, buildId: string): string | null {
  try {
    const key = readFileSync(join(buildDir(gamesRoot, gameId, buildId), MANIFEST_FILE), 'utf8').trim();
    return /^[0-9a-f]{64}\.json$/u.test(key) ? key.slice(0, 64) : null;
  } catch {
    return null;
  }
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
