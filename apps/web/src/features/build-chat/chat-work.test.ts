import type { MemberJob } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { settledConversationReply, workingLine } from './chat-work';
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

it('says once that no agent is free, without "Starting…" beside it, while the request waits', () => {
  const waiting = { state: 'admitted', failureReasons: ['preflight_studio_not_ready'] } as unknown as MemberJob;
  const asked = { ...turn('t1', 'j1', 'Door stuck'), reply: 'On it.' };
  expect(workingLine([asked], new Map([['j1', waiting]]))).toBeUndefined();
  expect(settledConversationReply(asked, waiting)).toBe(
    'No agent is free right now. This starts by itself as soon as one is.',
  );
  expect(workingLine([asked], new Map([['j1', { ...waiting, state: 'running' }]]))).toMatchObject({
    text: 'Starting…',
  });
});

it('never shows "Starting…" beside a failed latest turn', () => {
  const first = turn('t1', 'j1', 'Door stuck');
  const failed = turn('t2', 'j2', 'Key stuck');
  expect(
    workingLine(
      [first, failed],
      new Map([
        ['j1', job('admitted')],
        ['j2', job('failed')],
      ]),
    ),
  ).toBeUndefined();
  expect(
    workingLine(
      [first, { ...failed, jobId: null, admissionError: 'rate_limited' } as unknown as GameConversationTurn],
      new Map([['j1', job('queued')]]),
    ),
  ).toBeUndefined();
});
