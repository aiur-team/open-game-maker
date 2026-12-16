import { expect, it } from 'vitest';
import type { MemberJob } from '@ogm/contracts/browser';
import { taskChatJob } from './taskChatJob';

it('resolves a running draft chat and an authorized conversation without falling back to another chat', () => {
  const job = { id: 'running', gameId: 'g1', branchId: 'main', state: 'running' } as MemberJob;
  const done = { ...job, id: 'done', state: 'done' } as MemberJob;
  const other = { ...job, id: 'other', gameId: 'g2' } as MemberJob;
  const draft = { gameId: 'g1', branchId: 'main', title: 'Build' };
  expect(taskChatJob([done, job], undefined, undefined, draft)).toBe(job);
  expect(taskChatJob([job], 'other', 'running', draft, other)).toBe(other);
  expect(taskChatJob([job], 'missing', 'running', draft)).toBeUndefined();
});
