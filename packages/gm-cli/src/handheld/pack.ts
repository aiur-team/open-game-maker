import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { portableBundleSchema, PROFILES } from '@ogm/contracts';
import {
  MINI_PAK_HARD_MAX_BYTES,
  OGMPAK_MANIFEST_FILE,
  ogmPakManifestSchema,
  pakPathSchema,
  type OgmPakManifest,
} from '@ogm/contracts/handheld';

import { readTar, writeTar, type TarMember } from './tar.js';

const miniBudget = PROFILES.mini.budgets.bundle!;
const metadataPath = 'portable.json';
const sizeOfSram = 32 * 1024;
const outerBundleFiles = ['credits.json', 'rights.json', 'budget-report.json'];
const outerBundleRoots = new Set([metadataPath, ...outerBundleFiles, 'media']);

type BundleFile = { path: string; source: string; size: number };
type Size = { path: string; bytes: number };

export function budgetVerdict(size: number, budget = miniBudget) {
  const limit = Math.min(MINI_PAK_HARD_MAX_BYTES, Math.floor(budget * 1.25));
  const level = size > limit ? 'fail' : size > budget ? 'warn' : 'ok';
  return { level, budget, limit } as const;
}

function payloadHash(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function checkPaths(paths: Iterable<string>): void {
  const seen = new Map<string, { path: string; directory: boolean }>();
  for (const path of paths) {
    if (!pakPathSchema.safeParse(path).success) throw new Error(`Invalid pak path: ${path}`);
    const parts = path.split('/');
    for (let end = 1; end <= parts.length; end++) {
      const prefix = parts.slice(0, end).join('/');
      const key = prefix.toLowerCase();
      const directory = end < parts.length;
      const existing = seen.get(key);
      if (existing && (!existing.directory || !directory || existing.path !== prefix)) {
        throw new Error(`Pak path collision: ${path} conflicts with ${existing.path}`);
      }
      seen.set(key, { path: prefix, directory });
    }
  }
}

async function bundleFiles(root: string): Promise<BundleFile[]> {
  if (!(await lstat(root)).isDirectory()) throw new Error('Mini bundle must be a directory');
  const files: BundleFile[] = [];
  async function walk(dir: string, parent: string) {
    for (const name of await readdir(dir)) {
      const relative = parent ? `${parent}/${name}` : name;
      if (parent === 'game' && outerBundleRoots.has(name.toLowerCase())) {
        throw new Error(`Pak path collision: ${relative} is reserved for outer bundle metadata or media`);
      }
      const source = join(dir, name);
      const stat = await lstat(source);
      if (stat.isDirectory()) await walk(source, relative);
      else if (stat.isFile()) {
        files.push({ path: relative.startsWith('game/') ? relative.slice(5) : relative, source, size: stat.size });
      } else throw new Error(`Bundle member must be a regular file or directory: ${relative}`);
    }
  }
  await walk(root, '');
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  checkPaths([OGMPAK_MANIFEST_FILE, 'game.json', ...files.map(({ path }) => path)]);
  return files;
}

async function readBundleFile({ source, size, path }: BundleFile): Promise<Buffer> {
  const handle = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size !== size) throw new Error(`Bundle member changed while packing: ${path}`);
    const bytes = Buffer.alloc(size);
    let position = 0;
    while (position < size) {
      const { bytesRead } = await handle.read(bytes, position, size - position, position);
      if (!bytesRead) throw new Error(`Bundle member changed while packing: ${path}`);
      position += bytesRead;
    }
    if ((await handle.stat()).size !== size) throw new Error(`Bundle member changed while packing: ${path}`);
    return bytes;
  } finally {
    await handle.close();
  }
}

function checkRom(manifest: OgmPakManifest): void {
  if (manifest.kind !== 'rom') return;
  const { file } = manifest.rom;
  if (file.includes('/') || !file.endsWith('.gba')) throw new Error(`Pak ROM must be a root .gba file: ${file}`);
  const save = `${file.slice(0, -4)}.srm`;
  if (manifest.files[save]?.size !== sizeOfSram)
    throw new Error(`Pak ROM save ${save} must be exactly ${sizeOfSram} bytes`);
}

function largestFiles(files: readonly BundleFile[]): Size[] {
  return [...files]
    .sort((a, b) => b.size - a.size)
    .slice(0, 10)
    .map(({ path, size }) => ({ path, bytes: size }));
}

export function describeBudget(
  verdict: ReturnType<typeof budgetVerdict>,
  size: number,
  largest: readonly Size[],
): string {
  const limit = verdict.level === 'fail' ? verdict.limit : verdict.budget;
  return `Mini pak payload is ${size} bytes, above ${limit} bytes. Largest files: ${largest.map(({ path, bytes }) => `${path} (${bytes} bytes)`).join(', ')}.`;
}

