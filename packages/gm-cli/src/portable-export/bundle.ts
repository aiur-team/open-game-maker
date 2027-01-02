import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { gameManifestSchema, MINI_SAVE_MAX_BYTES, portableBundleSchema, PROFILES, type Profile } from '@ogm/contracts';
import { creditsFromLock } from '@ogm/contracts/credits';
import { build } from 'esbuild';
import sharp from 'sharp';

import { assetGamePaths } from '../asset-game-paths.js';
import type { GmContext } from '../command.js';
import { profileBudgetReports } from '../commands/build/assets/budget.js';
import { assertNoSymlinks } from '../commands/build/assets/files.js';
import { readGameCodeCredits } from '../credits.js';
import { readLock } from '../lock.js';
import { localAssetReferences, readPortableAssets } from './assets.js';
import { buildExportAssets, checkExportProfile, checkExportRights } from './checks.js';

const GBA_SRAM_BYTES = 32_768;
const ignoredDirectories = new Set(['.git', '.gm', 'assets-local', 'dist', 'export', 'node_modules']);

function childPath(root: string, path: string) {
  const candidate = resolve(root, path);
  const local = relative(root, candidate);
  if (!local || local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local) || isAbsolute(path)) {
    throw new Error(`Portable source must be inside the game: ${path}`);
  }
  return candidate;
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
}

