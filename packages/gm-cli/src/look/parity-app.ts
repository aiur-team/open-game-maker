import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { EXIT, type GmContext } from '../command.js';
import { rejectSymlinkDirectories } from '../commands/capture/shell.js';
import { appScreens, type AppScreen } from './app-screens.js';
import { APP_BUILD_RECEIPT, verifiedAppBuild } from './parity-app-build.js';
import { buildFingerprint } from './parity-build.js';
import { captureDesign, designFile, designPath, designUrl, serveDesign } from './parity-design.js';
import { captureApp, FONT_STYLESHEET, serveApp } from './parity-app-live.js';
import { scoreParityFrame, type ParityFrame } from './parity-parts.js';
import { cleanHead } from './run-provenance.js';
import { image } from './score.js';

type Size = { width: number; height: number };

function committedResource(root: string, head: string, path: string): boolean {
  const name = designPath(decodeURIComponent(path)).replace(/^\/+/, '');
  const entries = execFileSync('git', ['--literal-pathspecs', 'ls-tree', '-z', head, '--', name], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean);
  if (entries.length !== 1) return false;
  const [metadata, found] = entries[0]!.split('\t');
  return found === name && /^100(?:644|755) blob /.test(metadata!);
}

/** The picture he approved at one size, in the shape a drawn design has. Its parts are six bands, so a small change in
 * one place can't hide in the average of the whole screen. */
function approvedPicture(root: string, pattern: string, width: number, height: number) {
  const path = `/${pattern.replace('{size}', `${width}x${height}`)}`;
  const image = readFileSync(designFile(root, path));
  const digest = createHash('sha256').update(image).digest('hex');
  const h = height / 6;
  const bands = Array.from(
    { length: 6 },
    (_, at) => [`band ${at + 1} of 6`, { x: 0, y: at * h, w: width, h }] as const,
  );
  return {
    image,
    parts: Object.fromEntries(bands),
    assets: { [path]: digest },
    assetsVerified: true,
    errors: [] as string[],
  };
}

