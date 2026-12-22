import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Write the host's grant file for one made-up game, the way an operator would. Returns its path. */
export function writeHostGrants(
  home: string,
  game: { gameId: string; slug: string; repo: string },
  grants: { path: string; sha256: string; allow: string; basis?: string | undefined }[],
): string {
  const folder = join(home, '.config/ogm/blob-grants', createHash('sha256').update(game.repo).digest('hex'));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, `${game.gameId}.json`);
  const files = grants.map((grant) => ({ basis: 'made-up game, private play', ...grant }));
  writeFileSync(path, JSON.stringify({ version: 1, ...game, blobs: [], files }), { mode: 0o600 });
  return path;
}
