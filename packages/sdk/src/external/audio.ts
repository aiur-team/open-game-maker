import type { AudioSettings, BusName, GmAudio } from '../audio/index.js';
import { GM_PAUSED_FLAG, GM_PAUSE_EVENT } from '../audio/unlock.js';
import { loadImportedAudioAsset } from './audio-media.js';

const BLOCK_SECONDS = 0.02;
const MAX_SCHEDULE_SECONDS = 0.08;
const SCHEDULER_INTERVAL_MS = 10;
const SCHEDULE_LEAD_SECONDS = 0.02; // a block started after its time plays from offset 0 over the next one
const CLOCK_TOLERANCE = 0.000001;

export interface ImportedPcmProducer {
  readonly channels: 1 | 2;
  readonly sampleRate: number;
  start?(): void;
  /** A missing block is an underrun. The next call should produce current PCM. */
  read(frames: number): readonly Float32Array[] | null;
  stop?(): void;
}

export type ImportedAudioBackend =
  | { kind: 'pcm'; producer: ImportedPcmProducer; bus?: BusName }
  | { kind: 'worklet'; producer?: ImportedPcmProducer; bus?: BusName }
  | { kind: 'media'; path: string; loop?: boolean; bus?: BusName };

export interface ImportedAudioOptions {
  win?: Window;
  onError?(error: unknown): void;
}

export interface ImportedAudio {
  play(): Promise<void>;
  stop(): void;
  pause(): void;
  resume(): void;
  applySettings(settings: AudioSettings): void;
  dispose(): void;
  metrics(): { sources: number; producerActive: boolean; underruns: number };
}

