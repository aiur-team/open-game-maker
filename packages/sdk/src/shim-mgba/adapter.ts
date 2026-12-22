import type { GameManifest } from '@ogm/contracts';

import type { EmptyDesign, ExternalGameAdapter, ExternalGameEditor } from '../external/boot.js';
import { createExternalShim, type ShimAdapterV1 } from '../shim-core/index.js';
import { STICK_DEADZONE } from '../shim-core/web/stick.js';
import { withGbaKeypad } from './manifest.js';
import { createMgbaModule, MGBA_SAVE_SCHEMA_VERSION, type MgbaGameConfig, type MgbaSave } from './module.js';
import { bootMgbaV1, type MgbaV1Config, type MgbaV1Runtime } from './prebuilt.js';
import { createMgbaSavePort } from './save.js';
import { createSramStore } from './sram.js';

const capabilities = { input: true, audio: true, saves: true } as const;

const configureManifest: ShimAdapterV1<MgbaV1Config, MgbaSave, typeof capabilities>['configureManifest'] = (
  manifest,
) => {
  if (manifest.saveSchema !== undefined && manifest.saveSchema !== MGBA_SAVE_SCHEMA_VERSION)
    throw new Error('mGBA requires version-1 SRAM saves');
  return {
    ...withGbaKeypad(manifest),
    saves: true,
    saveSchema: MGBA_SAVE_SCHEMA_VERSION,
    wasmRuntime: { ...manifest.wasmRuntime, family: 'emscripten' as const, webgl: true },
  };
};

export const mgbaAdapter = {
  family: 'mgba',
  protocolVersion: 1,
  capabilities,
  configureManifest,
  boot(config: MgbaV1Config, host) {
    return bootMgbaV1(config, host);
  },
} satisfies ShimAdapterV1<MgbaV1Config, MgbaSave, typeof capabilities>;

/** Connect mGBA to the existing external-game host, input and save lifecycle. */
export function createMgbaGameAdapter<D = EmptyDesign>(
  config: MgbaV1Config,
  manifest: GameManifest,
  editorConfig?: MgbaGameConfig<D>,
  boot: typeof bootMgbaV1 = bootMgbaV1,
): ExternalGameAdapter<D> {
  const configured = mgbaAdapter.configureManifest(manifest, config);
  const sram = createSramStore();
  const save = createMgbaSavePort(sram);
  let reportSaveFailure = () => {};
  // The external session owns engine lifecycle; the editor only needs its shared SRAM store.
  const editor = createMgbaModule(
    editorConfig ?? { manifest: configured },
    { sram, setPaused() {}, setSettings() {} },
    { onSramError: () => reportSaveFailure() },
  );
  // The editor acknowledges observations on the same store when it is present.
  delete save.onSaveWritten;
  let runtime: MgbaV1Runtime | undefined;
  const adapter = createExternalShim<MgbaSave, D>({
    actions: Object.keys(configured.inputs.actions),
    pauseAction: 'start',
    retainReleasedUntilNeutral: true,
    isNeutral: (action, value) =>
      action === 'move' && typeof value === 'object' ? Math.hypot(value.x, value.y) < STICK_DEADZONE : undefined,
    save,
    start(context, host, checkpoint) {
      reportSaveFailure = () => context.saveFailed?.();
      const canvas = document.getElementById(config.prebuilt.canvasId);
      if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Missing mGBA canvas');
      context.attachCanvas(canvas);
      runtime = boot({ ...config, controls: configured.inputs.controls }, host, {
        sram,
        save,
        checkpoint,
        onRenderedFrame: context.renderedFrame,
        saveFailed: () => context.saveFailed?.(),
        monitorSave: false,
      });
      return { runtime, loaded: runtime.startup };
    },
  });
  adapter.editor = editor as unknown as ExternalGameEditor<D>;
  adapter.settings = (settings) => runtime?.setVolume(settings);
  // The shared host exposes this only in test builds, matching the legacy save-round-trip probe.
  adapter.testSaveState = () => ({ __ogmExternalSave: { saveSchemaVersion: 1, data: sram.data() } });
  adapter.prepareDispose = () => undefined;
  return adapter;
}
