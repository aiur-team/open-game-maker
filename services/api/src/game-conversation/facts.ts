import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { daemonRowForRepo } from '../jobs/daemons.js';
import { published } from '../releases/release-response.js';

export type GameFacts = { title: string; decisions?: string; release?: { version: string; notes: string[] } };

const DECISIONS_MAX = 6_000;
const NOTES_MAX = 10;

// The game's design record, `docs/<slug>/decisions.md` in its daemon checkout; absent when either is missing.
async function decisions(deps: AppDeps, game: typeof schema.games.$inferSelect): Promise<string | undefined> {
  if (!game.slug || !/^[a-z0-9][a-z0-9-]*$/u.test(game.slug) || !game.githubOwner || !game.githubRepo) return;
  const daemon = daemonRowForRepo(deps.db, `${game.githubOwner}/${game.githubRepo}`);
  if (!daemon) return;
  const text = await readFile(join(daemon.checkoutPath, 'docs', game.slug, 'decisions.md'), 'utf8').catch(() => '');
  return text.trim() ? text.trim().slice(0, DECISIONS_MAX) : undefined;
}

function release(deps: AppDeps, gameId: string): GameFacts['release'] {
  try {
    const live = published(deps, gameId);
    return { version: live.version, notes: live.changelog.items.slice(0, NOTES_MAX).map(({ text }) => text) };
  } catch {
    return undefined;
  }
}

/** The short design facts a conversation turn is grounded in: title, decisions and the live release's notes. */
export async function gameFacts(deps: AppDeps, gameId: string): Promise<GameFacts> {
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game) throw new Error('conversation_game_not_found');
  const [design, live] = [await decisions(deps, game), release(deps, gameId)];
  return { title: game.title, ...(design ? { decisions: design } : {}), ...(live ? { release: live } : {}) };
}
