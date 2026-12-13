import type { ActionFrame, PlayerSettings, SaveData } from '@ogm/contracts';

import type { ShimHostV1 } from '../../../sdk/src/shim-core/contract.js';
import { createHostInput } from '../../../sdk/src/shim-mgba/host-input.js';
import { createPlaybackGate } from '../../../sdk/src/shim-mgba/playback-gate.js';
import { createSramStore } from '../../../sdk/src/shim-mgba/sram.js';
import { createVolumeGate } from '../../../sdk/src/shim-mgba/volume-gate.js';
import type { ShimObservation, ShimSaveSample } from '../../src/shims/conformance.js';

export type Flavor = 'mgba' | 'independent';

export type Fault =
  | 'early-completion'
  | 'double-input'
  | 'native-pause'
  | 'running-clock'
  | 'running-audio'
  | 'catch-up'
  | 'wrong-volume'
  | 'wrong-mute'
  | 'bad-save'
  | 'late-restore'
  | 'late-engine-read'
  | 'bad-pin'
  | 'leak';

export const sample: ShimSaveSample = { format: 1, bytes: [19, 128, 27], slot: 'slot-2' };
export const loadReport = { ms: 0, fetchedBytes: 0, cachedBytes: 0, fetchedFiles: 0, cachedFiles: 0, persisted: null };

export type Save = SaveData<readonly number[]>;
type Settings = Pick<PlayerSettings, 'volume' | 'mute'>;
type GameObservation = Omit<ShimObservation, 'bridgeReady' | 'startupHold' | 'progress' | 'completions' | 'hostPauses'>;

interface Engine {
  input(frame: ActionFrame): void;
  neutral(): void;
  menuResume(): void;
  pause(paused: boolean): void;
  settings(settings: Settings): void;
  restore(bytes: readonly number[]): void;
  read(): readonly number[];
  capture(): readonly number[];
  start(): void;
}

function mgba(
  inputEdge: (held: boolean) => void,
  requestPause: () => void,
  gain: (level: number) => void,
  playing: (play: boolean) => void,
): Engine {
  let file: Uint8Array = new Uint8Array();
  const sram = createSramStore();
  sram.attach({
    write: (bytes) => {
      file = new Uint8Array(bytes);
    },
    flush: () => file.slice(),
    reload: () => undefined,
  });
  const input = createHostInput((_player, button, value) => {
    if (button === 8) inputEdge(value === 1);
  }, requestPause);
  const volume = createVolumeGate(() => ({ setVolume: gain }));
  const playback = createPlaybackGate(() => ({ pause: () => playing(false), play: () => playing(true) }));
  return {
    input: input.accept,
    neutral: input.pause,
    menuResume: input.menuResume,
    pause: playback.setPaused,
    settings: volume.setSettings,
    restore: (bytes) => sram.replace(Uint8Array.from(bytes)),
    read: () => Array.from(file),
    capture: () => Array.from(sram.snapshot() ?? []),
    start() {
      sram.started();
      volume.started();
      playback.firstFrame();
    },
  };
}

function independent(
  inputEdge: (held: boolean) => void,
  requestPause: () => void,
  gain: (level: number) => void,
  playing: (play: boolean) => void,
): Engine {
  let saved: readonly number[] = [];
  let actionHeld = false;
  let startHeld = false;
  function setAction(held: boolean) {
    if (actionHeld === held) return;
    actionHeld = held;
    inputEdge(held);
  }
  return {
    input(frame) {
      if (frame.playerIndex !== 0) return;
      if (frame.cancelPending) {
        setAction(false);
        return;
      }
      setAction(frame.actions.a === true);
      if (frame.actions.start === true && !startHeld) requestPause();
      startHeld = frame.actions.start === true;
    },
    neutral: () => setAction(false),
    menuResume: () => undefined,
    pause: (paused) => playing(!paused),
    settings: ({ volume, mute }) => gain(mute ? 0 : volume),
    restore: (bytes) => {
      saved = bytes.slice();
    },
    read: () => saved.slice(),
    capture: () => saved.slice(),
    start: () => undefined,
  };
}

