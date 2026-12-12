import { SaveTooLarge } from '@gm/device-sync/device';
import type { GmTestHooks, SaveData } from '@ogm/contracts/game';

import { createPlayerBridge, type PlayerBridge } from './bridge.js';
import { createMiniInput } from './input.js';
import { createMiniLifecycle } from './lifecycle.js';
import { captureNative } from './native.js';
import { installRealm, type MiniRealm } from './realm.js';
import { createNativeReplay } from './replay.js';
import { openPlayerSession, type PlayerSession } from './session.js';
import { overlayCommands, pauseItems } from './ui.js';
import type { NativeIncoming } from './validate.js';

const hardware = captureNative();
const { native, clock, schedule, scheduleFrame } = hardware;
const { w, h } = native.logical;
let session: PlayerSession | undefined;
let bridge: PlayerBridge | undefined;
let realm: MiniRealm | undefined;
let manifest: Extract<NativeIncoming, { t: 'ready' }>['payload']['manifest'] | undefined;
let startupComplete = false;
let replay: ReturnType<typeof createNativeReplay> | undefined;
let replayReadyDeadline = 0;
let currentLayout = 'gameplay';
let restoreId: string | undefined;
let restoreDeadline = 0;
let protectSave = false;
let starting = true;
let painted = false;
let selected = 0;
let pauseHint = false;
let notice: string | undefined;
let noticeUntil = 0;
let running = true;
let statisticsWritten = false;
let lastFrame = clock();
let activeMs = 0;
let sampleTicks = 0;
let windowMs = 0;
let windowTicks = 0;
let fpsMin1s = Infinity;

function paint() {
  const mode = lifecycle.mode();
  const surface = starting && mode === 'playing' ? 'loading' : mode;
  const confirm = session?.settings.confirmButton === 'south' ? 'south' : 'east';
  native.core?.paintOverlay(
    overlayCommands(w, h, { surface, selected, notice, started: !!manifest, confirm, pauseHint }),
  );
}

function showNotice(message: string) {
  notice = message;
  noticeUntil = clock() + 2_000;
  paint();
}

function recordFault(error: unknown) {
  const fault = error instanceof Error ? error : new Error(String(error));
  console.error(fault.message);
  try {
    session?.logFault(fault);
  } catch {
    console.error('Mini Player could not write its fault log');
  }
}

function crash(error: unknown) {
  if (lifecycle.mode() === 'crashed') return;
  recordFault(error);
  lifecycle.crash();
}

function saveError(error: unknown) {
  showNotice(error instanceof SaveTooLarge ? `Save too large (${Math.ceil(error.bytes / 1024)} KB)` : 'Could not save');
  recordFault(error);
}

function finish() {
  if (statisticsWritten || !session) return;
  try {
    const fpsAvg = Math.round((sampleTicks * 1000) / Math.max(1, activeMs));
    session.finish({
      ticks: sampleTicks,
      fpsAvg,
      fpsMin1s: Number.isFinite(fpsMin1s) ? fpsMin1s : fpsAvg,
      peakHeapBytes: native.core?.peakHeapBytes() ?? 0,
    });
    statisticsWritten = true;
  } catch {
    console.error('Mini Player could not write session statistics');
  }
}

function exit() {
  if (!running) return;
  running = false;
  finish();
  bridge?.send('lifecycle.dispose', {});
  native.sys.exit(0);
}

const input = createMiniInput({
  read: () => native.input.drain(),
  setPadMask: (mask) => native.input.setPadMask(mask),
  getPads: hardware.gamepads,
  now: clock,
  frame: (frame) => bridge?.send('input.frame', frame),
  system(button) {
    if (button === 'power') {
      if (lifecycle.mode() === 'sleeping') lifecycle.wake();
      else lifecycle.flush('power');
    } else if (button === 'pause') pausePlay();
    else bridge?.send('navigation.back', {});
  },
  menu(button) {
    const mode = lifecycle.mode();
    if (mode === 'crashed' && (button === 'confirm' || button === 'back')) return exit();
    if (mode !== 'paused') return;
    if (button === 'back') return lifecycle.resume();
    if (button === 'confirm') {
      if (selected === 0) lifecycle.resume();
      else if (selected === 1) restart();
      else lifecycle.flush('quit');
      return;
    }
    selected = (selected + (button === 'down' ? 1 : pauseItems.length - 1)) % pauseItems.length;
    paint();
  },
});

