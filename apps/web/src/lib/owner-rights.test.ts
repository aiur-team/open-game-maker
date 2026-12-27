import { expect, it } from 'vitest';

import { hasOwnerRights } from './owner-rights';

it('takes the API’s word on who acts as owner, and falls back to the owner alone', () => {
  expect(hasOwnerRights({ ownerId: 'owner', canManageAccess: true }, 'admin')).toBe(true);
  expect(hasOwnerRights({ ownerId: 'owner', canManageAccess: false }, 'owner')).toBe(false);
  expect(hasOwnerRights({ ownerId: 'owner' }, 'owner')).toBe(true);
  expect(hasOwnerRights({ ownerId: 'owner' }, 'editor')).toBe(false);
  expect(hasOwnerRights({ ownerId: 'owner', canManageAccess: true }, undefined)).toBe(false);
});
