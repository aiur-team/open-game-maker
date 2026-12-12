import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GmContext } from './command.js';
import { command as shell } from './commands/look/shell.js';
import { readPlayAreaConfig } from './play-area-config.js';
import { rejectSymlinkDirectories, runChild } from './commands/capture/shell.js';
import {
  assertForkBuildOutput,
  assertRegularBuildFiles,
  buildForkSnapshot,
  ensureForkDirectory,
  forkBuildRecipe,
} from './fork-build.js';
import { workspaceRoot } from './outbox.js';

export function verifyBuildArgs(build: string, verify?: string): string[] {
  if (verify !== undefined && (!verify || /\bgm\s+build\b/u.test(verify)))
    throw new Error('build:verify must be a nonrecursive game build script');
  return verify !== undefined
    ? ['run', 'build:verify']
    : /\bvite\s+build\b/.test(build)
      ? ['run', 'build', '--mode', 'draft']
      : ['run', 'build'];
}

function restoreBuild(dist: string, backup: string, oldDist: string, hadDist: boolean): void {
  try {
    rmSync(dist, { recursive: true, force: true });
    if (hadDist) renameSync(oldDist, dist);
  } catch {
    throw new Error(`could not restore previous build; recover it from ${oldDist}`);
  }
  rmSync(backup, { recursive: true, force: true });
}

