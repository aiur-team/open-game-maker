import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSettings, saveSettings } from '../../features/editor/hud/settings';
import { CreationForge } from './CreationForge';

const sound = vi.hoisted(() => {
  const source = {
    buffer: null as AudioBuffer | null,
    onended: null as (() => void) | null,
    connect: vi.fn(),
    disconnect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  };
  const gain = { disconnect: vi.fn() };
  return {
    source,
    gain,
    createBufferSource: vi.fn(() => source),
    node: vi.fn(() => gain),
    load: vi.fn(),
    status: vi.fn(),
    getVolume: vi.fn(),
    unsubscribe: vi.fn(),
    onChange: vi.fn(),
  };
});

vi.mock('../../lib/sound/context', () => ({
  ctx: { createBufferSource: sound.createBufferSource },
  node: sound.node,
  sfxBus: {},
  status: sound.status,
  getVolume: sound.getVolume,
  onChange: sound.onChange,
}));
vi.mock('../../lib/sound/music', () => ({ load: sound.load }));

const decoded = { duration: 0.37 } as AudioBuffer;
const motion = new EventTarget() as EventTarget & { matches: boolean };

function iteration(element: Element, animationName = 'game-loading-forge-strike') {
  const event = new Event('animationiteration', { bubbles: true });
  Object.defineProperty(event, 'animationName', { value: animationName });
  fireEvent(element, event);
}

async function mount() {
  const view = render(<CreationForge />);
  const forge = view.container.querySelector('.game-loading-forge')!;
  // The preloaded sound settles before a later impact.
  await act(async () => {});
  return { ...view, forge };
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  sound.source.onended = null;
  sound.load.mockResolvedValue(decoded);
  sound.status.mockReturnValue('on');
  sound.getVolume.mockReturnValue(1);
  sound.onChange.mockReturnValue(sound.unsubscribe);
  motion.matches = false;
  vi.stubGlobal('matchMedia', () => motion);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('the creation forge strike', () => {
  it('waits for the preload and plays on the impact marker, ignoring the sprite clocks', async () => {
    let resolve!: (value: AudioBuffer) => void;
    sound.load.mockReturnValue(new Promise<AudioBuffer>((done) => (resolve = done)));
    const { forge } = await mount();
    expect(sound.load).toHaveBeenCalledWith('sfx', new URL('/coming-soon/hammer-anvil-strike.mp3', location.href).href);
    expect(forge).toHaveAttribute('aria-hidden', 'true');
    iteration(forge);
    expect(sound.createBufferSource).not.toHaveBeenCalled();
    await act(async () => resolve(decoded));
    expect(sound.source.start).not.toHaveBeenCalled();
    iteration(forge, 'game-loading-forge-frame');
    iteration(forge, 'game-loading-forge-row');
    expect(sound.source.start).not.toHaveBeenCalled();
    iteration(forge);
    expect(sound.source.buffer).toBe(decoded);
    expect(sound.source.start).toHaveBeenCalledOnce();
    expect(sound.node).toHaveBeenCalledWith(expect.anything(), 0.5);
    iteration(forge);
    expect(sound.source.start).toHaveBeenCalledOnce();
    sound.source.onended?.();
    expect(sound.source.disconnect).toHaveBeenCalledOnce();
    expect(sound.gain.disconnect).toHaveBeenCalledOnce();
    iteration(forge);
    expect(sound.source.start).toHaveBeenCalledTimes(2);
  });

  it('skips locked, muted, zero-volume, and hidden impacts', async () => {
    const { forge } = await mount();
    sound.status.mockReturnValue('tap');
    iteration(forge);
    sound.status.mockReturnValue('off');
    iteration(forge);
    sound.status.mockReturnValue('on');
    sound.getVolume.mockReturnValue(0);
    iteration(forge);
    sound.getVolume.mockReturnValue(1);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    iteration(forge);
    hidden.mockReturnValue(false);
    act(() => saveSettings({ ...loadSettings(), mute: true }));
    iteration(forge);
    act(() => saveSettings({ ...loadSettings(), mute: false, volume: 0 }));
    iteration(forge);
    expect(sound.source.start).not.toHaveBeenCalled();
    act(() => saveSettings({ ...loadSettings(), volume: 1 }));
    iteration(forge);
    expect(sound.source.start).toHaveBeenCalledOnce();
  });
});

describe('creation forge sound lifecycle', () => {
  it('releases a playing strike when studio sound is muted or its volume reaches zero', async () => {
    const { forge } = await mount();
    const notify = sound.onChange.mock.calls[0]![0] as (status: 'on' | 'off') => void;
    iteration(forge);
    sound.status.mockReturnValue('off');
    notify('off');
    expect(sound.source.stop).toHaveBeenCalledOnce();
    expect(sound.source.disconnect).toHaveBeenCalledOnce();
    expect(sound.gain.disconnect).toHaveBeenCalledOnce();
    iteration(forge);
    sound.status.mockReturnValue('on');
    notify('on');
    expect(sound.source.start).toHaveBeenCalledOnce();
    iteration(forge);
    expect(sound.source.start).toHaveBeenCalledTimes(2);
    sound.getVolume.mockReturnValue(0);
    notify('on');
    expect(sound.source.stop).toHaveBeenCalledTimes(2);
    expect(sound.source.disconnect).toHaveBeenCalledTimes(2);
    expect(sound.gain.disconnect).toHaveBeenCalledTimes(2);
    iteration(forge);
    sound.getVolume.mockReturnValue(1);
    notify('on');
    expect(sound.source.start).toHaveBeenCalledTimes(2);
    iteration(forge);
    expect(sound.source.start).toHaveBeenCalledTimes(3);
  });

  it('freezes for app and system reduced motion and releases a playing strike', async () => {
    const { forge } = await mount();
    iteration(forge);
    act(() => saveSettings({ ...loadSettings(), reduceMotion: true }));
    expect(forge).toHaveAttribute('data-reduced-motion', 'true');
    expect(sound.source.stop).toHaveBeenCalledOnce();
    iteration(forge);
    act(() => saveSettings({ ...loadSettings(), reduceMotion: false }));
    expect(forge).not.toHaveAttribute('data-reduced-motion');
    motion.matches = true;
    act(() => motion.dispatchEvent(new Event('change')));
    expect(forge).toHaveAttribute('data-reduced-motion', 'true');
    iteration(forge);
    expect(sound.source.start).toHaveBeenCalledOnce();
  });

  it('stops an active sound when hidden and when the forge unmounts', async () => {
    const { forge, unmount } = await mount();
    iteration(forge);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(sound.source.stop).toHaveBeenCalledOnce();
    expect(sound.source.disconnect).toHaveBeenCalledOnce();
    expect(sound.gain.disconnect).toHaveBeenCalledOnce();
    hidden.mockReturnValue(false);
    iteration(forge);
    unmount();
    expect(sound.source.stop).toHaveBeenCalledTimes(2);
    expect(sound.gain.disconnect).toHaveBeenCalledTimes(2);
    expect(sound.unsubscribe).toHaveBeenCalledOnce();
  });

  it('does not queue a sound when the decode completes after unmount', async () => {
    let resolve!: (value: AudioBuffer) => void;
    sound.load.mockReturnValue(new Promise<AudioBuffer>((done) => (resolve = done)));
    const { forge, unmount } = await mount();
    iteration(forge);
    unmount();
    await act(async () => resolve(decoded));
    expect(sound.source.start).not.toHaveBeenCalled();
  });
});
