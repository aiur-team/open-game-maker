import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const audio = vi.hoisted(() => ({
  startCapture: vi.fn(),
  captureStop: vi.fn(),
  captureMute: vi.fn(),
  onChunk: undefined as ((chunk: string) => void) | undefined,
  onLevel: undefined as ((level: number) => void) | undefined,
  onFailure: undefined as (() => void) | undefined,
  players: [] as Array<{ enqueue: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }>,
}));

vi.mock('../src/audio/capture.js', () => ({
  startCapture: audio.startCapture,
}));

vi.mock('../src/audio/playback.js', () => ({
  PcmPlayer: class {
    enqueue = vi.fn();
    stop = vi.fn();
    unlock = vi.fn(async () => undefined);
    close = vi.fn();

    constructor() {
      audio.players.push(this);
    }
  },
}));

import { VoiceClient, VoiceClientError } from '../src/client.js';

type Listener = (event: Record<string, unknown>) => void;

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  listeners = new Map<string, Set<Listener>>();
  close = vi.fn(() => {
    this.readyState = 3;
    this.emit('close', { code: 1000 });
  });

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: Listener) {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  send(value: string) {
    this.sent.push(value);
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.emit('open', {});
  }

  message(frame: object) {
    this.emit('message', { data: JSON.stringify(frame) });
  }

  closeWith(code: number) {
    this.readyState = 3;
    this.emit('close', { code });
  }

  error() {
    this.emit('error', {});
  }

  private emit(type: string, event: Record<string, unknown>) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

async function startedClient() {
  const client = new VoiceClient({
    url: 'ws://127.0.0.1:4567/voice?room=one',
    token: 'a token',
    target: { id: 'ticket-42' },
  });
  const started = client.startFromGesture();
  await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
  const socket = FakeWebSocket.instances[0]!;
  socket.open();
  await started;
  return { client, socket };
}

describe('VoiceClient', () => {
  let visibility: EventTarget & { visibilityState: string };

  beforeEach(() => {
    FakeWebSocket.instances = [];
    audio.players.length = 0;
    audio.onChunk = undefined;
    audio.onLevel = undefined;
    audio.onFailure = undefined;
    audio.captureStop.mockClear();
    audio.captureMute.mockClear();
    audio.startCapture.mockReset();
    audio.startCapture.mockImplementation(
      async (
        onChunk: (chunk: string) => void,
        onLevel?: (level: number) => void,
        _context?: AudioContext,
        onFailure?: () => void,
      ) => {
        audio.onChunk = onChunk;
        audio.onLevel = onLevel;
        audio.onFailure = onFailure;
        return { stop: audio.captureStop, setMuted: audio.captureMute, context: {} };
      },
    );
    vi.stubGlobal('WebSocket', FakeWebSocket);
    visibility = new EventTarget() as EventTarget & { visibilityState: string };
    visibility.visibilityState = 'visible';
    vi.stubGlobal('document', visibility);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('connects with the token, starts the target, and streams captured PCM', async () => {
    const { socket } = await startedClient();

    expect(String(socket.url)).toBe('ws://127.0.0.1:4567/voice?room=one&token=a+token');
    expect(JSON.parse(socket.sent[0]!)).toEqual({ v: 1, type: 'start', target: { id: 'ticket-42' } });

    audio.onChunk?.('AA==');
    expect(JSON.parse(socket.sent[1]!)).toEqual({ v: 1, type: 'audio', data_b64: 'AA==' });
  });

  it('keeps microphone capture in the opening gesture while minting a session token', async () => {
    let resolveToken: (token: string) => void = () => {};
    const token = new Promise<string>((resolve) => {
      resolveToken = resolve;
    });
    let speaking = false;
    const client = new VoiceClient({
      url: 'ws://127.0.0.1:4567/voice',
      token: () => token,
      target: { kind: 'executor' },
      playAgentAudio: false,
      shouldSendAudio: () => !speaking,
    });
    const started = client.startFromGesture();
    expect(audio.startCapture).toHaveBeenCalledOnce();
    expect(FakeWebSocket.instances).toHaveLength(0);
    resolveToken('session token');
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const socket = FakeWebSocket.instances[0]!;
    socket.open();
    await started;
    expect(String(socket.url)).toContain('token=session+token');
    socket.message({ v: 1, type: 'agent_audio', format: 'pcm_24000', turn_id: 't1', data_b64: 'AA==' });
    expect(audio.players[0]!.enqueue).not.toHaveBeenCalled();
    speaking = true;
    audio.onChunk?.('AA==');
    speaking = false;
    audio.onChunk?.('AQ==');
    expect(socket.sent.map((frame) => JSON.parse(frame)).filter((frame) => frame.type === 'audio')).toEqual([
      { v: 1, type: 'audio', data_b64: 'AQ==' },
    ]);
  });

  it('ends the conversation when the microphone disconnects', async () => {
    const { client, socket } = await startedClient();
    const errors: string[] = [];
    client.on('error', (frame) => errors.push(frame.code));
    audio.onFailure!();
    expect(errors).toEqual(['mic_lost']);
    expect(socket.sent.map((frame) => JSON.parse(frame))).toContainEqual({ v: 1, type: 'end' });
    expect(audio.captureStop).toHaveBeenCalledOnce();
  });

  it('rejects startup if the microphone disconnects while minting the session token', async () => {
    let resolveToken: (token: string) => void = () => {};
    const token = vi.fn(() => new Promise<string>((resolve) => (resolveToken = resolve)));
    const client = new VoiceClient({ url: 'ws://127.0.0.1/voice', token, target: { kind: 'executor' } });
    const started = client.startFromGesture();
    await vi.waitFor(() => expect(token).toHaveBeenCalledOnce());

    audio.onFailure!();
    resolveToken('session token');

    await expect(started).rejects.toMatchObject({ code: 'mic_lost' });
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(audio.captureStop).toHaveBeenCalledOnce();
  });

  it('stops capture if the page is hidden before the session token arrives', async () => {
    let resolveToken: (token: string) => void = () => {};
    const token = vi.fn(() => new Promise<string>((resolve) => (resolveToken = resolve)));
    const client = new VoiceClient({ url: 'ws://127.0.0.1/voice', token, target: { kind: 'executor' } });
    const onEnded = vi.fn();
    client.on('ended', onEnded);
    const started = client.startFromGesture();
    await vi.waitFor(() => expect(token).toHaveBeenCalledOnce());

    visibility.visibilityState = 'hidden';
    visibility.dispatchEvent(new Event('visibilitychange'));
    expect(audio.captureStop).toHaveBeenCalledOnce();
    expect(onEnded).toHaveBeenCalledOnce();

    resolveToken('session token');
    await started;
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('rejects startup if the microphone disconnects while the socket is connecting', async () => {
    const client = new VoiceClient({ url: 'ws://127.0.0.1/voice', token: 't', target: {} });
    const started = client.startFromGesture();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    audio.onFailure!();
    await expect(started).rejects.toMatchObject({ code: 'mic_lost' });
  });

  it('uses a prepared audio context only for its first session', async () => {
    const context = {} as AudioContext;
    const client = new VoiceClient({ url: 'ws://127.0.0.1/voice', token: 't', target: {}, captureContext: context });
    const first = client.startFromGesture();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    FakeWebSocket.instances[0]!.open();
    await first;
    client.end();
    const second = client.startFromGesture();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    FakeWebSocket.instances[1]!.open();
    await second;
    expect(audio.startCapture.mock.calls[0]![2]).toBe(context);
    expect(audio.startCapture.mock.calls[1]![2]).toBeUndefined();
  });

  it('closes an unused prepared context when the client ends before starting', () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const client = new VoiceClient({
      url: 'ws://127.0.0.1/voice',
      token: 't',
      target: {},
      captureContext: { close } as unknown as AudioContext,
    });
    client.end();
    expect(close).toHaveBeenCalledOnce();
  });

  it('mutes and resumes microphone audio during a live conversation', async () => {
    const { client, socket } = await startedClient();
    client.setMuted(true);
    audio.onChunk?.('muted');
    client.setMuted(false);
    audio.onChunk?.('heard');

    expect(audio.captureMute.mock.calls).toEqual([[true], [false]]);
    expect(socket.sent.map((frame) => JSON.parse(frame).type)).toEqual(['start', 'audio']);
    expect(JSON.parse(socket.sent[1]!)).toMatchObject({ data_b64: 'heard' });
    client.end();
  });

  it('forwards live capture levels to the composer waveform', async () => {
    const onLevel = vi.fn();
    const client = new VoiceClient({
      url: 'ws://127.0.0.1:4567/voice',
      token: 'token',
      target: { id: 'ticket-42' },
      onLevel,
    });
    const started = client.startFromGesture();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    FakeWebSocket.instances[0]!.open();
    await started;

    audio.onLevel?.(0.6);

    expect(onLevel).toHaveBeenCalledWith(0.6);
    client.end();
  });

  it('shares one capture and socket across concurrent starts', async () => {
    const client = new VoiceClient({
      url: 'ws://127.0.0.1:4567/voice',
      token: 'token',
      target: { id: 'ticket-42' },
    });

    const first = client.startFromGesture();
    const second = client.startFromGesture();
    await vi.waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));

    expect(audio.startCapture).toHaveBeenCalledOnce();
    expect(FakeWebSocket.instances).toHaveLength(1);
    FakeWebSocket.instances[0]!.open();
    await Promise.all([first, second]);
  });

  it('cancels a pending start without reopening the session', async () => {
    const client = new VoiceClient({
      url: 'ws://127.0.0.1:4567/voice',
      token: 'token',
      target: { id: 'ticket-42' },
    });
    const ended: string[] = [];
    const errors: string[] = [];
    client.on('ended', (frame) => ended.push(frame.reason));
    client.on('error', (frame) => errors.push(frame.code));

    const started = client.startFromGesture();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const socket = FakeWebSocket.instances[0]!;
    client.end();

    await expect(started).resolves.toBeUndefined();
    socket.open();

    expect(socket.sent).toEqual([]);
    expect(socket.close).toHaveBeenCalledOnce();
    expect(audio.captureStop).toHaveBeenCalledOnce();
    expect(ended).toEqual(['user_end']);
    expect(errors).toEqual([]);
  });

  it('ignores a failed socket closing after a retry connects', async () => {
    const client = new VoiceClient({
      url: 'ws://127.0.0.1:4567/voice',
      token: 'token',
      target: { id: 'ticket-42' },
    });

    const firstStart = client.startFromGesture();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const failedSocket = FakeWebSocket.instances[0]!;
    failedSocket.error();
    await expect(firstStart).rejects.toMatchObject({ code: 'socket_error' });

    const retry = client.startFromGesture();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    const activeSocket = FakeWebSocket.instances[1]!;
    activeSocket.open();
    await retry;
    failedSocket.closeWith(1006);

    activeSocket.message({ v: 1, type: 'state', state: 'listening', capabilities: { text: true } });
    client.sendText('still connected');
    expect(JSON.parse(activeSocket.sent.at(-1)!)).toMatchObject({
      type: 'text',
      text: 'still connected',
    });
  });

  it('maps microphone permission denial to the public error code', async () => {
    audio.startCapture.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    const client = new VoiceClient({
      url: 'ws://127.0.0.1:4567/voice',
      token: 'token',
      target: { id: 'ticket-42' },
    });
    const errors: string[] = [];
    client.on('error', (frame) => errors.push(frame.code));

    await expect(client.startFromGesture()).rejects.toMatchObject({ code: 'mic_denied' });
    expect(errors).toEqual(['mic_denied']);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('dispatches typed frames and controls playback', async () => {
    const { client, socket } = await startedClient();
    const texts: string[] = [];
    client.on('agent_text', (frame) => texts.push(frame.text));

    socket.message({ v: 1, type: 'agent_text', turn_id: 'one', text: 'Hello.', final: true });
    socket.message({ v: 1, type: 'agent_audio', turn_id: 'one', format: 'pcm_16000', data_b64: 'AA==' });
    socket.message({ v: 1, type: 'interrupted', turn_id: 'one' });

    expect(texts).toEqual(['Hello.']);
    expect(audio.players[0]?.enqueue).toHaveBeenCalledOnce();
    expect(audio.players[0]?.stop).toHaveBeenCalledOnce();
  });

  it('sends text only after the host advertises that capability', async () => {
    const { client, socket } = await startedClient();

    client.sendText('before');
    socket.message({ v: 1, type: 'state', state: 'listening', capabilities: { text: true } });
    client.sendText('after');

    expect(socket.sent.map((frame) => JSON.parse(frame).type)).toEqual(['start', 'text']);
    expect(JSON.parse(socket.sent[1]!)).toMatchObject({ text: 'after' });
  });

  it('surfaces unauthorized close and records elapsed minutes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const { client, socket } = await startedClient();
    const errors: string[] = [];
    client.on('error', (frame) => errors.push(frame.code));

    vi.setSystemTime(new Date('2026-01-01T00:01:30Z'));
    socket.closeWith(4401);

    expect(errors).toEqual(['unauthorized']);
    expect(client.minutes()).toBeCloseTo(1.5);
    expect(audio.captureStop).toHaveBeenCalledOnce();
  });

  it('ends the wire session and releases browser audio resources', async () => {
    const { client, socket } = await startedClient();
    const ended: string[] = [];
    client.on('ended', (frame) => ended.push(frame.reason));

    client.end();

    expect(JSON.parse(socket.sent.at(-1)!)).toMatchObject({ type: 'end' });
    expect(audio.captureStop).toHaveBeenCalledOnce();
    expect(audio.players[0]?.close).toHaveBeenCalledOnce();
    expect(socket.close).toHaveBeenCalledOnce();
    expect(ended).toEqual(['user_end']);
  });

  // #2285: a voice host restart drops the socket; the call comes back once instead of ending.
  it('reconnects a dropped call once with the same target and keeps the microphone', async () => {
    const { client, socket } = await startedClient();
    const ended: string[] = [];
    client.on('ended', (frame) => ended.push(frame.reason));

    socket.closeWith(1006);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    const second = FakeWebSocket.instances[1]!;
    expect(String(second.url)).toBe('ws://127.0.0.1:4567/voice?room=one&token=a+token');
    second.open();
    await vi.waitFor(() => expect(second.sent).toHaveLength(1));
    expect(JSON.parse(second.sent[0]!)).toEqual({ v: 1, type: 'start', target: { id: 'ticket-42' } });
    expect(audio.captureStop).not.toHaveBeenCalled();
    expect(ended).toEqual([]);
    audio.onChunk?.('AA==');
    expect(JSON.parse(second.sent.at(-1)!)).toMatchObject({ type: 'audio' });

    second.closeWith(1006);
    expect(ended).toEqual(['transport_lost']);
    expect(audio.captureStop).toHaveBeenCalledOnce();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('reconnects with a fresh token and gives up when the host stays away', async () => {
    vi.useFakeTimers();
    const reconnectToken = vi.fn(async () => 'fresh token');
    const client = new VoiceClient({ url: 'ws://127.0.0.1/voice', token: 'first', target: {}, reconnectToken });
    const started = client.startFromGesture();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    FakeWebSocket.instances[0]!.open();
    await started;
    const ended: string[] = [];
    client.on('ended', (frame) => ended.push(frame.reason));

    FakeWebSocket.instances[0]!.closeWith(1001);
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(attempt + 1));
      FakeWebSocket.instances[attempt]!.closeWith(1006);
      await vi.advanceTimersByTimeAsync(2_000);
    }

    expect(ended).toEqual(['transport_lost']);
    expect(FakeWebSocket.instances.length).toBeLessThanOrEqual(11);
    expect(String(FakeWebSocket.instances[1]!.url)).toContain('token=fresh+token');
    expect(audio.captureStop).toHaveBeenCalledOnce();
  });

  it('does not reconnect a call the host refused', async () => {
    const { client, socket } = await startedClient();
    const ended: string[] = [];
    client.on('ended', (frame) => ended.push(frame.reason));
    socket.closeWith(4401);
    expect(ended).toEqual(['transport_lost']);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('ends a dropped call promptly once its resumable binding has expired', async () => {
    const reconnectToken = vi.fn().mockRejectedValue(new VoiceClientError('session_expired', 'Start another call.'));
    const client = new VoiceClient({ url: 'ws://127.0.0.1/voice', token: 'first', target: {}, reconnectToken });
    const onError = vi.fn();
    const onEnded = vi.fn();
    client.on('error', onError);
    client.on('ended', onEnded);
    const started = client.startFromGesture();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    FakeWebSocket.instances[0]!.open();
    await started;
    FakeWebSocket.instances[0]!.closeWith(1006);

    await vi.waitFor(() =>
      expect(onEnded).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reason: 'transport_lost' })),
    );
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'session_expired' }));
    expect(reconnectToken).toHaveBeenCalledOnce();
    expect(audio.captureStop).toHaveBeenCalledOnce();
  });

  it('does not reconnect a call the host ended', async () => {
    const { client, socket } = await startedClient();
    const ended: string[] = [];
    client.on('ended', (frame) => ended.push(frame.reason));
    socket.message({ v: 1, type: 'ended', reason: 'provider_closed' });
    socket.closeWith(1000);
    expect(ended).toEqual(['provider_closed']);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('ends and closes the session when the page is hidden', async () => {
    const { socket } = await startedClient();

    visibility.visibilityState = 'hidden';
    visibility.dispatchEvent(new Event('visibilitychange'));

    expect(JSON.parse(socket.sent.at(-1)!)).toMatchObject({ type: 'end' });
    expect(audio.captureStop).toHaveBeenCalledOnce();
    expect(socket.close).toHaveBeenCalledOnce();
  });
});
