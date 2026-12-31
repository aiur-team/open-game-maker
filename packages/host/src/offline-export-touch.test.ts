import { afterEach, expect, it, vi } from 'vitest';

const createGameFrame = vi.hoisted(() => vi.fn());
vi.mock('./frame.js', () => ({ createGameFrame }));

import { mountOfflineExport } from './offline-export.js';

afterEach(() => vi.unstubAllGlobals());

it('reports touch from an older game inside an offline export frame', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  mountOfflineExport(
    document.createElement('main'),
    document.createElement('p'),
    {
      gameId: 'game',
      buildId: 'build',
      html: '<html><head></head><body></body></html>',
      gameScript: '',
      frameScript: '',
      files: {},
    },
    'test-nonce',
  );
  const options = createGameFrame.mock.calls[0]![0];
  const html = options.offlineDocument({ hostOrigin: 'https://host.invalid', nonce: 'identity' }) as string;
  const scripts = new DOMParser().parseFromString(html, 'text/html').querySelectorAll('script');
  const observer = [...scripts].find((script) => script.textContent?.includes('ogm.frame.touch.v1'));
  expect(observer?.nonce).toBe('test-nonce');
  const postMessage = vi.fn();
  const listeners = new Map<string, (event: { pointerType: string }) => void>();
  const fakeWindow = {
    parent: { postMessage },
    addEventListener: (name: string, callback: (event: { pointerType: string }) => void) =>
      listeners.set(name, callback),
  };
  new Function('window', observer!.textContent!)(fakeWindow);
  listeners.get('pointerdown')?.({ pointerType: 'mouse' });
  expect(postMessage).toHaveBeenLastCalledWith({ type: 'ogm.frame.other.v1', mouse: true }, '*');
  listeners.get('pointerdown')?.({ pointerType: 'touch' });
  expect(postMessage).toHaveBeenLastCalledWith({ type: 'ogm.frame.touch.v1' }, '*');
  listeners.get('keydown')?.({ pointerType: '' });
  expect(postMessage).toHaveBeenLastCalledWith({ type: 'ogm.frame.other.v1' }, '*');
});
