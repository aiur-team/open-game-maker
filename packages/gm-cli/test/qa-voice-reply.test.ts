import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { replyAudio, replyFailure, waitForReply } from '../src/qa-voice-reply.js';

const HALF_SECOND_BYTES = 16_000;
type Audio = { type: 'agent_audio'; turn_id: string; format: string; data_b64: string };
const audio = (sample: number, turn_id = 'reply-audio'): Audio => {
  const pcm = Buffer.alloc(HALF_SECOND_BYTES);
  for (let offset = 0; offset < pcm.length; offset += 2) pcm.writeInt16LE(sample, offset);
  return { type: 'agent_audio', turn_id, format: 'pcm_16000', data_b64: pcm.toString('base64') };
};
const said = (text: string) => ({ type: 'transcript', kind: 'final', text });
const caption = (text: string, final = true, turn_id = 'reply-text') => ({ type: 'agent_text', turn_id, text, final });
const wire = (...frames: object[]) => frames.map((frame) => JSON.stringify(frame));
/** What the fake microphone reports once the page has started these buffers. */
const started = (...frames: Audio[]) => {
  const played: Record<string, number> = {};
  for (const { format, data_b64 } of frames)
    played[`${format}:${data_b64}`] = (played[`${format}:${data_b64}`] ?? 0) + 0.5;
  return played;
};

const greeting = audio(1, 'greeting');
const reply = [audio(2), audio(3), audio(4), audio(4)];
const question = said('Hello, can you hear me?');

describe('replyAudio', () => {
  it('counts the reply only after the creator spoke and its caption is final', () => {
    const frames = wire(caption('Hi', false, 'greeting'), greeting, question, reply[0]!, caption('Yes', false));
    expect(replyAudio(frames, started(greeting, reply[0]!))).toEqual({ received: 0, played: 0 });
    const finished = [...frames, ...wire(caption('Yes, I can.'))];
    expect(replyAudio(finished, started(greeting))).toEqual({ received: 0.5, played: 0 });
    expect(replyAudio(finished, started(greeting, reply[0]!))).toEqual({ received: 0.5, played: 0.5 });
  });

  it('ignores a greeting that keeps talking after the creator has spoken', () => {
    const tail = audio(5, 'greeting');
    const frames = wire(greeting, question, tail, caption('Yes.'), reply[0]!);
    expect(replyAudio(frames, started(greeting, tail))).toEqual({ received: 0.5, played: 0 });
  });

  it('counts a repeated buffer as often as it arrives', () => {
    const frames = wire(question, caption('Yes.'), ...reply);
    expect(replyAudio(frames, started(...reply))).toEqual({ received: 2, played: 2 });
  });

  // The agent asks "Are you still there?" when the test stays silent. That is not the reply being checked.
  it('ends the reply at the next turn, even a silent one', () => {
    const prompt = audio(6, 'prompt');
    const frames = wire(question, caption('Yes.'), reply[0]!, said('...'), prompt, caption('Still there?'));
    expect(replyAudio(frames, started(reply[0]!))).toEqual({ received: 0.5, played: 0.5 });
  });

  it('does not take the next prompt for a reply that never had audio', () => {
    const prompt = audio(6, 'prompt');
    const frames = wire(question, caption('Yes.'), said('...'), prompt, caption('Still there?', true, 'prompt-text'));
    expect(replyAudio(frames, started(prompt))).toEqual({ received: 0, played: 0, short: true });
  });

  // The fake microphone cannot see a silent buffer start, so a pause in the reply must not look like a lost frame.
  it('leaves silence out of the audio it expects to hear', () => {
    const frames = wire(question, caption('Yes.'), reply[0]!, audio(0), reply[1]!);
    expect(replyAudio(frames, started(reply[0]!, reply[1]!))).toEqual({ received: 1, played: 1 });
  });
});

describe('waitForReply', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Reads a call that has this many reply frames received and started after each read; the last state repeats. */
  function call(steps: [received: number, started: number][], onRead?: (index: number) => Promise<void>) {
    let index = 0;
    return async () => {
      await onRead?.(index);
      const [received, count] = steps[Math.min(index++, steps.length - 1)]!;
      const frames = wire(question, caption('Yes.'), ...reply.slice(0, received));
      return replyAudio(frames, started(...reply.slice(0, count)));
    };
  }

  async function outcome(read: ReturnType<typeof call>, timeoutMs = 30_000) {
    const ended = waitForReply(read, timeoutMs);
    await vi.advanceTimersByTimeAsync(120_000);
    return ended;
  }

  it('waits until the whole reply has played', async () => {
    const heard = await outcome(
      call([
        [0, 0],
        [1, 1],
        [3, 1],
        [4, 2],
        [4, 3],
        [4, 4],
      ]),
    );
    expect(heard).toEqual({ received: 2, played: 2 });
    expect(replyFailure(heard)).toBeNull();
  });

  // Counting the first sound as the reply let a call pass that Kevin would hear break off mid-word.
  it('fails a reply that breaks off after its first frame', async () => {
    const heard = await outcome(
      call([
        [1, 1],
        [4, 1],
      ]),
    );
    expect(replyFailure(heard)).toBe('the reply was cut off: the app played 0.5 s of 2.0 s');
  });

  it('fails a reply that never starts playing', async () => {
    expect(replyFailure(await outcome(call([[4, 0]])))).toBe(
      'no finalized reply with matching audio playback after the prompt',
    );
  });

  // Everything that arrived was played, so only the interruption shows that the rest of the reply never came.
  it('fails a reply the voice host interrupted', () => {
    const interruption = { type: 'interrupted' };
    const heard = replyAudio(wire(question, caption('Yes.'), reply[0]!, interruption), started(reply[0]!));
    expect(replyFailure(heard)).toBe('the reply was interrupted: the app played 0.5 s');
    // The creator's question stops a greeting that is still talking; the reply after it is whole.
    const whole = wire(greeting, question, interruption, caption('Yes.'), reply[0]!);
    expect(replyFailure(replyAudio(whole, started(reply[0]!)))).toBeNull();
  });

  // The caption arrives whole even when the voice host stops sending its audio, and then nothing on the wire says so.
  it('fails a reply whose audio stops long before its words do, after waiting for the rest', async () => {
    const words = caption('Yes, I can hear you loud and clear, and I am ready to help.');
    const read = async (heard: Audio[]) => replyAudio(wire(question, words, ...heard), started(...heard));
    const cut = await outcome(() => read(reply.slice(0, 1)));
    expect(replyFailure(cut)).toBe('the reply was cut off: only 0.5 s of audio arrived for its caption');
    const after = (seconds: number) => () =>
      read(Date.now() < start + seconds * 1000 ? reply.slice(0, 1) : [...reply, audio(7)]);
    const start = Date.now();
    expect(replyFailure(await outcome(after(10)))).toBeNull();
  });

  // WebKit on a busy host can stop for ten seconds mid-reply. The reads stop with it, so that is not the end.
  it('does not take a stalled page for the end of the reply', async () => {
    const stall = (index: number) =>
      index === 2 ? new Promise<void>((resolve) => setTimeout(resolve, 10_000)) : Promise.resolve();
    const heard = await outcome(
      call(
        [
          [4, 1],
          [4, 1],
          [4, 1],
          [4, 4],
        ],
        stall,
      ),
    );
    expect(replyFailure(heard)).toBeNull();
  });
});
