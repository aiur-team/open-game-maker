import { expect, it } from 'vitest';
import type { StreamedChatMessage } from '../build-chat/stream';
import { scopeTurn } from './scope-transcript';

it('reads short model suggestions as part of the text message, not as a linked command', () => {
  const message: StreamedChatMessage = {
    id: 'm_reply',
    job_id: 'draft:d_00000000-0000-4000-8000-000000000001',
    at: '2026-12-20T07:00:00Z',
    actor: 'agent',
    kind: 'text',
    text: 'How should combat work?',
    command: {
      decision_id: '',
      question: 'How should combat work?',
      status: 'open',
      options: [
        { id: '1', label: 'Real-time' },
        { id: '2', label: 'Turn-based' },
      ],
    },
  };
  expect(scopeTurn(message)).toEqual([
    { id: 'm_reply', who: 'builder', text: 'How should combat work?', suggestions: ['Real-time', 'Turn-based'] },
  ]);
  expect(scopeTurn({ ...message, command: undefined, text: 'Describe your game.' })).toEqual([
    { id: 'm_reply', who: 'builder', text: 'Describe your game.' },
  ]);
});

it('keeps that an answer was spoken, and says nothing for a typed one', () => {
  const answer: StreamedChatMessage = {
    id: 'm_answer',
    job_id: 'draft:d_00000000-0000-4000-8000-000000000001',
    at: '2026-12-20T07:00:00Z',
    actor: 'creator',
    kind: 'text',
    text: 'A tiny bakery.',
  };
  expect(scopeTurn({ ...answer, spoken: true })).toEqual([
    { id: 'm_answer', who: 'you', text: 'A tiny bakery.', spoken: true },
  ]);
  expect(scopeTurn(answer)).toEqual([{ id: 'm_answer', who: 'you', text: 'A tiny bakery.' }]);
});
