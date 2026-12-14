import { describe, expect, it } from 'vitest';
import { authorize } from '../src/authorize.js';
import { ACTIONS, type Actor } from '../src/types.js';

describe('QA authorization', () => {
  it('allows game play but denies every mutation even when QA owns the game', () => {
    const actor: Actor = { userId: 'qa', capability: 'creator', platformRole: 'qa' };
    for (const action of ACTIONS) {
      const result = authorize(actor, action, { ownerId: 'qa', granted: true });
      expect(result.ok, action).toBe(action === 'game.play');
    }
  });
});
