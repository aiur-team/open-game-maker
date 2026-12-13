import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

const TOPS = ['packs', 'inspiration', 'sets'];

/** Compare the legacy input list only when there is no usable directory-stamp sidecar. */
export function legacyInputsUnchanged(root: string, db: DatabaseSync, built: number): boolean {
  function list(path: string, recursive = false): string[] {
    try {
      return readdirSync(join(root, path), { recursive }) as string[];
    } catch {
      return [];
    }
  }
  function* cardFiles() {
    for (const top of TOPS) {
      for (const id of list(top).sort()) {
        const base = join(top, id);
        if (list(base).includes('collection.card.json')) yield join(base, 'collection.card.json');
        const cards = join(base, 'cards');
        if (list(cards).includes('.indexignore')) continue;
        for (const name of list(cards, true)
          .filter((file) => file.endsWith('.card.json'))
          .sort())
          yield join(cards, name);
      }
    }
  }
  const files = cardFiles();
  const inputs = db.prepare("SELECT item.value FROM meta, json_each(meta.value) AS item WHERE meta.key = 'inputs'");
  for (const { value } of inputs.iterate()) {
    if (typeof value !== 'string' || files.next().value !== value) return false;
    try {
      if (Math.floor(statSync(join(root, value)).mtimeMs) > built) return false;
    } catch {
      return false;
    }
  }
  return files.next().done === true;
}
