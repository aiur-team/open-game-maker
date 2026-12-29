import type { AppDeps } from '../app/types.js';

const OUTSIDE = 'outside-code:';

/**
 * From its first change on, a game counts as holding code from outside (#4698), however that change is merged: every
 * later build of it is made and played as closed off as the change itself. Gives whether the game was marked just now.
 */
export const markOutsideCode = ({ sqlite }: Pick<AppDeps, 'sqlite'>, gameId: string): boolean =>
  sqlite.prepare("INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, 'true')").run(OUTSIDE + gameId).changes > 0;

export const unmarkOutsideCode = ({ sqlite }: Pick<AppDeps, 'sqlite'>, gameId: string): void =>
  void sqlite.prepare('DELETE FROM app_meta WHERE key = ?').run(OUTSIDE + gameId);

export const holdsOutsideCode = ({ sqlite }: Pick<AppDeps, 'sqlite'>, gameId: string): boolean =>
  sqlite.prepare('SELECT 1 FROM app_meta WHERE key = ?').get(OUTSIDE + gameId) !== undefined;
