import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { replaceAnchors, replaceOnce } from '../shim-core/stage-patch.js';
import { patchMgbaV1 } from './stage-v1.js';

/** The EmulatorJS release the patches below were written against; the game pins the same version. */
export const EMULATORJS_VERSION = '4.2.3';

export interface StageMgbaOptions {
  /** The game folder: its `package.json` resolves `@emulatorjs/emulatorjs`, and `public/` receives the runtime. */
  gameDir: string;
  /**
   * Content-addressed files from the game's `assets.lock.json` (`source: "blob"`), each written to `public/<path>`
   * after its sha256 is checked. Must cover the ROM (`runtime/game.gba`) and the pinned core
   * (`runtime/data/cores/mgba_libretro.{js,wasm}`).
   */
  blobs: { root: string; ids: string[] };
  /** Apply the checked CSS-times-DPR resize patch to a core with the known mGBA canvas handler. */
  canvasSizing?: 'css-dpr';
  /** Add the pinned prebuilt-runtime lifecycle and host-input hooks. */
  shimV1?: boolean;
  /** The core's build report and licence, copied beside the core. */
  coreReport: string;
  coreLicense: string;
}

type LockEntry = { id: string; source: string; path: string; sha256: string };

async function stageInputs(options: StageMgbaOptions, ejs: string) {
  const { gameDir } = options;
  const lock = JSON.parse(await readFile(join(gameDir, 'assets.lock.json'), 'utf8')) as { assets: LockEntry[] };
  const assets: { path: string; bytes: Buffer }[] = [];
  for (const id of options.blobs.ids) {
    const asset = lock.assets.find((entry) => entry.id === id && entry.source === 'blob');
    if (!asset) throw new Error(`Missing runtime asset ${id}`);
    const bytes = await readFile(join(options.blobs.root, 'blobs/sha256', asset.sha256));
    if (createHash('sha256').update(bytes).digest('hex') !== asset.sha256) throw new Error(`Corrupt blob ${id}`);
    assets.push({ path: asset.path, bytes });
  }
  const source = async (file: string) => {
    const asset = [...assets].reverse().find(({ path }) => path === `runtime/data/${file}`);
    return asset ? asset.bytes.toString('utf8') : readFile(join(ejs, 'data', file), 'utf8');
  };
  const core = patchCoreGlue(await source('cores/mgba_libretro.js'), options.canvasSizing);
  return {
    assets,
    core: options.shimV1 ? patchMgbaV1(core) : core,
    manager: patchGameManager(await source('src/GameManager.js')),
    emulator: patchEmulator(await source('src/emulator.js')),
    report: await readFile(options.coreReport),
    license: await readFile(options.coreLicense),
    emulatorLicense: await readFile(join(ejs, 'LICENSE')),
  };
}

/**
 * Stage EmulatorJS and the mGBA core into `<gameDir>/public/runtime` for `bootMgba`, patched to run inside the OGM
 * host: no blob: or eval scripts (host CSP), no EmulatorJS keyboard, gamepad or update polling (the host owns input),
 * saves in memory (OGM owns them through save.write/save.restore), and a hook to restore a save before the ROM loads.
 * Every patch checks its anchor and throws on an unexpected EmulatorJS build.
 */
