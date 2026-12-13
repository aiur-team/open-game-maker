import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { SCENARIO_NAME } from '@ogm/contracts';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { workspaceRoot } from '../../outbox.js';
import { inventoryFile, inventoryGameSlug, namedGameIsRoot } from '../../decision-inventory.js';
import { DECISIONS, reviewScreens, SCREEN } from '../../look/screens.js';
import { captureDesign, designFile, designUrl, designWidth, serveDesign } from '../../look/parity-design.js';
import { captureLive } from '../../look/parity-live.js';
import { scoreParityFrame, type ParityReport } from '../../look/parity-parts.js';
import { image } from '../../look/score.js';
import { cleanHead } from '../../look/run-provenance.js';
import { decisionsAtHead } from '../../look/parity-check.js';
import { exceptionRects, maskImage, parityExceptions } from '../../look/parity-exceptions.js';
import { buildFingerprint, verifyLocalBuild } from '../../look/parity-build.js';
import { readEnvFile } from '../publish/index.js';
import { rejectSymlinkDirectories } from '../capture/shell.js';
import { appParity } from '../../look/parity-app.js';

export const command: GmCommand = {
  name: 'design parity',
  summary: 'compare an approved screen design with a live game or app route',
  usage: '(--game <slug> | --app) --screen <id> [--build <id> | --dist <dir>] [--sizes 390x844,844x390] [--out <dir>]',
  flags: {
    app: { type: 'boolean', help: 'capture a registered app screen' },
    game: { type: 'string', help: 'game slug' },
    screen: { type: 'string', help: 'screen id' },
    build: { type: 'string', help: 'published build id' },
    dist: { type: 'string', help: 'local game build' },
    sizes: { type: 'string', help: 'comma-separated CSS viewport sizes' },
    out: { type: 'string', help: 'output directory' },
  },
  async run(ctx, args, flags) {
    const slug = flags.game,
      screen = flags.screen;
    if (
      args.length ||
      typeof screen !== 'string' ||
      !SCREEN.test(screen) ||
      (flags.app
        ? typeof slug === 'string' || typeof flags.build === 'string'
        : typeof slug !== 'string' || !SCREEN.test(slug)) ||
      (typeof flags.build === 'string' && typeof flags.dist === 'string')
    )
      throw new UsageError(
        'provide app or game and a screen; build and dist cannot be combined',
        'gm help design parity',
      );
    if (typeof flags.build === 'string' && !/^[A-Za-z0-9_-]+$/.test(flags.build))
      throw new UsageError('invalid build id', 'gm help design parity');
    const sizes = String(flags.sizes ?? '390x844,844x390')
      .split(',')
      .map((value) => {
        const match = /^(\d{2,4})x(\d{2,4})$/.exec(value);
        if (
          !match ||
          Number(match[1]) < 1 ||
          Number(match[2]) < 1 ||
          Number(match[1]) > 4096 ||
          Number(match[2]) > 4096
        )
          throw new UsageError('invalid viewport size', 'gm help design parity');
        return { width: Number(match[1]), height: Number(match[2]) };
      });
    if (sizes.length > 10 || new Set(sizes.map(({ width, height }) => `${width}x${height}`)).size !== sizes.length)
      throw new UsageError('viewport sizes must be unique and at most ten', 'gm help design parity');
    const root = workspaceRoot(ctx.cwd);
    if (flags.app) return appParity(ctx, root, screen, sizes, flags);
    if (typeof slug !== 'string') throw new UsageError('provide a game', 'gm help design parity');
    const standalone = existsSync(join(root, 'package.json')) && namedGameIsRoot(root, slug);
    const game = standalone ? root : resolve(root, 'games', slug);
    if (standalone) {
      if (typeof flags.build !== 'string')
        throw new UsageError('standalone game parity needs a published build', 'pass --build <id>');
      if (existsSync(join(root, '.gm', 'context', 'preview.json')) && inventoryGameSlug(root, game) !== slug)
        throw new UsageError(
          'requested game does not match the scoped preview game',
          'pass the registered --game slug',
        );
    }
    const decisions = relative(root, join(game, DECISIONS));
    const entry = reviewScreens(game).find((item) => item.name === screen);
    if (!entry?.source || !entry.target)
      throw new UsageError('screen needs an approved target and design source', `record both in ${decisions}`);
    if (entry.scenario && !SCENARIO_NAME.test(entry.scenario))
      throw new UsageError('invalid scenario', `fix ${decisions}`);
    const target = resolve(game, entry.target),
      source = resolve(game, entry.source);
    if (!existsSync(target) || !existsSync(source))
      throw new UsageError('target or design source is missing', `fix ${decisions}`);
    const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
    const sourceHash = hash(source),
      targetHash = hash(target);
    const outputPath = (path: string) => {
      let ancestor = path;
      while (!existsSync(ancestor)) ancestor = dirname(ancestor);
      const result = resolve(realpathSync(ancestor), relative(ancestor, path));
      rejectSymlinkDirectories(result);
      mkdirSync(result, { recursive: true });
      return result;
    };
    const out = outputPath(join(game, 'look', 'parity', screen));
    const requestedOut = typeof flags.out === 'string' ? outputPath(resolve(ctx.cwd, flags.out)) : out;
    const outputs = [...new Set([out, requestedOut])].sort();
    const verify = await import('@ogm/gm-verify');
    const locks: { release(): void }[] = [];
    try {
      for (const dir of outputs) {
        const runtimeDir = join(dir, '.gm-parity');
        rejectSymlinkDirectories(join(runtimeDir, 'ogm-verify'));
        const lockFile = join(runtimeDir, 'ogm-verify', 'slot-0.lock');
        try {
          if (lstatSync(lockFile).isSymbolicLink()) throw new Error('parity lock is a symlink');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        const lock = await verify.acquireSlot({ runtimeDir, slots: 1, waitMs: 5_000 });
        locks.push(lock);
        if (lock.slot !== join(runtimeDir, 'ogm-verify', 'slot-0'))
          throw new Error('parity lock fell back to another directory');
      }
    } catch (error) {
      for (const lock of locks) lock.release();
      throw new Error('could not lock parity output directory', { cause: error });
    }
    let stage: string | undefined;
    let published = false;
    try {
      for (const dir of outputs) rmSync(join(dir, 'parity.json'), { force: true });
      stage = mkdtempSync(join(out, '.parity-stage-'));
      const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
      const dirty = cleanHead(root) !== head || !decisionsAtHead(root, game);
      const slot = await verify.acquireSlot({ runtimeDir: ctx.config.runtimeDir });
      let browser: Awaited<ReturnType<typeof verify.launchWebkit>> | undefined;
      let designServer: Awaited<ReturnType<typeof serveDesign>> | undefined;
      let gameServer: Awaited<ReturnType<typeof verify.serveStatic>> | undefined;
      let shellServer: Awaited<ReturnType<typeof verify.serveStatic>> | undefined;
      try {
        designServer = await serveDesign(root);
        const design = designUrl(designServer.url, root, source);
        const errors = new Set<string>();
        const recorded = parityExceptions(root, slug, screen, standalone);
        for (const error of recorded.errors) errors.add(error);
        for (const { id, quote } of recorded.exceptions) ctx.out(`parity exception ${id}: "${quote}"`);
        let live = '',
          storage: string | undefined;
        let localFingerprint: string | null = null,
          localDist: string | undefined;
        if (typeof flags.build !== 'string') {
          const dist = typeof flags.dist === 'string' ? resolve(ctx.cwd, flags.dist) : join(game, 'dist');
          localDist = dist;
          const checked = await verifyLocalBuild(root, game, dist, head);
          localFingerprint = checked.fingerprint;
          if (checked.error) errors.add(checked.error);
          gameServer = await verify.serveStatic(dist, { game: true });
          const gameUrl = new URL(gameServer.url);
          if (entry.scenario) gameUrl.searchParams.set('scenario', entry.scenario);
          const shellDir = join(dirname(fileURLToPath(import.meta.resolve('@ogm/gm-verify'))), 'shell');
          shellServer = await verify.serveStatic(shellDir);
          const shellUrl = new URL(verify.hostFrameUrl(shellServer.url, gameUrl.href, 'mobile', slug));
          shellUrl.searchParams.set('published', '1');
          live = shellUrl.href;
        } else {
          const home = ctx.home ?? homedir();
          const envDir = ctx.env?.OGM_ENV_DIR || join(home, '.config', 'ogm', 'env');
          const origin = ctx.env?.OGM_APP_ORIGIN || readEnvFile(join(envDir, 'api.env')).OGM_APP_ORIGIN;
          if (!origin) throw new Error('OGM_APP_ORIGIN is required for published capture');
          const url = new URL(`/play/${encodeURIComponent(slug)}`, origin);
          url.searchParams.set('build', flags.build as string);
          if (entry.scenario) url.searchParams.set('scenario', entry.scenario);
          live = url.href;
          storage = ctx.env?.OGM_QA_STORAGE || join(home, '.config', 'ogm', 'qa', 'storage.json');
          if (!existsSync(storage)) throw new Error('signed-in QA storage is required for published capture');
        }
        browser = await verify.launchWebkit();
        const frames: ParityReport['frames'] = [];
        const notDesigned: string[] = [];
        /* One clock for both sides, so the design and the game show the same time and animation frame. */
        const clock = { time: Date.now(), ms: entry.settleMs ?? 0 };
        const drawnWidth = designWidth(readFileSync(source, 'utf8'));
        const assets: Record<string, string> = Object.create(null) as Record<string, string>;
        let assetsVerified = true,
          buildVerified = true;
        for (const { width, height } of sizes) {
          /* A fixed-width artboard says nothing about other viewports: report them, never fail them. */
          if (drawnWidth !== null && drawnWidth !== width) {
            notDesigned.push(`${width}x${height}`);
            continue;
          }
          const mock = await captureDesign(browser, design, width, height, clock);
          const actual = await captureLive(
            browser,
            live,
            width,
            height,
            entry.scenario,
            storage,
            typeof flags.build === 'string' ? flags.build : undefined,
            head,
            clock.ms,
            clock.time,
          );
          assetsVerified &&= mock.assetsVerified;
          for (const error of mock.errors) errors.add(error);
          buildVerified &&= typeof flags.build === 'string' ? actual.buildVerified : localFingerprint !== null;
          if (typeof flags.build === 'string' && !actual.buildVerified)
            errors.add('published build does not have verified HEAD provenance');
          for (const [path, digest] of Object.entries(mock.assets)) {
            if (assets[path] && assets[path] !== digest) {
              assetsVerified = false;
              errors.add('design resource changed across viewports');
            }
            assets[path] = digest;
          }
          /* Score the game against the design with the host layer hidden on both sides; the sheet shows both whole. */
          const [designImage, liveImage] = await Promise.all([image(mock.game), image(actual.game)]);
          /* Kevin's recorded exceptions are blanked on both sides, so they score equal; part boxes still must match. */
          const masked = exceptionRects(recorded.exceptions, width, height, mock.parts, actual.parts);
          for (const error of masked.errors) errors.add(error);
          const a = maskImage(designImage, masked.rects),
            b = maskImage(liveImage, masked.rects);
          const sheet = `parity-${screen}-${width}x${height}.png`;
          const sheetPath = join(stage, sheet);
          const targetImage = await sharp(target)
            .resize(width, height, { fit: 'contain', background: '#000' })
            .png()
            .toBuffer();
          const labels = Buffer.from(
            `<svg width="${width * 3}" height="30"><rect width="100%" height="100%" fill="#111"/><g fill="white" font-family="sans-serif" font-size="16"><text x="8" y="21">Mock</text><text x="${width + 8}" y="21">Design</text><text x="${2 * width + 8}" y="21">Live</text></g></svg>`,
          );
          await sharp({ create: { width: width * 3, height: height + 30, channels: 3, background: '#000' } })
            .composite([
              { input: labels, left: 0, top: 0 },
              { input: targetImage, left: 0, top: 30 },
              { input: mock.image, left: width, top: 30 },
              { input: actual.image, left: width * 2, top: 30 },
            ])
            .png()
            .toFile(sheetPath);
          frames.push({ ...scoreParityFrame(mock.parts, actual.parts, a, b), sheet, sheetHash: hash(sheetPath) });
        }
        for (const [path, digest] of Object.entries(assets)) {
          try {
            if (hash(designFile(root, path)) !== digest) {
              assetsVerified = false;
              errors.add('design resource changed after capture');
            }
          } catch {
            assetsVerified = false;
            errors.add('design resource is unavailable after capture');
          }
        }
        if (localDist && localFingerprint) {
          try {
            if (buildFingerprint(localDist) !== localFingerprint) {
              buildVerified = false;
              errors.add('local dist changed during capture');
            }
          } catch {
            buildVerified = false;
            errors.add('local dist is unavailable after capture');
          }
        }
        const changed =
          dirty ||
          sourceHash !== hash(source) ||
          targetHash !== hash(target) ||
          cleanHead(root) !== head ||
          !decisionsAtHead(root, game);
        if (changed) errors.add('source or decisions changed during capture');
        if (!frames.length) errors.add(`design source is drawn ${drawnWidth} px wide; no requested viewport matches`);
        const report: ParityReport = {
          version: 1,
          game: slug,
          screen,
          head,
          build: typeof flags.build === 'string' ? flags.build : null,
          scenario: entry.scenario ?? null,
          sourceHash,
          targetHash,
          assets,
          buildVerified,
          errors: [...errors],
          frames,
          notDesigned,
          exceptions: recorded.exceptions,
          pass:
            !changed &&
            recorded.errors.length === 0 &&
            assetsVerified &&
            buildVerified &&
            frames.length > 0 &&
            frames.every((frame) => frame.pass),
        };
        writeFileSync(join(stage, 'parity.json'), JSON.stringify(report, null, 2) + '\n');
        if (requestedOut !== out) {
          const mirror = mkdtempSync(join(requestedOut, '.parity-stage-'));
          try {
            for (const frame of frames) copyFileSync(join(stage, frame.sheet!), join(mirror, frame.sheet!));
            copyFileSync(join(stage, 'parity.json'), join(mirror, 'parity.json'));
            for (const frame of frames) renameSync(join(mirror, frame.sheet!), join(requestedOut, frame.sheet!));
            renameSync(join(mirror, 'parity.json'), join(requestedOut, 'parity.json'));
          } finally {
            rmSync(mirror, { recursive: true, force: true });
          }
        }
        for (const frame of frames) renameSync(join(stage, frame.sheet!), join(out, frame.sheet!));
        renameSync(join(stage, 'parity.json'), join(out, 'parity.json'));
        published = true;
        const offDesign = frames
          .filter((frame) => !frame.pass)
          .map((frame) => {
            const names = Object.keys(frame.parts).filter((name) => !frame.parts[name]!.pass);
            if (!frame.image.pass) names.unshift('frame');
            if (!Object.keys(frame.parts).length) names.push('has no data-part');
            return `${frame.width}x${frame.height} ${names.join(', ')}`;
          });
        ctx.out(
          `parity ${report.pass ? 'pass' : 'fail'}: ${join(requestedOut, 'parity.json')}${offDesign.length ? ` (off design: ${offDesign.join('; ')})` : ''}${notDesigned.length ? ` (skipped, not-designed: ${notDesigned.join(', ')})` : ''}${!frames.length ? ' (no requested size is designed)' : ''}${changed ? ' (source or tracked files changed)' : ''}${!buildVerified ? ' (build could not be verified against HEAD)' : ''}${!assetsVerified ? ' (design assets could not be verified)' : ''}`,
        );
        if (offDesign.length)
          ctx.out(
            `a difference the creator approved needs parity_exception for "${screen}" on an answered decision in ${relative(root, inventoryFile(root, slug, standalone))}, or on the entry that already records the approval`,
          );
        return report.pass ? EXIT.ok : EXIT.failed;
      } finally {
        await Promise.allSettled([browser?.close(), shellServer?.close(), gameServer?.close(), designServer?.close()]);
        slot.release();
      }
    } finally {
      if (!published) for (const dir of outputs) rmSync(join(dir, 'parity.json'), { force: true });
      if (stage) rmSync(stage, { recursive: true, force: true });
      for (const lock of locks) lock.release();
    }
  },
};
