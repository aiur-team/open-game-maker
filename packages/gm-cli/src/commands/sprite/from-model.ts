import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { collectionParts, librarySources, rightsForCard } from '@ogm/asset-cards/lock-entry';
import { buildPackIndex, cardById, type CardIndex, type ResolvedCard } from '@ogm/asset-cards';

import { gameIdOf, scanGames } from '../../assets-export/plan.js';
import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { repoVisibility, requireAssetsRoot } from '../../context.js';
import { overlayFolder } from '../../outbox.js';
import { pythonEnv } from '../../python-env.js';
import { intersectLockRights } from '../../rules.js';
import { catalogRoot } from '../../skills/catalog.js';
import { derivativeSourceIds, invalidateDerivatives } from '../../sprite/invalidate.js';
import { inspectModel } from '../../sprite/model.js';
import { withSpriteLock } from '../../sprite/lock.js';
import { readLock, writeLock, writeGeneratedText } from '../../lock.js';
import { renderGameCredits } from '../../credits.js';
import { rejectSymlinkDirectories } from '../capture/shell.js';

const exec = promisify(execFile);
const help = 'gm help sprite from-model';
const shellArg = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

async function invalidate(gameDir: string, id: string, current: unknown): Promise<void> {
  // Validate the declaration before removing any generated files.
  renderGameCredits(gameDir, { assets: [] });
  const removed = await invalidateDerivatives(join(gameDir, 'assets/sprites'), id, current);
  if (!removed.length) return;
  const lock = await readLock(gameDir);
  if (!lock) return;
  const paths = new Set(removed.map((path) => relative(gameDir, path).replaceAll('\\', '/')));
  lock.assets = lock.assets.filter((entry) => !paths.has(entry.path));
  await writeGeneratedText(join(gameDir, 'CREDITS.md'), renderGameCredits(gameDir, lock));
  await writeLock(gameDir, lock);
}

async function refreshRecorded(gameDir: string, root: string, ids: string[], index: CardIndex): Promise<void> {
  const visibility = await repoVisibility(gameDir);
  for (const id of ids) {
    const previous = cardById(root, index, id);
    const collection = previous?.collection ? cardById(root, index, previous.collection) : undefined;
    const allowed =
      previous &&
      collection &&
      previous.status !== 'quarantined' &&
      previous.status !== 'rejected' &&
      previous.resolved.rights.uses.includes('in-game') &&
      previous.resolved.rights.redistribution !== 'none' &&
      (visibility !== 'public' || previous.resolved.rights.audience === 'public');
    const current = allowed ? rightsForCard(previous, { [collection.id]: collection }) : null;
    await invalidate(gameDir, id, current);
  }
}

