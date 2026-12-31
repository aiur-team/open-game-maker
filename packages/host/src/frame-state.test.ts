// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { HostBridge } from './bridge.js';
import { createGameFrame } from './frame.js';

describe('captureState', () => {
  it('gives the state now without adding it to the recording, also after a closed text box, but none once a name was given', async () => {
    const request = vi
      .spyOn(HostBridge.prototype, 'request')
      .mockResolvedValue({ tick: 60, state: { column: 2 } } as never);
    const container = document.createElement('div');
    const frame = createGameFrame({
      container,
      gamesOrigin: 'https://games.test',
      gameId: 'g1',
      buildId: 'b1',
      build: 'draft',
      mode: 'play',
      playerIndex: 0,
      capabilities: [],
      role: () => 'owner',
      replay: { seed: 42 },
    });
    const bridge = frame.bridge as unknown as {
      receive(message: unknown): void;
      transport: { send(message: unknown): void };
    };
    vi.spyOn(bridge.transport, 'send').mockImplementation(() => undefined);
    try {
      for (let ask = 0; ask < 5; ask += 1)
        expect(await frame.captureState()).toMatchObject({ tick: 60, state: { column: 2 } });
      expect((await frame.captureReplay())?.keyframes).toHaveLength(1);
      const ask = (id: string) =>
        bridge.receive({ v: 1, id, t: 'host.textEntry.open', payload: { kind: 'name', maxLength: 16 } });
      ask('closed');
      container.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }));
      expect(container.querySelector('dialog')).toBeNull();
      expect(await frame.captureState()).toMatchObject({ tick: 60 });
      ask('name');
      container.querySelector<HTMLButtonElement>('button[aria-label="Done"]')!.click();
      expect(await frame.captureState()).toBeUndefined();
    } finally {
      frame.dispose();
      request.mockRestore();
    }
  });
});
