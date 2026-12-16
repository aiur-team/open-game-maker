import { afterEach, expect, it, vi } from 'vitest';

import { manifest, phoneFrame } from './frame-controls.fixture.js';
import { pad } from './gamepad.fixture.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('shows Deck controls on a game-frame touch and keeps them visible through a held pad', () => {
  let current = { ...pad(0, []), id: 'Valve Controller (Vendor: 28de Product: 1205)' };
  vi.stubGlobal('navigator', { getGamepads: () => [current] });
  const { frame, game, layer } = phoneFrame();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  try {
    game('ready', { protocol: 1, manifest, marks: [], firstFrameSignal: true });
    game('load.frame', {});
    frame.gamepads.poll(10);
    current = { ...pad(0, [1]), id: current.id };
    game('input.modality', { kind: 'touch' });
    expect(layer.hidden).toBe(false);
    frame.gamepads.poll(20);
    expect(layer.hidden).toBe(false);
    game('input.modality', { kind: 'other' });
    expect(layer.hidden).toBe(true);
    game('input.modality', { kind: 'touch' });
    expect(layer.hidden).toBe(false);

    current = { ...pad(0, []), id: current.id };
    frame.gamepads.poll(30);
    current = { ...pad(0, [1]), id: current.id };
    frame.gamepads.poll(40);
    expect(layer.hidden).toBe(true);
  } finally {
    frame.dispose();
  }
});

it('accepts an observed touch only from the game frame and its origin', () => {
  const current = { ...pad(0, [1]), id: 'Valve Controller (Vendor: 28de Product: 1205)' };
  vi.stubGlobal('navigator', { getGamepads: () => [current] });
  const { frame, game, layer } = phoneFrame();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  try {
    game('ready', { protocol: 1, manifest, marks: [], firstFrameSignal: true });
    game('load.frame', {});
    frame.gamepads.poll(10);
    const send = (source: MessageEventSource | null, origin: string) =>
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'ogm.frame.touch.v1' }, source, origin }));
    send(window, 'https://games.test');
    send(frame.iframe.contentWindow, 'https://wrong.test');
    expect(layer.hidden).toBe(true);
    send(frame.iframe.contentWindow, 'https://games.test');
    expect(layer.hidden).toBe(false);
  } finally {
    frame.dispose();
  }
});

it('keeps touch controls visible when an already-held hotkey repeats or is released', () => {
  const { frame, game, layer } = phoneFrame();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  try {
    game('ready', { protocol: 1, manifest, marks: [], firstFrameSignal: true });
    game('load.frame', {});
    game('input.rawKey', { code: 'KeyQ', down: true });
    game('input.modality', { kind: 'touch' });
    expect(layer.hidden).toBe(false);
    game('input.rawKey', { code: 'KeyQ', down: true });
    game('input.rawKey', { code: 'KeyQ', down: false });
    expect(layer.hidden).toBe(false);
    game('input.rawKey', { code: 'KeyQ', down: true });
    expect(layer.hidden).toBe(true);
  } finally {
    frame.dispose();
  }
});

it('applies a saved on-screen controls preference to the active game frame', () => {
  const { frame, game, layer } = phoneFrame();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  try {
    game('ready', { protocol: 1, manifest, marks: [], firstFrameSignal: true });
    game('load.frame', {});
    const settings = { mute: false, volume: 1, textScale: 1, reduceMotion: false };
    frame.setSettings({ ...settings, onScreenControls: 'show' });
    expect(layer.hidden).toBe(false);
    frame.setSettings({ ...settings, onScreenControls: 'hide' });
    expect(layer.hidden).toBe(true);
    frame.setSettings(settings);
    expect(layer.hidden).toBe(true);
  } finally {
    frame.dispose();
  }
});