async function maybeRead(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

async function privateGameSource(cwd: string, temporary: string) {
  const { metadata, files } = assetGamePaths(cwd);
  const overlay = files !== metadata;
  const copy = join(temporary, 'source');
  const game = overlay ? join(copy, 'ogm') : copy;
  await mkdir(game, { recursive: true });
  if (overlay) {
    // The lock names files from the fork root, upstream's own among them. The copy keeps that layout (#3676).
    for (const entry of (await readLock(cwd))?.assets ?? []) {
      if (entry.source !== 'vendored') continue;
      for (const { path } of [entry, ...(entry.files ?? [])]) {
        if (path.startsWith('ogm/')) continue;
        const original = childPath(files, path);
        await assertNoSymlinks(files, original);
        if (existsSync(original)) await cp(original, childPath(copy, path));
      }
    }
  }
  // TMPDIR can be below the gamebuilder checkout. Each source entry is copied independently.
  const ownTemporary = relative(cwd, temporary).split(sep)[0];
  for (const entry of await readdir(cwd, { withFileTypes: true })) {
    if (ignoredDirectories.has(entry.name) || entry.name === ownTemporary || entry.name.startsWith('.env')) continue;
    await cp(join(cwd, entry.name), join(game, entry.name), {
      recursive: true,
      filter: (path) => {
        const local = relative(cwd, path).split(sep).join('/');
        return !ignoredDirectories.has(basename(path)) && local !== 'public/a' && local !== 'public/assets';
      },
    });
  }
  const settings = join(cwd, '.gm/game.json');
  await assertNoSymlinks(cwd, settings);
  const gameSettings = await maybeRead(settings);
  if (gameSettings) {
    await mkdir(join(game, '.gm'));
    await writeFile(join(game, '.gm/game.json'), gameSettings);
  }
  return game;
}

async function portableScript(
  cwd: string,
  originalCwd: string,
  entry: string,
  assets: Awaited<ReturnType<typeof readPortableAssets>> | undefined,
) {
  const entryPath = childPath(cwd, entry);
  await assertNoSymlinks(cwd, entryPath);
  const nodePaths: string[] = [];
  for (let root = originalCwd; root !== dirname(root); root = dirname(root)) {
    nodePaths.push(join(root, 'node_modules'));
  }
  const manifests = new Set([cwd, originalCwd].map((root) => join(root, 'public/assets/manifest.json')));
  const result = await build({
    absWorkingDir: cwd,
    entryPoints: [entryPath],
    outfile: 'game.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2020',
    bundle: true,
    write: false,
    metafile: true,
    logLevel: 'silent',
    nodePaths,
    plugins: assets
      ? [
          {
            name: 'portable-asset-manifest',
            setup(builder) {
              builder.onLoad({ filter: /manifest\.json$/ }, ({ path }) => {
                if (!manifests.has(path)) return;
                // An imported manifest lives in game.js rather than in the assets/ directory.
                const contents = JSON.stringify(assets.manifest).replaceAll('"../files/', '"./files/');
                return { contents, loader: 'json' };
              });
            },
          },
        ]
      : [],
    define: {
      __GM_BUILD__: '"published"',
      'import.meta.env.DEV': 'false',
      'import.meta.env.PROD': 'true',
      'import.meta.env.MODE': '"production"',
    },
  });
  if (result.outputFiles.length !== 1 || Object.values(result.metafile.outputs).some(({ imports }) => imports.length)) {
    throw new Error(`${entry} must bundle into one self-contained game.js script`);
  }
  const code = result.outputFiles[0]!.text;
  if (/\/game-cache\.js|serviceWorker\s*\.\s*register/u.test(code)) {
    throw new Error(`${entry} still registers a hosted service worker`);
  }
  const withManifest = code.replace(/(["'])\/assets\/manifest\.json\1/gu, '"./assets/manifest.json"');
  return Buffer.from(localAssetReferences(withManifest, assets?.names ?? new Map(), './files/', entry));
}

async function writeGameIcon(cwd: string, out: string, logo?: string) {
  for (const path of ['media/icon.png', logo].filter((value): value is string => value !== undefined)) {
    for (const root of [join(cwd, 'public'), cwd]) {
      const source = childPath(root, path);
      await assertNoSymlinks(cwd, source);
      const bytes = await maybeRead(source);
      if (!bytes) continue;
      await sharp(bytes).resize(256, 256, { fit: 'contain', background: '#0000' }).png().toFile(out);
      return;
    }
  }
  throw new Error('Portable export requires a game-owned media/icon.png or declared logo');
}

export async function exportPortable(
  ctx: GmContext,
  options: { profile: Profile; out?: string; buildId?: string; save?: string },
) {
  const cwd = resolve(ctx.cwd);
  const { profile } = options;
  const tier = PROFILES[profile].assetTiers.at(-1);
  if (!tier) throw new Error(`The ${profile} profile has no asset tier`);
  const temporary = await mkdtemp(join(tmpdir(), 'ogm-portable-assets-'));
  let stage: string | undefined;
  try {
    const source = await privateGameSource(cwd, temporary);
    for (const input of ['gm.manifest.json', 'assets.lock.json', 'code-credits.json']) {
      await assertNoSymlinks(source, join(source, input));
    }
    const game = gameManifestSchema.parse(await readJson(join(source, 'gm.manifest.json')));
    const portable = game.portable;
    if (!portable?.targets.includes(profile)) throw new Error(`${game.id} does not declare the ${profile} target`);
    if (options.save && portable.kind !== 'rom') throw new Error('--save is only supported for GBA exports');
    const rights = await checkExportRights(ctx, source);
    const lock = await readLock(source);
    const credits = creditsFromLock(lock ?? { assets: [] }, readGameCodeCredits(source));
    let assets: Awaited<ReturnType<typeof readPortableAssets>> | undefined;
    if (portable.kind !== 'rom' && lock?.assets.length) {
      // Generated asset plans have no binding to the current lock. Build from the checked copy.
      await buildExportAssets(ctx, source, tier);
      assets = await readPortableAssets(source, tier, new Set(lock.assets.map(({ id }) => id)));
    }
    await checkExportProfile(ctx, source, profile);

    const files = new Map<string, Buffer>();
    let entry = 'game/game.js';
    let cart: Extract<typeof portable, { kind: 'rom' }>['rom'] | undefined;
    if (portable.kind === 'rom') {
      const path = childPath(source, portable.rom.file);
      await assertNoSymlinks(source, path);
      // Leave a terminator in the 100-byte ustar name field after adding the extension.
      const stem = basename(path, '.gba').replace(/ /gu, '-').replace(/^\.+/u, '').slice(0, 95);
      cart = { ...portable.rom, file: `${stem || 'game'}.gba` };
      entry = `game/${cart.file}`;
      const adjacent = `${path.slice(0, -4)}.srm`;
      if (!options.save) await assertNoSymlinks(source, adjacent);
      const saved = options.save ? await readFile(resolve(cwd, options.save)) : await maybeRead(adjacent);
      const sram = saved ?? Buffer.alloc(GBA_SRAM_BYTES, 0xff);
      if (sram.length !== GBA_SRAM_BYTES) throw new Error('A GBA save must contain 32,768 raw SRAM bytes');
      files.set(entry, await readFile(path));
      files.set(`${entry.slice(0, -4)}.srm`, sram);
    } else {
      files.set(entry, await portableScript(source, cwd, portable.entries?.[profile]?.entry ?? 'src/main.ts', assets));
      for (const [name, bytes] of assets?.files ?? []) files.set(`game/files/${name}`, bytes);
      if (assets) files.set('game/assets/manifest.json', Buffer.from(`${JSON.stringify(assets.manifest, null, 2)}\n`));
    }

    const fingerprint = createHash('sha256').update(JSON.stringify(game));
    for (const [path, bytes] of files) fingerprint.update(path).update(createHash('sha256').update(bytes).digest());
    const script = portable.kind === 'rom' ? undefined : portable;
    const render = script ? (script.render[profile] ?? script.render.default) : undefined;
    const budgets = script?.budgets ?? {};
    const manifest = portableBundleSchema.parse({
      standard: portable.standard,
      id: game.id,
      slug: game.id,
      title: game.title,
      sdk: game.sdk,
      buildId: options.buildId ?? `local-${fingerprint.digest('hex').slice(0, 16)}`,
      profile,
      kind: cart ? 'rom' : 'ogm',
      entry,
      ...(cart ? { rom: cart } : {}),
      requires: script?.entries?.[profile]?.requires ?? script?.requires ?? [],
      render: render
        ? { ...render, logical: render.logical ?? PROFILES[profile].logical }
        : { api: 'canvas2d-subset', logical: { w: 240, h: 160 }, fit: 'integer' },
      pad: script?.pad ?? {},
      budgets,
      scoreboards: game.scoreboards ?? [],
      saves: {
        enabled: game.saves,
        saveSchema: game.saveSchema ?? 0,
        ...(game.migratesFrom === undefined ? {} : { migratesFrom: game.migratesFrom }),
        maxBytes: MINI_SAVE_MAX_BYTES,
        manualSlots: game.manualSaveSlots ?? false,
      },
      text: script?.text ?? [],
      offlineModes: script?.offlineModes ?? [],
    });

    const outputDir = resolve(cwd, options.out ?? `export/${manifest.slug}-${manifest.buildId}-${profile}`);
    const outParent = dirname(outputDir);
    const assetsBudget =
      assets && profileBudgetReports(assets.plan).find((row) => row.profile === profile && row.tier === tier);
    const defaults = PROFILES[profile].budgets;
    const requested = budgets[profile];
    const limits = {
      ...defaults,
      ...Object.fromEntries(
        Object.entries(requested ?? {}).map(([metric, bytes]) => {
          const fallback = defaults[metric as keyof typeof defaults];
          return [metric, fallback === undefined ? bytes : Math.min(bytes, fallback)];
        }),
      ),
    };
    const bundleBytes = [...files.values()].reduce((bytes, file) => bytes + file.length, 0);
    const bootBytes = script ? files.get(entry)!.length + (assetsBudget?.bootBytes ?? 0) : null;
    const exceeded = (
      [
        ['bundle', bundleBytes, limits.bundle],
        ['boot', bootBytes, limits.boot],
      ] as const
    ).flatMap(([metric, bytes, limit]) =>
      bytes !== null && limit !== undefined && bytes >= limit
        ? [{ metric, bytes, limit, status: bytes >= limit * 1.25 ? 'fail' : 'warn' }]
        : [],
    );
    const failure = exceeded.find(({ status }) => status === 'fail');
    if (failure) throw new Error(`${profile} ${failure.metric} uses ${failure.bytes} bytes (limit ${failure.limit})`);
    const budget = { profile, tier, limits, bundleBytes, bootBytes, peakBytes: null, assets: assetsBudget, exceeded };
    await mkdir(outParent, { recursive: true });
    stage = await mkdtemp(join(outParent, '.ogm-portable-'));
    await mkdir(join(stage, 'media'));
    await writeGameIcon(source, join(stage, 'media/icon.png'), game.logo);
    for (const [path, bytes] of files) {
      const destination = join(stage, path);
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, bytes);
    }
    const rightsReport = {
      ...rights,
      assets: (lock?.assets ?? []).map(({ id, license, credit, rights }) => ({
        id,
        license,
        pack: credit?.pack,
        audience: rights.audience,
        redistribution: rights.redistribution,
      })),
    };
    for (const [name, value] of [
      ['portable.json', manifest],
      ['credits.json', credits],
      ['rights.json', rightsReport],
      ['budget-report.json', budget],
    ] as const) {
      await writeFile(join(stage, name), `${JSON.stringify(value, null, 2)}\n`);
    }
    // Reserve the name without touching a destination that already exists.
    await mkdir(outputDir);
    try {
      await rename(stage, outputDir);
    } catch (error) {
      await rmdir(outputDir);
      throw error;
    }
    return { outputDir, manifest, budget };
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true });
    await rm(temporary, { recursive: true, force: true });
  }
}
