import { createExternalStorage, type ExternalStorage } from '../external/storage.js';
import { SHIM_PROTOCOL_VERSION, type ShimAdapterV1 } from '../shim-core/index.js';
import { configureJsLoopManifest, jsLoopConfigSchema, jsLoopStorageConfig, type JsLoopConfigV1 } from './config.js';
import { jsLoopCapabilities, launchJsLoop } from './runtime.js';

const capabilities = { ...jsLoopCapabilities, saves: true } as const;

export const jsloopAdapter = {
  family: 'jsloop',
  protocolVersion: SHIM_PROTOCOL_VERSION,
  capabilities,
  configureManifest: configureJsLoopManifest,
  boot(config, host) {
    const declaration = jsLoopStorageConfig(jsLoopConfigSchema.parse(config));
    let storage: ExternalStorage | undefined;
    const runtime = launchJsLoop(config, host, {
      async prepareStorage(_keys, previous) {
        if (!declaration) throw new Error('JS-loop save support requires a storage declaration');
        const scoped = createExternalStorage(declaration);
        try {
          if (previous) await scoped.restore(previous);
          if (!scoped.localStorage) throw new Error('JS-loop scope has no declared localStorage backend');
          storage = scoped;
          return { storage: scoped.localStorage, dispose: scoped.dispose };
        } catch (error) {
          scoped.dispose();
          throw error;
        }
      },
    });
    return {
      ...runtime,
      async captureSave() {
        await runtime.loaded;
        if (!storage) throw new Error('JS-loop capture requires a configured storage scope');
        return storage.capture();
      },
    };
  },
} satisfies ShimAdapterV1<JsLoopConfigV1, Uint8Array, typeof capabilities>;

export { jsLoopConfigSchema, type JsLoopConfigV1, type JsLoopKeyBinding } from './config.js';
export { launchJsLoop, type JsLoopBootOptions, type JsLoopRuntime, type JsLoopStorageScope } from './runtime.js';
export { bootJsLoop, type JsLoopGameOptions } from './boot.js';
