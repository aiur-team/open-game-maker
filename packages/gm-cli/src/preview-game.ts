import { basename, resolve } from 'node:path';
import { CommandError } from './command.js';

/** The relay verifies the token; its public claim selects the registered game, not the checkout's directory name. */
export function previewGame(root: string, game: string, token?: string, requested?: string): string {
  if (resolve(root) !== resolve(game)) {
    const slug = basename(game);
    if (requested && requested !== slug) throw new CommandError('requested game does not match the game folder');
    return slug;
  }
  let slug = requested;
  if (token) {
    try {
      const parts = token.split('.');
      if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error();
      const claim = (JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as { game?: unknown }).game;
      if (typeof claim !== 'string' || (slug && slug !== claim)) throw new Error();
      slug = claim;
    } catch {
      throw new CommandError('invalid game in scoped preview token');
    }
  }
  if (!slug || !/^[a-z0-9][a-z0-9-]{0,99}$/u.test(slug))
    throw new CommandError('standalone preview needs its registered game slug');
  return slug;
}
