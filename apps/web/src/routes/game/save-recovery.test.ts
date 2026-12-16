import type { SaveClient } from '@gm/sdk/saves';
import { expect, it, vi } from 'vitest';
import { PlayerSaveRecovery } from './save-recovery';

const scope = { gameId: 'game_one', branch: 'main' };
const selected = { saveSchemaVersion: 1, data: { level: 2 } };
const played = { saveSchemaVersion: 1, data: { level: 3 } };

function fixture() {
  const client = {
    loadLocal: vi.fn(async () => ({ save: selected })),
    keepRecoveryCopy: vi.fn<SaveClient<unknown>['keepRecoveryCopy']>().mockResolvedValue(undefined),
    acceptRecoveryCloud: vi.fn(async () => true),
  };
  const listCloud = vi.fn(async () => ({
    available: true as const,
    value: {
      slots: [
        {
          userId: 'player',
          ...scope,
          slotId: 'auto' as const,
          kind: 'auto' as const,
          headRevision: 4,
          status: 'ok' as const,
        },
      ],
    },
  }));
  const recovery = new PlayerSaveRecovery({
    scope,
    client: async () => client as unknown as SaveClient<unknown>,
    query: () => ({ schema: 1 }),
    verify: async () => undefined,
    listCloud,
    readCloud: async () => selected,
  });
  return { recovery, client };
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

it('does not assign a recovery write target after an ordinary frame replaces the selection', async () => {
  const { recovery, client } = fixture();
  const old = await recovery.read({ kind: 'cloud', revision: 3 });
  const confirmation = recovery.confirmCloud(old, 3);
  recovery.resetSession();
  await expect(confirmation).rejects.toThrow('save selection changed');
  expect(recovery.checkpoint(played)).toBeUndefined();
  expect(client.acceptRecoveryCloud).not.toHaveBeenCalled();
});
