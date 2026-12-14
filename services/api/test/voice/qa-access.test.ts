import { describe, expect, it } from 'vitest';
import { schema } from '@ogm/db';
import { voiceActor } from '../../src/voice/access.js';
import { ids } from '../budget/fixture.js';
import { worked } from './access-fixture.js';

describe('QA voice access', () => {
  it('revokes an existing creator voice target when the account becomes QA', () => {
    const deps = worked();
    const target = { kind: 'questions' as const, game_id: ids.game, creator_id: ids.creator };
    expect(voiceActor(deps.db, target)).not.toBeNull();
    deps.db.insert(schema.qaUsers).values({ email: 'c@example.test' }).run();
    expect(voiceActor(deps.db, target)).toBeNull();
  });
});
