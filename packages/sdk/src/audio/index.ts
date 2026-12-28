import type { Rng } from '../core/rng.js';
import { createAudioGraph, type AudioBuses, type BusName, type MusicBusControls } from './context.js';
import { MusicPlayer, type MusicOptions, type MusicStem } from './music.js';
import { createNativeAudio, type OgmAudioNative } from './native.js';
import { CueRenderer, type CueMetrics, type RenderOptions } from './render.js';
import { AudioRelay, type AudioBridge } from './relay.js';
import { SampleBank, SamplePlayer, type AudioHandle, type AudioLoader, type PlayOptions } from './samples.js';
import { SongPlayer, type SongHandle, type SongOptions, type ToneLoader } from './song.js';
import { trailerCapture, trailerTime } from './trailer.js';
import { captureMusicBus } from './trailer-bus.js';
import { attachSpokenTextRuntime } from './spoken-text.js';
import { AudioUnlock, type AudioStatus } from './unlock.js';
import { generateZzfx, ZzfxPlayer, type ZzfxOptions } from './zzfx.js';
import { songSchema } from './song.schema.js';

export {
  createImportedAudio,
  type ImportedAudio,
  type ImportedAudioBackend,
  type ImportedAudioOptions,
  type ImportedPcmProducer,
} from '../external/audio.js';
export { songSchema, type Song } from './song.schema.js';
export { SpokenText, type SpokenTextEntry, type SpokenTextHandle, type SpokenTextOptions } from './spoken-text.js';
export { groupSentences, splitSentences, type AlignmentSegment, type TimedSentence } from './sentences.js';
export type {
  AudioBridge,
  AudioBuses,
  AudioHandle,
  AudioLoader,
  AudioStatus,
  BusName,
  CueMetrics,
  MusicOptions,
  MusicBusControls,
  MusicStem,
  PlayOptions,
  RenderOptions,
  SongHandle,
  SongOptions,
  ZzfxOptions,
};

export interface AudioSettings {
  mute: boolean;
  volume: number;
  musicVolume?: number;
}

export interface CreateAudioOptions {
  rng: Pick<Rng, 'next'> | (() => number);
  bridge?: AudioBridge;
  loader?: AudioLoader;
  settings?: AudioSettings;
  resolveUrl?: (id: string) => string;
  fetch?: typeof globalThis.fetch;
  logger?: Pick<Console, 'warn'>;
  win?: Window;
  AudioContextCtor?: typeof AudioContext;
  OfflineAudioContextCtor?: typeof OfflineAudioContext;
  loadTone?: ToneLoader;
}

export interface GmAudio {
  readonly context: AudioContext;
  readonly buses: AudioBuses;
  readonly musicBus: MusicBusControls;
  unlock(): Promise<void>;
  status(): AudioStatus;
  onStatus(callback: (status: AudioStatus) => void): () => void;
  play(id: string, options?: PlayOptions): AudioHandle | null;
  preload(ids: string[]): Promise<void>;
  playOneOf(ids: string[], options?: PlayOptions): AudioHandle | null;
  music(id: string | null, options?: MusicOptions): void;
  musicStems(stems: MusicStem[], options?: MusicOptions): void;
  zzfx(params: number[], options?: ZzfxOptions): void;
  song(json: unknown, options?: SongOptions): Promise<SongHandle>;
  stop(): void;
  applySettings(settings: AudioSettings): void;
  renderCue(id: string, options?: RenderOptions): Promise<CueMetrics>;
  relay(enabled: boolean): void;
  dispose(): void;
}

type OfflineAudioWindow = Window & {
  OfflineAudioContext?: typeof OfflineAudioContext;
  webkitOfflineAudioContext?: typeof OfflineAudioContext;
};

