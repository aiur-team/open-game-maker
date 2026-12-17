import type { GameManifest, GameModule, HostApi } from '@ogm/contracts/game';
import type { ActionFrame } from '@ogm/contracts/input';
import { boot } from '@gm/sdk/core';
import { connectExternalPointer, createDomPointerSink, type ExternalPointerEvent } from '@gm/sdk/input';
import { z } from 'zod';

const params = new URLSearchParams(location.search);
const pc = params.has('pc');
const controls = {
  position: 'cursor',
  primary: pc ? 'attack' : 'primary',
  secondary: pc ? 'block' : 'secondary',
  drag: 'drag',
  zoom: 'zoom',
};
const fit = params.has('fit');
const board = document.querySelector<HTMLElement>('#pointer-board')!;
if (fit) board.classList.add('fitted');

type PointerGameStats = {
  samples: ExternalPointerEvent[];
  dom: { type: string; button: number; buttons: number }[];
  nativeActions: number;
  nativePauses: number;
  pauses: number;
  pcFrames: ActionFrame[];
  pcActions: ActionFrame['actions'];
};

const stats: PointerGameStats = {
  samples: [],
  dom: [],
  nativeActions: 0,
  nativePauses: 0,
  pauses: 0,
  pcFrames: [],
  pcActions: {},
};
let host: HostApi | undefined;
let nativeRaf: number | undefined;
let nativePressed = false;
let nativeStart = false;
const nativeKey = (event: KeyboardEvent) => {
  if (event.code === 'Escape' && !event.repeat) stats.nativePauses += 1;
};
const pollNative = () => {
  const pad = navigator.getGamepads()?.[0];
  const primary = pad?.buttons[0]?.pressed ?? false;
  const start = pad?.buttons[9]?.pressed ?? false;
  if (primary && !nativePressed) stats.nativeActions += 1;
  if (start && !nativeStart) stats.nativePauses += 1;
  nativePressed = primary;
  nativeStart = start;
  nativeRaf = requestAnimationFrame(pollNative);
};

for (const type of ['mousedown', 'mousemove', 'mouseup', 'wheel'] as const) {
  board.addEventListener(type, (event) => {
    stats.dom.push({ type, button: event.button, buttons: event.buttons });
  });
}

const manifest: GameManifest = {
  id: 'pointer-fixture',
  sdk: '^1.0.0',
  title: 'Pointer Fixture',
  inputs: {
    actions: {
      cursor: 'stick',
      [controls.primary]: 'button',
      [controls.secondary]: 'button',
      drag: 'button',
      zoom: 'axis',
      ...(pc ? { move: 'stick', look: 'stick' } : {}),
    },
    controls: {
      gameplay: {
        layout: 'tap',
        kind: 'pointer',
        pointer: controls,
        buttons: [],
        ...(pc ? { pc: { walk: 'move', look: 'look' } } : {}),
      },
    },
  },
  presentation: { orientation: 'any', minLogical: { w: 800, h: 400 }, fit: fit ? 'fixed' : 'responsive' },
  view: 'topdown',
  dimension: '2d',
  capabilities: [],
  palette: { categories: [], items: [] },
  tools: [],
  gizmos: {},
  saves: false,
  overrides: { aliases: {}, retired: [] },
};

const module: GameModule<Record<string, never>, Record<string, never>> = {
  manifest,
  designSchema: z.object({}),
  controls: [],
  async mount(mounted) {
    host = mounted;
    window.addEventListener('keydown', nativeKey);
    nativeRaf = requestAnimationFrame(pollNative);
    return {
      pause() {
        stats.pauses += 1;
      },
      resume() {},
      dispose() {},
      applyDesign: () => 'live',
      serialize: () => ({ saveSchemaVersion: 1, data: {} }),
      restore() {},
      net: { spawn() {}, despawn() {}, snapshot: () => ({ tick: 0, state: {} }), applySnapshot() {}, hud: () => ({}) },
    };
  },
};

const runtime = await boot(module, {
  hostOrigin: 'http://127.0.0.1:4173',
  build: params.get('build') === 'published' ? 'published' : 'test',
});
if (pc) {
  runtime.attachInput({ mapping: { keyboard: {}, gamepad: {}, touch: 'tap', pointerLock: false } });
  runtime.onHostInputConsumed((frames) => stats.pcFrames.push(...frames));
  runtime.onStep((_dt, frames) => {
    stats.pcActions = frames[0]?.actions ?? {};
  });
}
const dom = createDomPointerSink(board, 'mouse');
connectExternalPointer(runtime, {
  controls,
  disableNativeReaders: () => {
    // The negative fixture uses the identical game and sends each pad press to a deliberately unsuppressed reader.
    if (params.has('nosuppress')) return;
    if (nativeRaf !== undefined) cancelAnimationFrame(nativeRaf);
    window.removeEventListener('keydown', nativeKey);
  },
  receive: (event) => {
    stats.samples.push(event);
    dom(event);
  },
});
Object.assign(window, {
  __pointerGame: {
    stats,
    hide: () => host?.controls?.set({ layout: 'none' }),
    show: () => host?.controls?.set({ layout: 'gameplay' }),
  },
});
window.dispatchEvent(new Event('gm-frame-ready'));
