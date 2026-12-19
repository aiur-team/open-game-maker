import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';

import { insertChatRow, listSince } from '../../src/build-chat/store.js';
import { sweepExpiredDrafts, startDraftCleanup } from '../../src/game-drafts/cleanup.js';
import { createGameRow } from '../../src/games/games.js';
import type { DraftReply } from '../../src/new-game/draft-conversation.js';
import { acceptDraftMessage } from '../../src/new-game/draft-turns.js';
import { gameDrafts } from '../../src/new-game/drafts.js';
import { agreedBody, headers, setup, user } from './ticketless-setup.js';

const scope = agreedBody as DraftReply['scope'];

// How draft turns behave around overlap, attachments, Finish and restarts (#3435 review).
describe('ticketless New Game draft turns', () => {
  it('does not agree a plan the creator amended while the model was answering', async () => {
    const { deps, answer, start, say, agentTexts } = await setup([{ reply: 'Hi!' }]);
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    answer.mockImplementationOnce(async () => (await held, { reply: 'Building it.', scope }));

    await say(jobId, 'Go ahead.');
    await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
    await say(jobId, 'Wait, add a dragon first.');
    release();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(3));

    expect(gameDrafts.get(deps.db, draftId)?.status).toBe('open');
    expect(answer.mock.calls[2]![0].turns.at(-1)).toEqual({ who: 'creator', text: 'Wait, add a dragon first.' });
  });

  it('answers an attachment-only message as the creator turn instead of greeting again', async () => {
    const { deps, answer, start, agentTexts } = await setup();
    const { jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    insertChatRow(deps.sqlite, { id: 'm_image', jobId, actor: 'creator', kind: 'text', mirrorState: 'pending' });

    expect(acceptDraftMessage(deps, 'm_image')).toBe(true);
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(2));

    expect(answer.mock.calls[1]![0].turns.at(-1)).toMatchObject({ who: 'creator' });
  });

  it('releases the reservation at Finish and stops answering the finished draft', async () => {
    const { deps, app, answer, start, say, agentTexts } = await setup();
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    gameDrafts.agree(deps.db, draftId, { ...agreedBody, session_id: draftId, revision: 1 });
    const game = createGameRow(deps.db, { ownerId: user.userId, title: 'Bakery', repoVisibility: 'private' });

    const attached = await app.request(`/api/v1/game-drafts/${draftId}/attach-game`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ gameId: game.id }),
    });
    expect(attached.status).toBe(200);
    // Without this the cap stays reserved forever: the expiry sweep only settles drafts that still hold a ticket.
    expect(deps.db.select().from(schema.draftBudget).get()?.settledAt).not.toBeNull();
    await sweepExpiredDrafts(deps, new Date(Date.now() + 2 * 24 * 60 * 60 * 1000));
    expect(gameDrafts.get(deps.db, draftId)?.gameId).toBe(game.id);

    await say(jobId, 'One more thing.');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(answer).toHaveBeenCalledTimes(1);
  });

  it('answers messages a restart left unanswered or still pending', async () => {
    const { deps, answer, start, agentTexts } = await setup();
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    // A message stored just before the API stopped: never accepted, never answered.
    insertChatRow(deps.sqlite, { id: 'm_lost', jobId, actor: 'creator', kind: 'text', text: 'Hello?' });
    deps.sqlite.prepare("UPDATE build_chat_messages SET mirror_state = 'pending' WHERE id = 'm_lost'").run();

    const stop = startDraftCleanup(deps, 60_000);
    try {
      await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(2));
    } finally {
      stop();
    }
    expect(answer).toHaveBeenLastCalledWith(
      expect.objectContaining({ turns: [expect.anything(), { who: 'creator', text: 'Hello?' }] }),
    );
    expect(listSince(deps.sqlite, jobId, 0).find((row) => row.id === 'm_lost')?.mirrorState).toBe('sent');
    expect(gameDrafts.get(deps.db, draftId)?.status).toBe('open');
  });
});
