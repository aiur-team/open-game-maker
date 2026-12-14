import { execFileSync } from 'node:child_process';

/** A screen and reference box identify a measured control across candidate captures. */
function keys(raw: string, skipRetired: boolean): string[] {
  const entries: unknown = JSON.parse(raw);
  if (!Array.isArray(entries)) throw new Error('profile manifest must be an array');
  return entries
    .filter(
      (entry: unknown) =>
        !skipRetired || !entry || typeof entry !== 'object' || (entry as Record<string, unknown>).retired !== true,
    )
    .map((entry: unknown) => {
      if (!entry || typeof entry !== 'object') throw new Error('invalid profile entry');
      const value = entry as Record<string, unknown>;
      if (
        typeof value.screen !== 'string' ||
        !Array.isArray(value.refBox) ||
        value.refBox.length !== 4 ||
        value.refBox.some((n: unknown) => typeof n !== 'number' || !Number.isFinite(n))
      )
        throw new Error('profile identity needs a screen and reference box');
      return JSON.stringify([value.screen, value.refBox]);
    });
}

export function removedProfileKeys(root: string, path: string, base: string): string[] {
  const read = (ref: string) => execFileSync('git', ['show', `${ref}:${path}`], { cwd: root, encoding: 'utf8' });
  const previous = keys(read(base), true);
  const current = keys(read('HEAD'), false);
  for (const key of current) {
    const index = previous.indexOf(key);
    if (index >= 0) previous.splice(index, 1);
  }
  return previous;
}
