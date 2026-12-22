import { realpathSync } from 'node:fs';

import { StandalonePublishBinding } from '@ogm/contracts/publish-binding';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import { daemonRowForGame } from '../jobs/daemons.js';

export function parsePublishBinding(encoded: string): StandalonePublishBinding {
  try {
    if (encoded.length > 8192 || !/^[A-Za-z0-9_-]+$/u.test(encoded)) throw new Error();
    return StandalonePublishBinding.parse(JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')));
  } catch {
    throw new HttpError(400, 'invalid_publish_binding');
  }
}

export function assertPublishBinding(db: Db, binding: StandalonePublishBinding): void {
  const game = db.select().from(schema.games).where(eq(schema.games.id, binding.gameId)).get();
  const daemon = game && daemonRowForGame(db, game.id);
  try {
    if (
      !game ||
      game.slug !== binding.slug ||
      game.githubPath !== binding.repoPath ||
      game.repoVisibility !== binding.repoVisibility ||
      `${game.githubOwner}/${game.githubRepo}`.toLowerCase() !== binding.repo.toLowerCase() ||
      !daemon ||
      daemon.port !== binding.daemonPort ||
      realpathSync(daemon.checkoutPath) !== binding.checkout
    )
      throw new Error();
  } catch {
    throw new HttpError(409, 'publish_binding_changed');
  }
}
