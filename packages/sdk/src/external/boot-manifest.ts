import type { GameManifest } from '@ogm/contracts';
import { ImportedSaveCompatibilitySchema, sameImportedSaveCompatibility } from '@ogm/contracts/browser';
import type { BuildKind } from '../core/runtime.js';
import type { ExternalGameOptions } from './boot.js';

export function externalManifest<D>(options: ExternalGameOptions<D>, build: BuildKind): GameManifest {
  const { adapter } = options;
  if (adapter.storage && adapter.save) throw new Error('External game cannot use two save integrations');
  if (options.manifest.saves && !adapter.storage && !adapter.save)
    throw new Error('External saves require a game-specific save integration');
  if (options.manifest.deterministic) throw new Error('External replay requires a game-specific restore integration');
  const { net } = options.manifest;
  if (net && !(adapter.carriesMatch && net.authority === 'host' && net.whenPlayerAway === 'play-on'))
    throw new Error('External multiplayer requires a game-specific network integration');
  if (options.manifest.scenarios?.length) throw new Error('External scenarios require a game-specific integration');
  const storageConfig = adapter.storage?.config;
  const compatibility = storageConfig && ImportedSaveCompatibilitySchema.parse(storageConfig.compatibility);
  if (adapter.save) {
    const version = adapter.save.saveSchemaVersion;
    if (!Number.isSafeInteger(version) || version < 0) throw new Error('Invalid external save schema version');
    if (options.manifest.saveSchema !== undefined && options.manifest.saveSchema !== version)
      throw new Error('External save manifest schema does not match the save integration');
    if (options.manifest.importedSave) throw new Error('External legacy saves cannot declare an imported save bundle');
  }
  if (storageConfig && compatibility) {
    const { saveSchema, importedSave } = options.manifest;
    if (saveSchema !== undefined && saveSchema !== storageConfig.saveSchemaVersion) {
      throw new Error('External save manifest schema does not match the storage declaration');
    }
    if (importedSave && !sameImportedSaveCompatibility(importedSave, compatibility)) {
      throw new Error('External save manifest compatibility does not match the storage declaration');
    }
  }
  const probeEnabled = build === 'test' && (adapter.state !== undefined || adapter.testSaveState !== undefined);
  return {
    ...options.manifest,
    ...(storageConfig && compatibility
      ? {
          saves: true,
          manualSaveSlots: false,
          saveSchema: storageConfig.saveSchemaVersion,
          importedSave: compatibility,
        }
      : {}),
    ...(adapter.save ? { saves: true, saveSchema: adapter.save.saveSchemaVersion } : {}),
    inputs: {
      ...options.manifest.inputs,
      ...(adapter.input.pauseAction ? { externalPauseAction: adapter.input.pauseAction } : {}),
      ...(adapter.input.gamepad ? { externalGamepadMappings: adapter.input.gamepad } : {}),
    },
    capabilities: [
      ...new Set([
        ...options.manifest.capabilities.filter((capability) => capability !== 'external-state-probe'),
        'external-game',
        'no-snapshot',
        ...(probeEnabled ? ['external-state-probe'] : []),
      ]),
    ],
    palette: { categories: [], items: [] },
    tools: [],
    gizmos: {},
    controls: adapter.editor?.controls ?? [],
    editorPanels: adapter.editor?.manifest.editorPanels ?? [],
  };
}
