import { randomUUID } from 'node:crypto';
import { copyFile, link, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';

import { validateCard } from '@ogm/contracts';

import { UsageError } from './command.js';
import { sha256 } from './sprite-forge.js';

/**
 * The generated library under `<assets-root>/sets/<set>/`: `gm sprite-forge promote` and `gm assets promote` both write
 * a collection card, an exclusive `<version>/extracted/<slug>/` folder and a linked asset card here.
 */

/** A valid asset-card template supplied with a promotion. */
export async function cardTemplate(path: string, help: string) {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new UsageError(`missing or invalid card template ${path}`, help);
  }
  const parsed = validateCard(value);
  if (!parsed.ok) throw new UsageError(`invalid card template: ${parsed.errors.join('; ')}`, help);
  return parsed.card;
}

export type GeneratedCopy = { from: string; to: string; sha256: string; changed: string };

/**
 * Write one promoted asset: verified file copies and text files into a new asset folder, then the card. Never replaces
 * an existing asset or a collection card with different metadata; a failure removes the partial folder.
 */
export async function writeGeneratedAsset(options: {
  root: string;
  set: string;
  version: string;
  slug: string;
  collectionText: string;
  cardText: string;
  copies: GeneratedCopy[];
  texts: Array<{ to: string; text: string }>;
}): Promise<void> {
  const { root, set, version, slug, collectionText } = options;
  const sets = join(root, 'sets');
  await mkdir(sets, { recursive: true });
  const realSets = await realpath(sets);
  if (realSets !== join(await realpath(root), 'sets')) throw new Error('sets directory escapes the library');
  const setDir = join(realSets, set);
  await mkdir(setDir, { recursive: true });
  if ((await realpath(setDir)) !== setDir) throw new Error('generated set is a symbolic link');
  const collectionPath = join(setDir, 'collection.card.json');
  try {
    await writeFile(collectionPath, collectionText, { flag: 'wx' });
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code !== 'EEXIST' ||
      (await readFile(collectionPath, 'utf8')) !== collectionText
    )
      throw new Error('generated collection already exists with different metadata', { cause: error });
  }
  const extracted = join(setDir, version, 'extracted');
  const cards = join(setDir, 'cards');
  await mkdir(extracted, { recursive: true });
  await mkdir(cards, { recursive: true });
  const realSet = await realpath(setDir);
  for (const directory of [extracted, cards]) {
    if ((await realpath(directory)) !== directory || !directory.startsWith(`${realSet}${sep}`))
      throw new Error('generated asset directory escapes its set');
  }
  const destination = join(extracted, slug);
  const stagedCard = join(cards, `.sprite-forge-${randomUUID()}.tmp`);
  await mkdir(destination); // exclusive; never replace an existing asset
  try {
    for (const copy of options.copies) {
      const target = join(destination, copy.to);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(copy.from, target);
      if ((await sha256(target)) !== copy.sha256) throw new Error(copy.changed);
    }
    for (const text of options.texts) await writeFile(join(destination, text.to), text.text, { flag: 'wx' });
    await writeFile(stagedCard, options.cardText, { flag: 'wx' });
    await link(stagedCard, join(cards, `${slug}.card.json`));
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  } finally {
    await rm(stagedCard, { force: true });
  }
}
