import { basename, resolve } from 'node:path';
import { overlayDirectory } from '@ogm/contracts/overlay-layout';
import { CommandError, UsageError } from './command.js';
import { workspaceRoot } from './outbox.js';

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

/** Overlay previews require the standalone host build path, never the instance-folder dispatcher. */
export function previewWorkspaceRoot(cwd: string, env: NodeJS.ProcessEnv): string {
  const root = workspaceRoot(cwd, env);
  if (overlayDirectory(root))
    throw new UsageError(
      'gm preview does not support OGM overlay games',
      'use gm publish <registered-slug> --sha <commit> on the private registered host checkout',
    );
  return root;
}
