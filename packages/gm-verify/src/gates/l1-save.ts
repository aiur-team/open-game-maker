import type { SaveData } from '@ogm/contracts';

/** Convert a test snapshot to the save consumed by the synchronous L1 round-trip check. */
export function l1Save(snapshot: {
  state?: unknown;
  stateUnavailable?: boolean;
  truncated?: boolean;
}): SaveData<unknown> {
  if (snapshot.stateUnavailable || snapshot.truncated || !('state' in snapshot))
    throw new Error('the serialized state is unavailable or truncated');
  const state = snapshot.state;
  if (typeof state === 'object' && state !== null && '__ogmExternalSave' in state) {
    const save = state.__ogmExternalSave;
    if (
      typeof save !== 'object' ||
      save === null ||
      !('data' in save) ||
      !('saveSchemaVersion' in save) ||
      !Number.isSafeInteger(save.saveSchemaVersion)
    )
      throw new Error('invalid external save state');
    return save as SaveData<unknown>;
  }
  const version =
    typeof state === 'object' &&
    state !== null &&
    'saveSchemaVersion' in state &&
    typeof state.saveSchemaVersion === 'number'
      ? state.saveSchemaVersion
      : 1;
  return { saveSchemaVersion: version, data: state };
}
