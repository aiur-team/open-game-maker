import { describe, expect, it } from 'vitest';

import { createChatJobDirectory } from '../../src/build-chat/job-directory.js';
import { gameDrafts } from '../../src/new-game/drafts.js';
import { makeDeps } from '../helpers.js';

const NOW = '2026-11-01T00:00:00.000Z';

describe('build chat job directory for New Game drafts', () => {
  it('resolves a ticketless draft chat with no aiur target and refuses an unprefixed draft id', async () => {
    const deps = makeDeps();
    const draft = gameDrafts.create(deps.db, {
      creatorId: 'u_1',
      choices: { genre: 'platformer', vibe: 'cozy', family: 'pixel', world: 'island', players: 'single', pov: 'iso' },
      at: new Date(NOW),
    });
    const directory = createChatJobDirectory(deps.db);
    expect(await directory.get(`draft:${draft.id}`)).toEqual({
      jobId: `draft:${draft.id}`,
      gameId: draft.id,
      ownerId: 'u_1',
      kind: 'scope',
      state: 'running',
      aiur: null,
    });
    expect(await directory.get(draft.id)).toBeNull();
    // The progress poller only reads aiur tickets, so a ticketless draft is not an active aiur job.
    expect(await directory.active()).toEqual([]);
  });
});
