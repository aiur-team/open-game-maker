import { createMemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';

import { watchPlayDocument } from './play-document';

it('keeps the isolated document for a game’s child routes and reloads when leaving the game', async () => {
  const entry = '/G/game/?mode=edit&wasmThreads=1';
  const router = createMemoryRouter([{ path: '*' }], { initialEntries: [entry] });
  const reload = vi.fn();
  watchPlayDocument(router, new URL(entry, window.location.origin), reload);

  await router.navigate('/g/game/assets?mode=edit');
  await router.navigate(-1);
  expect(reload).not.toHaveBeenCalled();

  await router.navigate('/g/game-other#play');
  expect(reload).toHaveBeenCalledOnce();
});

it('reloads an ordinary document when an in-app link opts into isolation', async () => {
  const entry = '/play/game?wasmThreads=1';
  const router = createMemoryRouter([{ path: '*' }], { initialEntries: [entry] });
  const reload = vi.fn();
  watchPlayDocument(router, new URL(entry, window.location.origin), reload);

  await router.navigate('/g/game', { replace: true });
  expect(reload).not.toHaveBeenCalled();

  await router.navigate('/g/game?wasmThreads=1#play', { replace: true });
  expect(reload).toHaveBeenCalledOnce();
});
