import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** An asset of the pack `addKitPack` makes: name it to put that pack in a game's inventory. */
export const KIT_ASSET = 't1:kit/item@1';

/** Makes `root` a library of one complete pack, and returns the pack's only file so that a test can change it. */
export function addKitPack(root: string, content = 'kit item'): string {
  const file = join(root, 'packs/kit/1/extracted/item.txt');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  const sha256 = createHash('sha256').update(content).digest('hex');
  writeFileSync(join(root, 'packs/kit/1/hash-manifest.txt'), `${sha256}  ${Buffer.byteLength(content)}  item.txt\n`);
  const versions = { '1': { extracted_files: 1 } };
  writeFileSync(join(root, 'packs/kit/pack.json'), JSON.stringify({ id: 'kit', current: '1', versions }));
  const packs = [{ id: 'kit', version: '1', files: 1 }];
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs, inspiration: [] }));
  return file;
}
