import type { ChangeBuild, ChangePublish, ChangeRefusal, ChangeWork } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, desc, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { cleared } from '../input-checks/gate.js';
import { inputCheckStatus } from '../input-checks/run.js';
import { picturesIn } from './pictures.js';

type Deps = Pick<AppDeps, 'sqlite'>;
type Kind = ChangeWork['kind'];
type Work = { commit: string; at: string; tries: number; refusal?: Omit<ChangeRefusal, 'pictures'> };

/** What the studio does with one change from outside (#4698). Kept in `app_meta` under the game and the change. */
export type ChangeRecord = {
  gameId: string;
  change: number;
  ticket: number;
  /** Every commit this change ever had: their previews stay with the game's editors. */
  commits: string[];
  preview: Work & { state: 'waiting' | 'building' | 'checking' | 'ready' | 'failed'; buildId?: string };
  publish?: Work & { state: 'waiting' | 'building' | 'failed' };
};

const PREFIX = 'outside-change:';
const keyOf = (gameId: string, change: number) => `${PREFIX}${gameId}:${change}`;
/** A host that stopped in the middle of a build gives it up after this time; one that keeps failing is told so. */
export const BUILD_MS = 4 * 60 * 60_000;
export const BUILD_TRIES = 3;

export function changeRecords({ sqlite }: Deps): ChangeRecord[] {
  return sqlite
    .prepare<[string, string], { value: string }>('SELECT value FROM app_meta WHERE key >= ? AND key < ? ORDER BY key')
    .all(PREFIX, `${PREFIX}\u{10FFFF}`)
    .map(({ value }) => JSON.parse(value) as ChangeRecord);
}

