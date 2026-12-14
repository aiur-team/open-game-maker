import { lstat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

import type { ResolvedCard } from './types.js';

/** Only directories with unambiguous ownership can supply pack-rights file-only entries. */
export async function unclaimedDirectories(
  packRoot: string,
  version: string,
  cards: readonly ResolvedCard[],
  files: AsyncIterable<string>,
): Promise<Set<string> | undefined> {
  try {
    await lstat(join(packRoot, 'cards', '.indexignore'));
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return;
  }
  const refs = new Map<string, number>();
  let processed = 0;
  for (const card of cards) {
    if (++processed % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    if (!card.id.endsWith(`@${version}`) || !card.source?.files.length) return;
    for (const file of card.source.files) {
      const path = file.path;
      if (!path || isAbsolute(path) || path.includes('\\') || path.split('/').includes('..')) return;
      refs.set(path, 0);
    }
  }
  const owned = new Set<string>();
  for await (const file of files) {
    if (++processed % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    const parts = file.split('/');
    for (let at = 0; at < parts.length; at++) {
      const suffix = parts.slice(at).join('/');
      if (refs.has(suffix)) {
        refs.set(suffix, refs.get(suffix)! + 1);
        owned.add(parts.length > 1 ? parts[0]! : '');
      }
    }
  }
  if ([...refs.values()].some((count) => count !== 1)) return;
  return owned;
}

export function isUnclaimedFile(path: string, owned: ReadonlySet<string>): boolean {
  for (const directory of owned) if (!directory || path === directory || path.startsWith(`${directory}/`)) return false;
  return true;
}
