import { vi } from 'vitest';

import { HostBridge } from './bridge.js';
import { createGameFrame, type GameFrameOptions } from './frame.js';

/** A phone-sized frame whose game declares a stick and three buttons, as Dusk Helm's does. */
export function phoneFrame(
  options: Partial<Pick<GameFrameOptions, 'capabilities' | 'inputMapping' | 'inputProfile' | 'onSystemButton'>> = {},
) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
  const container = document.createElement('div');
  document.body.append(container);
  const on = vi.spyOn(HostBridge.prototype, 'on');
  const frame = createGameFrame({
    container,
    gamesOrigin: 'https://games.test',
    appOrigin: 'https://app.test',
    gameId: 'g',
    buildId: 'b',
    build: 'published',
    mode: 'play',
    playerIndex: 0,
    capabilities: [],
    role: () => 'owner',
    ...options,
  });
  const ready = on.mock.calls.find(([type]) => type === 'ready')?.[1] as (payload: unknown) => void;
  on.mockRestore();
  const receive = (frame.bridge as unknown as { receive(message: unknown): void }).receive.bind(frame.bridge);
  let id = 0;
  /* `ready` goes straight to the host's handler: this manifest carries only the inputs under test. */
  const game = (t: string, payload: unknown) =>
    t === 'ready' ? ready(payload) : receive({ v: 1, id: `game-${++id}`, t, payload });
  const layer = frame.iframe.nextElementSibling as HTMLElement;
  const shown = (selector: string) => {
    const control = layer.querySelector<HTMLElement>(selector);
    return !layer.hidden && control !== null && control.style.visibility !== 'hidden';
  };
  return { frame, game, layer, shown };
}

export const manifest = {
  inputs: { actions: { move: 'stick', attack: 'button', use: 'button', cast: 'button', block: 'button' } },
};