export const command: GmCommand = {
  name: 'sprite from-model',
  summary: 'render a local model into finished directional sprite sheets',
  usage:
    '<asset-id> [--dirs 8] [--anim idle,walk] [--animation-source <asset-id>] [--preset <path>] [--height-px <n>] [--fit-model] [--game <slug>]',
  flags: {
    dirs: { type: 'number', default: 8, help: 'direction count: 1, 2, 4 or 8' },
    anim: { type: 'string', default: 'idle', help: 'comma-separated animation names' },
    'animation-source': { type: 'string', multiple: true, help: 'asset cards containing compatible animation clips' },
    preset: { type: 'string', help: 'finish C preset JSON (default: reviewed C4)' },
    game: { type: 'string', help: 'game id, under --games-dir or current game directory' },
    'games-dir': { type: 'string', help: 'directory containing game repositories' },
    python: { type: 'string', help: 'Python with Pillow, NumPy, SciPy and scikit-image (default: gm py environment)' },
    frames: { type: 'number', default: 15, help: 'sample count per animation' },
    'height-px': {
      type: 'number',
      help: "hero height in pixels (default: the game's gm.lock.json pixel.hero_px, else 43)",
    },
    'fit-model': {
      type: 'boolean',
      default: false,
      help: "fit the model to its own height instead of the pack's ref_height (recorded)",
    },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1) throw new UsageError('provide one model asset card id', help);
    const dirs = flags.dirs as number;
    const frames = flags.frames as number;
    const badPx = (value: unknown): boolean =>
      typeof value !== 'number' || !Number.isFinite(value) || value < 1 || value > 512;
    let heightPx = flags['height-px'] as number | undefined;
    if (
      ![1, 2, 4, 8].includes(dirs) ||
      !Number.isSafeInteger(frames) ||
      frames < 1 ||
      frames > 60 ||
      (heightPx !== undefined && badPx(heightPx))
    )
      throw new UsageError('directions must be 1, 2, 4 or 8, frames 1 to 60 and height-px 1 to 512', help);
    const animations = String(flags.anim).split(',');
    if (!animations.length || animations.some((name) => !/^[a-zA-Z0-9_-]+$/.test(name)))
      throw new UsageError('animation names must contain only letters, digits, underscores or hyphens', help);
    if (new Set(animations).size !== animations.length) throw new UsageError('duplicate animations', help);
    let gameDir = overlayFolder(ctx.cwd) ?? ctx.cwd;
    if (typeof flags['games-dir'] === 'string') {
      if (typeof flags.game !== 'string') throw new UsageError('--games-dir requires --game', help);
      const games = await scanGames(resolve(ctx.cwd, flags['games-dir']));
      const game = games.find((item) => item.id === flags.game);
      if (!game) throw new UsageError(`unknown game ${flags.game}`, help);
      gameDir = game.dir;
    } else if (typeof flags.game === 'string' && (await gameIdOf(gameDir)) !== flags.game) {
      throw new UsageError('--game does not match the current game', 'pass --games-dir or run inside the game');
    }
    // Validate the game before creating a lock directory.
    await readFile(join(gameDir, 'gm.manifest.json'));
    return withSpriteLock(gameDir, async (signal) => {
      const lockData = JSON.parse(await readFile(join(gameDir, 'gm.lock.json'), 'utf8')) as {
        pov?: string;
        pixel?: { hero_px?: unknown };
      };
      if (lockData.pov !== 'iso') throw new UsageError('this renderer requires a game with an isometric view', help);
      if (heightPx === undefined && lockData.pixel?.hero_px !== undefined) {
        if (badPx(lockData.pixel.hero_px)) throw new UsageError('gm.lock.json pixel.hero_px must be 1 to 512', help);
        heightPx = lockData.pixel.hero_px as number;
      }
      heightPx ??= 43;
      const visibility = await repoVisibility(gameDir);
      const root = requireAssetsRoot(ctx);
      const previousIds = await derivativeSourceIds(join(gameDir, 'assets/sprites'));
      const requestedIds = [args[0]!, ...((flags['animation-source'] as string[] | undefined) ?? [])];
      let packs: string[];
      try {
        packs = [...new Set([...previousIds, ...requestedIds].map((id) => collectionParts(id).slug))];
      } catch {
        throw new UsageError('asset IDs must name versioned collections', help);
      }
      const index = await buildPackIndex(root, packs);
      // Check all recorded sources, including animation libraries omitted from this request.
      await refreshRecorded(gameDir, root, previousIds, index);
      const cards: ResolvedCard[] = [];
      const collections: Record<string, ResolvedCard> = {};
      const sources: string[][] = [];
      const hashes: Record<string, string> = {};
      const sourceRights: Record<string, unknown> = {};
      const sourceGeneration: Record<string, string | null> = {};
      let rigged = false;
      for (const id of requestedIds) {
        const card = cardById(root, index, id);
        if (
          !card ||
          card.card_type !== 'asset' ||
          card.kind !== (cards.length === 0 ? 'model' : 'anim') ||
          !card.collection
        ) {
          await invalidate(gameDir, id, null);
          throw new UsageError(`unknown model card ${id}`, help);
        }
        const collection = cardById(root, index, card.collection);
        if (!collection) {
          await invalidate(gameDir, id, null);
          throw new UsageError(`missing collection for ${id}`, help);
        }
        collections[collection.id] = collection;
        const allowed =
          card.status !== 'quarantined' &&
          card.status !== 'rejected' &&
          card.resolved.rights.uses.includes('in-game') &&
          card.resolved.rights.redistribution !== 'none' &&
          (visibility !== 'public' || card.resolved.rights.audience === 'public');
        const current = allowed ? rightsForCard(card, collections) : null;
        await invalidate(gameDir, id, current);
        if (!allowed) throw new UsageError(`model ${id} does not permit in-game use`, help);
        sourceRights[id] = current;
        sourceGeneration[id] = card.generation?.method ?? null;
        const resolved = await librarySources(root, card, collection);
        if (resolved.refusal) throw new UsageError(resolved.refusal.detail, help);
        const paths = resolved.files.map((file) => file.absolute);
        for (const file of resolved.files) hashes[file.absolute] = file.sha256;
        try {
          const info = await inspectModel(paths[0]!, root, paths);
          const inspectedHash = createHash('sha256')
            .update(await readFile(paths[0]!))
            .digest('hex');
          if (inspectedHash !== hashes[paths[0]!]) throw new Error('model changed during validation; retry');
          if (cards.length === 0) rigged = info.rigged;
        } catch (error) {
          throw new UsageError(`model ${id} cannot be safely imported: ${(error as Error).message}`, help);
        }
        cards.push(card);
        sources.push(paths);
      }
      // One pixel scale per pack (#2337): the pack's measured ref_height, never a per-model or 1.8 fallback.
      const pack = collections[cards[0]!.collection!]!;
      const refHeight = pack.collection_info?.ref_height;
      const fit = flags['fit-model'] === true;
      if (!fit && refHeight === undefined)
        throw new UsageError(
          `missing pack ref_height: collection card ${pack.id} has no collection_info.ref_height`,
          'a library maintainer measures it (skills/gm-sprite-forge/references/pipeline-commands.md, "Pixel-scale contract"); for a one-off comparison pass --fit-model, which breaks one scale per pack',
        );
      const scriptDir = join(catalogRoot(ctx.cwd, ctx.skillsDir), 'gm-sprite-forge');
      const preset =
        typeof flags.preset === 'string' && flags.preset !== 'finishC'
          ? resolve(ctx.cwd, flags.preset)
          : join(scriptDir, 'presets/finish-c.json');
      const rights = intersectLockRights(cards.map((card) => rightsForCard(card, collections)));
      if (rights.audience !== 'public' && visibility === 'public')
        throw new UsageError('private assets cannot be written to a public game', help);
      const provenance = {
        source_pack: cards[0]!.collection,
        source_packs: cards.map((card) => card.collection),
        rights,
        source_rights: sourceRights,
      };
      const slug = basename(sources[0]![0]!, '.glb').replace(/[^a-zA-Z0-9_-]/g, '-');
      const unique = createHash('sha256').update(args[0]!).digest('hex').slice(0, 8);
      const dest = join(gameDir, 'assets', 'sprites', `${slug}-${unique}`);
      rejectSymlinkDirectories(dest);
      await mkdir(dest, { recursive: true });
      const isRig = rigged;
      const names = isRig ? animations : ['static'];
      for (const animation of names) {
        const output = join(dest, `${animation}.png`);
        const job = {
          model: sources[0]![0],
          inputs: sources.flat(),
          expected_hashes: hashes,
          rights_check: {
            node: process.execPath,
            script: resolve(dirname(fileURLToPath(import.meta.url)), '../../sprite/check-rights.js'),
          },
          rights_snapshot: {
            assets_root: root,
            game_dir: gameDir,
            source_rights: sourceRights,
            source_generation: sourceGeneration,
          },
          preset,
          output,
          dirs,
          frames,
          height_px: heightPx,
          ref_height: fit ? null : refHeight,
          ref_height_source: fit ? 'fit' : pack.id,
          fit,
          animation: isRig ? animation : null,
          animation_source: sources.slice(1).map((source) => source[0]),
          provenance,
          license: cards[0]!.resolved.license,
          source_licenses: cards.map((card) => card.resolved.license),
          ai_generated: cards.some((card) => card.generation?.method === 'ai'),
        };
        const jobFile = join(dest, `.job-${randomUUID()}.json`);
        try {
          await writeFile(jobFile, JSON.stringify(job), { flag: 'wx', mode: 0o600 });
          const python =
            typeof flags.python === 'string' ? flags.python : join(pythonEnv(ctx, undefined), 'bin/python');
          const result = await exec(python, [join(scriptDir, 'scripts/from_model.py'), jobFile], {
            env: ctx.env,
            signal,
            maxBuffer: 1024 * 1024,
          });
          ctx.out(
            `Register for game builds: cd ${shellArg(gameDir)} && gm assets register ${shellArg(relative(gameDir, output))} --made-by-agent ${cards.map((card) => `--from ${shellArg(card.id)}`).join(' ')} --game ${shellArg(await gameIdOf(gameDir))}`,
          );
          ctx.out(`${result.stdout.trim()} ${output}`);
        } catch (error) {
          const detail = error as Error & { stderr?: string };
          const currentIds = await derivativeSourceIds(join(gameDir, 'assets/sprites'));
          const currentPacks = [...new Set(currentIds.map((id) => collectionParts(id).slug))];
          await refreshRecorded(gameDir, root, currentIds, await buildPackIndex(root, currentPacks));
          throw new CommandError(`sprite render failed: ${detail.stderr?.trim() || detail.message}`);
        } finally {
          await rm(jobFile, { force: true });
        }
      }
      return EXIT.ok;
    });
  },
};
