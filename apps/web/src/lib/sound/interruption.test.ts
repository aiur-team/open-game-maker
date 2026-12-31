import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeAudioContext } from '../../test/audio-mock';

type Sound = typeof import('./index');

// lib/sound keeps one context per module instance: load a fresh copy for each test.
async function loadSound(): Promise<{ sound: Sound; ctx: FakeAudioContext }> {
  vi.resetModules();
  const sound = await import('./index');
  return { sound, ctx: FakeAudioContext.last! };
}

const fetchMock = vi.fn(async () => new Response(new ArrayBuffer(8), { headers: { 'content-type': 'audio/mpeg' } }));

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  (navigator as unknown as { audioSession: { type: string } }).audioSession = { type: 'auto' };
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('sound after an interruption', () => {
  // Kevin 12-23: on iPhone "the sound just stopped ... on full app, until refresh". A call, a notification, the lock
  // screen or a trip to another app stops the one app context; nothing may leave it off unless the player muted it.
  const setHidden = (hidden: boolean) => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
    document.dispatchEvent(new Event('visibilitychange'));
  };
  afterEach(() => {
    vi.restoreAllMocks();
    document.querySelectorAll('[data-sound-resume]').forEach((cover) => cover.remove());
  });

  it('restarts a context that came back from the background reporting running but silent, inside the next tap', async () => {
    const { ctx } = await loadSound();
    window.dispatchEvent(new Event('pointerup'));
    await flush();
    setHidden(true);
    await flush();
    // iOS restores the state on return without restoring the output; only suspend + resume inside a tap revives it.
    ctx.state = 'running';
    setHidden(false);
    await flush();
    ctx.suspend.mockClear();
    ctx.resume.mockClear();

    window.dispatchEvent(new Event('pointerup'));
    await flush();

    expect(ctx.suspend).toHaveBeenCalledOnce();
    expect(ctx.resume).toHaveBeenCalledOnce();
    expect(ctx.state).toBe('running');

    // Once revived, later taps leave it alone: a suspend on every tap would click and gap the sound.
    window.dispatchEvent(new Event('pointerup'));
    await flush();
    expect(ctx.suspend).toHaveBeenCalledOnce();
  });

  it('resumes on return even when iOS had already interrupted the context before the page hid', async () => {
    const { ctx } = await loadSound();
    window.dispatchEvent(new Event('pointerup'));
    await flush();
    ctx.state = 'interrupted' as AudioContextState;
    ctx.dispatchEvent(new Event('statechange'));
    setHidden(true);
    ctx.resume.mockClear();

    setHidden(false);

    expect(ctx.resume).toHaveBeenCalledOnce();
  });

  it('resumes when Safari restores the page from its back/forward cache', async () => {
    const { ctx } = await loadSound();
    window.dispatchEvent(new Event('pointerup'));
    await flush();
    window.dispatchEvent(new Event('pagehide'));
    await flush();
    expect(ctx.state).toBe('suspended');
    ctx.resume.mockClear();

    window.dispatchEvent(new Event('pageshow'));

    expect(ctx.resume).toHaveBeenCalledOnce();
  });
});

const setHidden = (hidden: boolean) => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
  document.dispatchEvent(new Event('visibilitychange'));
};
// The last gain before the speakers: everything the app plays (its music, effects and a game's mirrored sound).
const output = (ctx: FakeAudioContext) =>
  ctx.gains.find((g) => g.connect.mock.calls.some(([to]) => to === ctx.destination))!;

