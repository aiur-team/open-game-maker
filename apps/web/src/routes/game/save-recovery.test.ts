import type { SaveClient } from '@gm/sdk/saves';
import type { SaveSlot } from '@ogm/contracts/browser';
import { describe, expect, it, vi } from 'vitest';
import { PlayerSaveRecovery } from './save-recovery';

const scope = { gameId: 'game_one', branch: 'main' };
const selected = { saveSchemaVersion: 1, data: { level: 2 } };
const played = { saveSchemaVersion: 1, data: { level: 3 } };

function fixture(options: Partial<ConstructorParameters<typeof PlayerSaveRecovery>[0]> = {}) {
  const client = {
    loadLocal: vi.fn(async () => ({ save: selected })),
    keepRecoveryCopy: vi.fn<SaveClient<unknown>['keepRecoveryCopy']>().mockResolvedValue(undefined),
    keepWaiting: vi.fn(async () => undefined),
    acceptRecoveryCloud: vi.fn(async () => true),
  };
  const slot: SaveSlot = {
    userId: 'player',
    gameId: scope.gameId,
    slotId: 'auto',
    kind: 'auto',
    headRevision: 4,
    status: 'ok',
  };
  const listCloud = vi.fn(async () => ({ available: true as const, value: { slots: [slot] } }));
  const recovery = new PlayerSaveRecovery({
    scope,
    client: async () => client as unknown as SaveClient<unknown>,
    query: () => ({ schema: 1 }),
    verify: async () => undefined,
    listCloud,
    readCloud: async () => selected,
    ...options,
  });
  return { recovery, client, listCloud };
}

it('keeps later checkpoints in a distinct copy after loading local progress', async () => {
  const { recovery, client } = fixture();
  expect(recovery.checkpoint(played)).toBeUndefined();
  const save = await recovery.read({ kind: 'local', key: 'the-original-copy' });
  await expect(recovery.confirmLocal(save, 'other-copy')).rejects.toThrow('save selection changed');
  await recovery.confirmLocal(save, 'the-original-copy');
  await recovery.checkpoint(played);
  const key = client.keepRecoveryCopy.mock.calls[0]?.[2]?.key;
  expect(key).toBeTruthy();
  expect(key).not.toBe('the-original-copy');
  expect(client.keepRecoveryCopy).toHaveBeenCalledWith('auto', played, { key });
  await recovery.checkpoint(played);
  expect(client.keepRecoveryCopy).toHaveBeenLastCalledWith('auto', played, { key });
  recovery.resetSession();
  expect(recovery.checkpoint(selected)).toBeUndefined();
  expect(client.keepRecoveryCopy).toHaveBeenCalledTimes(2);
});

it('keeps play local after a historical restore and adopts only a confirmed current cloud head', async () => {
  const { recovery, client } = fixture();
  const old = await recovery.read({ kind: 'cloud', revision: 3 });
  await recovery.confirmCloud(old, 3);
  await recovery.checkpoint(played);
  expect(client.acceptRecoveryCloud).not.toHaveBeenCalled();
  expect(client.keepRecoveryCopy).toHaveBeenCalledOnce();
  const current = await recovery.read({ kind: 'cloud', revision: 4 });
  await recovery.confirmCloud(current, 4);
  expect(client.acceptRecoveryCloud).toHaveBeenCalledWith('auto', current, 4);
  expect(recovery.checkpoint(played)).toBeUndefined();
});

describe('an ordinary game', () => {
  const inCloud = { saveSchemaVersion: 1, data: { level: 4 } };
  function ordinary() {
    const cloud = { read: vi.fn(async () => inCloud), write: vi.fn(async () => undefined) };
    return { ...fixture({ replaceCloud: () => cloud }), cloud };
  }

  it('stores a chosen copy on top of the cloud, whose save it keeps on the device first', async () => {
    const { recovery, client, cloud } = ordinary();
    await recovery.confirmLocal(await recovery.read({ kind: 'local', key: 'copy' }), 'copy');
    expect(client.keepRecoveryCopy).toHaveBeenCalledWith('auto', inCloud, { createdAt: expect.any(Number) });
    expect(client.acceptRecoveryCloud).toHaveBeenCalledWith('auto', selected, 4);
    expect(cloud.write).toHaveBeenCalledWith(selected, 4);
    expect(client.keepRecoveryCopy).toHaveBeenCalledBefore(client.acceptRecoveryCloud);
    expect(client.acceptRecoveryCloud).toHaveBeenCalledBefore(cloud.write);
    expect(recovery.checkpoint(played)).toBeUndefined();
  });

  it('stores nothing when the player loads what the cloud already has', async () => {
    const { recovery, client, cloud } = ordinary();
    await recovery.confirmCloud(await recovery.read({ kind: 'cloud', revision: 4 }), 4);
    expect(client.acceptRecoveryCloud).toHaveBeenCalledWith('auto', selected, 4);
    expect(client.keepRecoveryCopy).not.toHaveBeenCalled();
    expect(cloud.write).not.toHaveBeenCalled();
  });

  it('writes over nothing while a newer save of this device waits', async () => {
    const { recovery, client, cloud } = ordinary();
    client.acceptRecoveryCloud.mockResolvedValue(false);
    const save = await recovery.read({ kind: 'local', key: 'copy' });
    await expect(recovery.confirmLocal(save, 'copy')).rejects.toThrow('a newer save is waiting');
    expect(cloud.write).not.toHaveBeenCalled();
  });

  it('refuses a choice before the game restarts when the cloud has no save', async () => {
    const { recovery, listCloud } = ordinary();
    listCloud.mockResolvedValue({ available: true, value: { slots: [] } });
    await expect(recovery.read({ kind: 'local', key: 'copy' })).rejects.toThrow('no save in the cloud');
  });
});

it('does not assign a recovery write target after an ordinary frame replaces the selection', async () => {
  const { recovery, client } = fixture();
  const old = await recovery.read({ kind: 'cloud', revision: 3 });
  const confirmation = recovery.confirmCloud(old, 3);
  recovery.resetSession();
  await expect(confirmation).rejects.toThrow('save selection changed');
  expect(recovery.checkpoint(played)).toBeUndefined();
  expect(client.acceptRecoveryCloud).not.toHaveBeenCalled();
});

it('gives each copy on the device its picture, and lists one it cannot read without', async () => {
  const thumbnail = 'data:image/webp;base64,UklGRg==';
  const { recovery, client } = fixture();
  const copies = (...keys: string[]) => vi.fn(async () => keys.map((key) => ({ key, createdAt: 1, conflict: true })));
  const stored: Record<string, object> = {
    picture: { ...selected, thumbnail },
    plain: selected,
    elsewhere: { ...selected, thumbnail: 'https://example.com/a.webp' },
  };
  const read = async (_slot: string, key: string) => {
    if (!stored[key]) throw new Error('local save too large');
    return stored[key];
  };
  Object.assign(client, {
    recoveryCopies: copies('elsewhere', 'plain', 'broken', 'picture'),
    legacyCopies: copies('broken', 'picture'),
    readRecoveryCopy: read,
    readLegacyCopy: read,
  });
  const { local, legacy } = await recovery.snapshot();
  expect(local.map((copy) => [copy.key, copy.thumbnail])).toEqual([
    ['picture', thumbnail],
    ['broken', undefined],
    ['plain', undefined],
    ['elsewhere', undefined],
  ]);
  expect(legacy.map((copy) => [copy.key, copy.thumbnail])).toEqual([
    ['picture', thumbnail],
    ['broken', undefined],
  ]);
});
