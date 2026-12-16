import { gameRelative } from './game-relative.js';
import type { LockTransitionInput } from './pinned-files.js';
import type { BoundaryInput } from './types.js';

export function libraryCandidates(
  input: BoundaryInput,
): Array<{ id: string; path: string; sha256: string; bytes?: number }> {
  const transition = input as LockTransitionInput;
  const prior = new Set(
    (transition.baseLockfile?.assets ?? [])
      .filter((entry) => (entry.source ?? 'vendored') === 'vendored')
      .flatMap((entry) => [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])])
      .map((file) => `${gameRelative(file.path, undefined)}\0${file.sha256}`),
  );
  const changes = new Map(input.files.map((file) => [gameRelative(file.path, input.gamePath), file]));
  const unchanged = new Map((transition.unchangedPinnedFiles ?? []).map((file) => [file.path, file]));
  const candidates = new Map<string, { id: string; path: string; sha256: string; bytes?: number }>();
  for (const entry of input.lockfile?.assets ?? []) {
    if ((entry.source ?? 'vendored') !== 'vendored') continue;
    for (const file of [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])]) {
      const path = gameRelative(file.path, undefined);
      const change = changes.get(path);
      if (change?.status === 'removed') continue;
      if (
        input.mode === 'diff' &&
        !change &&
        (!('baseLockfile' in transition) || prior.has(`${path}\0${file.sha256}`))
      ) {
        continue;
      }
      const bytes = change?.bytes ?? unchanged.get(path)?.bytes;
      candidates.set(`${entry.id}\0${path}\0${file.sha256}`, {
        id: entry.id,
        path,
        sha256: file.sha256,
        ...(bytes === undefined ? {} : { bytes }),
      });
    }
  }
  return [...candidates.values()];
}
