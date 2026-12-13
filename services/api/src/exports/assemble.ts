import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import {
  exportCompatSchema,
  exportResponseSchema,
  exportsPath,
  HANDHELD_FIRMWARES,
  handheldGameStampSchema,
  MINI_BUNDLE_MAX_BYTES,
  MINI_PAK_HARD_MAX_BYTES,
  type ExportCompat,
  type ExportRequest,
  type ExportResponse,
  type ExportTarget,
} from '@ogm/contracts';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { stableId } from '../design/store.js';
import { mintClaimToken } from '../devices/pairing.js';
import type { GameRow } from '../games/games.js';
import { createGmRunner, gmBin, type RightsRunner } from '../releases/rights.js';
import {
  checkExportRights,
  fileReceipt,
  miniBundle,
  miniIncompatibility,
  publishedExport,
  type MiniBundle,
  type PublishedExport,
} from './artifact.js';
import {
  discardExportPairing,
  exportDirectory,
  layoutDirectory,
  layoutSourceSchema,
  playerRelease,
  readJson,
  writeRecord,
  type InstalledPlayer,
} from './store.js';

const runGm = createGmRunner(gmBin);
const exportRecordLifetimeMs = 24 * 60 * 60_000;
const cliLayoutSuccess = z.object({ ok: z.literal(true) });
const pendingLayouts = new Map<string, Promise<void>>();
const pendingArchives = new Map<string, Promise<void>>();

function requireMini(target: ExportTarget): void {
  if (target !== 'miyoo-mini') throw new HttpError(501, 'target_not_ready');
}

export async function compat(
  deps: AppDeps,
  game: GameRow,
  target: ExportTarget,
  mayShare: boolean,
  run: RightsRunner = runGm,
): Promise<ExportCompat> {
  requireMini(target);
  const build = publishedExport(deps, game);
  const bundle = await miniBundle(build.root, game.slug);
  const base = { target, buildId: build.buildId, firmwares: [...HANDHELD_FIRMWARES], defaultFirmware: 'spruce' };
  if (!bundle) {
    const reason = await miniIncompatibility(build);
    return exportCompatSchema.parse({
      ...base,
      compatible: false,
      canShare: false,
      checks: [{ key: 'kind', ok: false, reason }],
    });
  }

  const [personal, shareable] = await Promise.all([
    checkExportRights(build, 'personal', run),
    checkExportRights(build, 'shareable', run),
  ]);
  const size = bundle.manifest.sizeBytes;
  const fits = size <= MINI_PAK_HARD_MAX_BYTES;
  return exportCompatSchema.parse({
    ...base,
    compatible: fits && (personal.length === 0 || (mayShare && shareable.length === 0)),
    canShare: mayShare && fits && shareable.length === 0,
    checks: [
      { key: 'kind', ok: true },
      {
        key: 'size',
        ok: fits,
        bytes: size,
        limit: MINI_BUNDLE_MAX_BYTES,
        ...(size > MINI_BUNDLE_MAX_BYTES ? { reason: 'Exceeds the recommended Mini bundle size' } : {}),
      },
      {
        key: 'rights',
        ok: personal.length === 0 && shareable.length === 0,
        modes: {
          personal: { allowed: personal.length === 0, blockers: personal },
          shareable: { allowed: shareable.length === 0, blockers: shareable },
        },
      },
    ],
  });
}

async function checkedLayout(cwd: string, args: string[], run: RightsRunner): Promise<void> {
  try {
    const result = await run({ cwd, args: [...args, '--json'] });
    if (result.code === 0 && cliLayoutSuccess.safeParse(JSON.parse(result.stdout)).success) return;
  } catch {
    // The CLI may be unavailable during a rolling update. No partial result is published.
  }
  throw new HttpError(503, 'export_layout_unavailable');
}