describe('sound while the page is hidden', () => {
  afterEach(() => vi.useRealTimers());
  it('fades out within 100 ms when the page hides and fades back in, without a restart, when it shows', async () => {
    vi.useFakeTimers();
    const { ctx } = await loadSound();
    window.dispatchEvent(new Event('pointerup'));
    await vi.advanceTimersByTimeAsync(0);
    const out = output(ctx);
    const starts = ctx.resume.mock.calls.length;

    setHidden(true);
    // A hard suspend stops the output mid-wave and clicks: fade first, then suspend once silent.
    const [down] = out.gain.setTargetAtTime.mock.calls.at(-1)!;
    expect(down).toBe(0);
    expect(out.gain.setTargetAtTime.mock.calls.at(-1)![2]).toBeLessThanOrEqual(0.02);
    await vi.advanceTimersByTimeAsync(60);
    expect(ctx.suspend).not.toHaveBeenCalled();
    ctx.currentTime += 0.1;
    await vi.advanceTimersByTimeAsync(40);
    expect(ctx.suspend).toHaveBeenCalledOnce();
    expect(ctx.state).toBe('suspended');

    out.gain.setTargetAtTime.mockClear();
    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    // Resume where it paused (no new sources), from the faded-out level up to full over a short fade.
    expect(ctx.resume.mock.calls.length).toBe(starts + 1);
    const [up, , tau] = out.gain.setTargetAtTime.mock.calls.at(-1)!;
    expect(up).toBe(1);
    expect(tau).toBeGreaterThanOrEqual(0.05);
    // It comes back from silence, not from the level the hide froze.
    expect(out.gain.setValueAtTime).toHaveBeenLastCalledWith(0, ctx.currentTime);
  });

  it("plays a game's sound through the same fade, past the app's volume", async () => {
    const { ctx } = await loadSound();
    const { appAudioOutput } = await import('../../features/editor/app-audio-output');
    const { master } = await import('./context');

    const { destination } = appAudioOutput(document.createElement('div'), null, undefined);

    expect(destination).toBe(output(ctx));
    expect(destination).not.toBe(master);
    // The app's own sound reaches the same fade through its volume.
    expect(master.connect).toHaveBeenCalledWith(destination);
  });

  it('does not suspend when the page shows again before the fade-out ends', async () => {
    vi.useFakeTimers();
    const { ctx } = await loadSound();
    window.dispatchEvent(new Event('pointerup'));
    await vi.advanceTimersByTimeAsync(0);

    setHidden(true);
    setHidden(false);
    await vi.advanceTimersByTimeAsync(200);

    expect(ctx.suspend).not.toHaveBeenCalled();
    expect(ctx.state).toBe('running');
  });
});

describe('the suspend of a hidden page', () => {
  afterEach(() => vi.useRealTimers());

  // #4406: on a loaded machine a timer fires before the audio thread has rendered the fade.
  it('suspends only once the audio clock has passed the end of the fade', async () => {
    vi.useFakeTimers();
    const { ctx } = await loadSound();
    window.dispatchEvent(new Event('pointerup'));
    await vi.advanceTimersByTimeAsync(0);
    const out = output(ctx);

    setHidden(true);
    const tau = out.gain.setTargetAtTime.mock.calls.at(-1)![2] as number;
    ctx.currentTime = 0.04;
    await vi.advanceTimersByTimeAsync(300);
    expect(ctx.suspend).not.toHaveBeenCalled();
    // 45 dB down after 5.2 time constants.
    ctx.currentTime = 5.1 * tau;
    await vi.advanceTimersByTimeAsync(20);
    expect(ctx.suspend).not.toHaveBeenCalled();
    ctx.currentTime = 0.095;
    await vi.advanceTimersByTimeAsync(20);
    expect(ctx.suspend).toHaveBeenCalledOnce();
  });

  it('suspends all the same when the audio clock is stuck', async () => {
    vi.useFakeTimers();
    const { ctx } = await loadSound();
    window.dispatchEvent(new Event('pointerup'));
    await vi.advanceTimersByTimeAsync(0);

    setHidden(true);
    await vi.advanceTimersByTimeAsync(450);
    expect(ctx.suspend).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(70);

    expect(ctx.suspend).toHaveBeenCalledOnce();
  });
});

describe('a tap inside the game while the sound is off', () => {
  it('a tap inside the game restarts stopped sound, and on iPhone one cover takes the next tap on the app page', async () => {
    vi.useFakeTimers();
    const { ctx } = await loadSound();
    const { resumeFromGame } = await import('./context');
    const layer = document.createElement('div');
    document.body.append(layer);
    // iOS will not resume from a tap that only the game frame saw.
    ctx.resume.mockImplementation(async () => undefined);

    resumeFromGame(layer);
    expect(ctx.resume).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(300);
    const cover = layer.querySelector<HTMLElement>('[data-sound-resume]');
    expect(cover).not.toBeNull();
    // A second tap in the game while the cover is up adds no second cover.
    resumeFromGame(layer);
    vi.advanceTimersByTime(300);
    expect(layer.querySelectorAll('[data-sound-resume]')).toHaveLength(1);

    ctx.resume.mockImplementation(async () => {
      ctx.state = 'running';
      ctx.dispatchEvent(new Event('statechange'));
    });
    cover!.dispatchEvent(new Event('touchend', { bubbles: true }));
    await Promise.resolve();

    expect(ctx.state).toBe('running');
    expect(layer.querySelector('[data-sound-resume]')).toBeNull();
    vi.useRealTimers();
    layer.remove();
  });

  it('adds no cover when the tap in the game was enough to restart the sound', async () => {
    vi.useFakeTimers();
    await loadSound();
    const { resumeFromGame } = await import('./context');
    const layer = document.createElement('div');
    document.body.append(layer);

    resumeFromGame(layer);
    await Promise.resolve();
    vi.advanceTimersByTime(300);

    expect(layer.querySelector('[data-sound-resume]')).toBeNull();
    vi.useRealTimers();
    layer.remove();
  });
});
