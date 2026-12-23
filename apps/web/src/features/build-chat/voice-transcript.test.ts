import { expect, it, vi } from 'vitest';
import type { VoiceClient } from '@ogm/voice-client';
import { composerGameVoice } from './composer-game-voice';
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

it("shows spoken replies without the voice directions, and the creator's own words as they said them", () => {
  const agent = { v: 1, type: 'agent_text', final: true } as const;
  const said = '[ ] a lamp, [x] a gate, like [this map](https://example.com)';
  const transcript = [
    { v: 1, type: 'transcript', kind: 'final', text: said } as const,
    { ...agent, turn_id: 'bridge', text: '[excited] Here is the bridge. [fast] It falls next.' },
    { ...agent, turn_id: 'silence', text: '[concerned]' },
  ].reduce(reduceVoiceTranscript, emptyVoiceTranscript);
  expect(voiceTurns(transcript).map(({ text }) => text)).toEqual([said, 'Here is the bridge. It falls next.']);
});

it('never shows half a voice direction, as a reply arrives in pieces or once it is interrupted', () => {
  const piece = { v: 1, type: 'agent_text', turn_id: 'reply', final: false } as const;
  const shown: string[] = [];
  let transcript = emptyVoiceTranscript;
  for (const frame of [
    { ...piece, text: '[conc' },
    { ...piece, text: 'erned] It seems' },
    { ...piece, text: ' you left. [so' },
    { ...piece, text: 'ft] Hello? [lau' },
    { v: 1, type: 'interrupted', turn_id: 'reply' } as const,
  ]) {
    transcript = reduceVoiceTranscript(transcript, frame);
    shown.push(voiceTurns(transcript)[0]?.text ?? '');
  }
  const whole = 'It seems you left. Hello?';
  expect(shown).toEqual(['', 'It seems', 'It seems you left.', whole, whole]);
});

it("shows the brackets in the game agent's written reply, which are words and masks and not directions", () => {
  const reply = 'Press [E] by the sign that says [quiet]. I sent it to [hidden].';
  const voice = {} as VoiceClient;
  let transcript = emptyVoiceTranscript;
  composerGameVoice({
    target: { kind: 'game_conversation', game_id: 'g_1', branch_id: 'main', creator_id: 'owner', session_id: 's_1' },
    open: (_sessionId, { onReply }) => {
      onReply('request-1', reply);
      return { transcript: () => true, opening: () => Promise.resolve(), close() {} };
    },
    voice,
    voiceRef: { current: voice },
    updateTranscript: (frame) => (transcript = reduceVoiceTranscript(transcript, frame)),
    setVoiceStatus: vi.fn(),
    showVoiceError: vi.fn(),
  });
  expect(voiceTurns(transcript).map(({ text }) => text)).toEqual([reply]);
});
