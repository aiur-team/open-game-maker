import { extname } from 'node:path';
import { and, desc, eq, or } from 'drizzle-orm';
import { Hono } from 'hono';

import { fallbackEditorPalette, packOf } from '@ogm/asset-cards';
import { readPublishedCards } from '@ogm/asset-cards/id-lookup';
import { loadEnv } from '@ogm/config';
import { AgreedScope, type AssetsLock } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { libraryOriginal, requireOriginal } from '../asset-originals/policy.js';
import { thumbnailUrl } from '../catalog/routes.js';
import { getChatRow, listCommands } from '../build-chat/store.js';
import { authorizedGame } from '../games/authorize.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { listEditorPreviews } from '../previews/store.js';
import { atStoredCommit, noSuchCommit } from '../releases/repository-commit.js';
import { readGameLock, readSceneryFile, readScenerySource } from './source.js';
import { scopePaletteItems } from './scope-palette.js';
import { selectStageMedia } from './stage.js';
import { latestSceneryEdit } from './edit-time.js';
import { sceneCheckout } from '../scenes/identity.js';

export const prefix = '/api/v1';

/**
 * What the library says today of a file in a game's lock. The lock is a file its makers can edit, so it alone never
 * makes a library asset free to pass on. A library file that the named asset does not have, or whose asset the library
 * does not know, is closed: it could be any file of the pack.
 */
async function lockedOriginal(
  assetsRoot: string | undefined,
  { id, rights, source }: AssetsLock['assets'][number],
  path: string,
) {
  const index = assetsRoot ? await readPublishedCards(assetsRoot, { ids: [id] }) : undefined;
  const card = index?.cards.find((candidate) => candidate.id === id);
  if (source === 'library' && !card?.source?.files.some((file) => file.path === path))
    return { redistribution: undefined, statuses: ['quarantined'] };
  if (!card) return { redistribution: id.startsWith('t3:') ? rights.redistribution : undefined };
  const library = libraryOriginal(card, index!.collections);
  return rights.redistribution === 'free' ? library : { ...library, redistribution: rights.redistribution };
}

