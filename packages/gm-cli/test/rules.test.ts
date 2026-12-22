import { describe, expect, it } from 'vitest';

import type { AssetsLock } from '@ogm/contracts';

import { intersectLockRights, refusalsForCheck, refusalsForUse } from '../src/rules.js';

import { card, entry, LOCK } from './rules-fixture.js';

describe('asset refusal rules', () => {
  it('allows in-game rights and gates placeholder-only cards behind --placeholder', () => {
    expect(refusalsForUse(card(), LOCK, { placeholder: false })).toEqual([]);
    const placeholder = card({
      resolved: {
        ...card().resolved,
        rights: { uses: ['placeholder'], audience: 'public', redistribution: 'free' },
      },
    });
    expect(refusalsForUse(placeholder, LOCK, { placeholder: false }).map((item) => item.rule)).toEqual([
      'needs-in-game',
    ]);
    expect(refusalsForUse(placeholder, LOCK, { placeholder: true })).toEqual([]);
  });

  it('lets a private game use and build assets whose pack forbids redistribution, and no public one', () => {
    const snivel = card({
      resolved: { ...card().resolved, rights: { uses: ['in-game'], audience: 'private', redistribution: 'none' } },
    });
    const privateLock: AssetsLock = { ...LOCK, audience: 'private' };
    const publicLock: AssetsLock = { ...LOCK, audience: 'public' };
    expect(refusalsForUse(snivel, privateLock, { placeholder: false, visibility: 'private' })).toEqual([]);
    /* The instance is invite-only, so a lock that says nothing, or no lock yet, is a private game (#2193). */
    expect(refusalsForUse(snivel, LOCK, { placeholder: false, visibility: 'private' })).toEqual([]);
    expect(refusalsForUse(snivel, null, { placeholder: false })).toEqual([]);
    /* A public repository or a lock that declares a public game keeps refusing it. */
    expect(
      refusalsForUse(snivel, privateLock, { placeholder: false, visibility: 'public' }).map((item) => item.rule),
    ).toContain('no-redistribution');
    expect(
      refusalsForUse(snivel, publicLock, { placeholder: false, visibility: 'private' }).map((item) => item.rule),
    ).toEqual(['no-redistribution']);

    const locked = entry({
      rights: { uses: ['in-game'], audience: 'private', redistribution: 'none', attribution: null },
    });
    const file = { exists: true, sha256: locked.sha256 };
    expect(
      refusalsForCheck(locked, snivel, file, { publish: true, visibility: 'private', audience: 'private' }),
    ).toEqual([]);
    expect(refusalsForCheck(locked, snivel, file, { publish: true, visibility: 'private' })).toEqual([]);
    const publicGame = refusalsForCheck(locked, snivel, file, {
      publish: true,
      visibility: 'private',
      audience: 'public',
    });
    expect(publicGame).toEqual([expect.objectContaining({ rule: 'no-redistribution', id: locked.id })]);
    expect(
      refusalsForCheck(locked, snivel, file, { publish: false, visibility: 'public', audience: 'private' }).map(
        (item) => item.rule,
      ),
    ).toContain('no-redistribution');
  });

  it('rejects redistribution none in a public game, and rejected cards', () => {
    const restricted = card({
      status: 'rejected',
      resolved: {
        ...card().resolved,
        rights: { uses: ['in-game'], audience: 'private', redistribution: 'none' },
      },
    });
    const publicLock: AssetsLock = { ...LOCK, audience: 'public' };
    expect(refusalsForUse(restricted, publicLock, { placeholder: false }).map((item) => item.rule)).toEqual([
      'no-redistribution',
      'rejected',
    ]);
  });

  it('requires an explicit exception for an out-of-family card', () => {
    const mismatched = card({ resolved: { ...card().resolved, style_family: 'pixel-art' } });
    expect(refusalsForUse(mismatched, LOCK, { placeholder: false }).map((item) => item.rule)).toEqual([
      'family-mismatch',
    ]);
    expect(refusalsForUse(mismatched, LOCK, { placeholder: false, exception: 'intentional contrast' })).toEqual([]);
  });

  it('checks stale rights, file integrity, and public publication rights independently', () => {
    const current = card({
      resolved: {
        ...card().resolved,
        rights: { uses: ['in-game'], audience: 'private', redistribution: 'in-build' },
      },
    });
    expect(
      refusalsForCheck(
        entry({
          rights: {
            uses: ['placeholder'],
            audience: 'private',
            redistribution: 'in-build',
            attribution: null,
          },
        }),
        current,
        { exists: true, sha256: '1'.repeat(64) },
        {
          publish: true,
          visibility: 'public',
          currentRights: {
            uses: ['in-game'],
            audience: 'private',
            redistribution: 'in-build',
            attribution: null,
          },
        },
      ).map((item) => item.rule),
    ).toEqual(['sha-mismatch', 'stale-rights', 'placeholder-only', 'private-in-public']);
  });

  it('intersects derived rights without widening any source', () => {
    expect(
      intersectLockRights([
        { uses: ['in-game', 'placeholder'], audience: 'public', redistribution: 'free', attribution: 'Kenney' },
        { uses: ['in-game'], audience: 'private', redistribution: 'in-build', attribution: 'Synty' },
      ]),
    ).toEqual({
      uses: ['in-game'],
      audience: 'private',
      redistribution: 'in-build',
      attribution: 'Kenney; Synty',
    });
  });
});
