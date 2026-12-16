import { posix } from 'node:path';

/** Lock paths are relative to the selected game, even in a monorepo. */
export function gameRelative(path: string, gamePath: string | undefined): string {
  const normalized = posix.normalize(path.replaceAll('\\', '/'));
  if (gamePath === undefined) return normalized;
  const prefix = posix.normalize(gamePath.replaceAll('\\', '/')).replace(/\/+$/, '') + '/';
  return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized;
}