async function completedLayout(root: string, source: { gameId: string; buildId: string }): Promise<boolean> {
  const identity = layoutSourceSchema.safeParse(await readJson(join(root, 'source.json')));
  const stamp = await readJson(join(root, 'sd', 'OGM', '.ogm-sd.json'));
  return (
    identity.success &&
    identity.data.gameId === source.gameId &&
    identity.data.buildId === source.buildId &&
    stamp !== undefined
  );
}

async function ensureLayout(input: {
  root: string;
  game: GameRow;
  build: PublishedExport;
  bundle: MiniBundle;
  player: InstalledPlayer;
  firmware: ExportRequest['firmware'];
  run: RightsRunner;
}): Promise<void> {
  const { root, game, build, bundle, player, firmware, run } = input;
  const source = { gameId: game.id, buildId: build.buildId };
  if (await completedLayout(root, source)) return;

  const running = pendingLayouts.get(root);
  if (running) return running;
  const create = async () => {
    const parent = dirname(root);
    await mkdir(parent, { recursive: true, mode: 0o700 });
    const stage = await mkdtemp(join(parent, '.layout-'));
    try {
      const tree = join(stage, 'sd');
      const args = ['export', 'handheld', '--fw', firmware, '--pak', bundle.path, '--out', tree];
      if (bundle.manifest.kind === 'ogm') {
        const stamp = handheldGameStampSchema.parse({
          v: 1,
          gameId: game.id,
          slug: bundle.manifest.slug,
          title: bundle.manifest.title,
          kind: bundle.manifest.kind,
          buildId: build.buildId,
          ...build.release,
          pakSha256: bundle.sha256,
          pakSizeBytes: bundle.bytes,
          installedAt: build.builtAt,
        });
        const stampPath = join(stage, 'game.json');
        await writeFile(stampPath, `${JSON.stringify(stamp)}\n`, { mode: 0o600 });
        args.push('--player', player.directory, '--stamp', stampPath);
      }
      await checkedLayout(stage, args, run);
      await checkedLayout(stage, ['export', 'handheld', 'validate', '--fw', firmware, tree], run);
      await rm(join(stage, 'game.json'), { force: true });
      await writeFile(join(stage, 'source.json'), `${JSON.stringify(source)}\n`, { flush: true });
      try {
        await rename(stage, root);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'EEXIST' && code !== 'ENOTEMPTY') throw error;
        if (!(await completedLayout(root, source))) throw new HttpError(503, 'export_layout_unavailable');
      }
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  };
  const pending = create();
  pendingLayouts.set(root, pending);
  try {
    await pending;
  } finally {
    pendingLayouts.delete(root);
  }
}

