import type { GameManifest, HostApi } from '@ogm/contracts';

import { bootExternalGame, type ExternalGameAdapter, type ExternalGameOptions } from '../../external/boot.js';
import { connectExternalPointer, createDomPointerSink } from '../../external/pointer.js';
import { createDomTouchSink } from '../../external/touch.js';
import { fitFrame } from '../../shim-core/web/fit.js';
import { typedKey } from '../../shim-core/web/text-input.js';
import { emscriptenAdapter, createEmscriptenGameAdapter } from '../index.js';
import type { EmscriptenPrebuiltConfigV1 } from '../config.js';
import { bootEmscripten } from '../runtime.js';
import { lovePointerMarker } from './config.js';
import { createLoveEditor, type LoveDesign } from './design.js';
import { trackLoveControls } from './controls.js';
import { isPress } from '../prebuilt-keys.js';
import { listenLoveRequests, type LoveTextInput } from './messages.js';
import { createLoveOnline } from './online.js';

/** The part of the frame that host positions refer to. The canvas also stays clear of a phone's safe insets. */
function hostArea({ fit, minLogical }: GameManifest['presentation']) {
  const frame = { width: innerWidth, height: innerHeight };
  const safe = { top: 0, right: 0, bottom: 0, left: 0 };
  return fitFrame(
    { w: frame.width, h: frame.height, dpr: 1, orientation: 'landscape', safe },
    false,
    fit === 'fixed' ? { width: minLogical.w, height: minLogical.h } : frame,
  );
}

/** The host's pointer and, for a set that takes them, its touches. */
function connectPointer(
  runtime: Parameters<typeof connectExternalPointer>[0],
  canvas: HTMLCanvasElement,
  presentation: GameManifest['presentation'],
  controls: Parameters<typeof connectExternalPointer>[1]['controls'],
  hasTouch: boolean,
) {
  const area = () => hostArea(presentation);
  return connectExternalPointer(runtime, {
    controls,
    disableNativeReaders: () => () => {},
    receive: createDomPointerSink(canvas, 'mouse', area),
    ...(hasTouch ? { receiveTouch: createDomTouchSink(canvas, area) } : {}),
  });
}

/** What the game's own requests reach while it runs, and whether it is taking text. */
type LoveHostLink = {
  external?: HostApi['external'];
  controls?: HostApi['controls'];
  typing: boolean;
  online: ReturnType<typeof createLoveOnline> | undefined;
};

function listenRequests(
  link: LoveHostLink,
  sets: object,
  textInput: LoveTextInput | undefined,
  receive: NonNullable<Parameters<typeof listenLoveRequests>[3]>,
) {
  return listenLoveRequests(
    window,
    link.external,
    textInput,
    (request) => {
      link.typing = request.enabled;
      receive(request);
    },
    (name) => {
      if (name === 'none' || Object.hasOwn(sets, name)) link.controls?.set({ layout: name });
    },
    (request) => link.online?.request(request),
  );
}

type LoveRuntime = Awaited<ReturnType<typeof bootExternalGame>>;

/** The room's messages, once the game runs. */
function connectRoom(runtime: () => Pick<LoveRuntime, 'send' | 'net' | 'host'> | undefined) {
  return createLoveOnline(
    (type, payload) => (runtime()?.send as ((type: string, payload: unknown) => void) | undefined)?.(type, payload),
    () =>
      void runtime()
        ?.net.leaveRoom()
        .catch(() => undefined),
    () => runtime()?.host.requestPause?.('more'),
  );
}

/** Boot a staged LÖVE game with the shared external lifecycle and pointer transport. */
export async function bootLoveGame<D = never>(options: {
  config: EmscriptenPrebuiltConfigV1;
  manifest: GameManifest;
  build: ExternalGameOptions['build'];
  hostOrigin?: string;
  textInput?: LoveTextInput;
  /** The controls and editor buttons that reach the game through `love.ogm`. */
  design?: LoveDesign<D>;
}) {
  const { config } = options;
  const canvas = document.getElementById(config.canvasId);
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error(`Missing LÖVE canvas: ${config.canvasId}`);
  const manifest = emscriptenAdapter.configureManifest(options.manifest, config);
  const sets = manifest.inputs.controls ?? {};
  /* The canvas leaves mouse and touches to the host only while the set on screen has a pointer (#3708). */
  const loveControls = trackLoveControls(sets, () => markPointer());
  const markPointer = () => void canvas.toggleAttribute(lovePointerMarker, loveControls.pointer() !== undefined);
  const hasPointer = Object.values(sets).some((set) => set.pointer);
  const hasTouch = Object.values(sets).some((set) => set.touchEvents);
  const link: LoveHostLink = { typing: false, online: manifest.net && connectRoom(() => runtime) };
  let entryHost: (() => HostApi['textEntry']) | undefined;
  let usesPad = false;
  const design = options.design && createLoveEditor(manifest, options.design);
  const adapter = createEmscriptenGameAdapter(config, manifest, (raw, host, bootOptions) =>
    bootEmscripten(raw, host, {
      ...bootOptions,
      listenTextInput: (receive) => listenRequests(link, sets, options.textInput, receive),
      onTextInputActive: loveControls.setTextInputActive,
      hostTextEntry: () => entryHost?.(),
      usesPad: () => usesPad,
      onModuleReady: (module) => [design, link.online].forEach((part) => part?.ready(module)),
    }),
  );
  const hosted = Object.assign(adapter as ExternalGameAdapter<D>, { carriesMatch: !!link.online });
  if (design) hosted.editor = design.editor;
  adapter.input.types = (event) => link.typing && typedKey(event) !== undefined;
  const start = adapter.start;
  const dispose = adapter.dispose;
  let stopPointer: (() => void) | undefined;
  let stopControls: (() => void) | undefined;
  let disposed = false;
  const previousMarker = canvas.getAttribute(lovePointerMarker);
  markPointer();
  adapter.start = (context) => {
    if (context.host.controls) stopControls = loveControls.attach(context.host.controls);
    link.external = context.host.external;
    link.controls = context.host.controls;
    entryHost = () => context.host.textEntry;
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
        link.external = undefined;
        link.controls = undefined;
        entryHost = undefined;
        try {
          stopControls?.();
        } finally {
          if (previousMarker === null) canvas.removeAttribute(lovePointerMarker);
          else canvas.setAttribute(lovePointerMarker, previousMarker);
        }
      }
    }
  };
  let runtime: LoveRuntime | undefined;
  try {
    runtime = await bootExternalGame({
      manifest,
      adapter: hosted,
      build: options.build,
      ...(options.hostOrigin ? { hostOrigin: options.hostOrigin } : {}),
    });
    if (disposed) throw new Error('LÖVE game stopped during startup');
    if (link.online) runtime.onNet(link.online.handle);
    // The engine gets each action alone. Only the frames still say what the player pressed it with.
    runtime.onStep((_dt, frames) => {
      for (const { actions, source } of frames)
        if (Object.values(actions).some(isPress)) usesPad = source === 'gamepad';
    });
    if (hasPointer || hasTouch)
      stopPointer = connectPointer(runtime, canvas, manifest.presentation, loveControls.pointer, hasTouch);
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
