import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installAssetImages } from './asset-image.js';

const root = 'https://games.example.test/frame/game/build/';
let cleanup: (() => void) | undefined;

beforeEach(() => {
  // Model a detached image that would be collected without a pending owner.
  vi.stubGlobal(
    'WeakRef',
    class {
      deref() {
        return undefined;
      }
    },
  );
});

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('assigns a native source to a detached image after the bridge read', async () => {
  const request = vi.fn().mockResolvedValue({
    status: 200,
    headers: { 'x-ogm-asset-content-type': 'image/png' },
    body: new TextEncoder().encode('pixels').buffer,
  });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:detached');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  cleanup = installAssetImages(root, 'game', 'build', { request }).dispose;
  const image = new Image();
  image.src = 'detached.png';
  await vi.waitFor(() => expect(image.getAttribute('src')).toBe('blob:detached'));
});

it('delivers failed bridge reads to a detached image', async () => {
  const request = vi.fn().mockRejectedValue(new Error('Asset unavailable'));
  cleanup = installAssetImages(root, 'game', 'build', { request }).dispose;
  const image = new Image();
  const onError = vi.fn();
  image.addEventListener('error', onError);
  image.src = 'missing.png';
  await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
});