function pausePlay() {
  selected = 0;
  lifecycle.pause();
}

const lifecycle = createMiniLifecycle({
  now: clock,
  send: (type) => (type === 'lifecycle.resume' && !startupComplete ? undefined : bridge?.send(type, {})),
  freeze(frozen) {
    realm?.tasks.setPaused(frozen);
    realm?.setHidden(lifecycle.mode() === 'sleeping');
    input.setMenu(frozen);
  },
  setTargetFps: (fps) => native.core?.setTargetFps(fps),
  render: paint,
  exit,
  log: (message) => console.info(message),
  saveError,
});

function bindControls() {
  if (!manifest) return;
  if (currentLayout === 'none') input.bind({});
  else input.bind(manifest.inputs.actions, manifest.inputs.controls?.[currentLayout], session?.bindings);
}

function completeReady(): void {
  restoreId = undefined;
  startupComplete = true;
  if (lifecycle.mode() === 'playing') bridge?.send('lifecycle.resume', {});
  if (!replay) input.setReady(true);
}

function message(envelope: NativeIncoming): void {
  if (!session || !bridge || lifecycle.mode() === 'crashed') return;
  switch (envelope.t) {
    case 'ready': {
      if (manifest) break;
      manifest = envelope.payload.manifest;
      bindControls();
      const safe = { top: 0, right: 0, bottom: 0, left: 0 };
      bridge.send('viewport', {
        w,
        h,
        dpr: 1,
        orientation: w >= h ? 'landscape' : 'portrait',
        safe,
        controlsInset: safe,
      });
      bridge.send('settings', session.settings);
      const snapshot = manifest.saves ? session.restore() : null;
      if (snapshot) {
        restoreId = bridge.send('save.restore', snapshot);
        restoreDeadline = clock() + 5_000;
      } else completeReady();
      break;
    }
    case 'save.restored':
      if (restoreId && envelope.replyTo === restoreId) completeReady();
      break;
    case 'save.write': {
      if (!manifest?.saves || restoreId || protectSave) break;
      const save = envelope.payload as SaveData<unknown> & { reason?: unknown };
      const active = session;
      try {
        lifecycle.capture(() => active.save(save), save.reason === 'hidden');
      } catch (error) {
        saveError(error);
      }
      break;
    }
    case 'lifecycle.suspend.ack':
      lifecycle.acknowledge(envelope.replyTo);
      break;
    case 'host.controls':
      if (currentLayout !== envelope.payload.layout) {
        currentLayout = envelope.payload.layout;
        bindControls();
      }
      break;
    case 'host.back':
      input.setBack(envelope.payload.enabled);
      break;
    case 'host.pause':
      pausePlay();
      break;
    case 'host.pause.visible':
      pauseHint = envelope.payload.visible;
      paint();
      break;
    case 'host.root':
      restart();
      break;
    case 'load.frame':
    case 'load.done':
      starting = false;
      paint();
      break;
    case 'fault':
      if (envelope.payload.kind === 'error' || envelope.payload.kind === 'rejection')
        crash(Object.assign(new Error(envelope.payload.message), { stack: envelope.payload.stack }));
      else recordFault(new Error(envelope.payload.message));
      break;
    case 'error':
      if (restoreId && envelope.replyTo === restoreId) failedRestore();
      break;
    case 'event':
      if (envelope.payload.kind === 'achievement') console.info('Mini achievement');
      break;
    case 'net.room.join':
      bridge.send('net.room.result', { requestId: envelope.payload.requestId, ok: false, error: 'offline' });
      break;
    case 'score.submit':
    case 'score.query':
      try {
        const result =
          envelope.t === 'score.submit' ? session.submit(envelope.payload) : session.query(envelope.payload);
        bridge.send('score.result', result);
      } catch (error) {
        bridge.send('score.result', {
          requestId: envelope.payload.requestId,
          ok: false,
          error: 'local_storage_failed',
        });
        recordFault(error);
      }
      break;
  }
}