export function sceneryRoutes(assetsRoot?: string): Hono<ApiBindings> {
  function checkout(c: Parameters<typeof requirePrincipal>[0]) {
    const deps = c.get('deps');
    const gameId = c.req.param('gameId');
    if (!gameId) throw new HttpError(400, 'invalid_request');
    const game = authorizedGame(c, 'game.edit');
    const target = sceneCheckout(deps.db, game);
    if (!target) throw new HttpError(404, 'scenery_source_unavailable');
    return { game, ...target };
  }
  async function source(
    c: Parameters<typeof requirePrincipal>[0],
    includeUpdatedAt = true,
    branchName?: string,
    buildId?: string,
  ) {
    const target = checkout(c);
    const read = (ref?: string) => readScenerySource(target.checkout, target.path, includeUpdatedAt, ref);
    if (buildId) {
      const build = c
        .get('deps')
        .db.select({ gitSha: schema.builds.gitSha })
        .from(schema.builds)
        .where(and(eq(schema.builds.id, buildId), eq(schema.builds.gameId, target.game.id)))
        .get();
      const preview =
        !build && /^preview-[0-9a-f-]{36}$/u.test(buildId)
          ? (await listEditorPreviews(c.get('deps'), target.game.id)).find((item) => item.buildId === buildId)
          : undefined;
      const gitSha = build?.gitSha ?? preview?.sha;
      if (!gitSha) throw new HttpError(404, 'scenery_source_unavailable');
      try {
        return await atStoredCommit(c.get('deps'), target.game, gitSha, read);
      } catch {
        throw new HttpError(404, 'scenery_source_unavailable');
      }
    }
    const selected = branchName ?? c.req.query('branch') ?? 'main';
    const branch =
      selected === 'main'
        ? undefined
        : c
            .get('deps')
            .db.select()
            .from(schema.branches)
            .where(
              and(
                eq(schema.branches.gameId, target.game.id),
                or(eq(schema.branches.id, selected), eq(schema.branches.name, selected)),
              ),
            )
            .get();
    if (selected !== 'main' && !branch) throw new HttpError(404, 'scenery_source_unavailable');
    try {
      return await read(branch?.name === 'main' ? undefined : branch?.gitRef).catch((error: unknown) => {
        if (branch?.forkGitSha && noSuchCommit(error))
          return atStoredCommit(c.get('deps'), target.game, branch.forkGitSha, read);
        throw error;
      });
    } catch {
      throw new HttpError(404, 'scenery_source_unavailable');
    }
  }
  return new Hono<ApiBindings>()
    .get('/games/:gameId/editor/stage', async (c) => {
      const game = authorizedGame(c, 'game.edit');
      const deps = c.get('deps');
      const branch = c.req.query('branch') ?? 'main';
      if (!branch || branch.length > 200) throw new HttpError(400, 'invalid_request');
      const jobs = deps.db
        .select({ id: schema.jobs.id })
        .from(schema.jobs)
        .where(and(eq(schema.jobs.gameId, game.id), eq(schema.jobs.branchId, branch)))
        .all();
      const commands = jobs.flatMap(({ id }) => listCommands(deps.sqlite, id));
      const reviews = deps.db
        .select({
          jobId: schema.commandReviews.jobId,
          commandId: schema.commandReviews.commandId,
          at: schema.commandReviews.at,
        })
        .from(schema.commandReviews)
        .where(eq(schema.commandReviews.gameId, game.id))
        .orderBy(desc(schema.commandReviews.at))
        .all();
      const reviewTimes = new Map<string, string>();
      for (const review of reviews) {
        if (!review.jobId) continue;
        const key = `${review.jobId}\0${review.commandId}`;
        if (!reviewTimes.has(key)) reviewTimes.set(key, review.at);
      }
      const row = selectStageMedia(commands, (id) => getChatRow(deps.sqlite, id), reviewTimes);
      c.header('Cache-Control', 'private, no-store');
      if (!row || !row.mediaHash) return c.json({ stage: null });
      return c.json({
        stage: {
          kind: row.kind,
          at: row.at,
          url: `/blobs/sha256/${row.mediaHash.slice(7)}`,
          ...(row.posterHash ? { poster: `/blobs/sha256/${row.posterHash.slice(7)}` } : {}),
        },
      });
    })
    .get('/games/:gameId/editor/fallback', async (c) => {
      const game = authorizedGame(c, 'game.edit');
      const deps = c.get('deps');
      const daemon = daemonRowForGame(deps.db, game.id);
      let assets: AssetsLock['assets'] = [];
      if (daemon && game.githubPath != null) {
        try {
          assets = (await readGameLock(daemon.checkoutPath, game.githubPath)).lock.assets;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new HttpError(404, 'editor_assets_unavailable');
        }
      }
      const ids = assets.map((entry) => entry.id);
      const packs = new Set(ids.map(packOf).filter((pack) => pack !== undefined));
      const index =
        assetsRoot && ids.length > 0
          ? await readPublishedCards(assetsRoot, { ids, collectionPacks: [...packs] })
          : undefined;
      const thumbnails = new Map<string, string>();
      await Promise.all(
        Object.values(index?.collections ?? {}).map(async (card) => {
          const pack = packOf(card.id);
          if (!pack || !packs.has(pack)) return;
          const url = await thumbnailUrl(deps.blobStore, card);
          if (url) thumbnails.set(pack, url);
        }),
      );
      const palette = fallbackEditorPalette(ids, index?.cards ?? [], (card) => thumbnails.get(packOf(card.id) ?? ''));
      const locked = new Map(assets.map((asset) => [asset.id, asset]));
      palette.palette.items = palette.palette.items.map((item) => {
        const thumbnail = item.thumbnail ?? thumbnails.get(packOf(item.prefab) ?? '');
        const generated = item.aiGenerated || locked.get(item.prefab)?.meta?.generation?.method === 'ai';
        const madeByGameMaker = item.madeByGameMaker || locked.get(item.prefab)?.meta?.generated?.made_by === 'ogm';
        return {
          ...item,
          ...(thumbnail ? { thumbnail } : {}),
          ...(generated ? { aiGenerated: true } : {}),
          ...(madeByGameMaker ? { madeByGameMaker: true } : {}),
        };
      });
      const scopeRow = deps.db
        .select()
        .from(schema.scopeSessions)
        .where(and(eq(schema.scopeSessions.gameId, game.id), eq(schema.scopeSessions.status, 'agreed')))
        .orderBy(desc(schema.scopeSessions.createdAt))
        .get();
      if (scopeRow?.scope) {
        let data: unknown;
        try {
          data = JSON.parse(scopeRow.scope);
        } catch {
          data = undefined;
        }
        const scope = AgreedScope.safeParse(data);
        if (scope.success) {
          const items = scopePaletteItems(scope.data);
          const labels = {
            characters: 'Characters',
            scenery: 'Scenery',
            props: 'Props',
            audio: 'Audio',
          } as const;
          for (const item of items) {
            const category = item.category as keyof typeof labels;
            if (!palette.palette.categories.some((entry) => entry.id === category))
              palette.palette.categories.push({
                id: category,
                label: labels[category],
                kind: 'items',
              });
            palette.palette.items.push(item);
          }
        }
      }
      c.header('Cache-Control', 'private, no-store');
      return c.json(palette);
    })
    .get('/games/:gameId/scenery/source', async (c) => {
      const buildId = c.req.query('build');
      const bundle = await source(c, true, undefined, buildId);
      const deps = c.get('deps');
      const gameId = c.req.param('gameId');
      const selected = c.req.query('branch') ?? 'main';
      const branch = deps.db
        .select({ id: schema.branches.id })
        .from(schema.branches)
        .where(
          and(
            eq(schema.branches.gameId, gameId),
            or(eq(schema.branches.name, selected), eq(schema.branches.id, selected)),
          ),
        )
        .get();
      const lastEdit =
        branch &&
        latestSceneryEdit(
          deps.db
            .select({
              at: schema.designTransactions.createdAt,
              patches: schema.designTransactions.patchesJson,
              inverse: schema.designTransactions.inverseJson,
            })
            .from(schema.designTransactions)
            .where(and(eq(schema.designTransactions.gameId, gameId), eq(schema.designTransactions.branchId, branch.id)))
            .orderBy(desc(schema.designTransactions.rev))
            .all(),
        );
      const mainFileTime = selected === 'main' ? bundle.updatedAt : undefined;
      const updatedAt = buildId
        ? undefined
        : lastEdit && (!mainFileTime || Date.parse(lastEdit) > Date.parse(mainFileTime))
          ? lastEdit
          : mainFileTime;
      const assets = bundle.lock.assets.map((entry, index) => ({
        id: entry.id,
        path: entry.path,
        sha256: entry.sha256,
        url: `${prefix}/games/${encodeURIComponent(c.req.param('gameId'))}/scenery/assets/${index}${buildId ? `~build.${Buffer.from(buildId).toString('base64url')}` : selected === 'main' ? '' : `~${Buffer.from(selected).toString('base64url')}`}/${entry.sha256}/${entry.path.split('/').map(encodeURIComponent).join('/')}`,
      }));
      c.header('Cache-Control', 'private, no-store');
      return c.json({
        scene: bundle.scene,
        assets,
        ...(updatedAt ? { updatedAt } : {}),
      });
    })
    .get('/games/:gameId/scenery/assets/:index/:hash/*', async (c) => {
      const index = c.req.param('index');
      const match = /^(\d+)(?:~(?:(build)\.)?([A-Za-z0-9_-]+))?$/u.exec(index);
      if (!match) throw new HttpError(404, 'scenery_asset_unavailable');
      const selection = match[3] ? Buffer.from(match[3], 'base64url').toString('utf8') : undefined;
      let bundle: { root: string; lock: AssetsLock; commit?: string };
      if (match[3]) {
        bundle = await source(c, false, match[2] ? undefined : selection, match[2] ? selection : undefined);
      } else {
        const target = checkout(c);
        try {
          bundle = await readGameLock(target.checkout, target.path);
        } catch {
          throw new HttpError(404, 'scenery_source_unavailable');
        }
      }
      const entry = bundle.lock.assets[Number(match[1])];
      const marker = `/scenery/assets/${index}/${c.req.param('hash')}/`;
      const rest = new URL(c.req.url).pathname.split(marker)[1];
      let path: string | undefined;
      try {
        path = rest?.split('/').map(decodeURIComponent).join('/');
      } catch {
        throw new HttpError(404, 'scenery_asset_unavailable');
      }
      if (!entry || entry.sha256 !== c.req.param('hash') || !path)
        throw new HttpError(404, 'scenery_asset_unavailable');
      requireOriginal(c, await lockedOriginal(assetsRoot, entry, path), true);
      try {
        const bytes = await readSceneryFile({
          root: bundle.root,
          lock: bundle.lock,
          assetId: entry.id,
          path,
          assetsRoot,
          blobStore: c.get('deps').blobStore,
          commit: bundle.commit,
        });
        const mime: Record<string, string> = {
          '.glb': 'model/gltf-binary',
          '.gltf': 'model/gltf+json',
          '.bin': 'application/octet-stream',
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.webp': 'image/webp',
        };
        c.header('Cache-Control', 'private, no-store');
        c.header('X-Content-Type-Options', 'nosniff');
        return c.body(new Uint8Array(bytes), 200, {
          'Content-Type': mime[extname(path).toLowerCase()] ?? 'application/octet-stream',
        });
      } catch {
        throw new HttpError(404, 'scenery_asset_unavailable');
      }
    });
}

const env = loadEnv('api', {
  OGM_ASSETS_ROOT: { kind: 'path', required: false },
});
export default sceneryRoutes(env.OGM_ASSETS_ROOT);
