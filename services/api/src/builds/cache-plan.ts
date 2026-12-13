import { createHash, randomUUID } from 'node:crypto';
import { open, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, sep } from 'node:path';

import { cachePlanSchema, type CachePlan, type CachePlanEntry, type LoadPhase, type Tier } from '@ogm/contracts';
import { buildDir, putBlob, rewriteRootReferences } from '@ogm/games-host/layout';
import type { DisplayImage } from './display-images.js';

const CODE_EXTENSIONS = new Set(['.css', '.html', '.js', '.mjs']);
const TIERS = ['desktop', 'mobile', 'low'] as const satisfies readonly Tier[];

export class BuildCacheError extends Error {
  constructor(code: string) {
    super(code);
    this.name = 'BuildCacheError';
  }
}

export async function sharedBuildFileUrls(files: string, sourcePaths: string[]): Promise<Record<string, string>> {
  const plan = await readPlan(join(files, 'assets', 'cache-plan.json'), false);
  if (!plan) throw new BuildCacheError('cache_plan_missing');
  const wanted = new Set(sourcePaths);
  return Object.fromEntries(
    plan.entries
      .filter((entry) => entry.sourcePath && wanted.has(entry.sourcePath) && entry.url.startsWith('/a/'))
      .map((entry) => [entry.sourcePath!, entry.url]),
  );
}

export async function storeDisplayImageBlobs(
  root: string,
  build: string,
  images: Record<string, DisplayImage>,
): Promise<void> {
  const path = join(build, 'assets', 'cache-plan.json');
  const plan = await readPlan(path, false);
  if (!plan) throw new BuildCacheError('cache_plan_missing');
  const known = new Set(plan.entries.map(({ sha256 }) => sha256));
  const tiers = new Set(plan.tiers);
  for (const image of Object.values(images)) {
    for (const format of ['avif', 'webp', 'png'] as const) {
      for (const entry of image.sources[format]) {
        const file = basename(entry.path);
        const bytes = await readFile(join(build, entry.path));
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        if (file !== `${sha256}.${format}`) throw new BuildCacheError('display_image_address_mismatch');
        await putBlob(root, join(build, entry.path), file);
        if (known.has(sha256)) continue;
        plan.entries.push({
          sha256,
          url: `/a/${file}`,
          bytes: bytes.length,
          kind: 'sprite',
          phase: 'boot',
          tiers: ['*'],
        });
        for (const tier of tiers) {
          const boot = plan.totals[tier]?.boot;
          if (!boot) throw new BuildCacheError('cache_plan_invalid');
          boot.bytes += bytes.length;
          boot.files += 1;
        }
        known.add(sha256);
      }
    }
  }
  await writePlanAtomically(path, cachePlanSchema.parse(plan));
}

export async function completeBuildCache(input: {
  root: string;
  files: string;
  gameId: string;
  buildId: string;
  previousBuildId: string | null;
  sdkVersion: string;
  privateAssets?: boolean;
  uiLibrary?: string;
}): Promise<void> {
  const assetDirectory = join(input.files, 'a');
  const assetFiles = await fileNames(assetDirectory);
  const planFile = join(input.files, 'assets', 'cache-plan.json');
  const plan = (await readPlan(planFile, assetFiles.length === 0)) ?? emptyPlan(input.sdkVersion);

  await storeAssets(input.root, assetDirectory, assetFiles, plan, input.privateAssets === true);
  if (input.privateAssets) {
    await rewritePrivateManifest(input.files);
  } else {
    await rm(assetDirectory, { recursive: true, force: true });
  }

  const codeEntries = await codeFiles(
    input.files,
    input.root,
    input.privateAssets === true,
    input.gameId,
    input.buildId,
    input.uiLibrary !== undefined,
  );
  const entries = [
    ...plan.entries.filter(({ kind, sourcePath }) => kind !== 'code' && sourcePath === undefined),
    ...codeEntries,
  ];
  const completed: CachePlan = {
    ...plan,
    gameId: input.gameId,
    buildId: input.buildId,
    sdkVersion: input.sdkVersion,
    entries: input.privateAssets
      ? entries.map((entry) => ({
          ...entry,
          url: entry.sourcePath && entry.url.startsWith('/g/') ? entry.url : privateUrl(entry.url),
        }))
      : entries,
    totals: totalsFor(plan.tiers, entries),
  };
  if (input.previousBuildId) {
    completed.lineage = lineageFor(
      input.previousBuildId,
      await previousPlan(input.root, input.gameId, input.previousBuildId),
      completed,
    );
  } else {
    delete completed.lineage;
  }

  const parsed = cachePlanSchema.parse(completed);
  await writePlanAtomically(planFile, parsed);
}

