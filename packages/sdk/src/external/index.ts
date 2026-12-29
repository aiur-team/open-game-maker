export {
  bootExternalGame,
  type ExternalGameAdapter,
  type ExternalGameContext,
  type EmptyDesign,
  type ExternalGameEditor,
  type ExternalGameInstance,
  type ExternalGameOptions,
  type ExternalSavePort,
} from './boot.js';
export { type ExternalGamepadBinding, type ExternalInput, type ExternalInputBinding } from './input.js';
export {
  createExternalStorage,
  EXTERNAL_STORAGE_DEFAULT_BYTES,
  type ExternalIndexedConfig,
  type ExternalIndexedKey,
  type ExternalMemfs,
  type ExternalStorage,
  type ExternalStorageConfig,
} from './storage.js';