export function createAudio(options: CreateAudioOptions): GmAudio {
  const native = (globalThis as { ogm?: { audio?: OgmAudioNative } }).ogm?.audio;
  if (native) return createNativeAudio(options, native);
  const win = options.win ?? globalThis.window;
  if (!win) throw new Error('createAudio requires a browser Window');
  const graph = createAudioGraph(win, options.AudioContextCtor);
  const rng = options.rng;
  const random = typeof rng === 'function' ? rng : () => rng.next();
  // Mini frames guard fetch. Synthesized audio and supplied loaders do not need it.
  const fetcher: typeof globalThis.fetch =
    options.fetch ??
    ((...args) => {
      const fetchSample = win.fetch?.bind(win) ?? globalThis.fetch;
      if (!fetchSample) throw new Error('createAudio requires fetch when no audio loader is supplied');
      return fetchSample(...args);
    });

  let settings = normalizeSettings(options.settings ?? { mute: false, volume: 1 });
  graph.master.gain.value = settings.mute ? 0 : 1;
  graph.musicVolume.gain.value = settings.musicVolume ?? 1;
  graph.soundVolume.gain.value = settings.volume;

  const capture = trailerCapture(win);
  if (capture) capture.sdk = true;
  const exposedBuses = capture
    ? { ...graph.buses, music: captureMusicBus(graph.buses.music, graph.context, win, capture) }
    : graph.buses;
  const musicBus = capture
    ? {
        lowPass(frequencyHz: number, timeConstant?: number) {
          capture.events.push({
            type: 'music-filter',
            timeMs: trailerTime(win, capture),
            frequency: frequencyHz,
            timeConstant: timeConstant ?? 0.04,
          });
          graph.musicControls.lowPass(frequencyHz, timeConstant);
        },
        duck(amount: number, timeConstant?: number) {
          capture.events.push({
            type: 'music-duck',
            timeMs: trailerTime(win, capture),
            amount,
            timeConstant: timeConstant ?? 0.08,
          });
          graph.musicControls.duck(amount, timeConstant);
        },
        unduck(timeConstant?: number) {
          capture.events.push({
            type: 'music-duck',
            timeMs: trailerTime(win, capture),
            amount: 1,
            timeConstant: timeConstant ?? 0.25,
          });
          graph.musicControls.unduck(timeConstant);
        },
      }
    : graph.musicControls;
  let captureMusic: string | null = null;
  let nextCaptureId = 0;
  let nextMusicGroupId = 0;
  const capturedSynths = new Map<string, number[]>();
  const relay = new AudioRelay(options.bridge);
  const resolveUrl = options.resolveUrl ?? ((id: string) => id);
  const bank = new SampleBank({
    context: graph.context,
    loader: options.loader,
    fetch: fetcher,
    resolveUrl,
    logger: options.logger ?? console,
  });
  const samples = new SamplePlayer(graph.context, graph.buses, bank, random);
  const lastOneOf = new Map<string, string>();
  const music = new MusicPlayer(graph.context, graph.buses.music, bank);
  const effects = new ZzfxPlayer(graph.context, graph.buses, random);
  const songs = new SongPlayer(
    graph.context,
    graph.buses.music,
    options.loadTone ?? (() => import('tone')),
    resolveUrl,
  );
  const audioWindow = win as OfflineAudioWindow;
  const OfflineContext =
    options.OfflineAudioContextCtor ?? audioWindow.OfflineAudioContext ?? audioWindow.webkitOfflineAudioContext;
  const renderer = OfflineContext ? new CueRenderer(bank, OfflineContext) : null;
  const unlock = new AudioUnlock({
    context: graph.context,
    win,
    isMuted: () => settings.mute,
    onRunning: () => {
      if (!relay.enabled) music.replay();
    },
  });
  let disposed = false;
  let detachSpokenText = () => {};

  const stopLocal = () => {
    samples.stopAll();
    music.stop();
    effects.stopAll();
    songs.stop();
  };
  const applyMaster = () => {
    const gain = relay.enabled || settings.mute ? 0 : 1;
    graph.master.gain.setTargetAtTime(gain, graph.context.currentTime, 0.05);
  };
  const play = (id: string, playOptions: PlayOptions = {}): AudioHandle | null => {
    const { vol = 1, rate = 1 } = playOptions;
    if (capture) {
      const bus = playOptions.bus ?? 'sfx';
      const pitch = playOptions.pitch ?? 0.06;
      const actualRate = rate * (1 + (random() * 2 - 1) * pitch);
      const captureId = ++nextCaptureId;
      capture.events.push({
        type: 'sample',
        timeMs:
          trailerTime(win, capture) +
          Math.max(0, ((playOptions.at ?? graph.context.currentTime) - graph.context.currentTime) * 1000),
        id,
        url: options.loader?.resolve?.(id).url ?? resolveUrl(id),
        gain: settings.mute
          ? 0
          : vol * (bus === 'music' ? (settings.musicVolume ?? 1) : settings.volume) * graph.buses[bus].gain.value,
        rate: actualRate,
        ...(bus === 'music' ? { musicBus: true } : {}),
        captureId,
      });
      let stopped = false;
      return {
        stop() {
          if (stopped) return;
          stopped = true;
          capture.events.push({ type: 'sample-stop', timeMs: trailerTime(win, capture), captureId });
        },
      };
    }
    if (relay.play(id, vol, rate)) return { stop() {} };
    return samples.play(id, playOptions);
  };

  const audio: GmAudio = {
    context: graph.context,
    buses: exposedBuses,
    musicBus,
    unlock: unlock.unlock,
    status: () => (capture ? (settings.mute ? 'off' : 'on') : unlock.status()),
    onStatus: (callback) => unlock.onStatus(callback),
    play,
    preload: async (ids) => {
      await Promise.all([...new Set(ids)].map((id) => bank.loadMusic(id)));
    },
    playOneOf: (ids, playOptions = {}) => {
      const choices = [...new Set(ids)];
      if (choices.length === 0) return null;
      const key = choices.join('\0');
      const previous = lastOneOf.get(key);
      let index = Math.min(choices.length - 1, Math.floor(random() * choices.length));
      if (choices.length > 1 && choices[index] === previous) index = (index + 1) % choices.length;
      const id = choices[index]!;
      lastOneOf.set(key, id);
      return play(id, playOptions);
    },
    music: (id, musicOptions = {}) => {
      if (capture) {
        if (id === captureMusic) return;
        captureMusic = id;
        const fade = musicOptions.fade ?? 1.2;
        if (id === null) capture.events.push({ type: 'music-stop', timeMs: trailerTime(win, capture), fade });
        else
          capture.events.push({
            type: 'music',
            timeMs: trailerTime(win, capture),
            id,
            url: options.loader?.resolve?.(id).url ?? resolveUrl(id),
            gain: settings.mute ? 0 : (musicOptions.vol ?? 1) * (settings.musicVolume ?? 1),
            fade,
          });
        if (id && musicOptions.loop) {
          const event = capture.events.at(-1);
          if (event?.type === 'music') event.loop = musicOptions.loop;
        }
        return;
      }
      if (!relay.music(id, musicOptions.vol ?? 1)) music.play(id, musicOptions);
    },
    musicStems: (stems, musicOptions = {}) => {
      if (!capture) {
        if (relay.enabled) {
          const first = stems[0];
          relay.music(
            first?.id ?? null,
            first ? (musicOptions.vol ?? 1) * (first.gain ?? 1) * (settings.musicVolume ?? 1) : 0,
          );
          return;
        }
        music.playStems(stems, musicOptions);
        return;
      }
      const key = JSON.stringify({ stems, vol: musicOptions.vol, loop: musicOptions.loop });
      if (key === captureMusic) return;
      captureMusic = key;
      const fade = musicOptions.fade ?? 1.2;
      if (stems.length === 0) {
        capture.events.push({ type: 'music-stop', timeMs: trailerTime(win, capture), fade });
        return;
      }
      const group = `music-${++nextMusicGroupId}`;
      for (const stem of stems)
        capture.events.push({
          type: 'music',
          timeMs: trailerTime(win, capture),
          id: stem.id,
          url: options.loader?.resolve?.(stem.id).url ?? resolveUrl(stem.id),
          gain: settings.mute ? 0 : (musicOptions.vol ?? 1) * (stem.gain ?? 1) * (settings.musicVolume ?? 1),
          fade,
          group,
          ...(musicOptions.loop ? { loop: musicOptions.loop } : {}),
        });
    },
    zzfx: (params, effectOptions) => {
      if (capture) {
        const key = JSON.stringify(params);
        let samples = capturedSynths.get(key);
        if (!samples) {
          samples = Array.from(generateZzfx(params, random));
          capturedSynths.set(key, samples);
        }
        const bus = effectOptions?.bus ?? 'sfx';
        if (bus === 'music') capture.unsupported.push('synth on music bus');
        capture.events.push({
          type: 'synth',
          timeMs: trailerTime(win, capture),
          samples,
          ...(bus === 'music' ? { musicBus: true } : {}),
          gain: settings.mute
            ? 0
            : (effectOptions?.vol ?? 1) *
              (bus === 'music' ? (settings.musicVolume ?? 1) : settings.volume) *
              graph.buses[bus].gain.value,
        });
      } else if (!relay.enabled) effects.play(params, effectOptions);
    },
    song: async (json, songOptions) => {
      const parsed = songSchema.parse(json);
      if (capture) {
        if (parsed.tracks.some((track) => track.instrument !== 'sampler')) {
          capture.unsupported.push('song contains a synthesized instrument');
          return { stop() {} };
        }
        capture.events.push({
          type: 'song',
          timeMs: trailerTime(win, capture),
          song: {
            ...parsed,
            tracks: parsed.tracks.map((track) =>
              track.instrument === 'sampler'
                ? {
                    ...track,
                    sampler: Object.fromEntries(
                      Object.entries(track.sampler ?? {}).map(([note, id]) => [
                        note,
                        options.loader?.resolve?.(id).url ?? resolveUrl(id),
                      ]),
                    ),
                  }
                : track,
            ),
          },
          gain: settings.mute ? 0 : (settings.musicVolume ?? 1),
        });
        const stopped = { value: false };
        return {
          stop() {
            if (stopped.value) return;
            stopped.value = true;
            capture.events.push({ type: 'song-stop', timeMs: trailerTime(win, capture) });
          },
        };
      }
      return songs.play(parsed, songOptions);
    },
    stop: () => {
      if (capture) {
        capture.events.push({ type: 'audio-stop', timeMs: trailerTime(win, capture) });
        captureMusic = null;
      }
      relay.music(null, 0);
      stopLocal();
    },
    applySettings: (next) => {
      const normalized = normalizeSettings(next);
      if (
        capture &&
        capture.events.some((event) => event.type !== 'music-gain') &&
        (normalized.mute !== settings.mute ||
          normalized.volume !== settings.volume ||
          normalized.musicVolume !== settings.musicVolume)
      )
        capture.unsupported.push('audio settings change');
      settings = normalized;
      applyMaster();
      graph.musicVolume.gain.setTargetAtTime(settings.musicVolume ?? 1, graph.context.currentTime, 0.05);
      graph.soundVolume.gain.setTargetAtTime(settings.volume, graph.context.currentTime, 0.05);
      unlock.refresh();
    },
    renderCue: (id, renderOptions) => {
      if (!renderer) return Promise.reject(new Error('OfflineAudioContext is unavailable'));
      return renderer.render(id, renderOptions);
    },
    relay: (enabled) => {
      if (enabled) stopLocal();
      relay.setEnabled(enabled);
      applyMaster();
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      detachSpokenText();
      relay.music(null, 0);
      stopLocal();
      unlock.dispose();
      void graph.context.close();
    },
  };
  detachSpokenText = attachSpokenTextRuntime({
    context: graph.context,
    voice: graph.buses.voice,
    status: () => unlock.status(),
  });
  return audio;
}

function normalizeSettings(settings: AudioSettings): AudioSettings {
  return {
    mute: settings.mute,
    volume: Math.max(0, Math.min(1, settings.volume)),
    musicVolume: Math.max(0, Math.min(1, settings.musicVolume ?? settings.volume)),
  };
}
