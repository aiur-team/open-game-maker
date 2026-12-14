import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, sep } from 'node:path';

import type { OfflineFiles } from '@gm/host/offline-frame';
import { cachePlanSchema } from '@ogm/contracts/assets';

const METADATA = new Set([
  'index.html',
  'manifest.json',
  'credits.json',
  'assets.lock.json',
  'design/design.json',
  'assets/manifest.json',
  'assets/cache-plan.json',
]);
const TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
};
const ASSET = /^a\/[0-9a-f]{64}\.[a-z0-9]+$/u;
const ARCHIVE_BUDGET = 300 * 1024 * 1024;

export async function stageOfflineInputs(
  dist: string,
  stage: string,
): Promise<{ files: OfflineFiles; buildId?: string }> {
  if (!(await lstat(dist)).isDirectory()) throw new Error('Offline export requires a built directory');
  const root = await realpath(dist);
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files: OfflineFiles = Object.create(null);
  let inputBytes = 0;

  for (const entry of entries) {
    const source = join(entry.parentPath, entry.name);
    const path = relative(root, source).split(sep).join('/');
    if (entry.isSymbolicLink()) throw new Error(`Symbolic links are not export inputs: ${path}`);
    if (!entry.isFile() || path.split('/').some((part) => part.startsWith('.')) || /[\\?#%\p{Cc}]/u.test(path))
      continue;
    if (path.startsWith('a/') && !ASSET.test(path)) {
      if (ASSET.test(path.replace(/\.br$/u, ''))) continue;
      throw new Error(`The build contains an unrecognized asset path: ${path}`);
    }
    if (!METADATA.has(path) && !ASSET.test(path) && !/\.(?:m?js|css|wasm)$/u.test(path)) continue;
    if (!(await realpath(source)).startsWith(`${root}${sep}`))
      throw new Error(`Export input is outside the build: ${path}`);
    const opened = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stats = await opened.stat();
      inputBytes += stats.size;
      if (!stats.isFile() || inputBytes > ARCHIVE_BUDGET) throw new Error('Offline web inputs must fit within 300 MiB');
      const bytes = await opened.readFile();
      if (bytes.length !== stats.size) throw new Error(`The build changed while reading ${path}`);
      const output = join(stage, path);
      await mkdir(dirname(output), { recursive: true });
      await writeFile(output, bytes, { flag: 'wx' });
      if (!['index.html', 'assets.lock.json'].includes(path)) {
        files[`/${path}`] = {
          contentType: TYPES[extname(path)] ?? 'application/octet-stream',
          base64: bytes.toString('base64'),
        };
      }
    } finally {
      await opened.close();
    }
  }

  const inventory = Object.fromEntries(
    Object.entries(files).sort(([left], [right]) => left.localeCompare(right, 'en')),
  );
  if (!Object.hasOwn(files, '/assets/cache-plan.json')) {
    if (Object.keys(files).some((path) => path.startsWith('/a/')))
      throw new Error('The build has assets and no cache plan');
    return { files: inventory };
  }
  const plan = cachePlanSchema.parse(JSON.parse(await readFile(join(stage, 'assets/cache-plan.json'), 'utf8')));
  const verified = new Set<string>();
  for (const entry of plan.entries) {
    const path = entry.url.replace(/^\.\.\//u, '').replace(/^\//u, '');
    if (!ASSET.test(path)) throw new Error(`Invalid asset inventory URL ${entry.url}`);
    const file = files[`/${path}`];
    if (!file) throw new Error(`The build is missing its planned offline asset ${path}`);
    const bytes = Buffer.from(file.base64, 'base64');
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (sha !== entry.sha256 || !path.startsWith(`a/${sha}.`) || bytes.length !== entry.bytes) {
      throw new Error(`Offline asset does not match the cache plan: ${path}`);
    }
    verified.add(`/${path}`);
  }
  for (const path of Object.keys(files)) {
    if (path.startsWith('/a/') && !verified.has(path))
      throw new Error(`Offline asset is absent from the cache plan: ${path}`);
  }
  return { files: inventory, buildId: plan.buildId };
}
