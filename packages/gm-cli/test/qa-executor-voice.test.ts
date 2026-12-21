import { expect, it } from 'vitest';
import { executorRoundTrip, executorVoiceStepsPassed, hasExecutorHandshake } from '../src/qa-executor-voice.js';
import { watchExecutorPage } from '../src/qa-executor-voice-frames.js';

it('requires text support on the listening frame in the Executor voice handshake', () => {
  const listening = { v: 1, type: 'state', state: 'listening' };
  const connecting = { ...listening, state: 'connecting', capabilities: { text: true } };
  const withoutText = { ...listening, capabilities: { text: false } };
  const ready = { ...listening, capabilities: { text: true } };
  expect(hasExecutorHandshake([listening, connecting, withoutText].map((frame) => JSON.stringify(frame)))).toBe(false);
  expect(hasExecutorHandshake(['bad json', JSON.stringify(ready)])).toBe(true);
});

it('requires all three Executor checks in order', () => {
  const all = [
    { name: 'executor-text', ok: true },
    { name: 'executor-dictation', ok: true },
    { name: 'executor-two-way', ok: true },
  ] as const;
  expect(executorVoiceStepsPassed(all)).toBe(true);
  expect(executorVoiceStepsPassed(all.slice(0, 2))).toBe(false);
  expect(executorVoiceStepsPassed([all[0], all[0], all[2]])).toBe(false);
  expect(executorVoiceStepsPassed([all[0], { ...all[1], ok: false }, all[2]])).toBe(false);
});

const transcript = { type: 'transcript', kind: 'final', text: 'Hello. Can you hear me?' };
const receipt = { type: 'delivery', status: 'queued', request_id: 15 };
const frames = [JSON.stringify(transcript), JSON.stringify(receipt)];
const creator = { id: '1', pos: 1, request_id: 15, role: 'operator', text: 'Hello, can you hear me?' };
const reply = { id: '2', pos: 2, role: 'executor', text: 'QA-current-live. Yes, I hear you.' };
const displayed = [reply.text];
const spoken = ['QA-current-live.', 'Yes, I hear you.'];
const replyMarker = 'QA-current-live';

it('requires the acknowledged spoken turn and its marked Executor reply in both thread and voice', () => {
  const turns = [creator, reply];
  expect(executorRoundTrip(frames, turns, displayed, spoken, replyMarker)).toBe(true);
  expect(executorRoundTrip(frames, [{ ...creator, request_id: 16 }, reply], displayed, spoken, replyMarker)).toBe(
    false,
  );
  expect(executorRoundTrip(frames, [reply], displayed, spoken, replyMarker)).toBe(false);
  expect(executorRoundTrip(frames, [creator, { ...reply, pos: 0 }], displayed, spoken, replyMarker)).toBe(false);
  expect(executorRoundTrip(frames, turns, ['A different reply'], spoken, replyMarker)).toBe(false);
  expect(executorRoundTrip(frames, turns, displayed, [spoken[0]!], replyMarker)).toBe(false);
  const clipped = JSON.stringify({ ...transcript, text: 'Can you hear me?' });
  expect(executorRoundTrip([clipped, frames[1]!], turns, displayed, spoken, replyMarker)).toBe(false);
});

it('correlates delivered positions and queued turn markers when request IDs are unavailable', () => {
  const marker = 'abc0123456789def';
  const turn = {
    ...creator,
    request_id: null,
    text: `${creator.text}\n\n[Sent from Open Game Maker: two-way voice, turn ${marker}]`,
  };
  const delivered = JSON.stringify({ type: 'delivery', status: 'delivered', message_pos: turn.pos });
  const queued = JSON.stringify({ type: 'delivery', status: 'queued', turn_marker: marker });
  expect(executorRoundTrip([frames[0]!, delivered], [turn, reply], displayed, spoken, replyMarker)).toBe(true);
  expect(executorRoundTrip([frames[0]!, queued], [turn, reply], displayed, spoken, replyMarker)).toBe(true);
});

it('rejects an unrelated Executor reply even when the browser speaks it', () => {
  const unrelated = { ...reply, text: 'QA-previous-dictation. Build is ready.' };
  const spoken = ['QA-previous-dictation.', 'Build is ready.'];
  expect(executorRoundTrip(frames, [creator, unrelated], [unrelated.text], spoken, replyMarker)).toBe(false);
});

it('rejects a call that reported a voice error even if the Executor reply was received and spoken', () => {
  const failed = [...frames, JSON.stringify({ type: 'error', code: 'session_expired' })];
  expect(executorRoundTrip(failed, [creator, reply], displayed, spoken, replyMarker)).toBe(false);
});

it('reports the OGM-owned thread source only after observing a successful browser response', async () => {
  let observe: ((response: unknown) => Promise<void>) | undefined;
  const page = {
    on: (event: string, listener: (response: unknown) => Promise<void>) => {
      if (event === 'response') observe = listener;
    },
  } as unknown as Parameters<typeof watchExecutorPage>[0];
  const check = watchExecutorPage(page, new Map(), [], []);
  const response = {
    url: () => 'https://preview.example.test/api/v1/me/executor/thread',
    request: () => ({ method: () => 'GET' }),
    ok: () => true,
    json: async () => ({ source: 'ogm' }),
  };
  expect(check.threadSource()).toBe('unknown');
  await observe!({ ...response, ok: () => false });
  expect(check.threadSource()).toBe('unknown');
  await observe!(response);
  expect(check.threadSource()).toBe('ogm');
});
