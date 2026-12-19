import type { WorkRef, WorkRunner } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { insertChatRow } from '../../src/build-chat/store.js';
import { answerCommand } from '../../src/job-commands/answer.js';
import { ids } from '../budget/fixture.js';
import { worked } from '../voice/access-fixture.js';
import { makeApp } from '../helpers.js';

// A changed answer on app-filed work reaches its ticket through the work runner, not a stopped daemon (#3432).
it('tells an app-filed ticket about a changed answer through the runner', async () => {
  const deps = worked();
  const ref: WorkRef = { repo: 'owner/game', issue: 7 };
  const runner = {
    file: vi.fn(),
    start: vi.fn(),
    cancel: vi.fn(),
    read: vi.fn(),
    message: vi.fn(async (to: WorkRef, _text: string, key: string) => ({
      ref: to,
      key,
      generation: 1,
      applied: true,
      at: '',
    })),
  } satisfies WorkRunner;
  deps.registry.workRunner = runner;
  const aiur = vi.fn();
  deps.registry.aiurClientFor = () => aiur as never;
  await makeApp(deps);
  const { row } = insertChatRow(deps.sqlite, {
    jobId: ids.running,
    actor: 'agent',
    kind: 'command',
    text: 'Ship it?',
    command: {
      command_id: 'cp-1',
      decision_id: 'decision-1',
      version: 3,
      question: 'Ship it?',
      options: [
        { id: 'ship', label: 'Ship it' },
        { id: 'wait', label: 'Wait' },
      ],
      status: 'answered',
      option_id: 'wait',
    },
  });
  const job = {
    jobId: ids.running,
    gameId: ids.game,
    ownerId: ids.creator,
    kind: 'feature' as const,
    state: 'running' as const,
    // aiur is off: the game has no daemon, so the job knows only its runner ticket.
    aiur: null,
    work: ref,
  };

  await expect(answerCommand({ deps, job, row: row!, optionId: 'ship', source: 'player' })).resolves.toMatchObject({
    kind: 'superseded',
    optionId: 'ship',
  });
  expect(runner.message).toHaveBeenCalledExactlyOnceWith(
    ref,
    'The creator changed their answer to "Ship it?": "Ship it" now stands instead of "Wait". Follow the new answer.',
    'ogm:correction:cp-1:3:1',
  );
  expect(aiur).not.toHaveBeenCalled();
});
