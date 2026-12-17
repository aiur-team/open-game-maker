import type { GameInstance, GameManifest, GameModule } from '@ogm/contracts/game';

import { declaredScenarios } from './scenarios.js';

/**
 * The manifest a build reports once mounted: the game's own manifest plus the save facts the host needs to judge a
 * stored slot before it offers Load. Both come from the running instance, so a static `manifest.json` cannot drift
 * from the code that actually writes saves — and a build without a `migrate` hook cannot claim a migration it lacks.
 */
export function readyManifest<D, S>(
  module: GameModule<D, S>,
  instance: GameInstance<D, S>,
  inScenario: boolean,
): GameManifest {
  const names = declaredScenarios(module);
  let manifest: GameManifest = names.length ? { ...module.manifest, scenarios: names } : module.manifest;
  if (
    manifest.capabilities.includes('live-edit') &&
    (typeof instance.liveEdit?.setMode !== 'function' || typeof instance.liveEdit.applyScene !== 'function')
  ) {
    manifest = { ...manifest, capabilities: manifest.capabilities.filter((capability) => capability !== 'live-edit') };
  }
  /* A scenario run is a slice, not the player's game: the host neither restores nor keeps its saves. */
  if (inScenario) return { ...manifest, saves: false, manualSaveSlots: false };
  if (!manifest.saves) return manifest;
  const saveSchema = instance.serialize().saveSchemaVersion;
  const next: GameManifest = { ...manifest, saveSchema };
  if (instance.serializeAsync || instance.restoreAsync || instance.migrateAsync) next.asyncSaves = true;
  else delete next.asyncSaves;
  if ((typeof instance.migrate === 'function' || typeof instance.migrateAsync === 'function') && saveSchema > 0)
    next.migratesFrom = saveSchema - 1;
  else delete next.migratesFrom;
  return next;
}