/** Capture app pages separately from the game-frame path, but use the same pixel and part scores. */
export async function appParity(
  ctx: GmContext,
  root: string,
  screen: string,
  sizes: Size[],
  flags: Record<string, unknown>,
): Promise<number> {
  const out = typeof flags.out === 'string' ? resolve(ctx.cwd, flags.out) : join(root, 'apps/web/look/parity', screen);
  rejectSymlinkDirectories(out);
  mkdirSync(out, { recursive: true });
  const verify = await import('@ogm/gm-verify');
  const runtimeDir = join(out, '.gm-parity');
  rejectSymlinkDirectories(join(runtimeDir, 'ogm-verify'));
  try {
    if (lstatSync(join(runtimeDir, 'ogm-verify', 'slot-0.lock')).isSymbolicLink())
      throw new Error('parity lock is a symlink');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const lock = await verify.acquireSlot({ runtimeDir, slots: 1, waitMs: 5000 });
  if (lock.slot !== join(runtimeDir, 'ogm-verify', 'slot-0')) {
    lock.release();
    throw new Error('could not lock parity output directory');
  }
  let stage: string | undefined;
  try {
    stage = mkdtempSync(join(out, '.parity-stage-'));
    const reportPath = join(out, 'parity.json');
    rmSync(reportPath, { force: true });
    const errors = new Set<string>();
    const frames: ParityFrame[] = [];
    const notDesigned: string[] = [];
    const assets: Record<string, string> = Object.create(null) as Record<string, string>;
    const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
    let head = '',
      sourceHash: string | null = null,
      distHash: string | null = null;
    let dirty = true,
      buildVerified = false;
    let entry: AppScreen | undefined;
    try {
      head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
      dirty = cleanHead(root) !== head;
      entry = appScreens(root)[screen];
      if (!entry) throw new Error('app screen has no approved design source');
      if (entry.pendingDesignUpdate)
        errors.add(`app design source needs an approved update: ${entry.pendingDesignUpdate}`);
      const parts = entry.parts ?? {};
      if (
        typeof parts !== 'object' ||
        (!entry.picture && !Object.keys(parts).length) ||
        Object.values(parts).some(
          (part) => !part || typeof part.design !== 'string' || typeof part.live !== 'string',
        ) ||
        !Array.isArray(entry.viewports) ||
        !entry.viewports.length ||
        entry.viewports.some((size) => typeof size !== 'string' || !/^\d+x\d+$/.test(size))
      )
        throw new Error('app screen needs parts and supported viewports');
      if (entry.source === 'assets-local' || entry.source.startsWith('assets-local/'))
        throw new Error('app design source is in the host-local asset library');
      const source = designFile(root, `/${entry.source.split('/').map(encodeURIComponent).join('/')}`);
      if (!entry.picture) designUrl('http://127.0.0.1/', root, source);
      sourceHash = hash(source);
      const dist = typeof flags.dist === 'string' ? resolve(ctx.cwd, flags.dist) : join(root, 'apps/web/dist');
      distHash = buildFingerprint(dist, APP_BUILD_RECEIPT);
      buildVerified = verifiedAppBuild(dist, head, distHash);
      if (!buildVerified) errors.add('app build is not verified for this head; run gm design app-build');
      const slot = await verify.acquireSlot({ runtimeDir: ctx.config.runtimeDir });
      let designServer: Awaited<ReturnType<typeof serveDesign>> | undefined;
      let appServer: Awaited<ReturnType<typeof serveApp>> | undefined;
      let browser: Awaited<ReturnType<typeof verify.launch>> | undefined;
      try {
        designServer = await serveDesign(root);
        appServer = await serveApp(root, dist, entry.route);
        // Use the same software renderer in CI and local app captures.
        browser = await verify.launch(true, true);
        const design = entry.picture ? '' : designUrl(designServer.url, root, source);
        const live = new URL(entry.route, appServer.url).href;
        const clock = { time: Date.parse('2026-12-01T12:00:00Z'), ms: 0 };
        for (const { width, height } of sizes) {
          if (!entry.viewports.includes(`${width}x${height}`)) {
            notDesigned.push(`${width}x${height}`);
            continue;
          }
          const mock = entry.picture
            ? approvedPicture(root, entry.picture, width, height)
            : await captureDesign(browser, design, width, height, clock, {
                fontStylesheet: FONT_STYLESHEET,
                parts: Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, part.design])),
                strictResources: true,
                requiredFonts: entry.fonts,
              });
          for (const error of mock.errors) errors.add(error);
          if (!mock.assetsVerified) errors.add('design assets could not be verified');
          for (const [path, digest] of Object.entries(mock.assets)) {
            if (path === '/assets-local' || path.startsWith('/assets-local/'))
              errors.add('app design depends on the host-local asset library');
            if (!committedResource(root, head, path)) errors.add(`design resource is not committed: ${path}`);
            if (assets[path] && assets[path] !== digest) errors.add('design resource changed across viewports');
            assets[path] = digest;
          }
          const actual = await captureApp(
            browser,
            live,
            width,
            height,
            entry.fixture,
            Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, part.live])),
            clock.time,
            entry.fonts,
          );
          for (const error of actual.errors) errors.add(error);
          const [a, b] = await Promise.all([image(mock.image), image(actual.image)]);
          const sheet = `parity-${screen}-${width}x${height}.png`;
          const labels = Buffer.from(
            `<svg width="${width * 2}" height="30"><rect width="100%" height="100%" fill="#111"/><g fill="white" font-family="sans-serif" font-size="16"><text x="8" y="21">Design</text><text x="${width + 8}" y="21">App</text></g></svg>`,
          );
          await sharp({ create: { width: width * 2, height: height + 30, channels: 3, background: '#000' } })
            .composite([
              { input: labels, left: 0, top: 0 },
              { input: mock.image, left: 0, top: 30 },
              { input: actual.image, left: width, top: 30 },
            ])
            .png()
            .toFile(join(stage, sheet));
          frames.push({
            ...scoreParityFrame(mock.parts, entry.picture ? mock.parts : actual.parts, a, b),
            sheet,
            sheetHash: hash(join(stage, sheet)),
          });
        }
        for (const [path, digest] of Object.entries(assets)) {
          try {
            if (hash(designFile(root, path)) !== digest) errors.add('design resource changed during capture');
          } catch {
            errors.add('design resource is unavailable after capture');
          }
        }
        if (hash(source) !== sourceHash) errors.add('design source changed during capture');
        if (buildFingerprint(dist, APP_BUILD_RECEIPT) !== distHash) errors.add('app build changed during capture');
        if (buildVerified && !verifiedAppBuild(dist, head, distHash)) {
          buildVerified = false;
          errors.add('app build receipt changed during capture');
        }
        if (cleanHead(root) !== head) dirty = true;
        if (!frames.length) errors.add('no requested viewport is supported by this design');
      } finally {
        await Promise.allSettled([browser?.close(), appServer?.close(), designServer?.close()]);
        slot.release();
      }
    } catch (error) {
      errors.add(`capture error: ${error instanceof Error ? error.message : String(error)}`);
    }
    const pass = !dirty && !errors.size && frames.length > 0 && frames.every((frame) => frame.pass);
    const report = {
      version: 1,
      app: true,
      screen,
      route: entry?.route ?? null,
      head,
      dirty,
      source: entry?.source ?? null,
      sourceHash,
      distHash,
      buildVerified,
      assets,
      errors: [...errors],
      frames,
      notDesigned,
      pass,
    };
    writeFileSync(join(stage, 'parity.json'), JSON.stringify(report, null, 2) + '\n');
    for (const frame of frames) renameSync(join(stage, frame.sheet!), join(out, frame.sheet!));
    renameSync(join(stage, 'parity.json'), reportPath);
    const offDesign = frames
      .filter((frame) => !frame.pass)
      .map((frame) => {
        const names = Object.keys(frame.parts).filter((name) => !frame.parts[name]!.pass);
        if (!frame.image.pass) names.unshift('frame');
        return `${frame.width}x${frame.height} ${names.join(', ')}`;
      });
    ctx.out(
      `app parity ${pass ? 'pass' : 'fail'}: ${reportPath}${offDesign.length ? ` (off design: ${offDesign.join('; ')})` : ''}${errors.size ? ` (${[...errors].join('; ')})` : ''}${dirty ? ' (source tree is dirty)' : ''}${notDesigned.length ? ` (skipped, not-designed: ${notDesigned.join(', ')})` : ''}`,
    );
    return pass ? EXIT.ok : EXIT.failed;
  } finally {
    if (stage) rmSync(stage, { recursive: true, force: true });
    lock.release();
  }
}
