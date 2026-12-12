import { createMemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';

import { takeReloadedPlayId, trackPlayDocument, watchPlayDocument } from './play-document';

it('keeps the isolated document for a game’s child routes and reloads when leaving the game', async () => {
  const entry = '/G/%67ame/?mode=edit&wasmThreads=1';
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

it('carries the current play ID into an explicit same-game isolation reload', async () => {
  const oldLocation = window.location.href;
  const oldState = window.history.state;
  const router = createMemoryRouter([{ path: '*' }], { initialEntries: ['/g/game'] });
  const reload = vi.fn();
  const id = crypto.randomUUID();
  const untrack = trackPlayDocument('game', id);
  try {
    window.history.replaceState({ key: 'router-key', usr: { from: '/all' } }, '', '/g/game');
    watchPlayDocument(router, new URL(window.location.href), reload);
    await router.navigate('/g/game?wasmThreads=1#play', { replace: true });

    expect(reload).toHaveBeenCalledOnce();
    expect(window.location.href).toBe(new URL('/g/game?wasmThreads=1#play', oldLocation).href);
    expect(takeReloadedPlayId()).toBe(id);
    expect(takeReloadedPlayId()).toBeUndefined();
    expect(window.history.state).toEqual({ key: 'router-key', usr: { from: '/all' } });
  } finally {
    untrack();
    window.history.replaceState(oldState, '', oldLocation);
  }
});
