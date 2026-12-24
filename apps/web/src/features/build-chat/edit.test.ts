import { describe, expect, it } from 'vitest';

import { CreateJobRequest } from '@ogm/contracts';

import { encodeReply } from '../worker-builds/ticket-reply';
import { buildChatTitle, editJobRequest, ownWords } from './edit';

const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';

describe('editJobRequest', () => {
  it('turns the message into an edit-slot job on the chosen branch', () => {
    const request = editJobRequest({ gameId, branchId: 'v2' }, 'Make the door\nglow', 'now', 'edit:k');

    expect(request).toMatchObject({
      gameId,
      branchId: 'v2',
      kind: 'feature',
      start: 'now',
      idempotencyKey: 'edit:k',
      plan: {
        title: 'Make the door glow',
        summary: 'Make the door\nglow',
        tickets: [{ key: 'edit', acceptanceCriteria: ['Make the door\nglow'] }],
      },
    });
    expect(CreateJobRequest.safeParse(request).success).toBe(true);
  });

  // The worker needs the message a reply answers; the creator knows the build by what they asked for.
  it('names a reply by the creator’s own words and still sends the message it answers', () => {
    const reply = encodeReply({ key: 'answer:doors', text: 'Do these doors fit?' }, 'Make them\ntaller');
    const { plan } = editJobRequest({ gameId, branchId: 'main' }, reply, 'now', 'edit:k');

    expect(plan.title).toBe('Make them taller');
    expect(plan.scope.included).toEqual([reply]);
    expect(reply).toContain('Do these doors fit?');
    expect(ownWords(reply)).toBe('Make them\ntaller');
    expect(ownWords('Make them taller')).toBe('Make them taller');
  });

  it('stays within the plan limits for a long message', () => {
    const text = 'a'.repeat(5000);
    const request = editJobRequest({ gameId, branchId: 'main' }, text, 'at_reset', 'edit:k');

    expect(CreateJobRequest.safeParse(request).success).toBe(true);
    expect(request.plan.title).toHaveLength(120);
  });
});

describe('buildChatTitle', () => {
  it("starts with the task's own name and says when the chat is about the main version", () => {
    expect(buildChatTitle('main', 'Fix door angles')).toBe('Fix door angles · Main version');
    expect(buildChatTitle('v2', 'Fix door angles')).toBe('Fix door angles');
    expect(buildChatTitle('main', '')).toBe('Main version');
  });
});
