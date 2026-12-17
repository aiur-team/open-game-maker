// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { EMULATORJS_VERSION, patchCoreGlue, patchEmulator, patchGameManager, stageMgbaRuntime } from './stage.js';

// The anchors each patch rewrites, as they appear in EmulatorJS 4.2.3.
const emulatorSource = [
  'class EmulatorJS {',
  '    downloadGameCore() {',
  '        this.downloadFile(...); // 7z extractor needs eval',
  '    }',
  '    initGameCore(js, wasm, thread) {',
  '        script.src = URL.createObjectURL(new Blob([js], { type: "application/javascript" }));',
  '    }',
  '    initModule() {',
  '        window.EJS_Runtime({',
  '        }).then(module => {',
  '            this.Module = module;',
  '        }).catch(e => {',
  '            console.warn(e);',
  '            this.startGameError(this.localization("Failed to start game"));',
  '        });',
  '    }',
  '    setup() {',
  '        this.addEventListener(this.elements.parent, "keydown keyup", this.keyChange.bind(this));',
  '        this.gamepad = new GamepadHandler();',
  '        if (this.debug || (window.location && ["localhost", "127.0.0.1"].includes(location.hostname))) this.checkForUpdates();',
  '        a = !window.localStorage || this.config.disableLocalStorage;',
  '        b = !window.localStorage || this.config.disableLocalStorage;',
  '        c = !window.localStorage || this.config.disableLocalStorage;',
  '        d = window.localStorage && !this.config.disableLocalStorage;',
  '    }',
  '    async start() {',
  '            await this.downloadGamePatch();\n            this.startGame();',
  '    }',
  '    startGame() {',
  '        try {} catch (e) {',
  '            console.warn("Failed to start game", e);',
  '        }',
  '    }',
  '}',
].join('\n');
const managerSource =
  '"audio_latency = 64\\n" +\nthis.FS.mount(this.FS.filesystems.IDBFS, { autoPersist: true }, "/data/saves");';
const dprCanvasSize =
  'width=Math.round(entry.contentRect.width*window.devicePixelRatio);' +
  'height=Math.round(entry.contentRect.height*window.devicePixelRatio)';
const observedCanvasSize =
  'if(entry.devicePixelContentBoxSize){' +
  'width=entry.devicePixelContentBoxSize[0].inlineSize;height=entry.devicePixelContentBoxSize[0].blockSize}' +
  `else{${dprCanvasSize}}`;
const handlerStart = 'var entry=e.find(i=>i.target==Module.canvas);if(!entry)return;';
const handlerEnd = 'RPE.canvasWidth=width;RPE.canvasHeight=height;';
const glueSource = `navigator.wakeLock.request("screen");${handlerStart}${observedCanvasSize}${handlerEnd}`;
const v1GlueSource = [
  glueSource,
  'Module["FS"]=FS;',
  'var keyEventHandlerFunc=e=>{return 0};',
  'window.addEventListener("x",f);',
  'addEventListener("message",MainLoop_setImmediate_messageHandler,true);',
  'document.addEventListener("x",f);'.repeat(12),
  'Module.canvas.addEventListener("x",f);'.repeat(2),
  'canvas.addEventListener("x",f);',
  'object.addEventListener(event,func,{once:true});',
  'if(ctx.state==="suspended")ctx.resume();',
  'Promise.resolve(battery).then(function(battery){',
  'battery.addEventListener("x",f);'.repeat(2),
  '});',
  'function PlatformEmscriptenUpdateMemoryUsage(){setTimeout(PlatformEmscriptenUpdateMemoryUsage,5e3)}',
  'async function PlatformEmscriptenDoSetWakeLock(state){}',
  'async function resize(){await new Promise(r=>setTimeout(r,0));window.resizeTo();',
  'await new Promise(r=>setTimeout(r,50));var oldWidth=0;',
  'await new Promise(r=>setTimeout(r,50));var projX=0}',
  'var _emscripten_async_wget2_data=(url,request,param,userdata,free,onload,onerror,onprogress)=>{return 0};',
].join('');

