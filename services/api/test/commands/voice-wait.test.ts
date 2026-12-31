import { describe, expect, it, vi } from 'vitest';

import { asUser, makeApp } from '../helpers.js';
import {
  aMinuteAfterAsking,
  AT,
  decision,
  ids,
  QUESTION,
  questions,
  read,
  seed,
  serveAiur,
} from './product-questions.fixture.js';

// A product question waits for a voice talk only while one can happen, and is always counted while it waits (#4919).
aMinuteAfterAsking();

describe('when a product question stops waiting for voice (#4919)', () => {
  it('takes the threshold from configuration', async () => {
    const deps = seed();
    deps.config.voiceQuestionsAt = 2;
    serveAiur(deps, { [ids.castle]: questions('q_castle_', 2) });

    expect((await read(deps, '/me/commands')).question_sessions).toEqual([
      expect.objectContaining({
        game_id: ids.castle,
        game_title: 'Castle',
        count: 2,
        opened_at: expect.any(String),
        snapshot: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    ]);
  });

  it('counts a single waiting question by default', async () => {
    const deps = seed();
    serveAiur(deps, { [ids.castle]: questions('q_castle_', 1) });

    const menu = await read(deps, '/me/commands');
    expect(menu.commands).toEqual([]);
    expect(menu.question_sessions).toEqual([expect.objectContaining({ game_id: ids.castle, count: 1 })]);
  });

  it('shows a question as a card once it waited 4 hours, or 30 minutes when it blocks', async () => {
    const deps = seed();
    serveAiur(deps, {
      [ids.blobs]: [
        decision('q_waits', QUESTION, { blocking: false }),
        decision('q_blocks', QUESTION, { blocking: true }),
      ],
    });

    vi.setSystemTime(Date.parse(AT) + 29 * 60_000);
    expect((await read(deps, '/me/commands')).commands).toEqual([]);
    vi.setSystemTime(Date.parse(AT) + 31 * 60_000);
    expect((await read(deps, '/me/commands')).commands.map(({ decision_id }) => decision_id)).toEqual(['q_blocks']);
    vi.setSystemTime(Date.parse(AT) + 4 * 3_600_000 + 60_000);
    const late = await read(deps, '/me/commands');
    expect(late.commands.map(({ decision_id }) => decision_id).sort()).toEqual(['q_blocks', 'q_waits']);
    expect(late.question_sessions).toEqual([]);
  });

  it('shows the questions as cards after a voice call failed on the provider side, not after a blocked microphone', async () => {
    const deps = seed();
    serveAiur(deps, { [ids.blobs]: questions('q_blobs_', 2) });
    const { app } = await makeApp(deps);
    const report = (code: string) =>
      app.request('/api/v1/voice/client-error', {
        method: 'POST',
        headers: { ...asUser(ids.user), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'voice', code, message: 'failed' }),
      });

    expect((await report('mic_denied')).status).toBe(204);
    expect((await read(deps, '/me/commands')).commands).toEqual([]);
    expect((await report('api_503')).status).toBe(204);
    const menu = await read(deps, '/me/commands');
    expect(menu.commands).toHaveLength(2);
    expect(menu.question_sessions).toEqual([]);
  });
});
