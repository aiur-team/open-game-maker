import { expect, it, vi } from 'vitest';
import { watch, type WatchState } from '../../../scripts/assets/version-watch/watch.js';

it('sends once per new version and retries failed deliveries without losing state', async () => {
  const pack = {
    id: 'kaykit-complete',
    title: 'KayKit',
    folder: 'bundle',
    ownedVersion: '7',
    store: 'itch',
    productUrl: 'https://example.test',
  };
  const state: WatchState = {};
  const notify = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  let version = '8';
  const deps = {
    supports: () => true,
    check: async () => ({ version, updated: null, text: 'New models' }),
    notify,
    save: async () => {},
    report: () => {},
    delay: async () => {},
  };
  expect(await watch([pack], state, deps)).toBe(false);
  expect(state[pack.id]).toBeUndefined();
  expect(await watch([pack], state, deps)).toBe(true);
  version = '8.0.0';
  expect(await watch([pack], state, deps)).toBe(true);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(state[pack.id]?.notified).toBe('8');
});

it('announces both owned bundle updates once and sends nothing on the next run', async () => {
  const packs = [
    {
      id: 'kaykit-complete',
      title: 'KayKit',
      folder: 'kaykit',
      ownedVersion: '7',
      store: 'itch',
      productUrl: 'https://example.test/kaykit',
    },
    {
      id: 'kenney-all-in-1',
      title: 'Kenney',
      folder: 'kenney',
      ownedVersion: '3.7.0',
      store: 'itch',
      productUrl: 'https://example.test/kenney',
    },
  ];
  const state: WatchState = {};
  const notify = vi.fn().mockResolvedValue(undefined);
  const deps = {
    supports: () => true,
    check: async (url: string) => ({
      version: url.endsWith('kaykit') ? '8' : '3.8',
      updated: null,
      text: 'New assets',
    }),
    notify,
    save: async () => {},
    report: () => {},
    delay: async () => {},
  };
  expect(await watch(packs, state, deps)).toBe(true);
  expect(await watch(packs, state, deps)).toBe(true);
  expect(notify.mock.calls.map(([pack, , version]) => [pack.id, version])).toEqual([
    ['kaykit-complete', '8'],
    ['kenney-all-in-1', '3.8'],
  ]);
});

it('keeps a readable baseline when an intermediate page has no version or date', async () => {
  const pack = {
    id: 'fab-pack',
    title: 'Pack',
    folder: 'pack',
    ownedVersion: 'unknown',
    store: 'fab',
    productUrl: 'https://example.test',
  };
  const state: WatchState = {};
  const versions = ['1', null, '2'];
  const notify = vi.fn().mockResolvedValue(undefined);
  const deps = {
    supports: () => true,
    check: async () => ({ version: versions.shift() ?? null, updated: null, text: 'Page' }),
    notify,
    save: async () => {},
    report: () => {},
    delay: async () => {},
  };
  await watch([pack], state, deps);
  await watch([pack], state, deps);
  expect(state[pack.id]?.seen.version).toBe('1');
  await watch([pack], state, deps);
  expect(notify).toHaveBeenCalledOnce();
});

it('announces a later date for the same version once', async () => {
  const pack = {
    id: 'pack',
    title: 'Pack',
    folder: 'pack',
    ownedVersion: '8',
    store: 'unity',
    productUrl: 'https://example.test',
  };
  const state: WatchState = {};
  let updated = '2026-11-01';
  const notify = vi.fn().mockResolvedValue(undefined);
  const deps = {
    supports: () => true,
    check: async () => ({ version: '8', updated, text: 'Details' }),
    notify,
    save: async () => {},
    report: () => {},
    delay: async () => {},
  };
  await watch([pack], state, deps);
  expect(notify).not.toHaveBeenCalled();
  updated = '2026-11-02';
  await watch([pack], state, deps);
  await watch([pack], state, deps);
  expect(notify).toHaveBeenCalledTimes(1);
});

