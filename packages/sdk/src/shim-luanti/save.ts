import {
  IMPORTED_SAVE_MAX_BYTES,
  isSaveBytes,
  packImportedSave,
  sameImportedSaveCompatibility,
  unpackImportedSave,
  type ImportedSaveCompatibility,
  type SaveData,
} from '@ogm/contracts/browser';

import type { LuantiConfig, LuantiSave } from './runtime.js';

const worldPath = 'world.zip';

function compatibility(
  value: Pick<LuantiConfig, 'gameId' | 'gameRevision' | 'engineRevision' | 'worldName'>,
): ImportedSaveCompatibility {
  return {
    upstream: value.gameId,
    engine: value.engineRevision,
    game: value.gameRevision,
    mods: [],
    shim: 'luanti-v1',
    format: 'world-archive-v1',
    namespace: value.worldName,
  };
}

export async function encodeLuantiSave(save: LuantiSave): Promise<SaveData<Uint8Array>> {
  if (save.format !== 1 || !isSaveBytes(save.bytes) || !save.bytes.byteLength) throw new Error('Invalid Luanti save');
  return {
    saveSchemaVersion: 1,
    data: await packImportedSave({
      saveSchemaVersion: 1,
      compatibility: compatibility(save),
      files: [{ path: worldPath, bytes: save.bytes }],
    }),
  };
}

export async function decodeLuantiSave(
  save: SaveData<unknown> | undefined,
  config: LuantiConfig,
): Promise<LuantiSave | undefined> {
  if (!save) return undefined;
  if (save.saveSchemaVersion !== 1 || !isSaveBytes(save.data) || save.data.byteLength > IMPORTED_SAVE_MAX_BYTES)
    throw new Error('Invalid Luanti save version or bytes');
  const archive = await unpackImportedSave(new Uint8Array(save.data));
  const file = archive.files[0];
  if (
    archive.saveSchemaVersion !== 1 ||
    !sameImportedSaveCompatibility(archive.compatibility, compatibility(config)) ||
    archive.files.length !== 1 ||
    !file ||
    file.path !== worldPath ||
    !file.bytes.byteLength ||
    file.bytes.byteLength > config.maxWorldBytes
  )
    throw new Error('Luanti save is incompatible or exceeds the save limit');
  const { gameId, gameRevision, engineRevision, worldName } = config;
  return { format: 1, gameId, gameRevision, engineRevision, worldName, bytes: file.bytes };
}
