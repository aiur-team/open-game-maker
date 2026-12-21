import type { GameManifest, HostApi, TextEntryOptions } from '@ogm/contracts';

import { bootExternalGame, type ExternalGameOptions } from '../../external/boot.js';
import { connectExternalPointer, createDomPointerSink } from '../../external/pointer.js';
import { createDomTouchSink } from '../../external/touch.js';
import { emscriptenAdapter, createEmscriptenGameAdapter } from '../index.js';
import type { EmscriptenPrebuiltConfigV1 } from '../config.js';
import { bootEmscripten } from '../runtime.js';
import { lovePointerMarker } from './config.js';
import { listenLoveRequests } from './messages.js';

/** Boot a staged LÖVE game with the shared external lifecycle and pointer transport. */
export async function bootLoveGame(options: {
  config: EmscriptenPrebuiltConfigV1;
  manifest: GameManifest;
  build: ExternalGameOptions['build'];
  hostOrigin?: string;
  textInput?: TextEntryOptions;
}) {
  const { config } = options;
  const canvas = document.getElementById(config.canvasId);
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error(`Missing LÖVE canvas: ${config.canvasId}`);
  const manifest = emscriptenAdapter.configureManifest(options.manifest, config);
  const sets = manifest.inputs.controls ?? {};
  let pointer = sets.gameplay;
  const hasPointer = Object.values(sets).some((set) => set.pointer);
  const hasTouch = Object.values(sets).some((set) => set.touchEvents);
  let externalHost: HostApi['external'];
  const adapter = createEmscriptenGameAdapter(config, manifest, (raw, host, bootOptions) =>
    bootEmscripten(raw, host, {
      ...bootOptions,
      listenTextInput: (receive) => listenLoveRequests(window, externalHost, options.textInput, receive),
    }),
  );
  const start = adapter.start;
  const dispose = adapter.dispose;
  let stopPointer: (() => void) | undefined;
  let stopControls: (() => void) | undefined;
  let disposed = false;
  const previousMarker = canvas.getAttribute(lovePointerMarker);
  if (hasPointer) canvas.setAttribute(lovePointerMarker, '');
  adapter.start = (context) => {
    const original = context.host.controls?.set;
    if (original && context.host.controls) {
      const controls = context.host.controls;
      const set: typeof original = (value) => {
        original(value);
        pointer = sets[value.layout];
      };
      controls.set = set;
      stopControls = () => {
        if (controls.set === set) controls.set = original;
      };
    }
    externalHost = context.host.external;
    return start(context);
  };
  adapter.dispose = () => {
    if (disposed) return;
    disposed = true;
    try {
      stopPointer?.();
    } finally {
      try {
        dispose();
      } finally {
        externalHost = undefined;
        stopControls?.();
        if (previousMarker === null) canvas.removeAttribute(lovePointerMarker);
        else canvas.setAttribute(lovePointerMarker, previousMarker);
      }
    }
  };
  let runtime: Awaited<ReturnType<typeof bootExternalGame>> | undefined;
  try {
    runtime = await bootExternalGame({
      manifest,
      adapter,
      build: options.build,
      ...(options.hostOrigin ? { hostOrigin: options.hostOrigin } : {}),
    });
    if (disposed) throw new Error('LÖVE game stopped during startup');
    if (hasPointer) {
      stopPointer = connectExternalPointer(runtime, {
        controls: () => pointer?.pointer,
        disableNativeReaders: () => () => {},
        receive: createDomPointerSink(canvas, 'mouse'),
        ...(hasTouch ? { receiveTouch: createDomTouchSink(canvas) } : {}),
      });
    }
    return runtime;
  } catch (error) {
    try {
      if (runtime) runtime.dispose();
      else adapter.dispose();
    } catch {
      // Preserve the startup error after attempting cleanup.
    }
    throw error;
  }
}
