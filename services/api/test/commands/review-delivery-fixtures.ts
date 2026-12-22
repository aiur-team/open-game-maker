import { schema } from '@ogm/db';
import type { Decision } from '@ogm/aiur-client';
import { eq } from 'drizzle-orm';
import { vi } from 'vitest';
import { makeDeps } from '../helpers.js';

export function acceptedReviewAnswer(item: Decision, principal: string) {
  const answer = vi.fn(async () => {
    const sent = answer.mock.calls.at(-1)![1] as { response: string };
    item.answer = { custom_response: sent.response, actor: { kind: 'operator', id: principal } };
  });
  return answer;
}

export function bindDaemon(deps: ReturnType<typeof makeDeps>, gameId: string) {
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get()!;
  const port = 23456 + deps.db.select().from(schema.gameDaemons).all().length;
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: game.slug!,
      repo: `${game.githubOwner}/${game.githubRepo}`,
      checkoutPath: '/tmp/fixture',
      unit: 'fixture',
      envFile: '/tmp/fixture.env',
      port,
      status: 'running',
      createdAt: '2026-01-01T00:00:00Z',
    })
    .onConflictDoNothing()
    .run();
}

export function previewDelivery<T extends { deps: ReturnType<typeof makeDeps> }>(fixture: T, gameId: string): T {
  bindDaemon(fixture.deps, gameId);
  fixture.deps.registry.trackerTicket = async (_repo, ticket) => ({
    ticket,
    title: 'Ticket',
    labels: [],
    closedAt: null,
    updatedAt: null,
    outcome: '',
    url: 'https://example.test',
  });
  return fixture;
}

export function configured(deps: ReturnType<typeof makeDeps>, gameId = 'game') {
  const repo = { owner: 'owner', name: 'repo' };
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  const slug = game?.slug ?? 'test-game';
  if (game)
    deps.db
      .update(schema.games)
      .set({ githubOwner: repo.owner, githubRepo: repo.name })
      .where(eq(schema.games.id, gameId))
      .run();
  else
    deps.db
      .insert(schema.games)
      .values({
        id: gameId,
        ownerId: 'creator',
        title: 'Test',
        slug,
        githubOwner: repo.owner,
        githubRepo: repo.name,
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: '2026-01-01T00:00:00Z',
      })
      .run();
  bindDaemon(deps, gameId);
  deps.config.coreRepo = repo;
  deps.registry.trackerTicket = async (_repo, ticket) => ({
    ticket,
    title: 'Ticket',
    labels: [],
    closedAt: null,
    updatedAt: null,
    outcome: '',
    url: 'https://example.test',
  });
  return deps;
}