it('does not repeat a notified version when its date first becomes available', async () => {
  const pack = {
    id: 'pack',
    title: 'Pack',
    folder: 'pack',
    ownedVersion: '7',
    store: 'unity',
    productUrl: 'https://example.test',
  };
  const state: WatchState = {};
  let updated: string | null = null;
  const notify = vi.fn().mockResolvedValue(undefined);
  const deps = {
    supports: () => true,
    check: async () => ({ version: '8', updated, text: 'Release' }),
    notify,
    save: async () => {},
    report: () => {},
    delay: async () => {},
  };
  await watch([pack], state, deps);
  updated = '2026-11-02';
  await watch([pack], state, deps);
  expect(notify).toHaveBeenCalledTimes(1);
});

it('notifies for successive dated revisions without repeating an unchanged revision', async () => {
  const pack = {
    id: 'pack',
    title: 'Pack',
    folder: 'pack',
    ownedVersion: '7',
    store: 'unity',
    productUrl: 'https://example.test',
  };
  const state: WatchState = {};
  let updated: string | null = '2026-11-01';
  const notify = vi.fn().mockResolvedValue(undefined);
  const deps = {
    supports: () => true,
    check: async () => ({ version: '8', updated, text: 'Release' }),
    notify,
    save: async () => {},
    report: () => {},
    delay: async () => {},
  };
  await watch([pack], state, deps);
  updated = '2026-11-02';
  await watch([pack], state, deps);
  await watch([pack], state, deps);
  updated = null;
  await watch([pack], state, deps);
  updated = '2026-11-03';
  await watch([pack], state, deps);
  expect(notify.mock.calls.map(([, , version]) => version)).toEqual(['8', '8 (2026-11-02)', '8 (2026-11-03)']);
});

it('keeps one revision identity across partial and stale store pages', async () => {
  const pack = {
    id: 'pack',
    title: 'Pack',
    folder: 'pack',
    ownedVersion: '7',
    store: 'unity',
    productUrl: 'https://example.test',
  };
  const state: WatchState = {};
  const observations = [
    { version: '8', updated: '2026-11-01' },
    { version: null, updated: '2026-11-02' },
    { version: '8', updated: '2026-11-02' },
    { version: '8', updated: '2026-11-01' },
    { version: '7.5', updated: '2026-11-03' },
    { version: '8', updated: '2026-11-02' },
  ];
  const notify = vi.fn().mockResolvedValue(undefined);
  const deps = {
    supports: () => true,
    check: async () => ({ ...observations.shift()!, text: 'Release' }),
    notify,
    save: async () => {},
    report: () => {},
    delay: async () => {},
  };
  for (let i = 0; i < 6; i++) await watch([pack], state, deps);
  expect(notify.mock.calls.map(([, , version]) => version)).toEqual(['8', '8 (2026-11-02)']);
  expect(state[pack.id]?.seen).toMatchObject({ version: '8', updated: '2026-11-02' });
});

it('ignores stale date-only pages and retains identity when a version appears', async () => {
  const pack = {
    id: 'pack',
    title: 'Pack',
    folder: 'pack',
    ownedVersion: '2026-01-01',
    store: 'fab',
    productUrl: 'https://example.test',
  };
  const state: WatchState = {};
  const observations = [
    { version: null, updated: '2026-11-02' },
    { version: null, updated: '2026-11-01' },
    { version: '8', updated: '2026-11-02' },
    { version: '8', updated: '2026-11-02' },
    { version: '8', updated: '2026-11-03' },
    { version: '8', updated: '2026-11-03' },
  ];
  const notify = vi.fn().mockResolvedValue(undefined);
  const deps = {
    supports: () => true,
    check: async () => ({ ...observations.shift()!, text: 'Release' }),
    notify,
    save: async () => {},
    report: () => {},
    delay: async () => {},
  };
  for (let i = 0; i < 6; i++) await watch([pack], state, deps);
  expect(notify.mock.calls.map(([, , version]) => version)).toEqual(['2026-11-02', '8 (2026-11-03)']);
});
