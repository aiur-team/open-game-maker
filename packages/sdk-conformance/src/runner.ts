import { existsSync, lstatSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SDK_PROTOCOL } from '@ogm/contracts/bridge';
import {
  acquireSlot,
  isSoftware,
  launch,
  launchWebkit,
  pageExceededMemory,
  rendererString,
  serveStatic,
} from '@ogm/gm-verify';
import { type Browser } from 'playwright';

import { CHECKS, EDITOR_CHECKS } from './checks/index.js';
import { BUILD_KINDS, buildKinds, copyFinished, readBundle } from './build.js';
import { SAFE_INSETS, STILL_VIEWPORTS } from './checks/c07-stills.js';
import { message } from './checks/util.js';
import { loadGame, loadPrevious, loadSaveFixture, requireSameGame, writeRunRecord } from './game-source.js';
import { HOST_HTML } from './host-page/api.js';
import { conformanceReportSchema, type ConformanceReport } from './report.js';
import { bootFailedResults, runChecks } from './runner-checks.js';
import { BrowserSession, type Origins } from './session.js';
import type { CheckContext, CheckResult, OpenOptions } from './types.js';

export type RunOptions = {
  gameDir: string;
  /** Defaults to a new directory under the system temp dir. */
  outDir?: string;
  /** A previous run's out dir: `manifest.json`, `design/`, `save.json`. */
  previousDir?: string;
  /** The published build of a game whose `gameDir` is a finished folder. */
  publishedDir?: string;
  softwareGl?: boolean;
  /** Also check what the game promises the editor; `only` limits that to one control. */
  editor?: boolean;
  only?: string;
  browser?: 'chromium' | 'webkit';
  /** `$XDG_RUNTIME_DIR`, for the host-wide capture semaphore shared with gm-verify. */
  runtimeDir?: string;
};

const HOST_BUNDLE = fileURLToPath(new URL('./host-page/main.js', import.meta.url));

type Closer = () => Promise<void>;

async function validateOutput(outDir: string, gameDir: string): Promise<void> {
  const outputPath = existsSync(outDir) ? await realpath(outDir) : outDir;
  const sourcePath = existsSync(gameDir) ? await realpath(gameDir) : gameDir;
  const [sourceDirectory] = relative(outputPath, sourcePath).split(sep, 1);
  const outputDirectories = ['.host', 'design', ...BUILD_KINDS.map((kind) => `build-${kind}`)];
  if (!sourceDirectory || outputDirectories.includes(sourceDirectory))
    throw new Error('Conformance output would overwrite files in the game directory');
  // Vite empties build directories and report writers follow symlinks at their output paths.
  const generatedPaths = [
    ...outputDirectories,
    '.host/game.mjs',
    '.host/index.html',
    '.host/main.js',
    'manifest.json',
    'conformance.json',
    ...STILL_VIEWPORTS.map(({ name }) => `still-${name}.png`),
  ];
  const symlink = generatedPaths.find((path) =>
    lstatSync(join(outDir, path), { throwIfNoEntry: false })?.isSymbolicLink(),
  );
  if (symlink) throw new Error(`Conformance output path is a symlink: ${symlink}`);
}

/** Builds, serves and mounts a game, runs the registered checks and writes `<out>/conformance.json`. */
export async function runConformance(options: RunOptions): Promise<ConformanceReport & { outDir: string }> {
  const startedAt = new Date();
  const gameDir = resolve(options.gameDir);
  const publishedDir = options.publishedDir && resolve(options.publishedDir);
  const outDir = resolve(options.outDir ?? (await mkdtemp(join(tmpdir(), 'gm-sdk-'))));
  if (options.outDir !== undefined)
    for (const source of [gameDir, publishedDir]) if (source) await validateOutput(outDir, source);
  await mkdir(join(outDir, '.host'), { recursive: true });
  const registered = options.editor ? EDITOR_CHECKS : CHECKS;
  const closers: Closer[] = [];
  const slot = await acquireSlot({ runtimeDir: options.runtimeDir });
  closers.push(async () => slot.release());
  let renderer = 'unknown';
  let manifestId = 'unknown';
  let checks: CheckResult[];
  let scopedBrowser: Browser | undefined;
  try {
    /* Read before this run rewrites `<out>`: `--previous` may be the same directory as `--out`. */
    const previous = options.previousDir ? await loadPrevious(resolve(options.previousDir)) : undefined;
    /* C3 rewrites it; a stale one from an earlier run in the same --out must not become a later --previous. */
    await rm(join(outDir, 'save.json'), { force: true });
    const game = await loadGame(gameDir, join(outDir, '.host'));
    manifestId = game.manifest.id;
    await writeRunRecord(outDir, game);
    if (publishedDir) await requireSameGame(game, publishedDir);
    const saveFixture = await loadSaveFixture(gameDir);

    const browser: Browser = options.browser === 'webkit' ? await launchWebkit() : await launch(!!options.softwareGl);
    scopedBrowser = browser;
    closers.push(() => browser.close());
    const probe = await browser.newPage();
    renderer = await rendererString(probe);
    await probe.close();

    checks = await (async () => {
      let builds;
      try {
        builds = await (game.finished ? copyFinished(gameDir, outDir, publishedDir) : buildKinds(gameDir, outDir));
      } catch (error) {
        return bootFailedResults(`build failed: ${message(error)}`, registered);
      }
      await copyFile(HOST_BUNDLE, join(outDir, '.host/main.js'));
      await writeFile(join(outDir, '.host/index.html'), HOST_HTML);
      const servers = await Promise.all([
        serveStatic(join(outDir, '.host')),
        serveStatic(builds.test, { game: true }),
        serveStatic(builds.published, { game: true }),
      ]);
      for (const server of servers) closers.push(() => server.close());
      const origins: Origins = { host: servers[0].url, games: { test: servers[1].url, published: servers[2].url } };
      const open = (overrides: Partial<OpenOptions> = {}) =>
        BrowserSession.open(browser, origins, {
          build: 'test',
          capabilities: game.manifest.capabilities,
          viewport: STILL_VIEWPORTS[0]!.size,
          safe: SAFE_INSETS,
          ...overrides,
        });
      try {
        await (await open()).close();
      } catch (error) {
        return bootFailedResults(message(error), registered);
      }
      const ctx: CheckContext = {
        game,
        open,
        previous,
        saveFixture,
        publishedBundle: game.finished && !publishedDir ? undefined : await readBundle(builds.published),
        outDir,
        editor: options.editor,
        only: options.only,
      };
      return runChecks(ctx, registered);
    })();
  } catch (error) {
    checks = bootFailedResults(message(error), registered);
  } finally {
    if (scopedBrowser && (await pageExceededMemory(scopedBrowser)))
      checks = bootFailedResults('page exceeded 4 GB', registered);
    for (const close of closers.reverse()) await close().catch(() => undefined);
  }

  const report = conformanceReportSchema.parse({
    sdkProtocol: SDK_PROTOCOL,
    renderer,
    gl: isSoftware(renderer) || renderer === 'no WebGL' ? 'software' : 'gpu',
    game: { dir: gameDir, manifestId },
    checks,
    stills: checks.flatMap((check) => check.artifacts ?? []).filter((path) => path.endsWith('.png')),
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
  });
  await writeFile(join(outDir, 'conformance.json'), `${JSON.stringify(report, null, 2)}\n`);
  return { ...report, outDir };
}
