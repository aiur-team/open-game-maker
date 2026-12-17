// @vitest-environment node
import { packImportedSave } from '@ogm/contracts/browser';
import { expect, it } from 'vitest';
import { exportRecoveryFile, readRecoveryFile } from './save-recovery-file';

const scope = { gameId: 'game_one', branch: 'main' };

it('round-trips a binary save copy and rejects the same file for another game or branch', async () => {
  const data = await packImportedSave({
    saveSchemaVersion: 2,
    compatibility: {
      upstream: 'upstream',
      engine: 'engine',
      game: 'game',
      mods: [],
      shim: 'shim',
      format: 'format',
      namespace: 'namespace',
    },
    files: [{ path: 'world.dat', bytes: new Uint8Array([1, 2, 3]) }],
  });
  const save = { saveSchemaVersion: 2, data };
  const createdAt = 200;
  const file = new File([exportRecoveryFile(scope, save, createdAt)], 'save.ogmsave');
  await expect(readRecoveryFile(file, scope)).resolves.toEqual({ save, createdAt });
  await expect(readRecoveryFile(file, { ...scope, branch: 'other' })).rejects.toThrow('invalid save copy');
  await expect(readRecoveryFile(file, { ...scope, gameId: 'other' })).rejects.toThrow('invalid save copy');
  const damaged = new Uint8Array(await file.arrayBuffer());
  damaged[damaged.length - 1] = 5;
  await expect(readRecoveryFile(new File([damaged], file.name), scope)).rejects.toThrow('save digest mismatch');
});
