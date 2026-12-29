import type { NowPlaying } from '@ogm/contracts/game';

import type { GmAudio } from './index.js';

/** The place of the game that a sound plays for, so that the editor can say which row is heard. */
export type AudioSlot = {
  /** The id of the control that holds the pick. */
  control: string;
  /** The pick: the asset id as the control holds it, not the game's own name for the file. */
  pick: string;
  /** This build has no file for the pick, and plays something else for now. */
  missing?: boolean;
};

type Music = NonNullable<NowPlaying['music']>;
type Heard = { vol?: number; loop?: [number, number] };

/** The bridge takes so many messages a second, and a fight makes more sounds than that. */
const REPORT_MS = 300;
const EFFECTS_MAX = 32;

let music: Music | undefined;
/* What played since the last report. */
let effects = new Map<string, AudioSlot>();
const watchers = new Set<() => void>();
const notify = () => {
  for (const watcher of watchers) watcher();
};

/** The music that the game asked for last. Without a slot nobody can say where it belongs. */
export function playingMusic(slot?: AudioSlot, { vol, loop }: Heard = {}): void {
  const next: Music | undefined = slot && {
    ...plain(slot),
    ...(vol !== undefined && { vol }),
    ...(loop && { loop: [...loop] }),
  };
  if (JSON.stringify(next) === JSON.stringify(music)) return;
  music = next;
  notify();
}

export function playingEffect(slot?: AudioSlot): void {
  /* Nobody listens in normal play. */
  if (!slot || !watchers.size || effects.size >= EFFECTS_MAX) return;
  effects.set(JSON.stringify([slot.control, slot.pick]), slot);
  notify();
}

const plain = ({ control, pick, missing }: AudioSlot): AudioSlot => ({ control, pick, ...(missing && { missing }) });

/**
 * Tells the editor what plays, at most four times a second and only what is new. It starts with what plays already.
 * The returned function stops it.
 */
export function reportPlaying(send: (playing: NowPlaying) => void): () => void {
  let last = JSON.stringify(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const report = () => {
    const now = JSON.stringify(music ?? null);
    if (now === last && !effects.size) return;
    last = now;
    const played = [...effects.values()].map(plain);
    effects = new Map();
    send({ music: music ?? null, ...(played.length && { effects: played }) });
    timer = setTimeout(() => {
      timer = undefined;
      report();
    }, REPORT_MS);
  };
  const changed = () => {
    if (timer === undefined) report();
  };
  watchers.add(changed);
  changed();
  return () => {
    watchers.delete(changed);
    clearTimeout(timer);
    effects = new Map();
  };
}

/** The audio, telling for which place each sound plays. A slot goes no further: it is no part of what is played. */
export function withSlots(audio: GmAudio): GmAudio {
  const { play, playOneOf, music, musicStems, stop, dispose } = audio;
  return Object.assign(audio, {
    play: (id, { slot, ...options } = {}) => {
      playingEffect(slot);
      return play(id, options);
    },
    playOneOf: (ids, { slot, ...options } = {}) => {
      if (ids.length) playingEffect(slot);
      return playOneOf(ids, options);
    },
    music: (id, { slot, ...options } = {}) => {
      playingMusic(slot, options);
      music(id, options);
    },
    musicStems: (stems, { slot, ...options } = {}) => {
      playingMusic(slot, options);
      musicStems(stems, options);
    },
    stop: () => {
      playingMusic();
      stop();
    },
    dispose: () => {
      playingMusic();
      dispose();
    },
  } satisfies Partial<GmAudio>);
}

/** Starts the report once for a run: from the first time it is in edit, also while it is played from there. */
export function playingReporter(send: (type: string, payload: NowPlaying) => unknown) {
  let tells = false;
  return (runtime: { addCleanup(callback: () => void): void }): void => {
    if (tells) return;
    tells = true;
    runtime.addCleanup(reportPlaying((playing) => void send('editor.playing', playing)));
  };
}
