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
