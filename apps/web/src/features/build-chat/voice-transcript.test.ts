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

// The turns of a real call (QA, 2026-12-21): the creator spoke over the greeting, then over the next reply's first word.
it('shows an interrupted agent line once after the call, in its place, and never as an empty bubble', () => {
  const greeting = 'b28abf9a-ceab-4271-9a60-e04eeb1b61bd';
  const line = "Hey there, are you still with me? I'm ready to help you shape your new game whenever you are.";
  const answer = 'Oh, you want to see a trick?';
  const agent = { v: 1, type: 'agent_text', final: true } as const;
  const creator = { v: 1, type: 'transcript', kind: 'final' } as const;
  const turns = voiceTurns(
    [
      { ...agent, turn_id: greeting, text: `[gentle] ${line}` },
      { v: 1, type: 'interrupted', turn_id: '26' } as const,
      { ...agent, turn_id: greeting, text: "[gentle] Hey there, are you still with me? I'm ready to help..." },
      { ...creator, text: 'Go on.' },
      { v: 1, type: 'interrupted', turn_id: '51' } as const,
      { ...agent, turn_id: 'c0093040-9cfb-4364-a395-5a2eb91c3c81', text: '[playful]...' },
      { ...creator, text: 'Show me the trick.' },
      { ...agent, turn_id: '589dc035-7ee7-42b5-a3d8-0264bcdc88f9', text: `[playful] ${answer}` },
    ].reduce(reduceVoiceTranscript, emptyVoiceTranscript),
  );
  expect(turns.map(({ text }) => text)).toEqual([
    "Hey there, are you still with me? I'm ready to help...",
    'Go on.',
    'Show me the trick.',
    answer,
  ]);

  const row = { job_id: 'draft', at: '2026-12-21T23:31:00.000Z', kind: 'text' };
  const published: StreamedChatMessage[] = [
    { ...row, id: `m_${greeting}`, actor: 'agent', text: line },
    { ...row, id: 'm_1', actor: 'creator', text: 'Go on.' },
    { ...row, id: 'm_2', actor: 'creator', text: 'Show me the trick.' },
  ];
  expect(unpublishedVoiceTurns(turns, published, new Set()).map(({ text }) => text)).toEqual([answer]);
});

it("does not take one agent turn's row for another turn with the same words", () => {
  const agent = { v: 1, type: 'agent_text', text: 'Are you still there?', final: true } as const;
  const [first, second] = ['33bd6daf-a8ba-43cf-a689-d70a3e0259cc', 'd16ead86-acb8-4bb0-bde3-e515a9e9121b'];
  const turns = voiceTurns(
    [first, second].reduce(
      (state, turn_id) => reduceVoiceTranscript(state, { ...agent, turn_id: turn_id! }),
      emptyVoiceTranscript,
    ),
  );
  const published: StreamedChatMessage[] = [
    {
      id: `m_${first}`,
      job_id: 'draft',
      at: '2026-12-21T23:31:00.000Z',
      actor: 'agent',
      kind: 'text',
      text: agent.text,
    },
  ];

  expect(unpublishedVoiceTurns(turns, published, new Set())).toEqual([turns[1]]);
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
