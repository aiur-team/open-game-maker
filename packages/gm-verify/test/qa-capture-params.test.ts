import { afterEach, expect, it, vi } from 'vitest';
import { captureParams } from '../src/browser.js';

afterEach(() => vi.unstubAllGlobals());

it('enables capture hooks in the opaque bootstrap frame without changing the app or unrelated frames', () => {
  const replaceState = vi.fn();
  vi.stubGlobal('history', { state: null, replaceState });
  vi.stubGlobal('location', { href: 'https://games.example/frame-bootstrap/game/build/index.html?scenario=yard' });
  captureParams({ appOrigin: 'https://app.example', tier: 'mobile' });
  expect(replaceState).toHaveBeenCalledWith(
    null,
    '',
    'https://games.example/frame-bootstrap/game/build/index.html?scenario=yard&build=test&capture=1&tier=mobile',
  );
  replaceState.mockClear();
  vi.stubGlobal('location', { href: 'https://app.example/frame-bootstrap/game/build/index.html' });
  captureParams({ appOrigin: 'https://app.example', tier: 'mobile' });
  vi.stubGlobal('location', { href: 'https://games.example/frame-bootstrap/game/build/not-index.html' });
  captureParams({ appOrigin: 'https://app.example', tier: 'mobile' });
  expect(replaceState).not.toHaveBeenCalled();
});
