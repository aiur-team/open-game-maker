import { POV_IDS, type CatalogTaxonomyOptions, type PovId } from '@ogm/asset-cards';
import { assetDislikesForDecisions } from '@ogm/contracts';
import type { Context } from 'hono';

import type { ApiBindings } from '../app/types.js';
import { authorizedGame } from '../games/authorize.js';
import { CommitUnavailable, HttpCommitClient, type CommitClient } from '../releases/commit-client.js';

export type TaxonomyCommitFor = (deps: ApiBindings['Variables']['deps']) => CommitClient;

/** Apply the same authorization, scope and facets to tree counts and leaf pages. */
export async function taxonomyOptions(
  c: Context<ApiBindings>,
  commitFor?: TaxonomyCommitFor,
): Promise<{ scope: 'allowed' | 'all'; gameSlug: string | null; options: CatalogTaxonomyOptions } | Response> {
  const game = authorizedGame(c, 'game.edit');
  const scope = c.req.query('scope') ?? 'allowed';
  const view = c.req.query('view');
  const camera = c.req.query('camera');
  const license = c.req.query('license');
  const state = c.req.query('state');
  if (scope !== 'allowed' && scope !== 'all') return c.json({ error: 'invalid_scope' }, 400);
  if (view !== undefined && view !== 'iso' && view !== 'topdown' && view !== 'side')
    return c.json({ error: 'invalid_view' }, 400);
  if (camera !== undefined && !POV_IDS.includes(camera as PovId)) return c.json({ error: 'invalid_camera' }, 400);
  if (license !== undefined && (license.length === 0 || license.length > 200))
    return c.json({ error: 'invalid_license' }, 400);
  if (state !== undefined && state !== 'allowed' && state !== 'not-yet' && state !== 'disliked')
    return c.json({ error: 'invalid_state' }, 400);
  const options: CatalogTaxonomyOptions = { view, camera, license, state, all: scope === 'all' };
  if (scope === 'allowed' || state !== undefined) {
    const deps = c.get('deps');
    const client =
      commitFor?.(deps) ?? new HttpCommitClient(deps.config.commitInternalUrl, deps.config.commitServiceToken);
    const result = await client
      .execute({
        kind: 'update_asset_allowlist',
        gameId: game.id,
        additions: [],
        removals: [],
        includePackRules: true,
        ...(state !== undefined ? { includeDecisions: true, includeDislikes: true } : {}),
      })
      .catch((error: unknown) => {
        if (error instanceof CommitUnavailable) return null;
        throw error;
      });
    if (!result) return c.json({ error: 'commit_unavailable' }, 502);
    if (!result.ok || !result.allowlist) return c.json({ error: 'allowlist_unavailable' }, 502);
    if (state !== undefined && !result.decisions) return c.json({ error: 'decisions_unavailable' }, 502);
    options.allowedIds = result.allowlist.assets.map((entry) => entry.id);
    options.allowedPacks = result.packRules?.packs.map((entry) => entry.id) ?? [];
    options.excludedIds = result.packRules?.excluded ?? [];
    if (result.decisions)
      options.dislikedIds = assetDislikesForDecisions(result.dislikes ?? [], result.decisions).map((entry) => entry.id);
  }
  return { scope, gameSlug: game.slug, options };
}
