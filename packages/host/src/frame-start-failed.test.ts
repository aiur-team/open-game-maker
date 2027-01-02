import { expect, it, vi } from 'vitest';

import * as assetNavigate from './asset-navigate.js';
import { createGameFrame } from './frame.js';

it('passes on that the start of its own frame failed, and leaves the frame to who shows it', () => {
  const connected = new Promise<boolean>(() => undefined);
  vi.spyOn(assetNavigate, 'navigateAssetFrame').mockReturnValue({ connected, dispose: vi.fn() });
  const onError = vi.fn();
  const container = document.createElement('div');
  document.body.append(container);
  const frame = createGameFrame({
    container,
    gamesOrigin: 'https://games.test',
    appOrigin: 'https://app.test',
    gameId: 'g',
    buildId: 'b',
    authenticatedAssets: true,
    build: 'published',
    mode: 'play',
    playerIndex: 0,
    capabilities: [],
    role: () => 'player',
    onError,
  });
  const say = (source: MessageEventSource | null) =>
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'ogm.asset.failed' }, origin: 'null', source }));
  say(window);
  expect(onError).not.toHaveBeenCalled();
  say(frame.iframe.contentWindow);
  expect(onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'frame-bootstrap' }));
  expect(container.querySelector('iframe')).not.toBeNull();
  frame.dispose();
});
