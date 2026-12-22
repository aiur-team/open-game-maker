import { readFileSync } from 'node:fs';
import { setImmediate as nextTurn } from 'node:timers/promises';

import { buildFromFiles } from './build.js';
import type { CardIndex } from './types.js';

export type FindCards = (ids: readonly string[]) => Promise<CardIndex>;

function readCard(file: string): { id?: unknown; card_type?: unknown } | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as { id?: unknown; card_type?: unknown } | null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/**
 * Look up cards by id. Each answer is the card index of these files, with only the collections and the cards asked for.
 * Checking every card against the schema took minutes on a busy host (#3417), so only the answer's cards are checked.
 */
export async function findCards(root: string, files: readonly string[]): Promise<FindCards> {
  const collections: string[] = [];
  const cards = new Map<unknown, string[]>();
  for (const file of files) {
    await nextTurn();
    const card = readCard(file);
    if (card?.card_type === 'collection') collections.push(file);
    else if (cards.has(card?.id)) cards.get(card?.id)!.push(file);
    else cards.set(card?.id, [file]);
  }
  return (ids) => buildFromFiles(root, [...collections, ...[...new Set(ids)].flatMap((id) => cards.get(id) ?? [])]);
}
