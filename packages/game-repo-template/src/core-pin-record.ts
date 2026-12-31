import {
  hostPinRecord,
  isPinPath,
  pinDirectory,
  pinProblem,
  readPinRecord,
  writePinRecord,
  type BuiltHostPin,
  type HostPinRecord,
  type PinKind,
} from './host-pin-record.js';

export type { BuiltHostPin as BuiltCorePin, HostPinRecord as CorePinRecord } from './host-pin-record.js';

/** The pin file of a vendored core, relative to the folder that holds the game's package.json. */
export const CORE_PIN_PATH = 'vendor/core.json';

export const CORE_PIN: PinKind = { name: 'core', path: CORE_PIN_PATH, folder: 'vendor/core', inventory: 'core.json' };

type Built = Parameters<typeof hostPinRecord>[2];
type Committed = Parameters<typeof pinProblem>[2];

export const corePinDirectory = (home: string): string => pinDirectory(CORE_PIN, home);
export const isCorePinPath = (path: string): boolean => isPinPath(CORE_PIN, path);
export const corePinRecord = (sha: string, built: Built): BuiltHostPin => hostPinRecord(CORE_PIN, sha, built);
export const readCorePinRecord = (directory: string, key: string): HostPinRecord | null =>
  readPinRecord(CORE_PIN, directory, key);
export const writeCorePinRecord = (directory: string, built: BuiltHostPin): void =>
  writePinRecord(CORE_PIN, directory, built);
export const corePinProblem = (record: HostPinRecord, files: Committed): string | undefined =>
  pinProblem(CORE_PIN, record, files);
