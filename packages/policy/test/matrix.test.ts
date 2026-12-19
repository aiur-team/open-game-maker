import { describe, expect, it } from 'vitest';

import { ACTIONS, authorize, type Action, type Actor, type Resource } from '../src/index.js';

const actors = {
  maintainer: {
    userId: 'maintainer',
    platformRole: 'maintainer',
    capability: 'creator',
  },
  admin: { userId: 'admin', platformRole: 'admin', capability: 'creator' },
  creator: { userId: 'creator', platformRole: 'none', capability: 'creator' },
  player: { userId: 'player', platformRole: 'none', capability: 'player' },
} as const satisfies Record<string, Actor>;

type ActorName = keyof typeof actors;
type Scope = 'own' | 'other';

const own = [
  'game.create',
  'game.edit',
  'game.publish',
  'game.play',
  'game.fork',
  'job.create',
  'job.cancel',
  'job.edit',
  'member.invite',
  'game.delist',
  'report.file',
] as const satisfies readonly Action[];
const maintainerActions = ACTIONS.filter((action) => action !== 'admin.game_import.manage');

// Kevin 2026-12-09: a player plays and never edits, a maker creates and edits their own games, an admin does everything.
// A listed game is playable by every account; other access is set per game.
const otherAllowed = {
  maintainer: maintainerActions,
  admin: ACTIONS,
  creator: ['game.create', 'game.play', 'game.fork', 'member.invite', 'report.file'],
  player: ['game.play', 'report.file'],
} as const satisfies Record<ActorName, readonly Action[]>;

const ownAllowed = {
  maintainer: maintainerActions,
  admin: ACTIONS,
  creator: own,
  player: ['game.play', 'report.file'],
} as const satisfies Record<ActorName, readonly Action[]>;

function resource(actor: Actor, action: Action, scope: Scope): Resource {
  return {
    ownerId: scope === 'own' ? actor.userId : 'another-user',
    visibility: 'listed',
    inviteKind: 'play',
    audit: actor.platformRole === 'maintainer' && scope === 'other',
  };
}

const rows = Object.entries(actors).flatMap(([name, actor]) =>
  (['own', 'other'] as const).flatMap((scope) =>
    ACTIONS.map((action) => ({
      name: name as ActorName,
      actor,
      scope,
      action,
      ok: (scope === 'own' ? ownAllowed : otherAllowed)[name as ActorName].includes(action as never),
    })),
  ),
);

describe(`authorization matrix (${rows.length} rows)`, () => {
  it('exposes abuse flags as an admin-only action', () => {
    const action: Action = 'game.flag_abuse';
    expect(ACTIONS).toContain(action);
    expect(authorize(actors.maintainer, action, resource(actors.maintainer, action, 'other')).ok).toBe(true);
    expect(authorize(actors.admin, action, resource(actors.admin, action, 'other')).ok).toBe(true);
    expect(authorize(actors.creator, action, resource(actors.creator, action, 'own')).ok).toBe(false);
    expect(authorize(actors.player, action, resource(actors.player, action, 'other')).ok).toBe(false);
  });

  it('treats job edits as owner-only controls', () => {
    expect(authorize(actors.creator, 'job.edit' as Action, resource(actors.creator, 'job.cancel', 'own')).ok).toBe(
      true,
    );
    expect(authorize(actors.creator, 'job.edit' as Action, resource(actors.creator, 'job.cancel', 'other')).ok).toBe(
      false,
    );
  });

  for (const row of rows) {
    it(`${row.name} ${row.action} on ${row.scope}`, () => {
      expect(authorize(row.actor, row.action, resource(row.actor, row.action, row.scope)).ok).toBe(row.ok);
    });
  }
});
