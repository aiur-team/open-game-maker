import { describe, expect, it, vi } from 'vitest';
import { createVolumeGate } from './volume-gate.js';

// The OGM sound toggle is the player's only mute: the ROM's own mix plays at the host level, never louder.
describe('OGM volume on the emulator', () => {
  it('holds the host level until the core starts, then follows mute and volume', () => {
    const engine = { setVolume: vi.fn() };
    const gate = createVolumeGate(() => engine);
    gate.setSettings({ mute: false, volume: 0.4 });
    expect(engine.setVolume).not.toHaveBeenCalled();
    gate.started();
    expect(engine.setVolume).toHaveBeenLastCalledWith(0.4);
    gate.setSettings({ mute: true, volume: 0.4 });
    expect(engine.setVolume).toHaveBeenLastCalledWith(0);
    gate.setSettings({ mute: false, volume: 0.4 });
    expect(engine.setVolume).toHaveBeenLastCalledWith(0.4);
  });
  it('starts muted when the player muted OGM before the game loaded', () => {
    const engine = { setVolume: vi.fn() };
    const gate = createVolumeGate(() => engine);
    gate.setSettings({ mute: true, volume: 1 });
    gate.started();
    expect(engine.setVolume.mock.calls).toEqual([[0]]);
  });
  it('keeps out-of-range levels inside the emulator gain range', () => {
    const engine = { setVolume: vi.fn() };
    const gate = createVolumeGate(() => engine);
    gate.started();
    gate.setSettings({ mute: false, volume: 3 });
    gate.setSettings({ mute: false, volume: -1 });
    gate.setSettings({ mute: false, volume: Number.NaN });
    expect(engine.setVolume.mock.calls).toEqual([[1], [0], [1]]);
  });
});
