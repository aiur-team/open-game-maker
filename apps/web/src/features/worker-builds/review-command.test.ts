import { expect, it } from 'vitest';
import { readOnlyGameIds, withoutGameCommands } from './review-command';

it('keeps one game-scoped copy of a decision from a shared daemon', () => {
  const core = [{ decision_id: 'shared' }, { decision_id: 'core-only' }];
  expect(withoutGameCommands(core, [{ decision_id: 'shared' }])).toEqual([{ decision_id: 'core-only' }]);
});

// An administrator answers the reviews of every game, whoever owns it (#4503).
it('makes games read-only only when an administrator has player capability', () => {
  const games = [{ id: 'mine' }, { id: 'other' }];
  expect(readOnlyGameIds(games, 'creator')).toEqual([]);
  expect(readOnlyGameIds(games, 'player')).toEqual(['mine', 'other']);
});
