import { expect, it, vi } from 'vitest';
import { installAssetStylesheets } from './asset-stylesheet.js';

it.each(['modulepreload', 'preload'])('drops a %s hint for a chunk, which would fetch outside the transport', (rel) => {
  const rewrite = vi.fn();
  const installed = installAssetStylesheets(rewrite);
  const link = document.createElement('link');
  link.rel = rel;
  link.href = 'https://games.example.test/assets/scene-modules.js';
  expect(link.hasAttribute('href')).toBe(false);
  expect(rewrite).not.toHaveBeenCalled();
  installed.dispose();
});

it('fires load for a hint, so a page can turn it into a brokered stylesheet', async () => {
  const rewrite = vi.fn<Parameters<typeof installAssetStylesheets>[0]>(async () => ({
    url: 'blob:css',
    text: '',
    dispose: () => undefined,
  }));
  const installed = installAssetStylesheets(rewrite);
  const link = document.createElement('link');
  const address = 'https://games.example.test/assets/late.css';
  link.onload = () => {
    link.onload = null;
    link.rel = 'stylesheet';
  };
  link.rel = 'preload';
  link.href = address;
  expect(link.href).toBe(address);
  await vi.waitFor(() => expect(rewrite).toHaveBeenCalledWith(address, '', expect.anything()));
  installed.dispose();
});