export async function packPak(bundleDir: string, outFile: string, identity?: { slug: string; sdk: string }) {
  const files = await bundleFiles(bundleDir);
  const portable = files.find(({ path }) => path === metadataPath);
  if (!portable || portable.source !== join(bundleDir, metadataPath) || portable.size > MINI_PAK_HARD_MAX_BYTES) {
    throw new Error('Mini bundle must have a root portable.json');
  }
  for (const name of outerBundleFiles) {
    if (!files.some(({ path, source }) => path === name && source === join(bundleDir, name))) {
      throw new Error(`Mini bundle must have a root ${name}`);
    }
  }
  const metadata = portableBundleSchema.parse(JSON.parse((await readBundleFile(portable)).toString('utf8')));
  if (metadata.profile !== 'mini') throw new Error(`Mini pak requires the mini profile, received ${metadata.profile}`);
  const slug = identity?.slug ?? metadata.slug;
  const sdk = identity?.sdk ?? metadata.sdk;
  const entryPath = metadata.entry.slice('game/'.length);
  // The tested publish snapshot knows the registered slug and the actual installed SDK version.
  const portableData: Record<string, unknown> = { ...metadata, slug, sdk, entry: entryPath };
  delete portableData.buildId;
  if (metadata.id.startsWith('g_')) delete portableData.id;
  const metadataBytes = Buffer.from(`${JSON.stringify(portableData)}\n`);
  portable.size = metadataBytes.length;
  const sizeBytes = files.reduce((total, file) => total + file.size, 0);
  const largest = largestFiles(files);
  const budget = Math.min(miniBudget, metadata.budgets.mini?.bundle ?? miniBudget);
  const verdict = budgetVerdict(sizeBytes, budget);
  if (verdict.level === 'fail') throw new Error(describeBudget(verdict, sizeBytes, largest));

  const entry = files.find(({ path }) => path === entryPath);
  if (!entry || entry.source !== join(bundleDir, metadata.entry))
    throw new Error(`Mini bundle is missing ${metadata.entry}`);
  const worker = metadata.kind === 'ogm' ? metadata.worker : undefined;
  if (worker && !files.some(({ path, source }) => path === worker && source === join(bundleDir, 'game', worker)))
    throw new Error(`Mini bundle is missing its declared worker game/${worker}`);

  const entries: TarMember[] = [];
  for (const file of files) {
    entries.push({ path: file.path, bytes: file === portable ? metadataBytes : await readBundleFile(file) });
  }
  const base = {
    v: 1,
    slug,
    title: metadata.title,
    profile: metadata.profile,
    standard: metadata.standard,
    sdk,
    icon: 'media/icon.png',
    files: Object.fromEntries(
      entries.map(({ path, bytes }) => [path, { size: bytes.length, sha256: payloadHash(bytes) }]),
    ),
    sizeBytes,
    scoreboards: metadata.scoreboards,
    saves: metadata.saves,
  };
  const game =
    metadata.kind === 'ogm'
      ? { kind: 'ogm', entry: entryPath, logical: metadata.render.logical ?? PROFILES.mini.logical }
      : { kind: 'rom', rom: metadata.rom };
  const manifest = ogmPakManifestSchema.parse({ ...base, ...game });
  checkRom(manifest);
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest)}\n`);
  if (manifestBytes.length > MINI_PAK_HARD_MAX_BYTES) throw new Error('Mini pak manifest exceeds the payload ceiling');
  const result = await writeTar(outFile, [{ path: OGMPAK_MANIFEST_FILE, bytes: manifestBytes }, ...entries]);
  return { manifest, pakSha256: result.sha256, pakBytes: result.size, largest, verdict };
}

export async function readPak(file: string) {
  const entries: TarMember[] = [];
  let manifest: OgmPakManifest | undefined;
  let manifestBytes: Buffer | undefined;
  const seen = new Set<string>();
  const hash = createHash('sha256');
  let pakBytes = 0;
  const archive = readTar(file, MINI_PAK_HARD_MAX_BYTES * 2, (bytes) => {
    hash.update(bytes);
    pakBytes += bytes.length;
  });
  for await (const member of archive) {
    if (!manifest) {
      if (member.path !== OGMPAK_MANIFEST_FILE || member.bytes.length > MINI_PAK_HARD_MAX_BYTES) {
        throw new Error(`Pak first member must be ${OGMPAK_MANIFEST_FILE}`);
      }
      manifest = ogmPakManifestSchema.parse(JSON.parse(member.bytes.toString('utf8')));
      manifestBytes = member.bytes;
      checkPaths([OGMPAK_MANIFEST_FILE, 'game.json', ...Object.keys(manifest.files)]);
      checkRom(manifest);
      continue;
    }
    if (seen.has(member.path) || !Object.hasOwn(manifest.files, member.path)) {
      throw new Error(`Unexpected or duplicate pak member: ${member.path}`);
    }
    const expected = manifest.files[member.path]!;
    if (member.bytes.length !== expected.size || payloadHash(member.bytes) !== expected.sha256) {
      throw new Error(`Pak member failed its size or SHA-256 check: ${member.path}`);
    }
    seen.add(member.path);
    entries.push(member);
  }
  if (!manifest || !manifestBytes) throw new Error('Pak manifest is missing');
  for (const path of Object.keys(manifest.files)) {
    if (!seen.has(path)) throw new Error(`Pak member is missing: ${path}`);
  }
  async function* payload() {
    yield* entries;
  }
  return { manifest, manifestBytes, entries: payload(), pakSha256: hash.digest('hex'), pakBytes };
}

export async function unpackPak(file: string, dir: string) {
  const { manifest, manifestBytes, entries, pakSha256, pakBytes } = await readPak(file);
  const target = await lstat(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (target && (!target.isDirectory() || (await readdir(dir)).length)) {
    throw new Error(`Pak destination must be an empty directory: ${dir}`);
  }
  const staging = await mkdtemp(join(dirname(dir), '.ogmpak-unpack-'));
  try {
    for await (const { path, bytes } of entries) {
      const destination = join(staging, path);
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, bytes, { flag: 'wx', mode: 0o644 });
    }
    await writeFile(join(staging, OGMPAK_MANIFEST_FILE), manifestBytes, { flag: 'wx', mode: 0o644 });
    await rename(staging, dir);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return { manifest, pakSha256, pakBytes };
}