export function fixtureGame(
  flavor: Flavor,
  requestPause: () => void,
  render: () => void,
  writeGain: (gain: number) => void = () => undefined,
  fault?: Fault,
) {
  const order: GameObservation['order'][number][] = [];
  const stats: GameObservation = {
    order,
    renderedFrames: 0,
    inputDowns: 0,
    inputUps: 0,
    nativeInputs: 0,
    held: false,
    nativePauses: 0,
    gameTicks: 0,
    audioTicks: 0,
    gain: 0,
    registrations: 0,
  };
  let started = false;
  let disposed = false;
  let paused = true;
  let enginePlaying = false;
  let gain = 0;
  let settings: Settings = { volume: 1, mute: false };
  let shim: ShimHostV1<readonly number[]> | undefined;
  let deferredSave: Save | undefined;
  const stops: (() => void)[] = [];
  const syncGain = () => {
    stats.gain = paused ? 0 : gain;
    writeGain(stats.gain);
  };
  const engine = (flavor === 'mgba' ? mgba : independent)(
    (held) => {
      stats.held = held;
      if (held) stats.inputDowns += 1;
      else stats.inputUps += 1;
    },
    () => {
      if (fault === 'native-pause') stats.nativePauses += 1;
      requestPause();
    },
    (level) => {
      gain = level;
      syncGain();
    },
    (play) => {
      enginePlaying = play;
    },
  );

  function onInput(frame: ActionFrame) {
    const before = stats.inputDowns;
    engine.input(frame);
    if (fault === 'double-input' && before !== stats.inputDowns) {
      stats.inputDowns += 1;
      stats.nativeInputs += 1;
    }
  }

  function setSettings(next: Settings) {
    settings = next;
    engine.settings({
      volume: fault === 'wrong-volume' ? 1 : settings.volume,
      mute: fault !== 'wrong-mute' && settings.mute,
    });
  }

  function setPaused(value: boolean) {
    if (paused === value) return;
    paused = value;
    if (paused) engine.neutral();
    if (started) engine.pause(paused);
    if (!paused && started && fault === 'catch-up') stats.gameTicks += 60;
    syncGain();
  }

  function restore(save: Save) {
    if (
      save.saveSchemaVersion !== sample.format ||
      !Array.isArray(save.data) ||
      save.data.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255)
    ) {
      throw new Error('Unsupported synthetic save');
    }
    if (fault === 'late-restore' && !started) {
      deferredSave = save;
      return;
    }
    engine.restore(save.data);
    order.push('restore');
  }

  let readAtStart: readonly number[] = [];
  function readSavedState() {
    readAtStart = engine.read();
    order.push('engine-read');
  }

  function capture(): Save {
    const bytes = engine.capture();
    return {
      saveSchemaVersion: sample.format,
      data: fault === 'bad-save' ? [0] : bytes,
    };
  }

  function drawn() {
    order.push('complete');
    shim?.ready();
  }

  function advance(opportunities: number, immediateMarker = true) {
    for (let index = 0; index < opportunities && !disposed; index++) {
      if (paused) {
        if (fault === 'running-clock') stats.gameTicks += 1;
        if (fault === 'running-audio') stats.audioTicks += 1;
        continue;
      }
      if (!started) {
        if (fault !== 'late-engine-read') readSavedState();
        engine.start();
        started = true;
        if (deferredSave) restore(deferredSave);
        engine.pause(false);
      }
      if (!enginePlaying) continue;
      stats.gameTicks += 1;
      stats.audioTicks += 1;
      render();
      stats.renderedFrames += 1;
      if (stats.renderedFrames === 1) {
        order.push('render');
        if (fault === 'late-engine-read') readSavedState();
        if (immediateMarker) drawn();
      }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    setPaused(true);
    if (fault !== 'leak') for (const stop of stops.splice(0)) stop();
  }

  function register(stop: () => void) {
    stats.registrations += 1;
    stops.push(() => {
      stats.registrations -= 1;
      stop();
    });
  }

  return {
    connect(host: ShimHostV1<readonly number[]>) {
      shim = host;
      register(host.onInput(onInput));
      register(host.settings.onChange(setSettings));
      host.loadProgress({ phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 });
      if (fault === 'early-completion') drawn();
    },
    register,
    observe: () => ({ ...stats, order: [...order] }),
    readAtStart: () => readAtStart,
    drawn,
    advance,
    restore,
    capture,
    setPaused,
    dispose,
    neutral: engine.neutral,
    menuResume: engine.menuResume,
  };
}