async function writePlanAtomically(planFile: string, plan: CachePlan): Promise<void> {
  const temporary = `${planFile}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, 'wx');
    try {
      await handle.writeFile(`${JSON.stringify(plan, null, 2)}\n`);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, planFile);
    const directory = await open(dirname(planFile), 'r');
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  } finally {
    await rm(temporary, { force: true });
  }
}

async function readPlan(path: string, missingAllowed: boolean): Promise<CachePlan | null> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && missingAllowed) return null;
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new BuildCacheError('cache_plan_missing');
    throw error;
  }
  try {
    return cachePlanSchema.parse(JSON.parse(raw) as unknown);
  } catch {
    throw new BuildCacheError('cache_plan_invalid');
  }
}

async function previousPlan(root: string, gameId: string, buildId: string): Promise<CachePlan | null> {
  return readPlan(join(buildDir(root, gameId, buildId), 'assets', 'cache-plan.json'), true);
}

async function fileNames(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  if (entries.some((entry) => !entry.isFile())) throw new BuildCacheError('asset_directory_invalid');
  return entries.map(({ name }) => name).sort();
}

async function storeAssets(
  root: string,
  directory: string,
  files: string[],
  plan: CachePlan,
  privateAssets: boolean,
): Promise<void> {
  const planned = new Map(
    plan.entries
      .filter(({ url }) => url.startsWith('/a/'))
      .map((entry) => [entry.url.slice('/a/'.length), entry] as const),
  );
  if (planned.size !== files.length || files.some((file) => !planned.has(file))) {
    throw new BuildCacheError('cache_plan_assets_mismatch');
  }
  for (const file of files) {
    const source = join(directory, file);
    const bytes = await readFile(source);
    const entry = planned.get(file)!;
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256 !== entry.sha256 || !file.startsWith(`${sha256}.`) || bytes.length !== entry.bytes) {
      throw new BuildCacheError('cache_plan_assets_mismatch');
    }
    if (!privateAssets) await putBlob(root, source);
  }
}

function privateUrl(value: string): string {
  return value.startsWith('/a/') ? `../a/${value.slice(3)}` : value;
}

function privateValue(value: unknown): unknown {
  if (typeof value === 'string') return privateUrl(value);
  if (Array.isArray(value)) return value.map(privateValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [privateUrl(key), privateValue(child)]));
  }
  return value;
}

async function rewritePrivateManifest(files: string): Promise<void> {
  const path = join(files, 'assets', 'manifest.json');
  const raw = await readFile(path, 'utf8').catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
  if (raw !== null) await writeFile(path, `${JSON.stringify(privateValue(JSON.parse(raw) as unknown), null, 2)}\n`);
}

async function codeFiles(
  root: string,
  blobRoot: string,
  privateAssets: boolean,
  gameId: string,
  buildId: string,
  hasUiLibrary: boolean,
): Promise<CachePlanEntry[]> {
  // The export API reads the handheld package and receipt directly from the build.
  const relativePaths = (await walk(root, hasUiLibrary))
    .map((path) => relative(root, path).split(sep).join('/'))
    .filter((name) => name !== 'assets/cache-plan.json' && !name.startsWith('a/') && !name.startsWith('handheld/'));
  const addresses = new Map<string, CachePlanEntry>();
  const visiting = new Set<string>();
  /*
   * A module must keep one URL: an entry that lazy chunks import back (Vite's shared entry) was framed as /a/<hash>
   * from index.html and as its build path from the chunks, so the browser ran the game twice (#1260).
   */
  const cyclic = new Set<string>();
  const buildPath = (path: string) => `/g/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/${path}`;
  const visit = async (relativePath: string): Promise<CachePlanEntry> => {
    const existing = addresses.get(relativePath);
    if (existing) return existing;
    const source = join(root, relativePath);
    const extension = extname(source).slice(1).toLowerCase() || 'bin';
    if (!/^[a-z0-9]{1,12}$/u.test(extension)) throw new BuildCacheError('build_file_extension_invalid');
    const original = await readFile(source);
    let bytes = original;
    let privateAbsoluteAssets = false;
    if (privateAssets && (CODE_EXTENSIONS.has(extname(source)) || extname(source) === '.svg')) {
      const text = rewriteRootReferences(
        original.toString('utf8'),
        (value) =>
          value.replace(/^\/a\/([0-9a-f]{64}\.[a-z0-9]{1,12})(?=$|[?#])/u, (_match, name: string) => {
            privateAbsoluteAssets = true;
            return buildPath(`a/${name}`);
          }),
        extname(source) === '.css',
        ['.html', '.svg'].includes(extname(source)),
      );
      if (privateAbsoluteAssets) {
        bytes = Buffer.from(text);
        await writeFile(source, bytes);
      }
    }
    if (!privateAssets && (CODE_EXTENSIONS.has(extname(source)) || extname(source) === '.svg')) {
      if (visiting.has(relativePath)) throw new BuildCacheError('build_reference_cycle');
      visiting.add(relativePath);
      let text = original.toString('utf8');
      for (const target of relativePaths) {
        if (target === relativePath) continue;
        const relativeTarget = relative(dirname(join(root, relativePath)), join(root, target))
          .split(sep)
          .join('/');
        // Bundles also name files from the build root (`new URL('assets/x.json', document.baseURI)`), so the
        // root-relative forms count too, wherever the referring file sits.
        const forms = [relativeTarget, `./${relativeTarget}`, target, `./${target}`, `/${target}`];
        const references = [...new Set(forms)].filter((reference) => reference && text.includes(reference));
        if (!references.length) continue;
        let address: string;
        if (visiting.has(target)) {
          /* Every file still on the visit stack from the target on is in the cycle and takes its build path. */
          const stack = [...visiting];
          for (const member of stack.slice(stack.indexOf(target))) cyclic.add(member);
          address = buildPath(target);
        } else address = (await visit(target)).url;
        // One pass, longest form first: replacing `x.js` before `./x.js` left `.//a/<hash>.js` (#1197). A form
        // only matches where a path starts, so `manifest.json` never matches inside `assets/manifest.json`, which
        // left `assets//a/<hash>.json` in every bundle.
        const pattern = new RegExp(
          `(?<![\\w./-])(?:${[...references]
            .sort((a, b) => b.length - a.length)
            .map((reference) => reference.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
            .join('|')})`,
          'gu',
        );
        text = text.replace(pattern, () => address);
      }
      bytes = Buffer.from(text);
      visiting.delete(relativePath);
      await writeFile(source, bytes);
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const file = `${sha256}.${extension}`;
    const entry: CachePlanEntry = {
      sha256,
      url: privateAssets
        ? privateAbsoluteAssets
          ? buildPath(relativePath)
          : relativePath
        : cyclic.has(relativePath)
          ? buildPath(relativePath)
          : `/a/${file}`,
      sourcePath: relativePath,
      bytes: bytes.length,
      kind: CODE_EXTENSIONS.has(extname(source)) ? 'code' : fileKind(extension),
      phase: 'boot',
      tiers: ['*'],
    };
    addresses.set(relativePath, entry);
    if (!privateAssets) await putBlob(blobRoot, source, file);
    return entry;
  };
  for (const path of relativePaths) await visit(path);
  return [...addresses.values()].sort((left, right) => left.url.localeCompare(right.url));
}

