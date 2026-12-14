import { expect, it } from 'vitest';
import type { StreamedChatMessage } from './stream';
import { emptyVoiceTranscript, reduceVoiceTranscript, unpublishedVoiceTurns, voiceTurns } from './voice-transcript';

it('replaces each locally echoed complete turn with its published chat row once', () => {
  const user = { v: 1, type: 'transcript', kind: 'final', text: 'Another lamp.' } as const;
  let transcript = reduceVoiceTranscript(emptyVoiceTranscript, user);
  transcript = reduceVoiceTranscript(transcript, user);
  transcript = reduceVoiceTranscript(transcript, {
    v: 1,
    type: 'agent_text',
    turn_id: 'reply',
    text: 'Sure. I can do that.',
    final: true,
  });
  transcript = reduceVoiceTranscript(transcript, { ...user, kind: 'partial', text: 'Another lamp.' });
  const row: StreamedChatMessage = {
    id: 'old',
    job_id: 'build',
    at: '2026-12-12T00:00:00.000Z',
    actor: 'creator',
    kind: 'text',
    text: user.text,
  };
  const published = [
    row,
    { ...row, id: 'new' },
    { ...row, id: 'agent', actor: 'agent' as const, text: 'Sure. I can do that.' },
  ];
  const turns = voiceTurns(transcript);

  const remaining = unpublishedVoiceTurns(turns, published, new Set(['old']));

  expect(remaining.map(({ id, interim }) => [id, interim])).toEqual([
    ['you-1', false],
    ['you-2', true],
  ]);
});

it('keeps one bubble for an agent reply across partial deltas, interruption, and the complete correction', () => {
  const agent = { v: 1, type: 'agent_text', turn_id: 'reply', final: false } as const;
  const initial = reduceVoiceTranscript(emptyVoiceTranscript, { ...agent, text: '[warm] Sure.' });
  const [first] = voiceTurns(initial);
  expect(first).toMatchObject({ text: 'Sure.', interim: true, interimFrom: 0 });

  const intervening = reduceVoiceTranscript(initial, { v: 1, type: 'transcript', kind: 'partial', text: 'Wait' });
  const continued = reduceVoiceTranscript(intervening, { ...agent, text: ' I can add it there.' });
  expect(voiceTurns(continued)).toMatchObject([
    { id: first!.id, text: 'Sure. I can add it there.', interim: true, interimFrom: 5 },
    { speaker: 'user', text: 'Wait' },
  ]);

  const interrupted = reduceVoiceTranscript(continued, { v: 1, type: 'interrupted', turn_id: 'reply' });
  expect(voiceTurns(interrupted)[0]).toMatchObject({ id: first!.id, interim: false });
  const corrected = reduceVoiceTranscript(interrupted, { ...agent, text: 'Sure. I can add it here.', final: true });
  expect(voiceTurns(corrected)).toMatchObject([
    { id: first!.id, text: 'Sure. I can add it here.', interim: false },
    { speaker: 'user', text: 'Wait' },
  ]);
});

it('keeps separate agent turns when wire frames have no turn ID', () => {
  const agent = { v: 1, type: 'agent_text', turn_id: '' } as const;
  const greeting = reduceVoiceTranscript(emptyVoiceTranscript, { ...agent, text: 'Hello!', final: true });
  const question = reduceVoiceTranscript(greeting, { v: 1, type: 'transcript', kind: 'final', text: 'Can you help?' });
  const partial = reduceVoiceTranscript(question, { ...agent, text: 'I can', final: false });
  const continued = reduceVoiceTranscript(partial, { ...agent, text: ' help', final: false });

  const streaming = voiceTurns(continued);
  expect(streaming).toMatchObject([
    { text: 'Hello!', interim: false },
    { speaker: 'user', text: 'Can you help?', interim: false },
    { text: 'I can help', interim: true },
  ]);

  const finalized = reduceVoiceTranscript(continued, { ...agent, text: 'I can help.', final: true });
  const next = reduceVoiceTranscript(finalized, { ...agent, text: 'Another thought', final: false });
  const interrupted = reduceVoiceTranscript(next, { v: 1, type: 'interrupted', turn_id: '' });
  const completed = reduceVoiceTranscript(interrupted, { ...agent, text: 'Go ahead.', final: true });
  const turns = voiceTurns(completed);

  expect(turns).toMatchObject([
    { text: 'Hello!', interim: false },
    { speaker: 'user', text: 'Can you help?', interim: false },
    { id: streaming[2]!.id, text: 'I can help.', interim: false },
    { id: voiceTurns(next)[3]!.id, text: 'Another thought', interim: false },
    { text: 'Go ahead.', interim: false },
  ]);
  expect(new Set(turns.map(({ id }) => id)).size).toBe(turns.length);
});
