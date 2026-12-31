import { describe, expect, it } from 'vitest';

import { authorize, type Actor, type Resource } from '../src/index.js';

const OWNER = 'owner';
const actors = {
  player: { userId: 'player', platformRole: 'none', capability: 'player' },
  maker: { userId: 'maker', platformRole: 'none', capability: 'creator' },
  owner: { userId: OWNER, platformRole: 'none', capability: 'creator' },
  admin: { userId: 'admin', platformRole: 'admin', capability: 'creator' },
} as const satisfies Record<string, Actor>;

const accesses = [undefined, 'hide', 'play', 'edit'] as const;
const rows = (Object.keys(actors) as (keyof typeof actors)[]).flatMap((role) =>
  (['listed', 'private'] as const).flatMap((visibility) =>
    (['released', 'coming_soon'] as const).flatMap((releaseState) =>
      accesses.map((access) => ({ role, visibility, releaseState, access })),
    ),
  ),
);

const resource = ({ visibility, releaseState, access }: (typeof rows)[number]): Resource => ({
  ownerId: OWNER,
  visibility,
  releaseState,
  ...(access ? { gameAccess: access } : {}),
});

// #4702: a maker forks any game of the instance; only the owner, an admin or an editor changes it.
describe(`who may fork and who may change the original (${rows.length} rows)`, () => {
  it.each(rows)('$role, $visibility, $releaseState, access $access', (row) => {
    const hidden = row.role === 'maker' && row.access === 'hide';
    expect(authorize(actors[row.role], 'game.fork', resource(row))).toEqual(
      row.role === 'player'
        ? { ok: false, reason: 'creator_required' }
        : hidden
          ? { ok: false, reason: 'game_hidden' }
          : { ok: true },
    );
    const mayEdit = row.role === 'owner' || row.role === 'admin' || (row.role === 'maker' && row.access === 'edit');
    expect(authorize(actors[row.role], 'game.edit', resource(row)).ok).toBe(mayEdit);
    const mayRelease = row.role === 'owner' || row.role === 'admin';
    expect(authorize(actors[row.role], 'game.publish', resource(row)).ok).toBe(mayRelease);
  });

  it('fails closed when the visibility of a game is missing', () => {
    expect(authorize(actors.maker, 'game.fork', { ownerId: OWNER })).toEqual({
      ok: false,
      reason: 'visibility_required',
    });
  });
});
