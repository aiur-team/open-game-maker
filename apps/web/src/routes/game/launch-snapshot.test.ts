import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createStore } from 'zustand/vanilla';

import type { DesignSnapshot } from '../../features/editor/api';
import type { EditorSessionState } from '../../features/editor/session';
import { restartSnapshot, useStableLaunchSnapshot } from './launch-snapshot';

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

describe('the design to launch the game with', () => {
  const newer = { ...loaded, rev: 6, doc: doc(3) };
  const nextBuild = { ...newer, buildId: 'next' };

  function open(state?: Partial<EditorSessionState>) {
    const store = createStore(() => ({ readOnly: false, saved: 'saved', ...state }) as EditorSessionState);
    const { result, rerender } = renderHook(
      ({ scope, snapshot, isEditing }) => useStableLaunchSnapshot(scope, snapshot, isEditing),
      { initialProps: { scope: 'game', snapshot: loaded, isEditing: true } },
    );
    if (state) result.current[1].current = store;
    /** The design once the page has loaded this one. */
    const load = (snapshot: DesignSnapshot, { scope = 'game', isEditing = true } = {}) => {
      rerender({ scope, snapshot, isEditing });
      return result.current[0];
    };
    return { store, load };
  }

  it.each(['saved', 'retrying'] as const)('stays while a session edits it, and its edits are %s', (saved) => {
    const { load } = open({ saved });
    expect(load(newer)).toBe(loaded);
    // Nor does closing the editor start the game again.
    expect(load(newer, { isEditing: false })).toBe(loaded);
    const later = { ...newer, rev: 7 };
    expect(load(later, { isEditing: false })).toBe(later);
  });

  it.each([
    ['no session runs', undefined, {}],
    ['the session cannot save', { readOnly: true }, {}],
    ['the edits are only a preview', { ephemeral: true }, {}],
    ['the editor has closed', {}, { isEditing: false }],
    ['another account is there', { saved: 'retrying' as const }, { scope: 'other' }],
  ])('is the newest one when %s', (_, state, props) => {
    expect(open(state).load(newer, props)).toBe(newer);
  });

  it.each(['saving', 'retrying'] as const)('comes from another build once no edit is %s', (saved) => {
    const { store, load } = open({ saved });
    expect(load(nextBuild)).toBe(loaded);
    store.setState({ saved: 'saved' });
    expect(load(nextBuild)).toBe(nextBuild);
  });
});