function emptyPlan(sdkVersion: string): CachePlan {
  const phases = () => ({
    boot: { bytes: 0, files: 0 },
    ready: { bytes: 0, files: 0 },
    stream: { bytes: 0, files: 0 },
  });
  return {
    version: 1,
    gameId: '',
    buildId: '',
    built: new Date().toISOString(),
    sdkVersion,
    tiers: [...TIERS],
    entries: [],
    totals: { desktop: phases(), mobile: phases(), low: phases() },
  };
}

function fileKind(extension: string): CachePlanEntry['kind'] {
  if (['png', 'jpg', 'jpeg', 'webp', 'avif', 'svg'].includes(extension)) return 'sprite';
  if (['mp3', 'ogg', 'wav'].includes(extension)) return 'sfx';
  if (['glb', 'gltf'].includes(extension)) return 'model';
  if (['woff', 'woff2', 'ttf', 'otf'].includes(extension)) return 'font';
  return 'data';
}

async function walk(directory: string, skipGallery = false): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const paths: string[] = [];
  for (const entry of entries) {
    // A declared editor gallery is served on demand and is not part of the game startup cache.
    if (skipGallery && entry.name === 'ui-library') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) paths.push(...(await walk(path)));
    else if (entry.isFile()) paths.push(path);
  }
  return paths;
}

