import { expect, it } from 'vitest';

import type { DesignSnapshot } from '../../features/editor/api';
import { restartSnapshot } from './launch-snapshot';

const doc = (speed?: number) => ({ schemaVersion: 1, globals: speed === undefined ? {} : { speed }, entities: {} });
const loaded: DesignSnapshot = { rev: 4, buildId: 'build', branchId: 'main', doc: doc(9), snapshotPublic: true };
const session = { headRev: 5, buildId: 'build', ephemeral: false, saved: 'saved' as const, doc: doc() };

it('restarts a game with the creator’s design once it is newer than the one the page loaded', () => {
  expect(restartSnapshot(loaded, session)).toEqual({ ...loaded, rev: 5, doc: doc() });
});

it.each(['saving', 'retrying'] as const)('restarts a game with a change that is still %s', (saved) => {
  expect(restartSnapshot(loaded, { ...session, headRev: 4, saved })).toEqual({ ...loaded, doc: doc() });
});

it.each([
  ['there is no editor session', undefined],
  ['another editor shows', false as const],
  ['nothing was saved since', { ...session, headRev: 4 }],
  ['the session is on another build', { ...session, buildId: 'newer' }],
  ['the edits are only a preview', { ...session, ephemeral: true }],
  ['an older change is still being saved', { ...session, headRev: 3, saved: 'saving' as const }],
])('restarts with the loaded design while %s', (_, state) => {
  expect(restartSnapshot(loaded, state)).toBe(loaded);
});

it('waits with the page while no design has loaded', () => {
  expect(restartSnapshot(undefined, session)).toBeUndefined();
});
