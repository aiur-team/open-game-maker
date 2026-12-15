import { schema } from '@ogm/db';
import type { ChangeNote } from '@ogm/contracts';
import type { AppDeps } from '../app/types.js';
import { ReleaseError } from './errors.js';

type Impact = NonNullable<ChangeNote['impact']>;

function nextNumber(deps: AppDeps, gameId: string): number {
  const released =
    deps.sqlite
      .prepare<[string], { count: number }>('SELECT COUNT(*) AS count FROM releases WHERE game_id = ?')
      .get(gameId)?.count ?? 0;
  const reserved =
    deps.sqlite
      .prepare<[string], { highest: number | null }>(
        'SELECT MAX(number) AS highest FROM release_tag_reservations WHERE game_id = ?',
      )
      .get(gameId)?.highest ?? 0;
  return Math.max(released, reserved) + 1;
}

function increment(version: string, impact: Impact): string {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.exec(version);
  if (!match) throw new ReleaseError('invalid_release_version', 409);
  const [major, minor, patch] = match.slice(1).map(Number) as [number, number, number];
  if (![major, minor, patch].every(Number.isSafeInteger)) throw new ReleaseError('invalid_release_version', 409);
  const next = impact === 'major' ? major + 1 : impact === 'minor' ? minor + 1 : patch + 1;
  if (!Number.isSafeInteger(next)) throw new ReleaseError('invalid_release_version', 409);
  if (impact === 'major') return `${next}.0.0`;
  if (impact === 'minor') return `${major}.${next}.0`;
  return `${major}.${minor}.${next}`;
}

export function nextReleaseVersion(deps: AppDeps, gameId: string, impact: Impact): string {
  const previous = deps.sqlite
    .prepare<[string], { version: string }>('SELECT version FROM releases WHERE game_id = ? ORDER BY seq DESC LIMIT 1')
    .get(gameId)?.version;
  const reserved = new Set(
    deps.sqlite
      .prepare<[string], { version: string }>(
        "SELECT COALESCE(version, CAST(number AS TEXT) || '.0.0') AS version FROM release_tag_reservations WHERE game_id = ?",
      )
      .all(gameId)
      .map(({ version }) => version),
  );
  let next = previous ? increment(previous, impact) : '1.0.0';
  while (reserved.has(next)) next = increment(next, previous ? impact : 'major');
  return next;
}

/** Reserve before any remote tag is created, so an orphan never blocks the following release. */
export function reserveReleaseVersion(deps: AppDeps, gameId: string, impact: Impact): string {
  return deps.sqlite
    .transaction(() => {
      const version = nextReleaseVersion(deps, gameId, impact);
      deps.db
        .insert(schema.releaseTagReservations)
        .values({ gameId, number: nextNumber(deps, gameId), version })
        .run();
      return version;
    })
    .immediate();
}
