import type { AppDeps } from '../app/types.js';
import { proofOf, storeProof } from './gate.js';
import { buildFilesHash, type InputProof } from './record.js';

// What is kept of checks that proved nothing yet, also over a restart of the API (#4902): how often a build was tried,
// and the parts it passed. Both count only for the same files and the same version of the check.

type Results = NonNullable<InputProof['results']>;
type Build = { gameId: string; buildId: string };
type Tries = { times: number; at: number; files: string; version: number; results?: Results };

const triesKey = (buildId: string) => `input-tries:${buildId}`;

/** How often this build was played without a result, whatever files it had then. */
export function triesOf(deps: AppDeps, buildId: string): Tries | undefined {
  const row = deps.sqlite
    .prepare<[string], { value: string }>('SELECT value FROM app_meta WHERE key = ?')
    .get(triesKey(buildId));
  return row && (JSON.parse(row.value) as Tries);
}

/** The same for the files and the check of today: none when either has changed since. */
export function triesNow(deps: AppDeps, { gameId, buildId }: Build, version: number): Tries | undefined {
  const tries = triesOf(deps, buildId);
  return tries?.version === version && tries.files === buildFilesHash(deps, gameId, buildId) ? tries : undefined;
}

/** Counts one more try without a result and answers how many there are now. */
export function countTry(deps: AppDeps, build: Build, version: number, at: number, results?: Results): number {
  const times = (triesNow(deps, build, version)?.times ?? 0) + 1;
  const files = buildFilesHash(deps, build.gameId, build.buildId);
  const value: Tries = { times, at, files, version, ...(results ? { results } : {}) };
  deps.sqlite
    .prepare('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .run(triesKey(build.buildId), JSON.stringify(value));
  return times;
}

export const forgetTries = (deps: AppDeps, buildId: string): void =>
  void deps.sqlite.prepare('DELETE FROM app_meta WHERE key = ?').run(triesKey(buildId));

/** The parts that passed with these files. Signed like a proof, but it clears nothing: only a whole check does. */
export function partsPassed(deps: AppDeps, buildId: string, files: string, version: number): Results {
  const kept = proofOf(deps, 'parts', buildId);
  /* A build from before builds had a plan says nothing about its files. */
  if (!kept || !files || kept.files !== files || kept.version !== version) return [];
  return (kept.results ?? []).filter(({ verdict }) => verdict === 'pass');
}

export function keepParts(
  deps: AppDeps,
  { gameId, buildId }: Build,
  files: string,
  version: number,
  results: Results,
): void {
  const passed = results.filter(({ verdict }) => verdict === 'pass');
  storeProof(deps, {
    ...{ kind: 'parts', gameId, buildId, files, version, passed: false, results: passed },
    at: new Date().toISOString(),
  });
}
