import { describe, expect, it } from 'vitest';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { voiceActor } from '../../src/voice/access.js';
import { ids } from '../budget/fixture.js';
import { worked } from './access-fixture.js';

// core#2272: with no family scope, a delisted game is voice-editable only by its owner and an admin; an edit grant
// another maker holds does not reach it until it is relisted.
describe('voice access to a delisted game', () => {
  it('keeps the owner and an admin, and drops a maker who only has an edit grant', () => {
    const deps = worked();
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId: ids.game, email: 'o@example.test', access: 'edit', updatedBy: ids.creator, updatedAt: 't' })
      .run();
    const as = (creatorId: string) =>
      voiceActor(deps.db, { kind: 'questions', game_id: ids.game, creator_id: creatorId });
    expect(as(ids.other)).not.toBeNull();
    deps.db.update(schema.games).set({ delistedAt: '2026-12-09T00:00:00Z' }).where(eq(schema.games.id, ids.game)).run();
    expect(as(ids.creator)).not.toBeNull();
    expect(as(ids.admin)).not.toBeNull();
    expect(as(ids.other)).toBeNull();
  });
});