describe('EmulatorJS patches for the OGM host', () => {
  it('loads the staged core without blob: scripts or eval and leaves input to the host', () => {
    const patched = patchEmulator(emulatorSource);
    expect(patched).not.toContain('createObjectURL');
    expect(patched).not.toContain('downloadFile');
    expect(patched).toContain('cores/mgba_libretro.wasm');
    expect(patched).toContain('script.src = this.config.dataPath + "cores/mgba_libretro.js";');
    expect(patched).not.toContain('keydown keyup');
    expect(patched).toContain('this.gamepad.terminate();');
    expect(patched).not.toContain('checkForUpdates');
    expect(patched).not.toContain('!window.localStorage || this.config');
    expect(patched).toContain('await window.EJS_beforeStart();\n            this.startGame();');
  });

  it('forwards synchronous and asynchronous Emscripten startup failures to the shim', () => {
    const patched = patchEmulator(emulatorSource);
    expect(patched).toContain('Promise.resolve().then(() => window.EJS_Runtime({');
    expect(patched).toContain('})).then(module => {');
    expect(patched).toContain('window.EJS_onRuntimeError?.(e);');
  });

  it('keeps saves in memory and unblocks audio, and handles a denied wake lock', () => {
    const manager = patchGameManager(managerSource);
    expect(manager).toContain('MEMFS');
    expect(manager).not.toContain('IDBFS');
    expect(manager).toContain('audio_sync = false');
    expect(patchCoreGlue(glueSource)).toContain('.catch(() => null)');
  });

  it('sizes the mGBA canvas from CSS pixels and DPR rather than a CSS-sized device-pixel box', () => {
    const patched = patchCoreGlue(glueSource, 'css-dpr');
    expect(patched).toContain(dprCanvasSize);
    expect(patched).not.toContain('entry.devicePixelContentBoxSize');
    const alreadyCorrect = `navigator.wakeLock.request("screen");${handlerStart}${dprCanvasSize};${handlerEnd}`;
    expect(patchCoreGlue(alreadyCorrect, 'css-dpr')).toContain(dprCanvasSize);
    const unfamiliarObserver = glueSource.replace(
      'if(entry.devicePixelContentBoxSize)',
      'if (entry.devicePixelContentBoxSize)',
    );
    expect(() => patchCoreGlue(unfamiliarObserver, 'css-dpr')).toThrow(/canvas size observer/u);
    expect(() => patchCoreGlue(`${glueSource}if (entry.devicePixelContentBoxSize){}`, 'css-dpr')).toThrow(
      /canvas size observer/u,
    );
    expect(() =>
      patchCoreGlue(`navigator.wakeLock.request("screen");function other(entry){${dprCanvasSize}}`, 'css-dpr'),
    ).toThrow(/canvas size observer/u);
    expect(() => patchCoreGlue('navigator.wakeLock.request("screen");', 'css-dpr')).toThrow(/canvas size observer/u);
    expect(() => patchCoreGlue(`${glueSource}${observedCanvasSize}`, 'css-dpr')).toThrow(/canvas size observer/u);
  });

  it('preserves game-supplied core resize code unless the checked patch is requested', () => {
    const otherCore = 'navigator.wakeLock.request("screen");function resizeCanvas() {}';
    expect(patchCoreGlue(otherCore)).toContain('function resizeCanvas() {}');
    expect(() => patchCoreGlue(otherCore, 'css-dpr')).toThrow(/canvas size observer/u);
    expect(() => patchCoreGlue(otherCore, 'css-dprr' as 'css-dpr')).toThrow(/canvasSizing/u);
  });

  it('refuses an EmulatorJS build whose anchors moved', () => {
    expect(() => patchEmulator('class EmulatorJS {}')).toThrow(/core loader/u);
    expect(() => patchGameManager('nothing')).toThrow(/audio configuration/u);
    expect(() => patchCoreGlue('nothing')).toThrow(/Wake Lock/u);
  });

  it('refuses duplicate core-loader boundaries rather than patching an ambiguous source', () => {
    for (const boundary of ['    downloadGameCore() {', '    initGameCore(js, wasm, thread) {']) {
      const duplicate = emulatorSource.replace(boundary, `${boundary}\n${boundary}`);
      expect(() => patchEmulator(duplicate)).toThrow(/core loader/u);
    }
  });
});

