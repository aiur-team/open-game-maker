import { schema } from '@ogm/db';
import { describe, expect, it, vi } from 'vitest';
import { getDesignRuntime } from '../src/design/routes.js';
import { asUser } from './helpers.js';
import {
  acquire,
  branchUrl,
  creator,
  ids,
  jsonHeaders,
  now,
  other,
  setup,
  transaction,
} from './design-route-fixtures.js';

describe('design asset access routes', () => {
  it.each(['missing', 'unknown'])(
    'fences an older editor with %s recovery capability before validation or locking',
    async (capability) => {
      const { app, deps } = await setup();
      const lockSlotAssets = vi.fn(async () => 'locked' as const);
      getDesignRuntime(deps).lockSlotAssets = lockSlotAssets;
      const load = vi.spyOn(getDesignRuntime(deps).source, 'load');
      const publish = vi.spyOn(getDesignRuntime(deps).stream, 'publish');
      const lease = await acquire(app, 'old-browser');
      const legacyHeaders = {
        ...asUser(ids.creator),
        'content-type': 'application/json',
        ...(capability === 'unknown' ? { 'x-ogm-asset-lock-recovery': 'future-version' } : {}),
      };
      const response = await app.request(`${branchUrl}/transactions`, {
        method: 'POST',
        headers: legacyHeaders,
        body: JSON.stringify({
          ...transaction(0, lease.body.token, 'old-browser', 2),
          commands: [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/track@1.0' } }],
        }),
      });
      expect(response.status).toBe(423);
      expect(await response.json()).toEqual({ holder: 'read-only mode; reload to continue' });
      expect(load).not.toHaveBeenCalled();
      expect(lockSlotAssets).not.toHaveBeenCalled();
      const next = await app.request(`${branchUrl}/transactions`, {
        method: 'POST',
        headers: legacyHeaders,
        body: JSON.stringify(transaction(0, lease.body.token, 'old-browser', 2)),
      });
      expect(next.status).toBe(423);
      expect(publish).not.toHaveBeenCalled();
    },
  );

  it('rechecks the lease if another editor takes over while the asset is locking', async () => {
    const { app, deps } = await setup();
    let started!: () => void;
    let finish!: (value: 'locked') => void;
    const locking = new Promise<'locked'>((resolve) => {
      finish = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    getDesignRuntime(deps).lockSlotAssets = vi.fn(() => {
      started();
      return locking;
    });
    const publish = vi.spyOn(getDesignRuntime(deps).stream, 'publish');
    const lease = await acquire(app, 'browser-one');
    const pending = app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...transaction(0, lease.body.token, 'browser-one', 2),
        commands: [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/track@1.0' } }],
        patches: [{ op: 'add', path: ['globals', 'floor.music'], value: { id: 't1:music/track@1.0' } }],
        inverse: [{ op: 'remove', path: ['globals', 'floor.music'] }],
      }),
    });
    await entered;
    expect((await acquire(app, 'browser-two')).response.status).toBe(200);
    finish('locked');
    expect((await pending).status).toBe(423);
    expect(publish).not.toHaveBeenCalled();
    expect(deps.lines).toContainEqual(
      expect.objectContaining({ event: 'design.slot_assets_not_attached', gameId: ids.game, reason: 'LeaseMismatch' }),
    );
    const listed = await app.request(`${branchUrl}/transactions?after=0&format=json`, {
      headers: asUser(ids.creator),
    });
    expect(await listed.json()).toEqual([]);
  });

  it.each(['game access', 'account role'])(
    'rejects a pending asset swap when the editor loses %s during locking',
    async (revocation) => {
      const { app, deps } = await setup();
      deps.db
        .insert(schema.user)
        .values({
          id: other.userId,
          email: other.email,
          name: 'Other',
          emailVerified: true,
          createdAt: new Date(now),
          updatedAt: new Date(now),
        })
        .run();
      deps.db
        .insert(schema.allowedUsers)
        .values({
          email: other.email,
          role: 'maker',
          addedBy: creator.userId,
          addedAt: now,
        })
        .run();
      deps.db
        .insert(schema.gameAccess)
        .values({
          gameId: ids.game,
          email: other.email,
          access: 'edit',
          updatedBy: creator.userId,
          updatedAt: now,
        })
        .run();
      let started!: () => void;
      let finish!: (value: 'locked') => void;
      const entered = new Promise<void>((resolve) => {
        started = resolve;
      });
      const locking = new Promise<'locked'>((resolve) => {
        finish = resolve;
      });
      getDesignRuntime(deps).lockSlotAssets = vi.fn(() => {
        started();
        return locking;
      });
      const publish = vi.spyOn(getDesignRuntime(deps).stream, 'publish');
      const lease = await acquire(app, 'other-browser', other.userId);
      expect(lease.response.status).toBe(200);
      const pending = app.request(`${branchUrl}/transactions`, {
        method: 'POST',
        headers: jsonHeaders(other.userId),
        body: JSON.stringify({
          ...transaction(0, lease.body.token, 'other-browser', 2),
          commands: [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/track@1.0' } }],
          patches: [{ op: 'add', path: ['globals', 'floor.music'], value: { id: 't1:music/track@1.0' } }],
          inverse: [{ op: 'remove', path: ['globals', 'floor.music'] }],
        }),
      });
      await entered;
      if (revocation === 'game access') {
        deps.sqlite
          .prepare("UPDATE game_access SET access = 'play' WHERE game_id = ? AND email = ?")
          .run(ids.game, other.email);
      } else {
        deps.sqlite.prepare("UPDATE allowed_users SET role = 'player' WHERE email = ?").run(other.email);
      }
      finish('locked');
      expect((await pending).status).toBe(403);
      expect(publish).not.toHaveBeenCalled();
      expect(deps.lines).toContainEqual(
        expect.objectContaining({
          event: 'design.slot_assets_not_attached',
          gameId: ids.game,
          reason: 'authorization_changed',
        }),
      );
      const listed = await app.request(`${branchUrl}/transactions?after=0&format=json`, {
        headers: asUser(ids.creator),
      });
      expect(await listed.json()).toEqual([]);
    },
  );

  it('rejects a catalogue asset that cannot be shipped and leaves the revision unchanged', async () => {
    const { app, deps } = await setup();
    getDesignRuntime(deps).lockSlotAssets = vi.fn(async () => 'refused' as const);
    const lease = await acquire(app, 'browser-one');
    const response = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...transaction(0, lease.body.token, 'browser-one', 2),
        commands: [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: 't1:music/track@1.0' } }],
        patches: [{ op: 'add', path: ['globals', 'floor.music'], value: { id: 't1:music/track@1.0' } }],
        inverse: [{ op: 'remove', path: ['globals', 'floor.music'] }],
      }),
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: 'slot_asset_refused' });
    const listed = await app.request(`${branchUrl}/transactions?after=0&format=json`, { headers: asUser(ids.creator) });
    expect(await listed.json()).toEqual([]);
  });
});