/** Play a staged replacement through the game frame's existing SDK audio graph. */
export function createImportedAudio(
  audio: Pick<GmAudio, 'context' | 'buses' | 'applySettings'>,
  backend: ImportedAudioBackend,
  options: ImportedAudioOptions = {},
): ImportedAudio {
  const win = options.win ?? window;
  const doc = win.document;
  const context = audio.context;
  const media = backend.kind === 'media' ? backend : undefined;
  const producer = backend.kind === 'media' ? undefined : backend.producer;
  if (!media && !producer) throw new Error('Unsupported imported worklet: provide a staged PCM producer');
  if (
    producer &&
    (![1, 2].includes(producer.channels) ||
      !Number.isInteger(producer.sampleRate) ||
      producer.sampleRate < 8_000 ||
      producer.sampleRate > 48_000)
  ) {
    throw new Error('Imported PCM needs one or two channels at 8–48 kHz');
  }
  const frames = producer ? Math.round(producer.sampleRate * BLOCK_SECONDS) : 0;
  const duration = producer ? frames / producer.sampleRate : 0;
  const bus = audio.buses[backend.bus ?? (media ? 'music' : 'sfx')];
  const pendingSources = new Set<AudioBufferSourceNode>();
  const abort = new AbortController();
  let scheduledAt = 0;
  let timer: number | undefined;
  let producerActive = false;
  let schedulingGeneration = 0;
  let playing = false;
  let manuallyPaused = false;
  let pageHidden = false;
  let disposed = false;
  let underruns = 0;
  let mediaLoad: Promise<void> | undefined;
  let loadedMedia: Awaited<ReturnType<typeof loadImportedAudioAsset>> | undefined;
  let mediaSource: AudioBufferSourceNode | undefined;
  let mediaOffset = 0;
  let mediaStartedAt = 0;

  function removeSource(source: AudioBufferSourceNode) {
    pendingSources.delete(source);
    source.onended = null;
    source.disconnect();
  }

  function startSource(buffer: AudioBuffer, when: number, offset = 0, loop = false) {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.connect(bus);
    try {
      source.start(when, offset);
    } catch (error) {
      source.disconnect();
      throw error;
    }
    pendingSources.add(source);
    source.onended = () => {
      removeSource(source);
      if (mediaSource === source) {
        mediaSource = undefined;
        mediaOffset = 0;
        playing = false;
      }
    };
    return source;
  }

  function silence() {
    schedulingGeneration += 1;
    if (timer !== undefined) {
      win.clearInterval(timer);
      timer = undefined;
    }
    if (mediaSource) {
      mediaOffset += Math.max(0, context.currentTime - mediaStartedAt);
      const length = loadedMedia?.buffer.duration ?? 0;
      if (length > 0 && media?.loop) mediaOffset %= length;
      else if (mediaOffset >= length) {
        mediaOffset = 0;
        playing = false;
      }
      mediaSource = undefined;
    }
    for (const source of pendingSources) {
      removeSource(source);
      source.stop();
    }
    if (producerActive) {
      producerActive = false;
      producer?.stop?.();
    }
  }

  function fail(error: unknown) {
    playing = false;
    try {
      silence();
    } finally {
      if (options.onError) options.onError(error);
      else console.warn('Imported audio playback failed', error);
    }
  }

  function pump() {
    if (!producer || !producerActive) return;
    const generation = schedulingGeneration;
    try {
      const time = context.currentTime;
      while (scheduledAt + duration <= time + MAX_SCHEDULE_SECONDS + CLOCK_TOLERANCE) {
        const data = producer.read(frames);
        if (!producerActive || schedulingGeneration !== generation) return;
        if (scheduledAt + CLOCK_TOLERANCE < context.currentTime + SCHEDULE_LEAD_SECONDS) {
          underruns += 1; // a late pump or a slow read: this block would start after its time
          scheduledAt = context.currentTime + SCHEDULE_LEAD_SECONDS;
        }
        if (!data) underruns += 1;
        else {
          if (data.length !== producer.channels || data.some((channel) => channel.length !== frames)) {
            throw new Error('Imported PCM producer returned an invalid block');
          }
          const buffer = context.createBuffer(producer.channels, frames, producer.sampleRate);
          for (const [index, channel] of data.entries()) buffer.getChannelData(index).set(channel);
          startSource(buffer, scheduledAt);
        }
        scheduledAt += duration;
      }
    } catch (error) {
      fail(error);
    }
  }

  function sync() {
    if (
      disposed ||
      !playing ||
      manuallyPaused ||
      pageHidden ||
      doc.visibilityState === 'hidden' ||
      Reflect.get(win, GM_PAUSED_FLAG) === true ||
      context.state !== 'running'
    ) {
      silence();
      return;
    }
    if (producer && !producerActive) {
      producerActive = true;
      const generation = schedulingGeneration;
      scheduledAt = context.currentTime + SCHEDULE_LEAD_SECONDS;
      producer.start?.();
      if (!producerActive || schedulingGeneration !== generation) return;
      pump();
      if (producerActive && schedulingGeneration === generation) timer = win.setInterval(pump, SCHEDULER_INTERVAL_MS);
    }
    if (media && loadedMedia && !mediaSource) {
      mediaStartedAt = context.currentTime + SCHEDULE_LEAD_SECONDS;
      mediaSource = startSource(loadedMedia.buffer, mediaStartedAt, mediaOffset, media.loop);
    }
  }

  function syncSafely() {
    try {
      sync();
    } catch (error) {
      fail(error);
    }
  }

  const pageHide = (event: PageTransitionEvent) => {
    if (!event.persisted) dispose();
    else {
      pageHidden = true;
      syncSafely();
    }
  };
  const pageShow = () => {
    pageHidden = false;
    syncSafely();
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    abort.abort();
    context.removeEventListener('statechange', syncSafely);
    doc.removeEventListener('visibilitychange', syncSafely);
    win.removeEventListener(GM_PAUSE_EVENT, syncSafely);
    win.removeEventListener('pagehide', pageHide);
    win.removeEventListener('pageshow', pageShow);
    try {
      silence();
    } finally {
      loadedMedia?.release();
      loadedMedia = undefined;
      mediaLoad = undefined;
    }
  };
  context.addEventListener('statechange', syncSafely);
  doc.addEventListener('visibilitychange', syncSafely);
  win.addEventListener(GM_PAUSE_EVENT, syncSafely);
  win.addEventListener('pagehide', pageHide);
  win.addEventListener('pageshow', pageShow);

  return {
    async play() {
      if (disposed) throw new Error('Imported audio has been disposed');
      playing = true;
      if (media && !loadedMedia) {
        mediaLoad ??= loadImportedAudioAsset(context, win, media.path, abort.signal)
          .then((loaded) => {
            if (disposed) loaded.release();
            else loadedMedia = loaded;
          })
          .catch((error: unknown) => {
            playing = false;
            mediaLoad = undefined;
            throw error;
          });
        await mediaLoad;
      }
      syncSafely();
    },
    stop() {
      playing = false;
      try {
        silence();
      } finally {
        mediaOffset = 0;
      }
    },
    pause() {
      manuallyPaused = true;
      syncSafely();
    },
    resume() {
      manuallyPaused = false;
      syncSafely();
    },
    applySettings(settings) {
      if (!disposed) audio.applySettings(settings);
    },
    dispose,
    metrics: () => ({ sources: pendingSources.size, producerActive, underruns }),
  };
}
