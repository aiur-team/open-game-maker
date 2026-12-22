import { LIBRARY_INVENTORY_FILE } from '@ogm/asset-cards';

import { gameRelative } from '../game-relative.js';
import { ogmMetadataPath } from '../overlay.js';
import type { BoundaryFile, BoundaryInput } from '../types.js';

/** The verified hash payload is not a secret; leave all other original text visible to the scanners. */
export function scanText(input: BoundaryInput, file: BoundaryFile): string | undefined {
  const text = file.content;
  const expected = input.inventoryHashPayload;
  if (
    text === undefined ||
    expected === undefined ||
    text !== input.inventoryText ||
    gameRelative(file.path, undefined) !== ogmMetadataPath(input, LIBRARY_INVENTORY_FILE)
  )
    return text;
  const pattern = /(?<!\\)"hashes"\s*:\s*"([A-Za-z0-9+/=]*)"/gu;
  const match = pattern.exec(text);
  if (!match || match[1] !== expected || pattern.exec(text)) return text;
  const start = match.index + match[0].length - match[1].length - 1;
  return `${text.slice(0, start)}${text.slice(start + match[1].length)}`;
}
