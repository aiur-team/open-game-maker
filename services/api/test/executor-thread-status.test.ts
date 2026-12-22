import { utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { buildExecutorPrompt, createExecutorConversation } from '../src/executor-thread/answer.js';
import { readExecutorStatus } from '../src/executor-thread/status.js';
import { messages, send, setup } from './executor-thread-ogm-fixture.js';
import { makeApp } from './helpers.js';

// #3955: "What are you working on?" got no real answer. The model knew nothing about current work, so it could only
// pass the question on or make something up.
const question = {
  message: 'What are you working on?',
  context: null,
  games: [],
  recent: [],
  signal: new AbortController().signal,
};

function note(text: string, minutesAgo = 0): string {
  const path = join(testTempDir('ogm-3955-'), 'status.md');
  writeFileSync(path, text);
  const at = Date.now() / 1000 - minutesAgo * 60;
  utimesSync(path, at, at);
  return path;
}

const answering = (reply: object) =>
  createExecutorConversation({
    transports: [{ name: 'fake', run: async () => ({ text: JSON.stringify(reply), costUsd: 0 }) }],
    log: () => undefined,
  });

describe('the Executor thread knows what is being worked on', () => {
  it('gives the model the note and its age, and tells it to add nothing', async () => {
    const status = await readExecutorStatus(note('Now: the sixth release\n\nNext: a quieter menu\n', 25));
    expect(status).toEqual({ text: 'Now: the sixth release\nNext: a quieter menu', minutes: 25 });
    const prompt = buildExecutorPrompt({ ...question, status });
    expect(prompt).toContain('written 25 minutes ago');
    expect(prompt).toContain('<<<STATUS\nNow: the sixth release\nNext: a quieter menu\nSTATUS>>>');
    expect(prompt).toContain('Never add work that is not in it.');
  });

  it('without a note, says so and passes the question on instead of guessing', async () => {
    for (const path of [undefined, '/nowhere/status.md', note(' \n\n')]) {
      const status = await readExecutorStatus(path);
      expect(status).toBeNull();
      expect(buildExecutorPrompt({ ...question, status })).toContain(
        'you have no current note and pass the question on',
      );
    }
  });

  it('keeps to twelve lines', async () => {
    const lines = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);
    expect((await readExecutorStatus(note(lines.join('\n'))))?.text).toBe(lines.slice(0, 12).join('\n'));
  });

  it.each([
    [170, true, 'The release.'],
    [300, true, 'The release. That is from 5 hours ago.'],
    [3 * 1440, true, 'The release. That is from 3 days ago.'],
    [300, false, 'The release.'],
  ])('at %i minutes old and used = %s, answers "%s"', async (minutes, fromStatus, reply) => {
    const conversation = answering({ reply: 'The release.', handoff: false, fromStatus });
    const status = { text: 'Now: the release', minutes };
    expect((await conversation.answer({ ...question, status }, () => undefined)).reply).toBe(reply);
  });

  it('reads the note anew for every question in the chat', async () => {
    const { deps } = setup(async ({ status }) => ({ reply: status?.text ?? 'no note', handoff: false }));
    const path = (deps.config.executorStatus = note('Now: the fifth release'));
    const { app } = await makeApp(deps);
    const ask = (id: string) =>
      app.request('/api/v1/me/executor/thread/messages', send({ text: question.message, client_request_id: id }));
    await ask('s1');
    writeFileSync(path, 'Now: the sixth release');
    await ask('s2');
    const replies = (await messages(app)).filter(({ role }) => role === 'executor');
    expect(replies.map(({ text }) => text)).toEqual(['Now: the fifth release', 'Now: the sixth release']);
  });
});
