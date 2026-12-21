import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import { createChatJobDirectory } from '../../src/build-chat/job-directory.js';
import { listSince } from '../../src/build-chat/store.js';
import type { VoiceTarget } from '../../src/voice/briefing-push.js';
import { gameDrafts } from '../../src/new-game/drafts.js';
import { createGameRow } from '../../src/games/games.js';
import { agreedBody } from '../game-drafts/ticketless-setup.js';
import { ids, NOW } from '../budget/fixture.js';
import { worked } from './access-fixture.js';
import { makeApp } from '../helpers.js';

const SECRET = 'voice-internal-secret-for-tests';

async function setup() {
  const deps = worked();
  deps.config.voiceInternalSecret = SECRET;
  const message = vi.fn().mockResolvedValue({ request_id: 'message-one' });
  deps.aiurClientForGame = async () => ({ message }) as never;
  const { app } = await makeApp(deps);
  const request = (target: VoiceTarget, text: string, idempotencyKey: string) =>
    app.request('/internal/voice/instruct', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ogm-internal': SECRET },
      body: JSON.stringify({ target, text, idempotency_key: idempotencyKey, kind: 'instruct' }),
    });
  return { deps, message, request };
}

// Spoken pre-Finish messages reach the same ticketless draft conversation as typed ones (#3435).
describe('POST /internal/voice/instruct into a New Game draft', () => {
  it('delivers a spoken message into a ticketless draft and the draft conversation answers it', async () => {
    const { deps, message, request } = await setup();
    deps.registry.chatJobs = createChatJobDirectory(deps.db);
    const answer = vi.fn().mockResolvedValue({ reply: 'A night bakery sounds lovely.' });
    deps.draftConversation = { answer };
    const draft = gameDrafts.create(deps.db, {
      creatorId: ids.creator,
      choices: {
        genre: 'Adventure',
        vibe: 'Cozy',
        family: 'smallscaleint',
        world: 'Sky',
        players: 'single',
        pov: 'iso',
      },
      at: new Date(NOW),
    });
    deps.db
      .insert(schema.draftBudget)
      .values({ draftId: draft.id, userId: ids.creator, capMicroUsd: 1_000_000, startedAt: NOW.toISOString() })
      .run();
    const target: VoiceTarget = { kind: 'scope', game_id: draft.id, session_id: draft.id, creator_id: ids.creator };

    const response = await request(target, 'Add a nighttime bakery', 'voice-ticketless');

    expect(await response.json()).toEqual({ delivery_id: expect.any(String), status: 'delivered' });
    await vi.waitFor(() =>
      expect(listSince(deps.sqlite, `draft:${draft.id}`, 0)).toEqual([
        expect.objectContaining({
          actor: 'creator',
          text: 'Add a nighttime bakery',
          mirrorState: 'sent',
          aiurTicket: null,
        }),
        expect.objectContaining({ actor: 'agent', text: 'A night bakery sounds lovely.' }),
      ]),
    );
    expect(answer).toHaveBeenCalledWith(
      expect.objectContaining({ turns: [{ who: 'creator', text: 'Add a nighttime bakery' }] }),
    );
    expect(message).not.toHaveBeenCalled();

    const game = createGameRow(deps.db, { ownerId: ids.creator, title: 'Bakery', repoVisibility: 'private' });
    gameDrafts.agree(deps.db, draft.id, { ...agreedBody, session_id: draft.id, revision: 1 });
    expect(gameDrafts.attachGame(deps.db, draft.id, game.id)).toBe(true);
    const finished = await request(target, 'One more change', 'voice-after-finish');
    expect(finished.status).toBe(403);
    expect(await finished.json()).toMatchObject({ error: 'voice_access_revoked' });
    expect(listSince(deps.sqlite, `draft:${draft.id}`, 0)).toHaveLength(2);
    expect(answer).toHaveBeenCalledTimes(1);
  });
});