export async function stageMgbaRuntime(options: StageMgbaOptions): Promise<void> {
  assertCanvasSizing(options.canvasSizing);
  const { gameDir } = options;
  const require = createRequire(join(gameDir, 'package.json'));
  const ejsPackage = require.resolve('@emulatorjs/emulatorjs/package.json');
  const { version } = JSON.parse(await readFile(ejsPackage, 'utf8')) as { version: string };
  if (version !== EMULATORJS_VERSION) {
    throw new Error(`@emulatorjs/emulatorjs ${version} is not the supported ${EMULATORJS_VERSION}`);
  }
  const ejs = dirname(ejsPackage);
  const inputs = await stageInputs(options, ejs);
  const runtime = join(gameDir, 'public/runtime');
  await mkdir(runtime, { recursive: true });
  await cp(join(ejs, 'data'), join(runtime, 'data'), { recursive: true });

  for (const asset of inputs.assets) {
    const destination = join(gameDir, 'public', asset.path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, asset.bytes);
  }

  const data = join(runtime, 'data');
  await writeFile(join(data, 'cores/mgba_libretro.js'), inputs.core);
  await mkdir(join(data, 'cores/reports'), { recursive: true });
  await writeFile(join(data, 'cores/reports/mgba.json'), inputs.report);
  await writeFile(join(data, 'cores/mgba-license.txt'), inputs.license);
  await writeFile(join(data, 'emulatorjs-license.txt'), inputs.emulatorLicense);
  await writeFile(join(data, 'src/GameManager.js'), inputs.manager);
  await writeFile(join(data, 'src/emulator.js'), inputs.emulator);
}

function assertCanvasSizing(value: unknown): void {
  if (value !== undefined && value !== 'css-dpr') throw new Error('Unsupported mGBA canvasSizing option');
}

/** Wake Lock may be denied in an embedded frame; the upstream glue leaves that rejection unhandled. */
export function patchCoreGlue(source: string, canvasSizing?: StageMgbaOptions['canvasSizing']): string {
  assertCanvasSizing(canvasSizing);
  const wakeLock = 'navigator.wakeLock.request("screen")';
  const patched = replaceOnce(source, wakeLock, `${wakeLock}.catch(() => null)`, 'EmulatorJS mGBA Wake Lock glue');
  if (canvasSizing === undefined) return patched;
  const dprCanvasSize =
    'width=Math.round(entry.contentRect.width*window.devicePixelRatio);' +
    'height=Math.round(entry.contentRect.height*window.devicePixelRatio)';
  const observedCanvasSize =
    'if(entry.devicePixelContentBoxSize){' +
    'width=entry.devicePixelContentBoxSize[0].inlineSize;height=entry.devicePixelContentBoxSize[0].blockSize}' +
    `else{${dprCanvasSize}}`;
  const handlerStart = 'var entry=e.find(i=>i.target==Module.canvas);if(!entry)return;';
  const handlerEnd = 'RPE.canvasWidth=width;RPE.canvasHeight=height;';
  const observedHandler = `${handlerStart}${observedCanvasSize}${handlerEnd}`;
  const correctHandler = `${handlerStart}${dprCanvasSize};${handlerEnd}`;
  const observedCount = patched.split(observedHandler).length - 1;
  const resized = observedCount === 1 ? patched.replace(observedHandler, () => correctHandler) : patched;
  if (
    observedCount <= 1 &&
    !resized.includes('devicePixelContentBoxSize') &&
    resized.split(correctHandler).length === 2
  )
    return resized;
  throw new Error('Unexpected EmulatorJS mGBA canvas size observer');
}

export function patchGameManager(source: string): string {
  // A suspended WebAudio context must not stall the game loop before a gesture; video stays vsynced.
  const latency = '"audio_latency = 64\\n" +';
  const idbfs = 'this.FS.mount(this.FS.filesystems.IDBFS, { autoPersist: true }, "/data/saves");';
  let patched = replaceOnce(
    source,
    latency,
    `${latency}\n            "audio_sync = false\\n" +`,
    'EmulatorJS audio configuration',
  );
  // OGM keeps the battery save; the save directory stays in memory instead of the browser's IndexedDB.
  patched = replaceOnce(
    patched,
    idbfs,
    'this.FS.mount(this.FS.filesystems.MEMFS, {}, "/data/saves");',
    'EmulatorJS save mount',
  );
  return patched;
}

