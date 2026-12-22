import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { anyFileGrants, GRANTED_GAMES_SQL, reliesOnFileGrants, type GrantedGame } from '@ogm/asset-cards/host-grants';
import { githubCheckoutRepository } from '@ogm/contracts/repository-binding';

import type { GmContext } from './command.js';
import { hostEnv } from './commands/publish/index.js';
import type { Refusal } from './rules.js';

function checkoutRepository(source: string): string | undefined {
  try {
    const args = ['-C', source, 'remote', 'get-url', 'origin'];
    return githubCheckoutRepository(
      execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
    );
  } catch {
    return undefined;
  }
}

function registeredGames(ctx: GmContext, home: string, repository: string): GrantedGame[] {
  const data = hostEnv(ctx, home).OGM_DATA_DIR;
  if (!data || !existsSync(join(data, 'ogm.sqlite3'))) return [];
  const db = new DatabaseSync(join(data, 'ogm.sqlite3'), { readOnly: true });
  try {
    return db
      .prepare(`${GRANTED_GAMES_SQL} WHERE lower(g.github_owner || '/' || g.github_repo) = ?`)
      .all(repository) as GrantedGame[];
  } finally {
    db.close();
  }
}

/**
 * Files the host granted to a private game must not leave it in an export (#3660). Only the host holds the grants and
 * the record of past ones, so it refuses here; a source without a known repository could be any game with a grant.
 */
export function grantedExportRefusals(ctx: GmContext): Refusal[] {
  // `gm publish` decides this on the host before it exports in its sandbox.
  if (ctx.stagedAssetsRoot) return [];
  const home = ctx.home ?? homedir();
  const repository = checkoutRepository(ctx.inventorySourceRoot ?? ctx.cwd);
  if (
    !anyFileGrants(home, repository) &&
    !(repository && registeredGames(ctx, home, repository).some((game) => reliesOnFileGrants(home, game)))
  )
    return [];
  const detail = repository
    ? 'the host grants this private game files that must not leave it, or it serves a build that may hold some. Remove those files from the game and its host grant file, run gm publish, then export'
    : 'this source has no GitHub origin and the host grants files to a private game. Export from the game checkout';
  return [{ code: 'rights', rule: 'export', id: 'host file grants', detail }];
}
