import { afterEach, expect, it, vi } from 'vitest';

import { installAssetScripts } from './asset-script.js';

afterEach(() => {
  document.head.querySelectorAll('script').forEach((element) => element.remove());
  vi.restoreAllMocks();
});

it('refuses to execute an authenticated private script without an integrity pin', async () => {
  const request = vi.fn(async () => ({ status: 200, headers: {}, body: new TextEncoder().encode('synthetic').buffer }));
  const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:synthetic');
  const scripts = installAssetScripts(
    'https://games.example.test/g/game/build/',
    { request },
    { requireIntegrity: true },
  );
  const script = document.createElement('script');
  const error = vi.fn();
  script.addEventListener('error', error);
  script.src = 'loader.js';
  document.head.append(script);
  await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
  expect(createUrl).not.toHaveBeenCalled();
  scripts.dispose();
});
