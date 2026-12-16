import type { GameManifest, TextEntryOptions } from '@ogm/contracts';

import { bootExternalGame, type ExternalGameOptions } from '../../external/boot.js';
import { connectExternalPointer, createDomPointerSink } from '../../external/pointer.js';
import { createDomTouchSink } from '../../external/touch.js';
import { emscriptenAdapter, createEmscriptenGameAdapter } from '../index.js';
import type { EmscriptenPrebuiltConfigV1 } from '../config.js';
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
  const pointer = manifest.inputs.controls?.gameplay;
  const adapter = createEmscriptenGameAdapter(config, manifest);
  const start = adapter.start;
  const dispose = adapter.dispose;
  let stopMessages: (() => void) | undefined;
  let stopPointer: (() => void) | undefined;
  let disposed = false;
  const previousMarker = canvas.getAttribute(lovePointerMarker);
  if (pointer?.pointer) canvas.setAttribute(lovePointerMarker, '');
  adapter.start = (context) => {
    if (context.host.external) stopMessages = listenLoveRequests(window, context.host.external, options.textInput);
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
        stopMessages?.();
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
    if (pointer?.pointer) {
      stopPointer = connectExternalPointer(runtime, {
        controls: pointer.pointer,
        disableNativeReaders: () => () => {},
        receive: createDomPointerSink(canvas, 'mouse'),
        ...(pointer.touchEvents ? { receiveTouch: createDomTouchSink(canvas) } : {}),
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
