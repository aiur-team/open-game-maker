import type { GameManifest, SaveData } from '@ogm/contracts/browser';

import { getOptionalSaves, getSave } from '../../features/editor/api';
import { saveSlotLoadable } from '../../features/editor/hud/saves';
import { assertImportedSaveCompatible, type PlayerSaves } from './player-saves';
import { boundedRead, fetched, ONLY_COPY_TIMEOUT_MS, SaveNotFetched } from './save-read';

/** All of it together, both tries of both calls: under the frame's own 55 s, so the player is asked. */
const START_FETCH_MS = 50_000;

type SaveList = ReturnType<PlayerSaves['cloudList']>;

/**
 * Asks for the save list before the game's download takes the line (#4784). Only where this device has no copy: a copy
 * may still be on its way up from the frame before, and this list would not show it. The build's save schema is not
 * known yet; `PlayerSaves.read` checks it.
 */
export function listEarly(saves: PlayerSaves): Promise<{ list: SaveList } | undefined> {
  return (async () => {
    if (await saves.local('auto')) return undefined;
    const list = saves.cloudList(undefined, ONLY_COPY_TIMEOUT_MS);
    list.catch(() => undefined);
    return { list };
  })().catch(() => undefined);
}

/** The stored automatic save, or `undefined` where the server has none. Throws `SaveNotFetched` when the line failed. */
export function fetchStoredSave(options: {
  gameId: string;
  manifest: GameManifest;
  playerSaves?: PlayerSaves;
  expectedUserId?: string;
  early?: ReturnType<typeof listEarly>;
  /** This device can open its own copy instead, so it does not wait long. */
  hasCopy: boolean;
}): Promise<{ save: SaveData<unknown>; savedAt?: number } | undefined> {
  const { gameId, manifest, playerSaves, expectedUserId, early, hasCopy } = options;
  const query =
    manifest.saveSchema === undefined
      ? undefined
      : {
          schema: manifest.saveSchema,
          ...(manifest.migratesFrom === undefined ? {} : { migratesFrom: manifest.migratesFrom }),
        };
  const list = () =>
    playerSaves
      ? playerSaves.cloudList(query, hasCopy ? undefined : ONLY_COPY_TIMEOUT_MS)
      : getOptionalSaves(gameId, query, expectedUserId);
  const work = async () => {
    const asked = hasCopy ? undefined : await early;
    const result = await fetched(asked?.list ?? list(), hasCopy ? undefined : list);
    if (!result.available) throw new Error('saves unavailable');
    const slot = result.value.slots.find((candidate) => candidate.slotId === 'auto');
    if (!slot) {
      await playerSaves?.adoptEmpty('auto');
      return undefined;
    }
    if (!saveSlotLoadable(slot)) throw new Error('save incompatible');
    const get = () => getSave(gameId, 'auto', undefined, expectedUserId);
    const save = await (playerSaves ? playerSaves.read(gameId, 'auto') : fetched(get(), get));
    if (!playerSaves) await assertImportedSaveCompatible(save, manifest);
    return { save, savedAt: slot.savedAt === undefined ? undefined : Date.parse(slot.savedAt) };
  };
  return boundedRead(work, START_FETCH_MS, new SaveNotFetched(new Error('save request timed out')));
}
