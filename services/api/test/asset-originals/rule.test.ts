import type { Principal } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { originalRefusal, type OriginalAsset, type OriginalsSetting } from '../../src/asset-originals/policy.js';

type User = Extract<Principal, { kind: 'user' }>;
const user = (over: Partial<User> = {}): User => ({
  kind: 'user',
  userId: 'u',
  displayName: 'U',
  platformRole: 'none',
  capability: 'creator',
  ...over,
});
const agent = { id: 'agt_01JF0000000000000000000000' };
const settings: OriginalsSetting[] = ['licence', 'members'];
const licences = ['none', 'in-build', 'free', undefined] as const;
const makers: [string, Principal][] = [
  ['maker', user()],
  ['maker’s agent', user({ agent })],
  ['maintainer', user({ platformRole: 'maintainer' })],
  ['admin', user({ platformRole: 'admin' })],
  ['admin’s agent', user({ platformRole: 'admin', agent })],
];
const outsiders: [string, Principal][] = [
  ['visitor', { kind: 'anonymous' }],
  ['player', user({ capability: 'player' })],
  ['player’s agent', user({ capability: 'player', agent })],
  ['build job', { kind: 'job', jobId: 'j', gameId: 'g' }],
];
const free: OriginalAsset = { redistribution: 'free' };

describe.each(settings)('originals with %s', (setting) => {
  it.each(outsiders)('never go to a %s, on a screen or as a file', (_, principal) => {
    for (const redistribution of licences)
      for (const onScreen of [true, false])
        expect(originalRefusal(setting, principal, { redistribution }, onScreen)).toBe('forbidden');
  });

  it.each(makers)('stay closed for a %s when quarantined or rejected', (_, principal) => {
    for (const status of ['quarantined', 'rejected'])
      for (const onScreen of [true, false]) {
        expect(originalRefusal(setting, principal, { ...free, statuses: [status] }, onScreen)).toBe('asset_closed');
        // The collection of a reviewed asset counts as well.
        expect(originalRefusal(setting, principal, { ...free, statuses: ['reviewed', status] }, onScreen)).toBe(
          'asset_closed',
        );
      }
  });

  it.each(makers)('go to a %s when the licence lets files be passed on', (_, principal) => {
    expect(originalRefusal(setting, principal, { ...free, statuses: ['reviewed', 'tagged'] })).toBeUndefined();
  });
});

describe('originals whose licence does not let files be passed on', () => {
  it.each(makers)('with licence are no file for a %s', (_, principal) => {
    for (const redistribution of ['none', 'in-build', undefined])
      expect(originalRefusal('licence', principal, { redistribution })).toBe('asset_original_restricted');
  });

  it.each(makers)('with members are a file for a %s', (_, principal) => {
    for (const redistribution of licences)
      expect(originalRefusal('members', principal, { redistribution })).toBeUndefined();
  });

  it('with licence are drawn on the app’s own screens for a person, not for an agent', () => {
    expect(originalRefusal('licence', user(), { redistribution: 'none' }, true)).toBeUndefined();
    expect(originalRefusal('licence', user({ agent }), { redistribution: 'none' }, true)).toBe(
      'asset_original_restricted',
    );
  });
});
