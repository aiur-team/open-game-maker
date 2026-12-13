import { readFileSync } from 'node:fs';

import { SupportedGamesCatalog } from '@ogm/contracts';

import { CommandError } from '../command.js';

export function loadSupportedGamesCatalog(path: string): SupportedGamesCatalog {
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new CommandError('cannot read the supported-games catalog as JSON');
  }
  const result = SupportedGamesCatalog.safeParse(input);
  if (!result.success) {
    const field = result.error.issues[0]?.path.join('.') || 'root';
    throw new CommandError(`invalid supported-games catalog at ${field}`);
  }
  return result.data;
}
