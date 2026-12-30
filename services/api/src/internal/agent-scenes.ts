import { and, eq, ne, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { SceneDocSchema, SceneHeadSchema, SceneIdSchema, SceneRevisionSchema } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { InvalidSceneError, SceneBaseUnavailableError } from '@ogm/design-log';

import type { ApiBindings } from '../app/types.js';
import { findGame } from '../games/games.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { sceneGameSlugs } from '../scenes/identity.js';
import { sceneSettings } from '../scenes/settings.js';
import { sharedSceneForAgent } from '../scenes/shared.js';
import { nameless, readScene, seedRefusal, seedScene, writeScene } from '../scenes/store.js';
import type { HookIdentityResolver, TicketAccess } from './bundle.js';

const PushSchema = z.strictObject({
  baseRev: z.number().int().nonnegative(),
  doc: SceneDocSchema,
  label: z.string().max(200).optional(),
});
const SeedSchema = z.strictObject({ head: SceneHeadSchema, log: z.array(SceneRevisionSchema) });

/**
 * `gm scene pull`/`push` for a daemon's own ticket (#1209): agents read and write the same shared scene store the
 * map maker saves Kevin's edits to, always as `agent:<ticket>` from the `cli` source.
 */
export function agentSceneRoutes(opts: { identityForSecret: HookIdentityResolver; ticketAccess?: TicketAccess }) {
  async function target(c: Context<ApiBindings>) {
    const bearer = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '');
    const deps = c.get('deps');
    const identity = bearer ? await opts.identityForSecret(bearer[1]!, deps) : null;
    if (!identity) return { error: c.json({ error: { code: 'unauthenticated' } }, 401) };
    const ticket = c.req.param('identifier') ?? '';
    const scene = SceneIdSchema.safeParse(c.req.param('scene'));
    const job = /^[1-9]\d{0,15}$/.test(ticket)
      ? await deps.registry.ticketJobResolver?.(identity.repo, ticket)
      : undefined;
    if (!scene.success || !job || job.repo.toLowerCase() !== identity.repo.toLowerCase())
      return { error: c.json({ error: { code: 'not_found' } }, 404) };
    const row = deps.db
      .select({ gameId: schema.jobs.gameId })
      .from(schema.jobs)
      .innerJoin(schema.games, eq(schema.games.id, schema.jobs.gameId))
      .where(eq(schema.jobs.id, job.jobId))
      .get();
    if (!row || row.gameId !== job.gameId) return { error: c.json({ error: { code: 'not_found' } }, 404) };
    const game = findGame(deps.db, row.gameId);
    const daemon = daemonRowForGame(deps.db, game.id);
    if (!daemon || daemon.slug !== identity.slug || daemon.repo.toLowerCase() !== identity.repo.toLowerCase())
      return { error: c.json({ error: { code: 'not_found' } }, 404) };
    const ownSlug = (slug: string) =>
      game.slug === slug ||
      !!deps.db
        .select({ slug: schema.gameSlugs.slug })
        .from(schema.gameSlugs)
        .where(and(eq(schema.gameSlugs.gameId, game.id), eq(schema.gameSlugs.slug, slug)))
        .get();
    // The primary game keeps its own slug when another game starts using the same repository daemon.
    const shared =
      !ownSlug(identity.slug) ||
      deps.db
        .select({ id: schema.games.id })
        .from(schema.games)
        .where(
          and(
            ne(schema.games.id, game.id),
            sql`lower(${schema.games.githubOwner} || '/' || ${schema.games.githubRepo}) = ${identity.repo.toLowerCase()}`,
          ),
        )
        .all()
        .some(({ id }) => daemonRowForGame(deps.db, id)?.slug === daemon.slug);
    if (shared) {
      const scoped = await opts.ticketAccess?.(
        c.req.header('x-ogm-preview-token') ?? '',
        c.req.header('x-ogm-workspace') ?? '',
        identity.repo,
        ticket,
        deps,
      );
      if (scoped !== identity.slug) return { error: c.json({ error: { code: 'not_found' } }, 404) };
    }
    const requestedGame = SceneIdSchema.safeParse(c.req.header('x-ogm-scene-game'));
    if (!requestedGame.success || !ownSlug(requestedGame.data))
      return { error: c.json({ error: { code: 'game_mismatch' } }, 403) };
    if (sceneSettings(deps.db, game.id, scene.data).deleted)
      return { error: c.json({ error: { code: 'scene_refused', message: 'the creator deleted this scene' } }, 409) };
    c.header('x-ogm-scene-game', requestedGame.data);
    return { game, scene: scene.data, author: `agent:${ticket}` as const };
  }

  return (
    new Hono<ApiBindings>()
      .get('/jobs/by-ticket/:identifier/scenes/:scene/scoped', async (c) => {
        const found = await target(c);
        if ('error' in found) return found.error;
        const store = await sharedSceneForAgent(c, found.game, found.scene);
        c.header('cache-control', 'no-store');
        if (!store) return c.json({ error: { code: 'not_found' } }, 404);
        return c.json(nameless(store));
      })
      // Version the paths so an older API cannot perform a scoped CLI request.
      .post('/jobs/by-ticket/:identifier/scenes/:scene/scoped/seed', async (c) => {
        const found = await target(c);
        if ('error' in found) return found.error;
        const body = SeedSchema.safeParse(await c.req.json().catch(() => undefined));
        if (!body.success) return c.json({ error: { code: 'invalid_request' } }, 400);
        const game = body.data.head.doc.game;
        const refused = !sceneGameSlugs(c.get('deps').db, found.game).has(game)
          ? 'it is another game or scene'
          : seedRefusal(body.data, { game, scene: found.scene }, { agentOnly: true });
        if (refused)
          return c.json({ error: { code: 'invalid_request', message: `cannot start the scene: ${refused}` } }, 400);
        c.header('cache-control', 'no-store');
        const existing = await sharedSceneForAgent(c, found.game, found.scene);
        return c.json(nameless(existing ?? seedScene(c.get('deps').db, found.game.id, body.data, new Date())));
      })
      .post('/jobs/by-ticket/:identifier/scenes/:scene/scoped', async (c) => {
        const found = await target(c);
        if ('error' in found) return found.error;
        const body = PushSchema.safeParse(await c.req.json().catch(() => undefined));
        if (
          !body.success ||
          body.data.doc.scene !== found.scene ||
          !sceneGameSlugs(c.get('deps').db, found.game).has(body.data.doc.game)
        ) {
          return c.json({ error: { code: 'invalid_request' } }, 400);
        }
        await sharedSceneForAgent(c, found.game, found.scene);
        try {
          const result = writeScene(c.get('deps').db, found.game.id, {
            doc: body.data.doc,
            baseRev: body.data.baseRev,
            author: found.author,
            source: 'cli',
            label: body.data.label ?? '',
            now: new Date(),
          });
          c.header('cache-control', 'no-store');
          if (result.ok) {
            const saved = readScene(c.get('deps').db, found.game.id, found.scene);
            return c.json({
              ...result,
              store:
                saved && result.head.rev > 0
                  ? nameless({ head: result.head, log: saved.log.filter((entry) => entry.rev <= result.head.rev) })
                  : null,
            });
          }
          return c.json(result);
        } catch (error) {
          if (error instanceof InvalidSceneError || error instanceof SceneBaseUnavailableError) {
            return c.json({ error: { code: 'scene_refused', message: error.message } }, 409);
          }
          throw error;
        }
      })
  );
}