export function patchEmulator(source: string): string {
  // Load the pinned, unpacked core directly: the upstream 7z extractor needs unsafe-eval, which the host refuses.
  let patched = replaceAnchors(
    source,
    '    downloadGameCore() {',
    '    initGameCore(js, wasm, thread) {',
    `    async downloadGameCore() {
        this.defaultCoreOpts = {};
        this.extensions = ["gb", "gbc", "gba"];
        this.coreName = "mgba";
        this.repository = "https://github.com/EmulatorJS/mgba";
        this.saveFileExt = "srm";
        try {
            const response = await fetch(this.config.dataPath + "cores/mgba_libretro.wasm");
            if (!response.ok) throw new Error("Failed to load mGBA core");
            this.initGameCore(null, new Uint8Array(await response.arrayBuffer()), null);
        } catch (error) {
            window.EJS_onRuntimeError?.(error);
            this.startGameError(this.localization("Failed to start game"));
        }
    }
`,
    'EmulatorJS core loader',
  );
  // The host CSP permits same-origin scripts but not blob: scripts; the core JS is staged beside the wasm.
  patched = replaceOnce(
    patched,
    'script.src = URL.createObjectURL(new Blob([js], { type: "application/javascript" }));',
    'script.src = this.config.dataPath + "cores/mgba_libretro.js";\n' +
      '        script.addEventListener("error", () => window.EJS_onRuntimeError?.(new Error("Failed to load mGBA glue")));',
    'EmulatorJS script loader',
  );
  // The pinned launcher catches rejected imports but misses synchronous allocation failures.
  patched = replaceOnce(
    patched,
    '        window.EJS_Runtime({',
    '        Promise.resolve().then(() => window.EJS_Runtime({',
    'EmulatorJS runtime factory',
  );
  patched = replaceOnce(
    patched,
    '        }).then(module => {',
    '        })).then(module => {',
    'EmulatorJS runtime promise',
  );
  patched = replaceOnce(
    patched,
    '        }).catch(e => {\n            console.warn(e);',
    '        }).catch(e => {\n            window.EJS_onRuntimeError?.(e);\n            console.warn(e);',
    'EmulatorJS runtime error handling',
  );
  patched = replaceOnce(
    patched,
    '            console.warn("Failed to start game", e);',
    '            window.EJS_onRuntimeError?.(e);\n            console.warn("Failed to start game", e);',
    'EmulatorJS runtime start handling',
  );
  // The host owns keyboard and gamepad input.
  const keyListener = 'this.addEventListener(this.elements.parent, "keydown keyup", this.keyChange.bind(this));';
  const gamepadStart = 'this.gamepad = new GamepadHandler();';
  if (!patched.includes(keyListener) || !patched.includes(gamepadStart)) {
    throw new Error('Unexpected EmulatorJS input setup');
  }
  patched = patched
    .replace(keyListener, '')
    .replace(gamepadStart, `${gamepadStart}\n        this.gamepad.terminate();`);
  const updateCheck =
    'if (this.debug || (window.location && ["localhost", "127.0.0.1"].includes(location.hostname))) this.checkForUpdates();';
  if (!patched.includes(updateCheck)) throw new Error('Unexpected EmulatorJS update check');
  patched = patched.replace(updateCheck, '');
  // Opaque draft frames throw on reading localStorage: test the disabled setting first.
  for (const [before, after, count] of [
    [
      '!window.localStorage || this.config.disableLocalStorage',
      'this.config.disableLocalStorage || !window.localStorage',
      3,
    ],
    [
      'window.localStorage && !this.config.disableLocalStorage',
      '!this.config.disableLocalStorage && window.localStorage',
      1,
    ],
  ] as const) {
    if (patched.split(before).length !== count + 1) throw new Error('Unexpected EmulatorJS storage guards');
    patched = patched.replaceAll(before, after);
  }
  // Let the shim write a restored save before the core loads the ROM.
  return replaceOnce(
    patched,
    '            await this.downloadGamePatch();\n            this.startGame();',
    '            await this.downloadGamePatch();\n            if (typeof window.EJS_beforeStart === "function") await window.EJS_beforeStart();\n            this.startGame();',
    'EmulatorJS start sequence',
  );
}
