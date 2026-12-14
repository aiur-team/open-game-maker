import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startCapture } from '../src/audio/capture.js';
import { PcmPlayer } from '../src/audio/playback.js';

// Safari's rule (WebCore MediaDevices::getUserMedia): an audio capture is refused while the page's audio session is
// anything but 'auto' or 'play-and-record'. The app sets 'playback' on every tap, which is why voice never started
// on Kevin's iPhone (#1325).
function safariNavigator(type: string) {
  const audioSession = { type };
  const tracks = [Object.assign(new EventTarget(), { enabled: true, muted: false, stop: vi.fn(), readyState: 'live' })];
  const getUserMedia = vi.fn(async () => {
    if (audioSession.type !== 'auto' && audioSession.type !== 'play-and-record') {
      throw new DOMException('AudioSession category is not compatible with audio capture.', 'InvalidStateError');
    }
    return { getTracks: () => tracks, getAudioTracks: () => tracks };
  });
  return { audioSession, mediaDevices: { getUserMedia }, tracks };
}

class FakeContext {
  static latest: FakeContext | undefined;

  onAudioProcess: ((event: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | undefined;

  constructor() {
    FakeContext.latest = this;
  }

  resume(): Promise<void> {
    return Promise.resolve();
  }
  sampleRate = 48_000;
  state = 'running';
  destination = {};
  close = vi.fn(async () => undefined);
  createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  createAnalyser = () => ({
    fftSize: 8,
    getFloatTimeDomainData: (data: Float32Array) => data.fill(0.2),
    disconnect: vi.fn(),
  });
  createScriptProcessor = () => ({
    addEventListener: (
      _type: string,
      listener: (event: { inputBuffer: { getChannelData: () => Float32Array } }) => void,
    ) => {
      this.onAudioProcess = listener;
    },
    connect: vi.fn(),
    disconnect: vi.fn(),
  });
  createGain = () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() });
  createBufferSource = () => ({ buffer: null, connect: vi.fn(), start: vi.fn() });
  createBuffer = () => ({});
}

