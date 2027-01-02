import type { AppDeps } from '../app/types.js';
import { proofOf, storeProof } from './gate.js';
import { buildFilesHash } from './record.js';

/** Set with the first records; after that a missing key is a lost one (`record.ts`). */
const SINCE = 'input-check:since';

/**
 * Runs once, when an API with this check starts for the first time: whatever people could already play stays playable,
 * and is written down with that date. Every released build, so that a game can still go back, and main's newest build
 * where players get it without a release, which a listed game with a live one does not. A build made later has to pass.
 */
export function keepReleasedGames(deps: AppDeps, now = new Date()): number {
  if (deps.sqlite.prepare('SELECT 1 FROM app_meta WHERE key = ?').get(SINCE)) return 0;
  const builds = deps.sqlite
    .prepare<[], { gameId: string; buildId: string }>(
      `SELECT DISTINCT b.game_id AS gameId, b.id AS buildId FROM builds b
       WHERE b.status = 'tested' AND (
         EXISTS (SELECT 1 FROM releases r WHERE r.build_id = b.id AND r.game_id = b.game_id)
         OR EXISTS (SELECT 1 FROM branches br JOIN games g ON g.id = br.game_id
           WHERE br.game_id = b.game_id AND br.name = 'main' AND br.latest_build_id = b.id AND NOT (g.visibility = 'listed'
             AND EXISTS (SELECT 1 FROM releases live WHERE live.id = g.published_release_id))))`,
    )
    .all();
  const at = now.toISOString();
  deps.sqlite
    .transaction(() => {
      for (const { gameId, buildId } of builds)
        storeProof(deps, {
          ...{ kind: 'before', gameId, buildId, at, passed: true },
          files: buildFilesHash(deps, gameId, buildId),
        });
      deps.sqlite.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)').run(SINCE, at);
    })
    .immediate();
  deps.log({ event: 'input_check_since', at, builds: builds.length });
  return builds.length;
}

export type InputException = {
  gameId: string;
  slug: string;
  title: string;
  buildId: string;
  kind: 'before' | 'override';
  since: string;
  by?: string;
  reason?: string;
  /** Why it would fail today; missing until the API has played it. */
  faults?: string[];
};

/** The one list of what people play now without a pass. A game leaves it with its next version. */
export function inputExceptions(deps: AppDeps): InputException[] {
  const playable = deps.sqlite
    .prepare<[], { gameId: string; slug: string; title: string; buildId: string }>(
      `SELECT g.id AS gameId, COALESCE(g.slug, g.id) AS slug, g.title, b.id AS buildId FROM games g
       JOIN builds b ON b.game_id = g.id AND b.id = COALESCE(
         (SELECT r.build_id FROM releases r WHERE r.id = g.published_release_id),
         (SELECT br.latest_build_id FROM branches br WHERE br.game_id = g.id AND br.name = 'main'))
       WHERE g.delisted_at IS NULL AND g.test = 0 ORDER BY slug`,
    )
    .all();
  return playable.flatMap((game) => {
    const check = proofOf(deps, 'check', game.buildId);
    if (check?.passed) return [];
    const proof = proofOf(deps, 'override', game.buildId) ?? proofOf(deps, 'before', game.buildId);
    if (!proof || proof.kind === 'check' || proof.kind === 'parts') return [];
    const faults = check?.results
      ?.filter(({ verdict }) => verdict !== 'pass')
      .map(({ id, reason }) => `${id}: ${reason}`);
    return [
      {
        ...{ ...game, kind: proof.kind, since: proof.at },
        ...(proof.name ? { by: proof.name } : {}),
        ...(proof.reason ? { reason: proof.reason } : {}),
        ...(faults ? { faults } : {}),
      },
    ];
  });
}
