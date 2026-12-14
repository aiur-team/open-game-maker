import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { notifyState, pushUpdate, readUpdates, setUpdateOwner } from './slice';

beforeEach(() => {
  setUpdateOwner(undefined);
  setUpdateOwner('creator');
});
afterEach(() => vi.unstubAllGlobals());

// Kevin's Builds panel (2026-11-21) listed "Reviews are ready — New items are waiting for your review." five times:
// one line per review.ready batch, all identical, each adding to the badge.
it('shows a repeated notice once and counts it once while unread', () => {
  pushUpdate('Build done');
  for (let i = 0; i < 5; i += 1) pushUpdate('Reviews are ready — New items are waiting for your review.');
  expect(notifyState().updates.map((update) => update.text)).toEqual([
    'Build done',
    'Reviews are ready — New items are waiting for your review.',
  ]);
  expect(notifyState().unreadUpdates).toBe(2);
});

it('counts a repeat that arrives after the creator read the first one', () => {
  pushUpdate('Reviews are ready — New items are waiting for your review.');
  readUpdates();
  pushUpdate('Reviews are ready — New items are waiting for your review.');
  expect(notifyState().updates).toHaveLength(1);
  expect(notifyState().unreadUpdates).toBe(1);
});

it('keeps global asset notices unread when only a game-specific panel is opened', () => {
  pushUpdate('New asset version', undefined, {
    noticeId: 'n_asset',
    text: 'New assets',
    storeUrl: 'https://example.test/',
  });
  pushUpdate('Game build', 'game-one');
  readUpdates('game-one');
  expect(notifyState().unreadUpdates).toBe(1);
  expect(notifyState().updates.at(-1)?.asset?.noticeId).toBe('n_asset');
});

it('keeps distinct asset notifications with the same displayed title', () => {
  pushUpdate('New version: Pack — 1 → 2', undefined, {
    noticeId: 'n_one',
    text: 'First',
    storeUrl: 'https://example.test/one',
  });
  pushUpdate('New version: Pack — 1 → 2', undefined, {
    noticeId: 'n_two',
    text: 'Second',
    storeUrl: 'https://example.test/two',
  });
  expect(notifyState().updates.map((update) => update.asset?.noticeId)).toEqual(['n_one', 'n_two']);
  expect(notifyState().unreadUpdates).toBe(2);
});

it('does not discard unread asset notices when more than 100 arrive', () => {
  for (let i = 0; i < 101; i++) {
    pushUpdate(`Version ${i}`, undefined, { noticeId: `n_${i}`, text: 'Release', storeUrl: 'https://example.test/' });
  }
  expect(notifyState().updates).toHaveLength(101);
  expect(notifyState().unreadUpdates).toBe(101);
});

it('keeps an asset notice unread when its acknowledgement fails', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('', { status: 503 })),
  );
  pushUpdate('New version', undefined, { noticeId: 'n_one', text: 'Release', storeUrl: 'https://example.test/' });
  readUpdates();
  await waitFor(() => expect(notifyState().unreadUpdates).toBe(1));
  expect(notifyState().updates.at(-1)?.asset?.noticeId).toBe('n_one');
});

it('ignores an old acknowledgement after switching away and back to the same owner', async () => {
  let release!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(() => pending),
  );
  pushUpdate('Old notice', undefined, { noticeId: 'n_old', text: 'Release', storeUrl: 'https://example.test/' });
  readUpdates();
  setUpdateOwner('other');
  setUpdateOwner('creator');
  await act(async () => {
    release(new Response('', { status: 503 }));
    await pending;
  });
  expect(notifyState().updates).toEqual([]);
});
