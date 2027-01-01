import { schema } from '@ogm/db';
import { and, eq, isNotNull } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { noteAttention } from '../builds/attention.js';
import { heldSaves } from '../forks/replaced-saves.js';
import { HttpCommitClient } from '../releases/commit-client.js';
import { filesOf } from './files.js';
import { offerDropper, offerLander } from './offers.js';
import { byRelease } from './released.js';
import { pauses, reasonOf, TOO_LONG_MS, type CommitOptions } from './retry.js';
import { versionCommitter } from './versions.js';
import type { WaitingSave } from './waiting.js';

const { games, uncommittedSaves } = schema;

/**
 * Commits what was saved in the editor to each game's repository (#4912). The save itself never waits for it: what
 * can't be committed is tried again until it can, and after an hour the operator is told, once.
 */
export function editorCommitter(deps: Pick<AppDeps, 'db' | 'log'>, options: CommitOptions) {
  const { db } = deps;
  const { commit, now = Date.now, tell = (text) => noteAttention(deps, text) } = options;
  const paused = pauses(now);

  /** Why it couldn't be committed; undefined when it was. */
  async function commitSaves(
    gameId: string,
    saves: readonly WaitingSave[],
    unreleased: { unreleased?: true },
  ): Promise<string | undefined> {
    let refusal: string | undefined;
    try {
      const all = saves.map((save) => filesOf(db, save));
      const files = all.flatMap((each) => each.files);
      const removed = all.flatMap((each) => each.removed);
      refusal = reasonOf(await commit.execute({ kind: 'save_editor_files', gameId, files, removed, ...unreleased }));
    } catch (error) {
      return (error as Error).message;
    }
    if (refusal === undefined) {
      for (const { kind, id, save } of saves)
        db.delete(uncommittedSaves)
          .where(
            and(
              eq(uncommittedSaves.gameId, gameId),
              eq(uncommittedSaves.kind, kind),
              eq(uncommittedSaves.id, id),
              eq(uncommittedSaves.save, save),
            ),
          )
          .run();
      return undefined;
    }
    if (saves.length === 1) return refusal;
    /* One that is refused doesn't hold up the others. */
    const refusals: string[] = [];
    for (const save of saves) {
      const reason = await commitSaves(gameId, [save], unreleased);
      if (reason !== undefined) refusals.push(reason);
    }
    return refusals.length ? refusals.join('; ') : undefined;
  }

  async function tellIfLate(gameId: string, reason: string): Promise<void> {
    const waiting = db.select().from(uncommittedSaves).where(eq(uncommittedSaves.gameId, gameId)).all();
    const late = waiting.filter(({ since }) => now() - Date.parse(since) >= TOO_LONG_MS);
    if (late.every(({ toldAt }) => toldAt !== null)) return;
    const told = await tell(
      `editor saves of game ${gameId} have waited over an hour for their commit (${late.length}): ${reason.slice(0, 300)}`,
    );
    if (told)
      db.update(uncommittedSaves)
        .set({ toldAt: new Date(now()).toISOString() })
        .where(eq(uncommittedSaves.gameId, gameId))
        .run();
  }

  return async function commitWaiting(only?: string): Promise<void> {
    const waiting = db
      .select({ save: uncommittedSaves, game: games })
      .from(uncommittedSaves)
      .innerJoin(games, eq(games.id, uncommittedSaves.gameId))
      /* A game without a repository has nowhere to commit to. */
      .where(
        and(
          ...[isNotNull(games.githubRepo), isNotNull(games.githubPath)],
          only === undefined ? undefined : eq(games.id, only),
        ),
      )
      .all();
    for (const game of new Map(waiting.map((each) => [each.game.id, each.game])).values()) {
      const gameId = game.id;
      if (paused.holds(gameId)) continue;
      const held = heldSaves(db, gameId);
      const saves = waiting.map(({ save }) => save).filter((save) => save.gameId === gameId && !held(save));
      const { ready, unreleased } = byRelease(db, game, saves);
      const reasons = [
        ready.length ? await commitSaves(gameId, ready, {}) : undefined,
        /* The commit service also refuses these when the repository turns out to be public. */
        unreleased.length && game.repoVisibility === 'private'
          ? await commitSaves(gameId, unreleased, { unreleased: true })
          : undefined,
      ].filter((each) => each !== undefined);
      const reason = reasons.length ? reasons.join('; ') : undefined;
      if (reason === undefined) {
        paused.worked(gameId);
        continue;
      }
      paused.failed(gameId);
      deps.log({ event: 'editor_commit_failed', gameId, reason });
      await tellIfLate(gameId, reason);
    }
  };
}

export function startEditorCommits(deps: AppDeps): () => void {
  const { commitInternalUrl, commitServiceToken } = deps.config;
  const commit = new HttpCommitClient(commitInternalUrl, commitServiceToken);
  const rounds = [
    editorCommitter(deps, { commit }),
    versionCommitter(deps, { commit }),
    offerLander(deps, { commit }),
    offerDropper(deps, { commit }),
  ];
  const failed = (error: unknown) => deps.log({ event: 'editor_commit_error', reason: (error as Error).message });
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void (async () => {
      for (const round of rounds) await round().catch(failed);
      busy = false;
    })();
  }, 5_000);
  timer.unref();
  return () => clearInterval(timer);
}
