import { lstatSync, mkdirSync, readlinkSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * The chats' own Codex home (#3500). The shared `~/.codex` holds state databases of hundreds of megabytes that make a
 * Codex thread take ~105 s to start, past the turn deadline; a home holding only a link to the shared login starts in
 * seconds. Codex refreshes the login in place, so a link stays current where a copy would go stale (#986).
 */
export function conversationCodexHome(home = homedir()): string {
  const dir = join(home, '.local/state/ogm/conversation-codex');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const link = join(dir, 'auth.json');
  let login: string;
  try {
    login = realpathSync(join(home, '.codex/auth.json'));
  } catch {
    return dir; // No shared login: Codex refuses the turn, as it would on ~/.codex.
  }
  try {
    if (lstatSync(link).isFile()) return dir; // A login placed here by hand wins.
    if (readlinkSync(link) === login) return dir;
  } catch {
    /* no link yet */
  }
  rmSync(link, { force: true });
  symlinkSync(login, link);
  return dir;
}
