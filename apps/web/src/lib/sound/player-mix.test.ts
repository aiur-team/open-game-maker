import { expect, it, vi } from 'vitest';

it('uses the player settings fallback for an invalid saved music volume', async () => {
  vi.resetModules();
  localStorage.setItem('ogm.settings', JSON.stringify({ volume: 0.4, musicVolume: 'invalid' }));
  const context = await import('./context');
  expect(context.musicBus.gain.value).toBeCloseTo(0.2);
  localStorage.removeItem('ogm.settings');
});

it('applies player music and effects settings to the app buses', async () => {
  vi.resetModules();
  const context = await import('./context');
  const music = vi.spyOn(context.musicBus.gain, 'setTargetAtTime');
  const effects = vi.spyOn(context.sfxBus.gain, 'setTargetAtTime');
  window.dispatchEvent(new CustomEvent('ogm:player-settings', { detail: { musicVolume: 0.4, volume: 0.25 } }));
  expect(music).toHaveBeenCalledWith(0.2, expect.any(Number), expect.any(Number));
  expect(effects).toHaveBeenCalledWith(0.15, expect.any(Number), expect.any(Number));
});

it('announces studio mute changes to speech playback', async () => {
  const context = await import('./context');
  const changed = vi.fn();
  window.addEventListener('ogm:studio-muted', changed);
  context.setMuted(true);
  expect(changed).toHaveBeenCalledWith(expect.objectContaining({ detail: true }));
  context.setMuted(false);
  window.removeEventListener('ogm:studio-muted', changed);
});

it('keeps the audio master in step with a mute change from another tab', async () => {
  const context = await import('./context');
  window.dispatchEvent(new StorageEvent('storage', { key: 'ogm.sound', newValue: 'off' }));
  expect(context.isMuted()).toBe(true);
  window.dispatchEvent(new StorageEvent('storage', { key: 'ogm.sound', newValue: 'on' }));
  expect(context.isMuted()).toBe(false);
});
