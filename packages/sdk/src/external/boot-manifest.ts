import type { GameManifest } from '@ogm/contracts';
import { ImportedSaveCompatibilitySchema, sameImportedSaveCompatibility } from '@ogm/contracts/browser';
import type { BuildKind } from '../core/runtime.js';
import type { ExternalGameOptions } from './boot.js';

export function externalManifest(options: ExternalGameOptions, build: BuildKind): GameManifest {
  const { adapter } = options;
  if (options.manifest.saves && !adapter.storage)
    throw new Error('External saves require a game-specific save integration');
  if (options.manifest.deterministic) throw new Error('External replay requires a game-specific restore integration');
  if (options.manifest.net) throw new Error('External multiplayer requires a game-specific network integration');
  if (options.manifest.scenarios?.length) throw new Error('External scenarios require a game-specific integration');
  const storageConfig = adapter.storage?.config;
  const compatibility = storageConfig && ImportedSaveCompatibilitySchema.parse(storageConfig.compatibility);
  if (storageConfig && compatibility) {
    const { saveSchema, importedSave } = options.manifest;
    if (saveSchema !== undefined && saveSchema !== storageConfig.saveSchemaVersion) {
      throw new Error('External save manifest schema does not match the storage declaration');
    }
    if (importedSave && !sameImportedSaveCompatibility(importedSave, compatibility)) {
      throw new Error('External save manifest compatibility does not match the storage declaration');
    }
  }
  const probeEnabled = build === 'test' && adapter.state !== undefined;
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
    controls: [],
    editorPanels: [],
  };
}
