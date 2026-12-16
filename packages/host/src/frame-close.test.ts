import { expect, it, vi } from 'vitest';

import { ready } from './bridge.fixture.js';
import { createGameFrame } from './frame.js';

it('keeps an async-save game bridge alive for the final close flush', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const onSaveWrite = vi.fn();
  const frame = createGameFrame({
    container,
    gamesOrigin: 'https://games.test',
    appOrigin: 'https://app.test',
    gameId: 'g1',
    buildId: 'b1',
    build: 'published',
    mode: 'play',
    playerIndex: 0,
    capabilities: [],
    role: () => 'player',
    onSaveWrite,
  });
  const receiver = frame.bridge as unknown as { receive(message: unknown): void };
  const transport = frame.bridge as unknown as { transport: { send(message: unknown): void } };
  vi.spyOn(transport.transport, 'send').mockImplementation(() => undefined);
  const message = ready() as { payload: { manifest: { asyncSaves?: boolean } } };
  message.payload.manifest.asyncSaves = true;
  receiver.receive(message);
  let acknowledge!: () => void;
  const suspend = vi.spyOn(frame.bridge, 'suspend').mockReturnValue(
    new Promise<void>((resolve) => {
      acknowledge = resolve;
    }),
  );
  const close = vi.spyOn(frame.bridge, 'close');
  frame.dispose();
  expect(suspend).toHaveBeenCalledWith({ closing: true });
  expect(close).not.toHaveBeenCalled();
  expect(container.querySelector('iframe')).not.toBeNull();
  expect(container.querySelector('iframe[title="Game"]')).toBeNull();
  receiver.receive({
    v: 1,
    id: 'final',
    t: 'save.write',
    payload: { saveSchemaVersion: 1, data: {}, reason: 'hidden' },
  });
  expect(onSaveWrite).toHaveBeenCalledOnce();
  acknowledge();
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(container.querySelector('iframe')).toBeNull();
  container.remove();
});
