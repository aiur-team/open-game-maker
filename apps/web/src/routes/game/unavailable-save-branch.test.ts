import { expect, it, vi } from 'vitest';
import type { GameManifest } from '@ogm/contracts/browser';

vi.mock('../../lib/notify/slice', () => ({ pushToast: vi.fn() }));
import { unavailableSaveOptions } from './startup-save';

it('allows a game without saves to start when its branch cannot be resolved', async () => {
  const options = unavailableSaveOptions();
  await expect(options.startupRestore({ saves: false } as GameManifest)).resolves.toBeUndefined();
  await expect(options.startupRestore({ saves: true } as GameManifest)).rejects.toThrow('save branch unavailable');
});
