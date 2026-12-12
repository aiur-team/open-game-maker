import type { AudioBuses } from './context.js';
import type { AudioSettings, CreateAudioOptions, GmAudio } from './index.js';
import type { MusicOptions } from './music.js';
import type { AudioHandle, PlayOptions } from './samples.js';
import { generateZzfx } from './zzfx.js';

export interface OgmAudioNative {
  readonly hz: number;
  readonly currentTime: number;
  load(id: string, path: string): Promise<void>;
  loadPcm(id: string, pcm: Float32Array, hz: number): void;
  play(id: string, options?: Omit<PlayOptions, 'pitch'>): number;
  stop(voice: number): void;
  stopAll(): void;
  music(path: string | null, options?: MusicOptions & { skipIntro?: boolean }): void;
  setGain(target: 'master' | 'sound' | 'music' | 'sfx' | 'amb' | 'voice', gain: number): void;
  duck(amount: number, timeConstant?: number): void;
  stats(): { sfxBytes: number; voices: number; streams: number; musicPlaying: boolean };
}

function isAudioBudgetError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AudioBudgetError';
}

export function createNativeAudio(options: CreateAudioOptions, native: OgmAudioNative): GmAudio {
  const { rng } = options;
  const random = typeof rng === 'function' ? rng : () => rng.next();
  const logger = options.logger ?? console;
  const resolve = (id: string) => {
    const asset = options.loader?.resolve?.(id);
    if (!asset) return options.resolveUrl?.(id) ?? id;
    if (!asset.url.startsWith('/') && !/^[a-z][a-z\d+.-]*:/i.test(asset.url)) return asset.url;
    // The mini export rewrites manifest files relative to the directory containing game.js.
    const file = asset.file;
    if (file && !file.startsWith('/') && !file.includes('..') && !/[:\\]/.test(file) && !file.includes('\0'))
      return file;
    return options.resolveUrl?.(id) ?? asset.url;
  };
  const loads = new Map<string, Promise<void>>();
  const warnedLoads = new Set<string>();
  const warnedMusic = new Set<string | null>();
  const lastOneOf = new Map<string, string>();
  const synths = new Set<string>();
  const rejectedSynths = new Map<string, { sfxBytes: number; pitchDraw: number }>();
  const introDone = new Set<string>();
  let generation = 0;
  let musicKey: string | null = null;
  let muted = false;
  let disposed = false;
  let warnedLowPass = false;

  const warnLoad = (id: string, error: unknown) => {
    if (warnedLoads.has(id)) return;
    warnedLoads.add(id);
    logger.warn('audio', id, error);
  };

  const load = (id: string) => {
    const pending = loads.get(id);
    if (pending) return pending;
    const request = Promise.resolve()
      .then(() => native.load(id, resolve(id)))
      .catch((error: unknown) => {
        loads.delete(id);
        throw error;
      });
    loads.set(id, request);
    return request;
  };

  const play = (id: string, playOptions: PlayOptions = {}): AudioHandle | null => {
    if (disposed) return null;
    const startGeneration = generation;
    let stopped = false;
    let voice = 0;
    // Like SamplePlayer, consume the pitch draw once the sample has loaded.
    void load(id)
      .then(() => {
        if (stopped || startGeneration !== generation) return;
        const { pitch = 0.06, rate = 1, ...nativeOptions } = playOptions;
        voice = native.play(id, { ...nativeOptions, rate: rate * (1 + (random() * 2 - 1) * pitch) });
      })
      .catch((error: unknown) => warnLoad(id, error));
    return {
      stop() {
        if (stopped) return;
        stopped = true;
        if (voice) native.stop(voice);
      },
    };
  };

  const stop = () => {
    generation += 1;
    musicKey = null;
    native.stopAll();
  };

  const music = (id: string | null, musicOptions: MusicOptions = {}) => {
    if (disposed) return;
    try {
      const path = id === null ? null : resolve(id);
      const key =
        id === null
          ? JSON.stringify({ fade: musicOptions.fade ?? 1.2 })
          : JSON.stringify({ id, path, vol: musicOptions.vol, loop: musicOptions.loop });
      if (key === musicKey && (id === null || native.stats().musicPlaying)) return;
      const skipIntro = id !== null && musicOptions.loop && introDone.has(id);
      native.music(path, skipIntro ? { ...musicOptions, skipIntro: true } : musicOptions);
      if (id !== null) introDone.add(id);
      musicKey = key;
    } catch (error) {
      if (warnedMusic.has(id)) return;
      warnedMusic.add(id);
      logger.warn('audio', id, error);
    }
  };

  const status = () => (muted ? 'off' : 'on');
  const applySettings = ({ mute, volume, musicVolume }: AudioSettings) => {
    muted = mute;
    native.setGain('master', mute ? 0 : 1);
    native.setGain('sound', Math.max(0, Math.min(1, volume)));
    native.setGain('music', Math.max(0, Math.min(1, musicVolume ?? volume)));
  };
  applySettings(options.settings ?? { mute: false, volume: 1 });

  // The mini profile only exposes the audio clock and running state on this stand-in.
  const context = {
    state: 'running',
    get currentTime() {
      return native.currentTime;
    },
  } as AudioContext;

  return {
    context,
    buses: new Proxy({} as AudioBuses, {
      get() {
        throw new TypeError('mini subset: audio.buses (WebAudio graph) is not available');
      },
    }),
    musicBus: {
      lowPass() {
        if (warnedLowPass) return;
        warnedLowPass = true;
        logger.warn('ogm audio: lowPass ignored on mini');
      },
      duck: (amount, timeConstant = 0.08) => native.duck(amount, timeConstant),
      unduck: (timeConstant = 0.25) => native.duck(1, timeConstant),
    },
    unlock: () => Promise.resolve(),
    status,
    onStatus(callback) {
      callback(status());
      return () => {};
    },
    play,
    async preload(ids) {
      await Promise.all(
        ids.map((id) =>
          load(id).catch((error: unknown) => {
            if (isAudioBudgetError(error)) throw error;
            warnLoad(id, error);
          }),
        ),
      );
    },
    playOneOf(ids, playOptions) {
      const choices = [...new Set(ids)];
      if (disposed || choices.length === 0) return null;
      const key = choices.join('\0');
      const previous = lastOneOf.get(key);
      let index = Math.min(choices.length - 1, Math.floor(random() * choices.length));
      if (choices.length > 1 && choices[index] === previous) index = (index + 1) % choices.length;
      const id = choices[index]!;
      lastOneOf.set(key, id);
      return play(id, playOptions);
    },
    music,
    musicStems(stems, musicOptions = {}) {
      if (stems.length > 1) logger.warn('musicStems: only the first stem plays on mini');
      const first = stems[0];
      music(
        first?.id ?? null,
        first ? { ...musicOptions, vol: (musicOptions.vol ?? 1) * (first.gain ?? 1) } : musicOptions,
      );
    },
    zzfx(params, effectOptions = {}) {
      if (disposed) return;
      const key = `zzfx:${params.join(',')}`;
      if (!synths.has(key)) {
        const rejected = rejectedSynths.get(key);
        if (rejected && native.stats().sfxBytes >= rejected.sfxBytes) return;
        // ZzFX draws once for pitch. Reuse that draw if the mixer frees space.
        const pitchDraw = rejected?.pitchDraw ?? random();
        const pcm = generateZzfx(params, () => pitchDraw);
        try {
          native.loadPcm(key, pcm, 44_100);
        } catch (error) {
          if (!isAudioBudgetError(error)) throw error;
          rejectedSynths.set(key, { sfxBytes: native.stats().sfxBytes, pitchDraw });
          warnLoad(key, error);
          return;
        }
        rejectedSynths.delete(key);
        synths.add(key);
      }
      native.play(key, effectOptions);
    },
    song: () => Promise.reject(new Error('song() is not available on the mini profile')),
    renderCue: () => Promise.reject(new Error('renderCue() is not available on the mini profile')),
    relay() {},
    stop,
    applySettings,
    dispose() {
      if (disposed) return;
      disposed = true;
      stop();
    },
  };
}
