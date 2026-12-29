import { join } from 'node:path';

import type { CatalogAsset, ResolvedCard } from '@ogm/asset-cards';
import { isAtlasSpriteId } from '@ogm/asset-cards/lookup';
import type { AssetsLock, LockEntry } from '@ogm/contracts/assets';

import { EXIT, type GmContext } from '../command.js';
import { renderGameCredits } from '../credits.js';
import { upsertLock, writeGeneratedText, writeLock } from '../lock.js';
import { refusalsForUse } from '../rules.js';
import { removeReplacedCopies } from '../vendored-copies.js';
import { assetOf, cardOf, download, lockOf, requireApp, type LockAnswer } from './catalogue.js';
import { writeStandIn } from './stand-in.js';
import { hasOriginal, keep, originalPath, standInAdvice } from './store.js';

type Accepted = { id: string; card: ResolvedCard; existing?: LockEntry; entry: LockEntry; reason?: string };
type Options = {
  /** The folder of the game's lock. */
  folder: string;
  /** The folder that holds the game's vendored files. */
  files: string;
  lock: AssetsLock;
  visibility: 'public' | 'private';
  exception?: string;
  partial: boolean;
};

const refused = (id: string, rule: string, detail: string) =>
  `${id}  ${rule}  ${detail}. Try: gm assets search <words> for another asset`;

/** Gets the files of an asset here: its originals where the setting allows it, else the stand-in, else neither. */
async function fetchFiles(ctx: GmContext, downloads: string, lock: LockAnswer, asset: CatalogAsset) {
  const { entry } = lock;
  const files = [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])];
  const missing: typeof files = [];
  for (const file of files) if (!(await hasOriginal(downloads, entry.id, file))) missing.push(file);
  if (missing.length === 0) return 'original';
  if (!lock.original) return (await writeStandIn(ctx, downloads, lock, asset)) ? 'stand-in' : 'none';
  /* Each whole file stays, so an interrupted download goes on where it broke off. */
  for (const { path, sha256 } of missing)
    await keep(originalPath(downloads, entry.id, path), await download(ctx, entry.id, sha256));
  return 'original';
}

/**
 * `gm assets use` on a machine without the library: the app writes the lock entry, with the caller's rights. The files
 * come first and the lock last, so a download that breaks off leaves the game as it was.
 */
export async function useFromApp(ctx: GmContext, ids: string[], options: Options): Promise<number> {
  const downloads = requireApp(ctx);
  const refusals: string[] = [];
  const notes: string[] = [];
  const accepted: Accepted[] = [];
  const checked: { lock: LockAnswer; asset: CatalogAsset; item: Accepted }[] = [];
  for (const id of ids) {
    if (isAtlasSpriteId(id)) {
      refusals.push(refused(id, 'unknown-id', 'Pixel Art Atlas rows need the asset library on this machine'));
      continue;
    }
    const asset = await assetOf(ctx, id);
    const lock = asset ? await lockOf(ctx, id) : { rule: 'unknown-id', detail: 'the catalogue has no such asset' };
    if (!asset || !('entry' in lock)) {
      const { rule, detail } = lock as { rule: string; detail: string };
      refusals.push(refused(id, rule, detail));
      continue;
    }
    const card = cardOf(asset, lock.entry.meta);
    const rules = { placeholder: false, visibility: options.visibility };
    const found = refusalsForUse(card, options.lock, { ...rules, exception: options.exception });
    if (found.length > 0) {
      refusals.push(...found.map(({ rule, detail }) => refused(id, rule, detail)));
      continue;
    }
    const outside = refusalsForUse(card, options.lock, rules).some(({ rule }) => rule === 'family-mismatch');
    const existing = options.lock.assets.find((entry) => entry.id === id);
    /* When the game loads the asset is the game's own choice, and this command is run again to get an original. */
    const phase = existing?.phase ? { phase: existing.phase } : {};
    const entry = { ...lock.entry, ...phase, added: existing?.added ?? lock.entry.added };
    checked.push({
      lock,
      asset,
      item: { id, card, existing, entry, ...(outside ? { reason: options.exception } : {}) },
    });
  }
  if (refusals.length === 0 || options.partial)
    for (const { lock, asset, item } of checked) {
      const have = await fetchFiles(ctx, downloads, lock, asset);
      if (have === 'none') {
        const detail = `its licence keeps the original at the studio, and a ${item.entry.path.split('.').at(-1)} file like this has no stand-in`;
        refusals.push(`${item.id}  missing-file  ${detail}. Try: gm assets search <words> --rights cc0`);
        continue;
      }
      if (have === 'stand-in') notes.push(`${item.id}  stand-in  ${standInAdvice(item.id)}`);
      accepted.push(item);
    }
  if (accepted.length > 0 && (refusals.length === 0 || options.partial)) await record(ctx, accepted, options);
  else notes.length = 0;
  [...refusals, ...notes].forEach(ctx.err);
  ctx.emit('assets.use', { ids, refused: refusals.length });
  return refusals.length > 0 ? EXIT.usage : EXIT.ok;
}

async function record(ctx: GmContext, accepted: Accepted[], options: Options): Promise<void> {
  let { lock } = options;
  for (const { id, entry, reason } of accepted) {
    lock = upsertLock(lock, entry);
    if (reason) ctx.emit('assets.family_exception', { id, reason });
  }
  const credits = renderGameCredits(options.folder, lock);
  await writeLock(options.folder, lock);
  await writeGeneratedText(join(options.folder, 'CREDITS.md'), credits);
  await removeReplacedCopies(options.files, lock, accepted, new Map());
}
