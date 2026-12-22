import type { Db } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import { findGameBySlugOrId } from '../games/slug.js';

export function existingOperatorRegistration(
  db: Db,
  body: { slug: string; createOnly?: true; repo: { owner: string; name: string; path: string } },
) {
  const existing = findGameBySlugOrId(db, body.slug);
  if (
    existing &&
    (body.createOnly ||
      existing.slug !== body.slug ||
      existing.githubOwner?.toLowerCase() !== body.repo.owner.toLowerCase() ||
      existing.githubRepo?.toLowerCase() !== body.repo.name.toLowerCase() ||
      existing.githubPath !== body.repo.path)
  )
    throw new HttpError(409, 'game_slug_taken');
  return existing;
}
