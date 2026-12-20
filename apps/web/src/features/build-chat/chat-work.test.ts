import type { MemberJob } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { workingLine } from './chat-work';
import type { GameConversationTurn } from './useGameConversation';

const turn = (id: string, jobId: string, title: string) =>
  ({
    id,
    jobId,
    proposal: { plan: { title } },
    stopJobId: null,
    delivery: undefined,
  }) as unknown as GameConversationTurn;
const job = (state: string, stageText?: string) => ({ state, stageText }) as unknown as MemberJob;

it('shows older work still running when the newer work has finished', () => {
  const turns = [turn('t1', 'j1', 'Red title'), turn('t2', 'j2', 'Blue sky')];
  const work = new Map([
    ['j1', job('running', 'Building')],
    ['j2', job('done')],
  ]);
  expect(workingLine(turns, work)).toEqual({ text: 'Building…', jobId: 'j1', title: 'Red title' });
});

it('shows no line for work the chat cannot read, instead of "Starting…" forever', () => {
  expect(workingLine([turn('t1', 'j1', 'Red title')], new Map([['j1', null]]))).toBeUndefined();
});
