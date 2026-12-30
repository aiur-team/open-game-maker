import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { addAllowedUser } from '../src/auth/allow-list.js';
import { createPromotions } from '../src/review-rounds/promotion.js';
import { getRound, postRound } from '../src/review-rounds/store.js';
import { agentFixture, OTHERS_GAME } from './agents.fixture.js';
import { signIn } from './auth-helpers.js';

const card = `/games/${OTHERS_GAME}/review-rounds/round-12`;

/** A creator-edit card on a game of `other`; `user` is a maker with Edit on it. Nobody here owns the instance. */
async function setup() {
  const world = await agentFixture();
  const { deps, user, other, send } = world;
  deps.config.instanceOwnerId = 'someone-else';
  deps.db
    .update(schema.games)
    .set({ visibility: 'listed', githubOwner: 'example', githubRepo: 'games', githubPath: 'games/demo' })
    .where(eq(schema.games.id, OTHERS_GAME))
    .run();
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId: OTHERS_GAME, email: user.email, access: 'edit', updatedBy: other.id, updatedAt: '2026-12-29' })
    .run();
  postRound(deps.db, {
    ...{ id: 'round-12', gameId: OTHERS_GAME, track: 'creator-edit-12', ticket: '12', round: 1 },
    ...{ phase: 'mock', category: 'art', sha: 'a'.repeat(40), postedAt: new Date().toISOString() },
    media: JSON.stringify([{ kind: 'build', ref: 'live-round-12' }]),
  });
  const calls: string[] = [];
  const releases = createPromotions(deps, {
    github: async (method, path) => {
      calls.push(`${method} ${path}`);
      return [];
    },
    gm: async () => ({ code: 1, stdout: '' }),
  });
  const approve = async (headers: Record<string, string>) => {
    const { status } = await send(`${card}/answer`, headers, { verdict: 'approved' });
    await releases();
    return status;
  };
  const approvePreview = async (headers: Record<string, string>) =>
    (
      await send(`/games/${OTHERS_GAME}/previews/12/answer`, headers, {
        ...{ buildId: 'preview-00000000-0000-4000-8000-000000000000', verdict: 'looks right' },
      })
    ).status;
  return { ...world, calls, approve, approvePreview };
}

it.each(['owner', "owner's agent", 'administrator', "administrator's agent"])(
  'lets the %s approve a card, which starts its release',
  async (who) => {
    const { deps, user, other, agent, role, calls, approve, approvePreview, send } = await setup();
    const person = who.startsWith('owner') ? other : user;
    if (person === user) role(user.email, 'admin');
    const { headers } = who.endsWith('agent') ? await agent(person) : person;

    // Past the permission check: there is no such preview.
    expect(await approvePreview(headers)).toBe(409);
    expect(await approve(headers)).toBe(200);
    expect(getRound(deps.db, OTHERS_GAME, 'round-12')?.verdict).toBe('approved');
    expect(calls).toHaveLength(1);

    // The maker who asked for the edit still sees the card's state.
    role(user.email, 'maker');
    expect(await (await send(`${card}/status`, user.headers)).json()).toMatchObject({ status: 'pending' });
    expect(await (await send(`${card}/promotion`, user.headers)).json()).toMatchObject({
      promotion: { step: 'queued' },
    });
  },
);

it('refuses a maker with Edit, their agent and a player, and releases nothing', async () => {
  const { app, deps, mail, user, agent, role, calls, approve, approvePreview, send } = await setup();
  addAllowedUser(deps.db, { email: 'pat@example.com', role: 'player', addedBy: 'test' });
  const player = { cookie: (await signIn(app, mail, 'pat@example.com')).session, origin: user.headers.origin };

  for (const headers of [user.headers, (await agent()).headers, player]) {
    expect(await approve(headers)).toBe(403);
    expect(await approvePreview(headers)).toBe(403);
    expect((await send(`${card}/dismiss`, headers, {})).status).toBe(403);
  }
  expect(getRound(deps.db, OTHERS_GAME, 'round-12')?.verdict).toBeNull();
  expect(calls).toEqual([]);
  // The maker can still read the card.
  expect(await (await send(`${card}/status`, user.headers)).json()).toEqual({ status: 'open' });
});