function totalsFor(tiers: CachePlan['tiers'], entries: CachePlanEntry[]): CachePlan['totals'] {
  const phaseTotals = (): Record<LoadPhase, { bytes: number; files: number }> => ({
    boot: { bytes: 0, files: 0 },
    ready: { bytes: 0, files: 0 },
    stream: { bytes: 0, files: 0 },
  });
  const totals: CachePlan['totals'] = {
    desktop: phaseTotals(),
    mobile: phaseTotals(),
    low: phaseTotals(),
  };
  for (const tier of new Set(tiers)) {
    const tierTotals = (totals[tier] ??= phaseTotals());
    for (const entry of entries) {
      if (!entry.tiers.includes('*') && !entry.tiers.includes(tier)) continue;
      tierTotals[entry.phase].bytes += entry.bytes;
      tierTotals[entry.phase].files += 1;
    }
  }
  return totals;
}

function lineageFor(previousBuildId: string, previous: CachePlan | null, current: CachePlan) {
  const previousHashes = new Set(previous?.entries.map(({ sha256 }) => sha256) ?? []);
  const currentHashes = new Set(current.entries.map(({ sha256 }) => sha256));
  const added = [...currentHashes].filter((sha256) => !previousHashes.has(sha256)).sort();
  const removed = [...previousHashes].filter((sha256) => !currentHashes.has(sha256)).sort();
  const tiers = new Set(current.tiers);
  const addedBytes = { desktop: 0, mobile: 0, low: 0, ...(tiers.has('mini') ? { mini: 0 } : {}) };
  for (const sha256 of added) {
    const matching = current.entries.filter((entry) => entry.sha256 === sha256);
    const bytes = matching[0]?.bytes ?? 0;
    if (matching.some((entry) => entry.bytes !== bytes)) throw new BuildCacheError('cache_plan_hash_size_mismatch');
    for (const tier of tiers) {
      if (matching.some((entry) => entry.tiers.includes('*') || entry.tiers.includes(tier))) {
        addedBytes[tier] = (addedBytes[tier] ?? 0) + bytes;
      }
    }
  }
  return { previousBuildId, added, removed, addedBytes };
}
