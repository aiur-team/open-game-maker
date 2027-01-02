import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { gameMenusSchema } from '@ogm/contracts';

import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { printJson, servedPublicDir } from '../../context.js';
import { gameMetadataDir, workspaceRoot } from '../../outbox.js';
import { lockedSongs, songFinder } from '../../trailer-songs.js';

function decimalFlag(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  return value.trim() ? Number(value) : Number.NaN;
}

function check(
  ctx: GmContext,
  dir: string,
  menus: import('@ogm/gm-verify').TrailerMenus,
  verify: typeof import('@ogm/gm-verify'),
  findSong: import('@ogm/gm-verify').FindSong,
) {
  let failures: string[];
  try {
    failures = verify.checkTrailer(dir, menus, findSong);
  } catch (error) {
    if (error instanceof verify.FfmpegMissingError)
      throw new UsageError('ffprobe is not installed', 'install ffmpeg, for example: sudo apt-get install ffmpeg');
    throw error;
  }
  if (ctx.json) printJson(ctx, { ok: failures.length === 0, failures });
  else if (failures.length) for (const failure of failures) ctx.err(failure);
  else ctx.out(`${verify.TRAILER_FILE} meets the trailer standard`);
  return failures.length ? EXIT.failed : EXIT.ok;
}

