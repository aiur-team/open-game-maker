import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [root, version, pakManifestPath] = process.argv.slice(2);
const files = {};

async function metadata(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { sha256: hash.digest('hex'), size: (await stat(path)).size };
}

async function recordFiles(relative) {
  for (const entry of (await readdir(join(root, relative), { withFileTypes: true })).sort((a, b) =>
    a.name < b.name ? -1 : Number(a.name > b.name),
  )) {
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    const path = join(root, name);
    if (entry.isDirectory()) {
      await recordFiles(name);
    } else {
      if (!entry.isFile()) throw new Error(`Unsupported file in runtime: ${name}`);
      files[name] = await metadata(path);
    }
  }
}

async function writeManifest(path, files) {
  const manifest = { v: 1, version, target: 'miyoo-mini', files };
  await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx', mode: 0o644 });
}

await recordFiles('');
const runtimeManifestPath = join(root, 'runtime.json');
await writeManifest(runtimeManifestPath, files);
if (pakManifestPath) {
  files['runtime.json'] = await metadata(runtimeManifestPath);
  const ledger = Object.fromEntries(
    Object.keys(files)
      .sort()
      .map((name) => [`OGM/runtime/${version}/${name}`, files[name]]),
  );
  await writeManifest(pakManifestPath, ledger);
}