function failedRestore() {
  protectSave = true;
  showNotice('Could not load save');
  completeReady();
}

async function evaluateGame() {
  const bundle = await hardware.fetchAsset(native.entry);
  if (!bundle.ok) throw new Error('Installed game entry could not be read');
  const source = await bundle.text();
  (0, eval)(source);
}

function restart() {
  if (!session || !realm || lifecycle.mode() === 'crashed') return;
  bridge?.send('lifecycle.dispose', {});
  startupComplete = false;
  input.setReady(false);
  realm.tasks.setPaused(true);
  schedule(
    () =>
      schedule(() => {
        bridge?.close();
        realm?.clear();
        manifest = undefined;
        currentLayout = 'gameplay';
        restoreId = undefined;
        protectSave = false;
        starting = true;
        painted = false;
        pauseHint = false;
        Reflect.deleteProperty(globalThis, '__ogmObservedFrame');
        notice = undefined;
        input.setBack(false);
        lifecycle.reset();
        void evaluateGame().catch(crash);
      }, 0),
    0,
  );
}

function frame(at: number) {
  if (!running) return;
  try {
    if (notice && at >= noticeUntil) {
      notice = undefined;
      paint();
    }
    if (restoreId && at >= restoreDeadline) failedRestore();
    if (native.tick % 30 === 0 || lifecycle.mode() === 'sleeping') lifecycle.lid(native.sys.lid());
    lifecycle.poll();
    if (replay) {
      const hooks = (globalThis as typeof globalThis & { __gm?: GmTestHooks }).__gm;
      if (hooks?.ready && manifest && lifecycle.mode() === 'playing') {
        replay.start(hooks, manifest.saveSchema ?? 1);
        replay.turn();
      }
      // Before ready, keep the game timers available for SDK mounting and asset readiness.
      else if (lifecycle.mode() === 'playing') {
        if (at >= replayReadyDeadline) throw new Error('Mini replay requires a test bundle with ready SDK hooks');
        realm?.tasks.turn(at);
      }
    } else {
      input.poll(at);
      realm?.tasks.turn(at);
    }
    if (lifecycle.mode() === 'playing' && at > lastFrame) {
      sampleTicks += 1;
      windowTicks += 1;
      const delta = at - lastFrame;
      activeMs += delta;
      windowMs += delta;
      if (windowMs >= 1000) {
        fpsMin1s = Math.min(fpsMin1s, Math.round((windowTicks * 1000) / windowMs));
        windowMs = windowTicks = 0;
      }
    }
    lastFrame = at;
  } catch (error) {
    crash(error);
  }
  scheduleFrame(frame);
}

async function boot() {
  if (native.replayRecord !== undefined) {
    replay = createNativeReplay(native.replayRecord);
    replayReadyDeadline = clock() + 5_000;
  }
  session = await openPlayerSession(hardware);
  input.setConfirm(session.settings.confirmButton);
  realm = installRealm({
    post: (data, origin) => bridge?.post(data, origin),
    onFault: crash,
    search: replay ? '?build=test&replay=1&replayMode=1' : session.build === 'test' ? '?build=test' : '',
  });
  Object.defineProperty(globalThis, '__ogmMiniWorker', { value: hardware.worker });
  Object.assign(
    globalThis,
    hardware.graphics(() => {
      if (painted) return;
      painted = true;
      Reflect.set(globalThis, '__ogmObservedFrame', true);
      globalThis.dispatchEvent(new Event('ogm-observed-frame'));
      starting = false;
      paint();
    }),
  );
  bridge = createPlayerBridge({ realm, build: session.build, now: clock, onMessage: message });
  await evaluateGame();
}

native.onUnhandledRejection?.(crash);
native.onBeforeExit?.(finish);
paint();
scheduleFrame(frame);
void boot().catch(crash);