export const command: GmCommand = {
  name: 'trailer',
  summary: 'capture the 16:9 gameplay trailer (or a 9:16 phone cut) with game audio, or check the trailer',
  usage:
    '<game> --script scenarios.json --out directory [--portrait] [--bpm <tempo>] | <game> --check [--dir directory] [--song file]',
  example: 'trailer blobs --script trailer.json --out public/media/',
  flags: {
    script: { type: 'string', help: 'JSON array of named scenarios, durations and timed inputs' },
    out: { type: 'string', help: 'output directory for the trailer and its frame record' },
    portrait: {
      type: 'boolean',
      default: false,
      help: '9:16 phone review cut (trailer-portrait.mp4); keep it out of public/media',
    },
    check: { type: 'boolean', default: false, help: 'check the published trailer instead of capturing one' },
    dir: { type: 'string', help: "media directory to check (default: media in the game's served public folder)" },
    song: { type: 'string', help: 'with --check: the song file, when it is neither locked nor in the game' },
    fps: { type: 'number', default: 30, help: 'output frame rate from 1 to 60' },
    bpm: { type: 'string', help: 'soundtrack tempo used to snap picture cuts to beats' },
    'music-id': { type: 'string', help: 'select a captured soundtrack track by game audio id' },
    'music-start': { type: 'string', help: 'first downbeat in the selected file track, in seconds' },
    gpu: { type: 'boolean', default: false, help: 'use the GPU instead of software rendering' },
  },
  async run(ctx, args, flags) {
    const [name] = args;
    if (args.length !== 1 || !name || !/^[a-z0-9][a-z0-9_-]*$/.test(name))
      throw new UsageError('a game id is required', 'gm trailer <game> --script scenarios.json --out media/');
    const bpm = decimalFlag(flags.bpm);
    const musicId = typeof flags['music-id'] === 'string' ? flags['music-id'] : undefined;
    const musicStart = decimalFlag(flags['music-start']);
    if (
      flags.check === true &&
      (flags.script !== undefined ||
        flags.out !== undefined ||
        flags.portrait === true ||
        bpm !== undefined ||
        musicId !== undefined ||
        musicStart !== undefined)
    )
      throw new UsageError('--check does not capture', 'gm trailer <game> --check --dir public/media/');
    if (flags.check !== true && (flags.dir !== undefined || flags.song !== undefined))
      throw new UsageError('--dir and --song only apply to --check', 'gm trailer <game> --check --dir public/media/');
    const root = workspaceRoot(ctx.cwd);
    const candidate = join(root, 'games', name);
    const game = existsSync(join(candidate, 'gm.manifest.json')) ? candidate : gameMetadataDir(ctx.cwd, root);
    let manifest: { id?: string; menus?: unknown };
    try {
      manifest = JSON.parse(readFileSync(join(game, 'gm.manifest.json'), 'utf8')) as typeof manifest;
    } catch {
      throw new UsageError(`game ${name} was not found`, 'run in the game workspace or its repository');
    }
    if (manifest.id !== name) throw new UsageError(`game ${name} was not found`, 'use the game manifest id');
    const parsedMenus = gameMenusSchema.safeParse(manifest.menus ?? {});
    if (!parsedMenus.success)
      throw new UsageError(
        `invalid menus in gm.manifest.json: ${parsedMenus.error.message}`,
        'list menu CSS selectors in menus.selectors and menu routes in menus.routes',
      );
    const menus = { selectors: parsedMenus.data.selectors ?? [], routes: parsedMenus.data.routes ?? [] };
    const verify = await import('@ogm/gm-verify');
    if (flags.check === true) {
      const dir = typeof flags.dir === 'string' ? resolve(ctx.cwd, flags.dir) : join(servedPublicDir(game), 'media');
      const song = typeof flags.song === 'string' ? resolve(ctx.cwd, flags.song) : undefined;
      if (song !== undefined && !existsSync(song))
        throw new UsageError(`song ${song} was not found`, 'name the complete song file');
      const record = join(dir, 'trailer-landscape.music.json');
      return check(ctx, dir, menus, verify, await songFinder(ctx, game, record, song, verify.sha256Of));
    }
    if (typeof flags.script !== 'string' || typeof flags.out !== 'string')
      throw new UsageError('--script and --out are required', 'gm trailer <game> --script scenarios.json --out media/');
    if (flags.portrait === true && resolve(ctx.cwd, flags.out) === join(game, 'public', 'media'))
      throw new UsageError(
        'the portrait cut is for review, not public/media',
        'gm trailer <game> --script scenarios.json --out review/ --portrait',
      );
    if (typeof flags.fps !== 'number' || !Number.isInteger(flags.fps) || flags.fps < 1 || flags.fps > 60)
      throw new UsageError(
        '--fps must be an integer from 1 to 60',
        'gm trailer <game> --script scenarios.json --out media/',
      );
    let script: ReturnType<typeof verify.trailerScriptSchema.parse>;
    try {
      script = verify.trailerScriptSchema.parse(JSON.parse(readFileSync(resolve(ctx.cwd, flags.script), 'utf8')));
    } catch (error) {
      throw new UsageError(
        `invalid trailer script: ${error instanceof Error ? error.message : String(error)}`,
        'check the scenario list',
      );
    }
    const fps = flags.fps;
    if (bpm !== undefined && (!Number.isFinite(bpm) || bpm <= 0))
      throw new UsageError('--bpm must be positive', 'supply the soundtrack tempo in beats per minute');
    if (musicStart !== undefined && (!Number.isFinite(musicStart) || musicStart < 0))
      throw new UsageError('--music-start must be nonnegative', 'supply the source downbeat in seconds');
    if (script.some((scene) => Math.abs(scene.seconds * fps - Math.round(scene.seconds * fps)) > 1e-7))
      throw new UsageError('scenario durations must align to the frame rate', 'check --fps and scenario durations');
    const build = mkdtempSync(join(tmpdir(), 'gm-trailer-build-'));
    try {
      execFileSync('pnpm', ['run', 'build', '--mode', 'test', '--outDir', build], {
        cwd: game,
        stdio: ctx.json ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      });
      const paths = await verify.captureTrailer({
        fps,
        serveDir: build,
        outDir: resolve(ctx.cwd, flags.out),
        script,
        menus,
        software: flags.gpu !== true,
        portrait: flags.portrait === true,
        bpm,
        musicId,
        musicStart,
        lockedSong: await lockedSongs(game),
        slots: { runtimeDir: ctx.config.runtimeDir },
      });
      if (ctx.json) printJson(ctx, { paths });
      else for (const path of paths) ctx.out(`wrote ${path}`);
      return EXIT.ok;
    } finally {
      rmSync(build, { recursive: true, force: true });
    }
  },
};
