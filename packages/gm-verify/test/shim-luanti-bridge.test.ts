import { expect, it } from 'vitest';

import { decodeBinarySave, encodeBinarySave } from '../../iframe-bridge/src/binary-save.js';
import { decodeLuantiSave, encodeLuantiSave } from '../../sdk/src/shim-luanti/save.js';

it('keeps the Luanti world and compatibility data across the actual binary bridge encoding', async () => {
  const config = {
    gameId: 'mineclonia',
    gameRevision: 'game-rev',
    engineRevision: 'engine-rev',
    worldName: 'world',
    maxWorldBytes: 1024,
    timeoutMs: 1000,
  };
  const world = {
    format: 1 as const,
    gameId: config.gameId,
    gameRevision: config.gameRevision,
    engineRevision: config.engineRevision,
    worldName: config.worldName,
    bytes: new Uint8Array([4, 5]),
  };
  const save = await encodeLuantiSave(world);
  const wire = encodeBinarySave({ v: 1, id: 'save', t: 'save.restore', payload: save });
  expect(wire?.kind).toBe('ogm.save.binary.v1');
  const received = decodeBinarySave(structuredClone(wire));
  await expect(decodeLuantiSave(received?.payload as typeof save, config)).resolves.toEqual(world);
});
