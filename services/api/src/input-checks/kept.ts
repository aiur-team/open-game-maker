import type { AppDeps } from '../app/types.js';
import { proofOf, storeProof } from './gate.js';
import { buildFilesHash, type InputProof } from './record.js';

// What is kept of checks that proved nothing yet, also over a restart of the API (#4902): how often a build was tried,
// and the parts it passed. Both count only for the same files and the same version of the check.

type Results = NonNullable<InputProof['results']>;
type Build = { gameId: string; buildId: string };
type Tries = {
  gameId: string;
  times: number;
  at: number;
  files: string;
  version: number;
  results?: Results;
  /** The last run stopped for another build's sake. That was no try, and the next run goes on to its end. */
  gaveWay?: boolean;
};

const triesKey = (buildId: string) => `input-tries:${buildId}`;

/** How often this build was played without a result, with the files and the check of today: none when either changed. */
export function triesOf(deps: AppDeps, buildId: string, version?: number): Tries | undefined {
  const row = deps.sqlite
    .prepare<[string], { value: string }>('SELECT value FROM app_meta WHERE key = ?')
    .get(triesKey(buildId));
  if (!row) return undefined;
  const tries = JSON.parse(row.value) as Tries;
  const same = version === undefined || tries.version === version;
  return same && tries.files === buildFilesHash(deps, tries.gameId, buildId) ? tries : undefined;
}

/** Counts one more try without a result, unless the run gave way, and answers how many there are now. */
export function countTry(
  deps: AppDeps,
  build: Build,
  version: number,
  { at, results, gaveWay }: { at: number; results?: Results | undefined; gaveWay: boolean },
): number {
  const times = (triesOf(deps, build.buildId, version)?.times ?? 0) + (gaveWay ? 0 : 1);
  const files = buildFilesHash(deps, build.gameId, build.buildId);
  const value: Tries = { gameId: build.gameId, times, at, files, version, gaveWay, ...(results && { results }) };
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
