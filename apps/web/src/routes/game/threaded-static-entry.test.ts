import { afterEach, expect, it, vi } from 'vitest';

import { preparePlayDocument, replacePlayDocument, takeReloadedPlayId } from './play-document';

vi.mock('../../lib/api/origin', () => ({ apiOrigin: 'https://api.example.test' }));

const originalUrl = window.location.href;
const originalState = history.state;

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  history.replaceState(originalState, '', originalUrl);
});

it('loads the isolated static entry, then restores the real route and play state', () => {
  const target = new URL('/g/threaded?wasmThreads=1&seed=42#play', originalUrl);
  const id = crypto.randomUUID();
  const state = { key: 'route-key', usr: { from: '/all' } };
  history.replaceState(state, '', '/g/threaded');
  const enter = vi.fn();
  vi.stubGlobal('location', { origin: new URL(originalUrl).origin, replace: enter });
  const reload = vi.fn();

  replacePlayDocument(target, id, reload);
  vi.unstubAllGlobals();

  expect(reload).not.toHaveBeenCalled();
  const entry = enter.mock.calls[0]![0] as URL;
  expect(entry.origin + entry.pathname + entry.search).toBe(new URL('/_threaded/', originalUrl).href);
  expect(preparePlayDocument(entry, true)).toBe(false);
  expect(window.location.href).toBe(target.href);
  expect(takeReloadedPlayId()).toBe(id);
  expect(history.state).toEqual(state);
});

it('sends a legacy threaded deep link through the static entry once', () => {
  const target = new URL('/g/threaded?wasmThreads=1', originalUrl);
  const navigate = vi.fn();
  expect(preparePlayDocument(target, false, navigate)).toBe(true);
  expect(navigate).toHaveBeenCalledWith(target);
  expect(preparePlayDocument(target, true, navigate)).toBe(false);
  expect(preparePlayDocument(new URL('/g/threaded', originalUrl), false, navigate)).toBe(false);
  expect(navigate).toHaveBeenCalledOnce();
});

it('does not restore an external or non-game URL from a threaded entry', () => {
  for (const target of ['https://other.example.test/g/threaded?wasmThreads=1', '/new?wasmThreads=1']) {
    const entry = new URL('/_threaded/', originalUrl);
    entry.hash = new URLSearchParams({ target }).toString();
    expect(preparePlayDocument(entry, true)).toBe(false);
    expect(window.location.pathname).toBe('/');
  }
});