/** Run a fresh shell capture so a previous passing capture cannot mask a layout regression. */
export async function checkPlayArea(
  ctx: GmContext,
  game: string,
  standalone = false,
): Promise<{ ok: boolean; output: string[] }> {
  const output: string[] = [];
  let scratch: string | undefined;
  let locked = false;
  const lock = join(game, '.gm-play-area-lock');
  try {
    const options = readPlayAreaConfig(game);
    try {
      mkdirSync(lock);
      locked = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST')
        throw new Error(
          `another play-area check owns ${lock}; remove this empty directory only if that check has stopped`,
          { cause: error },
        );
      throw error;
    }
    const recipe = lstatSync(join(game, '.ogm-build.json'), { throwIfNoEntry: false })
      ? forkBuildRecipe(workspaceRoot(game, ctx.env ?? {}), game)
      : null;
    const pkg = JSON.parse(readFileSync(join(game, 'package.json'), 'utf8')) as {
      scripts?: { build?: unknown; 'build:verify'?: unknown };
    };
    const script = pkg.scripts?.build;
    if (typeof script !== 'string' || !script || /\bgm\s+build\b/u.test(script))
      throw new Error('play-area check needs a nonrecursive game build script in package.json');
    const verifyScript = pkg.scripts?.['build:verify'];
    if (!recipe && verifyScript !== undefined && typeof verifyScript !== 'string')
      throw new Error('build:verify must be a nonrecursive game build script');
    const legacyDist = join(game, 'dist');
    let dist = legacyDist;
    let cleanupBuild: (() => void) | undefined;
    const forkEnv = {
      ...ctx.env,
      OGM_ASSETS_ROOT: ctx.assetsRoot ?? undefined,
      OGM_BLOB_ROOT: ctx.blobRoot ?? undefined,
    };
    try {
      if (recipe || standalone) {
        const parent = join(game, '.gm', 'tmp');
        ensureForkDirectory(game, parent);
        const buildDir = mkdtempSync(join(parent, 'play-area-'));
        cleanupBuild = () => rmSync(buildDir, { recursive: true, force: true });
        dist = join(buildDir, 'dist');
        const history = recipe
          ? await buildForkSnapshot(game, forkEnv, dist, 600_000, recipe.packageManager)
          : await buildForkSnapshot(
              game,
              forkEnv,
              dist,
              600_000,
              'pnpm',
              verifyBuildArgs(script, typeof verifyScript === 'string' ? verifyScript : undefined),
            );
        if (history) output.push(`previous generated assets kept at ${history}`);
        assertForkBuildOutput(game, dist);
        assertRegularBuildFiles(dist, 'play-area builds');
      } else {
        const buildArgs = verifyBuildArgs(script, typeof verifyScript === 'string' ? verifyScript : undefined);
        // A no-op or partial build must not reuse any older passing files.
        rejectSymlinkDirectories(join(legacyDist, 'design'));
        const backup = mkdtempSync(join(game, '.gm-play-area-build-'));
        const oldDist = join(backup, 'dist');
        const hadDist = existsSync(legacyDist);
        if (hadDist) renameSync(legacyDist, oldDist);
        cleanupBuild = () => restoreBuild(legacyDist, backup, oldDist, hadDist);
        const abort = new AbortController();
        const stop = () => abort.abort();
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
        try {
          const build = await runChild(game, buildArgs, ctx.env ?? {}, 600_000, abort.signal, 'pnpm', true);
          if (build !== 0) throw new Error(`game build failed before play-area check (exit ${build})`);
        } finally {
          process.removeListener('SIGINT', stop);
          process.removeListener('SIGTERM', stop);
        }
      }
      if (!existsSync(join(dist, 'index.html')) || !existsSync(join(dist, 'design/design.json')))
        throw new Error('game build is missing index.html or design/design.json');
      scratch = mkdtempSync(join(tmpdir(), 'gm-play-area-check-'));
      const reportOutput: string[] = [];
      const code = await shell.run(
        {
          ...ctx,
          cwd: game,
          json: true,
          fields: null,
          out: (line) => reportOutput.push(line),
          err: (line) => output.push(line),
        },
        [],
        {
          dist,
          out: scratch,
          tap: options === false ? undefined : options.tap,
          timeout: 600,
          'min-fill': options === false ? undefined : options.minFill,
          'max-offset': options === false ? undefined : options.maxOffset,
        },
      );
      if (code !== 0 && reportOutput.length === 0) return { ok: false, output };
      const report = JSON.parse(reportOutput.join('\n')) as {
        playArea: {
          viewport: string;
          screen?: string;
          ok: boolean;
          skipped?: boolean;
          inactive?: boolean;
          fill?: number;
          offset?: number;
          error?: string;
        }[];
        distortions: {
          element: string;
          file: string;
          natural: number;
          drawn: number;
          viewport: string;
          screen: string;
          error?: string;
        }[];
        pixelScales?: { viewport: string; screen: string; x: number; y: number; ok: boolean }[];
        pixelScaleUnchecked?: { viewport: string; screen: string; reason: string }[];
        hud?: { viewport: string; screen: string; problem: string }[];
      };
      const hud = report.hud ?? [];
      const pixelScales = report.pixelScales ?? [];
      return {
        ok:
          code === 0 &&
          report.playArea.every((item) => item.ok) &&
          report.distortions.length === 0 &&
          hud.length === 0 &&
          pixelScales.every((item) => item.ok),
        output: [
          ...output,
          ...report.playArea.map((item) =>
            item.skipped
              ? `play area: no active board at ${item.viewport} (${item.screen}): skipped`
              : item.error
                ? `play area: ${item.inactive && item.error.includes('not declared') ? 'not declared' : item.error} at ${item.viewport} (${item.screen}): fail`
                : `board fill ${item.fill!.toFixed(2)} at ${item.viewport} (${item.screen}), offset ${item.offset!.toFixed(2)}: ${item.ok ? 'pass' : 'fail'}`,
          ),
          ...report.distortions.map(
            (item) =>
              `image distortion: ${item.element} ${item.file} ${item.error ?? `natural ${item.natural.toFixed(3)} drawn ${item.drawn.toFixed(3)}`} at ${item.viewport} (${item.screen}): fail`,
          ),
          ...(report.pixelScaleUnchecked ?? []).map(
            (item) => `pixel scale: ${item.reason} at ${item.viewport} (${item.screen}): unchecked`,
          ),
          ...pixelScales.map(
            (item) =>
              `pixel scale: ${item.x.toFixed(3)} × ${item.y.toFixed(3)} at ${item.viewport} (${item.screen}): ${item.ok ? 'pass' : 'fail'}`,
          ),
          ...hud.map((item) => `hud: ${item.problem} at ${item.viewport} (${item.screen}): fail`),
        ],
      };
    } finally {
      cleanupBuild?.();
    }
  } catch (error) {
    output.push(error instanceof Error ? error.message : String(error));
    return { ok: false, output };
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
    if (locked) rmdirSync(lock);
  }
}
