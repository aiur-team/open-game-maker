import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

/** Complete synthetic inventory for the small asset-card fixture, never a real host library. */
export function fixtureAssetInventory(root: string): void {
  const packs: Array<{ id: string; version: string; files: number }> = [];
  const packsRoot = join(root, 'packs');
  for (const entry of readdirSync(packsRoot, { withFileTypes: true }).filter((item) => item.isDirectory())) {
    const id = entry.name;
    const pack = join(packsRoot, id);
    const collection = join(pack, 'collection.card.json');
    const card = existsSync(collection) ? JSON.parse(readFileSync(collection, 'utf8')) : {};
    const version = card.collection_info?.version ?? (id === 'kenney-mini-dungeon' ? '2.0' : id === 'synty-polygon-goblin-war-camp' ? 'v3' : '1');
    const extracted = join(pack, version, 'extracted');
    mkdirSync(extracted, { recursive: true });
    const lines: string[] = [];
    const scan = (folder: string) => {
      for (const item of readdirSync(folder, { withFileTypes: true })) {
        const path = join(folder, item.name);
        if (item.isDirectory()) scan(path);
        else if (item.isFile()) {
          const bytes = readFileSync(path);
          const sha256 = createHash('sha256').update(bytes).digest('hex');
          lines.push(`${sha256}  ${bytes.length}  ${relative(extracted, path).split(sep).join('/')}`);
        }
      }
    };
    scan(extracted);
    writeFileSync(join(pack, version, 'hash-manifest.txt'), lines.length ? `${lines.join('\n')}\n` : '');
    const path = join(pack, 'pack.json');
    const manifest = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
    manifest.id = id;
    manifest.current = version;
    manifest.versions = { [version]: { extracted_files: lines.length } };
    writeFileSync(path, JSON.stringify(manifest));
    packs.push({ id, version, files: lines.length });
  }
  const inspiration = [{ id: 'profantasy-cartographers-annual' }];
  const manifest = join(root, 'private/hash-manifests/profantasy-cartographers-annual-illustrative.txt');
  mkdirSync(dirname(manifest), { recursive: true });
  writeFileSync(manifest, '');
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs, inspiration }));
}