describe('capture audio session', () => {
  let nav: ReturnType<typeof safariNavigator>;

  beforeEach(() => {
    nav = safariNavigator('playback');
    vi.stubGlobal('navigator', nav);
    vi.stubGlobal('AudioContext', FakeContext);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('opens the microphone after the app chose playback, and gives playback back when it closes', async () => {
    const capture = await startCapture(() => undefined);

    expect(nav.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
    expect(nav.audioSession.type).toBe('play-and-record');

    capture.stop();

    expect(nav.tracks[0]!.stop).toHaveBeenCalled();
    // The silent-switch fix still holds for game and menu sounds once the call is over.
    expect(nav.audioSession.type).toBe('playback');
  });

  it('keeps recording while the voice reply plays, so the conversation can go on', async () => {
    const capture = await startCapture(() => undefined);

    const prepared = new FakeContext();
    const contextFactory = vi.fn(() => new FakeContext() as unknown as AudioContext);
    const player = new PcmPlayer(contextFactory, prepared as unknown as AudioContext);
    await player.unlock();

    expect(nav.audioSession.type).toBe('play-and-record');
    expect(contextFactory).not.toHaveBeenCalled();
    player.close();
    expect(prepared.close).toHaveBeenCalledOnce();
    capture.stop();
  });

  it('replaces an interrupted source after a reply while preserving the audio context and selected mute', async () => {
    const capture = await startCapture(() => undefined);
    const context = FakeContext.latest!;
    await capture.recoverSource();
    expect(nav.mediaDevices.getUserMedia).toHaveBeenCalledOnce();

    nav.tracks[0]!.muted = true;
    capture.setMuted(true);
    const replacement = safariNavigator('play-and-record');
    nav.mediaDevices.getUserMedia.mockImplementationOnce(replacement.mediaDevices.getUserMedia);
    await capture.recoverSource();
    expect(nav.mediaDevices.getUserMedia).toHaveBeenCalledTimes(2);
    expect(nav.tracks[0]!.stop).toHaveBeenCalledOnce();
    expect(replacement.tracks[0]!.enabled).toBe(false);
    expect(FakeContext.latest).toBe(context);

    capture.setMuted(false);
    expect(replacement.tracks[0]!.enabled).toBe(true);
    capture.stop();
    expect(replacement.tracks[0]!.stop).toHaveBeenCalledOnce();
  });

  it('mutes the microphone track without ending the audio session', async () => {
    const capture = await startCapture(() => undefined);
    capture.setMuted(true);
    expect(nav.tracks[0]!.enabled).toBe(false);
    expect(nav.audioSession.type).toBe('play-and-record');

    capture.setMuted(false);
    expect(nav.tracks[0]!.enabled).toBe(true);
    capture.stop();
  });

  it('reports a lost microphone but not a deliberate stop', async () => {
    const failed = vi.fn();
    const capture = await startCapture(() => undefined, undefined, undefined, failed);
    nav.tracks[0]!.dispatchEvent(new Event('ended'));
    expect(failed).toHaveBeenCalledOnce();
    capture.stop();
    nav.tracks[0]!.dispatchEvent(new Event('ended'));
    expect(failed).toHaveBeenCalledOnce();
  });

  it('reports a normalized waveform level and flattens it while muted', async () => {
    const level = vi.fn();
    const capture = await startCapture(() => undefined, level);

    FakeContext.latest!.onAudioProcess!({ inputBuffer: { getChannelData: () => new Float32Array(8).fill(0.2) } });
    expect(level.mock.lastCall?.[0]).toBeCloseTo(0.8);

    capture.setMuted(true);
    expect(level).toHaveBeenLastCalledWith(0);
    capture.stop();
  });

  it('resumes the audio context before microphone permission resolves', async () => {
    let grant!: (stream: Awaited<ReturnType<typeof nav.mediaDevices.getUserMedia>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof nav.mediaDevices.getUserMedia>>>((resolve) => {
      grant = resolve;
    });
    nav.mediaDevices.getUserMedia.mockImplementationOnce(() => pending);
    const resume = vi.spyOn(FakeContext.prototype, 'resume');
    const capture = startCapture(() => undefined);
    expect(resume).toHaveBeenCalledOnce();
    grant({ getTracks: () => nav.tracks, getAudioTracks: () => nav.tracks });
    (await capture).stop();
  });

  it('keeps the session for recording until the last of two captures closes', async () => {
    const first = await startCapture(() => undefined);
    const second = await startCapture(() => undefined);

    first.stop();
    expect(nav.audioSession.type).toBe('play-and-record');
    second.stop();
    expect(nav.audioSession.type).toBe('playback');
  });

  it('restores the session when the microphone is refused', async () => {
    nav.mediaDevices.getUserMedia.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));

    await expect(startCapture(() => undefined)).rejects.toMatchObject({ name: 'NotAllowedError' });

    expect(nav.audioSession.type).toBe('playback');
  });

  it('closes the microphone and restores the session when audio setup fails after it opened', async () => {
    const resume = vi.spyOn(FakeContext.prototype, 'resume').mockRejectedValueOnce(new Error('interrupted'));

    await expect(startCapture(() => undefined)).rejects.toThrow('interrupted');

    expect(resume).toHaveBeenCalledOnce();
    expect(nav.tracks[0]!.stop).toHaveBeenCalled();
    expect(nav.audioSession.type).toBe('playback');
  });

  it('closes the microphone and restores the session when the audio context cannot be created', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          throw new DOMException('too many contexts', 'NotSupportedError');
        }
      },
    );

    await expect(startCapture(() => undefined)).rejects.toMatchObject({ name: 'NotSupportedError' });

    expect(nav.tracks[0]!.stop).toHaveBeenCalled();
    expect(nav.audioSession.type).toBe('playback');
  });

  it('still plays through the silent switch when no microphone is open', async () => {
    nav.audioSession.type = 'auto';

    await new PcmPlayer(() => new FakeContext() as unknown as AudioContext).unlock();

    expect(nav.audioSession.type).toBe('playback');
  });
});