async function archivePresent(path: string): Promise<boolean> {
  try {
    const info = await lstat(path);
    return info.isFile() && info.size > 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function shareableArchive(layout: string, firmware: ExportRequest['firmware'], run: RightsRunner) {
  const archive = join(layout, 'shareable.zip');
  if (await archivePresent(archive)) return { archive, reused: true };
  const running = pendingArchives.get(archive);
  if (running) {
    await running;
    return { archive, reused: true };
  }
  const pending = checkedLayout(
    layout,
    ['export', 'handheld', '--fw', firmware, '--from-layout', join(layout, 'sd'), '--zip', archive],
    run,
  );
  pendingArchives.set(archive, pending);
  try {
    await pending;
    return { archive, reused: false };
  } catch (error) {
    // Another instance may have published the same verified immutable archive first.
    if (await archivePresent(archive)) return { archive, reused: true };
    throw error;
  } finally {
    pendingArchives.delete(archive);
  }
}

async function personalArchive(input: {
  deps: AppDeps;
  gameId: string;
  userId: string;
  exportId: string;
  layout: string;
  firmware: ExportRequest['firmware'];
  run: RightsRunner;
  now: Date;
}): Promise<{ archive: string; reused: false }> {
  const { deps, gameId, userId, exportId, layout, firmware, run, now } = input;
  const root = exportDirectory(deps.config.gamesRoot, exportId);
  const parent = dirname(root);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(join(parent, '.personal-'));
  try {
    await writeFile(join(stage, 'source.json'), `${JSON.stringify({ exportId, userId })}\n`, {
      mode: 0o600,
      flush: true,
    });
    const { pairJson } = mintClaimToken(deps, { userId, gameIds: [gameId], exportId, ttlDays: 30 }, now.getTime());
    const pairing = join(stage, 'pending-pair.json');
    await writeFile(pairing, `${JSON.stringify(pairJson)}\n`, { flag: 'wx', mode: 0o600 });
    await checkedLayout(
      stage,
      [
        'export',
        'handheld',
        '--fw',
        firmware,
        '--from-layout',
        join(layout, 'sd'),
        '--pair',
        pairing,
        '--out',
        join(stage, 'sd'),
        '--zip',
        join(stage, 'personal.zip'),
      ],
      run,
    );
    await rm(pairing);
    await rename(stage, root);
    return { archive: join(root, 'personal.zip'), reused: false };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export async function assemble(
  deps: AppDeps,
  game: GameRow,
  userId: string,
  request: ExportRequest,
  run: RightsRunner = runGm,
  now = new Date(),
): Promise<ExportResponse> {
  const { target, firmware, mode, expectedBuildId } = request;
  requireMini(target);
  const build = publishedExport(deps, game);
  if (expectedBuildId !== undefined && build.buildId !== expectedBuildId) {
    throw new HttpError(409, 'export_build_changed');
  }
  const bundle = await miniBundle(build.root, game.slug);
  if (!bundle) throw new HttpError(422, 'not_portable', 'No verified Mini package', { reason: 'no_mini_pak' });
  const blockers = await checkExportRights(build, mode, run);
  if (blockers.length)
    throw new HttpError(409, 'export_blocked', 'The game cannot be exported in this mode', { blockers });
  const receipt = await fileReceipt(bundle.path);
  if (receipt.bytes !== bundle.bytes || receipt.sha256 !== bundle.sha256) {
    throw new HttpError(422, 'not_portable', 'Mini package verification failed', { reason: 'invalid_mini_pak' });
  }

  const gamesRoot = deps.config.gamesRoot;
  const player = await playerRelease(gamesRoot);
  if (!player) throw new HttpError(503, 'player_unavailable');
  const layoutKey = createHash('sha256')
    .update(
      JSON.stringify([
        game.id,
        build.buildId,
        build.release?.releaseId,
        bundle.sha256,
        player.release.version,
        player.release.sha256,
        firmware,
      ]),
    )
    .digest('hex');
  const layout = layoutDirectory(gamesRoot, layoutKey);
  await ensureLayout({ root: layout, game, build, bundle, player, firmware, run });

  const exportId = stableId('exp', now);
  const includesPairing = mode === 'personal';
  let personalFilesReady = false;
  try {
    const prepared = includesPairing
      ? await personalArchive({ deps, gameId: game.id, userId, exportId, layout, firmware, run, now })
      : await shareableArchive(layout, firmware, run);
    personalFilesReady = includesPairing;
    const { sha256, bytes } = await fileReceipt(prepared.archive);
    const displayVersion = (build.release?.version ?? build.buildId).replace(/[^A-Za-z0-9._+-]/gu, '-');
    const response = exportResponseSchema.parse({
      exportId,
      gameId: game.id,
      buildId: build.buildId,
      ...build.release,
      target,
      mode,
      firmware,
      playerVersion: player.release.version,
      url: `/api/v1${exportsPath(game.id, exportId)}/download`,
      fileName: `${bundle.manifest.slug}-${displayVersion}-${firmware}-${mode}.zip`,
      sha256,
      sizeBytes: bytes,
      includesPairing,
      reused: prepared.reused,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + exportRecordLifetimeMs).toISOString(),
    });
    await writeRecord(gamesRoot, { response, userId, layoutKey });
    return response;
  } catch (error) {
    if (includesPairing) {
      discardExportPairing(deps.db, exportId, userId);
      if (personalFilesReady) await rm(exportDirectory(gamesRoot, exportId), { recursive: true, force: true });
    }
    throw error;
  }
}
