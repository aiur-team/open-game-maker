import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const captures = vi.hoisted(() => [] as Array<{ onChunk: (chunk: string) => void; stop: () => void; open: boolean }>);

vi.mock('../src/audio/capture.js', () => ({
  startCapture: async (onChunk: (chunk: string) => void) => {
    const capture = { onChunk, open: true, stop: () => void (capture.open = false), setMuted() {} };
    captures.push(capture);
    return capture;
  },
}));
vi.mock('../src/audio/playback.js', () => ({
  PcmPlayer: class {
    async unlock() {}
    stop() {}
    close() {}
  },
}));

import { BrowserDictation } from '../src/browser-dictation.js';
import { VoiceClient } from '../src/client.js';
import { Dictation } from '../src/dictation.js';

class FakeWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.CONNECTING;
  sent: Array<Record<string, unknown>> = [];

  constructor() {
    super();
    FakeWebSocket.instances.push(this);
  }

  send(frame: string) {
    this.sent.push(JSON.parse(frame) as Record<string, unknown>);
  }

  close() {
    this.readyState = 3;
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.dispatchEvent(new Event('open'));
  }

  message(frame: object) {
    this.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify({ v: 1, ...frame }) }));
  }
}

/** 0.3 s of 16 kHz PCM16: the least audio Scribe accepts in a commit. */
const SPOKEN_CHUNK = Buffer.alloc(9_600).toString('base64');

beforeEach(() => {
  captures.length = 0;
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('AudioContext', class {});
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openedSocket(index: number) {
  await vi.waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(index));
  const socket = FakeWebSocket.instances[index]!;
  socket.open();
  return socket;
}

async function startCall() {
  const index = FakeWebSocket.instances.length;
  const call = new VoiceClient({ url: 'ws://127.0.0.1/ws/voice', token: 'token', target: { kind: 'executor' } });
  const ended = vi.fn();
  call.on('ended', ended);
  const started = call.startFromGesture();
  const socket = await openedSocket(index);
  await started;
  return { ended, socket, capture: captures.at(-1)! };
}

async function startDictation() {
  const index = FakeWebSocket.instances.length;
  const dictation = new Dictation({ connection: async () => ({ token: 'token', url: 'ws://127.0.0.1/ws/dictate' }) });
  const transcript = vi.fn();
  const error = vi.fn();
  dictation.on('transcript', transcript);
  dictation.on('error', error);
  dictation.pressStart();
  const socket = await openedSocket(index);
  await vi.waitFor(() => expect(captures.length).toBeGreaterThan(index));
  return { dictation, transcript, error, socket, capture: captures[index]! };
}

// A call posts every sentence it hears. One left running behind a second chat, a bug report or a search would send
// those words to its agent, which can start work on them.
it('ends a running call when dictation starts elsewhere', async () => {
  const call = await startCall();
  await startDictation();
  expect(call.ended).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reason: 'user_end' }));
  expect(call.socket.sent.at(-1)).toMatchObject({ type: 'end' });
  expect(call.capture.open).toBe(false);
});

it('leaves one call when a second one starts', async () => {
  const first = await startCall();
  const second = await startCall();
  expect(first.ended).toHaveBeenCalledOnce();
  expect(first.capture.open).toBe(false);
  expect(second.ended).not.toHaveBeenCalled();
  expect(second.capture.open).toBe(true);
});

it('ends a running call when the browser’s own speech input starts', async () => {
  vi.stubGlobal(
    'SpeechRecognition',
    class {
      onend?: () => void;
      start() {}
      stop() {
        this.onend?.();
      }
    },
  );
  const call = await startCall();
  const search = new BrowserDictation();
  const heard = vi.fn();
  search.on('transcript', heard);
  search.pressStart();
  expect(call.ended).toHaveBeenCalledOnce();

  await startCall();
  expect(heard).toHaveBeenCalledExactlyOnceWith({ kind: 'final', text: '' });
});

it('stops a dictation left running elsewhere and leaves its words for review instead of finishing it', async () => {
  const left = await startDictation();
  left.socket.message({ type: 'transcript', kind: 'partial', text: 'Add a' });
  const call = await startCall();
  expect(left.error).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'dictation_interrupted' }));
  expect(left.transcript).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'partial', text: 'Add a' }));
  expect(left.capture.open).toBe(false);
  expect(call.ended).not.toHaveBeenCalled();
});

// Dictation, then Talk live, in one chat: the first is only waiting for its last words when the call opens.
it('lets a released dictation finish its transcript', async () => {
  const released = await startDictation();
  released.capture.onChunk(SPOKEN_CHUNK);
  released.dictation.pressEnd();
  await startCall();
  released.socket.message({ type: 'transcript', kind: 'final', text: 'Add a door' });
  released.socket.message({ type: 'ended' });
  expect(released.transcript).toHaveBeenLastCalledWith({ kind: 'final', text: 'Add a door' });
  expect(released.error).not.toHaveBeenCalled();
});