const write = ({ sqlite }: Deps, key: string, value: string): void =>
  void sqlite
    .prepare('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .run(key, value);

export const saveChange = (deps: Deps, record: ChangeRecord): void =>
  write(deps, keyOf(record.gameId, record.change), JSON.stringify(record));

export function changeRecord({ sqlite }: Deps, gameId: string, change: number): ChangeRecord | undefined {
  const row = sqlite
    .prepare<[string], { value: string }>('SELECT value FROM app_meta WHERE key = ?')
    .get(keyOf(gameId, change));
  return row && (JSON.parse(row.value) as ChangeRecord);
}

/** Whether a preview was built from a change that came from outside. */
export const isChangeCommit = (deps: Deps, gameId: string, sha: string): boolean =>
  changeRecords(deps).some((record) => record.gameId === gameId && record.commits.includes(sha));

export function requestPreview(
  deps: Deps,
  at: { gameId: string; change: number; ticket: number; commit: string },
): void {
  const { gameId, change, ticket, commit } = at;
  const known = changeRecord(deps, gameId, change);
  const waits = known && known.preview.commit === commit && known.preview.state !== 'failed';
  /* Handed in again after its answer was lost. */
  if (waits) return;
  const commits = [...new Set([...(known?.commits ?? []), commit])];
  const preview = { commit, at: new Date().toISOString(), tries: 0, state: 'waiting' as const };
  saveChange(deps, { gameId, change, ticket, commits, preview });
}

/** Takes the next build for the host: first one that players wait for, then the oldest preview. */
export function nextWork(deps: AppDeps, now = Date.now()): ChangeWork | undefined {
  const open = (work: Work & { state: string }) =>
    work.state === 'waiting' || (work.state === 'building' && now - Date.parse(work.at) > BUILD_MS);
  const waiting = changeRecords(deps).flatMap((record) =>
    (['publish', 'preview'] as const).flatMap((kind) => {
      const work = record[kind];
      if (!work || !open(work) || (kind === 'publish' && mainBuild(deps, record))) return [];
      return [{ record, kind, work }];
    }),
  );
  waiting.sort((a, b) => b.kind.localeCompare(a.kind) || a.work.at.localeCompare(b.work.at));
  for (const { record, kind, work } of waiting) {
    const { gameId, change } = record;
    const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
    const gone = !game || game.delistedAt !== null;
    if (gone || work.tries >= BUILD_TRIES) {
      const detail = gone ? 'the game is gone' : `the build did not end ${BUILD_TRIES} times`;
      refuseWork(deps, record, kind, { check: 'studio build', detail });
      continue;
    }
    Object.assign(work, { state: 'building', at: new Date(now).toISOString(), tries: work.tries + 1 });
    saveChange(deps, record);
    return { gameId, slug: game.slug ?? gameId, change, kind, commit: work.commit };
  }
  return undefined;
}

export function refuseWork(deps: Deps, record: ChangeRecord, kind: Kind, refusal: ChangeRefusal): void {
  Object.assign(record[kind]!, { state: 'failed', refusal });
  saveChange(deps, record);
}

/** The build of main that holds the published change. */
function mainBuild(deps: AppDeps, { gameId, publish }: ChangeRecord) {
  if (!publish) return undefined;
  return deps.db
    .select({ id: schema.builds.id })
    .from(schema.builds)
    .where(
      and(
        eq(schema.builds.gameId, gameId),
        eq(schema.builds.gitSha, publish.commit),
        eq(schema.builds.status, 'tested'),
      ),
    )
    .orderBy(desc(schema.builds.createdAt))
    .get();
}

export function publishState(deps: AppDeps, record: ChangeRecord): ChangePublish | undefined {
  const { publish } = record;
  if (!publish) return undefined;
  const { commit } = publish;
  const buildId = mainBuild(deps, record)?.id;
  if (!buildId) return { commit, state: publish.state, ...(publish.refusal ? { refusal: publish.refusal } : {}) };
  const release = deps.db
    .select({ version: schema.releases.version })
    .from(schema.releases)
    .where(and(eq(schema.releases.gameId, record.gameId), eq(schema.releases.buildId, buildId)))
    .orderBy(desc(schema.releases.seq))
    .get();
  if (release) return { commit, state: 'published', buildId, version: release.version };
  if (publish.state === 'failed') return { commit, state: 'failed', buildId, refusal: publish.refusal! };
  if (cleared(deps, buildId)) return { commit, state: 'built', buildId };
  const check = inputCheckStatus(deps, buildId);
  if (check.state === 'not_playable_here')
    return { commit, state: 'failed', buildId, refusal: { check: 'input check', detail: NOT_PLAYED } };
  if (check.state !== 'failed') return { commit, state: 'checking', buildId };
  const refusal = { check: 'input check', detail: faultsOf(check.results), pictures: picturesIn(deps, buildId) };
  return { commit, state: 'failed', buildId, refusal };
}

export const NOT_PLAYED = 'the studio could not play this build; ask whoever runs it';
/** What the check itself found, by the way of playing: `mouse: "New Game" is still on the screen`. */
export const faultsOf = (results: readonly { id: string; verdict: string; reason: string }[]): string =>
  results
    .filter(({ verdict }) => verdict !== 'pass')
    .map(({ id, reason }) => `${id}: ${reason}`)
    .join('\n')
    .slice(0, 2_000);

/** The build whose pictures belong to what was refused last. */
export function refusedBuild(deps: AppDeps, record: ChangeRecord): string | undefined {
  return record.publish ? mainBuild(deps, record)?.id : record.preview.buildId;
}

export function changeWork(deps: AppDeps, game: GameRow, record: ChangeRecord | undefined) {
  if (!record) return {};
  const { ticket, preview } = record;
  const { commit, state, buildId, refusal } = preview;
  const query = new URLSearchParams({ build: buildId ?? '', preview: String(ticket) });
  const build: ChangeBuild = {
    ...{ commit, state },
    ...(state === 'ready' && buildId ? { preview: `/g/${encodeURIComponent(game.id)}/review-play-test?${query}` } : {}),
    ...(refusal ? { refusal: { ...refusal, ...(buildId ? { pictures: picturesIn(deps, buildId) } : {}) } } : {}),
  };
  const publish = publishState(deps, record);
  return { build, ...(publish ? { publish } : {}) };
}

/** The preview that has waited longest to be played; one that the host could not play rests in between. */
export function nextPreviewToPlay(deps: Deps, now: number, restMs: number): ChangeRecord | undefined {
  return changeRecords(deps)
    .filter(({ preview }) => preview.state === 'checking')
    .filter(({ preview }) => preview.tries === 0 || now - Date.parse(preview.at) >= restMs)
    .sort((a, b) => a.preview.at.localeCompare(b.preview.at))[0];
}
