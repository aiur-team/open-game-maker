import { QueryObserver } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';

import { queryClient } from '../../../app/query';
import { ApiError } from '../../../lib/api/client';
import { publishRelease, rollbackRelease } from './api';
import { changelogFromText, changelogText, releaseErrorMessage } from './rules';

/* What somebody sees who saves a setting as the default and goes back to the version before it (issue 4520). */
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

it('refreshes the version number in the menu and the games list after publishing and rolling back', async () => {
  let version = '1.0.0';
  vi.stubGlobal('fetch', async (path: string) => {
    if (path.endsWith('/publish')) version = '1.0.1';
    if (path.endsWith('/rollback')) version = '1.0.2';
    return json({ version });
  });
  const games = new QueryObserver(queryClient, {
    queryKey: ['games', 'user', 'role'],
    queryFn: async () => version,
    initialData: version,
    staleTime: Infinity,
  });
  const unsubscribe = games.subscribe(() => {});
  try {
    await publishRelease('game', 'build', { summary: 'Boss room', items: [] });
    expect(games.getCurrentResult().data).toBe('1.0.1');
    await rollbackRelease('game', 'older-release');
    expect(games.getCurrentResult().data).toBe('1.0.2');
  } finally {
    unsubscribe();
    queryClient.clear();
  }
});

it('lists the note that sums a release up once, and keeps both when it is edited', () => {
  const items = [
    { kind: 'change' as const, txId: 'tx_1', text: 'Hearts: 3 → 5' },
    { kind: 'change' as const, txId: 'tx_2', text: 'Speed: 1 → 2' },
  ];
  const original = { summary: items[0]!.text, items };
  expect(changelogText(original)).toBe('Hearts: 3 → 5\n\nSpeed: 1 → 2');
  expect(changelogFromText(changelogText(original), original)).toEqual(original);
  expect(changelogFromText('More hearts\n\nSpeed: 1 → 2', original)).toEqual({
    summary: 'More hearts',
    items: [{ ...items[0], text: 'More hearts' }, items[1]],
  });
  expect(changelogFromText('Speed: 1 → 2', original)).toEqual({ summary: 'Speed: 1 → 2', items: [items[1]] });
});

it('says a refusal in words', () => {
  const missing = { allowed: false, reasons: [{ code: 'rights', detail: 'asset inventory manifest is missing' }] };
  expect(releaseErrorMessage(new ApiError(403, { error: 'gate_refused', verdict: missing }), 'Rollback failed')).toBe(
    'Rollback failed: asset inventory manifest is missing.',
  );
  const rights = [{ code: 'rights', path: 'assets/boss.glb', detail: 'not cleared.' }];
  expect(releaseErrorMessage(new ApiError(403, { error: 'rights', rights }))).toBe(
    'Release failed: not cleared. (assets/boss.glb).',
  );
  expect(releaseErrorMessage(new ApiError(500, { error: 'internal_error' }))).toBe('Release failed.');
});
