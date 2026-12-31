import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import { assembleCorePin, type PinnedManifest } from './core-pin.js';
import { WORKSPACE_ROOT } from './files.js';
import { INSTANCE_PIN } from './instance-pin-record.js';

// Run by a standalone game's `scripts/bump-core.sh` from the core checkout at the target commit.
const [sha, target] = process.argv.slice(2);
if (!sha || !target) throw new Error('usage: bump-standalone <core sha> <game directory>');
const dir = resolve(target);
const vendored = await readdir(join(dir, INSTANCE_PIN.folder), { recursive: true, withFileTypes: true }).catch(
  (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  },
);
const instance = await Promise.all(
  vendored
    .filter((entry) => entry.isFile())
    .map(async (entry) => {
      const file = join(entry.parentPath, entry.name);
      return { path: file.slice(dir.length + 1), content: await readFile(file) };
    }),
);
const pin = await assembleCorePin({
  coreRoot: WORKSPACE_ROOT,
  manifest: JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as PinnedManifest,
  lock: await readFile(join(dir, 'pnpm-lock.yaml'), 'utf8'),
  instance,
});
if (pin.sha !== sha) throw new Error(`the core checkout is at ${pin.sha}, not ${sha}`);
await rm(join(dir, 'vendor', 'core'), { recursive: true, force: true });
for (const file of pin.files) {
  await mkdir(dirname(join(dir, file.path)), { recursive: true });
  await writeFile(join(dir, file.path), file.content);
}
await writeFile(join(dir, 'package.json'), `${JSON.stringify(pin.manifest, null, 2)}\n`);
await writeFile(join(dir, 'pnpm-lock.yaml'), pin.lock);