describe('stageMgbaRuntime', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  async function fixture(version = EMULATORJS_VERSION, romBytes = 'rom') {
    dir = await mkdtemp(join(tmpdir(), 'shim-mgba-'));
    const game = join(dir, 'game');
    const ejs = join(game, 'node_modules/@emulatorjs/emulatorjs');
    const files: Record<string, string> = {
      'package.json': JSON.stringify({ name: '@emulatorjs/emulatorjs', version }),
      LICENSE: 'GPL',
      'data/loader.js': '',
      'data/cores/mgba_libretro.js': glueSource,
      'data/src/GameManager.js': managerSource,
      'data/src/emulator.js': emulatorSource,
    };
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(ejs, path)), { recursive: true });
      await writeFile(join(ejs, path), text);
    }
    const sha = createHash('sha256').update('rom').digest('hex');
    await mkdir(join(dir, 'blobs/blobs/sha256'), { recursive: true });
    await writeFile(join(dir, 'blobs/blobs/sha256', sha), romBytes);
    await writeFile(join(game, 'package.json'), '{}');
    await writeFile(
      join(game, 'assets.lock.json'),
      JSON.stringify({ assets: [{ id: 't3:x/rom', source: 'blob', path: 'runtime/game.gba', sha256: sha }] }),
    );
    await writeFile(join(game, 'report.json'), '{}');
    await writeFile(join(game, 'license.txt'), 'MPL');
    return {
      gameDir: game,
      blobs: { root: join(dir, 'blobs'), ids: ['t3:x/rom'] },
      coreReport: join(game, 'report.json'),
      coreLicense: join(game, 'license.txt'),
    };
  }

  it('stages the patched runtime, the verified ROM and the licences under public/runtime', async () => {
    const options = await fixture();
    await stageMgbaRuntime(options);
    const runtime = join(options.gameDir, 'public/runtime');
    expect(await readFile(join(runtime, 'game.gba'), 'utf8')).toBe('rom');
    expect(await readFile(join(runtime, 'data/src/GameManager.js'), 'utf8')).toContain('MEMFS');
    expect(await readFile(join(runtime, 'data/cores/mgba-license.txt'), 'utf8')).toBe('MPL');
    expect(await readFile(join(runtime, 'data/emulatorjs-license.txt'), 'utf8')).toBe('GPL');
  });

  it('applies the requested canvas sizing patch while staging', async () => {
    const options = { ...(await fixture()), canvasSizing: 'css-dpr' as const };
    await stageMgbaRuntime(options);
    const core = await readFile(join(options.gameDir, 'public/runtime/data/cores/mgba_libretro.js'), 'utf8');
    expect(core).not.toContain('devicePixelContentBoxSize');
    expect(core).toContain(`${handlerStart}${dprCanvasSize};${handlerEnd}`);
  });

  it('stages the V1 hooks into the real staged core', async () => {
    const options = await fixture();
    const upstream = join(options.gameDir, 'node_modules/@emulatorjs/emulatorjs/data/cores/mgba_libretro.js');
    await writeFile(upstream, v1GlueSource);
    await stageMgbaRuntime({ ...options, shimV1: true });
    const core = await readFile(join(options.gameDir, 'public/runtime/data/cores/mgba_libretro.js'), 'utf8');
    expect(core).toContain('Module["ogmDispose"]');
    expect(core).toContain('if(Module["ogmHostInput"])return;');
  });

  it('rejects an invalid V1 core before replacing existing staged output', async () => {
    const options = await fixture();
    const previous = join(options.gameDir, 'public/runtime/data/src/GameManager.js');
    await mkdir(dirname(previous), { recursive: true });
    await writeFile(previous, 'previous runtime');
    await expect(stageMgbaRuntime({ ...options, shimV1: true })).rejects.toThrow(/prebuilt lifecycle/i);
    expect(await readFile(previous, 'utf8')).toBe('previous runtime');
    await expect(readFile(join(options.gameDir, 'public/runtime/game.gba'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects an unsupported canvas sizing option from a JavaScript caller', async () => {
    const options = { ...(await fixture()), canvasSizing: 'css-dprr' as 'css-dpr' };
    await expect(stageMgbaRuntime(options)).rejects.toThrow(/canvasSizing/u);
  });

  it('refuses a different EmulatorJS version and a corrupt blob', async () => {
    await expect(stageMgbaRuntime(await fixture('4.3.0'))).rejects.toThrow(/not the supported/u);
    await rm(dir!, { recursive: true, force: true });
    await expect(stageMgbaRuntime(await fixture(EMULATORJS_VERSION, 'tampered'))).rejects.toThrow(/Corrupt blob/u);
  });
});
